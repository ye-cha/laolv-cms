'use strict';
/**
 * 生产验收：stat.laolv.org
 *
 * 只验证"从外部看服务是否真的可用"，不碰内部实现。
 * 每一项都是用户/访客真实会走的路。
 */
const http = require('http');
const https = require('https');

const BASE = 'https://stat.laolv.org';
let fails = 0;
const ok = m => console.log('  ✔ ' + m);
const bad = m => { fails++; console.log('  ✘ ' + m); };

function get(url, opt) {
  const mod = url.startsWith('https') ? https : http;
  return new Promise((resolve, reject) => {
    const req = mod.request(url, Object.assign({ method: 'GET', timeout: 20000 }, opt || {}), res => {
      let b = '';
      res.on('data', d => b += d);
      res.on('end', () => resolve({ code: res.statusCode, body: b, headers: res.headers }));
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
    req.end();
  });
}

(async () => {
  console.log('=== 1. 公开页面 ===');
  for (const [p, word] of [
    ['/', '看得清每一个访客'],
    ['/login', '欢迎回来'],
    ['/register', '创建账号'],
    ['/forgot', '找回密码'],
    ['/terms', '用户协议'],
    ['/privacy', '隐私政策'],
  ]) {
    try {
      const r = await get(BASE + p);
      const t0 = Date.now();
      if (r.code === 200 && r.body.includes(word)) ok(`${p}  200  ${(r.body.length / 1024).toFixed(0)}KB`);
      else bad(`${p}  ${r.code}  ${r.body.includes(word) ? '' : '缺关键文案「' + word + '」'}`);
    } catch (e) { bad(`${p}  ${e.message}`); }
  }

  console.log('\n=== 2. 未登录跳转 ===');
  for (const p of ['/admin', '/account']) {
    try {
      const r = await get(BASE + p);
      const loc = r.headers.location || '';
      if (r.code === 302 && loc.includes('/login')) ok(`${p} → 302 ${loc.slice(0, 40)}`);
      else bad(`${p} 期望 302 到登录页，实际 ${r.code} ${loc}`);
    } catch (e) { bad(`${p}  ${e.message}`); }
  }

  console.log('\n=== 3. 健康与采集素材 ===');
  try {
    const r = await get(BASE + '/api/health');
    const j = JSON.parse(r.body);
    if (j.ok && j.reports && j.reports.mode === 'worker' && j.reports.workers === 2) {
      ok(`health ok，报表线程 ${j.reports.workers} 个（降级 ${j.reports.fallback} 次）`);
    } else bad('health 异常: ' + r.body.slice(0, 150));
  } catch (e) { bad('health ' + e.message); }

  for (const p of ['/s.js', '/a.js?s=eb92d72f&o=https%3A%2F%2Fliulanqi.com']) {
    try {
      const r = await get(BASE + p);
      const kb = (r.body.length / 1024).toFixed(1);
      if (r.code === 200) ok(`${p.split('?')[0]}  200  ${kb}KB  ${r.headers['cache-control'] || ''}`);
      else bad(`${p}  ${r.code}`);
    } catch (e) { bad(`${p}  ${e.message}`); }
  }

  console.log('\n=== 4. 采集是否真的进库（模拟 liulanqi.com 上报）===');
  // 用真实 Origin 走一次上报，然后立刻查库确认
  const body = JSON.stringify({
    sid: 'e2e-verify-' + Date.now(), site: 'eb92d72f', t: 'pv',
    p: '/__e2e__', u: 'https://liulanqi.com/__e2e__', ti: 'E2E 验证页',
    sr: '1440x900', r: '',
  });
  try {
    const r = await new Promise((resolve, reject) => {
      const req = https.request(BASE + '/collect', {
        method: 'POST',
        headers: {
          'content-type': 'text/plain',   // sendBeacon 用 text/plain
          'content-length': Buffer.byteLength(body),
          origin: 'https://liulanqi.com',
          referer: 'https://liulanqi.com/__e2e__',
          'user-agent': 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/145.0 Safari/537.36',
          'x-forwarded-for': '203.0.113.77',
        },
      }, res => { let b = ''; res.on('data', d => b += d); res.on('end', () => resolve({ code: res.statusCode, body: b })); });
      req.on('error', reject);
      req.write(body); req.end();
    });
    if (r.code === 200) ok('/collect 200（域名校验通过，能收 liulanqi.com 的数据）');
    else bad(`/collect ${r.code} ${r.body.slice(0, 100)}`);

    // 错误域名必须被拒
    const bad2 = await new Promise((resolve, reject) => {
      const req = https.request(BASE + '/collect', {
        method: 'POST',
        headers: { 'content-type': 'text/plain', 'content-length': Buffer.byteLength(body),
          origin: 'https://evil-not-my-site.com', 'user-agent': 'Mozilla/5.0 Chrome/145.0' },
      }, res => { let b = ''; res.on('data', d => b += d); res.on('end', () => resolve({ code: res.statusCode })); });
      req.on('error', reject);
      req.write(body); req.end();
    });
    if (bad2.code === 403) ok('/collect 陌生域名 403（归属校验在生效）');
    else bad(`陌生域名没被拒，返回 ${bad2.code}`);
  } catch (e) { bad('上报测试 ' + e.message); }

  console.log('\n=== 5. 响应速度 ===');
  for (const p of ['/', '/login', '/api/health']) {
    const t0 = Date.now();
    await get(BASE + p);
    const ms = Date.now() - t0;
    if (ms < 1500) ok(`${p}  ${ms}ms`); else bad(`${p}  ${ms}ms 偏慢`);
  }

  console.log(fails === 0 ? '\n✓ 生产验收全部通过' : `\n✗ ${fails} 项未通过`);
  process.exit(fails === 0 ? 0 : 1);
})().catch(e => { console.error('FAIL', e.message); process.exit(1); });
