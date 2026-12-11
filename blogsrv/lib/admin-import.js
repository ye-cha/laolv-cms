'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const A = require('./admin-db');
const { esc } = require('./md');
const { notice } = require('./admin');
const MP = require('./multipart');
const I = require('./import-pack');

const LIMIT = 30 * 1024 * 1024;
const TMP_DIR = path.join(__dirname, '..', 'data', 'tmp');

function tmpDir() {
  fs.mkdirSync(TMP_DIR, { recursive: true });
  try {
    const now = Date.now();
    for (const f of fs.readdirSync(TMP_DIR)) {
      if (!/^import-[a-f0-9]+\.zip$/.test(f)) continue;
      const p = path.join(TMP_DIR, f);
      if (now - fs.statSync(p).mtimeMs > 2 * 3600 * 1000) fs.unlinkSync(p);
    }
  } catch (e) { /* 清理失败不影响上传 */ }
  return TMP_DIR;
}


function page(ctx) {
  const q = ctx.url.searchParams;
  const done = q.get('done') || '';
  const token = q.get('t') || '';

  let body;
  if (done) body = resultBox(done);
  else if (token && /^import-[a-f0-9]+\.zip$/.test(token) && fs.existsSync(path.join(TMP_DIR, token))) body = previewBox(ctx, token);
  else body = uploadBox();

  const alias = I.aliasCount();
  return {
    title: '导入', active: 'import',
    body: `<div class="ahead">
  <h1 class="ah1">导入</h1>
</div>
<p class="asmall amuted" style="margin:-6px 0 16px;max-width:60em;line-height:1.7">
  把 WordPress / Typecho 的博客搬过来。上传 laolv.org 生成的搬家包（<code>.zip</code>），
  先看一遍会发生什么，确认之后才写库。${alias ? `已经建过 <b>${alias}</b> 条老地址跳转。` : ''}
</p>
${body}`,
  };
}

function stats(items) {
  return `<div class="astats">${items.map(([n, label]) => `<div class="astat"><b>${n}</b><span>${label}</span></div>`).join('')}</div>`;
}

function uploadBox() {
  return `<div class="acols">
  <section class="acard">
    <div class="acard-h"><h2>选择搬家包</h2></div>
    <div class="acard-b">
      <form method="post" action="/admin/import" enctype="multipart/form-data">
        <div class="afield">
          <label>搬家包<span class="amuted">— .zip，30MB 以内</span></label>
          <input type="file" name="file" accept=".zip,application/zip" required>
        </div>
        <button class="abtn primary" type="submit">上传并预览</button>
      </form>
      <p class="asmall amuted" style="margin:14px 0 0">
        还没有包？先去 <a href="/migrate" target="_blank" rel="noopener">搬家工具</a>
        把 WordPress / Typecho 导出的 <code>.xml</code> 转成这个包。
      </p>
    </div>
  </section>
  <section class="acard">
    <div class="acard-h"><h2>包里有什么</h2></div>
    <div class="acard-b">
      <ul class="alist">
        <li>文章与页面 —— Markdown 正文、发布状态、真实发布日期</li>
        <li>分类与标签 —— 库里没有的会自动建</li>
        <li>评论 —— 作者、时间、父子层级、审核状态</li>
        <li>老地址 —— 导入后自动建 301，旧链接不会失效</li>
      </ul>
      <p class="asmall amuted" style="margin:14px 0 0">
        图片默认不搬：原图留在你的原站，正文里的图片地址仍是绝对地址，不会 404。
      </p>
    </div>
  </section>
</div>`;
}

function previewBox(ctx, token) {
  let pkg;
  try {
    pkg = I.read(fs.readFileSync(path.join(TMP_DIR, token)));
  } catch (e) {
    return `${notice('err', e.message)}<p><a class="abtn" href="/admin/import">重新上传</a></p>`;
  }
  const pl = I.plan(pkg);
  const s = pl.stats;

  const rows = pl.items.slice(0, 50).map(it => `<tr>
    <td class="atitle">${esc(it.title)}</td>
    <td class="amuted">${it.type === 'page' ? '页面' : '文章'}</td>
    <td class="anowrap amuted">${esc(it.date || '（无日期）')}</td>
    <td class="anowrap">${it.status === 'publish' ? '发布' : it.status === 'draft' ? '草稿' : '私密'}</td>
    <td class="amono">${esc(it.finalSlug)}${it.action === 'rename' ? ' <b style="color:var(--warn,#b26a00)">已改名</b>' : ''}</td>
  </tr>`).join('');

  return `<section class="acard" style="margin-bottom:16px">
  <div class="acard-h"><h2>这一包会做什么</h2></div>
  <div class="acard-b">
    ${stats([
      [s.new + s.rename, '篇内容'],
      [s.comments, '条评论'],
      [s.cats, '个新分类'],
      [s.tags, '个新标签'],
      [s.aliases, '条老链接'],
    ])}
    ${pl.warnings.length ? notice('warn', pl.warnings.join('；')) : ''}
    <p class="asmall amuted" style="margin:0">
      来源：${esc(pkg.meta.source.title || '')}（${esc(pkg.meta.source.url || '未提供网址')}）·
      程序 ${esc(pkg.meta.source.generator || pkg.meta.source.kind || '')} ·
      导出时间 ${esc(pkg.meta.exported_at || '')}
    </p>
  </div>
</section>

<section class="acard" style="margin-bottom:16px">
  <div class="acard-h"><h2>前 ${Math.min(50, pl.items.length)} 篇</h2>
    ${pl.items.length > 50 ? `<span class="acard-more amuted asmall">还有 ${pl.items.length - 50} 篇没列出，一样会导入</span>` : ''}
  </div>
  <div class="acard-b">
    <div class="atable-wrap" style="box-shadow:none">
      <table class="atable"><thead><tr><th>标题</th><th>类型</th><th>日期</th><th>状态</th><th>地址</th></tr></thead>
      <tbody>${rows}</tbody></table>
    </div>
  </div>
</section>

<section class="acard">
  <div class="acard-h"><h2>确认</h2></div>
  <div class="acard-b">
    <form method="post" action="/admin/import/apply">
      <input type="hidden" name="t" value="${esc(token)}">
      <button class="abtn primary" type="submit">确认导入这 ${s.new + s.rename} 篇</button>
      <a class="abtn" href="/admin/import" style="margin-left:8px">不要了</a>
      <p class="asmall amuted" style="margin:14px 0 0">
        点下去会直接写库。中途任何一条出错会整批回滚，不会出现"导了一半"。
      </p>
    </form>
  </div>
</section>`;
}

function resultBox(raw) {
  let r;
  try { r = JSON.parse(Buffer.from(raw, 'base64').toString('utf8')); }
  catch (e) { return notice('err', '结果读取失败，去文章列表看看实际导进去了多少。'); }

  if (r.error) {
    return `${notice('err', '导入失败：' + r.error)}
<p style="margin-top:14px"><a class="abtn" href="/admin/import">重新来过</a></p>`;
  }
  return `<section class="acard">
  <div class="acard-h"><h2>导进来了</h2></div>
  <div class="acard-b">
    ${stats([
      [r.contents, '篇内容'],
      [r.comments, '条评论'],
      [r.cats, '个新分类'],
      [r.tags, '个新标签'],
      [r.aliases, '条老链接'],
    ])}
    <a class="abtn primary" href="/admin/posts">去看文章</a>
    <a class="abtn" href="/admin/import" style="margin-left:8px">再导一包</a>
  </div>
</section>`;
}


function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let n = 0;
    req.on('data', c => {
      n += c.length;
      if (n > limit) { req.destroy(); reject(new Error('too_large')); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function handleUpload(req, res, me, base) {
  const back = (msg) => ({ redirect: '/admin/import?err=' + encodeURIComponent(msg) });

  const len = Number(req.headers['content-length'] || 0);
  if (len > LIMIT) return back('文件超过 30MB。在 WordPress 后台可以按年份分批导出。');

  let raw;
  try { raw = await readRaw(req, LIMIT); }
  catch (e) { return back(e.message === 'too_large' ? '文件超过 30MB，传不动。分批导出再试。' : '上传中断了，再传一次。'); }

  const parts = MP.parse(raw, req.headers['content-type']);
  const file = parts.files.find(f => f.data && f.data.length);
  if (!file) return back('没有收到文件。选一个 .zip 再点上传。');

  try { I.read(file.data); }
  catch (e) { return back(e.message); }

  const token = 'import-' + crypto.randomBytes(8).toString('hex') + '.zip';
  tmpDir();
  fs.writeFileSync(path.join(TMP_DIR, token), file.data);
  return { redirect: '/admin/import?t=' + encodeURIComponent(token) };
}

async function handleApply(req, res, me) {
  const enc = (o) => '/admin/import?done=' + encodeURIComponent(Buffer.from(JSON.stringify(o), 'utf8').toString('base64'));
  let form;
  try { form = await readFormSmall(req); } catch (e) { return { redirect: '/admin/import?err=' + encodeURIComponent('提交失败，再试一次。') }; }

  const token = String(form.t || '');
  const file = path.join(TMP_DIR, token);
  if (!/^import-[a-f0-9]+\.zip$/.test(token) || !fs.existsSync(file)) {
    return { redirect: '/admin/import?err=' + encodeURIComponent('这一包已经过期了（超过 2 小时或确认过一次），请重新上传。') };
  }

  try {
    const pkg = I.read(fs.readFileSync(file));
    const pl = I.plan(pkg);
    const r = I.apply(pkg, pl, { authorId: me && me.id ? Number(me.id) : 1 });
    try { fs.unlinkSync(file); } catch (e) { /* 删不掉也没关系，下次自动清 */ }
    console.log(`[blogsrv] import ok by ${me && me.username}: ${r.contents} 篇 / ${r.comments} 评 / ${r.aliases} 链接`);
    return { redirect: enc(r) };
  } catch (e) {
    console.error('[blogsrv] import fail', e && e.stack || e);
    return { redirect: enc({ error: e && e.message || String(e) }) };
  }
}

function readFormSmall(req) {
  return new Promise(resolve => {
    let d = '';
    let n = 0;
    req.on('data', c => {
      n += c.length;
      if (n > 64 * 1024) { req.destroy(); resolve({}); return; }
      d += c;
    });
    req.on('end', () => {
      const o = {};
      for (const [k, v] of new URLSearchParams(d)) o[k] = v;
      resolve(o);
    });
    req.on('error', () => resolve({}));
  });
}

module.exports = { page, handleUpload, handleApply, TMP_DIR };
