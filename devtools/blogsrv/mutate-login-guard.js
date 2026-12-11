'use strict';


const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
const GUARD = fs.readFileSync(path.join(ROOT, 'lib', 'login-guard.js'), 'utf8');
const TMP = path.join(ROOT, '_mut');

let pass = 0, fail = 0;
const ok = (n, c, e) => { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; console.log('  ✗ ' + n + (e ? '  → ' + e : '')); } };


const MUTS = [
  {
    id: 'M1',
    name: '去掉限流调用（闸门根本不存在）',
    expectRed: 'C3',
    server: s => s.replace(
      "  const gHit = LG.check(gIn);\n  if (!gHit.ok) {",
      "  const gHit = { ok: true };   /* MUTANT M1 */\n  if (!gHit.ok) {"),
  },
  {
    id: 'M2',
    name: '闸门挪到 bcrypt 之后（429 照返，但每次都算密码）',
    expectRed: 'C8',
    server: s => {
      const BLOCK = `  const gIn = { kind: isReg ? 'register' : 'login', ip: clientIp(req), username };
  const gHit = LG.check(gIn);
  if (!gHit.ok) {
    return html(res,
      AUTH.pageWithError({ kind, back, build: BUILD, origin: ORIGIN }, gHit.msg, username),
      429, false, { 'Retry-After': String(gHit.retryAfter) });
  }
`;
      if (s.indexOf(BLOCK) === -1) throw new Error('M2 定位失败：check 块找不到');
      let out = s.replace(BLOCK, "  const gIn = { kind: isReg ? 'register' : 'login', ip: clientIp(req), username };\n");
      const ANCHOR = '      user = LA.verify(db, username, password);\n';
      if (out.indexOf(ANCHOR) === -1) throw new Error('M2 定位失败：LA.verify 找不到');
      out = out.replace(ANCHOR, ANCHOR
        + '      /* MUTANT M2：闸门放在校验密码之后 */\n'
        + '      const gHit = LG.check(gIn);\n'
        + '      if (!gHit.ok) {\n'
        + '        return html(res,\n'
        + '          AUTH.pageWithError({ kind, back, build: BUILD, origin: ORIGIN }, gHit.msg, username),\n'
        + '          429, false, { \'Retry-After\': String(gHit.retryAfter) });\n'
        + '      }\n');
      return out;
    },
  },
  {
    id: 'M3',
    name: '限流键漏掉账号名（一个人试错锁死同一 IP 上的所有账号）',
    expectRed: 'C6',
    
    guard: g => {
      const A = "  if (ip && un) out.push(['pair', 'pair:' + ip + '|' + un]);";
      if (g.indexOf(A) === -1) throw new Error('M3 定位失败：keysOf 的 pair 行找不到');
      return g.replace(A, "  if (ip && un) out.push(['pair', 'pair:' + ip]);   /* MUTANT M3：漏了 un */");
    },
    
    server: s => s.replace("require('../../blogsrv/lib/login-guard')", "require('./lib/login-guard.mut')"),
  },
];

const procs = [];
const FILES = [];
function cleanup() {
  for (const p of procs) { try { p.kill('SIGKILL'); } catch (e) {  } }
  for (const f of FILES) { try { fs.rmSync(f, { force: true }); } catch (e) {  } }
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) {  }
}
process.on('exit', cleanup);


function probe(port, pathname) {
  return new Promise(resolve => {
    const r = http.request({ method: 'GET', hostname: '127.0.0.1', port, path: pathname, timeout: 4000 },
      res => { res.resume(); res.on('end', () => resolve(res.statusCode || 0)); });
    r.on('timeout', () => { r.destroy(); resolve(0); });
    r.on('error', () => resolve(0));
    r.end();
  });
}


function runCheck(port) {
  return new Promise(resolve => {
    const p = spawn(process.execPath, [path.join(__dirname, 'check-login-guard.js'), 'http://127.0.0.1:' + port],
      { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { out += d; });
    const timer = setTimeout(() => { try { p.kill('SIGKILL'); } catch (e) {  } }, 180000);
    p.on('close', code => { clearTimeout(timer); resolve({ code, out }); });
  });
}

console.log('变异测试：登录限流闸门能不能红\n');

(async () => {
  
  console.log('【基线】未变异的代码应该全绿');
  const base = await runCheck(8099);
  ok('基线闸门全绿', base.code === 0 && /全部通过/.test(base.out),
    base.out.split('\n').filter(l => l.trim()).slice(-3).join(' | '));
  if (base.code !== 0) {
    console.log('\n中止：基线就是红的 —— 先修基线，变异测试没有意义');
    console.log('（' + pass + ' 通过 / ' + (fail + 1) + ' 失败）');
    process.exit(1);
  }

  if (!fs.existsSync(TMP)) fs.mkdirSync(TMP, { recursive: true });

  let port = 8181;
  for (const m of MUTS) {
    await runMut(m, port++);
  }

  
  console.log('');
  const leftovers = fs.readdirSync(ROOT).filter(f => /^server\.mut\./.test(f));
  const leftoversLib = fs.readdirSync(path.join(ROOT, 'lib')).filter(f => /^login-guard\.mut\./.test(f));
  ok('源码目录不留变异副本', leftovers.length === 0 && leftoversLib.length === 0,
    [...leftovers, ...leftoversLib].join(', '));

  cleanup();
  console.log('\n' + (fail === 0 ? '变异测试通过' : '变异测试未通过') + '：' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail === 0 ? 0 : 1);
})();

async function runMut(m, port) {
  console.log('\n【' + m.id + '】' + m.name + '（期望 ' + m.expectRed + ' 变红）');

  let mutServer = SRC, mutGuard = null;
  try {
    if (m.server) mutServer = m.server(SRC);
    if (m.guard) mutGuard = m.guard(GUARD);
  } catch (e) {
    ok(m.id + ' 变异定位', false, e.message);
    return;
  }
  ok(m.id + ' 变异确实改动了源码', mutServer !== SRC || (mutGuard && mutGuard !== GUARD));

  
  const mutPath = path.join(ROOT, 'server.mut.' + m.id + '.js');
  fs.writeFileSync(mutPath, mutServer);
  FILES.push(mutPath);
  if (mutGuard) {
    const gp = path.join(ROOT, 'lib', 'login-guard.mut.js');
    fs.writeFileSync(gp, mutGuard);
    FILES.push(gp);
  }

  try {
    execCheck(mutPath);
  } catch (e) {
    ok(m.id + ' 变异副本语法正确', false, String(e.stderr || e.message).slice(0, 300));
    return;
  }

  const p = spawn(process.execPath, [mutPath], {
    cwd: ROOT,
    env: {
      ...process.env,
      AUTH_LOCAL: '1',
      PORT: String(port),
      PUBLIC_ORIGIN: 'http://127.0.0.1:' + port,
      CONTENT_DB: path.join(ROOT, 'data', 'content.db'),
    },
    stdio: 'ignore',
  });
  procs.push(p);

  
  let up = false;
  for (let i = 0; i < 50; i++) {
    await new Promise(r => setTimeout(r, 500));
    if (await probe(port, '/login') === 200) { up = true; break; }
    if (p.exitCode !== null) break;
  }
  if (!up) {
    ok(m.id + ' 变异副本能启动', false, '25 秒内 /login 没有返回 200 —— 这不是"闸门红"，是服务挂了');
    try { p.kill('SIGKILL'); } catch (e) {  }
    return;
  }
  ok(m.id + ' 变异副本能启动', true);

  const res = await runCheck(port);

  
  ok(m.id + ' 闸门确实报红', res.code !== 0, '闸门在变异体上仍然全绿 —— 这条闸门是装饰');

  
  const reds = res.out.split('\n').filter(l => /✗/.test(l));
  ok(m.id + ' 红在期望的判据上（' + m.expectRed + '）',
    reds.some(l => l.indexOf(m.expectRed) !== -1),
    reds.length ? reds.map(l => l.trim()).join(' ｜ ') : '（没找到任何 ✗ 行）');

  
  ok(m.id + ' 红线集中（' + reds.length + ' 条，≤ 6 条才算抓得准）', reds.length <= 6,
    reds.map(l => l.trim()).join(' ｜ '));

  try { p.kill('SIGKILL'); } catch (e) {  }
  
  dropFiles();
  await new Promise(r => setTimeout(r, 800));
}

function dropFiles() {
  while (FILES.length) {
    const f = FILES.pop();
    try { fs.rmSync(f, { force: true }); } catch (e) {  }
  }
}

function execCheck(file) {
  const { execFileSync } = require('node:child_process');
  execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
}
