#!/usr/bin/env node

'use strict';

const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const http = require('node:http');
const crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..');
const TMP = path.join(os.tmpdir(), 'theme-route-' + process.pid + '.db');
for (const f of [TMP, TMP + '-wal', TMP + '-shm']) {
  try { fs.rmSync(f, { force: true }); } catch (e) {  }
}

const PORT = 3446;
const BASE = 'http://127.0.0.1:' + PORT;
const HOST_HEAD = 'theme.local';


process.env.CONTENT_DB = TMP;
process.env.AUTH_LOCAL = '1';
process.env.SALT = 'theme-salt';
process.env.REPORT_OFFLOAD = '0';

const pass = [];
const fail = [];
const ok = (id, m) => pass.push(id + ' ' + m);
const no = (id, m) => fail.push(id + ' ' + m);
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');


const ADB = require(path.join(ROOT, 'lib', 'admin-db'));
const D = require(path.join(ROOT, 'lib', 'db'));
const CSS = require(path.join(ROOT, 'lib', 'theme-css'));

function bootSchema() {
  const d = ADB.open();
  d.exec(fs.readFileSync(path.join(ROOT, 'db', 'schema.sql'), 'utf8'));
  try {
    d.prepare("INSERT INTO blogs (id,user_id,subdomain,title,desc,status,created_at) VALUES (1,0,'','主站','','open',0)").run();
  } catch (e) {  }
  return d;
}
const d0 = bootSchema();

function setOpt(name, value) {
  ADB.setOption(name, value);
  D.reload();           
}


function waitPort(port) {
  return async () => {
    for (let i = 0; i < 100; i++) {
      const up = await new Promise(res => {
        const s = net.connect(port, '127.0.0.1');
        s.once('connect', () => { s.destroy(); res(true); });
        s.once('error', () => { s.destroy(); res(false); });
      });
      if (up) return true;
      await new Promise(x => setTimeout(x, 200));
    }
    return false;
  };
}

function startServer() {
  const { spawn } = require('node:child_process');
  const env = Object.assign({}, process.env, {
    PORT: String(PORT), HOST: '127.0.0.1', CONTENT_DB: TMP,
    PUBLIC_ORIGIN: BASE, AUTH_LOCAL: '1', SALT: 'theme-salt', REPORT_OFFLOAD: '0',
  });
  const p = spawn(process.execPath, [path.join(ROOT, 'server.js')],
    { env, stdio: ['ignore', 'pipe', 'pipe'], cwd: ROOT });
  let log = '';
  p.stdout.on('data', c => { log += c.toString(); });
  p.stderr.on('data', c => { log += c.toString(); });
  return { p, getLog: () => log };
}
async function stopServer(srv) {
  try { srv.p.kill('SIGKILL'); } catch (e) {  }
  await new Promise(r => {
    if (srv.p.exitCode !== null || srv.p.signalCode) return r();
    srv.p.once('exit', r);
    setTimeout(r, 2500);
  });
}


function req(u, o) {
  const opt = o || {};
  return new Promise((resolve) => {
    const headers = { host: HOST_HEAD };
    const r = http.request({
      hostname: '127.0.0.1', port: PORT, path: u,
      method: 'GET', headers, timeout: 20000,
    }, res => {
      const chunks = [];
      res.on('data', d => chunks.push(d));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8'),
        bytes: Buffer.concat(chunks).length,
      }));
    });
    r.on('timeout', () => { r.destroy(); resolve({ status: 0, headers: {}, body: 'timeout', bytes: 0 }); });
    r.on('error', e => resolve({ status: 0, headers: {}, body: 'err:' + (e && e.message), bytes: 0 }));
    r.end();
  });
}


(async () => {
  
  {
    const fn = CSS && CSS.blogLayout;
    typeof fn === 'function'
      ? ok('T1', 'lib/theme-css.js 导出了 blogLayout()（server.js 的 /theme.css 调的就是它）')
      : no('T1', 'CSS.blogLayout 不是函数（typeof=' + typeof fn + '）—— /theme.css 会 500，整站无样式');
  }

  setOpt('blog.layout', 'laolv');
  const HASH_LAOLV = CSS.bundleHash('laolv');
  const HASH_TEA = CSS.bundleHash('teabook');

  let srv = startServer();
  const ready = waitPort(PORT);
  if (!(await ready())) {
    no('T0', '服务起不来，后面的判据全部无法执行（不是通过）');
    await stopServer(srv);
    return finish();
  }

  
  const r2 = await req('/theme.css');
  {
    const good = r2.status === 200
      && /text\/css/.test(String(r2.headers['content-type'] || ''))
      && /charset=utf-8/i.test(String(r2.headers['content-type'] || ''))
      && r2.bytes > 50000
      && r2.body.includes(':root{');
    good
      ? ok('T2', `GET /theme.css → 200 ${r2.bytes} 字节，${r2.headers['content-type']}，含 :root{`)
      : no('T2', `GET /theme.css → ${r2.status}，${r2.bytes} 字节，ct=${r2.headers['content-type']}，含=:root{${r2.body.includes(':root{')}，body头=${r2.body.slice(0, 60)}`);
  }

  
  {
    const rHit = await req('/theme.css?v=' + HASH_LAOLV);
    const rMiss = await req('/theme.css?v=deadbeef00');
    const ccHit = String(rHit.headers['cache-control'] || '');
    const ccMiss = String(rMiss.headers['cache-control'] || '');
    const good = /immutable/.test(ccHit) && /max-age=31536000/.test(ccHit)
      && !/immutable/.test(ccMiss) && /max-age=60/.test(ccMiss);
    good
      ? ok('T3', `v 对上（${HASH_LAOLV}）→ ${ccHit}；v 不对 → ${ccMiss}`)
      : no('T3', `缓存头反了：v 对上 → "${ccHit}"，v 不对 → "${ccMiss}"`);
  }

  
  {
    const rBad = await req('/theme.css?l=not-a-layout');
    const same = rBad.status === 200 && md5(rBad.body) === md5(r2.body);
    same
      ? ok('T4', `?l=not-a-layout 回落到默认版式（字节与不带 l 完全一致，${md5(r2.body).slice(0, 10)}）`)
      : no('T4', `?l=not-a-layout → ${rBad.status}，字节${md5(rBad.body) === md5(r2.body) ? '一致' : '不一致'}`);
  }

  
  {
    const rTrav = await req('/theme/../../etc/passwd');
    const bad = rTrav.status === 200 && /root:x:0/.test(rTrav.body);
    (!bad && [403, 404].includes(rTrav.status))
      ? ok('T6', `/theme/../../etc/passwd → ${rTrav.status}（穿越被挡）`)
      : no('T6', `/theme/../../etc/passwd → ${rTrav.status}（可能读到了仓库外文件）`);
  }

  
  {
    const pages = ['/', '/archives/', '/category/', '/login', '/feed', '/about.html', '/page/2/'];
    const badOnes = [];
    for (const u of pages) {
      const r = await req(u);
      if (r.status >= 500 || r.status === 0) badOnes.push(u + '→' + r.status);
    }
    badOnes.length === 0
      ? ok('T7', `${pages.length} 个页面均无 5xx：${pages.join(' ')}`)
      : no('T7', '有页面 5xx：' + badOnes.join(', '));
  }

  
  {
    const rh = await req('/');
    const m = /href="([^"]*\/theme\.css[^"]*)"/.exec(rh.body || '');
    if (!m) {
      no('T8', '首页 HTML 里根本没引用 /theme.css（页面不可能有样式）');
    } else {
      const url = m[1];
      const rr = await req(url);
      rr.status === 200
        ? ok('T8', `首页引用 ${url} → 200 ${rr.bytes} 字节`)
        : no('T8', `首页引用 ${url} → ${rr.status}（页面自己写了一个打不开的地址）`);
    }
  }

  await stopServer(srv);

  
  {
    setOpt('blog.layout', 'teabook');
    srv = startServer();
    if (!(await waitPort(PORT)())) {
      no('T5', 'teabook 配置下服务起不来');
    } else {
      const rt = await req('/theme.css?v=' + HASH_TEA);
      const rla = await req('/theme.css?l=laolv');
      const isTea = md5(rt.body) === md5(rla.body) ? false : true;
      const matchHash = CSS.bundleHash('teabook') === HASH_TEA;
      const good = rt.status === 200 && matchHash
        && rt.body === CSS.themeCssMin('teabook')
        && rt.bytes > 20000
        && rt.bytes !== r2.bytes;   
      good
        ? ok('T5', `blog.layout=teabook → /theme.css 发的是 teabook（${rt.bytes} 字节，laolv 是 ${r2.bytes}）`)
        : no('T5', `blog.layout=teabook → 发出的不是 teabook 的 CSS：status=${rt.status}，bytes=${rt.bytes}（laolv ${r2.bytes}），hashMatch=${matchHash}`);
      void isTea;
      await stopServer(srv);
    }
  }

  finish();

  function finish() {
    console.log('\n── /theme.css 路由 · 闸门 ──');
    for (const p of pass) console.log('PASS  ' + p);
    for (const f of fail) console.log('FAIL  ' + f);
    const total = pass.length + fail.length;
    console.log(`\n合计 ${total} 项：通过 ${pass.length}，失败 ${fail.length}`);
    console.log('判决：' + (fail.length === 0 && total > 0 ? 'PASS' : 'FAIL'));
    for (const f of [TMP, TMP + '-wal', TMP + '-shm']) {
      try { fs.rmSync(f, { force: true }); } catch (e) {  }
    }
    process.exit(fail.length === 0 && total > 0 ? 0 : 1);
  }
})();
