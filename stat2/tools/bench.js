'use strict';
/**
 * 面板耗时基准 —— 改代码前后都跑一遍，只认数字
 *
 * 用法: node tools/bench.js [baseUrl] [siteId]
 *   默认 http://127.0.0.1:3300；站点不给就取 /api/sites 第一个。
 *   账号默认 laolv@local / password123（本地演示库）。
 *
 * 每个面板跑 3 次取中位数，且**带 nocache=1** —— 目的是量"真算一遍"要多久，
 * 不被面板缓存挡住。想看缓存后的数字就去掉 nocache（脚本另有一段）。
 */
const http = require('http');
const https = require('https');

const BASE = (process.argv[2] || 'http://127.0.0.1:3300').replace(/\/$/, '');
const SITE_ARG = process.argv[3] || '';
const U = new URL(BASE);
const lib = U.protocol === 'https:' ? https : http;

let cookie = '';
function req(path, opts = {}) {
  return new Promise((res, rej) => {
    const t0 = process.hrtime.bigint();
    const r = lib.request({
      host: U.hostname, port: U.port || (U.protocol === 'https:' ? 443 : 80), path,
      method: opts.method || 'GET',
      headers: {
        'content-type': 'application/json',
        ...(cookie ? { cookie } : {}),
        ...(opts.headers || {}),
      },
    }, rs => {
      let b = '';
      rs.on('data', c => b += c);
      rs.on('end', () => {
        const ms = Number(process.hrtime.bigint() - t0) / 1e6;
        // ★ cookie 要**合并**不能替换（2026-11-23 踩到）
        //   服务端除了会话 msid，还会下发 ms_site（记住当前站点）。
        //   第一版直接 `cookie = 全部 Set-Cookie`，于是拿到 ms_site 那次就把 msid 冲掉了，
        //   下一个请求立刻变成未登录 → 302 跳登录页，看着像"登录态失效"的 bug。
        //   浏览器是按 name 合并的，脚本也必须按 name 合并。
        const sc = rs.headers['set-cookie'];
        if (sc && sc.length) {
          const jar = new Map(cookie ? cookie.split('; ').map(x => [x.split('=')[0], x]) : []);
          for (const c of sc) { const kv = c.split(';')[0]; jar.set(kv.split('=')[0], kv); }
          cookie = [...jar.values()].join('; ');
        }
        res({ status: rs.statusCode, body: b, ms, headers: rs.headers });
      });
    });
    r.on('error', rej);
    if (opts.body) r.write(JSON.stringify(opts.body));
    r.end();
  });
}

(async () => {
  const login = await req('/api/login', { method: 'POST', body: { email: 'laolv@local', pw: 'password123' } });
  if (login.status !== 200) { console.error('登录失败', login.status, login.body.slice(0, 120)); process.exit(1); }

  let siteId = SITE_ARG;
  if (!siteId) {
    const s = await req('/api/sites');
    try { siteId = JSON.parse(s.body).sites[0].id; } catch (e) {}
  }
  console.log(`站点 ${siteId}  目标 ${BASE}\n`);

  const panels = ['overview', 'realtime', 'visits', 'trend', 'weekmonth',
    'src-overview', 'src-detail', 'src-search', 'src-external', 'src-keywords', 'src-ai',
    'content-pages', 'content-entry', 'content-dir', 'content-hosts',
    'aud-vtype', 'aud-engage', 'aud-sys', 'aud-env', 'aud-geo', 'aud-isp', 'aud-ip',
    'bots', 'events'];

  const rows = [];
  let total = 0;
  for (const p of panels) {
    const runs = [];
    let size = 0, status = 0;
    for (let i = 0; i < 3; i++) {
      const r = await req(`/panel?p=${p}&site=${siteId}&r=30&nocache=1&_=${i}`);
      runs.push(r.ms); size = r.body.length; status = r.status;
    }
    runs.sort((a, b) => a - b);
    total += runs[1];
    rows.push({ p, med: runs[1], min: runs[0], size, status });
  }

  rows.sort((a, b) => b.med - a.med);
  for (const r of rows) {
    const warn = r.status !== 200 ? ' ⚠' + r.status : '';
    console.log(r.p.padEnd(16), 'median', (r.med.toFixed(1) + 'ms').padStart(9),
      ' min', (r.min.toFixed(1) + 'ms').padStart(9),
      ' size', (Math.round(r.size / 1024) + 'KB').padStart(7), warn);
  }
  console.log('\n合计中位数', total.toFixed(1) + 'ms', ' 平均', (total / rows.length).toFixed(1) + 'ms');

  // /admin 首屏（含 SSR 首面板）
  const adm = [];
  let asize = 0;
  for (let i = 0; i < 3; i++) {
    const r = await req(`/admin?site=${siteId}&r=30&_=${i}`);
    adm.push(r.ms); asize = r.body.length;
  }
  adm.sort((a, b) => a - b);
  console.log('/admin 首屏    median', (adm[1].toFixed(1) + 'ms').padStart(9), ' size', Math.round(asize / 1024) + 'KB');
})();
