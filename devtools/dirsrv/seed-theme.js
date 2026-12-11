'use strict';


const fs = require('fs');
const path = require('path');
const D = require('../../dirsrv/lib/db');

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };

const WP = arg('wp', path.join(__dirname, '..', 'data', 'themes', 'laolv-style-wordpress-v1.0.0.zip'));
const TC = arg('tc', path.join(__dirname, '..', 'data', 'themes', 'laolv-style-typecho-v1.0.0.zip'));

const SHOT_DIR = path.join(__dirname, '..', 'data', 'shots');


function shot(role) {
  if (!fs.existsSync(SHOT_DIR)) return '';
  const re = new RegExp('^laolv-' + role + '(-[0-9a-f]{8})?\\.png$', 'i');
  const hits = fs.readdirSync(SHOT_DIR)
    .filter(f => re.test(f))
    .map(f => ({ f, m: fs.statSync(path.join(SHOT_DIR, f)).mtimeMs }))
    .sort((a, b) => b.m - a.m);
  return hits.length ? '/shots/' + hits[0].f : '';
}

const FEATURES = [
  '三栏布局：左栏导航与分类，中间正文，右栏最新与标签',
  '正文 17px / 行高 1.78 / 行宽约 40 字（按汉字定，不按英文改）',
  '字重只用 400 与 700：中文字体本来只有这两档，写 500/600 会被系统凑合',
  '零外部请求：系统字体栈 + 内联 SVG 图标，不引 CDN、不引统计脚本',
  '关掉 JavaScript 也能完整阅读：列表、正文、评论、分页全部服务端输出',
  '可点击看得见：标题带主色或常驻细下划线，正文链接带半透明下划线',
  '与 laolv.org 主站同一份 CSS —— 主站改一次，重跑构建，两个安装包一起更新',
];

const INTRO = '老吕博客（laolv.org）正在使用的默认风格。三栏、点线分隔、中文优先：'
  + '正文 17px/1.78、行宽 40 字、只有两档字重。无外部请求、无字体 CDN，关掉 JS 也能读完整篇。';

function upsert(program, zip, extra) {
  if (!fs.existsSync(zip)) {
    console.log('  ✗ 找不到安装包：' + zip);
    return null;
  }
  const bytes = fs.statSync(zip).size;
  const now = Math.floor(Date.now() / 1000);
  const SHOTS = [shot('1440'), shot('post'), shot('390')].filter(Boolean);
  if (!SHOTS.length) console.log('  ! data/shots 里没有 laolv-*.png，详情页会空着截图区');
  const row = Object.assign({
    slug: 'laolv-style',
    program,
    name: 'Laolv Style',
    intro: INTRO,
    cover: SHOTS[0] || '',
    shots: JSON.stringify(SHOTS),
    features: JSON.stringify(FEATURES),
    version: '1.0.0',
    requires: program === 'wordpress' ? 'WordPress 6.0+ / PHP 7.4+' : 'Typecho 1.2+ / PHP 7.4+',
    license: 'GPL-2.0-or-later',
    author: 'laolv',
    repo_url: '',
    file_path: zip,
    bytes,
    demo_url: 'https://laolv.org/',
    status: 'published',
  }, extra || {});

  const exists = D.db.prepare('SELECT id FROM themes WHERE program = ? AND slug = ?').get(program, row.slug);
  if (exists) {
    D.db.prepare(`UPDATE themes SET name=?, intro=?, cover=?, shots=?, features=?, version=?,
      requires=?, license=?, author=?, repo_url=?, file_path=?, bytes=?, demo_url=?, status=?, updated_at=?
      WHERE id=?`).run(row.name, row.intro, row.cover, row.shots, row.features, row.version,
      row.requires, row.license, row.author, row.repo_url, row.file_path, row.bytes,
      row.demo_url, row.status, now, exists.id);
    console.log('  ✓ 更新 ' + program + ' / ' + row.slug + '（' + (bytes / 1024).toFixed(0) + ' KB）');
    return exists.id;
  }
  const info = D.db.prepare(`INSERT INTO themes
    (slug, program, name, intro, cover, shots, features, version, requires, license, author,
     repo_url, file_path, bytes, demo_url, downloads, status, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?)`).run(
    row.slug, row.program, row.name, row.intro, row.cover, row.shots, row.features,
    row.version, row.requires, row.license, row.author, row.repo_url, row.file_path,
    row.bytes, row.demo_url, row.status, now, now);
  console.log('  ✓ 新增 ' + program + ' / ' + row.slug + '（' + (bytes / 1024).toFixed(0) + ' KB）');
  return info.lastInsertRowid;
}

function main() {
  console.log('上架 Laolv Style');
  upsert('wordpress', WP);
  upsert('typecho', TC);
  const rows = D.db.prepare("SELECT program, slug, version, downloads FROM themes WHERE slug = 'laolv-style'").all();
  console.log('\n当前记录：');
  for (const r of rows) console.log(`  ${r.program}  ${r.slug}  v${r.version}  下载 ${r.downloads}`);
}

if (require.main === module) main();
module.exports = { upsert };
