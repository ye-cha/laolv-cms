'use strict';


const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const LOADER = path.join(__dirname, '..', 'lib', 'loader.js');
const code = fs.readFileSync(LOADER, 'utf8').trim();


const LOCKED_SHA256 = process.env.LOADER_RESET_SHA === '1'
  ? null
  : (fs.existsSync(LOADER + '.sha256') ? fs.readFileSync(LOADER + '.sha256', 'utf8').trim() : null);

(() => {
  const sha = crypto.createHash('sha256').update(code).digest('hex');

  
  if (!LOCKED_SHA256) {
    fs.writeFileSync(LOADER + '.sha256', sha);
    console.log(`  ⚿ 首次锁定 loader SHA-256 = ${sha}`);
  } else {
    assert.strictEqual(sha, LOCKED_SHA256,
      `loader 内容被修改!\n  锁定: ${LOCKED_SHA256}\n  当前: ${sha}\n  loader 是永久冻结层, 不允许改。要改必须显式 LOADER_RESET_SHA=1 并同步更新所有接入方 (本产品承诺永不这样做)`);
    console.log(`  ✔ loader 内容冻结校验通过 (${sha.slice(0, 12)}…)`);
  }

  
  const bytes = Buffer.byteLength(code);
  const gz = zlib.gzipSync(Buffer.from(code), { level: 9 }).length;
  assert.ok(bytes <= 400, `loader ${bytes}B 超过 400B 上限`);
  assert.ok(gz <= 280, `loader gzip ${gz}B 超过 280B 上限`);
  console.log(`  ✔ 体积 ${bytes}B / gzip ${gz}B (上限 400 / 280)`);

  
  function run(attrs) {
    const appended = [];
    const doc = {
      currentScript: attrs === null ? null
        : { getAttribute: k => (k in attrs ? attrs[k] : null), src: attrs._src, nonce: attrs._nonce },
      createElement: () => ({}),
      head: { appendChild: n => appended.push(n) }
    };
    let threw = null;
    try { new Function('document', 'URL', 'encodeURIComponent', code)(doc, URL, encodeURIComponent); }
    catch (e) { threw = e; }
    return { appended, threw };
  }
  const base = { 'data-site': 'eb92d72f', _src: 'https://stat.laolv.org/s.js' };

  
  let r = run(base);
  assert.strictEqual(r.threw, null, 'loader 不应抛错');
  assert.strictEqual(r.appended.length, 1, '应注入 1 个脚本');
  assert.strictEqual(r.appended[0].async, 1, '必须是 async');
  assert.strictEqual(r.appended[0].src,
    'https://stat.laolv.org/a.js?s=eb92d72f&o=https%3A%2F%2Fstat.laolv.org', '注入 URL 不符');
  console.log('  ✔ 正常注入 + origin 从自身推导 + async');

  
  r = run({ ...base, _nonce: 'abc123' });
  assert.ok(r.appended[0].src.endsWith('&n=abc123'), 'nonce 未透传');
  console.log('  ✔ CSP nonce 透传');

  
  assert.strictEqual(run({ 'data-site': null, _src: base._src }).appended.length, 0, '缺 data-site 应不注入');
  assert.strictEqual(run(null).appended.length, 0, 'currentScript 为空应不注入');
  console.log('  ✔ 缺 data-site / 无 currentScript 时静默不注入');

  
  r = run({ ...base, _src: 'not a url' });
  assert.strictEqual(r.appended.length, 0);
  assert.strictEqual(r.threw, null, 'src 非法时必须静默');
  console.log('  ✔ src 非法时静默不抛错');

  
  r = run({ ...base, _src: 'http://127.0.0.1:3100/s.js' });
  assert.ok(r.appended[0].src.startsWith('http://127.0.0.1:3100/a.js?'), '未按自身 origin 推导');
  assert.ok(r.appended[0].src.includes('o=http%3A%2F%2F127.0.0.1%3A3100'), 'origin 参数缺失');
  console.log('  ✔ 任意 origin 可用 (不依赖接入方反代)');

  
  assert.ok(!/sendBeacon|fetch|XMLHttpRequest/.test(code), 'loader 不许发请求(发请求是 agent 的事)');
  assert.ok(!/addEventListener/.test(code), 'loader 不许注册监听');
  assert.ok(!/innerHTML|document\.body/.test(code), 'loader 不许碰可见 DOM');
  console.log('  ✔ loader 不含请求/监听/DOM 操作 (零影响承诺)');

  console.log('\n全部通过: 9 项 loader 契约断言');
})();
