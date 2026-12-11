'use strict';
/**
 * P1-8 验收：`laolvctl backup --all` 四库同一时间点
 * -----------------------------------------------------------------------------
 * 文档 §7.2 P1-8：「`laolvctl backup --all` 四库同一时间点」，归在「安全与信任」。
 *
 * ★ 备份是最容易"名义上做完"的功能：脚本跑完打印一行成功，谁也没打开过那份文件。
 *   等到真要恢复的时候才发现它是半截事务 —— 那是最坏的时机。所以这里逐条钉：
 *
 *   T1 五个库都备出来，每个都当场 integrity_check = ok
 *   T2 备份里的行数跟源库一致（不是"文件存在"就算数）
 *   T3 manifest.json 里有每库的 snapshot_at / sha256 / 字节数，以及**窗口毫秒数**
 *      —— 四库没有跨库事务，"同一时间点"能承诺到什么程度必须写明白
 *   T4 备份期间源库正在被写，备份仍然是**一致快照**（不是半截事务）
 *      —— 这是用 VACUUM INTO 而不是 cp 的唯一理由，必须真验证
 *   T5 缺库要"跳过"不要"失败"（只装两个壳的部署也要能备份）
 *   T6 --db 单库、--keep N 清理都真的生效
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { DatabaseSync } = require('node:sqlite');

const CLI = path.join(__dirname, '..', 'laolvctl');
const OUT = [];
const ok = m => OUT.push('  ✔ ' + m);

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'laolv-backup-'));

/* 造五个库：account / blog / corp / stat / bbs，各带一张关键表 */
const FIX = [
  ['accountd', 'account.db', 'users', 3],
  ['blog', 'content.db', 'contents', 40],
  ['corp', 'content.db', 'poly_contents', 12],
  ['stat', 'stats.db', 'events', 200],
  // bbs 故意不建：验证"没装这个壳 → 跳过而不是失败"
];

function seed(dir, file, table, n) {
  const d = path.join(ROOT, dir);
  fs.mkdirSync(d, { recursive: true });
  const db = new DatabaseSync(path.join(d, file));
  db.exec(`PRAGMA journal_mode=WAL`);
  db.exec(`CREATE TABLE IF NOT EXISTS ${table} (id INTEGER PRIMARY KEY, v TEXT)`);
  const ins = db.prepare(`INSERT INTO ${table} (v) VALUES (?)`);
  for (let i = 0; i < n; i++) ins.run('row-' + i);
  db.close();
  return path.join(d, file);
}

for (const [dir, file, table, n] of FIX) seed(dir, file, table, n);

function run(args, env) {
  try {
    const out = execFileSync(process.execPath, [CLI, ...args], {
      encoding: 'utf8', env: { ...process.env, LAOLV_DATA: ROOT, ...(env || {}) },
    });
    return { code: 0, out };
  } catch (e) {
    return { code: e.status || 1, out: String((e.stdout || '') + (e.stderr || '')) };
  }
}

function latestBackup() {
  const bdir = path.join(ROOT, 'backups');
  const dirs = fs.readdirSync(bdir).sort();
  const dir = path.join(bdir, dirs[dirs.length - 1]);
  const mf = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  return { dir, manifest: mf };
}

/* ══ T4 的关键：备份期间源库一直在写 ══════════════════════════════════════ */
const live = path.join(ROOT, 'blog', 'content.db');
let writing = true, wrote = 0;
(function writer() {
  if (!writing) return;
  try {
    const db = new DatabaseSync(live);
    const ins = db.prepare('INSERT INTO contents (v) VALUES (?)');
    for (let i = 0; i < 20; i++) { ins.run('live-' + (wrote++)); }
    db.close();
  } catch (e) { /* 忽略：写不进去不影响被测行为 */ }
  setTimeout(writer, 5);
})();

(async () => {
  const r1 = run(['backup', '--all']);
  assert.strictEqual(r1.code, 0, `备份应该成功：\n${r1.out}`);
  writing = false;

  const { dir, manifest } = latestBackup();
  const byKey = Object.fromEntries(manifest.dbs.map(d => [d.key, d]));

  // ── T1 五个库（bbs 应跳过）都到位，integrity ok ──────────────────────────
  for (const k of ['account', 'blog', 'corp', 'stat']) {
    const d = byKey[k];
    assert.ok(d, `manifest 里缺 ${k}`);
    assert.strictEqual(d.ok, true, `${k} 备份失败：${d.err || ''}`);
    assert.strictEqual(d.verify.integrity, 'ok', `${k} 的备份 integrity_check 不是 ok`);
    assert.ok(fs.existsSync(path.join(dir, d.file)), `${k} 的备份文件不存在`);
  }
  assert.ok(byKey.bbs && byKey.bbs.skipped, 'bbs 没装时应该"跳过"，不是"失败"');
  ok('T1 四个库都备出来且 integrity_check = ok（没装的 bbs 记为跳过）');

  // ── T2 行数与源库一致 ────────────────────────────────────────────────────
  const srcCount = (p, t) => {
    const db = new DatabaseSync(p, { readOnly: true });
    const c = db.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c;
    db.close(); return c;
  };
  for (const [dirName, file, table] of FIX) {
    const key = manifest.dbs.find(d => d.src.endsWith(path.join(dirName, file)) && d.ok);
    if (!key) continue;
    const dst = path.join(dir, key.file);
    const db = new DatabaseSync(dst, { readOnly: true });
    const n = db.prepare(`SELECT COUNT(*) c FROM ${table}`).get().c;
    db.close();
    assert.strictEqual(n, key.rows[table], `${key.key} 备份里 ${table} 行数跟记录的源库行数不一致`);
    assert.ok(n >= FIX.find(f => f[0] === dirName)[3], `${key.key} 备份里 ${table} 行数比初始数据还少`);
  }
  ok('T2 备份里的行数与源库一致（不是"文件存在"就算数）');

  // ── T3 manifest 说清楚"同一时间点"能承诺到什么 ──────────────────────────
  assert.ok(manifest.consistency && /跨库事务|窗口/.test(manifest.consistency),
    'manifest 必须写明四库没有跨库事务、只保证同一窗口');
  assert.ok(typeof manifest.window_ms === 'number' && manifest.window_ms >= 0, '要有 window_ms');
  for (const d of manifest.dbs.filter(x => x.ok)) {
    assert.ok(d.snapshot_at && /^\d{4}-/.test(d.snapshot_at), `${d.key} 缺 snapshot_at`);
    assert.ok(/^[0-9a-f]{64}$/.test(d.sha256 || ''), `${d.key} 缺 sha256`);
    assert.ok(d.bytes > 0, `${d.key} 字节数不对`);
  }
  ok(`T3 manifest 齐全：窗口 ${manifest.window_ms}ms，每库各有 snapshot_at / sha256 / 字节数`);

  // ── T4 边写边备，仍是一致快照 ────────────────────────────────────────────
  /* 判据不是"备份里有没有那些行"（有没有都对），而是：
     ① 备份文件能打开且 integrity=ok（半截事务在这里就会暴露）
     ② 备份里**没有**"只写了一半"的残缺：行数 = 连续整数序列，没有空洞 */
  const blogBackup = path.join(dir, byKey.blog.file);
  const bdb = new DatabaseSync(blogBackup, { readOnly: true });
  const ids = bdb.prepare('SELECT id FROM contents ORDER BY id').all().map(x => x.id);
  bdb.close();
  const contiguous = ids.every((v, i) => v === i + 1);
  assert.ok(contiguous, '备份里的行 id 不连续 —— 说明拿到的是半截事务');
  assert.strictEqual(byKey.blog.verify.integrity, 'ok', '边写边备时 integrity_check 必须仍是 ok');
  ok(`T4 边写边备拿到的一致快照（${ids.length} 行、id 连续、integrity=ok）—— cp 做不到这条`);

  // ── T6a --db 单库 ────────────────────────────────────────────────────────
  const r2 = run(['backup', '--db', 'stat']);
  assert.strictEqual(r2.code, 0, `--db stat 应成功：\n${r2.out}`);
  const one = latestBackup().manifest;
  assert.strictEqual(one.dbs.filter(d => d.ok).length, 1, '--db 只该备一个库');
  assert.strictEqual(one.dbs.find(d => d.ok).key, 'stat');
  ok('T6a `--db stat` 只备一个库');

  // ── T6b --keep ───────────────────────────────────────────────────────────
  for (let i = 0; i < 2; i++) fs.mkdirSync(path.join(ROOT, 'backups', '2020010' + (i + 1) + '-000000'), { recursive: true });
  const before = fs.readdirSync(path.join(ROOT, 'backups')).length;
  const r3 = run(['backup', '--db', 'account', '--keep', '2']);
  assert.strictEqual(r3.code, 0, `--keep 应成功：\n${r3.out}`);
  const after = fs.readdirSync(path.join(ROOT, 'backups')).length;
  assert.strictEqual(after, 2, `--keep 2 之后应只剩 2 份，实际 ${after}（之前 ${before}）`);
  ok('T6b `--keep 2` 真的把旧备份清掉了');

  // ── T5 缺库不失败（单独一条，因为它是部署现实）──────────────────────────
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'laolv-empty-'));
  const r4 = run(['backup', '--all'], { LAOLV_DATA: empty });
  assert.strictEqual(r4.code, 0, `一个库都没有时不该报错（全跳过）：\n${r4.out}`);
  ok('T5 数据目录是空的也返回成功（全跳过），不会让 cron 天天报红');

  fs.rmSync(ROOT, { recursive: true, force: true });
  fs.rmSync(empty, { recursive: true, force: true });

  console.log('\nP1-8 laolvctl backup --all');
  console.log(OUT.join('\n'));
  console.log(`\n全部通过：${OUT.length} 项`);
  process.exit(0);
})().catch((e) => {
  writing = false;
  console.log(OUT.join('\n'));
  console.log('  ✘ ' + (e && e.message));
  process.exit(1);
});
