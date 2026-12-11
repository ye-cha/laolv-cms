'use strict';




const SYSTEM = [
  'www', 'wap', 'm', 'v', 'api', 'admin', 'blog', 'stat', 'static', 'assets',
  'img', 'img1', 'mail', 'smtp', 'pop', 'imap', 'ns', 'ns1', 'ns2', 'mx',
  'ftp', 'ssh', 'dev', 'test', 'staging', 'demo', 'cdn', 'download', 'docs',
  'account', 'accountd', 'bbs', 'forum', 'shop', 'mall', 'pay', 'order',
  'support', 'help', 'about', 'news', 'app', 'go', 'rss', 'sitemap',
];


const BRAND = [
  'chake', 'cha', 'tea', 'puer', 'puerh', 'houyue', 'laolv', 'banshan',
  'yunnan', 'mengku', 'menghai', 'bulang', 'yiwu', 'jingmai', 'xuecha',
  'teacms', 'chawiki', 'chakeblog', 'chakebbs',
];

const MIN = 5;
const MAX = 30;

const RE = new RegExp('^[a-z0-9][a-z0-9_-]{' + (MIN - 2) + ',' + (MAX - 2) + '}[a-z0-9]$');


function format(sub, opts) {
  const s = String(sub == null ? '' : sub).trim().toLowerCase();
  const extra = (opts && opts.RESERVED) || null;

  
  if (!s) return { ok: false, code: 'empty', msg: '先想一个名字' };
  if (s.length < MIN) {
    return {
      ok: false, code: 'too-short',
      msg: '至少要 ' + MIN + ' 个字符 —— 少于 ' + MIN + ' 位的短地址是全站最稀缺的，留给站自己用',
    };
  }
  if (s.length > MAX) return { ok: false, code: 'too-long', msg: '最多 ' + MAX + ' 个字符' };

  
  if (!RE.test(s)) {
    return {
      ok: false, code: 'bad-chars',
      msg: '只能用小写字母、数字、- 和 _，并且要以字母或数字开头结尾',
    };
  }

  
  if (SYSTEM.indexOf(s) >= 0 || (extra && extra.has(s))) {
    return { ok: false, code: 'reserved', msg: s + ' 是系统地址，换一个' };
  }
  if (BRAND.indexOf(s) >= 0) {
    return { ok: false, code: 'brand', msg: s + ' 是茶客自己的名字，换一个' };
  }
  return { ok: true, code: 'ok', msg: '', sub: s };
}


function check(sub, o) {
  const opt = o || {};
  const f = format(sub, opt);
  if (!f.ok) return f;
  const s = f.sub;

  
  if (opt.self && String(opt.self).toLowerCase() === s) {
    return { ok: true, code: 'ok', msg: '', sub: s, same: true };
  }

  
  if (typeof opt.blogBySub === 'function') {
    let row = null;
    try { row = opt.blogBySub(s); } catch (e) { row = null; }
    if (row) {
      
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
        
        msg: '你已经有博客了（' + String(mine[0].subdomain || '')
          + '.' + String(opt.domain || 'chake.org') + '），一个账号只开一个',
        mine: String(mine[0].subdomain || ''),
      };
    }
  }

  return { ok: true, code: 'ok', msg: '', sub: s };
}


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
