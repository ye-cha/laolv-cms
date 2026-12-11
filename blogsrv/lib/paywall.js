'use strict';
/* ============================================================================
   会员订阅 / 付费墙（2026-12-12 · P2-2）
   ----------------------------------------------------------------------------
   老吕升级计划 §7.3：「P2-2 会员订阅 / 付费墙 —— 有付费客户要求」。

   ★★★ 这个文件只有一件事：**决定"这个人能读到哪一段"**，并且只做一次。

   为什么必须收在**取内容这一层**，而不是渲染层：
     站点有 6 个主题（jianbai / kangri / liumo / teabook / vitedoc / 基准），
     每个主题的 `themes/<name>/views.js` 都**整个覆盖** `single()`。
     把付费墙写在渲染里，等于要改 6 个文件；而下一个主题上线时
     没有人会记得去加 —— 那一刻付费墙就静默失效了，页面 200、正文全在，
     没有任何报错。所以 `mask()` 在**任何渲染之前**就把 `item.content`
     换成试读片段：主题拿到手的正文本来就只有那么多，它想漏也漏不出来。

   ★★ 试读片段是**真的截断**，不是"把全文塞进 HTML 再用 CSS 藏起来"。
     后一种做法在浏览器里按 Ctrl+U 就能看到全文，也照样被搜索引擎收录 ——
     那不叫付费墙，叫"看起来像付费墙"。闸门里的 G2 就是 grep 被截掉的那一段。

   ★ 默认全关：`paywall_items` 一条记录都没有时，`mask()` 原样返回 item，
     输出与加这个功能之前**逐字节一致**（闸门 G1 用 md5 对比）。

   ★ 金额一律**分**，与 lib/billing.js、lib/shop.js 同一口径。
   ★ 时间一律用**服务端** `Date.now()` 判定，绝不接受客户端传来的"现在"。
   ========================================================================== */

const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DB_FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');

let wdb = null;
function db() {
  if (wdb) return wdb;
  wdb = new DatabaseSync(DB_FILE);
  wdb.exec('PRAGMA busy_timeout = 4000');
  ensure(wdb);
  return wdb;
}

const nowIso = () => new Date().toISOString();

/* ── 表 ──────────────────────────────────────────────────────────────────── */
let inited = null;
function ensure(d) {
  if (inited === d) return;
  d.exec(`
    /* ── 哪篇文章要收钱 ────────────────────────────────────────────────
       ★ 单独一张表而不是给 contents 加两列，理由有三：
         ① contents 被 30 多处查询 SELECT 过（列表、归档、搜索、导出、AI），
            加列会让"这两个字段是什么"散落到每一处；
         ② 绝大多数文章永远不收费，为 99% 的行存 99% 用不到的值；
         ③ 后台/导入/迁移都按 contents 的列清单走，加列是最容易漏改的一类。 */
    CREATE TABLE IF NOT EXISTS paywall_items (
      content_id INTEGER PRIMARY KEY,
      blog_id    INTEGER NOT NULL DEFAULT 0,
      price      INTEGER NOT NULL DEFAULT 0,      -- 单篇价（分）。0 = 只对会员开放
      free_pct   INTEGER NOT NULL DEFAULT 35,     -- 免费试读比例（%）
      free_chars INTEGER NOT NULL DEFAULT 0,      -- >0 时按字数，优先于 free_pct
      on_        INTEGER NOT NULL DEFAULT 1,
      note       TEXT    NOT NULL DEFAULT '',     -- 给读者的一句说明（可留空）
      updated_at TEXT    NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS ix_pwi_blog ON paywall_items(blog_id);

    /* ── 谁是这个站的会员 ──────────────────────────────────────────────
       ★ UNIQUE(blog_id,user_id)：一个人在一个站只有一条，续费就往后延。
         不留多行是因为"他到底是不是会员"必须只有一个答案 ——
         两行一真一假时，不同调用点按 ORDER BY 不同就会给出不同结论。 */
    CREATE TABLE IF NOT EXISTS paywall_members (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      blog_id    INTEGER NOT NULL DEFAULT 0,
      user_id    INTEGER NOT NULL DEFAULT 0,
      starts_at  TEXT    NOT NULL DEFAULT '',
      ends_at    TEXT    NOT NULL DEFAULT '',
      source     TEXT    NOT NULL DEFAULT 'order', -- order / grant
      order_no   TEXT    NOT NULL DEFAULT '',
      created_at TEXT    NOT NULL DEFAULT '',
      UNIQUE(blog_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS ix_pwm_blog ON paywall_members(blog_id, ends_at);
    /* ── 单篇购买 ──────────────────────────────────────────────────────
       ★ 与会员分开两张表，因为判定方式不同：
         会员看"到期没到期"，单篇看"买过没买过"（永不过期）。
         混在一张表里就得再加一个 kind 字段，然后每个查询都要记得带上它。 */
    CREATE TABLE IF NOT EXISTS paywall_buys (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      content_id INTEGER NOT NULL DEFAULT 0,
      blog_id    INTEGER NOT NULL DEFAULT 0,
      user_id    INTEGER NOT NULL DEFAULT 0,
      amount     INTEGER NOT NULL DEFAULT 0,
      order_no   TEXT    NOT NULL DEFAULT '',
      created_at TEXT    NOT NULL DEFAULT '',
      UNIQUE(content_id, user_id)
    );
  `);

  /* ── 每个站自己的会员价（2026-12-12）────────────────────────────────────
     ★ 为什么放在 blogs 表而不是 options：会员是**按博客**卖的。
       十个子域博客共用一个进程，options 是全局的 —— 放那儿的话
       A 站改价会把 B 站的价格一起改掉，而两个站的主人根本不是一个人。
     ★ 为什么挂在这个模块的 ensure 里：`blogs` 的列迁移只有一处（lib/billing.js），
       但它管的是站点自己的 plan/paid_until。这里是另一件事（读者付的钱），
       两者的生命周期、谁能改、改完影响谁都不一样，混在一处迟早有人只改一边。
       两句 ALTER 都是 IF NOT EXISTS 语义（先查 PRAGMA），跑多少次都一样。 */
  let cols = [];
  try { cols = d.prepare('PRAGMA table_info(blogs)').all().map(c => c.name); } catch (e) { cols = []; }
  if (cols.length) {
    for (const [n, t] of [['member_price', 'INTEGER NOT NULL DEFAULT 9900'],
      ['member_months', 'INTEGER NOT NULL DEFAULT 12']]) {
      if (!cols.includes(n)) {
        try { d.exec('ALTER TABLE blogs ADD COLUMN ' + n + ' ' + t); } catch (e) {
          console.error('[paywall] 加列失败 ' + n + '：' + e.message);
        }
      }
    }
  }
  inited = d;
}

/* ── 价格（站点级，唯一真源）──────────────────────────────────────────────
   ★ 不许在页面里写死 ¥99。改价只改后台一个值。
   ★ 读到空串要当成"没配"，不能 `Number('')` —— 那是 0，会变成"免费"。
     （这一条在别的模块上真踩过：`Number('')===0` 让"未配置"静默变成"0 元"。） */
function num(raw, dflt) {
  if (raw === '' || raw == null) return dflt;
  const n = Number(raw);
  return Number.isFinite(n) ? n : dflt;
}

function optRaw(name) {
  try {
    const d = db();
    const r = d.prepare("SELECT value FROM options WHERE name=?").get(String(name));
    if (!r) return null;
    return r.value;
  } catch (e) { return null; }
}

/** 会员价与周期：{ amount 分, months 月, name, on }
 *  ★ 传 blogId 时读**这个站自己的**价（blogs.member_price），
 *    不传才回落全局 options —— 多租户下十个站不能共用一个价。 */
function priceInfo(blogId) {
  const bid = Number(blogId) || 0;
  let amount;
  let months;
  if (bid) {
    try {
      const r = db().prepare('SELECT member_price, member_months FROM blogs WHERE id=?').get(bid);
      if (r) {
        if (r.member_price !== null && r.member_price !== undefined) amount = r.member_price;
        if (r.member_months !== null && r.member_months !== undefined) months = r.member_months;
      }
    } catch (e) { /* 老库还没这两列，回落 options */ }
  }
  if (amount === undefined || amount === null) amount = optRaw('paywall.price');
  if (months === undefined || months === null) months = optRaw('paywall.months');
  const a = Math.max(0, num(amount, 9900));
  const m = Math.max(1, num(months, 12));
  const name = String(optRaw('paywall.name') || '会员').trim() || '会员';
  return { amount: a, months: m, name, on: a > 0 };
}

/** 改某个站的会员价（后台唯一写入口） */
function setPrice(blogId, amount, months) {
  const bid = Number(blogId) || 0;
  if (!bid) return { ok: false, err: '没有站点' };
  const a = Math.max(0, Number(amount) || 0);
  const m = Math.min(120, Math.max(1, Number(months) || 12));
  try {
    db().prepare('UPDATE blogs SET member_price=?, member_months=? WHERE id=?').run(a, m, bid);
    return { ok: true, amount: a, months: m };
  } catch (e) {
    console.error('[paywall] 改价失败：' + e.message);
    return { ok: false, err: '没存上，再试一次' };
  }
}

/** 分 → 「¥99」/「¥99.50」（与 billing.yuan 同一口径，不各写一套） */
function yuan(fen) {
  const n = Number(fen) || 0;
  const y = n / 100;
  return '¥' + (Number.isInteger(y) ? String(y) : y.toFixed(2));
}

/* ── 一篇文章的收费配置 ─────────────────────────────────────────────────── */
function cfg(contentId) {
  try {
    const r = db().prepare('SELECT * FROM paywall_items WHERE content_id=? AND on_=1')
      .get(Number(contentId) || 0);
    return r || null;
  } catch (e) { return null; }
}

function cfgAny(contentId) {
  try {
    return db().prepare('SELECT * FROM paywall_items WHERE content_id=?')
      .get(Number(contentId) || 0) || null;
  } catch (e) { return null; }
}

/** 某个站有多少篇收费文章（订阅页上说"全部 N 篇"要用） */
function paidCount(blogId) {
  try {
    return Number(db().prepare(
      "SELECT COUNT(*) n FROM paywall_items i JOIN contents c ON c.id=i.content_id "
      + "WHERE i.on_=1 AND COALESCE(c.blog_id,1)=? AND c.status='publish'"
    ).get(Number(blogId) || 1).n) || 0;
  } catch (e) { return 0; }
}

/* ── 会员 ───────────────────────────────────────────────────────────────── */
function memberOf(blogId, userId) {
  if (!userId) return null;
  try {
    return db().prepare('SELECT * FROM paywall_members WHERE blog_id=? AND user_id=?')
      .get(Number(blogId) || 0, Number(userId) || 0) || null;
  } catch (e) { return null; }
}

/** 有效期判定**只看服务端时间**。ends_at 解析不出来一律当没过期（fail-closed）。 */
function memberActive(row) {
  if (!row) return false;
  const t = Date.parse(String(row.ends_at || ''));
  return Number.isFinite(t) && t > Date.now();
}

/**
 * 续期（唯一写入口）。
 * ★ 续费从**原到期日**往后加，不是从今天 —— 与 lib/billing.js 的 approve 同一口径。
 *   提前续费被"从今天算"的话，用户白丢几个月，这种账他一定会算出来。
 * @returns {{ok:boolean, ends_at?:string, err?:string}}
 */
function extend(blogId, userId, months, src, orderNo) {
  const bid = Number(blogId) || 0;
  const uid = Number(userId) || 0;
  if (!uid) return { ok: false, err: '没有账号，加不了会员' };
  const m = Math.max(1, Number(months) || 12);
  const cur = memberOf(bid, uid);
  const base = memberActive(cur) ? Date.parse(String(cur.ends_at)) : Date.now();
  const ends = new Date(base + m * 30 * 24 * 3600 * 1000).toISOString();
  const starts = (cur && cur.starts_at) ? cur.starts_at : nowIso();
  try {
    db().prepare(`INSERT INTO paywall_members (blog_id,user_id,starts_at,ends_at,source,order_no,created_at)
      VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(blog_id,user_id) DO UPDATE SET
        ends_at=excluded.ends_at, source=excluded.source, order_no=excluded.order_no`)
      .run(bid, uid, starts, ends, String(src || 'order'), String(orderNo || ''), nowIso());
  } catch (e) {
    console.error('[paywall] 续期失败：' + e.message);
    return { ok: false, err: '会员没加上，再试一次' };
  }
  return { ok: true, ends_at: ends };
}

/** 取消会员（后台用）。★ 保留行、把 ends_at 拨到现在，不留"删过谁"的空白。 */
function revoke(blogId, userId, why) {
  const bid = Number(blogId) || 0;
  const uid = Number(userId) || 0;
  try {
    db().prepare('UPDATE paywall_members SET ends_at=?, source=? WHERE blog_id=? AND user_id=?')
      .run(nowIso(), 'grant:' + String(why || 'revoked').slice(0, 40), bid, uid);
    return { ok: true };
  } catch (e) { return { ok: false, err: e.message }; }
}

/** 某站会员列表（后台） */
function listMembers(blogId, limit) {
  try {
    return db().prepare(
      'SELECT * FROM paywall_members WHERE blog_id=? ORDER BY ends_at DESC LIMIT ?'
    ).all(Number(blogId) || 0, Math.min(500, Number(limit) || 200));
  } catch (e) { return []; }
}

function activeMemberCount(blogId) {
  try {
    return Number(db().prepare(
      'SELECT COUNT(*) n FROM paywall_members WHERE blog_id=? AND ends_at>?'
    ).get(Number(blogId) || 0, new Date().toISOString()).n) || 0;
  } catch (e) { return 0; }
}

/* ── 单篇购买 ───────────────────────────────────────────────────────────── */
function bought(contentId, userId) {
  if (!userId) return false;
  try {
    return !!db().prepare('SELECT 1 x FROM paywall_buys WHERE content_id=? AND user_id=?')
      .get(Number(contentId) || 0, Number(userId) || 0);
  } catch (e) { return false; }
}

function addBuy(contentId, blogId, userId, amount, orderNo) {
  try {
    db().prepare(`INSERT INTO paywall_buys (content_id,blog_id,user_id,amount,order_no,created_at)
      VALUES (?,?,?,?,?,?) ON CONFLICT(content_id,user_id) DO NOTHING`)
      .run(Number(contentId) || 0, Number(blogId) || 0, Number(userId) || 0,
        Number(amount) || 0, String(orderNo || ''), nowIso());
    return { ok: true };
  } catch (e) { return { ok: false, err: e.message }; }
}

/* ── 后台写入 ───────────────────────────────────────────────────────────── */
/**
 * 设置/取消一篇的收费。
 * @param {number} contentId
 * @param {object|null} conf  null = 取消收费（删配置）
 */
function setItem(contentId, blogId, conf) {
  const cid = Number(contentId) || 0;
  const bid = Number(blogId) || 0;
  if (!cid) return { ok: false, err: '没指定文章' };
  if (!conf || conf.on === false) {
    try {
      db().prepare('DELETE FROM paywall_items WHERE content_id=?').run(cid);
      return { ok: true, off: true };
    } catch (e) { return { ok: false, err: '取消失败：' + e.message }; }
  }
  const price = Math.max(0, Number(conf.price) || 0);
  const pct = Math.min(100, Math.max(1, Number(conf.free_pct) || 35));
  const chars = Math.max(0, Number(conf.free_chars) || 0);
  const on = conf.on === false ? 0 : 1;
  try {
    db().prepare(`INSERT INTO paywall_items (content_id,blog_id,price,free_pct,free_chars,on_,note,updated_at)
      VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(content_id) DO UPDATE SET blog_id=excluded.blog_id, price=excluded.price,
        free_pct=excluded.free_pct, free_chars=excluded.free_chars, on_=excluded.on_,
        note=excluded.note, updated_at=excluded.updated_at`)
      .run(cid, bid, price, pct, chars, on, String(conf.note || '').slice(0, 200), nowIso());
  } catch (e) {
    console.error('[paywall] 保存失败：' + e.message);
    return { ok: false, err: '保存失败，再试一次' };
  }
  return { ok: true };
}

function listItems(blogId) {
  try {
    return db().prepare(
      `SELECT i.*, c.title, c.slug, c.status FROM paywall_items i
       LEFT JOIN contents c ON c.id=i.content_id
       WHERE COALESCE(c.blog_id,1)=? ORDER BY i.content_id DESC`
    ).all(Number(blogId) || 1);
  } catch (e) { return []; }
}

/* ══════════════════════════════════════════════════════════════════════════
   试读截断
   ══════════════════════════════════════════════════════════════════════════ */

/**
 * 把 Markdown 切成"块"，**围栏代码块整体算一块**。
 *
 * ★ 为什么不直接 `split(/\n{2,}/)`：代码块里空行是常态，
 *   按空行切会把 ``` 围栏撕成两半 —— 前半截的围栏没有闭合，
 *   后面的正文全被当成代码，试读部分会变成一整段灰底代码。
 */
function mdBlocks(src) {
  const lines = String(src == null ? '' : src).split(/\r\n|\r|\n/);
  const out = [];
  let buf = [];
  let fence = false;
  const flush = () => { if (buf.length) { out.push(buf.join('\n')); buf = []; } };
  for (const ln of lines) {
    const t = ln.trim();
    if (/^(```|~~~)/.test(t)) fence = !fence;
    if (!fence && t === '') { flush(); continue; }
    buf.push(ln);
  }
  flush();
  return out;
}

/** Markdown 一块里"读者眼里有几个字"（图片、链接 URL、语法符号不算） */
function plainLen(mdText) {
  return String(mdText == null ? '' : mdText)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')          // 图片：不算字
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')       // 链接：只算文字
    .replace(/```[\s\S]*?```/g, m => m.replace(/```\w*/g, ''))
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/[*_~`>|-]/g, '')
    .replace(/\s+/g, '')
    .length;
}

/**
 * 在一段里按句子边界切到 budget 字。
 * ★ 只在"整段就已经超过预算"时才用（见 teaser）。
 * ★ 找不到句子边界就硬切，但**不许切在 0 字**（那等于没试读）。
 */
function cutSentence(s, budget) {
  const str = String(s);
  if (plainLen(str) <= budget) return str;
  /* 逐字累加"折后字数"，遇到句末标点就记一次候选 */
  let n = 0;
  let cut = -1;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (!/\s/.test(ch)) n++;                      // 空白不计（与 plainLen 一致）
    if (/[。！？；.!?;]/.test(ch)) {
      if (n >= budget) { cut = i + 1; break; }
      if (n > budget * 0.6) { cut = i + 1; break; }   // 快到预算了，句子边界到此为止
    }
    if (n >= budget) { cut = i + 1; break; }
  }
  if (cut < 0) cut = str.length;
  let head = str.slice(0, cut);
  /* ── 别把行内标记切断（2026-12-12 修）─────────────────────────────────
     ★ 判定必须是**配对数量**，不能是"后面还有没有"。
       第一版写的是 `head.lastIndexOf('**')` 之后找不到 `**` 就退到它前面 ——
       而当 head 正好以一对 `**` 结尾时，`slice(st+2)` 是空串，也"找不到 `**`"，
       于是把**合法的闭合标记**当成未闭合剪掉，后面所有文字变成粗体。
       闸门的 G7 就是这条抓出来的（stars=7 是奇数）。
     ★ 退到的位置同理：奇数个就退到最后一个 `**` **前面**，
       这样它前面的一定是成对区域。 */
  const cntStars = (head.match(/\*\*/g) || []).length;
  if (cntStars % 2 === 1) {
    const st = head.lastIndexOf('**');
    if (st > 0) head = head.slice(0, st);
  }
  const nL = (head.match(/\[/g) || []).length;
  const nR = (head.match(/\]/g) || []).length;
  if (nL > nR) {
    const st = head.lastIndexOf('[');
    if (st > 0) head = head.slice(0, st);
  }
  return head.trimEnd();
}

/**
 * 截出试读片段。
 * @returns {{text:string, chars:number, total:number}}
 *   text  —— 可以交给读者看的 Markdown（**物理上不含**被截掉的部分）
 *   chars —— 试读了多少字
 *   total —— 全文多少字
 */
function teaser(src, budget) {
  const all = String(src == null ? '' : src);
  const blocks = mdBlocks(all);
  const lens = blocks.map(plainLen);
  const total = lens.reduce((a, b) => a + b, 0);
  const cap = Math.max(1, Number(budget) || 1);
  if (total <= cap) return { text: all, chars: total, total };

  const keep = [];
  let n = 0;
  for (let i = 0; i < blocks.length; i++) {
    /* ★ 第一块就超预算 → 只能在这一块里按句子切。
       不切的话，一篇"开头就是 3000 字大段落"的文章会整段露出去，
       等于付费墙对这类文章完全无效（这是最容易漏的一种）。
       ★★ 但如果这一块是**围栏代码块，一律整块保留**：
          按句子切会切出没有闭合的 ``` —— 后面所有正文都被当成代码，
          读者看到的是一整段灰底代码加一个坏掉的页面。
          宁可多露这一块（代码本来就不该是付费内容的主体），也不能切坏结构。 */
    if (!keep.length && lens[i] > cap) {
      if (/^(```|~~~)/.test(String(blocks[i]).trim())) {
        keep.push(blocks[i]);
        n += lens[i];
        break;
      }
      const head = cutSentence(blocks[i], cap);
      keep.push(head);
      n += plainLen(head);
      break;
    }
    if (keep.length && n + lens[i] > cap) break;
    keep.push(blocks[i]);
    n += lens[i];
    if (n >= cap) break;
  }
  /* 兜底：一块都没留下（理论上不会），至少给前 cap 个字 */
  if (!keep.length) keep.push(cutSentence(all, cap));
  return { text: keep.join('\n\n'), chars: n || plainLen(keep[0]), total };
}

/** 这篇给试读多少字 */
function budgetOf(c, total) {
  if (Number(c.free_chars) > 0) return Number(c.free_chars);
  const pct = Math.min(95, Math.max(1, Number(c.free_pct) || 35));
  return Math.max(50, Math.round((total || 0) * pct / 100));
}

/* ══════════════════════════════════════════════════════════════════════════
   判定
   ══════════════════════════════════════════════════════════════════════════ */

function blogRow(blogId) {
  try {
    return db().prepare('SELECT * FROM blogs WHERE id=?').get(Number(blogId) || 0) || null;
  } catch (e) { return null; }
}

/**
 * 这个人能不能看全文。
 * ★ 顺序有讲究：先看"内容的主人"（作者/博主/超管），再看"买过的人"。
 *   反过来的话，一个超管如果没有会员记录，会先被判成"没买"。
 */
function bypass(item, me) {
  if (!me || !me.id) return false;
  const uid = Number(me.id);
  if (String(me.role || '') === 'admin') return true;         // 平台超管
  if (Number(item.author_id) && Number(item.author_id) === uid) return true;  // 作者本人
  const b = blogRow(item.blog_id);
  if (b && Number(b.user_id) && Number(b.user_id) === uid) return true;       // 本站博主
  if (memberActive(memberOf(item.blog_id, uid))) return true;                 // 有效会员
  if (bought(item.id, uid)) return true;                                     // 单篇已购
  return false;
}

/**
 * 付费卡（Markdown）。
 *
 * ★★ 为什么是 **Markdown 引用块**而不是 HTML 卡片：
 *   ① `md.render()` 对每一行都 `esc()`，塞 HTML 进去只会显示成一堆尖括号；
 *   ② 更关键的是**跨主题** —— 6 个主题各自覆盖 `single()`，
 *      HTML 卡只能插在基准实现里，换个主题就没了。
 *      而正文是每个主题都要渲染的，拼在正文里一定看得见。
 *      "换个主题付费提示就消失"是那种上线三个月后才会被发现的坑。
 */
function cardMd(c, t, money, lang) {
  const p = String(lang || 'zh');
  const pre = p === 'zh' ? '' : '/' + p;      // 多语言前缀（R.prefix 的等价物）
  const pct = t.total > 0 ? Math.min(99, Math.round(t.chars * 100 / t.total)) : 0;
  const title = c.note ? String(c.note) : '';
  const price = c.price > 0 ? `单篇 ${yuan(c.price)}，或` : '';
  const fmt = '¥' + (Number.isInteger(money.amount / 100) ? money.amount / 100 : (money.amount / 100).toFixed(2));
  if (p !== 'zh') {
    /* 非中文站不硬翻 —— 只给最必要的一句，宁可短也不要机翻腔 */
    return `\n\n---\n\n> This article is **paid content**. `
      + `You have read about ${t.chars} of ${t.total} characters. `
      + `[Subscribe (${fmt}/${money.months}mo)](${pre}/member) · `
      + `[Already subscribed? Sign in](${pre}/login?next=/member)\n`;
  }
  return `\n\n---\n\n`
    + `> **本文为付费内容**${title ? '（' + title + '）' : ''}，已免费试读约 ${t.chars} 字（全文 ${t.total} 字，约 ${pct}%）。`
    + `${price}订阅本博客的${money.name}（${fmt}/${money.months} 个月）即可读全文与全部会员文章：`
    + `[订阅与查看](${pre}/member) · [已经订阅了？登录后自动解锁](${pre}/login?next=/member)\n`;
}

/**
 * 把 item 换成"这个人该看到的样子"。**唯一出口**，别的模块不许自己截。
 * @param {object} item  contents 行（content 是 Markdown 原文）
 * @param {object} me    登录用户（可空）
 * @returns {object} 新的 item（未收费 / 有权读 → 原样返回同一对象）
 */
function mask(item, me, opts) {
  if (!item || !item.id) return item;
  const c = cfg(item.id);
  if (!c) return item;                       // 没设过收费 → 行为与以前逐字节相同
  if (bypass(item, me)) {
    /* 有权读：也把配置带上，页面可以显示"你是会员"或"作者预览"，
       但**正文一个字都不改**。 */
    return Object.assign({}, item, { _pw: { cfg: c, paid: true } });
  }
  const o = opts || {};
  const money = priceInfo(item.blog_id);
  const whole = String(item.content || '');
  const totalLen = plainLen(whole);
  const budget = budgetOf(c, totalLen);
  const t = teaser(whole, budget);
  const withCard = t.text + cardMd(c, t, money, o.lang);
  return Object.assign({}, item, {
    content: withCard,
    _pw: {
      cfg: c, paid: false,
      chars: t.chars, total: t.total,
      pct: t.total > 0 ? Math.min(99, Math.round(t.chars * 100 / t.total)) : 0,
      price: money,
    },
  });
}

/** 搜索结果里要排掉的 id：当前用户无权限读的收费文章 */
function hiddenIds(me, blogId) {
  try {
    const rows = db().prepare(
      `SELECT i.content_id, c.author_id, COALESCE(c.blog_id,1) bl FROM paywall_items i
       JOIN contents c ON c.id=i.content_id WHERE i.on_=1`
    ).all();
    const out = [];
    for (const r of rows) {
      if (bypass({ id: r.content_id, author_id: r.author_id, blog_id: r.bl }, me)) continue;
      out.push(Number(r.content_id));
    }
    return out;
  } catch (e) { return []; }
}

module.exports = {
  db, ensure, cfg, cfgAny, paidCount, setItem, listItems,
  memberOf, memberActive, extend, revoke, listMembers, activeMemberCount,
  bought, addBuy, priceInfo, setPrice, yuan, bypass, mask,
  mdBlocks, plainLen, teaser, budgetOf, cutSentence, cardMd, hiddenIds,
};
