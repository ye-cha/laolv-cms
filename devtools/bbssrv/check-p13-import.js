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
const DBF = path.join(os.tmpdir(), 'bbs-p13-' + process.pid + '.db');
const F_FLARUM = path.join(os.tmpdir(), 'p13-flarum-' + process.pid + '.sql');
const F_PHPBB = path.join(os.tmpdir(), 'p13-phpbb-' + process.pid + '.sql');

const rows = [];
function check(id, ok, msg) { rows.push({ id, ok: !!ok, msg }); }
const sleep = ms => new Promise(r => setTimeout(r, ms));



const FLARUM = `-- flarum dump
CREATE TABLE \`posts\` (id int);
INSERT INTO \`users\` (\`id\`,\`username\`,\`email\`,\`joined_at\`) VALUES
 (1,'alice','a@example.com','2019-05-01 10:00:00'),
 (2,'bob','b@example.com','2019-06-01 10:00:00');
INSERT INTO \`tags\` (\`id\`,\`name\`,\`slug\`,\`description\`,\`position\`) VALUES
 (1,'随便聊聊','chat','闲聊版块',1);
INSERT INTO \`discussions\` (\`id\`,\`title\`,\`created_at\`,\`user_id\`,\`views\`,\`is_sticky\`,\`is_locked\`,\`last_posted_at\`) VALUES
 (10,'Flarum 搬过来的第一条','2019-05-02 03:04:05',1,42,0,0,'2019-05-03 00:00:00');
INSERT INTO \`discussion_tag\` (\`discussion_id\`,\`tag_id\`) VALUES (10,1);
INSERT INTO \`posts\` (\`id\`,\`discussion_id\`,\`number\`,\`user_id\`,\`created_at\`,\`content\`,\`type\`) VALUES
 (100,10,1,1,'2019-05-02 03:04:05','一楼 [b]加粗[/b] 的正文','comment'),
 (101,10,2,2,'2019-05-03 00:00:00','[quote="alice"]一楼那句[/quote]同意，顺便 <script>alert(1)</script>','comment');
`;

const PHPBB = `-- phpbb dump
INSERT INTO \`phpbb_users\` (\`user_id\`,\`username\`,\`user_email\`,\`user_regdate\`,\`user_posts\`) VALUES
 (2,'carol','c@example.com',1500000000,2);
INSERT INTO \`phpbb_forums\` (\`forum_id\`,\`forum_name\`,\`forum_desc\`,\`forum_type\`) VALUES
 (5,'茶话','随便聊的地方',0);
INSERT INTO \`phpbb_topics\` (\`topic_id\`,\`forum_id\`,\`topic_title\`,\`topic_time\`,\`topic_poster\`,\`topic_first_poster_name\`,\`topic_views\`,\`topic_replies\`,\`topic_status\`,\`topic_type\`,\`topic_last_post_time\`) VALUES
 (34,5,'phpBB 的老帖子','1500000001',2,'carol',7,1,0,0,1500000009);
INSERT INTO \`phpbb_posts\` (\`post_id\`,\`topic_id\`,\`poster_id\`,\`post_text\`,\`post_time\`,\`post_approved\`) VALUES
 (900,34,2,'[b:abc12]老[/b:abc12]帖，见 [url=http://example.org/x]这里[/url]',1500000001,1),
 (901,34,2,'第二层：同意','1500000009',1);
`;

fs.writeFileSync(F_FLARUM, FLARUM);
fs.writeFileSync(F_PHPBB, PHPBB);

function freePort() {
  return new Promise((res, rej) => {
    const s = net.createServer();
    s.once('error', rej);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
  });
}
function call(port, p) {
  return new Promise(resolve => {
    const r = http.request({ host: '127.0.0.1', port, path: p, method: 'GET' }, s => {
      let b = ''; s.setEncoding('utf8'); s.on('data', d => b += d);
      s.on('end', () => resolve({ code: s.statusCode, body: b, headers: s.headers }));
    });
    r.on('error', e => resolve({ code: 0, body: '', headers: {} }));
    r.end();
  });
}

let child = null;

(async () => {
  
  {
    const s = new DatabaseSync(SRC, { readOnly: true });
    s.exec(`VACUUM INTO '${DBF.replace(/\\/g, '/')}'`);
    s.close();
  }

  const FL = fs.readFileSync(F_FLARUM, 'utf8');
  const PB = fs.readFileSync(F_PHPBB, 'utf8');

  
  process.env.BBS_DB = DBF;
  const IMPORT = require('../../bbssrv/lib/import');

  
  {
    const a = IMPORT.detect(FL), b = IMPORT.detect(PB);
    const j = JSON.stringify({ data: [{ type: 'discussions', id: '1', attributes: {} }] });
    const c = IMPORT.detect(j);
    check('T1', a === 'flarum' && b === 'phpbb' && c === 'flarum-json',
      `Flarum dump → ${a}；phpBB dump → ${b}；Flarum JSON → ${c}`);
  }

  
  const pf = IMPORT.plan(FL, { from: 'auto' });
  const pp = IMPORT.plan(PB, { from: 'auto' });
  {
    const ok = pf.ok && pp.ok
      && pf.counts.users === 2 && pf.counts.cats === 1 && pf.counts.topics === 1 && pf.counts.posts === 2
      && pp.counts.users === 1 && pp.counts.cats === 1 && pp.counts.topics === 1 && pp.counts.posts === 2;
    check('T2', ok,
      `Flarum ${pf.counts.users}人/${pf.counts.cats}版/${pf.counts.topics}主题/${pf.counts.posts}层；`
      + `phpBB ${pp.counts.users}人/${pp.counts.cats}版/${pp.counts.topics}主题/${pp.counts.posts}层`);
  }

  
  {
    const before = countTopics();
    IMPORT.plan(FL, {});                    
    const after = countTopics();
    const r = IMPORT.apply(FL, { dryRun: true });   
    const after2 = countTopics();
    check('T3', before === after && after === after2 && r.ok && r.dryRun === true,
      `预览前后主题数 ${before} → ${after} → ${after2}（一次都没动）`);
  }

  
  const rf = IMPORT.apply(FL, {});
  const rp = IMPORT.apply(PB, {});
  check('T4a', rf.ok && rp.ok, `Flarum 导入 ${rf.ok ? '成功' : '失败'}，phpBB 导入 ${rp.ok ? '成功' : '失败'}`);

  {
    const w = new DatabaseSync(DBF);
    const t = w.prepare('SELECT * FROM topics WHERE title=?').get('Flarum 搬过来的第一条');
    const posts = w.prepare('SELECT * FROM posts WHERE topic_id=? ORDER BY floor').all(t ? t.id : 0);
    
    check('T5', !!t && Number(t.created_at) === 1556766245 && posts.length === 2
      && posts[0].floor === 1 && posts[1].floor === 2
      && posts[0].user_name === 'alice' && posts[1].user_name === 'bob'
      && Number(t.approved) === 1 && posts.every(p => p.body_html),
      `原时间 ${t && t.created_at}（应为 1556766245）· ${posts.length} 层 · 作者 ${posts.map(p => p.user_name).join('/')}`);

    const md0 = posts[0] ? posts[0].body : '';
    const md1 = posts[1] ? posts[1].body : '';
    check('T9a', /\*\*加粗\*\*/.test(md0) && /^> \*\*alice\*\*/m.test(md1),
      `Flarum BBCode 转成 Markdown：${JSON.stringify(md0.slice(0, 24))} / 引用 ${/^> \*\*alice\*\*/m.test(md1) ? '对了' : '没转'}`);

    const html1 = posts[1] ? posts[1].body_html : '';
    check('T6', !/<script/i.test(html1) && /&lt;script&gt;/.test(html1),
      `外来 <script> 落库后是转义文本（${/<script/i.test(html1) ? '危险：仍是可执行标签' : '已转义'}）`);

    const tp = w.prepare('SELECT * FROM topics WHERE title=?').get('phpBB 的老帖子');
    const pp2 = w.prepare('SELECT * FROM posts WHERE topic_id=? ORDER BY floor').all(tp ? tp.id : 0);
    check('T9b', !!tp && Number(tp.created_at) === 1500000001 && pp2.length === 2
      && /\*\*老\*\*帖/.test(pp2[0] ? pp2[0].body : '')
      && /\[这里\]\(http:\/\/example\.org\/x\)/.test(pp2[0] ? pp2[0].body : ''),
      `phpBB：unix 时间 ${tp && tp.created_at}，[b:uid] 与 [url] 都已转换`);

    check('T4b', !!tp && Number(tp.pinned) === 0 && Number(tp.locked) === 0
      && Number(tp.replies) === 1,
      `主题状态：置顶=${tp && tp.pinned} 锁定=${tp && tp.locked} 回复数=${tp && tp.replies}`);

    
    const u = w.prepare('SELECT * FROM import_users ORDER BY username').all();
    const names = u.map(x => x.username).join(',');
    check('T10', u.length === 3 && names === 'alice,bob,carol',
      `台账 ${u.length} 人：${names}（不建登录凭证，只留线索）`);
    w.close();
  }

  
  {
    const before = countTopics();
    const r2 = IMPORT.apply(FL, {});
    const r3 = IMPORT.apply(PB, {});
    const after = countTopics();
    check('T8', before === after && r2.topics === 0 && r3.topics === 0 && (r2.skipped + r3.skipped) === 2,
      `再导一次：主题 ${before} → ${after}，跳过 ${r2.skipped + r3.skipped} 条（没有翻倍）`);
  }

  
  {
    const acct = http.createServer((req, res) => {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end('{"ok":false}');
    });
    await new Promise(r => acct.listen(0, '127.0.0.1', r));
    const PORT = await freePort();
    child = spawn(process.execPath, ['server.js'], {
      cwd: ROOT,
      env: Object.assign({}, process.env, {
        BBS_DB: DBF, PORT: String(PORT), HOST: '127.0.0.1',
        PUBLIC_ORIGIN: 'http://127.0.0.1:' + PORT,
        ACCOUNTD: 'http://127.0.0.1:' + acct.address().port,
        BBS_ADMIN_KEY: 'p13key', NODE_ENV: 'development',
      }),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let log = '';
    child.stdout.on('data', d => log += d);
    child.stderr.on('data', d => log += d);
    let up = false;
    for (let i = 0; i < 80; i++) {
      await sleep(200);
      const r = await call(PORT, '/healthz');
      if (r.code === 200) { up = true; break; }
    }

    const w = new DatabaseSync(DBF);
    const tf = w.prepare('SELECT id FROM topics WHERE title=?').get('Flarum 搬过来的第一条');
    const tp = w.prepare('SELECT id FROM topics WHERE title=?').get('phpBB 的老帖子');
    w.close();

    const a = up ? await call(PORT, '/d/10-' + encodeURIComponent('flarum-搬过来的第一条')) : { code: 0, headers: {} };
    const b = up ? await call(PORT, '/viewtopic.php?t=34') : { code: 0, headers: {} };
    const c = up ? await call(PORT, '/d/999-not-exist') : { code: 0, headers: {} };
    const okA = a.code === 301 && String(a.headers.location || '').endsWith('/topic/' + (tf && tf.id));
    const okB = b.code === 301 && String(b.headers.location || '').endsWith('/topic/' + (tp && tp.id));
    check('T7', up && okA && okB && c.code === 404,
      `Flarum /d/10-… → ${a.code} ${a.headers.location || ''}；phpBB /viewtopic.php?t=34 → ${b.code} ${b.headers.location || ''}；不存在的 /d/999 → ${c.code}（不能乱跳）`);
    acct.close();
  }

  console.log('\n── P1-3 迁移导入器 闸门 ──');
  for (const x of rows) console.log(`  ${x.ok ? 'PASS' : 'FAIL'}  ${x.id} ${x.msg}`);
  const bad = rows.filter(x => !x.ok).length;
  console.log(`合计 ${rows.length} 项：通过 ${rows.length - bad}，失败 ${bad}`);
  console.log('判决：' + (bad ? 'FAIL' : 'PASS'));

  if (child) child.kill('SIGTERM');
  for (const f of [F_FLARUM, F_PHPBB, DBF, DBF + '-wal', DBF + '-shm']) {
    try { fs.unlinkSync(f); } catch (e) {}
  }
  process.exit(bad ? 1 : 0);
})().catch(e => {
  console.error('闸门自身出错：', e && e.stack || e);
  if (child) child.kill('SIGTERM');
  process.exit(2);
});

function countTopics() {
  const w = new DatabaseSync(DBF);
  const n = w.prepare('SELECT COUNT(*) c FROM topics').get().c;
  w.close();
  return n;
}
