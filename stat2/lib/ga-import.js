'use strict';


const T = require('./time');

const MAX_BYTES = 8 * 1024 * 1024;   

function ensureTable(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS ga_day (
      day          TEXT NOT NULL,
      site_id      TEXT NOT NULL,
      pv           INTEGER NOT NULL DEFAULT 0,
      uv           INTEGER NOT NULL DEFAULT 0,
      sessions     INTEGER NOT NULL DEFAULT 0,
      new_sessions INTEGER NOT NULL DEFAULT 0,
      source       TEXT NOT NULL DEFAULT 'ga',
      imported_at  INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (day, site_id)
    );
    CREATE INDEX IF NOT EXISTS idx_gaday_site ON ga_day(site_id, day);
    CREATE TABLE IF NOT EXISTS ga_imports (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      site_id     TEXT NOT NULL,
      file_name   TEXT NOT NULL DEFAULT '',
      file_sha1   TEXT NOT NULL DEFAULT '',
      fmt         TEXT NOT NULL DEFAULT '',
      delim       TEXT NOT NULL DEFAULT '',
      days        INTEGER NOT NULL DEFAULT 0,
      skipped     INTEGER NOT NULL DEFAULT 0,
      pv          INTEGER NOT NULL DEFAULT 0,
      uv          INTEGER NOT NULL DEFAULT 0,
      imported_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_gaimp_site ON ga_imports(site_id, id DESC);`);
}




function splitCsv(text, delim) {
  const out = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; }
        else q = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"') { q = true; continue; }
    if (ch === delim) { row.push(cell); cell = ''; continue; }
    if (ch === '\r') { continue; }
    if (ch === '\n') { row.push(cell); out.push(row); row = []; cell = ''; continue; }
    cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); out.push(row); }
  return out;
}


function sniffDelim(text) {
  const head = text.split('\n').slice(0, 6).join('\n');
  const tabs = (head.match(/\t/g) || []).length;
  const commas = (head.match(/,/g) || []).length;
  return tabs > commas ? '\t' : ',';
}




const norm = (s) => String(s == null ? '' : s)
  .replace(/^\uFEFF/, '').trim().toLowerCase().replace(/[\s"]/g, '');

const DATE_KEYS = new Set(['date', 'day', 'dt', '日期', '时间']);
const METRIC_KEYS = {
  pv: new Set(['screenpageviews', 'pageviews', 'pageview', 'views', '浏览量', '综合浏览量', '浏览次数']),
  uv: new Set(['totalusers', 'activeusers', 'users', 'visitors', '用户数', '活跃用户数', '活跃用户', '访客数', '用户']),
  sessions: new Set(['sessions', 'visits', '会话数', '会话', '访问次数']),
  new_sessions: new Set(['newusers', 'newvisitors', '新用户', '新访客']),
};

const EXTRA_DIM = new Set(['page', 'pagepath', 'landingpage', '网页', '页面', '页面路径',
  'screencategory', 'hostname', 'sessionprimarychannelgroup', 'sessiondefaultchannelgroup',
  'country', 'city', '地域', '国家', '来源', '会话来源/媒介', 'session source / medium']);

function mapColumns(cells) {
  const cols = {};
  const extra = [];
  cells.forEach((c, i) => {
    const k = norm(c);
    if (!k) return;
    if (DATE_KEYS.has(k) && cols.day === undefined) { cols.day = i; return; }
    for (const [m, set] of Object.entries(METRIC_KEYS)) {
      if (set.has(k) && cols[m] === undefined) { cols[m] = i; return; }
    }
    if (EXTRA_DIM.has(k.replace(/\s/g, ''))) extra.push(String(c).trim());
  });
  return { cols, extra };
}


function num(v) {
  const s = String(v == null ? '' : v).replace(/[,\s"']/g, '');
  if (!s || s === '-') return 0;
  const n = parseInt(s, 10);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}



const pad2 = (n) => String(n).padStart(2, '0');

function mk(y, mo, d, fmt) {
  if (!(y >= 2005 && y <= 2100)) return null;
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return { day: `${y}-${pad2(mo)}-${pad2(d)}`, fmt };
}


function parseDay(s) {
  const t = String(s == null ? '' : s).trim().replace(/["']/g, '');
  if (!t) return null;
  let m;
  if ((m = /^(\d{4})(\d{2})(\d{2})$/.exec(t))) return mk(+m[1], +m[2], +m[3], 'YYYYMMDD');
  if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(t))) return mk(+m[1], +m[2], +m[3], 'Y-M-D');
  if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(t))) {
    const a = +m[1], b = +m[2], y = +m[3];
    
    if (a > 12 && b <= 12) return mk(y, b, a, 'D/M/Y');
    if (b > 12 && a <= 12) return mk(y, a, b, 'M/D/Y');
    
    return mk(y, a, b, 'M/D/Y?');
  }
  return null;
}




function parse(text) {
  let s = String(text == null ? '' : text);
  if (Buffer.byteLength(s, 'utf8') > MAX_BYTES) return { ok: false, err: '文件太大（超过 8MB）——这不像是一份日汇总导出' };
  s = s.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!s.trim()) return { ok: false, err: '文件是空的' };

  const delim = sniffDelim(s);
  const table = splitCsv(s, delim);

  
  let hi = -1, mapped = null;
  for (let i = 0; i < Math.min(table.length, 40); i++) {
    const m = mapColumns(table[i]);
    if (m.cols.day !== undefined && Object.keys(m.cols).length >= 2) { hi = i; mapped = m; break; }
  }
  if (hi < 0) return { ok: false, err: '找不到表头：需要一列「日期/Date」和至少一列指标（浏览量或用户数）。这可能不是 GA 的 CSV 导出。' };

  const { cols, extra } = mapped;
  if (extra.length) {
    
    return { ok: false, err: `这份导出带有额外维度（${extra.slice(0, 3).join('、')}），同一天会被拆成多行，导入会重复计数。请在 GA 里只选「日期」一个维度后重新导出。`, cols, extra };
  }
  if (cols.pv === undefined && cols.uv === undefined && cols.sessions === undefined) {
    return { ok: false, err: '表头里没有能识别的指标列（浏览量/用户数/会话数）' };
  }

  const rows = [], skipped = [], fmts = new Set(), seen = new Map(), dupDays = [];
  for (let i = hi + 1; i < table.length; i++) {
    const r = table[i];
    if (!r.length || r.every(c => !String(c).trim())) continue;          
    const first = norm(r[cols.day]);
    
    if (/^(总计|合计|总和|totals?|grandtotal|all)$/.test(first)) { skipped.push({ line: i + 1, reason: '汇总行（不是某一天）', raw: String(r[cols.day]) }); continue; }

    const d = parseDay(r[cols.day]);
    if (!d) { skipped.push({ line: i + 1, reason: '日期认不出来', raw: String(r[cols.day] || '').slice(0, 40) }); continue; }
    fmts.add(d.fmt);

    const rec = {
      day: d.day,
      pv: cols.pv === undefined ? 0 : num(r[cols.pv]),
      uv: cols.uv === undefined ? 0 : num(r[cols.uv]),
      sessions: cols.sessions === undefined ? 0 : num(r[cols.sessions]),
      new_sessions: cols.new_sessions === undefined ? 0 : num(r[cols.new_sessions]),
    };
    
    if (seen.has(rec.day)) { dupDays.push(rec.day); continue; }
    seen.set(rec.day, 1);
    rows.push(rec);
  }

  if (dupDays.length) {
    return {
      ok: false, cols, delim,
      err: `同一天出现多行（如 ${dupDays[0]}）—— 说明这份导出还有没被识别的维度。请在 GA 里只选「日期」一个维度后重新导出。`,
      dupDays: [...new Set(dupDays)].slice(0, 10),
    };
  }
  if (!rows.length) return { ok: false, err: '一行有效数据都没有', skipped, cols, delim };

  rows.sort((a, b) => (a.day < b.day ? -1 : 1));
  return { ok: true, delim, cols, rows, skipped, fmts: [...fmts] };
}




function importCsv(db, o) {
  const opt = o || {};
  ensureTable(db);
  const siteId = String(opt.siteId || '').trim();
  if (!siteId) return { ok: false, err: '必须指定站点' };

  const site = db.prepare('SELECT id, name, tz_offset FROM sites WHERE id=?').get(siteId);
  if (!site) return { ok: false, err: '没有这个站点：' + siteId };
  const tz = Number(site.tz_offset) || 480;

  const text = String(opt.text || '');
  const p = parse(text);
  if (!p.ok) return { ok: false, err: p.err, detail: p };

  const sha1 = require('crypto').createHash('sha1').update(text).digest('hex');
  const prev = db.prepare('SELECT imported_at FROM ga_imports WHERE site_id=? AND file_sha1=? ORDER BY id DESC LIMIT 1')
    .get(siteId, sha1);

  const nowS = Number(opt.now) || Math.floor(Date.now() / 1000);
  const up = db.prepare(`INSERT INTO ga_day (day, site_id, pv, uv, sessions, new_sessions, source, imported_at)
    VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(day, site_id) DO UPDATE SET
      pv=excluded.pv, uv=excluded.uv, sessions=excluded.sessions,
      new_sessions=excluded.new_sessions, source=excluded.source, imported_at=excluded.imported_at`);

  const skipped = (p.skipped || []).slice();
  const written = [];
  let pv = 0, uv = 0;

  try {
    db.exec('BEGIN IMMEDIATE');
    for (const r of p.rows) {
      if (!opt.force) {
        
        const from = T.dayStartUtc(r.day, tz);
        const real = db.prepare('SELECT COUNT(*) c FROM sessions WHERE site_id=? AND start_ts>=? AND start_ts<?')
          .get(siteId, from, from + T.DAY).c;
        if (real > 0) {
          skipped.push({ day: r.day, reason: `这天已有 ${real} 条实测会话，不覆盖（要覆盖请加 --force）` });
          continue;
        }
      }
      up.run(r.day, siteId, r.pv, r.uv, r.sessions, r.new_sessions, 'ga', nowS);
      written.push(r.day);
      pv += r.pv; uv += r.uv;
    }
    db.prepare(`INSERT INTO ga_imports (site_id, file_name, file_sha1, fmt, delim, days, skipped, pv, uv, imported_at)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run(
      siteId, String(opt.fileName || '').slice(0, 200), sha1,
      (p.fmts || []).join(','), p.delim, written.length, skipped.length, pv, uv, nowS);
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch (e2) {  }
    return { ok: false, err: '入库失败：' + (e && e.message) };
  }

  return {
    ok: true,
    site: { id: site.id, name: site.name, tz_offset: tz },
    days: written.length,
    skipped,
    pv, uv,
    from: written[0] || '',
    to: written[written.length - 1] || '',
    fmt: (p.fmts || []).join(','),
    delim: p.delim,
    columns: p.cols,
    duplicate: !!prev,
    prevImportedAt: prev ? prev.imported_at : 0,
  };
}


function summary(db, siteId) {
  ensureTable(db);
  const r = db.prepare(`SELECT COUNT(*) days, MIN(day) d1, MAX(day) d2,
      COALESCE(SUM(pv),0) pv, COALESCE(SUM(uv),0) uv
    FROM ga_day WHERE site_id=?`).get(String(siteId));
  const last = db.prepare('SELECT * FROM ga_imports WHERE site_id=? ORDER BY id DESC LIMIT 1').get(String(siteId));
  return { ...r, last: last || null };
}


function clear(db, siteId) {
  ensureTable(db);
  const n = db.prepare('DELETE FROM ga_day WHERE site_id=?').run(String(siteId)).changes;
  db.prepare('DELETE FROM ga_imports WHERE site_id=?').run(String(siteId));
  return { ok: true, removed: n };
}


function range(db, siteId, d1, d2) {
  const out = new Map();
  try {
    for (const r of db.prepare('SELECT day, pv, uv, sessions FROM ga_day WHERE site_id=? AND day>=? AND day<=?')
      .all(String(siteId), String(d1), String(d2))) out.set(r.day, r);
  } catch (e) {  }
  return out;
}

module.exports = {
  ensureTable, splitCsv, sniffDelim, parse, importCsv, summary, clear, range,
  parseDay, num, norm,
};
