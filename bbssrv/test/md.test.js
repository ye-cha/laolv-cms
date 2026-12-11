'use strict';
/**
 * Markdown 渲染回归：node test/md.test.js
 *
 * 这个文件守的是两件事：
 *   ① 安全底线 —— 用户正文是全站唯一"可控又会渲染"的东西，注入必须被挡住；
 *   ② 工具栏对得上 —— 编辑器上出现的每个按钮，渲染器都必须能认。
 *      2026-11-23 加编辑器时踩过：插了 `~~删除线~~`、`![]()`、表格，
 *      渲染器一样都不认，页面上就是一串符号。
 */

const MD = require('../lib/md');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✅', name); }
  else { fail++; console.log('  ❌', name, extra === undefined ? '' : '→ ' + JSON.stringify(extra)); }
}
const has = (name, src, needle) => ok(name, MD.render(src).includes(needle), { got: MD.render(src) });
const not = (name, src, needle) => ok(name, !MD.render(src).includes(needle), { got: MD.render(src) });

console.log('\n【安全：先转义再替换】');
not('裸 <script> 不会原样输出', '<script>alert(1)</script>', '<script>');
has('裸 <script> 变成实体', '<script>', '&lt;script&gt;');
not('img 标签注入被挡', '<img src=x onerror=alert(1)>', '<img src=x');
not('javascript: 链接被降级', '[点我](javascript:alert(1))', 'javascript:');
has('javascript: 链接变成 #', '[点我](javascript:alert(1))', 'href="#"');
not('data: 图片地址被降级', '![a](data:image/svg+xml;base64,xx)', 'data:image');
has('http 链接保留', '[a](https://x.org/p)', 'href="https://x.org/p"');
has('站内绝对路径保留', '[a](/topic/1)', 'href="/topic/1"');

console.log('\n【工具栏按钮都有对应语法】');
has('B → <b>', '**粗**', '<b>粗</b>');
has('I → <i>', '一 *斜* 二', '<i>斜</i>');
has('S → <del>（2026-11-23 补）', '~~删~~', '<del>删</del>');
has('</> → <code>', '用 `npm test` 跑', '<code>npm test</code>');
has('链接 → <a>', '[文档](https://x.org)', '<a href="https://x.org"');
has('图片 → <img>（2026-11-23 补）', '![图](/uploads/202611/ab.png)', '<img src="/uploads/202611/ab.png"');
has('代码块 → <pre><code>', '```\nls -l\n```', '<pre><code>ls -l</code></pre>');
has('引用 → <blockquote>', '> 一句', '<blockquote>一句</blockquote>');
has('无序列表 → <ul>', '- a\n- b', '<ul><li>a</li><li>b</li></ul>');
has('有序列表 → <ol>', '1. a\n2. b', '<ol><li>a</li><li>b</li></ol>');
has('分隔线 → <hr>', '---', '<hr>');
has('表格 → <table>（2026-11-23 补）', '| a | b |\n|---|---|\n| 1 | 2 |',
  '<table><thead><tr><th>a</th><th>b</th></tr></thead><tbody>');
has('表格单元格内容', '| a | b |\n|---|---|\n| 1 | 2 |', '<td>1</td><td>2</td>');
has('二级标题降一档成 h3（h1 归页面）', '## 小标题', '<h3>小标题</h3>');

console.log('\n【顺序陷阱】');
// 图片规则必须排在链接规则之前，否则 `![a](u)` 会被链接规则先吃掉，变成 `!<a>`
not('图片不会被链接规则先吃', '![图](/uploads/a.png)', '!<a');
has('图片渲染完整', '![图](/uploads/a.png)', '<img src="/uploads/a.png" alt="图"');
// 表格必须排在列表之前：单元格里的 `-` 会被当无序列表
has('表格不会被列表规则吃掉', '| a-b | c |\n|---|---|\n| - | 2 |', '<table>');
// 行内代码里的星号不该变粗体
has('行内代码里的星号保持原样', '`a**b**c`', '<code>a**b**c</code>');

console.log('\n【摘要】');
ok('excerpt 去掉 Markdown 记号',
  MD.excerpt('## 标题\n\n**粗** 正文', 20) === '标题 粗 正文', MD.excerpt('## 标题\n\n**粗** 正文', 20));
ok('excerpt 超长截断加省略号', MD.excerpt('一'.repeat(50), 10) === '一'.repeat(10) + '…');
ok('excerpt 空值返回空串', MD.excerpt(null, 10) === '');

console.log(`\n通过 ${pass}，失败 ${fail}`);
process.exit(fail ? 1 : 0);
