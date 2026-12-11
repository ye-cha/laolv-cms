'use strict';


const fs = require('fs');
const path = require('path');

const THEMES = fs.existsSync(path.join(__dirname, '..', 'themes'))
  ? path.join(__dirname, '..', 'themes')
  : path.join(__dirname, '..', '..', 'blogsrv', 'themes');
const BASE_FILE = path.join(THEMES, 'laolv', 'theme.css');
const PAL_DIR = path.join(THEMES, 'palettes');
const INDEX = path.join(PAL_DIR, '_index.json');

const REQUIRED = [
  '--brand', '--brand-deep', '--brand-ink', '--brand-ink2',
  '--brand-dim', '--brand-dim2', '--brand-soft', '--brand-line',
  '--head-bg', '--foot-bg',
];


function hexToRgb(hex) {
  let h = String(hex).trim().replace('#', '');
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  if (!/^[0-9a-f]{6}$/i.test(h)) return null;
  return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
}
function lum(rgb) {
  const v = rgb.map(c => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
}

function flatten(color, bg) {
  const m = String(color).match(/rgba?\(([^)]+)\)/i);
  if (!m) return hexToRgb(color);
  const p = m[1].split(',').map(x => Number(x.trim()));
  const a = p.length > 3 ? p[3] : 1;
  const b = bg || [255, 255, 255];
  return [0, 1, 2].map(i => Math.round(p[i] * a + b[i] * (1 - a)));
}

function mixBlack(color, a) {
  const c = flatten(color);
  if (!c) return 'rgb(0,0,0)';
  
  
  return 'rgb(' + c.map(v => Math.round(v * (1 - a))).join(',') + ')';
}

function ratio(fg, bgColor, bgBase) {
  const a = flatten(fg, bgBase);
  const b = flatten(bgColor, bgBase);
  if (!a || !b) return 0;
  const x = lum(a), y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}



function rootVars(css) {
  const out = {};
  const m = css.match(/:root\s*\{([\s\S]*?)\}/);
  if (!m) return out;
  for (const line of m[1].split('\n')) {
    const d = line.match(/(--[\w-]+)\s*:\s*([^;]+);/);
    if (d) out[d[1]] = d[2].trim();
  }
  return out;
}


function resolve(vars, val, depth = 0) {
  if (!val || depth > 5) return val;
  const m = String(val).match(/var\(\s*(--[\w-]+)\s*(?:,\s*([^)]+))?\)/);
  if (!m) return val;
  const next = vars[m[1]] || m[2] || '';
  return resolve(vars, next, depth + 1);
}

function main() {
  const strict = process.argv.includes('--strict');
  const index = JSON.parse(fs.readFileSync(INDEX, 'utf8'));
  const baseCss = fs.readFileSync(BASE_FILE, 'utf8');
  const baseVars = rootVars(baseCss);

  let fails = 0, warns = 0;
  const fail = (msg) => { fails++; console.log('  ✗ ' + msg); };
  const warn = (msg) => { warns++; console.log('  ! ' + msg); };

  console.log('色系体检（' + index.items.length + ' 套，默认 ' + index.default + '）\n');

  for (const item of index.items) {
    const key = item.key;
    const file = path.join(PAL_DIR, key + '.css');
    let own = {};
    if (!item.base) {
      if (!fs.existsSync(file)) { fail(key + '：登记了但找不到 ' + key + '.css'); continue; }
      own = rootVars(fs.readFileSync(file, 'utf8'));
    }
    
    const v = Object.assign({}, baseVars, own);
    for (const k of Object.keys(v)) v[k] = resolve(v, v[k]);

    const missing = REQUIRED.filter(k => !item.base && !own[k]);
    const bg = v['--bg'] || '#ffffff';
    const box = v['--box'] || '#f9f9f9';

    const cInk = ratio(v['--brand-ink'], bg);
    const cInkBox = ratio(v['--brand-ink'], box);
    const cHead = ratio('#ffffff', v['--head-bg'] || v['--brand']);
    
    const cBand = ratio('#ffffff', mixBlack(v['--head-bg'] || v['--brand'], 0.24));
    const cFoot = ratio('#ffffff', v['--foot-bg'] || v['--brand-ink2']);
    const cBody = ratio(v['--ink'], bg);

    const line = [
      key.padEnd(10),
      'ink ' + cInk.toFixed(2),
      'box ' + cInkBox.toFixed(2),
      'head ' + cHead.toFixed(2),
      'band ' + cBand.toFixed(2),
      'foot ' + cFoot.toFixed(2),
      'body ' + cBody.toFixed(2),
    ].join('  ');

    const bad = [];
    if (missing.length) bad.push('缺 token：' + missing.join(' '));
    if (cInk < 4.5) bad.push('--brand-ink 在底色上只有 ' + cInk.toFixed(2) + ':1（要 ≥4.5）');
    if (cInkBox < 4.5) bad.push('--brand-ink 在卡片底只有 ' + cInkBox.toFixed(2) + ':1（要 ≥4.5）');
    if (cHead < 3) bad.push('白字在 --head-bg 只有 ' + cHead.toFixed(2) + ':1（要 ≥3）');
    if (cBand < 4.5) bad.push('白字在频道横带上只有 ' + cBand.toFixed(2) + ':1（要 ≥4.5，那是 13.5px 小字）');
    if (cFoot < 4.5) bad.push('白字在 --foot-bg 只有 ' + cFoot.toFixed(2) + ':1（要 ≥4.5）');
    if (cBody < 7) warn('--ink 在底色 ' + cBody.toFixed(2) + ':1（建议 ≥7，正文才不灰）');

    if (bad.length) {
      console.log('  ' + line);
      for (const b of bad) fail(key + '：' + b);
    } else {
      console.log('  ✓ ' + line);
    }
  }

  
  console.log('\n版式硬编码检查（themes/laolv/theme.css）');
  const rootEnd = baseCss.indexOf('}', baseCss.indexOf(':root')) + 1;
  const bodyCss = baseCss.slice(rootEnd).replace(/\/\*[\s\S]*?\*\//g, '');   
  const brandTints = ['#0093f0', '#0076c2', '#21759b', '#eaf6fe', '#cfe8fb',
    '#f8fcfe', '#d9eefd', '#dee9f6', '#3aa8f5', '#7cc4fa'];
  const hit = brandTints.filter(h => bodyCss.toLowerCase().includes(h));
  if (hit.length) {
    fail('版式里还有品牌色字面值：' + hit.join(' ') + ' —— 换成 var(--brand-*)，否则换色时这处不变');
  } else {
    console.log('  ✓ 没有品牌色字面值，换色只靠 token');
  }

  console.log('\n结果：' + (fails ? fails + ' 项失败' : '全部通过') +
    (warns ? '，' + warns + ' 项提醒' : ''));
  if (strict && fails) process.exit(1);
}

if (require.main === module) main();
module.exports = { rootVars, ratio, resolve };
