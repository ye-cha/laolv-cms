/**
 * 小尺寸 favicon 专门生成器
 *
 * 为什么不能直接缩小大图：
 *   原始 mark 的线宽是按 256 画布设计的（stroke-width 10 → 3.9%），
 *   缩到 32px 只剩 1.25px、16px 只剩 0.6px —— 抗锯齿后直接消失，
 *   浏览器标签上就是一个纯蓝色方块，看不到「吕」。
 *
 *   小尺寸必须**重新设计**：线宽占比要大（16px 下至少 1.5px 实心）、
 *   结构要减（去掉中轴连笔，两个环各自独立），否则挤在一起糊成一团。
 *
 * 做法：按目标尺寸反推 stroke-width，生成独立 SVG，再渲染成 PNG 逐像素检查。
 *
 * 跑法：node tools/make-favicon.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', 'public');
const BLUE = '#1690ff';

/**
 * 生成指定尺寸的「吕」图标 SVG。
 *
 * 几何（以 s = 尺寸为基准，坐标用 0~1 归一化后乘 s）：
 *   外环 1：上方，圆心 (0.5, 0.34)，宽 0.62s 高 0.34s
 *   外环 2：下方，圆心 (0.5, 0.71)，宽 0.62s 高 0.34s
 *   showStem：是否画中轴连笔 —— 16px 下不画（挤不出来）
 *
 * @param {number} size     画布尺寸（16 / 32 / 48）
 * @param {number} sw       线宽（px，按画布算）
 * @param {boolean} stem    是否画中轴
 */
function markSvg(size, sw, stem) {
  const s = size;
  // 圆角矩形用 path 的 A 弧画，保证与书法环的手绘感一致（纯 rect 太方）
  const ring = (cy, h) => {
    const w = 0.60 * s, hh = h * s;
    const x1 = (s - w) / 2, x2 = (s + w) / 2;
    const y1 = cy * s - hh / 2, y2 = cy * s + hh / 2;
    const r = Math.min(w, hh) * 0.48;   // 端点圆角半径，接近椭圆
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

// 各尺寸的线宽与是否带中轴（16px 去中轴，否则中间糊住）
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
  // 主 favicon.svg 用 32 那版（大多数浏览器按这个尺寸取）
  fs.copyFileSync(path.join(OUT, 'favicon-32.svg'), path.join(OUT, 'favicon.svg'));
  console.log('favicon.svg = 32px 版');
}

module.exports = { markSvg, SIZES };
