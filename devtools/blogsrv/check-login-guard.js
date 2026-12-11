'use strict';


const http = require('node:http');
const { URL } = require('node:url');

const BASE = process.argv[2] || 'http://127.0.0.1:8099';
const STAMP = Date.now().toString(36);
const U1 = 'lgprobe-' + STAMP;     
const U2 = 'lgprobe-' + STAMP + 'b'; 


const PROBE_IP = '198.18.' + (1 + Math.floor(Math.random() * 200)) + '.' + (1 + Math.floor(Math.random() * 250));

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}


function postLogin(username, password, ip) {
  return new Promise(resolve => {
    const u = new URL('/login', BASE);
    const form = 'username=' + encodeURIComponent(username) + '&password=' + encodeURIComponent(password);
    const t0 = process.hrtime.bigint();
    const r = http.request({
      method: 'POST',
      hostname: u.hostname,
      port: u.port || 80,
      path: u.pathname,
      timeout: 15000,
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'content-length': Buffer.byteLength(form),
        
        'x-forwarded-for': ip || PROBE_IP,
      },
    }, res => {
      let d = '';
      res.on('data', c => { d += c; });
      res.on('end', () => {
        const ms = Number(process.hrtime.bigint() - t0) / 1e6;
        resolve({ code: res.statusCode, headers: res.headers, body: d, ms });
      });
    });
    r.on('timeout', () => { r.destroy(); resolve({ code: 0, headers: {}, body: '', ms: 0 }); });
    r.on('error', e => resolve({ code: 0, headers: {}, body: '', ms: 0, err: e.message }));
    r.write(form);
    r.end();
  });
}

function get(path) {
  return new Promise(resolve => {
    const u = new URL(path, BASE);
    const r = http.request({ method: 'GET', hostname: u.hostname, port: u.port || 80, path: u.pathname, timeout: 15000 },
      res => {
        let d = '';
        res.on('data', c => { d += c; });
        res.on('end', () => resolve({ code: res.statusCode, headers: res.headers, body: d }));
      });
    r.on('timeout', () => { r.destroy(); resolve({ code: 0, headers: {}, body: '' }); });
    r.on('error', () => resolve({ code: 0, headers: {}, body: '' }));
    r.end();
  });
}

(async () => {
  console.log('登录限流闸门 → ' + BASE);
  console.log('  探测账号 ' + U1 + ' / 对照账号 ' + U2 + '\n');

  
  const g = await get('/login');
  ok('C0 登录页可达（HTTP ' + g.code + '）', g.code === 200, 'HTTP ' + g.code);
  if (g.code !== 200) {
    console.log('\n服务不可达，其余判据不成立。' + pass + ' 通过 / ' + (fail + 1) + ' 失败');
    process.exit(1);
  }

  
  const r1 = await postLogin(U1, 'wrong-pw-0');
  ok('C1 首次错密码返回 401（HTTP ' + r1.code + '）', r1.code === 401, 'HTTP ' + r1.code);
  ok('C1b 401 页面提示是中文人话', /账号或密码不对/.test(r1.body), (r1.body || '').slice(0, 120));

  
  let codes = [];
  for (let i = 2; i <= 5; i++) {
    const r = await postLogin(U1, 'wrong-pw-' + i);
    codes.push(r.code);
  }
  ok('C2 第 2–5 次仍为 401（实际 ' + codes.join(',') + '）', codes.every(c => c === 401), codes.join(','));

  
  const r6 = await postLogin(U1, 'wrong-pw-6');
  ok('C3 第 6 次被拦（HTTP ' + r6.code + '）', r6.code === 429, 'HTTP ' + r6.code);

  
  const ra = Number(r6.headers['retry-after'] || 0);
  ok('C4 429 带 Retry-After（' + r6.headers['retry-after'] + '）', Number.isFinite(ra) && ra > 0, String(r6.headers['retry-after']));

  
  ok('C5 429 提示是中文人话', /试得太频繁/.test(r6.body), (r6.body || '').slice(0, 160));
  ok('C5b 429 页面没有英文堆栈', !/\bat\s+\w+\s+\(|Error:|Traceback/.test(r6.body || ''), '');
  ok('C5c 429 页面没有把探测账号回显到错误框之外的位置泄漏内部信息',
    !/lgprobe-.*lgprobe-/.test(r6.body || ''), '');

  
  const r2 = await postLogin(U2, 'wrong-pw-0');
  ok('C6 别人的账号不受连累（HTTP ' + r2.code + '）', r2.code === 401, 'HTTP ' + r2.code);

  
  const OTHER_IP = '198.18.' + (1 + Math.floor(Math.random() * 200)) + '.'
    + (1 + Math.floor(Math.random() * 250));
  const r2b = await postLogin(U2, 'wrong-pw-0', OTHER_IP);
  ok('C6b 换 IP 打同一账号不会被上一个 IP 的锁连累（HTTP ' + r2b.code + '）',
    r2b.code === 401, 'HTTP ' + r2b.code);

  
  const r3 = await postLogin('lgprobe-nobody-' + STAMP, 'x');
  ok('C7 不存在的账号同样返回 401（HTTP ' + r3.code + '）', r3.code === 401, 'HTTP ' + r3.code);

  
  const lockedTimes = [];
  let lockedAll429 = true;
  for (let i = 0; i < 3; i++) {
    const r = await postLogin(U1, 'wrong-pw-again-' + i);
    lockedTimes.push(r.ms);
    if (r.code !== 429) lockedAll429 = false;
  }
  const maxLocked = Math.max(...lockedTimes);
  const minNormal = Math.min(r1.ms, r2.ms);
  ok('C8 被锁后不做密码校验（锁定后最长 ' + maxLocked.toFixed(0) + 'ms < 正常路径最短 ' + minNormal.toFixed(0) + 'ms）',
    lockedAll429 && maxLocked < minNormal * 0.5,
    'locked=' + lockedTimes.map(t => t.toFixed(0)).join('/') + 'ms normal=' + minNormal.toFixed(0) + 'ms'
    + (lockedAll429 ? '' : '（其中有不返回 429 的请求）'));

  
  const r7 = await postLogin(U1, 'wrong-pw-7');
  const ra2 = Number(r7.headers['retry-after'] || 0);
  ok('C9 Retry-After 不因再次请求而重置（' + ra + ' → ' + ra2 + '）', ra2 > 0 && ra2 <= ra + 2, ra + ' → ' + ra2);

  console.log('\n' + (fail === 0 ? '全部通过' : '有失败') + '：' + pass + ' 通过 / ' + fail + ' 失败');
  console.log('\n提示：本地这台进程里的限流桶已写入 ' + U1 + '（10 分钟后自动过期），');
  console.log('      不会影响任何真实账号；重启进程即完全清零。');
  process.exit(fail === 0 ? 0 : 1);
})();
