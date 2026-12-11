'use strict';


const MD = require('./md');

const BB = require('./kangri-forum-bbs');


function boardList(boards, stats) {
  const st = stats || {};
  return (boards || []).map((b) => ({
    id: BB.num(b.id),
    name: BB.str(b.name) || BB.str(b.name_en) || '未命名',
    slug: BB.str(b.slug),
    threads: BB.num(st[b.id] || b.threads || 0),
  }));
}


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


function toPosts(th, replies) {
  const op = {
    id: BB.num(th.id) * 100000,          
    floor: 1,
    user_name: BB.str(th.user_name || '匿名'),
    body: BB.str(th.content),
    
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
