#!/usr/bin/env node
'use strict';


const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const AV = process.argv.slice(2);
const CMD = AV[0] || 'plan';
function arg(n, dflt) {
  const i = AV.indexOf('--' + n);
  if (i < 0) return dflt;
  const v = AV[i + 1];
  return v && !v.startsWith('--') ? v : true;
}
const DB = String(arg('db', process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db')));
const ONLY_POST = "type='post'";
const PUB = "status='publish' and deleted_at is null";


const ALL_LANGS = ['tw', 'en', 'ja', 'ko', 'fr', 'es', 'ru', 'ar'];
const OFFLINE = new Set(['tw']);

function open() {
  const { DatabaseSync } = require('node:sqlite');
  return new DatabaseSync(DB);
}


function missing(d) {
  return d.prepare(`select c.id, c.slug, c.title, c.excerpt, c.keywords, c.description, c.content,
      substr(c.published_at,1,10) dt, length(c.content) len
    from contents c
    where ${PUB} and c.${ONLY_POST}
      and not exists(select 1 from poly_contents p where p.group_id = c.id)
    order by c.published_at, c.id`).all();
}


function cmdPlan() {
  const d = open();
  const miss = missing(d);
  const tr = d.prepare(`select count(*) n from contents c where ${PUB} and c.${ONLY_POST}
    and exists(select 1 from poly_contents p where p.group_id=c.id)`).get().n;
  const total = tr + miss.length;
  console.log(`\n=== 博客文章多语缺口  ${DB} ===`);
  console.log(`已发布 post ${total} 篇：有译 ${tr} 篇 / 缺 ${miss.length} 篇`);
  if (!miss.length) { console.log('✓ 没有缺口'); return; }
  const byYear = {};
  for (const r of miss) { const y = String(r.dt || '?').slice(0, 4); byYear[y] = (byYear[y] || 0) + 1; }
  console.log('按年：' + Object.entries(byYear).map(([y, n]) => `${y}:${n}`).join('  '));
  console.log('正文合计 ' + miss.reduce((a, r) => a + (r.len || 0), 0).toLocaleString() + ' 字');
  console.log('\n各语种补齐方式：');
  for (const l of ALL_LANGS)
    console.log(`  ${l}  ${OFFLINE.has(l) ? '可离线（opencc s2t，与存量口径一致）' : '需翻译模型（无 key，暂不可做）'}`);
  console.log('\n其他 type 按需求不动：');
  for (const r of d.prepare(`select type, count(*) n,
      sum(case when exists(select 1 from poly_contents p where p.group_id=contents.id) then 1 else 0 end) tr
      from contents where ${PUB} and type<>'post' group by type order by n desc`).all())
    console.log(`  ${String(r.type).padEnd(9)} ${r.tr}/${r.n} 有译（保持原样）`);
  console.log('\n前 10 篇待补：');
  miss.slice(0, 10).forEach(r => console.log(`  ${r.dt}  ${String(r.title).slice(0, 38)}`));
}



const FIXUPS = [
  
  ['覆興', '復興'],
];

function applyFixups(s) {
  if (!s) return s;
  let out = s;
  for (const [from, to] of FIXUPS) out = out.split(from).join(to);
  return out;
}

function convertTw(items) {
  
  const payload = items.map(r => ({
    id: r.id,
    title: r.title || '', excerpt: r.excerpt || '',
    keywords: r.keywords || '', description: r.description || '',
    content: r.content || '',
  }));
  const tmpIn = path.join(os.tmpdir(), 'fill-i18n-in.json');
  const tmpPy = path.join(os.tmpdir(), 'fill-i18n.py');
  fs.writeFileSync(tmpIn, JSON.stringify(payload), 'utf8');
  const py = `import json, sys, opencc
items = json.load(open(r'${tmpIn.replace(/\\/g, '\\\\')}', encoding='utf-8'))
c = opencc.OpenCC('s2t')
FIELDS = ['title', 'excerpt', 'keywords', 'description', 'content']
out = []
for it in items:
    o = {'id': it['id']}
    for f in FIELDS:
        o[f] = c.convert(it[f])
    out.append(o)
json.dump(out, sys.stdout, ensure_ascii=False)`;
  fs.writeFileSync(tmpPy, py, 'utf8');
  let raw;
  try {
    raw = execFileSync('python', [tmpPy], { maxBuffer: 1 << 30 }).toString();
  } catch (e) {
    throw new Error(`opencc 调用失败（需要 python + opencc 包）：${e.message}`);
  }
  const out = JSON.parse(raw);
  for (const o of out) {
    for (const f of ['title', 'excerpt', 'keywords', 'description', 'content']) o[f] = applyFixups(o[f]);
  }
  return out;
}


function cmdMake() {
  const langs = String(arg('langs', 'tw')).split(',').map(s => s.trim()).filter(Boolean);
  const out = String(arg('out', ''));
  if (!out) { console.error('✗ 缺 --out <文件>'); process.exit(2); }
  const unsupported = langs.filter(l => !OFFLINE.has(l));
  if (unsupported.length) {
    console.error(`✗ 这些语种需要翻译模型，本工具做不了：${unsupported.join(', ')}`);
    console.error('  原因：容器与本机都没有 DEEPSEEK_API_KEY / AI_ASSIST_KEY。');
    console.error('  能做的是 tw（opencc s2t，与存量口径一致）。');
    process.exit(2);
  }
  const d = open();
  const miss = missing(d);
  if (!miss.length) { console.log('✓ 没有缺口，不用生成'); return; }
  console.log(`待补 post ${miss.length} 篇 → 语种 ${langs.join(',')}`);

  const patch = [];
  for (const l of langs) {
    const conv = convertTw(miss);
    const byId = new Map(conv.map(x => [x.id, x]));
    for (const r of miss) {
      const c = byId.get(r.id);
      if (!c) throw new Error(`转换结果缺 #${r.id}`);
      patch.push({
        group_id: r.id, lang: l, slug: r.slug,
        title: c.title, excerpt: c.excerpt, keywords: c.keywords,
        description: c.description, content: c.content,
      });
    }
    console.log(`  ${l}: ${patch.filter(p => p.lang === l).length} 行`);
  }
  fs.writeFileSync(out, JSON.stringify(patch, null, 1), 'utf8');
  const st = fs.statSync(out);
  console.log(`\n✓ 已写 ${out}（${patch.length} 行 / ${(st.size / 1048576).toFixed(2)} MB）`);
  console.log('  下一步：node tools/fill-post-i18n.js apply --in ' + out);
}


function cmdApply() {
  const inFile = String(arg('in', ''));
  if (!fs.existsSync(inFile)) { console.error('✗ 找不到 --in 文件: ' + inFile); process.exit(2); }
  const patch = JSON.parse(fs.readFileSync(inFile, 'utf8'));
  console.log(`读入 ${patch.length} 行，目标库 ${DB}`);

  const d = open();
  d.exec('PRAGMA busy_timeout = 10000');

  
  const badType = [];
  for (const p of patch) {
    const r = d.prepare(`select type, status, deleted_at from contents where id=?`).get(p.group_id);
    if (!r) badType.push([p.group_id, '不存在']);
    else if (r.type !== 'post') badType.push([p.group_id, 'type=' + r.type]);
    else if (r.status !== 'publish' || r.deleted_at) badType.push([p.group_id, '非已发布']);
  }
  if (badType.length) {
    console.error(`✗ ${badType.length} 条目标不是"已发布 post"，拒绝写入：`);
    badType.slice(0, 10).forEach(b => console.error('   #' + b[0] + ' ' + b[1]));
    process.exit(2);
  }

  
  const ins = d.prepare(`insert into poly_contents
    (group_id, lang, title, slug, excerpt, keywords, description, content,
     status, ai_generated, source_lang, created_at, updated_at,
     cat_ids, tag_ids, manual_override, ai_revision, stale, last_ai_at)
    values (?,?,?,?,?,?,?,?, 'publish', 0, 'zh', ?, ?, null, null, 0, 0, 0, null)`);

  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
  let added = 0, skipped = 0;
  const tx = d.prepare('begin'); tx.run();
  try {
    for (const p of patch) {
      const ex = d.prepare('select id from poly_contents where group_id=? and lang=?').get(p.group_id, p.lang);
      if (ex) { skipped++; continue; }
      ins.run(p.group_id, p.lang, p.title || '', p.slug || '', p.excerpt || '',
        p.keywords || '', p.description || '', p.content || '', now, now);
      added++;
    }
    d.prepare('commit').run();
  } catch (e) {
    try { d.prepare('rollback').run(); } catch (_) {}
    console.error('✗ 写入失败已回滚：' + e.message);
    process.exit(1);
  }
  console.log(`\n✓ 新增 ${added} 行，跳过已有 ${skipped} 行`);

  
  let okN = 0, badN = 0;
  for (const p of patch) {
    const r = d.prepare('select title from poly_contents where group_id=? and lang=?').get(p.group_id, p.lang);
    if (r && r.title === p.title) okN++; else { badN++; if (badN <= 5) console.log('   ! 未落地 #' + p.group_id + ' ' + p.lang); }
  }
  console.log(`复验：${okN}/${patch.length} 行落地且内容一致${badN ? `，${badN} 行异常` : ''}`);
  if (badN) process.exit(1);
}


try {
  if (CMD === 'plan') cmdPlan();
  else if (CMD === 'make') cmdMake();
  else if (CMD === 'apply') cmdApply();
  else { console.log('子命令：plan | make --langs tw --out <文件> | apply --in <文件>'); process.exit(2); }
} catch (e) {
  console.error('✗ ' + (e && e.message || e));
  process.exit(1);
}
