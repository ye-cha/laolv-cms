'use strict';
/**
 * P1-9 验收：统计脚本合并成单文件（省一次 RTT）
 * -----------------------------------------------------------------------------
 * 文档 §7.2 P1-9 原文：「统计脚本合并成单文件（省一次 RTT，2.9KB → 约 2.6KB + 少 1 请求）」，
 * 理由是「『比 Umami 更轻』要成为宣传语，得先真的更轻」。
 *
 * ★ 这条最容易变成"名义上做完了"：代码里加个 /s.js?s= 分支就算完，
 *   可线上老标签还是走两段式、片段还是老的、尺寸反而变大 —— 全都看不出来。
 *   所以这里逐条钉死，每一条都是**能在浏览器 Network 面板里看见的事实**：
 *
 *   T1 老标签继续能用：`/s.js`（不带 ?s）与 lib/loader.js **逐字节相同**
 *      —— 线上几百个 `data-site=` 标签不会因为我们发新版就变，它们必须继续统计
 *   T2 合并版真的是"单文件"：返回体里**没有** `document.createElement('script')`
 *      —— 那正是加载器的特征；有它说明还是两段式，只是换了个 URL
 *   T3 合并版自带全部配置：站点 id 与上报地址都已经算进代码里
 *      —— 一个请求拿到的就能跑，不需要第二个请求告诉它去哪儿
 *   T4 合并版 ≤ 两段之和（尺寸不许"合并后反而变大"）
 *   T5 生成函数只有一处：`/a.js?s=` 与 `/s.js?s=` 同参数时 etag 相同
 *      —— 两份代码各写一遍，改一处必漏另一处（这是这个项目的老毛病）
 *   T6 嵌入片段只有一处出口，且指向合并版
 */
const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 3211;
const mockAcc = require('./mock-accountd');
mockAcc.start();
process.env.ACCOUNTD = mockAcc.url();
process.env.ACCOUNTD_INTERNAL_KEY = mockAcc.KEY;

const ROOT = path.join(__dirname, '..');
const DB = path.join(ROOT, 'data', 'merged.test.db');
for (const f of [DB, DB + '-wal', DB + '-shm']) { try { fs.rmSync(f, { force: true }); } catch (e) {} }
process.env.DB_FILE = DB;
process.env.SALT = 'merged-test-salt';
process.env.REPORT_OFFLOAD = '0';
process.env.PUBLIC_ORIGIN = 'https://stat.test';

const { server, db } = require('../server');

const OUT = [];
const ok = m => OUT.push('  ✔ ' + m);

const SITE = 'sitemerge';
db.prepare('INSERT INTO users (id,email,pw_hash,created_at) VALUES (1,?,?,?)').run('m@x.com', 'x', 1);
db.prepare(`INSERT INTO sites (id,name,domain,tz_offset,created_at,features,record_rate,enabled)
  VALUES (?,?,?,?,?,?,?,?)`).run(SITE, '合并测试站', 'example.com', 480, 1, 'ev,heat', 100, 1);

function get(p) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method: 'GET' }, res => {
      const c = [];
      res.on('data', x => c.push(x));
      res.on('end', () => resolve({
        status: res.statusCode, headers: res.headers, body: Buffer.concat(c).toString('utf8'),
      }));
    });
    r.on('error', reject);
    r.end();
  });
}

(async () => {
  await new Promise(r => server.listen(PORT, r));
  const loaderFile = fs.readFileSync(path.join(ROOT, 'lib', 'loader.js'), 'utf8').trim();

  // ── T1 老标签不受影响 ───────────────────────────────────────────────────────
  const legacy = await get('/s.js');
  assert.strictEqual(legacy.status, 200, '/s.js 必须 200');
  assert.strictEqual(legacy.body.trim(), loaderFile,
    '不带 ?s 的 /s.js 必须与 lib/loader.js 逐字节相同 —— 老标签靠它继续统计');
  ok(`T1 老标签继续可用：/s.js 仍是冻结的加载器（${Buffer.byteLength(loaderFile)} 字节）`);

  // ── T2 合并版不是加载器 ─────────────────────────────────────────────────────
  const merged = await get(`/s.js?s=${SITE}&o=${encodeURIComponent('https://stat.test')}`);
  assert.strictEqual(merged.status, 200, '合并版必须 200');
  assert.ok(!/createElement\(\s*['"]script['"]\s*\)/.test(merged.body),
    '合并版里不许再出现 createElement("script") —— 那是两段式的特征');
  assert.ok(/\/collect/.test(merged.body), '合并版必须自带上报地址');
  ok('T2 合并版是单文件：没有二次加载脚本，自带上报逻辑');

  // ── T3 自带配置 ─────────────────────────────────────────────────────────────
  assert.ok(merged.body.includes(`"${SITE}"`) || merged.body.includes(SITE),
    '合并版必须已把站点 id 写进代码');
  assert.ok(merged.body.includes('https://stat.test/collect'),
    '合并版的 endpoint 必须是 PUBLIC_ORIGIN + /collect');
  ok('T3 一个请求拿到就能跑：站点 id 与上报地址都已内联');

  // ── T4 尺寸 ─────────────────────────────────────────────────────────────────
  const agent = await get(`/a.js?s=${SITE}&o=${encodeURIComponent('https://stat.test')}`);
  assert.strictEqual(agent.status, 200, '/a.js 必须仍然可用（老缓存里的加载器还会来取）');
  const twoStage = Buffer.byteLength(loaderFile) + Buffer.byteLength(agent.body);
  const oneShot = Buffer.byteLength(merged.body);
  assert.ok(oneShot <= twoStage,
    `合并版不许比两段之和更大：合并 ${oneShot}B vs 两段 ${twoStage}B`);
  ok(`T4 尺寸没变大：单文件 ${oneShot}B，两段之和 ${twoStage}B（省 ${twoStage - oneShot}B + 1 次往返）`);

  // ── T5 生成函数只有一处 ─────────────────────────────────────────────────────
  assert.strictEqual(merged.headers.etag, agent.headers.etag,
    '同参数下 /s.js?s= 与 /a.js?s= 的 etag 必须相同 —— 说明共用同一个生成函数');
  ok('T5 两个出口共用一个生成函数（etag 相同）');

  // ── T6 片段出口 ─────────────────────────────────────────────────────────────
  const srcTxt = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  const idCount = (srcTxt.match(/\/s\.js\?s=/g) || []).length;
  assert.ok(idCount >= 1, '片段必须指向合并版');
  assert.ok(!/snippet:\s*`[^`]*data-site=/.test(srcTxt),
    '不许再有人手写 <script ... data-site=...> 片段 —— 片段只许从 snippetFor() 出');
  ok('T6 嵌入片段只有一个出口（snippetFor），指向合并版');

  console.log('\nP1-9 统计脚本合并');
  console.log(OUT.join('\n'));
  console.log(`\n全部通过：6 项`);
  try { server.close(); } catch (e) {}
  process.exit(0);
})().catch((e) => {
  console.log(OUT.join('\n'));
  console.log('  ✘ ' + (e && e.message));
  process.exit(1);
});
