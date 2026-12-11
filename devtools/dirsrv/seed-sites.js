'use strict';


const D = require('../../dirsrv/lib/db');

const SEED = [
  
  ['阮一峰的网络日志', 'https://www.ruanyifeng.com/blog/', 'https://www.ruanyifeng.com/blog/atom.xml',
    '中文技术写作影响最广的博客之一。每周五的科技动态周刊，十几年没断过。', 'custom', 'tech', ['技术', '周刊']],
  ['廖雪峰的官方网站', 'https://liaoxuefeng.com/', '',
    'JavaScript、Python、Git 的中文教程。很多人入门时读的第一份教材就是他写的。', 'custom', 'tech', ['教程', 'python']],
  ['唐巧的技术博客', 'https://blog.devtang.com/', 'https://blog.devtang.com/atom.xml',
    '早期 iOS 开发中文博客里影响很大的一份，写技术也写程序员的成长路径。', 'hexo', 'tech', ['ios', '成长']],
  ["OneV's Den", 'https://onevcat.com/', 'https://onevcat.com/feed.xml',
    '王巍的 iOS 开发笔记，Swift、架构、开源库，更新稳定且几乎每篇都有可直接用的东西。', 'hexo', 'tech', ['ios', 'swift']],
  ['谢益辉', 'https://yihui.org/', 'https://yihui.org/index.xml',
    'R 语言与统计可视化，knitr、rmarkdown 的作者。中英双语写，技术细节毫不含糊。', 'hugo', 'tech', ['r语言', '可视化']],
  ['统计之都', 'https://cosx.org/', 'https://cosx.org/feed',
    '中文统计与数据科学社区的老阵地，R 语言、统计方法、数据新闻都有。', 'hugo', 'think', ['统计', '数据']],
  ['胡涂说', 'https://hutusi.com/', 'https://hutusi.com/feed.xml',
    '全栈工程师的技术笔记与读书笔记，技术书评写得很认真，不是摘抄。', 'hugo', 'tech', ['阅读', '全栈']],

  
  ['张鑫旭的个人主页', 'https://www.zhangxinxu.com/wordpress/', 'https://www.zhangxinxu.com/wordpress/feed/',
    '中文圈讲 CSS 最细的人之一。一个属性能写三千字，配可运行的例子。', 'wordpress', 'frontend', ['css', '前端']],
  ['Tony 的博客', 'https://www.ouorz.com/', 'https://www.ouorz.com/atom.xml',
    '从学生时代开始写的前端博客，工程化、构建、部署，也写自己折腾的服务。', 'custom', 'frontend', ['前端', '工程化']],
  ['小胡子哥', 'https://www.barretlee.com/', 'https://www.barretlee.com/rss2.xml',
    '前端与浏览器原理，性能优化与规范，阿里系工程师里写得比较系统的一位。', 'custom', 'frontend', ['前端', '性能']],
  ['张云龙', 'https://fouber.github.io/', 'https://fouber.github.io/atom.xml',
    '前端工程化与构建工具，FIS 的作者，写工具设计背后的取舍。', 'hexo', 'frontend', ['构建', '工具']],

  
  ['云风的 BLOG', 'https://blog.codingnow.com/', 'https://blog.codingnow.com/atom.xml',
    '游戏引擎与 C 语言底层，从网易到简悦。写得慢，但每篇都值得读两遍。', 'custom', 'backend', ['c语言', '游戏']],
  ['陈硕的博客', 'http://www.chenshuo.com/', '',
    'C++ 与多线程网络编程，Muduo 网络库的作者，偏工程细节与设计取舍。', 'custom', 'backend', ['c++', '网络']],
  ['李辉的博客', 'https://greyli.com/', 'https://greyli.com/feed/',
    'Flask 与 Python Web，写教程也写独立开发的日常，中文 Flask 文档的译者。', 'wordpress', 'backend', ['python', 'flask']],
  ['程序员的喵', 'https://catcoding.me/', 'https://catcoding.me/atom.xml',
    '后端与工程实践，分布式、数据库、职业经验，长文为主。', 'hugo', 'backend', ['后端', '分布式']],
  ['二丫讲梵', 'https://ops-coffee.cn/', 'https://ops-coffee.cn/feed',
    '运维与 Linux 排障笔记，条目多、步骤具体，很多是可以直接抄来用的。', 'custom', 'backend', ['运维', 'linux']],
  ['陈天的小世界', 'https://www.phppan.com/', '',
    'PHP 与系统架构，写得实在。PHP 圈里少见的、不追热点的深度内容。', 'custom', 'backend', ['php', '架构']],
  ['四火的唠叨', 'https://www.raychase.net/', 'https://www.raychase.net/feed',
    '分布式系统与 Java，笔记式的技术长文，边界条件写得很清楚。', 'wordpress', 'backend', ['java', '分布式']],
  ['美团技术团队', 'https://tech.meituan.com/', 'https://tech.meituan.com/feed',
    '团队博客里质量靠前的一个。工程实践、方法论、线上问题复盘，都能落到具体做法。', 'custom', 'backend', ['团队博客', '工程']],

  
  ['王垠的博客', 'https://www.yinwang.org/', '',
    '编程语言与计算机教育的长文批评。观点尖锐、争议也大，但值得自己判断一遍。', 'custom', 'think', ['编程语言', '教育']],
  ['阳志平', 'https://www.yangzhiping.com/', 'https://www.yangzhiping.com/feed',
    '认知科学与写作方法，长文为主，讲怎么读、怎么写、怎么建立自己的知识体系。', 'wordpress', 'think', ['认知', '写作']],

  
  ['图拉鼎', 'https://imtx.me/', 'https://imtx.me/feed',
    '独立开发者，做 iOS 应用也写东西。产品决策与生活混着写，读着像朋友的信。', 'wordpress', 'indie', ['独立开发', 'ios']],
  ['Innei', 'https://innei.in/', 'https://innei.in/feed',
    '全栈开发者，喜欢自己搭服务、写开源项目，前端到部署一条龙。', 'custom', 'indie', ['开源', '自建']],
  ['王登科', 'https://greatdk.com/', 'https://greatdk.com/feed',
    '独立开发者与创业者，写产品复盘、增长、以及做砸了的事。', 'custom', 'indie', ['产品', '创业']],

  
  ['土木坛子', 'https://tumutanzi.com/', 'https://tumutanzi.com/feed',
    '旅居欧洲的华人博客，技术、生活、社会观察混着写，十几年没停。', 'wordpress', 'life', ['海外', '随笔']],
  ['王建硕', 'https://www.wangjianshuo.com/', 'https://www.wangjianshuo.com/feed',
    '国内最早的 Blogger 之一，写商业、城市与生活，思路清楚、句子短。', 'wordpress', 'life', ['商业', '城市']],
  ['罗磊的独立博客', 'https://luolei.org/', 'https://luolei.org/feed',
    '前端工程师，写技术也写摄影与旅行。图片配得好，读着不累。', 'wordpress', 'photo', ['摄影', '旅行']],
  ['和菜头', 'https://www.hecaitou.com/', 'https://www.hecaitou.com/feed',
    '中文互联网老写手。随笔、时评、生活琐事，日更，文字有劲。', 'wordpress', 'life', ['随笔', '时评']],
  ['王小峰', 'https://www.wangxiaofeng.net/', 'https://www.wangxiaofeng.net/feed',
    '三联前主笔，写音乐、文化与人。博客时代的名站，现在还在写。', 'wordpress', 'life', ['音乐', '文化']],

  
  ['阮一峰周刊', 'https://github.com/ruanyf/weekly', 'https://github.com/ruanyf/weekly/releases.atom',
    'GitHub 上的科技周刊，每周五更新，前端与工具资讯为主，条目挑得克制。', 'custom', 'tools', ['周刊', '工具']],
];


const HOSTED = new Set(['github.com', 'gitlab.com', 'gitee.com', 'codeberg.org', 'sourcehut.org']);

function normUrl(url) {
  try {
    const u = new URL(url);
    if (HOSTED.has(u.hostname.replace(/^www\./, ''))) {
      return (u.origin + u.pathname.replace(/\/+$/, '')).replace(/\.git$/, '');
    }
    return u.origin;
  } catch (e) {
    return '';
  }
}

function main() {
  const cats = D.cats('blog');
  const catId = {};
  for (const c of cats) catId[c.slug] = c.id;

  let added = 0, skipped = 0;
  for (const [name, url, rss, intro, program, cat, tags] of SEED) {
    const origin = normUrl(url);
    if (!origin) { console.log('× bad url', url); continue; }
    const exists = D.db.prepare('SELECT id FROM sites WHERE url = ?').get(origin);
    if (exists) {
      
      D.db.prepare(`UPDATE sites SET rss = CASE WHEN rss = '' THEN ? ELSE rss END,
                    category_id = CASE WHEN category_id = 0 THEN ? ELSE category_id END
                    WHERE id = ?`).run(rss || '', catId[cat] || 0, exists.id);
      skipped += 1;
      continue;
    }

    const slug = D.uniqueSlug(slugFromUrl(origin, name));
    const info = D.db.prepare(`
      INSERT INTO sites (slug, name, url, rss, intro, program, category_id, status, created_at, reviewed_at, reviewed_by)
      VALUES (?,?,?,?,?,?,?,'approved',?,?,'seed')`)
      .run(slug, name, origin, rss || '', intro.slice(0, 240), program || 'unknown',
        catId[cat] || 0, D.now(), D.now());
    const id = Number(info.lastInsertRowid);
    if (tags && tags.length) D.setSiteTags(id, tags);
    added += 1;
  }

  D.recountTags();
  const st = D.stats();
  console.log(`种子：新增 ${added}，跳过 ${skipped}；库内已收录 ${st.approved} 个站、${st.tags} 个标签`);
}


function slugFromUrl(origin, name) {
  try {
    const h = new URL(origin).hostname.replace(/^www\./, '').toLowerCase();
    const parts = h.split('.');
    const COMMON = new Set(['github', 'gitlab', 'netlify', 'vercel', 'pages', 'blogspot', 'wordpress', 'neocities']);
    let base = parts.length >= 2 ? parts[parts.length - 2] : parts[0];
    if (COMMON.has(base) && parts.length >= 3) base = parts[parts.length - 3];
    return D.slugify(base || 'blog');
  } catch (e) {
    return D.slugify(name);
  }
}

if (require.main === module) main();
module.exports = { SEED, main, normUrl, HOSTED };
