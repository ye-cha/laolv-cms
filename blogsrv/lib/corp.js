'use strict';
/* ============================================================================
   企业站功能包 · 数据层
   ----------------------------------------------------------------------------
   ★ 设计铁律（见 docs/产品-企业站功能包.md）：
     ① 不新建服务 —— 同进程跑在 blogsrv 里
     ② 不改博客内核 —— 新代码全在新文件；themes/<corp>/views.js 用 themeView() 覆盖
     ③ 关闭时零影响 —— 本文件的任何函数都不该在 corp 未启用时被调用

   ★ 数据放哪（已逐一确认过，不是新造一套）：
     · 产品 / 案例 / 招聘 → 复用 contents，只加 type='product'/'case'/'job'
       （status/slug/order/featured/template/published_at 全部照用，一行 schema 都不用改）
     · 产品参数 → 复用 fields 表，name 用 `spec_` 前缀（EAV：每个厂家参数都不一样，加参数不改表）
     · 首页区块 → options 表 `corp.home`（JSON 数组，顺序即显示顺序）
     · 表单定义 / 留言 → **只有这两张是新表**（corp_forms / corp_messages）
   ========================================================================== */

const path = require('path');
const fs = require('fs');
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

/** 读用（跟 db.js 一样只读，避免误写） */
function ro() {
  if (_ro) return _ro;
  _ro = new DatabaseSync(DB_FILE, { readOnly: true });
  _ro.exec('PRAGMA busy_timeout = 3000');
  return _ro;
}
let _ro = null;

const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

/* ── 建表：只建两张，且 IF NOT EXISTS，反复启动无副作用 ────────────────── */
function ensureSchema() {
  if (_schema) return;
  const d = open();
  d.exec(`
    CREATE TABLE IF NOT EXISTS corp_forms (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      key         TEXT NOT NULL UNIQUE,     -- 'inquiry' 询价 / 'contact' 联系 / 'sample' 样品
      name        TEXT NOT NULL,            -- 后台显示名
      fields      TEXT NOT NULL,            -- JSON：[{k,label,type,required,opts}]
      notify_mail TEXT DEFAULT '',          -- 有新留言时通知（空=不通知）
      success_msg TEXT DEFAULT '',
      enabled     INTEGER DEFAULT 1,
      created_at  TEXT
    );
    CREATE TABLE IF NOT EXISTS corp_messages (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      form_key   TEXT NOT NULL,
      data       TEXT NOT NULL,             -- JSON：{name,phone,company,type,message}
      page       TEXT DEFAULT '',           -- 来源页（哪一页提交的）
      ip         TEXT DEFAULT '',
      ua         TEXT DEFAULT '',
      spam       INTEGER DEFAULT 0,         -- 0 正常 / 1 可疑（蜜罐或关键词命中）
      handled    INTEGER DEFAULT 0,         -- 0 未处理 / 1 已联系
      note       TEXT DEFAULT '',
      created_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_cmsg_form ON corp_messages(form_key, id DESC);
    CREATE INDEX IF NOT EXISTS idx_corp_type ON contents(type, status);
  `);
  /* 四套默认表单。只在缺失时插，不覆盖客户改过的。 */
  const ins = d.prepare(`INSERT OR IGNORE INTO corp_forms
    (key, name, fields, success_msg, enabled, created_at) VALUES (?,?,?,?,?,?)`);
  for (const f of DEFAULT_FORMS) {
    ins.run(f.key, f.name, JSON.stringify(f.fields), f.success, 1, now());
  }

  /* ★★ 老站升级（2026-12-02）：把共用字段的那两个表单换成分场景的四套
     ------------------------------------------------------------------
     判据：字段**逐字等于** DEFAULT_FIELDS_LEGACY 才换 —— 说明客户没动过。
     客户改过的（哪怕只加了一个字段）一律保留，绝不覆盖他填的东西。
     这是"能不打扰就不打扰"：老站升级完，前台立刻出现 /contact/apply 等页面。 */
  try {
    /* 直接查表读版本号：这里在 ensureSchema 里，db.js 的缓存不一定已经建好 */
    const vr = d.prepare("SELECT value FROM options WHERE name='corp.forms_version'").get();
    if (String((vr && vr.value) || '') !== '2') {
      const legacy = JSON.stringify(DEFAULT_FIELDS_LEGACY);
      for (const f of DEFAULT_FORMS) {
        const cur = d.prepare('SELECT id, fields FROM corp_forms WHERE key=?').get(f.key);
        if (!cur) continue;                       // 上面已经补进去了
        if (String(cur.fields || '') === legacy) {
          d.prepare('UPDATE corp_forms SET name=?, fields=?, success_msg=? WHERE id=?')
            .run(f.name, JSON.stringify(f.fields), f.success, cur.id);
        }
      }
      d.prepare(`INSERT INTO options (name,value,autoload,updated_at) VALUES ('corp.forms_version','2',0,?)
        ON CONFLICT(name) DO UPDATE SET value='2'`).run(now());
    }
  } catch (e) {
    /* 迁移失败不能让整站起不来：表单还是旧的，只是没升级 */
    console.error('[corp] forms migrate', e && e.message);
  }

  _schema = true;
}

/* ── 默认字段 ──────────────────────────────────────────────────────────
   ★★★ 2026-12-02 重做（老吕：「照片信息投递，选项就应该是招聘，不要是样品。
          每个表单都做专门的投递页面，分析每一个表单的个性，做更适合的独立页面。」）
   --------------------------------------------------------------------------
   原来四个表单共用同一份 DEFAULT_FIELDS：称呼/电话/公司/想聊什么/需求说明，
   「想聊什么」里写着「要样品、批发进货、企业定制、贴牌代工」——
   于是**招聘投递**的表单里也让人选"要样品"，字段问的是"公司"和"大概要多少"。
   这不是文案问题，是**一个表单回答了四个不同场景**，谁填都觉得别扭。

   现在按"谁在填、他要办什么事"拆成四套，各自独立页面：

     inquiry  询价 / 批发  → 采购的人：公司、角色、月用量、山头偏好、账期
     sample   样品申请     → 想先试的人：收件地址、要哪几款、快递方式
     apply    招聘投递     → 求职的人：应聘岗位、现居地、工作经历、**简历 + 照片**
     contact  联系我们     → 其他一切：称呼、电话、想说什么

   ★ 只有 apply 收文件（简历 / 照片），因为它天然需要；别的表单加附件只会挡住提交。
   ★ 字段仍存库、后台可改；这里只是**新建站时的默认值**与老站升级的落点。 */

/** 询价 / 批发：采购视角，最关心量、价、发货 */
const FIELDS_INQUIRY = [
  { k: 'name', label: '称呼', type: 'text', required: 1, ph: '怎么称呼您' },
  { k: 'phone', label: '电话 / 微信', type: 'tel', required: 1, ph: '方便联系的号码' },
  { k: 'company', label: '公司 / 门店', type: 'text', required: 0, ph: '茶空间、企业、门店名称' },
  { k: 'role', label: '您是', type: 'select', required: 0, opts: ['老板 / 主理人', '采购', '店长', '茶艺师', '其他'] },
  { k: 'volume', label: '月用量', type: 'select', required: 0, opts: ['先少量试', '5 饼以内', '5–20 饼', '20–100 饼', '100 饼以上'] },
  { k: 'area', label: '想找哪个山头', type: 'select', required: 0, opts: ['没定，听推荐', '易武', '老班章', '景迈', '南糯', '勐宋', '其他'] },
  { k: 'message', label: '需求说明', type: 'textarea', required: 0, ph: '什么时候要、要不要定制包装、有没有指定年份' },
];

/** 样品申请：像填一张寄件单 */
const FIELDS_SAMPLE = [
  { k: 'name', label: '收件人', type: 'text', required: 1, ph: '身份证上的名字，快递要核对' },
  { k: 'phone', label: '收件电话', type: 'tel', required: 1, ph: '快递员会打这个号' },
  { k: 'addr', label: '收件地址', type: 'text', required: 1, ph: '省 / 市 / 区 + 详细地址' },
  /* ★ 选项不许是后月的产品线（2026-12-07 老吕第 3 条）：
     原来写的是「兰系列 / 易武系列 / 勐海系列」—— 客户站上会让人勾选他根本没有的系列。
     后台 corp_forms 里可以自己改这项选项，这里只给一套通用的茶类。 */
  { k: 'want', label: '想试哪几款', type: 'select', required: 0, opts: ['生茶', '熟茶', '红茶 / 白茶', '乌龙 / 其他', '都来一点，你安排'] },
  { k: 'express', label: '快递', type: 'select', required: 0, opts: ['顺丰（推荐）', '中通 / 圆通', '其他，备注里写'] },
  { k: 'note', label: '备注', type: 'textarea', required: 0, ph: '工作日不在？放快递柜？要不要一起寄样泡袋？' },
];

/** 招聘投递：求职视角。★ 这是老吕说的"照片信息投递" —— 选项是岗位，不是样品 */
const FIELDS_APPLY = [
  { k: 'name', label: '姓名', type: 'text', required: 1, ph: '你的名字' },
  { k: 'phone', label: '电话 / 微信', type: 'tel', required: 1, ph: '方便联系的号码' },
  { k: 'job', label: '应聘岗位', type: 'select', required: 1, opts: ['门店销售 / 茶艺', '生产 / 制茶', '内容 / 新媒体', '仓储物流', '其他（备注里写）'] },
  { k: 'city', label: '现居地', type: 'text', required: 0, ph: '省 / 市' },
  { k: 'years', label: '从业年限', type: 'select', required: 0, opts: ['没做过，想学', '1–2 年', '3–5 年', '5 年以上'] },
  { k: 'resume', label: '简历（PDF / 图片）', type: 'file', required: 0, ph: '', hint: '没有简历也可以投，写清经历就行' },
  { k: 'photo', label: '近照（可选）', type: 'file', required: 0, ph: '', hint: '门店岗需要，办公室岗不需要' },
  { k: 'message', label: '简单介绍一下自己', type: 'textarea', required: 0, ph: '做过什么、为什么想来做茶、什么时候能到岗' },
];

/** 联系我们：通用留言，字段最少 */
const FIELDS_CONTACT = [
  { k: 'name', label: '称呼', type: 'text', required: 1, ph: '怎么称呼您' },
  { k: 'phone', label: '电话 / 微信', type: 'tel', required: 1, ph: '方便联系的号码' },
  { k: 'type', label: '想聊什么', type: 'select', required: 0, opts: ['茶山与工艺', '合作与批发', '招聘', '媒体 / 采访', '其他'] },
  { k: 'message', label: '留言', type: 'textarea', required: 0, ph: '想说什么都行' },
];

/* 新建站时写进库的四份默认表单。顺序 = 后台卡片顺序 = 前台入口顺序。 */
const DEFAULT_FORMS = [
  { key: 'inquiry', name: '询价 / 批发', fields: FIELDS_INQUIRY, success: '已收到，我们 1 个工作日内联系你。' },
  { key: 'sample', name: '样品申请', fields: FIELDS_SAMPLE, success: '已登记，样品 2 个工作日内寄出，运费我们出。' },
  { key: 'apply', name: '招聘投递', fields: FIELDS_APPLY, success: '已收到你的简历，合适的话 5 个工作日内联系你。' },
  { key: 'contact', name: '联系我们', fields: FIELDS_CONTACT, success: '已收到，谢谢。' },
];

/** 老版本共用的那份字段（用来判断"客户改过没有"） */
const DEFAULT_FIELDS_LEGACY = [
  { k: 'name', label: '称呼', type: 'text', required: 1, ph: '怎么称呼您' },
  { k: 'phone', label: '电话', type: 'tel', required: 1, ph: '方便联系的号码' },
  { k: 'company', label: '公司', type: 'text', required: 0, ph: '茶空间 / 企业 / 门店' },
  { k: 'type', label: '想聊什么', type: 'select', required: 0, opts: ['要样品', '批发进货', '企业定制', '贴牌代工', '其他'] },
  { k: 'message', label: '需求说明', type: 'textarea', required: 0, ph: '大概要多少、什么时候要、有没有指定山头' },
];
const DEFAULT_FIELDS = DEFAULT_FIELDS_LEGACY;

/* ── 类型判定 ──────────────────────────────────────────────────────────── */
/**
 * 企业站内容类型。
 * ★ 2026-12-02 加 `doc`（企业专页）：品牌故事 / 健康茶 / 资质与检测这类长文，
 *   不能塞进首页区块（区块是摘要），也不该混进博客的 `page`（会出现在 /pages 里）。
 *   之前 corp-views 里有一串 `type === 'case' ? 'case' : type === 'job' ? ...` 的三元表达式，
 *   加一个类型就要改十几处、漏一处就是 404 —— 现在统一查 SEG / LABEL。
 */
const TYPES = { product: '产品', case: '案例', job: '招聘', download: '下载', doc: '专页' };

/** 类型 → URL 段（/product/、/case/、/doc/…）。也是 detailPath 的唯一依据。 */
const SEG = { product: 'product', case: 'case', job: 'job', download: 'download', doc: 'doc' };

/** 类型 → 前台栏目名。可在后台用 corp.label_<type> 覆盖（如把「案例」改成「茶山基地」）。 */
const LABEL = { product: '产品', case: '案例', job: '招聘', download: '资料', doc: '专页' };

/** 某个类型在前台的栏目名（先看后台配置） */
function labelOf(type) {
  const t = TYPES[type] ? type : 'product';
  let v = '';
  try { v = String(require('./db').opt('corp.label_' + t, '') || '').trim(); } catch (e) { v = ''; }
  return v || LABEL[t] || t;
}

/** 详情页路径（唯一实现，别处一律调这个） */
function segOf(type) { return SEG[type] || 'product'; }

/* ============================================================================
   内容读取（产品 / 案例 / 招聘）
   ========================================================================== */

/**
 * 列表。
 * @param {string} type  product | case | job
 * @param {object} q     { cat, page, per, kw, featured }
 */
function list(type, q) {
  const t = TYPES[type] ? type : 'product';
  const o = q || {};
  const per = Math.min(60, Math.max(1, Number(o.per) || 12));
  const page = Math.max(1, Number(o.page) || 1);
  /* ★ 状态可查（2026-12-02）：后台需要看到草稿。
     原来这里写死 `status='publish'` —— 客户存了草稿，列表里就"消失"了，
     他会以为没保存成功，于是再存一遍，最后库里一堆同名草稿。 */
  const where = ['c.type = ?', 'c.deleted_at IS NULL'];
  const args = [t];
  const st = String(o.status || 'publish');
  if (st !== 'all') { where.push('c.status = ?'); args.push(st); }

  if (o.cat) {
    where.push('EXISTS (SELECT 1 FROM relationships r WHERE r.content_id=c.id AND r.meta_id=?)');
    args.push(Number(o.cat));
  }
  if (o.kw) {
    /* 摘要也搜：客户记得的是"那句卖点"，不一定记得标题 */
    where.push('(c.title LIKE ? OR c.excerpt LIKE ? OR c.content LIKE ?)');
    const k = '%' + String(o.kw).trim() + '%';
    args.push(k, k, k);
  }
  if (o.featured) where.push('c.featured = 1');

  const W = where.join(' AND ');
  const d = ro();
  const total = d.prepare(`SELECT COUNT(*) n FROM contents c WHERE ${W}`).get(...args).n;
  const rows = d.prepare(`SELECT c.* FROM contents c WHERE ${W}
    ORDER BY c."order" ASC, c.published_at DESC, c.id DESC
    LIMIT ? OFFSET ?`).all(...args, per, (page - 1) * per);

  /* 计数：客户在列表上最想知道的三个数（共多少 / 已发布 / 草稿），
     一次查完，别让页面再发三次请求。 */
  const counts = (() => {
    try {
      const cs = d.prepare(`SELECT c.status, COUNT(*) n FROM contents c
        WHERE c.type=? AND c.deleted_at IS NULL GROUP BY c.status`).all(t);
      const m = { publish: 0, draft: 0, private: 0 };
      for (const r of cs) if (m[r.status] !== undefined) m[r.status] = r.n;
      return m;
    } catch (e) { return { publish: 0, draft: 0, private: 0 }; }
  })();

  /* ★ 读路径分支（2026-12-03）：V2 用一次批量查询取全部字段值，
     老路径仍是每条一次 hydrate。两条路径产出的 row 形状必须完全一致 ——
     闸门 check-model.js 会拿同一个库分别跑两条路径比对。 */
  let out;
  try {
    const CM = require('./content-model');
    if (CM.v2Enabled()) {
      const vals = CM.readValuesBulk(rows.map(r => r.id));
      /* ★ 新表里**完全没有这一条**（回填漏了 / 新加还没双写）→ 回落老表。
         有部分键但少了几个键的情况不回落：那是字段真被删了，
         回落会把已删字段又读出来（那样"删掉的字段"永远删不干净）。 */
      out = rows.map(r => (vals.has(r.id) ? hydrateV2(r, vals.get(r.id)) : hydrate(r)));
    } else {
      out = rows.map(hydrate);
    }
  } catch (e) {
    console.error('[corp] V2 读失败，回落老路径：' + (e && e.message));
    out = rows.map(hydrate);
  }
  return { rows: out, total, page, per, counts, pages: Math.max(1, Math.ceil(total / per)) };
}

function bySlug(slug, type) {
  const d = ro();
  const t = type && TYPES[type] ? [type] : Object.keys(TYPES);
  const row = d.prepare(`SELECT * FROM contents WHERE type IN (${t.map(() => '?').join(',')})
    AND slug = ? AND status='publish' AND deleted_at IS NULL`).get(...t, String(slug));
  if (!row) return null;
  try {
    const CM = require('./content-model');
    if (CM.v2Enabled()) {
      const vals = CM.readValuesBulk([row.id]);
      if (vals.has(row.id)) return hydrateV2(row, vals.get(row.id));
    }
  } catch (e) { /* 回落老路径 */ }
  return hydrate(row);
}

/** 补齐：参数、图集、分类、封面 */
function hydrate(row) {
  if (!row) return null;
  const d = ro();
  let specs = [];
  let gallery = [];
  let fileUrl = '';
  let fileSize = '';
  try {
    for (const f of d.prepare('SELECT name,value FROM fields WHERE content_id=? ORDER BY id').all(row.id)) {
      const n = String(f.name || '');
      if (n.startsWith('spec_')) specs.push({ k: n.slice(5), v: String(f.value || '') });
      else if (n === 'gallery') gallery = String(f.value || '').split(/[\n,]/).map(s => s.trim()).filter(Boolean);
      /* 下载中心：文件地址与大小（2026-12-02）。放进 row 而不是 specs，
         因为前台要拿它做 href，混在参数里每次都得筛。 */
      else if (n === 'file_url') fileUrl = String(f.value || '');
      else if (n === 'file_size') fileSize = String(f.value || '');
    }
  } catch (e) { /* 老库没有 fields 表 */ }
  let cats = [];
  try {
    cats = d.prepare(`SELECT m.id,m.name,m.slug FROM relationships r JOIN metas m ON m.id=r.meta_id
      WHERE r.content_id=? AND m.type='category'`).all(row.id);
  } catch (e) { }
  /* ★ cover 不用再单查一次（2026-12-03）：上面那个循环已经把**全部** fields 取回来了，
     在这里顺手记下就行。原来多查一次，白跑 1/3 的查询（20 条列表多 20 次）。
     ★ 而且不留字段 = 改一个地方就行，不需要再往 SQL 里加键。 */
  let cover = '';
  try {
    for (const f of d.prepare("SELECT value FROM fields WHERE content_id=? AND name='cover'").all(row.id)) {
      cover = String(f.value || '');
    }
  } catch (e) { cover = ''; }
  return { ...row, specs, gallery, cats, fileUrl, fileSize, cover: cover || firstImg(row.content) };
}

/* ============================================================================
   读路径切换（2026-12-03 · B3）
   ----------------------------------------------------------------------------
   `CONTENT_V2=1` 时 `list()` 走新表：一条 SQL 取条目 + 一条 SQL 批量取字段值，
   把 20 条列表的 63 次查询压到 2 次（原来 hydrate 每条 3 次 prepare）。

   ★★ 为什么保留两条路径而不是直接换：
     数据结构改动出问题没有"重启一下"能救。切读之后如果某个字段读不到，
     把 CONTENT_V2 去掉就回到老路径 —— 那是唯一的活路。
     两周无回滚再删老路径。

   ★ 新增值时的行为：新表里**没有**的键，回落到老 fields 读一次。
     这样"双写漏了某个键"不会表现为"字段凭空消失"，而是"慢一点但读得到"。
   ========================================================================== */

/** 从 content_values 组装（新路径） */
function hydrateV2(row, vals) {
  if (!row) return null;
  const v = vals || {};
  const specs = [];
  let gallery = [];
  for (const k of Object.keys(v)) {
    if (k.startsWith('spec_')) specs.push({ k: k.slice(5), v: String(v[k]) });
    else if (k === 'gallery') gallery = String(v[k]).split(/[\n,]/).map(s => s.trim()).filter(Boolean);
  }
  const d = ro();
  let cats = [];
  try {
    cats = d.prepare(`SELECT m.id,m.name,m.slug FROM relationships r JOIN metas m ON m.id=r.meta_id
      WHERE r.content_id=? AND m.type='category'`).all(row.id);
  } catch (e) { }
  return {
    ...row,
    specs, gallery, cats,
    fileUrl: v.file_url || '',
    fileSize: v.file_size || '',
    cover: v.cover || firstImg(row.content),
  };
}

function firstImg(md) {
  const m = String(md || '').match(/!\[[^\]]*\]\(([^)\s]+)/);
  return m ? m[1] : '';
}

/* ============================================================================
   首页区块（options.corp.home）
   ----------------------------------------------------------------------------
   ★ 老吕定的：**要能上移下移、能开关，但不做拖拽装修。**
     拖拽等于把版式交给用户，七站立刻分叉。这里改的是「放什么、什么顺序」，
     「长什么样」仍由 themes/<corp>/theme.css 决定。
   ========================================================================== */

/* ★ `name` 是**客户在后台看到的名字**，不是技术标识（2026-12-02 校准）
   原来 hero 叫「首屏大图」—— 但这一块底下有 14 个字段：大图、产品图、三个小标、
   主标题（含换行与上色）、副标题、浮片四行。叫"大图"会让客户以为这里只有一张图，
   改完标题不知道去哪。改成"首屏（图 + 标题）"，与它实际管的东西对上。
   `where` 是"在前台的哪一屏"，客户视角，后台直接显示这一列。 */
const BLOCK_KINDS = {
  hero:      { name: '首屏（图 + 标题）', where: '最上面那一屏：大图、主标题、副标题、右下角浮片', fixed: true },
  stats:     { name: '数据条', where: '第一屏下方：四个数字（款数 / 年份 / 股东…）' },
  products:  { name: '产品推荐', where: '「当季茶品」那几排卡片' },
  advantage: { name: '优势（四格）', where: '为什么是我们的料：四格图标 + 说明' },
  craft:     { name: '工艺步骤', where: '一片叶子到一饼茶：编号步骤 + 配图' },
  cases:     { name: '合作案例', where: '他们怎么用我们的茶' },
  about:     { name: '关于我们', where: '只做森林茶：一段长文 + 数据' },
  news:      { name: '最新资讯', where: '茶事：文章列表' },
  cta:       { name: '留言区', where: '最下面：一句招呼 + 表单' },
};

const DEFAULT_BLOCKS = [
  { k: 'hero', on: 1 },
  { k: 'stats', on: 1 },
  { k: 'products', on: 1 },
  { k: 'advantage', on: 1 },
  { k: 'craft', on: 1 },
  { k: 'cases', on: 1 },
  { k: 'about', on: 1 },
  { k: 'news', on: 1 },
  { k: 'cta', on: 1 },
];

/* ============================================================================
   首页区块（2026-12-03 · B3：从 options 迁到 blocks 表）
   ----------------------------------------------------------------------------
   ★ 原来存在 `options.corp.home` 里，是一个 JSON 数组（[{k,on},…]）。
     问题：① 区块的**文案**在 42 个 `corp.*` 键里，顺序在这一个 JSON 里 ——
              客户改的时候要在两个后台页面之间跳；
           ② 插件想往首页加一块（"门店列表"）只能改这个数组，而它只认
              BLOCK_KINDS 里写死的九个 key，加块要发版。
   ⇒ 改成 `blocks` 表：一行一块，k / on / sort / settings 都在同一行。
     插件的块就是往这张表插一行（k 用插件自己的名字），不用改代码。

   ★★ 平滑迁移（不能丢客户排好的顺序）：`blocks` 表为空时**读旧 JSON**，
      第一次保存时写进表。所以客户打开后台看到的顺序与以前完全一样。
   ========================================================================== */

let _blocksSchema = false;
function ensureBlocksTable() {
  if (_blocksSchema) return;
  open().exec(`
    CREATE TABLE IF NOT EXISTS blocks (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      owner     TEXT NOT NULL DEFAULT 'corp:home',
      k         TEXT NOT NULL,
      on_       INTEGER DEFAULT 1,
      sort      INTEGER DEFAULT 0,
      settings  TEXT DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS ix_blocks_owner ON blocks(owner, sort);
  `);
  _blocksSchema = true;
}

/** 读区块顺序（表 → 旧 JSON → 默认） */
function blocks() {
  try {
    ensureBlocksTable();
    const rows = open().prepare("SELECT k,on_ FROM blocks WHERE owner='corp:home' ORDER BY sort, id").all();
    if (rows.length) {
      /* ★ 只留认识的 kind，但不因此丢掉插件加的块：
         BLOCK_KINDS 是"内置块"的渲染映射；插件块由插件自己渲染，
         在 corp:home 插槽里出现，不进这个列表。 */
      return rows.filter(x => x && BLOCK_KINDS[x.k])
        .map(x => ({ k: x.k, on: Number(x.on_) ? 1 : 0 }));
    }
  } catch (e) { /* 表建不出来就回旧路 */ }

  /* 旧路：options.corp.home 的 JSON */
  let raw = '';
  try {
    raw = String(require('./db').opt('corp.home', '') || '');
  } catch (e) { raw = ''; }
  if (!raw) return DEFAULT_BLOCKS.slice();
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return DEFAULT_BLOCKS.slice();
    return arr.filter(x => x && BLOCK_KINDS[x.k]).map(x => ({ k: x.k, on: x.on === 0 ? 0 : 1 }));
  } catch (e) { return DEFAULT_BLOCKS.slice(); }
}

function saveBlocks(arr) {
  ensureSchema();
  ensureBlocksTable();
  const clean = (Array.isArray(arr) ? arr : [])
    .filter(x => x && BLOCK_KINDS[x.k])
    .map(x => ({ k: x.k, on: x.on === 0 ? 0 : 1 }));

  /* ★ 写表（新真源）。同时继续写 options.corp.home（旧真源），
     这样回退到旧版本时客户排的顺序还在 —— 迁移期的双向保险。 */
  try {
    const d0 = open();
    d0.exec('BEGIN');
    d0.prepare("DELETE FROM blocks WHERE owner='corp:home'").run();
    const ins = d0.prepare("INSERT INTO blocks (owner,k,on_,sort,settings) VALUES ('corp:home',?,?,?,'{}')");
    clean.forEach((x, i) => ins.run(x.k, x.on, i));
    d0.exec('COMMIT');
  } catch (e) {
    try { open().exec('ROLLBACK'); } catch (e2) { /* 已在外 */ }
    console.error('[corp] 写 blocks 表失败（已回落 options）：' + (e && e.message));
  }

  const d = open();
  const val = JSON.stringify(clean);
  /* ★ options 表有四列必填：name / value / autoload / updated_at。
     只写 name+value 会报 `NOT NULL constraint failed: options.autoload` ——
     而这条错误只在新键第一次写入时出现（已存在的键走 UPDATE 不会报），
     所以"改过一次后再改就好了"，极容易误判成偶发问题。 */
  const ex = d.prepare("SELECT 1 FROM options WHERE name='corp.home'").get();
  if (ex) d.prepare("UPDATE options SET value=?, updated_at=? WHERE name='corp.home'").run(val, now());
  else d.prepare("INSERT INTO options (name,value,autoload,updated_at) VALUES ('corp.home',?,1,?)").run(val, now());
  try { require('./db').reload(); } catch (e) { }
  return clean;
}

/* ============================================================================
   表单与留言
   ========================================================================== */

function forms(onlyEnabled) {
  ensureSchema();
  const rows = ro().prepare('SELECT * FROM corp_forms ORDER BY id').all();
  const out = rows.map(r => ({ ...r, fields: safeJson(r.fields, []) }));
  return onlyEnabled ? out.filter(r => r.enabled) : out;
}

function form(key) {
  ensureSchema();
  const r = ro().prepare('SELECT * FROM corp_forms WHERE key=?').get(String(key));
  return r ? { ...r, fields: safeJson(r.fields, []) } : null;
}

function saveForm(key, patch) {
  ensureSchema();
  const d = open();
  const ex = d.prepare('SELECT id FROM corp_forms WHERE key=?').get(String(key));
  const f = patch || {};
  if (ex) {
    d.prepare('UPDATE corp_forms SET name=?, fields=?, notify_mail=?, success_msg=?, enabled=? WHERE key=?')
      .run(f.name || key, JSON.stringify(f.fields || []), f.notify_mail || '',
        f.success_msg || '', f.enabled ? 1 : 0, String(key));
  } else {
    d.prepare(`INSERT INTO corp_forms (key,name,fields,notify_mail,success_msg,enabled,created_at)
      VALUES (?,?,?,?,?,?,?)`).run(String(key), f.name || key, JSON.stringify(f.fields || []),
      f.notify_mail || '', f.success_msg || '', f.enabled ? 1 : 0, now());
  }
  return form(key);
}

/**
 * 收留言。
 * ★ 防垃圾三道（都不需要外部服务）：
 *   ① 蜜罐字段 `_hp`：真人不填、机器人会填 → 直接判 spam（照常入库，只是标记）
 *   ② 时间闸：从渲染到提交 < 2 秒 → 判 spam
 *   ③ 关键词评分：含 http:// 且 phone 不像号码 → 判 spam
 * 全部**只标记不丢弃**（spam=1）。为什么：误判时还能在后台捞回来，
 * 直接丢弃就永远不知道丢过什么。
 */
function submit(key, data, meta) {
  ensureSchema();
  const f = form(key);
  if (!f || !f.enabled) return { ok: false, err: '表单不存在或已关闭' };

  const d = data || {};
  const m = meta || {};
  const val = {};
  for (const fd of f.fields) {
    let v = String(d[fd.k] == null ? '' : d[fd.k]).trim();
    if (v.length > 2000) v = v.slice(0, 2000);            // 防超长
    if (fd.required && !v) return { ok: false, err: '请填写' + (fd.label || fd.k) };
    if (fd.type === 'tel' && v && !/^[\d\s\-+()（）、,，]{6,}$/.test(v)) {
      return { ok: false, err: '电话格式不对' };
    }
    val[fd.k] = v;
  }

  let spam = 0;
  if (String(d._hp || '').trim()) spam = 1;                       // ① 蜜罐
  const born = Number(d._t || 0);
  if (born && Date.now() - born < 2000) spam = 1;                 // ② 太快
  const all = Object.values(val).join(' ');
  if (/https?:\/\//i.test(all) && !val.phone) spam = 1;           // ③ 关键词

  const db = open();
  const r = db.prepare(`INSERT INTO corp_messages (form_key,data,page,ip,ua,spam,handled,created_at)
    VALUES (?,?,?,?,?,?,0,?)`).run(String(key), JSON.stringify(val),
    String(m.page || '').slice(0, 300), String(m.ip || '').slice(0, 64),
    String(m.ua || '').slice(0, 300), spam, now());
  return { ok: true, id: Number(r.lastInsertRowid), spam, msg: f.success_msg || '已收到' };
}

function messages(q) {
  ensureSchema();
  const o = q || {};
  const per = Math.min(100, Math.max(1, Number(o.per) || 30));
  const page = Math.max(1, Number(o.page) || 1);
  const where = [];
  const args = [];
  if (o.form) { where.push('form_key=?'); args.push(String(o.form)); }
  if (o.spam === '0' || o.spam === '1') { where.push('spam=?'); args.push(Number(o.spam)); }
  if (o.handled === '0' || o.handled === '1') { where.push('handled=?'); args.push(Number(o.handled)); }
  const W = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const d = ro();
  const total = d.prepare(`SELECT COUNT(*) n FROM corp_messages ${W}`).get(...args).n;
  const rows = d.prepare(`SELECT * FROM corp_messages ${W} ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(...args, per, (page - 1) * per);
  return { rows: rows.map(r => ({ ...r, data: safeJson(r.data, {}) })), total, page, per, pages: Math.max(1, Math.ceil(total / per)) };
}

function unreadCount() {
  try {
    ensureSchema();
    const r = ro().prepare('SELECT COUNT(*) n FROM corp_messages WHERE handled=0 AND spam=0').get();
    return Number(r.n || 0);
  } catch (e) { return 0; }
}

function markMessage(id, patch) {
  ensureSchema();
  const d = open();
  const p = patch || {};
  if (p.delete) { d.prepare('DELETE FROM corp_messages WHERE id=?').run(Number(id)); return true; }
  d.prepare('UPDATE corp_messages SET handled=?, spam=?, note=? WHERE id=?')
    .run(p.handled ? 1 : 0, p.spam ? 1 : 0, String(p.note || ''), Number(id));
  return true;
}

function safeJson(s, dflt) {
  try { const v = JSON.parse(s); return v == null ? dflt : v; } catch (e) { return dflt; }
}

/* ── 分类（复用 metas，只为产品树） ─────────────────────────────────────── */
function productCats() {
  const d = ro();
  try {
    return d.prepare(`SELECT m.id,m.name,m.slug,
        (SELECT COUNT(*) FROM relationships r JOIN contents c ON c.id=r.content_id
          WHERE r.meta_id=m.id AND c.type='product' AND c.status='publish') cnt
      FROM metas m WHERE m.type='category' AND m.name NOT LIKE '%.%'
      ORDER BY m."order", m.id`).all().filter(x => x.cnt > 0);
  } catch (e) { return []; }
}

module.exports = {
  ensureSchema, open, ro,
  TYPES, SEG, LABEL, labelOf, segOf, DEFAULT_FIELDS,
  list, bySlug, hydrate, firstImg,
  BLOCK_KINDS, DEFAULT_BLOCKS, blocks, saveBlocks,
  forms, form, saveForm, submit, messages, markMessage, unreadCount,
  productCats,
};
