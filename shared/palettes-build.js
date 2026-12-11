'use strict';



const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'blogsrv', 'themes', 'palettes');

function stripComments(s) {
  return String(s).replace(/\/\*[\s\S]*?\*\//g, '');
}

function scopeCss(src, key) {
  const prelude = `[data-palette="${key}"]`;
  const text = stripComments(src).trim();
  let i = 0;

  const parse = () => {
    const out = [];
    while (i < text.length) {
      let j = i;
      let head = '';
      while (j < text.length) {
        const c = text[j];
        if (c === '{') break;
        if (c === '}') break;
        head += c;
        j++;
      }
      head = head.trim();
      if (j >= text.length) break;
      if (text[j] === '}') { i = j + 1; continue; }

      let k = j + 1;
      let bal = 1;
      while (k < text.length && bal > 0) {
        if (text[k] === '{') bal++;
        else if (text[k] === '}') bal--;
        k++;
      }
      const body = text.slice(j + 1, k - 1);
      i = k;

      if (!head) continue;
      if (/^@(media|supports)/i.test(head)) {
        out.push(`${head}{\n${scopeCss(body, key)}\n}`);
      } else if (/^@/.test(head)) {
        out.push(`${head}{${body}}`);
      } else {
        const sels = head.split(',').map(s => s.trim()).filter(Boolean).map(s => (
          s === ':root' || s === 'html' || s === 'html:root'
            ? prelude
            : (s.startsWith(':root ') ? prelude + s.slice(6) : `${prelude} ${s}`)
        ));
        out.push(`${sels.join(',\n')}{${body.trim()}}`);
      }
    }
    return out.join('\n');
  };

  return parse();
}


function index() {
  try {
    return JSON.parse(fs.readFileSync(path.join(SRC, '_index.json'), 'utf8'));
  } catch (e) {
    return { default: 'laolv', items: [{ key: 'laolv', name: 'Laolv Style 蓝', base: true }] };
  }
}


function build(owner) {
  const idx = index();
  const who = owner || 'shared/palettes-build.js';
  const chunks = [
    `/* 由 ${who} 生成，不要手改。`,
    '   9 套色系合并成一份：换色只改 <html data-palette="key">，不产生任何网络请求。',
    '   laolv 是基准色，取值就在 tokens.css / theme.css 的 :root 里，所以这份文件没有它的规则。 */',
  ];
  let n = 0;
  for (const it of idx.items) {
    if (it.base) continue;
    const f = path.join(SRC, it.key + '.css');
    if (!fs.existsSync(f)) continue;
    chunks.push(`\n/* ${it.name} —— ${it.desc || ''} */`);
    chunks.push(scopeCss(fs.readFileSync(f, 'utf8'), it.key));
    n++;
  }
  return { css: chunks.join('\n') + '\n', count: n, index: idx };
}


function keys() {
  return index().items.map(x => x.key);
}

module.exports = { build, keys, index, scopeCss, stripComments, SRC };
