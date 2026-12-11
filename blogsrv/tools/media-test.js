'use strict';
/**
 * 媒体命名与 alt 的断言（`node tools/media-test.js`，失败退 1）
 *
 * 测的是规则，不是实现：老吕那两条要求（有意义的文件名 / 不能重名 / 全部有 alt）
 * 每一条都要能在这里找到对应的"不满足就红"的用例。改 shared/media-name.js
 * 之后必须跑这个 —— 规则一旦松动，303 个历史文件名那样的东西会重新长出来。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const M = require('../lib/media-name');

let pass = 0; const fails = [];
const ok = (cond, label, extra) => {
  if (cond) { pass += 1; return; }
  fails.push(label + (extra ? '  →  ' + extra : ''));
};

// ── 语义词 ──
ok(M.nameFor({ name: '易武酸韵 冲泡.jpg' }, Buffer.from('a'), 'webp') === '易武酸韵-冲泡-' + M.contentHash(Buffer.from('a')) + '.webp',
  '中文原名保留成文件名');
ok(/^c-与-前端-/.test(M.nameFor({ name: 'C++ 与 前端 / 混排.png' }, Buffer.from('a'), 'webp')),
  '标点被清掉、不留空段', M.nameFor({ name: 'C++ 与 前端 / 混排.png' }, Buffer.from('a'), 'webp'));
ok(!/%|#|\?|&|\s/.test(M.nameFor({ name: 'a b#c?d&e%.jpg' }, Buffer.from('a'), 'webp')),
  'URL 危险字符不进文件名');

// ── 机器名 ──
ok(M.isMachine('IMG_20240101_123456.jpg'), '相机名算机器名');
ok(M.isMachine('Screenshot_2024-01-01.png'), '截图名算机器名');
ok(M.isMachine('微信图片_20240101123456.jpg'), '微信名算机器名');
ok(M.isMachine('a3f91c2b7e4d'), '长哈希算机器名');
ok(M.isMachine('1'), '纯数字算机器名');
ok(!M.isMachine('易武酸韵'), '中文名不算机器名');
ok(/^金骏眉-冲泡-/.test(M.nameFor({ name: 'IMG_20240101.jpg', title: '金骏眉 冲泡' }, Buffer.from('a'), 'webp')),
  '机器名 → 用文章标题');

// ── 唯一性与幂等 ──
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mediatest-'));
const A = Buffer.from('image-AAA'), B = Buffer.from('image-BBB');
const n1 = M.nameFor({ name: '茶饼' }, A, 'webp');
const n2 = M.nameFor({ name: '茶饼' }, B, 'webp');
ok(n1 !== n2, '同语义名不同内容 → 文件名不同（不覆盖）');
const p1 = M.place(dir, n1, A);
const p2 = M.place(dir, n1, A);
ok(p1.name === p2.name && p2.reused, '同图重传 → 同一个名字、复用不重写');
const p3 = M.place(dir, M.nameFor({ name: '另一个名字' }, A, 'webp'), A);
ok(p3.name === p1.name, '同内容换语义名 → 复用同一份文件', p3.name);
// n2 只是算了名字没落盘：三次写入（重传一次、换名一次）应该只留 1 个文件
ok(fs.readdirSync(dir).length === 1, '重传与换语义名都不多存文件', String(fs.readdirSync(dir).length));
const p4 = M.place(dir, n1, B);
ok(p4.name !== n1 && fs.readFileSync(p4.file).equals(B), '同名撞不同内容 → 换名字、绝不覆盖');
ok(fs.readdirSync(dir).length === 2, '换内容才新增文件', String(fs.readdirSync(dir).length));

// ── alt ──
ok(M.altFor({ alt: '茶汤颜色对比' }) === '茶汤颜色对比', '上下文 alt 优先');
ok(M.altFor({ title: '易武酸韵' }) === '易武酸韵', '没有上下文 → 文章标题');
ok(M.altFor({ name: '易武酸韵-3f9a1c2b.webp' }) === '易武酸韵', '语义文件名去掉哈希尾巴');
ok(M.altFor({ name: 'IMG_123.webp' }) === '图片', '全无来源时最低限度是「图片」，不是空');
ok(M.altFor({ alt: '![x](y)' }) === '图片', 'markdown 语法不会被塞进 alt');
ok(M.altFor({ alt: '茶饼特写，' }) === '茶饼特写', '去掉句末标点');
ok(M.altFor({ alt: 'x'.repeat(200) }).length === 60, '超长截到 60 字');
ok(M.humanName('易武酸韵-冲泡-3f9a1c2b.webp') === '易武酸韵-冲泡', '反推人类可读名');

fs.rmSync(dir, { recursive: true, force: true });

console.log(`media-test: ${pass} 条通过` + (fails.length ? `，${fails.length} 条失败` : ''));
for (const f of fails) console.log('  ✗ ' + f);
if (fails.length) process.exit(1);
