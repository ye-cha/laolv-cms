'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const A = require('./admin-db');
const CC = require('./channel-client');

const DATA_DIR = path.dirname(String(process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db')));
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const UPLOAD_DIR = String(process.env.UPLOAD_DIR || path.join(DATA_DIR, 'uploads'));

function stamp(d) {
  const t = new Date((d || new Date()).getTime() + 8 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${t.getUTCFullYear()}${p(t.getUTCMonth() + 1)}${p(t.getUTCDate())}-`
    + `${p(t.getUTCHours())}${p(t.getUTCMinutes())}${p(t.getUTCSeconds())}`;
}

const DIR_RE = /^\d{8}-\d{6}$/;

function sha256(file) {
  return new Promise(resolve => {
    const h = crypto.createHash('sha256');
    const rs = fs.createReadStream(file);
    rs.on('data', d => h.update(d));
    rs.on('end', () => resolve(h.digest('hex').slice(0, 16)));
    rs.on('error', () => resolve(''));
  });
}

function uploadsInfo() {
  let files = 0;
  let bytes = 0;
  const walk = (dir, depth) => {
    if (depth > 4) return;
    let names = [];
    try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const d of names) {
      const f = path.join(dir, d.name);
      if (d.isDirectory()) walk(f, depth + 1);
      else {
        try { bytes += fs.statSync(f).size; files++; } catch (e) { /* 读不到就跳过 */ }
      }
    }
  };
  walk(UPLOAD_DIR, 0);
  return { files, bytes, dir: UPLOAD_DIR };
}

function localSnapshot(dir) {
  const name = 'blog-' + stamp() + '.db';
  const out = path.join(dir, name);
  try {
    const target = out.replace(/\\/g, '/').replace(/'/g, "''");
    A.open().exec(`VACUUM INTO '${target}'`);
    return { ok: true, name, size: fs.statSync(out).size };
  } catch (e) {
    return { ok: false, name, err: String(e && e.message || e).slice(0, 200) };
  }
}

async function runAll(opt) {
  const o = opt || {};
  const keep = o.keep === undefined ? 7 : Number(o.keep);
  const st = stamp();
  const dir = path.join(BACKUP_DIR, st);
  fs.mkdirSync(dir, { recursive: true });

  const items = [];
  /* ★ 不把统计库拉进这份跨频道备份（2026-12-03）。
   *
   * stats.db 现在 **409MB**（17 个站 68 万行明细），而它已经有**自己的一套**
   * 每日备份：`/opt/mini-stats-v2/backup.sh` + `/etc/cron.d/mini-stats-backup`，
   * 每天 04:15 快照 → `integrity_check` → gzip，保留 14 天。
   *
   * 两边都备 = 同一份数据存两处，而这里是**未压缩**的：
   * 7 天 × 409MB ≈ 2.8G，实测已经堆到 1.6G。更糟的是它把整个备份拖慢、
   * 并且掩盖了"备份到底有没有成功"—— 只要那个几百 MB 的文件在，
   * 人就会以为备份是好的。
   *
   * 而且时间上它还更差：这里是 03:00 取，mini-stats 是 04:15 取，
   * 同一天里后者更新。所以留这边那份没有任何信息增量。
   *
   * 判定：统计库不进本包，manifest 里写明去哪取。
   * 判据（已核对）：mini-stats 的 gz 备份覆盖 11-21 起每天一份，
   * 11-27~12-03 这 7 天全部有，且都比本包 03:00 的更新。
   */
  const SKIP_CHANNELS = { stat: '统计库有独立每日备份（mini-stats/backup.sh，04:15，保留 14 天），不重复存' };
  const want = ['blog'];
  for (const k of CC.targets()) if (!want.includes(k) && !SKIP_CHANNELS[k]) want.push(k);
  if (!want.includes('account') && CC.NET.account) want.push('account');

  for (const key of want) {
    const meta = CC.META[key] || { name: key, file: '' };

    if (CC.SAME_AS_DIR[key]) {
      items.push({
        key, name: meta.name, skipped: true,
        note: '与「' + (CC.META[CC.SAME_AS_DIR[key]] || {}).name + '」同一个库，已包含在内',
      });
      continue;
    }

    if (key === 'blog') {
      const r = localSnapshot(dir);
      items.push({
        key, name: meta.name, ok: !!r.ok, file: r.ok ? r.name : '',
        size: r.size || 0, err: r.err || '',
      });
      continue;
    }

    if (!meta.file) {
      items.push({ key, name: meta.name, skipped: true, note: meta.note || '这个频道没有数据库' });
      continue;
    }

    const made = await CC.makeBackup(key);
    if (!made.ok) {
      items.push({ key, name: meta.name, ok: false, file: '', size: 0, err: made.err || '没有生成快照' });
      continue;
    }
    if (made.skipped) {
      items.push({ key, name: meta.name, skipped: true, note: made.err || '这个频道没有数据库' });
      continue;
    }

    const localName = key + '-' + st + '.db';
    const dest = path.join(dir, localName);
    const got = await CC.fetchBackupFile(key, made.name, dest);
    if (!got.ok) {
      items.push({ key, name: meta.name, ok: false, file: '', size: 0, err: got.err || '下载失败' });
      continue;
    }
    items.push({ key, name: meta.name, ok: true, file: localName, size: got.size, remote: made.name });
  }

  for (const it of items) {
    if (it.ok && it.file) it.sha256 = await sha256(path.join(dir, it.file));
  }

  const ups = uploadsInfo();
  const manifest = {
    version: 1,
    stamp: st,
    at: new Date().toISOString(),
    tz: 'UTC+8',
    note: '这是一份跨频道的完整快照：每个库都在同一分钟内取的，可以对着时间互相印证。',
    channels: items,
    /* ★ 明确写出"哪些频道没进来、为什么、去哪取"。
     * 不加这一段，恢复的人会以为包里就是全部 ——
     * 而"以为有备份"比"知道没有备份"危险得多。 */
    excluded: Object.keys(SKIP_CHANNELS).map(k => ({
      key: k,
      name: (CC.META[k] || {}).name || k,
      why: SKIP_CHANNELS[k],
      where: k === 'stat' ? '/opt/mini-stats-v2/data/backup-*.db.gz（每日 04:15，保留 14 天）' : '',
    })),
    uploads: {
      included: false,
      dir: ups.dir,
      files: ups.files,
      bytes: ups.bytes,
      why: '图片不在数据库里。138 MB 塞进下载包只会让人下不下来，所以只在这里报数 —— 恢复时把整个 uploads 目录拷过去。',
    },
    restore: [
      '1. 停掉要恢复的频道（docker stop blogsrv 等），旧库先改名留一份。',
      '2. 把对应 .db 覆盖回去：content.db / bbs.db / dir.db / account.db。',
      '   ★ stats.db（统计）不在本包里 —— 从 mini-stats 的 backup-*.db.gz 取，见 excluded。',
      '3. 目录里不要留 -wal / -shm 文件，否则 SQLite 会以为还有未提交的事务。',
      '4. 起服务，打开各频道首页确认内容都在。',
      '5. 图片：把 uploads 整个目录拷回上传目录（本包不含）。',
    ],
  };
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));

  const okAll = items.some(x => x.ok);
  const pruned = keep > 0 ? prune(keep) : 0;
  return { ok: okAll, dir, stamp: st, items, uploads: ups, pruned, manifest };
}

function prune(keep) {
  let dirs = [];
  try {
    dirs = fs.readdirSync(BACKUP_DIR)
      .filter(d => DIR_RE.test(d))
      .map(d => ({ d, m: fs.statSync(path.join(BACKUP_DIR, d)).mtimeMs }))
      .sort((a, b) => b.m - a.m);
  } catch (e) { return 0; }
  let n = 0;
  for (const x of dirs.slice(keep)) {
    try { fs.rmSync(path.join(BACKUP_DIR, x.d), { recursive: true, force: true }); n++; } catch (e) { /* 删不掉算了 */ }
  }
  return n;
}

function list() {
  let dirs = [];
  try { dirs = fs.readdirSync(BACKUP_DIR).filter(d => DIR_RE.test(d)); } catch (e) { return []; }
  return dirs
    .map(d => {
      const p = path.join(BACKUP_DIR, d);
      let m = null;
      try { m = JSON.parse(fs.readFileSync(path.join(p, 'manifest.json'), 'utf8')); } catch (e) { m = null; }
      let bytes = 0;
      try {
        for (const f of fs.readdirSync(p)) {
          try { bytes += fs.statSync(path.join(p, f)).size; } catch (e) { /* 跳过 */ }
        }
      } catch (e) { /* 空目录 */ }
      return { stamp: d, dir: p, bytes, manifest: m, mtime: (() => { try { return fs.statSync(p).mtime; } catch (e) { return new Date(0); } })() };
    })
    .sort((a, b) => b.stamp.localeCompare(a.stamp));
}

function fileIn(stampName, fileName) {
  if (!DIR_RE.test(String(stampName || ''))) return null;
  const base = path.join(BACKUP_DIR, stampName);
  const safe = path.basename(String(fileName || ''));
  if (!/^[a-z0-9._-]{3,80}$/i.test(safe)) return null;
  const f = path.join(base, safe);
  if (!f.startsWith(base + path.sep)) return null;
  try { if (!fs.statSync(f).isFile()) return null; } catch (e) { return null; }
  return f;
}

module.exports = { runAll, list, fileIn, BACKUP_DIR, DIR_RE, stamp, uploadsInfo };

let autoTimer = null;
let autoKick = null;

function nextAt(hour) {
  const OFFSET = 8 * 3600 * 1000;
  const now = Date.now();
  const d = new Date(now + OFFSET);
  d.setUTCHours(Number(hour) || 3, 0, 0, 0);
  let t = d.getTime() - OFFSET;
  if (t <= now + 60000) t += 86400000;      // 已经过了/就在眼前 → 明天
  return t;
}

async function autoRun() {
  try {
    const r = await runAll({ keep: 7 });
    const okN = r.items.filter(x => x.ok).length;
    const badN = r.items.filter(x => x.ok === false).length;
    console.log(`[backup] 自动备份 ${r.stamp}：${okN} 个库${badN ? `，${badN} 个失败` : ''}`);
    if (badN) for (const x of r.items.filter(y => y.ok === false)) console.log(`[backup]   ${x.name}：${x.err}`);
  } catch (e) {
    console.error('[backup] 自动备份失败：', e && e.message);
  }
}

function startAuto() {
  if (autoTimer || autoKick) return;
  if (String(process.env.BACKUP_AUTO || '') === '0') {
    console.log('[backup] 自动备份已关闭（BACKUP_AUTO=0）');
    return;
  }
  const hour = Number(process.env.BACKUP_HOUR || 3);
  const delay = Math.max(nextAt(hour) - Date.now(), 60000);
  const fire = () => { autoRun().finally(() => { autoTimer = setTimeout(fire, 86400000); if (autoTimer.unref) autoTimer.unref(); }); };
  autoKick = setTimeout(fire, delay);
  if (autoKick.unref) autoKick.unref();
  console.log(`[backup] 自动备份：每天 ${hour}:00（东八区），${new Date(Date.now() + delay).toISOString()} 首次`);
}

module.exports.startAuto = startAuto;
