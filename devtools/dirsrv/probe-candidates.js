'use strict';


const { probe } = require('../../dirsrv/lib/check');


const CANDIDATES = [
  ['阮一峰的网络日志', 'https://www.ruanyifeng.com/blog/'],
  ['酷 壳', 'https://coolshell.cn/'],
  ['廖雪峰的官方网站', 'https://liaoxuefeng.com/'],
  ['王垠的博客', 'https://www.yinwang.org/'],
  ['云风的 BLOG', 'https://blog.codingnow.com/'],
  ['陈硕的博客', 'http://www.chenshuo.com/'],
  ['唐巧的技术博客', 'https://blog.devtang.com/'],
  ['OneV\'s Den', 'https://onevcat.com/'],
  ['张鑫旭的个人主页', 'https://www.zhangxinxu.com/wordpress/'],
  ['科学空间', 'https://kexue.fm/'],
  ['刘未鹏 | Mind Hacks', 'http://mindhacks.cn/'],
  ['李辉的博客', 'https://greyli.com/'],
  ['程序员的喵', 'https://catcoding.me/'],
  ['二丫讲梵', 'https://ops-coffee.cn/'],
  ['土木坛子', 'https://tumutanzi.com/'],
  ['王建硕', 'https://www.wangjianshuo.com/'],
  ['罗磊的独立博客', 'https://luolei.org/'],
  ['胡涂说', 'https://hutusi.com/'],
  ['张铁蕾的博客', 'https://tielei.com/'],
  ['谢益辉', 'https://yihui.org/'],
  ['统计之都', 'https://cosx.org/'],
  ['图拉鼎', 'https://imtx.me/'],
  ['阮一峰周刊', 'https://github.com/ruanyf/weekly'],
  ['陈天的小世界', 'https://www.phppan.com/'],
  ['四火的唠叨', 'https://www.raychase.net/'],

  
  ['DIYgod', 'https://diygod.me/'],
  ['Tony 的博客', 'https://www.ouorz.com/'],
  ['Innei', 'https://innei.in/'],
  ['小胡子哥', 'https://www.barretlee.com/'],
  ['美团技术团队', 'https://tech.meituan.com/'],
  ['王登科', 'https://greatdk.com/'],
  ['张云龙', 'https://fouber.github.io/'],
  ['阳志平', 'https://www.yangzhiping.com/'],
  ['和菜头', 'https://www.hecaitou.com/'],
  ['王小峰', 'https://www.wangxiaofeng.net/'],
  ['李笑来', 'https://lixiaolai.com/'],
  ['王佩', 'https://www.17hao.com/'],
  ['土摩托', 'https://www.immusoul.com/'],
  ['酷 壳（10 秒）', 'https://coolshell.cn/', 10000],
  ['刘未鹏（重试）', 'http://mindhacks.cn/', 8000],
];

const CONC = 6;

(async () => {
  const alive = [];
  const dead = [];
  let i = 0;
  await Promise.all(Array.from({ length: CONC }, async () => {
    while (i < CANDIDATES.length) {
      const [name, url, tmo] = CANDIDATES[i++];
      const r = await probe(url, { timeout: tmo || 5000 });
      const line = `${r.state}\t${r.code}\t${r.ms}ms\t${name}\t${url}${r.note ? '  # ' + r.note : ''}`;
      console.log(line);
      (r.state === 'ok' ? alive : dead).push({ name, url, ...r });
    }
  }));
  console.log(`\n活：${alive.length}  可疑：${alive.filter(a => a.state === 'suspect').length}  死：${dead.length}`);
  console.log('\n可用清单：');
  for (const a of alive) console.log(`  ${a.name}\t${a.url}`);
})();
