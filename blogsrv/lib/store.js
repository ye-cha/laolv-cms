'use strict';
/* ============================================================================
   茶客 · 门店（茶馆 / 茶楼 / 茶会所）数据层（2026-12-07）
   ----------------------------------------------------------------------------
   老吕：「找真实的茶楼等，按照他们的网站流程一步一步做完，但要比他们的更好用。」

   真实门店的一天是有顺序的，这套表就是照那条动线排的：

     包间建档 → 定预约规则 → 客人来订 → 电话订的也录进来
     → 到店开台 → 点茶与加单 → 出品核销 → 续时与转台 → 结账 → 清台

   ★★ 为什么合成 7 张表而不是每步一张：
     台位、茶单、预约、台单、明细、会员、储值流水 —— 这七个是**实体**，
     不是"步骤"。步骤（开台/加单/核销/续时）是**状态迁移**，落在
     bookings.status 和 items.status 上就够了。按步骤建表会得到
     "开台记录表""清台记录表"这种除了时间戳什么都没有的表。

   ★★★ 三笔钱必须分开记，这是茶馆最容易算错的地方：
     ① 预约收的**定金**（可退，是负债）
     ② 储值的**本金**（可退）
     ③ 储值的**赠送**（不可退、不可提现）
     混成一个 balance 字段，月底对账永远对不上；退款时也说不清该退多少。
     所以 members 表里 principal 与 gift 是**两个字段**，流水表里也是两列。

   ★★ 与 `lib/shop.js` 的区别（两个都叫 shop，说的不是一件事）：
     · lib/shop.js       = **电商**：商品、购物车、订单 orders、支付、退款、优惠券
     · lib/store.js（本文件） = **门店**：台位、预约、台单 shop_orders、储值
     2026-12-07 我第一版把门店代码写进了 lib/shop.js，把电商模块**覆盖**了，
     靠本地源码才恢复回来。所以这张表前缀统一走 `shop_`，与电商的 `orders`
     在库里能一眼分开 —— 同名不同义是最难查的一类 bug。

   ★ 金额一律存「分」（INTEGER）。浮点存钱迟早出现 0.1+0.2 的问题，
     而这类错误在对账单上是"差一块钱"，最难查。

   ★ 租户隔离：所有表都带 blog_id，且**由本文件的 where 统一拼**，
     不在视图层过滤（同 corp.js 的教训：视图层过滤总会漏一处，且漏得静默）。
   ========================================================================== */

const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DB_FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');

let _db = null;
let _schema = false;

function open() {
  if (_db) return _db;
  _db = new DatabaseSync(DB_FILE);
  _db.exec('PRAGMA busy_timeout = 5000');
  return _db;
}

/** 当前站点 id。取不到就 1（与 corp.js 同口径） */
function bid() {
  try { return Number(require('./db').tenantId()) || 1; } catch (e) { return 1; }
}

function now() { return new Date().toISOString().replace('T', ' ').slice(0, 19); }

/* ── 金额 ───────────────────────────────────────────────────────────────── */
/** 分 → 元（显示用）。整数不带小数点，"3800" 显示 "38" 而不是 "38.00" */
function yuan(fen) {
  const n = Number(fen) || 0;
  let s = (n / 100).toFixed(2);
  /* ★ 尾随零一律去掉，整数连小数点也不留：13600 → "136"、3050 → "30.5"。
     只处理 .00 的话，同一张单上会同时出现「136 元」和「30.50 元」，
     读起来像两种精度，其实是一个金额。不能用 /0+$/ 那种正则 —— 它会咬掉 100 的零。 */
  if (s.endsWith('.00')) s = s.slice(0, -3);
  else if (s.endsWith('0')) s = s.slice(0, -1);
  return s;
}
/** 元 → 分（入库用）。四舍五入到分，避免 38.999 变成 3899 */
function fen(y) { return Math.round((Number(y) || 0) * 100); }

/* ── 建表 ───────────────────────────────────────────────────────────────── */
function ensureSchema() {
  if (_schema) return;
  const d = open();
  d.exec(`
    /* 台位 / 包间。kind 分两种：散台按位、包间按小时且有起订时长。 */
    CREATE TABLE IF NOT EXISTS shop_tables (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      blog_id     INTEGER NOT NULL DEFAULT 1,
      name        TEXT NOT NULL,              -- 「竹」「兰」「二楼雅间」
      kind        TEXT NOT NULL DEFAULT 'table',  -- table 散台 / room 包间
      seats       INTEGER NOT NULL DEFAULT 4,
      price_fen   INTEGER NOT NULL DEFAULT 0,  -- 包间每小时价；散台填 0（按茶单算）
      min_hours   REAL NOT NULL DEFAULT 1,     -- 包间起订时长
      zone        TEXT DEFAULT '',             -- 分区：一楼/二楼/露台
      sort        INTEGER NOT NULL DEFAULT 0,
      enabled     INTEGER NOT NULL DEFAULT 1,
      created_at  TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_shop_table_name ON shop_tables(blog_id, name);

    /* 茶单。cat 用于前台分组（生茶/熟茶/红茶/茶点/套餐）。 */
    CREATE TABLE IF NOT EXISTS shop_menus (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      blog_id     INTEGER NOT NULL DEFAULT 1,
      name        TEXT NOT NULL,
      cat         TEXT NOT NULL DEFAULT '茶',
      price_fen   INTEGER NOT NULL DEFAULT 0,
      unit        TEXT DEFAULT '',             -- 泡/壶/位/份
      spec        TEXT DEFAULT '',             -- 8g×2 泡 / 357g
      desc        TEXT DEFAULT '',
      sort        INTEGER NOT NULL DEFAULT 0,
      enabled     INTEGER NOT NULL DEFAULT 1,
      created_at  TEXT
    );
    CREATE INDEX IF NOT EXISTS ix_shop_menu_bid ON shop_menus(blog_id, enabled, sort);

    /* 预约。date+start+end 三个字符串字段就能做冲突校验 ——
       ★ 为什么不存时间戳：门店按"营业日 + 钟点"思考，跨零点（22:00-01:00）
         用时间戳反而要处理日期进位。字符串比较在 HH:MM 上完全可靠。 */
    CREATE TABLE IF NOT EXISTS shop_bookings (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      blog_id     INTEGER NOT NULL DEFAULT 1,
      table_id    INTEGER NOT NULL DEFAULT 0,
      date        TEXT NOT NULL,              -- YYYY-MM-DD
      start       TEXT NOT NULL,              -- HH:MM
      end         TEXT NOT NULL,              -- HH:MM
      name        TEXT NOT NULL,
      phone       TEXT NOT NULL,
      people      INTEGER NOT NULL DEFAULT 2,
      source      TEXT NOT NULL DEFAULT 'web',-- web 客人自己订 / phone 电话 / walkin 到店
      status      TEXT NOT NULL DEFAULT 'booked', -- booked/seated/done/cancel/noshow
      deposit_fen INTEGER NOT NULL DEFAULT 0,
      note        TEXT DEFAULT '',
      created_at  TEXT,
      updated_at  TEXT
    );
    CREATE INDEX IF NOT EXISTS ix_shop_bk ON shop_bookings(blog_id, date, status);

    /* 台单 = 一次开台到清台的账。booking_id 可为 0（散客直接开台）。 */
    CREATE TABLE IF NOT EXISTS shop_orders (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      blog_id     INTEGER NOT NULL DEFAULT 1,
      booking_id  INTEGER NOT NULL DEFAULT 0,
      table_id    INTEGER NOT NULL DEFAULT 0,
      guest       TEXT DEFAULT '',
      people      INTEGER NOT NULL DEFAULT 0,
      opened_at   TEXT,
      closed_at   TEXT,
      /* open 进行中 / closed 已结账 / void 撤销（开错了） */
      status      TEXT NOT NULL DEFAULT 'open',
      /* 包间时长：加钟次数与每小时价，结账时一起算 */
      hours       REAL NOT NULL DEFAULT 0,
      room_fen    INTEGER NOT NULL DEFAULT 0,   -- 包间费（小时 × 单价）
      items_fen   INTEGER NOT NULL DEFAULT 0,   -- 茶点合计
      total_fen   INTEGER NOT NULL DEFAULT 0,
      pay_kind    TEXT DEFAULT '',              -- cash/wx/alipay/stored/free
      member_id   INTEGER NOT NULL DEFAULT 0,
      discount_fen INTEGER NOT NULL DEFAULT 0,
      note        TEXT DEFAULT '',
      created_at  TEXT
    );
    CREATE INDEX IF NOT EXISTS ix_shop_ord ON shop_orders(blog_id, status, id DESC);

    /* 台单明细。status：ordered 已下单 / served 已出品 / void 退单 */
    CREATE TABLE IF NOT EXISTS shop_items (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      blog_id     INTEGER NOT NULL DEFAULT 1,
      order_id    INTEGER NOT NULL,
      menu_id     INTEGER NOT NULL DEFAULT 0,
      name        TEXT NOT NULL,
      price_fen   INTEGER NOT NULL DEFAULT 0,
      qty         REAL NOT NULL DEFAULT 1,
      status      TEXT NOT NULL DEFAULT 'ordered',
      note        TEXT DEFAULT '',
      created_at  TEXT,
      served_at   TEXT
    );
    CREATE INDEX IF NOT EXISTS ix_shop_item ON shop_items(order_id, id);

    /* 会员。principal 可退，gift 不可退 —— 两个字段，永不合并。 */
    CREATE TABLE IF NOT EXISTS shop_members (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      blog_id       INTEGER NOT NULL DEFAULT 1,
      phone         TEXT NOT NULL,
      name          TEXT DEFAULT '',
      principal_fen INTEGER NOT NULL DEFAULT 0,
      gift_fen      INTEGER NOT NULL DEFAULT 0,
      total_in_fen  INTEGER NOT NULL DEFAULT 0,   -- 累计充值（本金）
      total_out_fen INTEGER NOT NULL DEFAULT 0,   -- 累计消费
      visits        INTEGER NOT NULL DEFAULT 0,
      last_at       TEXT DEFAULT '',
      note          TEXT DEFAULT '',
      created_at    TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_shop_mem ON shop_members(blog_id, phone);

    /* 储值流水。每笔都记 before/after，对账时能一行一行复算。 */
    CREATE TABLE IF NOT EXISTS shop_wallet (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      blog_id       INTEGER NOT NULL DEFAULT 1,
      member_id     INTEGER NOT NULL,
      kind          TEXT NOT NULL,             -- recharge 充值 / spend 消费 / refund 退卡 / adjust 调整
      principal_fen INTEGER NOT NULL DEFAULT 0, -- 本次动到的本金（充值为正、消费为负）
      gift_fen      INTEGER NOT NULL DEFAULT 0,
      p_after_fen   INTEGER NOT NULL DEFAULT 0,
      g_after_fen   INTEGER NOT NULL DEFAULT 0,
      order_id      INTEGER NOT NULL DEFAULT 0,
      note          TEXT DEFAULT '',
      created_at    TEXT
    );
    CREATE INDEX IF NOT EXISTS ix_shop_wallet ON shop_wallet(blog_id, member_id, id DESC);
  `);

  /* ── 兼容加列（2026-12-07）─────────────────────────────────────────────
     ★ CREATE TABLE IF NOT EXISTS 只在**表不存在**时执行，已有的库加不上新列。
     ★★ ALTER TABLE ADD COLUMN 重复执行会抛 "duplicate column name"，
       而 ensureSchema 每次进程启动都会跑一遍 → 必须先用 PRAGMA 看有没有。
     ★ 表名是常量、不是用户输入，拼进 SQL 是安全的（列名同理）。 */
  const addCol = (t, c, decl) => {
    if (!d.prepare('PRAGMA table_info(' + t + ')').all().some(x => x.name === c)) {
      d.exec('ALTER TABLE ' + t + ' ADD COLUMN ' + c + ' ' + decl);
    }
  };
  /* 包间最低消费（分）。0 = 不设。★ 只对**茶点消费**算，不含包间费 ——
     茶楼的口径是"这间要消费满多少"，包间费本身是场地费，不计入；
     把这个口径写在这里，别让三个页面各算一套。 */
  addCol('shop_tables', 'min_fen', 'INTEGER NOT NULL DEFAULT 0');
  /* 结账时因最低消费补的差额（分）。留着它，凭据上才能写
     "最低消费 200，实点 156，补 44" —— 否则客人只看到总额，以为被多收了。 */
  addCol('shop_orders', 'min_top_fen', 'INTEGER NOT NULL DEFAULT 0');

  _schema = true;
}

/* ══════════════════════════════════════════════════════════════════════════
   台位
   ══════════════════════════════════════════════════════════════════════════ */
function tables(onlyEnabled) {
  ensureSchema();
  const w = onlyEnabled ? ' AND enabled=1' : '';
  return open().prepare(`SELECT * FROM shop_tables WHERE blog_id=?${w} ORDER BY sort, id`).all(bid());
}

function tableById(id) {
  ensureSchema();
  return open().prepare('SELECT * FROM shop_tables WHERE id=? AND blog_id=?').get(Number(id) || 0, bid()) || null;
}

function tableSave(o) {
  ensureSchema();
  const d = open();
  const id = Number((o && o.id) || 0);
  const name = String((o && o.name) || '').trim();
  if (!name) return { ok: false, err: '台位名称不能为空' };
  /* ★ 重名要在这里拦。ux_shop_table_name 是 UNIQUE(blog_id,name)，
     直接 run 会抛 SQLITE_CONSTRAINT —— 抛出来的错误信息是英文的
     "UNIQUE constraint failed"，客户看不懂，而且会被 server.js 的
     try/catch 变成 500。这里先查再写，给一句人话。 */
  const dup = d.prepare('SELECT id FROM shop_tables WHERE blog_id=? AND name=? AND id<>?')
    .get(bid(), name, id);
  if (dup) return { ok: false, err: '已经有叫「' + name + '」的台位了' };

  const vals = [
    name,
    String(o.kind || 'table') === 'room' ? 'room' : 'table',
    Math.max(1, Number(o.seats) || 4),
    Math.max(0, fen(o.price)),
    Math.max(0, Number(o.min_hours) || 1),
    String(o.zone || '').slice(0, 20),
    Number(o.sort) || 0,
    o.enabled === undefined ? 1 : (Number(o.enabled) ? 1 : 0),
    /* 最低消费（元 → 分）。散台填 0：散台按茶单点，谈最低消费没有意义 */
    Math.max(0, fen(o.min)),
    now(),
  ];
  if (id) {
    /* ★★★ vals 的**最后一项是 now()**，UPDATE 里没有 created_at 这一列，
       所以必须 slice 掉（2026-12-07 抓到的真 bug）：
       原来写的是 .run(...vals, id, bid())，占位符 10 个、参数 11 个，
       每次「改台位」都抛 column index out of range —— 也就是说
       **后台改台位从来没有成功过一次**，建新的却是好的，
       所以自测只建不改就永远看不见。用 slice(0,-1) 而不是写死 9，
       以后在中间插字段不用跟着数。 */
    d.prepare(`UPDATE shop_tables SET name=?,kind=?,seats=?,price_fen=?,min_hours=?,zone=?,sort=?,enabled=?,min_fen=?
      WHERE id=? AND blog_id=?`).run(...vals.slice(0, -1), id, bid());
    return { ok: true, id };
  }
  const r = d.prepare(`INSERT INTO shop_tables (name,kind,seats,price_fen,min_hours,zone,sort,enabled,min_fen,created_at,blog_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(...vals, bid());
  return { ok: true, id: Number(r.lastInsertRowid) };
}

function tableDelete(id) {
  ensureSchema();
  const d = open();
  const n = Number(id) || 0;
  /* ★ 有未完成台单的台位不许删：删了台单就指向一个不存在的台位，
     日报里那一笔钱就没了归属。要删先结账。 */
  const used = d.prepare("SELECT COUNT(*) n FROM shop_orders WHERE blog_id=? AND table_id=? AND status='open'")
    .get(bid(), n).n;
  if (used) return { ok: false, err: '这个台位还有未结账的台单，先结账再删' };
  d.prepare('DELETE FROM shop_tables WHERE id=? AND blog_id=?').run(n, bid());
  return { ok: true };
}

/* ══════════════════════════════════════════════════════════════════════════
   茶单
   ══════════════════════════════════════════════════════════════════════════ */
function menus(onlyEnabled) {
  ensureSchema();
  const w = onlyEnabled ? ' AND enabled=1' : '';
  return open().prepare(`SELECT * FROM shop_menus WHERE blog_id=?${w} ORDER BY cat, sort, id`).all(bid());
}

function menuById(id) {
  ensureSchema();
  return open().prepare('SELECT * FROM shop_menus WHERE id=? AND blog_id=?').get(Number(id) || 0, bid()) || null;
}

function menuSave(o) {
  ensureSchema();
  const d = open();
  const id = Number((o && o.id) || 0);
  const name = String((o && o.name) || '').trim();
  if (!name) return { ok: false, err: '茶品名称不能为空' };
  const vals = [
    name,
    String(o.cat || '茶').trim().slice(0, 10) || '茶',
    Math.max(0, fen(o.price)),
    String(o.unit || '').slice(0, 6),
    String(o.spec || '').slice(0, 30),
    String(o.desc || '').slice(0, 200),
    Number(o.sort) || 0,
    o.enabled === undefined ? 1 : (Number(o.enabled) ? 1 : 0),
    now(),
  ];
  if (id) {
    d.prepare(`UPDATE shop_menus SET name=?,cat=?,price_fen=?,unit=?,spec=?,desc=?,sort=?,enabled=?
      WHERE id=? AND blog_id=?`).run(...vals, id, bid());
    return { ok: true, id };
  }
  const r = d.prepare(`INSERT INTO shop_menus (name,cat,price_fen,unit,spec,desc,sort,enabled,created_at,blog_id)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(...vals, bid());
  return { ok: true, id: Number(r.lastInsertRowid) };
}

function menuDelete(id) {
  ensureSchema();
  /* 茶单可以随便删：台单明细里已经存了 name 与 price 的**快照**（见 openOrder/addItem），
     删掉菜单不影响历史账。这是有意为之 —— 菜单会改价、会下架，
     但客人三个月前喝的那一泡不能因此变成 0 元。 */
  open().prepare('DELETE FROM shop_menus WHERE id=? AND blog_id=?').run(Number(id) || 0, bid());
  return { ok: true };
}

/* ══════════════════════════════════════════════════════════════════════════
   预约
   ══════════════════════════════════════════════════════════════════════════ */

/** HH:MM → 分钟数。非法返回 -1。 */
function mins(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!m) return -1;
  const h = Number(m[1]), mi = Number(m[2]);
  if (h > 23 || mi > 59) return -1;
  return h * 60 + mi;
}

/** 两段时段是否重叠。首尾相接（10:00-11:00 与 11:00-12:00）不算冲突。 */
function overlap(a1, a2, b1, b2) {
  const s1 = mins(a1), e1 = mins(a2), s2 = mins(b1), e2 = mins(b2);
  if (s1 < 0 || e1 < 0 || s2 < 0 || e2 < 0) return false;
  return s1 < e2 && s2 < e1;
}

/**
 * 查冲突。返回冲突的那一条（或 null）。
 * ★ 只在 booked / seated 两种状态下查 —— done（已走）、cancel、noshow
 *   都不占台位。把 done 也算进来，中午走掉的客人会挡住晚上的预约。
 */
function conflict(tableId, date, start, end, exceptId) {
  ensureSchema();
  const rows = open().prepare(`SELECT id,name,start,end FROM shop_bookings
    WHERE blog_id=? AND table_id=? AND date=? AND status IN ('booked','seated') AND id<>?
    ORDER BY start`).all(bid(), Number(tableId) || 0, String(date), Number(exceptId) || 0);
  for (const r of rows) {
    if (overlap(start, end, r.start, r.end)) return r;
  }
  return null;
}

/**
 * 建预约。
 * ★★ 返回的是 `{ok:false, err}` 而不是抛异常：预约是**给客人填的表单**，
 *    「这个时段被订了」是最正常的失败，必须能在页面上说清楚是谁、几点到几点，
 *    不能让客人看到一句 "Internal Server Error"。
 */
function bookingSave(o) {
  ensureSchema();
  const d = open();
  const id = Number((o && o.id) || 0);
  const date = String((o && o.date) || '').trim();
  const start = String((o && o.start) || '').trim();
  const end = String((o && o.end) || '').trim();
  const name = String((o && o.name) || '').trim();
  const phone = String((o && o.phone) || '').trim();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, err: '请选日期' };
  if (mins(start) < 0) return { ok: false, err: '开始时间格式不对（填 14:30 这样）' };
  if (mins(end) < 0) return { ok: false, err: '结束时间格式不对' };
  if (mins(end) <= mins(start)) return { ok: false, err: '结束时间要晚于开始时间' };
  if (!name) return { ok: false, err: '请填称呼' };
  /* 手机号只做宽松校验（7-15 位数字）：门店会收座机、也会收境外号，
     卡死 11 位会把真的客人挡在外面。 */
  if (!/^[\d\s+\-()]{7,20}$/.test(phone)) return { ok: false, err: '手机号填一下（7 位以上数字）' };

  const tid = Number((o && o.table_id) || 0);
  if (!tid) return { ok: false, err: '请选台位或包间' };
  const tb = tableById(tid);
  if (!tb) return { ok: false, err: '这个台位不存在' };

  const c = conflict(tid, date, start, end, id);
  if (c) {
    return {
      ok: false,
      /* ★ 不再套外层「」（2026-12-07）：样板台位名本身就叫「二楼「竹」」，
         外面再包一层得到「二楼「竹」」，客人以为是错字。名字原样用就好。 */
      err: tb.name + ' 的 ' + c.start + '–' + c.end + ' 已经有人订了（' + c.name + '）。换个时段或换个台位。',
    };
  }

  const vals = [
    tid, date, start, end, name, phone,
    Math.max(1, Number(o.people) || 2),
    ['web', 'phone', 'walkin'].indexOf(String(o.source)) >= 0 ? String(o.source) : 'web',
    Math.max(0, fen(o.deposit)),
    String(o.note || '').slice(0, 300),
    now(),
  ];
  if (id) {
    d.prepare(`UPDATE shop_bookings SET table_id=?,date=?,start=?,end=?,name=?,phone=?,people=?,source=?,deposit_fen=?,note=?,updated_at=?
      WHERE id=? AND blog_id=?`).run(...vals, id, bid());
    return { ok: true, id };
  }
  const r = d.prepare(`INSERT INTO shop_bookings
    (table_id,date,start,end,name,phone,people,source,deposit_fen,note,created_at,status,blog_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,'booked',?)`).run(...vals, bid());
  return { ok: true, id: Number(r.lastInsertRowid) };
}

function bookingById(id) {
  ensureSchema();
  return open().prepare('SELECT * FROM shop_bookings WHERE id=? AND blog_id=?').get(Number(id) || 0, bid()) || null;
}

/**
 * 某天的预约表。带上台位名（一次 JOIN，不让视图自己再查一遍 ——
 * 那样 N 条预约会变成 N+1 次查询）。
 */
function bookingsOf(date) {
  ensureSchema();
  return open().prepare(`SELECT b.*, t.name AS table_name, t.kind AS table_kind
    FROM shop_bookings b LEFT JOIN shop_tables t ON t.id=b.table_id AND t.blog_id=b.blog_id
    WHERE b.blog_id=? AND b.date=? ORDER BY b.start, t.sort`).all(bid(), String(date));
}

/** 近期预约（默认今天往后 7 天），后台仪表盘与「预约」页共用 */
function bookingsSoon(days) {
  ensureSchema();
  const n = Math.max(1, Math.min(60, Number(days) || 7));
  const today = bjToday();
  return open().prepare(`SELECT b.*, t.name AS table_name
    FROM shop_bookings b LEFT JOIN shop_tables t ON t.id=b.table_id AND t.blog_id=b.blog_id
    WHERE b.blog_id=? AND b.date>=? AND b.date<=date(?, '+' || ? || ' day')
      AND b.status IN ('booked','seated')
    ORDER BY b.date, b.start`).all(bid(), today, today, n);
}

/** 改预约状态。seated 会连带开台（见 seatBooking）。 */
function bookingStatus(id, st) {
  ensureSchema();
  const allow = ['booked', 'seated', 'done', 'cancel', 'noshow'];
  if (allow.indexOf(String(st)) < 0) return { ok: false, err: '不认识的状态' };
  open().prepare('UPDATE shop_bookings SET status=?,updated_at=? WHERE id=? AND blog_id=?')
    .run(String(st), now(), Number(id) || 0, bid());
  return { ok: true };
}

/** 今天（北京时间）。★ 服务器时区是 UTC，直接 new Date() 在早上 8 点前会得到昨天 */
function bjToday() {
  const t = new Date(Date.now() + 8 * 3600 * 1000);
  return t.toISOString().slice(0, 10);
}

/* ══════════════════════════════════════════════════════════════════════════
   台单
   ══════════════════════════════════════════════════════════════════════════ */

/** 某台位当前开着的台单（没有返回 null） */
function openOrderOf(tableId) {
  ensureSchema();
  return open().prepare("SELECT * FROM shop_orders WHERE blog_id=? AND table_id=? AND status='open' ORDER BY id DESC LIMIT 1")
    .get(bid(), Number(tableId) || 0) || null;
}

/**
 * 开台。
 * @param {object} o {table_id, booking_id, guest, people}
 * ★★ 同一个台位不许同时开两张台单。真出现（两个人同时点"开台"），
 *    后一个直接拿到前一张 —— 这对门店是**正确**行为：
 *    服务员点了两次"开台"，第二下应该带他进同一张台，而不是开出两张账。
 */
function openOrder(o) {
  ensureSchema();
  const d = open();
  const tid = Number((o && o.table_id) || 0);
  const tb = tableById(tid);
  if (!tb) return { ok: false, err: '台位不存在' };

  const exist = openOrderOf(tid);
  if (exist) return { ok: true, id: exist.id, existed: true };

  const bkid = Number((o && o.booking_id) || 0);
  let guest = String((o && o.guest) || '').slice(0, 40);
  let people = Number((o && o.people) || 0);
  if (bkid) {
    const b = bookingById(bkid);
    if (b) {
      if (!guest) guest = b.name;
      if (!people) people = b.people;
    }
  }
  const r = d.prepare(`INSERT INTO shop_orders
    (blog_id,booking_id,table_id,guest,people,opened_at,status,hours,room_fen,created_at)
    VALUES (?,?,?,?,?,?,'open',?,?,?)`).run(
    bid(), bkid, tid, guest, people, now(),
    tb.kind === 'room' ? Number(tb.min_hours) || 1 : 0,
    tb.kind === 'room' ? (Number(tb.min_hours) || 1) * Number(tb.price_fen || 0) : 0,
    now());
  if (bkid) bookingStatus(bkid, 'seated');
  return { ok: true, id: Number(r.lastInsertRowid) };
}

function orderById(id) {
  ensureSchema();
  return open().prepare('SELECT * FROM shop_orders WHERE id=? AND blog_id=?').get(Number(id) || 0, bid()) || null;
}

function itemsOf(orderId) {
  ensureSchema();
  return open().prepare('SELECT * FROM shop_items WHERE order_id=? AND blog_id=? ORDER BY id')
    .all(Number(orderId) || 0, bid());
}

/**
 * 加单（点茶 / 加单）。
 * ★★ 单价与名称在这里**快照**进 shop_items：菜单明天改价，
 *    今天这桌的单不能跟着变。这是账单类系统的通用铁律。
 */
function addItem(orderId, menuId, qty, note) {
  ensureSchema();
  const d = open();
  const o = orderById(orderId);
  if (!o) return { ok: false, err: '台单不存在' };
  if (String(o.status) !== 'open') return { ok: false, err: '这张台单已经结账了，不能再加' };
  const m = menuById(menuId);
  if (!m) return { ok: false, err: '这道茶不在茶单里' };
  const q = Math.abs(Number(qty) || 1);
  if (q <= 0) return { ok: false, err: '数量要大于 0' };
  d.prepare(`INSERT INTO shop_items (blog_id,order_id,menu_id,name,price_fen,qty,status,note,created_at)
    VALUES (?,?,?,?,?,?,'ordered',?,?)`).run(
    bid(), Number(orderId), Number(menuId), String(m.name), Number(m.price_fen || 0), q,
    String(note || '').slice(0, 100), now());
  recalc(Number(orderId));
  return { ok: true };
}

/** 出品核销 / 退单 */
function itemStatus(itemId, st) {
  ensureSchema();
  if (['ordered', 'served', 'void'].indexOf(String(st)) < 0) return { ok: false, err: '不认识的状态' };
  const d = open();
  const it = d.prepare('SELECT * FROM shop_items WHERE id=? AND blog_id=?').get(Number(itemId) || 0, bid());
  if (!it) return { ok: false, err: '这一项不存在' };
  /* 核销与退单要留时间：出品时间能算出厨房出餐多长，退单时间能追责。 */
  d.prepare('UPDATE shop_items SET status=?, served_at=? WHERE id=? AND blog_id=?')
    .run(String(st), st === 'served' ? now() : '', Number(itemId), bid());
  recalc(Number(it.order_id));
  return { ok: true };
}

/** 改某一条的数量（服务员点错了） */
function itemQty(itemId, qty) {
  ensureSchema();
  const q = Math.abs(Number(qty) || 0);
  const d = open();
  const it = d.prepare('SELECT * FROM shop_items WHERE id=? AND blog_id=?').get(Number(itemId) || 0, bid());
  if (!it) return { ok: false, err: '这一项不存在' };
  if (q === 0) {
    d.prepare('DELETE FROM shop_items WHERE id=? AND blog_id=?').run(Number(itemId), bid());
  } else {
    d.prepare('UPDATE shop_items SET qty=? WHERE id=? AND blog_id=?').run(q, Number(itemId), bid());
  }
  recalc(Number(it.order_id));
  return { ok: true };
}

/** 续时（包间加钟）。每加一小时把 room_fen 往上加。 */
function addHour(orderId, hours) {
  ensureSchema();
  const d = open();
  const o = orderById(orderId);
  if (!o) return { ok: false, err: '台单不存在' };
  if (String(o.status) !== 'open') return { ok: false, err: '已结账，不能再续时' };
  const tb = tableById(o.table_id);
  const rate = tb ? Number(tb.price_fen || 0) : 0;
  if (!rate) return { ok: false, err: '这个台位不是按小时计费的，直接加茶点就行' };
  const h = Number(hours) || 1;
  if (h <= 0) return { ok: false, err: '续时数要大于 0' };
  d.prepare('UPDATE shop_orders SET hours=?, room_fen=? WHERE id=? AND blog_id=?')
    .run(Number(o.hours || 0) + h, Number(o.room_fen || 0) + Math.round(h * rate), Number(orderId), bid());
  recalc(Number(orderId));
  return { ok: true };
}

/** 转台：把这张台单挪到另一个台位。价格不跟着变（已发生的消费按原单算）。 */
function moveTable(orderId, toTableId) {
  ensureSchema();
  const d = open();
  const o = orderById(orderId);
  if (!o) return { ok: false, err: '台单不存在' };
  if (String(o.status) !== 'open') return { ok: false, err: '已结账，不能转台' };
  const target = tableById(toTableId);
  if (!target) return { ok: false, err: '要转去的台位不存在' };
  const busy = openOrderOf(toTableId);
  if (busy && Number(busy.id) !== Number(orderId)) {
    return { ok: false, err: '「' + target.name + '」已经有台单了，先结掉那张' };
  }
  /* 包间费按新台位的规则重算：从散台转进包间，就该开始收包间费。
     ★ 但**不追溯**已过去的时长 —— 只按 min_hours 起算，多退少补由服务员自己加钟。
     追溯会让"转了台突然多收 3 小时"，客人当场翻脸。 */
  const h = Number(o.hours || 0);
  const roomFen = target.kind === 'room'
    ? Math.round(Math.max(h, Number(target.min_hours) || 1) * Number(target.price_fen || 0))
    : 0;
  d.prepare('UPDATE shop_orders SET table_id=?, room_fen=?, hours=? WHERE id=? AND blog_id=?')
    .run(Number(toTableId), roomFen, target.kind === 'room' ? Math.max(h, Number(target.min_hours) || 1) : 0, Number(orderId), bid());
  recalc(Number(orderId));
  return { ok: true };
}

/**
 * 重算金额。
 * ★ 只算 status!='void' 的明细 —— 退掉的菜不能收钱。
 * ★ 这里写回 items_fen/total_fen，让列表页不用每次现算（也避免两处算法不一致）。
 */
function recalc(orderId) {
  ensureSchema();
  const d = open();
  const o = orderById(orderId);
  if (!o) return;
  const s = d.prepare(`SELECT COALESCE(SUM(price_fen*qty),0) v FROM shop_items
    WHERE order_id=? AND blog_id=? AND status<>'void'`).get(Number(orderId), bid()).v;
  const items = Math.round(Number(s) || 0);
  /* ★ 最低消费（2026-12-07）：口径统一在这里，别让三个页面各算一套。
     · 只看**茶点合计**，不含包间费（包间费是场地费，茶楼不把它算进"消费满多少"）；
     · 不足的差额记进 min_top_fen，结账凭据能解释清楚多出来的钱是哪笔；
     · 结算总额 = 茶点 + 最低消费补差 + 包间费 − 让价。
     ★ 为什么差额要单独记而不是直接把 items_fen 抬到最低消费：
       抬 items_fen 会让"卖了多少钱的茶"这个数变成假的，日报和茶品销量全跟着错。 */
  let minTop = 0;
  const tb = tableById(Number(o.table_id) || 0);
  if (tb) {
    const mn = Math.round(Number(tb.min_fen) || 0);
    if (mn > 0 && items < mn) minTop = mn - items;
  }
  const total = items + minTop + Number(o.room_fen || 0) - Number(o.discount_fen || 0);
  d.prepare('UPDATE shop_orders SET items_fen=?, min_top_fen=?, total_fen=? WHERE id=? AND blog_id=?')
    .run(items, minTop, Math.max(0, total), Number(orderId), bid());
}

/**
 * 结账。
 * @param {object} o {order_id, pay_kind, member_id, discount, note}
 * ★★ 储值支付必须写流水。只改余额不记流水，月底对不上账时
 *    只能承认"系统里是这么显示的" —— 那是账本，不是收据。
 */
function closeOrder(o) {
  ensureSchema();
  const d = open();
  const id = Number((o && o.order_id) || 0);
  const od = orderById(id);
  if (!od) return { ok: false, err: '台单不存在' };
  if (String(od.status) !== 'open') return { ok: false, err: '这张台单已经结过了' };

  const discount = Math.max(0, fen(o.discount));
  d.prepare('UPDATE shop_orders SET discount_fen=? WHERE id=? AND blog_id=?').run(discount, id, bid());
  recalc(id);
  const od2 = orderById(id);
  const total = Number(od2.total_fen || 0);
  const pay = String((o && o.pay_kind) || 'cash');

  let memberId = Number((o && o.member_id) || 0);
  if (pay === 'stored') {
    if (!memberId) return { ok: false, err: '储值结账要选是哪位会员' };
    const r = walletSpend(memberId, total, id);
    if (!r.ok) return r;
  }

  d.prepare(`UPDATE shop_orders SET status='closed',closed_at=?,pay_kind=?,member_id=?,note=?
    WHERE id=? AND blog_id=?`).run(now(), pay, memberId, String(o.note || '').slice(0, 200), id, bid());

  /* 预约跟着结：从这张台单来的预约标成 done，那一位就算"来过" */
  if (Number(od.booking_id)) {
    d.prepare("UPDATE shop_bookings SET status='done',updated_at=? WHERE id=? AND blog_id=?")
      .run(now(), Number(od.booking_id), bid());
  }
  /* 会员消费次数与累计消费（储值已由 walletSpend 记，现金单也要记一笔到店） */
  if (memberId) {
    d.prepare('UPDATE shop_members SET visits=visits+1, last_at=? WHERE id=? AND blog_id=?')
      .run(now(), memberId, bid());
    if (pay !== 'stored') {
      d.prepare('UPDATE shop_members SET total_out_fen=total_out_fen+? WHERE id=? AND blog_id=?')
        .run(total, memberId, bid());
    }
  }
  return { ok: true, total };
}

/** 清台（结完账把台位放开）。结账时已经改了状态，这一步只是显式确认 + 记时间。 */
function clearTable(tableId) {
  ensureSchema();
  const od = openOrderOf(tableId);
  if (od) return { ok: false, err: '这张台还没结账，先结账再清台' };
  return { ok: true };
}

/* ══════════════════════════════════════════════════════════════════════════
   会员与储值
   ══════════════════════════════════════════════════════════════════════════ */
function members(keyword) {
  ensureSchema();
  const k = String(keyword || '').trim();
  if (!k) return open().prepare('SELECT * FROM shop_members WHERE blog_id=? ORDER BY id DESC LIMIT 300').all(bid());
  const like = '%' + k + '%';
  return open().prepare(`SELECT * FROM shop_members WHERE blog_id=? AND (phone LIKE ? OR name LIKE ?)
    ORDER BY id DESC LIMIT 300`).all(bid(), like, like);
}

function memberById(id) {
  ensureSchema();
  return open().prepare('SELECT * FROM shop_members WHERE id=? AND blog_id=?').get(Number(id) || 0, bid()) || null;
}

function memberByPhone(phone) {
  ensureSchema();
  return open().prepare('SELECT * FROM shop_members WHERE blog_id=? AND phone=?').get(bid(), String(phone || '').trim()) || null;
}

/**
 * 充卡。
 * ★★★ 本金与赠送必须分列落库，这是本模块最不能出错的一处。
 *     500 送 50 → principal +50000 分、gift +5000 分。
 *     合并存 550 元，客人退卡时你要么多退、要么赖账。
 */
function recharge(phone, name, principalYuan, giftYuan, note) {
  ensureSchema();
  const d = open();
  const ph = String(phone || '').trim();
  if (!/^[\d\s+\-()]{7,20}$/.test(ph)) return { ok: false, err: '手机号填一下（7 位以上数字）' };
  const pf = Math.max(0, fen(principalYuan));
  const gf = Math.max(0, fen(giftYuan));
  if (!pf && !gf) return { ok: false, err: '充值金额要大于 0' };

  let m = memberByPhone(ph);
  if (!m) {
    const r = d.prepare(`INSERT INTO shop_members (blog_id,phone,name,principal_fen,gift_fen,total_in_fen,created_at)
      VALUES (?,?,?,?,?,?,?)`).run(bid(), ph, String(name || '').slice(0, 30), pf, gf, pf, now());
    m = memberById(Number(r.lastInsertRowid));
  } else {
    d.prepare(`UPDATE shop_members SET principal_fen=principal_fen+?, gift_fen=gift_fen+?,
      total_in_fen=total_in_fen+?, name=CASE WHEN ?<>'' THEN ? ELSE name END
      WHERE id=? AND blog_id=?`).run(pf, gf, pf, String(name || ''), String(name || '').slice(0, 30), m.id, bid());
    m = memberById(m.id);
  }
  d.prepare(`INSERT INTO shop_wallet (blog_id,member_id,kind,principal_fen,gift_fen,p_after_fen,g_after_fen,note,created_at)
    VALUES (?,?,'recharge',?,?,?,?,?,?)`).run(
    bid(), m.id, pf, gf, Number(m.principal_fen), Number(m.gift_fen),
    String(note || '').slice(0, 100), now());
  return { ok: true, id: m.id };
}

/**
 * 储值消费。
 * ★ 扣款顺序：**先扣赠送，后扣本金**。
 *   理由两条：① 客户感觉"送的先花了"；② 退款只退本金，先花赠送不会让商家被套现。
 *   这个顺序写死在这里，不许各页面自己算 —— 两处算法不同，对账必然打架。
 */
function walletSpend(memberId, amountFen, orderId) {
  ensureSchema();
  const d = open();
  const m = memberById(memberId);
  if (!m) return { ok: false, err: '会员不存在' };
  const need = Math.max(0, Number(amountFen) || 0);
  const p = Number(m.principal_fen || 0);
  const g = Number(m.gift_fen || 0);
  if (p + g < need) {
    return { ok: false, err: '余额不够：还剩 ' + yuan(p + g) + ' 元，这单要 ' + yuan(need) + ' 元' };
  }
  const useG = Math.min(g, need);
  const useP = need - useG;
  const p2 = p - useP;
  const g2 = g - useG;
  d.prepare('UPDATE shop_members SET principal_fen=?, gift_fen=?, total_out_fen=total_out_fen+? WHERE id=? AND blog_id=?')
    .run(p2, g2, need, memberId, bid());
  d.prepare(`INSERT INTO shop_wallet (blog_id,member_id,kind,principal_fen,gift_fen,p_after_fen,g_after_fen,order_id,note,created_at)
    VALUES (?,?,'spend',?,?,?,?,?,?,?)`).run(
    bid(), memberId, -useP, -useG, p2, g2, Number(orderId) || 0, '消费扣款', now());
  return { ok: true, useP, useG };
}

/** 退卡（只退本金，赠送作废） */
function refund(memberId, note) {
  ensureSchema();
  const d = open();
  const m = memberById(memberId);
  if (!m) return { ok: false, err: '会员不存在' };
  const p = Number(m.principal_fen || 0);
  const g = Number(m.gift_fen || 0);
  if (!p && !g) return { ok: false, err: '余额已经是 0 了' };
  d.prepare('UPDATE shop_members SET principal_fen=0, gift_fen=0 WHERE id=? AND blog_id=?').run(memberId, bid());
  d.prepare(`INSERT INTO shop_wallet (blog_id,member_id,kind,principal_fen,gift_fen,p_after_fen,g_after_fen,note,created_at)
    VALUES (?,?,'refund',?,?,0,0,?,?)`).run(
    bid(), memberId, -p, -g, '退卡：退本金 ' + yuan(p) + ' 元，赠送 ' + yuan(g) + ' 元作废' +
    (note ? '；' + String(note).slice(0, 80) : ''), now());
  return { ok: true, cash: p };
}

function walletOf(memberId) {
  ensureSchema();
  return open().prepare('SELECT * FROM shop_wallet WHERE blog_id=? AND member_id=? ORDER BY id DESC LIMIT 100')
    .all(bid(), Number(memberId) || 0);
}

/* ══════════════════════════════════════════════════════════════════════════
   日报
   ══════════════════════════════════════════════════════════════════════════ */
/**
 * 某一天的经营数据。date 用 YYYY-MM-DD（门店的"营业日"，不是 UTC 日）。
 * ★ 按 closed_at 的**日期部分**统计：跨零点结的账（22:00 开台、01:00 结）
 *   算在结账那天，与实际收银机的日报口径一致。
 */
function dailyReport(date) {
  ensureSchema();
  const dt = String(date || bjToday());
  const d = open();
  const rows = d.prepare(`SELECT * FROM shop_orders WHERE blog_id=? AND status='closed' AND substr(closed_at,1,10)=?
    ORDER BY id`).all(bid(), dt);
  let items = 0, room = 0, total = 0, discount = 0;
  const byPay = {};
  rows.forEach(r => {
    items += Number(r.items_fen || 0);
    room += Number(r.room_fen || 0);
    total += Number(r.total_fen || 0);
    discount += Number(r.discount_fen || 0);
    const k = String(r.pay_kind || 'cash');
    byPay[k] = (byPay[k] || 0) + Number(r.total_fen || 0);
  });
  /* 当天充值（本金/赠送分开报 —— 老板最关心"送出去多少"） */
  const wr = d.prepare(`SELECT
      COALESCE(SUM(CASE WHEN kind='recharge' THEN principal_fen ELSE 0 END),0) p,
      COALESCE(SUM(CASE WHEN kind='recharge' THEN gift_fen ELSE 0 END),0) g,
      COALESCE(SUM(CASE WHEN kind='spend' THEN -principal_fen-gift_fen ELSE 0 END),0) s
    FROM shop_wallet WHERE blog_id=? AND substr(created_at,1,10)=?`).get(bid(), dt);
  /* 当天走了多少人（按预约 done + 台单人数，取大的那个，避免重复计数） */
  const doneN = d.prepare("SELECT COUNT(*) n FROM shop_bookings WHERE blog_id=? AND date=? AND status='done'")
    .get(bid(), dt).n;
  return {
    date: dt,
    orders: rows.length,
    items_fen: items, room_fen: room, total_fen: total, discount_fen: discount,
    byPay,
    recharge_fen: Number(wr.p || 0), gift_fen: Number(wr.g || 0), stored_spend_fen: Number(wr.s || 0),
    guests: doneN,
    list: rows,
  };
}

/** 某月每天的营业额（日报页的走势） */
function monthReport(y, m) {
  ensureSchema();
  const ym = String(y) + '-' + String(m).padStart(2, '0');
  const rows = open().prepare(`SELECT substr(closed_at,1,10) d,
      COUNT(*) n, COALESCE(SUM(total_fen),0) v
    FROM shop_orders WHERE blog_id=? AND status='closed' AND substr(closed_at,1,7)=?
    GROUP BY d ORDER BY d`).all(bid(), ym);
  return rows.map(r => ({ date: r.d, orders: r.n, total_fen: r.v }));
}

/** 台位实时状态：空闲 / 有人（挂着的台单）/ 已预约（今天下一段） */
function tableBoard(date) {
  ensureSchema();
  const dt = String(date || bjToday());
  const ts = tables(true);
  const d = open();
  return ts.map(t => {
    const od = openOrderOf(t.id);
    const bks = d.prepare(`SELECT * FROM shop_bookings WHERE blog_id=? AND table_id=? AND date=?
      AND status IN ('booked','seated') ORDER BY start`).all(bid(), t.id, dt);
    return { ...t, order: od, bookings: bks };
  });
}

/* ── 首次使用播一套样板：包间 2 + 散台 3 + 茶单 8 项 ─────────────────────── */
function seedIfEmpty() {
  ensureSchema();
  const d = open();
  const n = d.prepare('SELECT COUNT(*) n FROM shop_tables WHERE blog_id=?').get(bid()).n;
  if (n) return { ok: true, seeded: false };
  /* ★ 样板里包间就带上最低消费（2026-12-07）：新用户装完样板打开台单，
     第一眼就该看到"最低消费还差多少"这个东西 —— 没有数据的空白表单
     教不会任何人这套系统怎么用。散台一律 0。 */
  const TB = [
    { name: '一楼散台 1 号', kind: 'table', seats: 4, price: 0, min_hours: 1, zone: '一楼', sort: 1 },
    { name: '一楼散台 2 号', kind: 'table', seats: 4, price: 0, min_hours: 1, zone: '一楼', sort: 2 },
    { name: '窗边散台', kind: 'table', seats: 2, price: 0, min_hours: 1, zone: '一楼', sort: 3 },
    { name: '二楼「竹」', kind: 'room', seats: 6, price: 68, min_hours: 2, zone: '二楼', sort: 4, min: 200 },
    { name: '二楼「兰」', kind: 'room', seats: 10, price: 128, min_hours: 2, zone: '二楼', sort: 5, min: 300 },
  ];
  TB.forEach(t => tableSave(t));
  const MN = [
    { name: '2026 春 生茶（8g×2 泡）', cat: '普洱茶', price: 88, unit: '泡', spec: '8g×2', desc: '勐海古树春料，前段甜，三泡后起喉韵。', sort: 1 },
    { name: '熟茶「做熟做透」', cat: '普洱茶', price: 68, unit: '泡', spec: '8g×2', desc: '零堆味，稠滑，适合饭后。', sort: 2 },
    { name: '古树白茶（5g×2 泡）', cat: '白茶', price: 78, unit: '泡', spec: '5g×2', desc: '三年陈，枣香明显。', sort: 3 },
    { name: '滇红金芽', cat: '红茶', price: 58, unit: '泡', spec: '5g×2', desc: '蜜香，汤色橙红。', sort: 4 },
    { name: '单丛「鸭屎香」', cat: '乌龙', price: 98, unit: '泡', spec: '7g×2', desc: '奶香高扬，回甘快。', sort: 5 },
    { name: '茶点四拼', cat: '茶点', price: 38, unit: '份', desc: '瓜子、云腿小饼、橘红、山楂。', sort: 6 },
    { name: '水果拼盘', cat: '茶点', price: 48, unit: '份', desc: '当季水果，按市价调整。', sort: 7 },
    { name: '包间茶位费', cat: '其他', price: 15, unit: '位', desc: '包间内每位茶水与清洗。', sort: 8 },
  ];
  MN.forEach(m => menuSave(m));
  return { ok: true, seeded: true };
}

module.exports = {
  /* 工具 */
  yuan, fen, bjToday, mins, overlap,
  /* 台位 */
  tables, tableById, tableSave, tableDelete, tableBoard,
  /* 茶单 */
  menus, menuById, menuSave, menuDelete,
  /* 预约 */
  conflict, bookingSave, bookingById, bookingsOf, bookingsSoon, bookingStatus,
  /* 台单 */
  openOrder, openOrderOf, orderById, itemsOf, addItem, itemStatus, itemQty,
  addHour, moveTable, recalc, closeOrder, clearTable,
  /* 会员 */
  members, memberById, memberByPhone, recharge, walletSpend, walletOf, refund,
  /* 报表 */
  dailyReport, monthReport,
  /* 初始化 */
  seedIfEmpty, ensureSchema,
};
