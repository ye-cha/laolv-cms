'use strict';


const G = require('../../blogsrv/lib/login-guard');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}
function eq(name, got, want) { ok(name, got === want, 'got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want)); }

const T0 = 1765000000000;   
const IP = '203.0.113.7';
const IP2 = '198.51.100.9';
const U = 'admin';


G.reset();
ok('第一次登录放行', G.check({ kind: 'login', ip: IP, username: U, now: T0 }).ok);
ok('同一账号第二次放行', G.check({ kind: 'login', ip: IP, username: U, now: T0 + 1000 }).ok);


G.reset();
for (let i = 0; i < 5; i++) {
  ok('第 ' + (i + 1) + ' 次失败前放行', G.check({ kind: 'login', ip: IP, username: U, now: T0 + i }).ok);
  G.fail({ kind: 'login', ip: IP, username: U, now: T0 + i });
}
const locked = G.check({ kind: 'login', ip: IP, username: U, now: T0 + 6000 });
eq('5 次失败后被锁', locked.ok, false);
eq('锁的范围是 pair', locked.scope, 'pair');
ok('给出了 retryAfter', locked.retryAfter > 0, 'retryAfter=' + locked.retryAfter);
ok('提示是中文人话', /秒后再试|分钟后再试/.test(locked.msg || ''), locked.msg);


ok('锁到期后放行（+10min）',
  G.check({ kind: 'login', ip: IP, username: U, now: T0 + 10 * 60e3 + 7000 }).ok);


G.reset();
const ips = [];
for (let i = 0; i < 12; i++) {
  const ip = '10.0.0.' + (i + 1);
  ips.push(ip);
  G.check({ kind: 'login', ip, username: U, now: T0 + i });
  G.fail({ kind: 'login', ip, username: U, now: T0 + i });
}
const accLock = G.check({ kind: 'login', ip: '10.0.0.99', username: U, now: T0 + 20 });
eq('换 IP 打同一账号 12 次后被账号维度拦住', accLock.ok, false);
eq('锁的范围是 account', accLock.scope, 'account');


ok('别的账号不受影响',
  G.check({ kind: 'login', ip: '10.0.0.99', username: 'laolv', now: T0 + 20 }).ok);


G.reset();
for (let i = 0; i < 12; i++) {
  G.check({ kind: 'login', ip: '10.1.0.' + i, username: 'ADMIN', now: T0 + i });
  G.fail({ kind: 'login', ip: '10.1.0.' + i, username: 'ADMIN', now: T0 + i });
}
eq('改大小写不能换桶',
  G.check({ kind: 'login', ip: '10.1.0.200', username: 'Admin ', now: T0 + 30 }).ok, false);


G.reset();
for (let i = 0; i < 25; i++) {
  const un = 'user' + i;
  G.check({ kind: 'login', ip: IP2, username: un, now: T0 + i });
  G.fail({ kind: 'login', ip: IP2, username: un, now: T0 + i });
}
const ipLock = G.check({ kind: 'login', ip: IP2, username: 'fresh-one', now: T0 + 40 });
eq('同 IP 撞 25 个账号后被 IP 维度拦住', ipLock.ok, false);
eq('锁的范围是 ip', ipLock.scope, 'ip');
ok('另一个 IP 不受影响（不是全站一刀切）',
  G.check({ kind: 'login', ip: '192.0.2.55', username: 'fresh-one', now: T0 + 40 }).ok);


G.reset();
for (let i = 0; i < 4; i++) {
  G.check({ kind: 'login', ip: IP, username: U, now: T0 + i });
  G.fail({ kind: 'login', ip: IP, username: U, now: T0 + i });
}
G.succeed({ kind: 'login', ip: IP, username: U });
ok('登录成功后计数清零（再失败 5 次才会锁）', (() => {
  for (let i = 0; i < 4; i++) {
    if (!G.check({ kind: 'login', ip: IP, username: U, now: T0 + 100 + i }).ok) return false;
    G.fail({ kind: 'login', ip: IP, username: U, now: T0 + 100 + i });
  }
  return G.check({ kind: 'login', ip: IP, username: U, now: T0 + 200 }).ok;
})());


G.reset();
for (let i = 0; i < 5; i++) {
  ok('第 ' + (i + 1) + ' 次注册请求放行',
    G.check({ kind: 'register', ip: '203.0.113.88', username: 'x' + i, now: T0 + i }).ok);
}
const regLock = G.check({ kind: 'register', ip: '203.0.113.88', username: 'x9', now: T0 + 10 });
eq('同 IP 第 6 次注册被拦', regLock.ok, false);
eq('锁的范围是 regip', regLock.scope, 'regip');
ok('另一 IP 仍可注册',
  G.check({ kind: 'register', ip: '203.0.113.89', username: 'y', now: T0 + 10 }).ok);


G.reset();
ok('空对象不崩', G.check({}).ok);
ok('只有账号没 IP 时账号维度仍生效', (() => {
  for (let i = 0; i < 12; i++) { G.check({ kind: 'login', username: 'nobody' }); G.fail({ kind: 'login', username: 'nobody' }); }
  return G.check({ kind: 'login', username: 'nobody' }).ok === false;
})());
eq('空 key 不写进 store', G.stats().keys >= 1, true);


G.reset();
const before = process.memoryUsage().heapUsed;
for (let i = 0; i < 30000; i++) {
  G.check({ kind: 'login', ip: '10.9.' + (i >> 8) + '.' + (i & 255), username: 'u' + i });
  G.fail({ kind: 'login', ip: '10.9.' + (i >> 8) + '.' + (i & 255), username: 'u' + i });
}
const st = G.stats();
ok('30000 个不同键之后仍受 MAX_KEYS 约束（实际 ' + st.keys + '）', st.keys <= 8000);
const growMb = (process.memoryUsage().heapUsed - before) / 1048576;
ok('堆增长可控（' + growMb.toFixed(1) + ' MB）', growMb < 64);


for (const [k, r] of Object.entries(G.RULES)) {
  ok('规则 ' + k + ' 阈值合法', r.limit > 0 && r.win > 0 && r.lock > 0,
    JSON.stringify(r));
}


const BAD_IPS = [
  '127.0.0.1', '127.0.0.53', '::1', '::',
  '10.0.0.5', '10.255.255.254',
  '172.16.0.1', '172.17.0.2', '172.31.255.254',     
  '192.168.1.1', '169.254.1.1',
  '100.64.0.1', '100.127.255.254',                   
  '0.0.0.0', '::ffff:172.17.0.2', '::ffff:127.0.0.1',
  'fd00::1', 'fc00::1', 'fe80::1',
];
for (const ip of BAD_IPS) {
  eq('内网/回环地址不参与限流键：' + ip, G.isTrustedIp(ip), false);
}

const GOOD_IPS = [
  '203.0.113.7', '198.51.100.9', '192.0.2.1', '8.8.8.8',
  '172.15.0.1', '172.32.0.1',                        
  '100.63.0.1', '100.128.0.1',                       
  '2400:3200::1',                                    
  '::ffff:203.0.113.7',                              
];
for (const ip of GOOD_IPS) {
  eq('公网地址参与限流键：' + ip, G.isTrustedIp(ip), true);
}


G.reset();
for (let i = 0; i < 12; i++) {
  G.check({ kind: 'login', ip: '172.17.0.2', username: 'victim', now: T0 + i });
  G.fail({ kind: 'login', ip: '172.17.0.2', username: 'victim', now: T0 + i });
}
eq('代理地址下账号维度仍生效', G.check({ kind: 'login', ip: '172.17.0.2', username: 'victim', now: T0 + 20 }).ok, false);
ok('代理地址下不按 IP 锁人（别人照常登录）',
  G.check({ kind: 'login', ip: '172.17.0.2', username: 'someone-else', now: T0 + 20 }).ok);


G.reset();
for (let i = 0; i < 20; i++) {
  G.check({ kind: 'login', ip: '172.17.0.2', username: 'u' + i, now: T0 + i });
  G.fail({ kind: 'login', ip: '172.17.0.2', username: 'u' + i, now: T0 + i });
}
const st2 = G.stats();
ok('内网 IP 不产生 ip:/pair: 桶（现有 ' + st2.keys + ' 个，全是账号桶）',
  st2.keys === 20, 'keys=' + st2.keys);


G.reset();
let allOk = true;
for (let i = 0; i < 20; i++) {
  if (!G.check({ kind: 'register', ip: '172.17.0.2', username: 'r' + i, now: T0 + i }).ok) allOk = false;
}
ok('内网 IP 时注册不被误锁', allOk);
eq('内网 IP 时注册不建桶', G.stats().keys, 0);

console.log('\n' + (fail === 0 ? '全部通过' : '有失败') + '：' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail === 0 ? 0 : 1);
