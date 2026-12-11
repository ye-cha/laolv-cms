
'use strict';
const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', 'public');
const BLUE = '#1690ff';


function markSvg(size, sw, stem) {
  const s = size;
  
  const ring = (cy, h) => {
    const w = 0.60 * s, hh = h * s;
    const x1 = (s - w) / 2, x2 = (s + w) / 2;
    const y1 = cy * s - hh / 2, y2 = cy * s + hh / 2;
    const r = Math.min(w, hh) * 0.48;   
    return `M${x1 + r},${y1} H${x2 - r} A${r},${r} 0 0 1 ${x2},${y1 + r}`
      + ` V${y2 - r} A${r},${r} 0 0 1 ${x2 - r},${y2}`
      + ` H${x1 + r} A${r},${r} 0 0 1 ${x1},${y2 - r}`
      + ` V${y1 + r} A${r},${r} 0 0 1 ${x1 + r},${y1} Z`;
  };
  const stemPath = stem
    ? `<path d="M${0.5 * s},${0.455 * s} V${0.575 * s}" fill="none" stroke="#fff" stroke-width="${sw}" stroke-linecap="round"/>`
    : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${s} ${s}" width="${s}" height="${s}">`
    + `<rect width="${s}" height="${s}" rx="${(s * 0.22).toFixed(2)}" fill="${BLUE}"/>`
    + `<path d="${ring(0.325, 0.265)}" fill="none" stroke="#fff" stroke-width="${sw}" stroke-linejoin="round"/>`
    + `<path d="${ring(0.705, 0.265)}" fill="none" stroke="#fff" stroke-width="${sw}" stroke-linejoin="round"/>`
    + stemPath
    + `</svg>`;
}


const SIZES = [
  { size: 16, sw: 1.9, stem: false },
  { size: 32, sw: 2.3, stem: true },
  { size: 48, sw: 3.2, stem: true },
  { size: 64, sw: 4.2, stem: true },
  { size: 180, sw: 10.5, stem: true },
  { size: 192, sw: 11.2, stem: true },
  { size: 512, sw: 29, stem: true },
];

if (require.main === module) {
  for (const { size, sw, stem } of SIZES) {
    fs.writeFileSync(path.join(OUT, `favicon-${size}.svg`), markSvg(size, sw, stem));
    console.log(`favicon-${size}.svg  线宽 ${sw}px${stem ? '' : '（无中轴）'}`);
  }
  
  fs.copyFileSync(path.join(OUT, 'favicon-32.svg'), path.join(OUT, 'favicon.svg'));
  console.log('favicon.svg = 32px 版');
}

module.exports = { markSvg, SIZES };
