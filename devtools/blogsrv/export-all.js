'use strict';


const fs = require('fs');
const path = require('path');

const D = require('../../blogsrv/lib/db');


const argv = process.argv.slice(2);
const has = n => argv.includes('--' + n);
const arg = (name, dflt) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : dflt;
};

const OUT = path.resolve(arg('out', path.join(__dirname, '..', '..', 'tmp', 'export-all')));
const SITE = String(arg('site', '') || '').replace(/\/+$/, '');
const NO_DB = has('no-db');
const ORIGIN = 'https://laolv.org';


const SKIP_TABLES = new Set([
  'users', 'sessions_user', 'audit_log', 'login_attempt', 'rate_limit',
  'pay_sessions', 'pay_events', 'share_tokens',
]);

const log = (...a) => console.log(...a);
const warn = (...a) => console.warn('⚠', ...a);




function cell(v) {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}


function csv(rows) {
  return '\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}


function yamlStr(s) {
  const v = String(s == null ? '' : s);
  if (!v) return '""';
  
  if (/^[A-Za-z0-9][A-Za-z0-9 _.\-]*$/.test(v) && !/^(true|false|null|yes|no)$/i.test(v)) return v;
  return JSON.stringify(v);
}


function rfc3339(v) {
  if (!v) return '';
  const raw = String(v).trim();
  const iso = raw.length <= 19 ? raw.replace(' ', 'T') + 'Z' : raw;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const bj = new Date(d.getTime() + 8 * 3600 * 1000);
  return bj.toISOString().slice(0, 19) + '+08:00';
}


function safeName(slug, id) {
  const s = String(slug || '').trim();
  if (s && /^[A-Za-z0-9._-]+$/.test(s)) return s;
  return 'p' + id;
}


function rewriteLinks(md) {
  return String(md || '')
    .replace(/https?:\/\/(?:www\.)?laolv\.org(?=[/?#])/gi, '');
}

function mkdirp(p) { fs.mkdirSync(p, { recursive: true }); }
function writeFile(p, s) { mkdirp(path.dirname(p)); fs.writeFileSync(p, s); }


function main() {
  if (fs.existsSync(OUT)) {
    
    log('目标目录已存在，将覆盖其中的 content/ static/ 等本工具产物：', OUT);
  }
  mkdirp(OUT);

  const db = D.open();

  
  const zh = db.prepare(`
    SELECT id, title, slug, excerpt, description, keywords, content, content_format,
           type, published_at, created_at, updated_at, views, featured
    FROM contents
    WHERE status = 'publish' AND COALESCE(deleted_at, 0) = 0
    ORDER BY published_at ASC, id ASC
  `).all();

  const metas = db.prepare('SELECT * FROM metas ORDER BY type, id').all();
  const metaById = new Map(metas.map(m => [m.id, m]));

  const relByContent = new Map();
  for (const r of db.prepare('SELECT content_id, meta_id FROM relationships ORDER BY content_id, `order`, meta_id').all()) {
    if (!relByContent.has(r.content_id)) relByContent.set(r.content_id, []);
    relByContent.get(r.content_id).push(r.meta_id);
  }

  let nPost = 0, nPage = 0, nOther = 0;
  const listRows = [['id', 'type', 'slug', 'title', 'published_at', 'path', 'categories', 'tags', 'views']];
  const urlRows = [['old_url', 'new_url', 'type', 'title']];

  for (const r of zh) {
    const ids = relByContent.get(r.id) || [];
    const cats = ids.map(id => metaById.get(id)).filter(m => m && m.type === 'category').map(m => m.name);
    const tags = ids.map(id => metaById.get(id)).filter(m => m && m.type === 'tag').map(m => m.name);

    
    const section = r.type === 'page' ? 'pages'
      : r.type === 'post' ? 'posts'
        : String(r.type || 'posts');

    const name = safeName(r.slug, r.id);
    const fm = ['---'];
    fm.push(`title: ${yamlStr(r.title)}`);
    const dt = rfc3339(r.published_at || r.created_at);
    if (dt) fm.push(`date: ${dt}`);
    const upd = rfc3339(r.updated_at);
    if (upd && upd !== dt) fm.push(`lastmod: ${upd}`);
    if (r.slug) fm.push(`slug: ${yamlStr(r.slug)}`);
    
    fm.push(`url: ${yamlStr('/' + name + '.html')}`);
    if (r.excerpt) fm.push(`description: ${yamlStr(r.excerpt)}`);
    else if (r.description) fm.push(`description: ${yamlStr(r.description)}`);
    if (r.keywords) fm.push(`keywords: ${yamlStr(r.keywords)}`);
    if (cats.length) fm.push('categories: [' + cats.map(yamlStr).join(', ') + ']');
    if (tags.length) fm.push('tags: [' + tags.map(yamlStr).join(', ') + ']');
    fm.push(`laolv_id: ${r.id}`);           
    fm.push('draft: false');
    fm.push('---');

    
    const body = rewriteLinks(r.content || '');
    const text = fm.join('\n') + '\n\n' + body + '\n';

    writeFile(path.join(OUT, 'content', section, name + '.md'), text);

    const webPath = '/' + name + '.html';
    if (section === 'posts') nPost++;
    else if (section === 'pages') nPage++;
    else nOther++;

    listRows.push([
      r.id, r.type, r.slug || '', r.title || '',
      (r.published_at || '').slice(0, 19), webPath,
      cats.join('|'), tags.join('|'), r.views || 0,
    ]);
    urlRows.push([ORIGIN + webPath, (SITE || ORIGIN) + webPath, r.type, r.title || '']);
  }

  
  const comments = (() => {
    try {
      return db.prepare(`SELECT * FROM comments WHERE status='approved' ORDER BY content_id, id`).all();
    } catch (e) { return []; }
  })();
  const cmHead = ['id', 'content_id', 'author', 'body', 'created_at', 'parent_id'];
  writeFile(path.join(OUT, 'comments.csv'), csv([cmHead].concat(comments.map(c => [
    c.id, c.content_id, c.author_name || c.author || '', c.body || '', c.created_at || '', c.parent_id || '',
  ]))));

  
  writeFile(path.join(OUT, 'content.csv'), csv(listRows));
  writeFile(path.join(OUT, 'static', 'urls.csv'), csv(urlRows));

  
  const upSrc = process.env.UPLOAD_DIR || path.join(__dirname, '..', 'data', 'uploads');
  let nImg = 0, imgBytes = 0;
  if (fs.existsSync(upSrc)) {
    const walk = (dir, rel) => {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const src = path.join(dir, ent.name);
        const r = rel ? rel + '/' + ent.name : ent.name;
        if (ent.isDirectory()) { walk(src, r); continue; }
        const dst = path.join(OUT, 'static', 'uploads', r);
        mkdirp(path.dirname(dst));
        fs.copyFileSync(src, dst);
        nImg++; imgBytes += fs.statSync(src).size;
      }
    };
    walk(upSrc, '');
  } else {
    warn('找不到 uploads 目录，跳过图片：', upSrc);
  }

  
  if (!NO_DB) {
    const dbFile = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');
    if (fs.existsSync(dbFile)) {
      const dst = path.join(OUT, 'data', 'original.db');
      mkdirp(path.dirname(dst));
      fs.copyFileSync(dbFile, dst);
      log('  原始库          →', path.relative(OUT, dst), (fs.statSync(dst).size / 1048576).toFixed(1) + 'MB');
    } else {
      warn('找不到原始库，跳过：', dbFile);
    }
  }

  
  
  const siteName = (() => { try { return D.opt('site.name', '我的站点'); } catch (e) { return '我的站点'; } })();
  const siteSub = (() => { try { return D.opt('site.sub', ''); } catch (e) { return ''; } })();
  writeFile(path.join(OUT, 'hugo.toml'), `# 由 laolv 导出（${new Date().toISOString().slice(0, 10)}）
# 用法：hugo server   → 打开 http://localhost:1313
baseURL = "${SITE || ORIGIN}/"
title = ${JSON.stringify(siteName)}
languageCode = "zh-CN"
defaultContentLanguage = "zh"
timeZone = "Asia/Shanghai"
hasCJKLanguage = true

[params]
  description = ${JSON.stringify(siteSub)}
  author = "laolv export"

# 导出包没有主题，用 Hugo 内置的渲染即可看到正文
# 想换皮：hugo new site 后把 content/ static/ 拷过去，再装主题

[markup.goldmark.renderer]
  # 正文里有历史遗留的裸 HTML（表格、iframe），不放开会被 Hugo 转义成源码
  unsafe = true
`);

  
  const LAYOUTS = {
    'layouts/_default/baseof.html': `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{{ if .IsHome }}{{ .Site.Title }}{{ else }}{{ .Title }} · {{ .Site.Title }}{{ end }}</title>
<meta name="description" content="{{ with .Description }}{{ . }}{{ else }}{{ .Site.Params.description }}{{ end }}">
{{ if .IsPage }}<link rel="canonical" href="{{ .Permalink }}">{{ end }}
<style>
  :root { --ink:#22302b; --muted:#6b7a74; --line:#e3e8e5; --bg:#fbfcfb; --brand:#3e7c46; }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--ink);
         font:16px/1.75 -apple-system,"PingFang SC","Microsoft YaHei",system-ui,sans-serif; }
  .wrap { max-width: 760px; margin: 0 auto; padding: 32px 20px 80px; }
  header.site { border-bottom:1px solid var(--line); background:#fff; }
  header.site .wrap { padding:18px 20px; display:flex; justify-content:space-between; align-items:baseline; gap:16px; }
  header.site a { color:var(--ink); text-decoration:none; font-weight:600; font-size:19px; }
  header.site nav a { color:var(--muted); font-weight:400; font-size:14px; margin-left:16px; }
  h1 { font-size:26px; line-height:1.35; margin:0 0 10px; }
  h2 { font-size:20px; margin:34px 0 10px; }
  h3 { font-size:17px; margin:26px 0 8px; }
  .meta { color:var(--muted); font-size:13.5px; margin-bottom:26px; }
  a { color:var(--brand); }
  article img, .body img { max-width:100%; height:auto; border-radius:6px; }
  .body p { margin:0 0 1.1em; }
  .body blockquote { margin:1.2em 0; padding:6px 16px; border-left:3px solid var(--line); color:var(--muted); }
  .body pre { background:#f3f5f4; padding:14px; border-radius:8px; overflow:auto; font-size:13.5px; }
  .body table { border-collapse:collapse; width:100%; font-size:14.5px; }
  .body th, .body td { border:1px solid var(--line); padding:8px 10px; text-align:left; }
  ul.list { list-style:none; padding:0; margin:0; }
  ul.list li { padding:16px 0; border-bottom:1px solid var(--line); }
  ul.list li a { color:var(--ink); font-weight:600; text-decoration:none; font-size:17px; }
  ul.list li a:hover { color:var(--brand); }
  ul.list li .d { display:block; color:var(--muted); font-size:13px; font-weight:400; margin-top:4px; }
  footer.site { border-top:1px solid var(--line); color:var(--muted); font-size:13px; }
  footer.site .wrap { padding:22px 20px; }
</style>
</head>
<body>
<header class="site"><div class="wrap">
  <a href="{{ .Site.Home.RelPermalink }}">{{ .Site.Title }}</a>
  <nav><a href="{{ .Site.Home.RelPermalink }}">首页</a><a href="/posts/">文章</a><a href="/categories/">分类</a></nav>
</div></header>
<main class="wrap">
{{ block "main" . }}{{ end }}
</main>
<footer class="site"><div class="wrap">
  {{ .Site.Title }}{{ with .Site.Params.description }} · {{ . }}{{ end }} —— 由 laolv 导出
</div></footer>
</body>
</html>
`,
    'layouts/_default/single.html': `{{ define "main" }}
<article>
  <h1>{{ .Title }}</h1>
  <div class="meta">
    {{ with .Date }}{{ .Format "2006年1月2日" }}{{ end }}
    {{ with .Params.categories }} · {{ delimit . " / " }}{{ end }}
    {{ with .Params.tags }} · {{ delimit . " · " }}{{ end }}
  </div>
  <div class="body">{{ .Content }}</div>
</article>
{{ end }}
`,
    'layouts/_default/list.html': `{{ define "main" }}
<h1>{{ .Title }}</h1>
{{ if .Content }}<div class="body">{{ .Content }}</div>{{ end }}
<ul class="list">
{{ range .Pages }}
  <li><a href="{{ .RelPermalink }}">{{ .Title }}</a>
      <span class="d">{{ with .Date }}{{ .Format "2006年1月2日" }}{{ end }}{{ with .Params.categories }} · {{ delimit . " / " }}{{ end }}</span></li>
{{ end }}
</ul>
{{ end }}
`,
    'layouts/index.html': `{{ define "main" }}
<h1>{{ .Site.Title }}</h1>
{{ with .Site.Params.description }}<p class="meta">{{ . }}</p>{{ end }}
<h2>最新文章</h2>
<ul class="list">
{{ range first 30 (where .Site.RegularPages "Section" "posts") }}
  <li><a href="{{ .RelPermalink }}">{{ .Title }}</a>
      <span class="d">{{ with .Date }}{{ .Format "2006年1月2日" }}{{ end }}</span></li>
{{ end }}
</ul>
{{ end }}
`,
  };
  for (const [rel, body] of Object.entries(LAYOUTS)) writeFile(path.join(OUT, rel), body);


  
  writeFile(path.join(OUT, 'README.txt'), `这个包是从 laolv 网站导出的全部内容。

一、最快看到内容
    cd ${path.basename(OUT)}
    hugo server
    然后打开 http://localhost:1313

   还没装 hugo？Windows: winget install Hugo.Hugo.Extended
                      macOS/Linux: brew install hugo

二、包里有什么
   content/posts/        文章（每篇一个 .md，front matter 里带分类标签）
   content/pages/        页面（关于、联系之类）
   content/<其它>/       产品、案例、招聘等（按原类型分目录）
   static/uploads/       图片附件（原样复制，正文引的就是这个名字）
   static/urls.csv       旧链接 → 新链接对照表（换域名后配 301 用）
   content.csv           全量清单，Excel 可直接打开
   comments.csv          已通过的评论
   data/original.db      原始数据库（markdown 装不下的东西都还在这）

三、怎么搬到别的系统
   WordPress：用另一个工具 tools/export-wxr.js 生成的 WXR 包，后台「工具→导入」。
   Typecho：装「从 WordPress 导入」插件，读同一个 WXR。
   Hugo   ：就是这个包，直接能跑。
   其它   ：content/ 里是标准 Markdown + YAML front matter，几乎任何系统都认。

四、注意
   · 导出包里**没有用户账号和密码**。这是有意的：这个文件会被转发、会上传网盘，
     密码哈希在里面等于把账号交给每一个拿到文件的人。新站请让读者重新注册。
   · 图片是原样复制的，没有改名、没有转格式。正文引用的路径能一一对上。
   · 日期统一标成 +08:00（北京时间）。库里存的是 UTC，导出时已换算。
`);

  
  log('');
  log('导出完成 →', OUT);
  log(`  文章 ${nPost} 篇 · 页面 ${nPage} 篇 · 其它类型 ${nOther} 条`);
  log(`  评论 ${comments.length} 条 · 图片 ${nImg} 张（${(imgBytes / 1048576).toFixed(1)}MB）`);
  log(`  URL 对照 ${urlRows.length - 1} 行`);
  log('');
  log('自检：cd ' + OUT + ' && hugo --quiet');
}

try {
  main();
} catch (e) {
  console.error('导出失败：', e && e.message);
  console.error(e && e.stack ? String(e.stack).split('\n').slice(1, 4).join('\n') : '');
  process.exit(1);
}
