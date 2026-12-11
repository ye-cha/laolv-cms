// 容器内自检：自己 + accountd + 页面内容
const probes = [
  ['self', 'http://127.0.0.1:3400/healthz'],
  ['home', 'http://127.0.0.1:3400/'],
  ['cat', 'http://127.0.0.1:3400/category/program'],
  ['topic', 'http://127.0.0.1:3400/topic/1'],
  ['accountd', 'http://accountd:3200/api/health'],
];

(async () => {
  for (const [name, u] of probes) {
    try {
      const r = await fetch(u, { signal: AbortSignal.timeout(3000) });
      const t = await r.text();
      const marks = [];
      if (name === 'home') {
        marks.push('频道:' + (t.includes('ch-bar') ? 'yes' : 'NO'));
        marks.push('版块:' + (t.includes('程序讨论') ? 'yes' : 'NO'));
        marks.push('行数:' + (t.match(/class="post-row"/g) || []).length);
        marks.push('右栏:' + (t.includes('每日热榜') ? 'yes' : 'NO'));
      }
      if (name === 'topic') {
        marks.push('楼层:' + (t.match(/class="post /g) || []).length);
        marks.push('正文:' + (t.includes('post-body') ? 'yes' : 'NO'));
      }
      console.log(`${name.padEnd(9)} ${r.status} ${t.length}B ${marks.join(' ')}`);
    } catch (e) {
      console.log(`${name.padEnd(9)} FAIL ${e.message}`);
    }
  }
})();
