'use strict';

const { stripComments } = require('../../blogsrv/lib/html-strip');
const vm = require('vm');

const T = [
  ['<div><!-- 说明 --><p>hi</p></div>', '<div><p>hi</p></div>', '普通 HTML 注释被删'],
  ['<pre><!-- 示例注释 --></pre>', '<pre><!-- 示例注释 --></pre>', '<pre> 内保留'],
  ['<code>a<!-- x -->b</code>', '<code>a<!-- x -->b</code>', '<code> 内保留'],
  ['<textarea><!-- y --></textarea>', '<textarea><!-- y --></textarea>', '<textarea> 内保留'],
  ['<style> .a{color:red}</style>', null, 'CSS 注释被删'],
  ['<style>.a{content:""}</style>', '<style>.a{content:""}</style>', 'CSS 字符串内保留'],
  ['<script>var a=1; </script>', '<script>var a=1; </script>', 'JS 注释被删'],
  ['<script type="application/ld+json">{"u":"https://a"}</script>',
    '<script type="application/ld+json">{"u":"https://a"}</script>', 'JSON 脚本不动'],
  ['<script><!-- var a=1; </script>', '<script><!-- var a=1; </script>', '老式 script 整段不动'],
  ['<script>var u="https://x/a";</script>', '<script>var u="https://x/a";</script>', 'URL 里的 // 不当注释'],
  ['<script>if(/^a\\/b/.test(s)){}</script>', null, '正则字面量里的斜杠不误判'],
  ['<p>普通文本</p>', '<p>普通文本</p>', '无注释时原样返回'],
];

let pass = 0, fail = 0;
for (const [src, exp, name] of T) {
  const got = stripComments(src);
  let ok;
  if (exp !== null) {
    ok = got === exp;
  } else if (name === 'CSS 注释被删') {
    ok = got.indexOf('/*') === -1 && got.indexOf('.a{color:red}') !== -1;
  } else {
    
    ok = got.indexOf('/*') === -1;
    try { new vm.Script(got.replace(/^<script>|<\/script>$/g, '')); } catch (e) { ok = false; }
  }
  if (ok) pass++; else fail++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '\n        got=' + JSON.stringify(got)}`);
}


const s = '<div><!-- a --></div><style></style><script>var x=1;// c</script>';
const once = stripComments(s), twice = stripComments(once);
const idem = once === twice;
console.log(`  ${idem ? 'PASS' : 'FAIL'}  幂等`);
if (!idem) { console.log('        once=' + JSON.stringify(once)); console.log('        twice=' + JSON.stringify(twice)); }
idem ? pass++ : fail++;

console.log(`\n${pass}/${pass + fail} 通过`);
process.exit(fail ? 1 : 0);
