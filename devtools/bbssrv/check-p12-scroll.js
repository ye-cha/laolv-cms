#!/usr/bin/env node

'use strict';

const os = require('os');
const path = require('path');
const fs = require('fs');
const net = require('net');
const http = require('http');
const { spawn } = require('child_process');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'data', 'bbs.db');
const DBF = path.join(os.tmpdir(), 'bbs-p12-' + process.pid + '.db');

const rows = [];
function check(id, ok, msg) { rows.push({ id, ok: !!ok, msg }); }

const sleep = ms => new Promise(r => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}

function call(port, p, cookie) {
  return new Promise(resolve => {
    const headers = {};
    if (cookie) headers.cookie = cookie;
    const r = http.request({ host: '127.0.0.1', port, path: p, method: 'GET', headers }, s => {
      let b = '';
      s.setEncoding('utf8');
      s.on('data', d => b += d);
      s.on('end', () => {
        let j = null;
        try { j = JSON.parse(b); } catch (e) {  }
        resolve({ code: s.statusCode, body: b, json: j, headers: s.headers });
      });
    });
    r.on('error', e => resolve({ code: 0, body: 'ERR ' + e.message }));
    r.end();
  });
}


function rowIds(html) {
  const i = html.indexOf('<ol class="post-list"');
  if (i < 0) return [];
  const j = html.indexOf('</ol>', i);
  const seg = html.slice(i, j < 0 ? undefined : j);
  const out = [];
  for (const m of seg.matchAll(/\/topic\/(\d+)/g)) {
    const n = Number(m[1]);
    if (out[out.length - 1] !== n) out.push(n);
  }
  return out;
}


function floorIds(html) {
  const out = [];
  for (const m of html.matchAll(/<article class="post[^"]*" id="p(\d+)"/g)) out.push(Number(m[1]));
  return out;
}
const seq = (a, b) => { const r = []; for (let i = a; i <= b; i++) r.push(i); return r; };
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

let child = null;

(async () => {
  
  {
    const src = new DatabaseSync(SRC, { readOnly: true });
    src.exec(`VACUUM INTO '${DBF.replace(/\\/g, '/')}'`);
    src.close();
  }

  
  const db = new DatabaseSync(DBF);
  const now = Math.floor(Date.now() / 1000);
  const cat = db.prepare('SELECT id, slug FROM categories ORDER BY sort LIMIT 1').get();

  function mkTopic(title, opt) {
    const o = opt || {};
    const id = Number(db.prepare(`INSERT INTO topics
      (cat_id,user_id,user_name,title,replies,views,last_at,last_user,created_at,deleted_at,approved)
      VALUES (?,2,'hello',?,0,0,?,'hello',?,?,?)`)
      .run(cat.id, title, now, now, o.deleted ? now : 0, o.approved === 0 ? 0 : 1).lastInsertRowid);
    return id;
  }
  function mkFloor(tid, floor, body) {
    return Number(db.prepare(`INSERT INTO posts
      (topic_id,user_id,user_name,floor,body,body_html,created_at,deleted_at)
      VALUES (?,2,'hello',?,?,?,?,0)`).run(tid, floor, body, '', now).lastInsertRowid);
  }

  const T45 = mkTopic('P1-2 · 45 层的长主题');
  const floorPostId = {};
  for (let f = 1; f <= 45; f++) floorPostId[f] = mkFloor(T45, f, '第 ' + f + ' 层的内容 p12-' + f);
  db.prepare('UPDATE topics SET replies=44 WHERE id=?').run(T45);

  const TPEND = mkTopic('P1-2 · 待审主题', { approved: 0 });
  mkFloor(TPEND, 1, '待审正文 SECRET-PENDING-BODY 不该被陌生人看到');
  const TDEL = mkTopic('P1-2 · 已删主题', { deleted: 1 });
  mkFloor(TDEL, 1, '已删正文 SECRET-DELETED-BODY 不该被陌生人看到');

  
  const have = db.prepare('SELECT COUNT(*) c FROM topics WHERE deleted_at=0 AND approved=1').get().c;
  for (let i = have; i < 45; i++) {
    const t = mkTopic('P1-2 列表填充 ' + i);
    mkFloor(t, 1, '填充正文 ' + i);
  }

  
  db.prepare('INSERT INTO likes (user_name,post_id,topic_id,created_at) VALUES (?,?,?,?)')
    .run('laolv', floorPostId[25], T45, now);

  db.close();

  
  const acct = http.createServer((req, res) => {
    const j = o => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.url.startsWith('/api/session')) {
      const has = /lvsess=([0-9a-f]{64})/.test(String(req.headers.cookie || ''));
      if (!has) { res.writeHead(401, { 'content-type': 'application/json' }); return res.end('{"ok":false}'); }
      return j({ ok: true, user: { id: 1, username: 'laolv', nickname: '老吕', role: 'admin', createdAt: now - 86400 * 30 } });
    }
    if (req.url.startsWith('/api/users/')) return j({ ok: true, user: { id: 1, username: 'laolv', nickname: '老吕', role: 'admin' } });
    if (req.url.startsWith('/api/internal/emails')) return j({ ok: true, users: [] });
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end('{"ok":false}');
  });
  await new Promise(r => acct.listen(0, '127.0.0.1', r));
  const acctPort = acct.address().port;

  
  const PORT = await freePort();
  child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: Object.assign({}, process.env, {
      BBS_DB: DBF, PORT: String(PORT), HOST: '127.0.0.1',
      PUBLIC_ORIGIN: 'http://127.0.0.1:' + PORT,
      ACCOUNTD: 'http://127.0.0.1:' + acctPort,
      BBS_ADMIN_KEY: 'p12key', CHANNEL_ADMIN_KEY: 'p12key',
      BBS_HOME_FEED: '', NODE_ENV: 'development',
    }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', d => log += d);
  child.stderr.on('data', d => log += d);

  let up = false;
  for (let i = 0; i < 80; i++) {
    await sleep(200);
    const r = await call(PORT, '/healthz').catch(() => null);
    if (r && r.code === 200) { up = true; break; }
  }
  if (!up) {
    console.log('服务没起来：\n' + log);
    process.exit(2);
  }

  const CK = 'lvsess=' + 'a'.repeat(64);
  const get = p => call(PORT, p);

  
  {
    const r = await get('/topic/' + T45);
    const fl = floorIds(r.body);
    const attr = /data-more="([^"]+)"/.exec(r.body);
    check('T1', r.code === 200 && same(fl, seq(1, 20))
      && !!attr && /data-after="20"/.test(r.body),
      `45 层的主题首屏只渲 ${fl.length} 层（1–20），分片入口 ${attr ? attr[1] : '缺失'}`);
  }

  
  {
    const a = await get('/api/more?k=floors&id=' + T45 + '&after=20');
    const b = await get('/api/more?k=floors&id=' + T45 + '&after=40');
    const fa = floorIds((a.json && a.json.html) || '');
    const fb = floorIds((b.json && b.json.html) || '');
    check('T2', a.code === 200 && b.code === 200
      && same(fa, seq(21, 40)) && a.json.more === true && a.json.left === 5
      && same(fb, seq(41, 45)) && b.json.more === false,
      `after=20 → ${fa[0]}–${fa[fa.length - 1]}（还有 ${a.json && a.json.left} 层）；after=40 → ${fb[0]}–${fb[fb.length - 1]}，more=${b.json && b.json.more}`);
  }

  
  {
    const page = floorIds((await get('/topic/' + T45)).body);
    const s1 = floorIds((await get('/api/more?k=floors&id=' + T45 + '&after=20')).json.html);
    const s2 = floorIds((await get('/api/more?k=floors&id=' + T45 + '&after=40')).json.html);
    const all = page.concat(s1, s2);
    check('T3', same(all, seq(1, 45)),
      `首屏 20 + 分片 20 + 5 拼出来是 ${all.length} 层，${same(all, seq(1, 45)) ? '正好 1–45，无重无漏' : '序列不对：' + all.slice(18, 24).join(',')}`);
  }

  
  {
    const r = await get('/topic/' + T45 + '?all=1');
    const fl = floorIds(r.body);
    check('T4', r.code === 200 && same(fl, seq(1, 45)) && !/data-more="/.test(r.body),
      `?all=1 一次渲 ${fl.length} 层（含第 45 层），也不再挂分片入口`);
  }

  
  {
    const t = await get('/topic/' + T45);
    const noscript = /<noscript>[\s\S]*?all=1[\s\S]*?<\/noscript>/.test(t.body);
    const f = await get('/forum');
    const next = /rel="next"/.test(f.body) && /class="pager"/.test(f.body);
    check('T5', noscript && next,
      `<noscript> 里给了 ?all=1 的明文链接：${noscript ? '有' : '没有'}；列表页 pager 的 rel=next：${next ? '在' : '被删了'}`);
  }

  
  {
    const full = await get('/forum?page=2');
    const frag = await get('/api/more?k=list&kind=forum&page=2');
    const a = [], b = [];
    
    const seg = (() => {
      const i = full.body.indexOf('<ol class="post-list"');
      const j = full.body.indexOf('</ol>', i);
      return i < 0 ? '' : full.body.slice(i, j);
    })();
    for (const m of seg.matchAll(/\/topic\/(\d+)/g)) { const n = Number(m[1]); if (a[a.length - 1] !== n) a.push(n); }
    for (const m of String(frag.json && frag.json.html || '').matchAll(/\/topic\/(\d+)/g)) {
      const n = Number(m[1]); if (b[b.length - 1] !== n) b.push(n);
    }
    check('T6', full.code === 200 && frag.code === 200 && a.length === 20 && same(a, b),
      `整页第 2 页 ${a.length} 条 / 分片 ${b.length} 条，${same(a, b) ? '逐位相同' : '不一致 → 两套 SQL 已经漂了'}`);
  }

  
  {
    const del = await get('/api/more?k=floors&id=' + TDEL);
    const pen = await get('/api/more?k=floors&id=' + TPEND);
    const leaked = /SECRET-PENDING-BODY|SECRET-DELETED-BODY/.test(del.body + pen.body);
    check('T7', del.code === 410 && pen.code === 404 && !leaked,
      `已删主题分片 ${del.code}，待审主题分片 ${pen.code}，正文没有漏出来`);
  }

  
  {
    const r = await get('/api/more?k=floors&id=' + T45 + '&after=20&_=1');
    const me = await call(PORT, '/api/more?k=floors&id=' + T45 + '&after=20', CK);
    const seg = /id="p25"[\s\S]*?<\/article>/.exec((me.json && me.json.html) || '');
    const on = !!seg && /aria-pressed="true"/.test(seg[0]) && /●/.test(seg[0]);
    const off = r.code === 200;
    check('T8', me.code === 200 && on,
      `登录用户拿到的第 25 层是「已赞」（aria-pressed=true、● 实心）：${on ? '是' : '否'}；游客请求正常：${off}`);
  }

  
  {
    const w = new DatabaseSync(DBF);
    w.prepare('UPDATE posts SET deleted_at=? WHERE topic_id=? AND floor=30').run(now, T45);
    w.close();
    const r = await get('/api/more?k=floors&id=' + T45 + '&after=20');
    const fl = floorIds((r.json && r.json.html) || '');
    const want = seq(21, 41).filter(f => f !== 30);
    check('T9', same(fl, want) && fl.length === 20,
      `删掉 30 楼后 after=20 返回 ${fl[0]}–${fl[fl.length - 1]}（${fl.length} 层，跳过 30）`);
    
    const w2 = new DatabaseSync(DBF);
    w2.prepare('UPDATE posts SET deleted_at=0 WHERE topic_id=? AND floor=30').run(T45);
    w2.close();
  }

  
  {
    const js = await get('/feed.js');
    const page = await get('/forum');
    const ok = js.code === 200 && /IntersectionObserver/.test(js.body)
      && /getAttribute\('data-more'\)/.test(js.body)
      && /<script src="\/feed.js"/.test(page.body)
      && !/fetch\('\/api\/more/.test(js.body);
    check('T10', ok, `/feed.js ${js.code}（${js.body.length}B），页面引用：${/<script src="\/feed.js"/.test(page.body) ? '有' : '没有'}，脚本里不写死 /api/more 路径`);
  }

  
  {
    const P2 = await freePort();
    const c2 = spawn(process.execPath, ['server.js'], {
      cwd: ROOT,
      env: Object.assign({}, process.env, {
        BBS_DB: DBF, PORT: String(P2), HOST: '127.0.0.1',
        PUBLIC_ORIGIN: 'http://127.0.0.1:' + P2,
        ACCOUNTD: 'http://127.0.0.1:' + acctPort,
        BBS_BASE: '/bbs', BBS_ADMIN_KEY: 'p12key', NODE_ENV: 'development',
      }),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let up2 = false;
    for (let i = 0; i < 60; i++) {
      await sleep(200);
      const r = await call(P2, '/bbs/healthz').catch(() => null);
      if (r && r.code === 200) { up2 = true; break; }
    }
    const page = up2 ? await call(P2, '/bbs/forum') : { body: '' };
    const frag = up2 ? await call(P2, '/bbs/api/more?k=list&kind=forum&page=2') : { code: 0 };
    const attr = /data-more="([^"]+)"/.exec(page.body);
    c2.kill('SIGTERM');
    check('T11', up2 && !!attr && attr[1].startsWith('/bbs/api/more')
      && frag.code === 200 && frag.json && frag.json.ok === true,
      `挂在 /bbs 下时 data-more=${attr ? attr[1].split('&')[0] : '缺失'}，分片接口 ${frag.code}`);
  }

  
  console.log('\n── P1-2 论坛无限滚动 + 分片闸门 ──');
  for (const x of rows) console.log(`  ${x.ok ? 'PASS' : 'FAIL'}  ${x.id} ${x.msg}`);
  const bad = rows.filter(x => !x.ok).length;
  console.log(`合计 ${rows.length} 项：通过 ${rows.length - bad}，失败 ${bad}`);
  console.log('判决：' + (bad ? 'FAIL' : 'PASS'));

  child.kill('SIGTERM');
  acct.close();
  try { fs.unlinkSync(DBF); } catch (e) {}
  try { fs.unlinkSync(DBF + '-wal'); } catch (e) {}
  try { fs.unlinkSync(DBF + '-shm'); } catch (e) {}
  process.exit(bad ? 1 : 0);
})().catch(e => {
  console.error('闸门自身出错：', e && e.stack || e);
  if (child) child.kill('SIGTERM');
  process.exit(2);
});
