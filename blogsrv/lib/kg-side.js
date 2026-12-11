'use strict';


const SK = require('./side-kit');


const _cnt = new Map();
function memo(key, ttl, fn) {
  const now = Date.now();
  const hit = _cnt.get(key);
  if (hit && now - hit.at < ttl) return hit.v;
  const v = fn();
  _cnt.set(key, { at: now, v });
  return v;
}




function topicCounts(deps) {
  return memo('topic', 10 * 60 * 1000, () => {
    const out = {};
    for (const slug of deps.TOPIC_KEYS) {
      const w = deps.topicWhere(deps.KG_TOPICS[slug]);
      if (!w.sql) { out[slug] = 0; continue; }
      const r = deps.one('SELECT COUNT(*) AS n FROM contents c WHERE ' + deps.POST_C + ' AND (' + w.sql + ')', w.params);
      out[slug] = deps.N(r && r.n);
    }
    return out;
  });
}


function topicLeft(deps, curSlug) {
  const counts = topicCounts(deps);
  const items = deps.TOPIC_KEYS.map(slug => ({
    href: '/topic/' + encodeURIComponent(slug),
    name: deps.KG_TOPICS[slug].title,
    n: counts[slug] || 0,
    on: slug === curSlug,
  })).sort((a, b) => b.n - a.n);

  return SK.card('专题馆',
    SK.list([{ href: '/topic', name: '全部专题', n: deps.TOPIC_KEYS.length, on: !curSlug }].concat(items)),
    { cls: 'side-sec-cat' });
}


function topicRight(deps, slug, rows, total) {
  const t = deps.KG_TOPICS[slug];
  const years = (rows || []).map(r => deps.N(r.pub_y))
    .filter(y => y >= 1830 && y <= 1949);
  const span = years.length ? `${Math.min(...years)}–${Math.max(...years)}` : '—';
  const kw = (t.kw || []).slice(0, 8);

  const blocks = [
    SK.card('本专题',
      SK.stats([
        ['相关史料', (total || rows.length) + ' 条'],
        ['年份跨度', span],
        ['关键词', String(kw.length) + ' 个'],
      ])),
    kw.length ? SK.card('关键词', SK.chips(kw.map(k => ({
      href: '/search?q=' + encodeURIComponent(k), name: k,
    })))) : '',
  ];

  
  const mine = new Set((t.kw || []).map(x => String(x).toLowerCase()));
  const rel = deps.TOPIC_KEYS.filter(k => k !== slug).map(k => {
    const o = deps.KG_TOPICS[k];
    const shared = (o.kw || []).filter(x => mine.has(String(x).toLowerCase())).length;
    const sameTag = (o.tags || []).filter(x => (t.tags || []).includes(x)).length;
    return { k, score: shared * 2 + sameTag * 3 };
  }).sort((a, b) => b.score - a.score).filter(x => x.score > 0).slice(0, 6);

  const others = (rel.length ? rel : deps.TOPIC_KEYS.filter(k => k !== slug).slice(0, 6).map(k => ({ k })))
    .map(x => ({ href: '/topic/' + encodeURIComponent(x.k), name: deps.KG_TOPICS[x.k].title }));
  if (others.length) blocks.push(SK.card('相关专题', SK.list(others)));

  blocks.push(SK.card('继续读', SK.list([
    { href: '/chrono', name: '抗战编年' },
    { href: '/archives', name: '抗战大事件' },
    { href: '/dict', name: '名词词典' },
  ])));

  return blocks.filter(Boolean).join('\n');
}




function dictGroups(deps) {
  return memo('dict', 10 * 60 * 1000, () => {
    const out = [];
    for (const [slug, name, mid] of deps.DICT_CATS) {
      const w = deps.dictWhereClause(mid);
      const r = deps.one('SELECT COUNT(*) AS n FROM contents c WHERE ' + w.sql, w.params);
      const n = deps.N(r && r.n);
      if (n > 0) out.push({ slug, name, count: n });
    }
    out.sort((a, b) => b.count - a.count);
    return out;
  });
}


function dictLeft(deps, curSlug) {
  const groups = dictGroups(deps);
  const total = groups.reduce((a, g) => a + g.count, 0);
  return SK.card('词典门类',
    SK.list([{ href: '/dict', name: '全部门类', n: total, on: !curSlug }].concat(
      groups.map(g => ({
        href: '/dict/' + encodeURIComponent(g.slug),
        name: g.name, n: g.count, on: g.slug === curSlug,
      })))),
    { cls: 'side-sec-cat' });
}


function dictRight(deps, curSlug, keys, count, pages, page) {
  const blocks = [];

  if (keys && keys.length > 6) {
    blocks.push(SK.card('首字索引', SK.chips(keys.map(ch => ({
      href: '#c-' + encodeURIComponent(ch), name: ch,
    })), 'side-chips-char')));
  }

  const cfg = deps.DICT_CATS.find(x => x[0] === curSlug);
  if (cfg) {
    blocks.push(SK.card('本门类', SK.stats([
      ['条目', (count || 0) + ' 条'],
      ['分页', pages > 1 ? `第 ${page || 1} / ${pages} 页` : '单页'],
      ['首字', (keys || []).length + ' 个'],
    ])));
  }

  blocks.push(SK.card('词典说明', SK.note('条目多为简释，只交代「是什么、在哪、属于哪一类」。需要完整叙述请看抗战编年或专题馆。')));

  blocks.push(SK.card('换个读法', SK.list([
    { href: '/chrono', name: '抗战编年' },
    { href: '/topic', name: '专题馆' },
    { href: '/archives', name: '抗战大事件' },
  ])));

  return blocks.filter(Boolean).join('\n');
}


function topicIndexRight(deps) {
  const counts = topicCounts(deps);
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const kwAll = [];
  for (const slug of deps.TOPIC_KEYS) {
    for (const k of (deps.KG_TOPICS[slug].kw || [])) kwAll.push(k);
  }
  const freq = new Map();
  for (const k of kwAll) freq.set(k, (freq.get(k) || 0) + 1);
  const top = [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);

  return [
    SK.card('专题馆', SK.stats([
      ['专题', deps.TOPIC_KEYS.length + ' 个'],
      ['相关史料', total + ' 条'],
      ['平均每专题', Math.round(total / Math.max(1, deps.TOPIC_KEYS.length)) + ' 条'],
    ])),
    top.length ? SK.card('高频关键词', SK.chips(top.map(([k]) => ({
      href: '/search?q=' + encodeURIComponent(k), name: k,
    })))) : '',
    SK.card('换读法', SK.list([
      { href: '/chrono', name: '按年份读编年' },
      { href: '/dict', name: '查名词词典' },
      { href: '/archives', name: '看 83 个里程碑' },
    ])),
  ].filter(Boolean).join('\n');
}

module.exports = { topicLeft, topicRight, topicIndexRight, dictLeft, dictRight, topicCounts, dictGroups };
