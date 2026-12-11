'use strict';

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

  
  const legacy = await get('/s.js');
  assert.strictEqual(legacy.status, 200, '/s.js 必须 200');
  assert.strictEqual(legacy.body.trim(), loaderFile,
    '不带 ?s 的 /s.js 必须与 lib/loader.js 逐字节相同 —— 老标签靠它继续统计');
  ok(`T1 老标签继续可用：/s.js 仍是冻结的加载器（${Buffer.byteLength(loaderFile)} 字节）`);

  
  const merged = await get(`/s.js?s=${SITE}&o=${encodeURIComponent('https://stat.test')}`);
  assert.strictEqual(merged.status, 200, '合并版必须 200');
  assert.ok(!/createElement\(\s*['"]script['"]\s*\)/.test(merged.body),
    '合并版里不许再出现 createElement("script") —— 那是两段式的特征');
  assert.ok(/\/collect/.test(merged.body), '合并版必须自带上报地址');
  ok('T2 合并版是单文件：没有二次加载脚本，自带上报逻辑');

  
  assert.ok(merged.body.includes(`"${SITE}"`) || merged.body.includes(SITE),
    '合并版必须已把站点 id 写进代码');
  assert.ok(merged.body.includes('https://stat.test/collect'),
    '合并版的 endpoint 必须是 PUBLIC_ORIGIN + /collect');
  ok('T3 一个请求拿到就能跑：站点 id 与上报地址都已内联');

  
  const agent = await get(`/a.js?s=${SITE}&o=${encodeURIComponent('https://stat.test')}`);
  assert.strictEqual(agent.status, 200, '/a.js 必须仍然可用（老缓存里的加载器还会来取）');
  const twoStage = Buffer.byteLength(loaderFile) + Buffer.byteLength(agent.body);
  const oneShot = Buffer.byteLength(merged.body);
  assert.ok(oneShot <= twoStage,
    `合并版不许比两段之和更大：合并 ${oneShot}B vs 两段 ${twoStage}B`);
  ok(`T4 尺寸没变大：单文件 ${oneShot}B，两段之和 ${twoStage}B（省 ${twoStage - oneShot}B + 1 次往返）`);

  
  assert.strictEqual(merged.headers.etag, agent.headers.etag,
    '同参数下 /s.js?s= 与 /a.js?s= 的 etag 必须相同 —— 说明共用同一个生成函数');
  ok('T5 两个出口共用一个生成函数（etag 相同）');

  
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
