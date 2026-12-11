'use strict';

/*
 * 子域校验（2026-12-04，docs/茶客-主题重构说明.md §5.2）
 * ---------------------------------------------------------------------------
 * 这里只回答一件事：**「这个名字能不能给用户开博客」**。
 * 不做建表、不写库、不发请求 —— 纯函数 + 一个查占用的入口，能单测。
 *
 * ★ 为什么不并进 `blog-host.js` 的 validSub：
 *   validSub 回答的是"这串字符像不像子域"（格式），它还被**懒开通**与
 *   Host 解析调用；而这里回答的是"这个地址能不能给出去"（业务规则）。
 *   两件事混成一个函数，收紧一条规则就会把存量用户挡在门外 ——
 *   存量里 `banshan_tea`、`laolv` 这些当年就是这么开的。
 *
 * ── 四条闸，顺序不能反 ────────────────────────────────────────────────
 *   ① 长度：先判。1–4 位直接拒，不给"是不是保护词"的机会。
 *      为什么不是风格问题：两三个字母的子域是全站最稀缺的地址，
 *      放出去几个，剩下的就再也收不回来；而 www/api/v/ns 这些系统词
 *      本身就在 1–4 位里，这道闸与系统保留词是同一件事的两半。
 *   ② 字符：小写字母数字开头结尾，中间允许 - _（_ 是迁就老数据）。
 *   ③ 保护词：系统级（永不可注册）与品牌级（茶客自己的名字）分开说，
 *      因为要给用户不同的话 ——「admin 是系统地址」vs「chake 是茶客的名字」。
 *   ④ 占用：查库。同一个人已有博客也在这里拦（一人一个，防盗占）。
 */

/* 系统级：这些是基础设施地址，任何站都不可能给用户 */
const SYSTEM = [
  'www', 'wap', 'm', 'v', 'api', 'admin', 'blog', 'stat', 'static', 'assets',
  'img', 'img1', 'mail', 'smtp', 'pop', 'imap', 'ns', 'ns1', 'ns2', 'mx',
  'ftp', 'ssh', 'dev', 'test', 'staging', 'demo', 'cdn', 'download', 'docs',
  'account', 'accountd', 'bbs', 'forum', 'shop', 'mall', 'pay', 'order',
  'support', 'help', 'about', 'news', 'app', 'go', 'rss', 'sitemap',
];

/* 品牌与业务：茶客自己的名字，以及几条业务线 */
const BRAND = [
  'chake', 'cha', 'tea', 'puer', 'puerh', 'houyue', 'laolv', 'banshan',
  'yunnan', 'mengku', 'menghai', 'bulang', 'yiwu', 'jingmai', 'xuecha',
  'teacms', 'chawiki', 'chakeblog', 'chakebbs',
];

const MIN = 5;
const MAX = 30;
/* 小写字母数字开头结尾，中间 3–28 个（含 - _），总长 5–30 */
const RE = new RegExp('^[a-z0-9][a-z0-9_-]{' + (MIN - 2) + ',' + (MAX - 2) + '}[a-z0-9]$');

/**
 * 只做前三条闸（不查库）。返回 { ok, code, msg }。
 * @param {string} sub
 * @param {{RESERVED?: Set<string>}} [opts] blog-host 的保留词表（并进来一起拦）
 */
function format(sub, opts) {
  const s = String(sub == null ? '' : sub).trim().toLowerCase();
  const extra = (opts && opts.RESERVED) || null;

  /* ① 长度。空字符串走这里，给的话也是"太短"。 */
  if (!s) return { ok: false, code: 'empty', msg: '先想一个名字' };
  if (s.length < MIN) {
    return {
      ok: false, code: 'too-short',
      msg: '至少要 ' + MIN + ' 个字符 —— 少于 ' + MIN + ' 位的短地址是全站最稀缺的，留给站自己用',
    };
  }
  if (s.length > MAX) return { ok: false, code: 'too-long', msg: '最多 ' + MAX + ' 个字符' };

  /* ② 字符 */
  if (!RE.test(s)) {
    return {
      ok: false, code: 'bad-chars',
      msg: '只能用小写字母、数字、- 和 _，并且要以字母或数字开头结尾',
    };
  }

  /* ③ 保护词。系统词先判：它在两份表里都可能出现，而"系统地址"这个解释更准确。 */
  if (SYSTEM.indexOf(s) >= 0 || (extra && extra.has(s))) {
    return { ok: false, code: 'reserved', msg: s + ' 是系统地址，换一个' };
  }
  if (BRAND.indexOf(s) >= 0) {
    return { ok: false, code: 'brand', msg: s + ' 是茶客自己的名字，换一个' };
  }
  return { ok: true, code: 'ok', msg: '', sub: s };
}

/**
 * 完整校验（前三条 + 占用 + 一人一个）。
 * @param {string} sub
 * @param {{RESERVED?: Set<string>, blogBySub?: Function, blogsOfUser?: Function, userId?: number, self?: string}} o
 *   blogBySub(s) → 行或 null；blogsOfUser(uid) → 数组
 *   self = 改自己子域时传原值（不然会被自己挡住）
 */
function check(sub, o) {
  const opt = o || {};
  const f = format(sub, opt);
  if (!f.ok) return f;
  const s = f.sub;

  /* 改自己的地址：撞到自己不算占用 */
  if (opt.self && String(opt.self).toLowerCase() === s) {
    return { ok: true, code: 'ok', msg: '', sub: s, same: true };
  }

  /* ④ 占用 —— 顺序在"一人一个"之前：
     别人已经用了，说"被占用"；如果是自己占了第二个，才说"你已有一个"。 */
  if (typeof opt.blogBySub === 'function') {
    let row = null;
    try { row = opt.blogBySub(s); } catch (e) { row = null; }
    if (row) {
      /* 被下架的博客：地址不算"有人用"，但也不许新开（同一地址不能有两条记录，
         UNIQUE 会直接炸）。给一句话说明，别让用户以为是系统故障。 */
      if (row.status && row.status !== 'open') {
        return { ok: false, code: 'taken', msg: s + ' 曾经用过、现在被下架了，换一个' };
      }
      return {
        ok: false, code: 'taken',
        msg: s + ' 已经有人用了',
        alts: alts(s, opt),
      };
    }
  }

  if (typeof opt.blogsOfUser === 'function' && opt.userId) {
    let mine = [];
    try { mine = opt.blogsOfUser(opt.userId) || []; } catch (e) { mine = []; }
    if (mine.length) {
      return {
        ok: false, code: 'has-one',
        /* ★ 域名不许写死（2026-12-04）：这段文字会原样出现在浏览器里。
           写死 chake.org 以后这套程序铺到别的多租户站，就在教用户
           去访问一个不属于他的域名。`domain` 由调用方给（BH.baseDomain()）。 */
        msg: '你已经有博客了（' + String(mine[0].subdomain || '')
          + '.' + String(opt.domain || 'chake.org') + '），一个账号只开一个',
        mine: String(mine[0].subdomain || ''),
      };
    }
  }

  return { ok: true, code: 'ok', msg: '', sub: s };
}

/** 被占用时给三个替代（文档 §4.2 要求"给 3 个可用替代"） */
function alts(s, o) {
  const base = String(s || '').replace(/[_-]+$/, '');
  const cand = [base + '2', base + '-tea', base + '_2026'];
  const okList = [];
  for (const c of cand) {
    if (!format(c, o).ok) continue;
    let taken = false;
    try { taken = !!(o && typeof o.blogBySub === 'function' && o.blogBySub(c)); } catch (e) { taken = false; }
    if (!taken) okList.push(c);
  }
  return okList.slice(0, 3);
}

module.exports = { check, format, alts, SYSTEM, BRAND, MIN, MAX, RE };
