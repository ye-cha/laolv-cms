'use strict';

/* markdown 渲染（与文章页同一套，别自己再写一个） */
const MD = require('./md');
/**
 * 把 kangri 论坛数据映射成 bbs 视图要的 shape
 * ---------------------------------------------------------------------------
 * 只做数据翻译，不碰 HTML（HTML 在 kangri-forum-bbs.js / bbssrv 视图里）。
 * 字段对照写在每个函数上方；映射错了页面不会报错、只会"少一块"，
 * 所以这里不用魔法默认值，缺什么给什么（空串/0），让缺数据一眼看得出。
 */
const BB = require('./kangri-forum-bbs');

/** kangri 板块 → bbs 的 category（左侧分类卡） */
function boardList(boards, stats) {
  const st = stats || {};
  return (boards || []).map((b) => ({
    id: BB.num(b.id),
    name: BB.str(b.name) || BB.str(b.name_en) || '未命名',
    slug: BB.str(b.slug),
    threads: BB.num(st[b.id] || b.threads || 0),
  }));
}

/** kangri 主题行 → bbs 的 topic */
function toTopic(th, catMap) {
  const cat = (catMap && catMap[BB.num(th.board_id)]) || {};
  return {
    id: BB.num(th.id),
    title: BB.str(th.title),
    cat_id: BB.num(th.board_id),
    cat_slug: BB.str(cat.slug || 'chat'),
    cat_name: BB.str(cat.name || '综合'),
    cat_icon: '',
    user_name: BB.str(th.user_name || (th.user_id ? '用户' + th.user_id : '匿名')),
    replies: BB.num(th.replies),
    views: BB.num(th.views),
    last_user: BB.str(th.last_user || ''),
    created_at: BB.toSec(th.created_at),
    excerpt: BB.plain(th.content, 110),
    pinned: BB.num(th.pinned) === 1,
    digest: BB.num(th.featured) === 1,
    solved: false,
    locked: BB.num(th.locked) === 1,
    approved: true,
  };
}

/** kangri 回复 → bbs 的 post（floor 从 1 开始，1 楼是主题正文） */
function toPosts(th, replies) {
  const op = {
    id: BB.num(th.id) * 100000,          /* 1 楼用主题 id 派生，避免与回复 id 撞 */
    floor: 1,
    user_name: BB.str(th.user_name || '匿名'),
    body: BB.str(th.content),
    /* ★ 必须给 body_html（2026-11-30）：bbs-views 渲染的是 `p.body_html || esc(p.body)`。
       原来这里写成空串，等于**把 markdown 关掉** —— 帖子里的 `## 标题`、`*斜体*`
       原样显示成符号（老吕截图抓到的就是这个）。
       渲染器用 md.render()（与文章页同一套，支持标题/列表/引用/代码块/表格/链接）。 */
    body_html: MD.render(BB.str(th.content)),
    created_at: BB.toSec(th.created_at),
  };
  const rest = (replies || []).map((r, i) => ({
    id: BB.num(r.id),
    floor: i + 2,
    user_name: BB.str(r.user_name || '匿名'),
    body: BB.str(r.content),
    body_html: MD.render(BB.str(r.content)),
    created_at: BB.toSec(r.created_at),
  }));
  return [op, ...rest];
}

module.exports = { boardList, toTopic, toPosts };
