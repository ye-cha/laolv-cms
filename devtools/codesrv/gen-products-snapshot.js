'use strict';


const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const SRC = path.join(ROOT, 'codesrv', 'lib', 'products.js');
const OUT = path.join(ROOT, 'blogsrv', 'data', 'channel-code-products.json');


function pick(p) {
  return {
    slug: p.slug,
    name: p.name,
    short: p.short || '',
    kind: p.kind === 'app' ? 'app' : 'server',
    ver: p.ver || '',
    tagline: p.tagline || '',
    detail: p.detail || '',
    badge: p.badge && p.badge.text ? String(p.badge.text) : '',
  };
}

function build() {
  if (!fs.existsSync(SRC)) {
    console.error('✗ 找不到产品真源：' + SRC);
    process.exit(1);
  }
  delete require.cache[require.resolve(SRC)];
  const mod = require(SRC);
  const list = Array.isArray(mod.PRODUCTS) ? mod.PRODUCTS : [];
  if (!list.length) {
    console.error('✗ products.js 里的 PRODUCTS 是空的（或不是数组）—— 生成一份空快照没有意义');
    process.exit(1);
  }
  return {
    at: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
    source: 'codesrv/lib/products.js',
    count: list.length,
    items: list.map(pick),
  };
}

const check = process.argv.includes('--check');
const data = build();
const text = JSON.stringify(data, null, 2) + '\n';

if (check) {
  const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  let curItems = null;
  try { curItems = JSON.parse(cur).items; } catch (e) {  }

  
  const same = curItems && JSON.stringify(curItems) === JSON.stringify(data.items);
  if (same) {
    console.log(`✓ 源码站产品快照是最新的（${data.count} 个产品）`);
    process.exit(0);
  }
  console.log(`✗ 源码站产品快照与 codesrv/lib/products.js 不一致（快照 ${curItems ? curItems.length : '缺失'} 个 / 现在 ${data.count} 个）`);
  console.log('  执行 node codesrv/tools/gen-products-snapshot.js 修复');
  process.exit(1);
}

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, text);
console.log(`✓ ${path.relative(ROOT, OUT)}  ${data.count} 个产品  ${(Buffer.byteLength(text) / 1024).toFixed(1)} KB`);
