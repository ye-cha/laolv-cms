/* AUTO-GENERATED from shared/skins.js (7312434b51c8) — 不要直接改这个文件，改 shared/skins.js 后跑 node shared/gen-shell.js */
'use strict';

const SKINS = {
  blog: {
    key: 'blog',
    name: '老吕',
    tagline: '记录老吕茶生活！',
    intro: '写茶，也写程序。长文为主，偶尔短记。',
    icon: 'folder',
    palette: 'laolv',
    home: '/',
    langs: ['zh', 'en'],        // 多语言：只有博客有
    pagesInFoot: true,          // ★ 独立页面自动进页脚（老吕点名的那条）
    searchable: true,           // 参与内容搜索的频道切换
    tagged: true,
    footNote: '写茶，也写程序',
  },

  code: {
    key: 'code',
    name: '源码',
    tagline: '老吕自研程序',
    intro: '四款自研程序：GustWriter 简记、Gust 疾风浏览器、laolvblog 博客系统、laolvforum 论坛系统。',
    icon: 'code',
    palette: 'laolv',
    home: '/',
    nav: [
      { href: '/', label: '首页' },
      { href: '/#apps', label: '装在电脑上' },
      { href: '/#servers', label: '装在服务器上' },
    ],
    searchable: true,
    tagged: true,               // ★ 新加产品标签
    footNote: '四款程序都是自己写的、自己在用的。用着有问题，去论坛说一声。',
    footLinks: [
      { href: 'https://liulanqi.com/gustwriter', label: 'GustWriter' },
      { href: 'https://liulanqi.com/gust', label: 'Gust 浏览器' },
    ],
  },

  bbs: {
    key: 'bbs',
    name: '老吕论坛',
    tagline: '程序讨论社区',
    intro: '聊程序、聊茶、聊做过的东西。有问题在这里问，写完了在这里说一声。',
    icon: 'board',
    palette: 'laolv',
    home: '/',
    nav: [
      { href: '/', label: '首页' },
      { href: '/tags', label: '标签' },
    ],
    searchable: true,
    tagged: true,
    footNote: '发帖前先看一眼社区规则',
    footLinks: [{ href: '/rules', label: '社区规则' }],
  },

  blogs: {
    key: 'blogs',
    name: '博客集',
    tagline: '收录有意思的博客',
    intro: '人工挑选的中文独立博客目录。每个站一句人话简介，标出写什么、怎么写、上次更新。',
    icon: 'book',
    palette: 'laolv',
    home: '/',
    nav: [
      { href: '/', label: '首页' },
      { href: '/browse', label: '按维度找' },
      { href: '/evaluate', label: '博客评测' },
      { href: '/submit', label: '申请收录' },
    ],
    searchable: true,
    tagged: true,
    footNote: '人工挑选，不做批量采集',
    footLinks: [{ href: '/report', label: '巡检周报' }],
  },

  wp: {
    key: 'wp',
    name: 'WordPress 主题',
    tagline: '原创主题，免费下载',
    intro: 'laolv 原创的 WordPress 主题，中文排版按汉字调过，带完整演示。',
    icon: 'pencil',
    palette: 'laolv',
    home: '/',
    nav: [
      { href: '/', label: '主题' },
      { href: '/migrate', label: '搬家工具' },
      { href: '/bloggers', label: '用它的博客' },
    ],
    searchable: true,
    tagged: false,
    footNote: '原创主题 · 带演示与搬家工具',
  },

  tc: {
    key: 'tc',
    name: 'Typecho 主题',
    tagline: '原创主题，免费下载',
    intro: 'laolv 原创的 Typecho 主题，补上官方没有的主题目录。带演示与搬家工具。',
    icon: 'feather',
    palette: 'laolv',
    home: '/',
    nav: [
      { href: '/', label: '主题' },
      { href: '/migrate', label: '搬家工具' },
      { href: '/bloggers', label: '用它的博客' },
    ],
    searchable: true,
    tagged: false,
    footNote: '原创主题 · 带演示与搬家工具',
  },

  stat: {
    key: 'stat',
    name: '老吕统计',
    tagline: '自建的网站统计系统',
    intro: '数据在自己的服务器上。不写 Cookie、不存明文 IP、无第三方追踪。',
    icon: 'chart',
    palette: 'laolv',
    home: '/',
    nav: [],
    searchable: false,          // 不进内容搜索的四档切换（它搜的是自己的站点/页面）
    searchLocal: true,          // 但有站内搜索
    tagged: true,               // ★ 站点标签
    footCols: 3,                // 页脚三栏（产品 / 文档 / 条款）
    footNote: '不写 Cookie · 不存明文 IP · 无第三方追踪',
  },
};

function skinOf(key) {
  return SKINS[key] || {
    key: key || 'unknown', name: '', tagline: '', intro: '',
    icon: 'folder', palette: 'laolv', home: '/', nav: [],
    searchable: false, tagged: false, footNote: '',
  };
}

const SEARCHABLE = Object.keys(SKINS).filter(k => SKINS[k].searchable);

module.exports = { SKINS, skinOf, SEARCHABLE };
