'use strict';
/**
 * 示范评论页：把「搭楼」搭到几十层
 *
 * 用途
 *   1. 验收：40 层深度下版式不塌、缩进有上限、手机不横向溢出
 *   2. 给读者看：评论区能回复到什么程度（也方便站长自己熟悉后台审核）
 *   3. 回归：以后改评论样式，先看这一页就能发现塌没塌
 *
 * 可重复执行：每次先删掉旧的示范页与它的评论，再重建（用的是固定 slug）。
 *
 * 为什么直接写库而不是走 submit()：
 *   submit() 有频率限制（1 分钟 3 条）和先审后发，播 80 条会全被拦成 pending。
 *   这里要造的是"已经存在很久的、审核通过的"历史数据，绕过反垃圾是正当的。
 *   但它仍然复用 EXACTLY 表结构，字段一个不少 —— 否则渲染路径会缺字段。
 *
 * 用法：
 *   CONTENT_DB=/app/data/content.db node tools/seed-comment-demo.js
 */

const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DB = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');
const SLUG = 'comment-demo';
const OWNER_UID = Number(process.env.DEMO_OWNER_UID || 1);   // 带 MOD 徽章的那个人

const d = new DatabaseSync(DB);
d.exec('PRAGMA busy_timeout = 4000');

// comment_votes 是"第一次用到才建"的表（user-db 的 ensure 是懒的）。
// 播种脚本直接写库、不走那些函数，所以必须先把表建出来 —— 否则线上第一次播就报 no such table。
try {
  process.env.CONTENT_DB = DB;
  require(path.join(__dirname, '..', 'lib', 'user-db')).ensure();
} catch (e) {
  console.error('建表失败（可以继续，投票会是 0）：', e.message);
}

const pad = n => String(n).padStart(2, '0');
function ts(minAgo) {
  const t = new Date(Date.now() - minAgo * 60000);
  return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())} ${pad(t.getHours())}:${pad(t.getMinutes())}:00`;
}

// ───────── 各种真实 UA（评论区要显示浏览器与系统）─────────
const UA = {
  win: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
  winEdge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0',
  winFF: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  safari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Safari/605.1.15',
  linux: 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1',
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  wechat: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.44 NetType/WIFI',
  harmony: 'Mozilla/5.0 (Linux; Android 12; HarmonyOS; NOH-AN00) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Mobile Safari/537.36',
};
const UA_LIST = Object.values(UA);

/** 一条评论的落库 */
const ins = d.prepare(
  `INSERT INTO comments (content_id, parent_id, author_id, author_name, author_email, author_url,
     ip, agent, body, quote, kind, anchor_kind, anchor_ref, anchor_quote, status, created_at, updated_at)
   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
);
function add(cid, parentId, o) {
  const r = ins.run(
    cid, parentId, o.uid || null, o.name, (o.email || o.name + '@example.com'),
    '', '127.0.0.1', o.agent || UA.win, o.body, null, 'normal', null, null, null,
    'approved', o.at || ts(600), o.at || ts(600)
  );
  return Number(r.lastInsertRowid);
}

// ───────── 清掉旧的示范页 ─────────
const old = d.prepare('SELECT id FROM contents WHERE slug=? AND type=?').get(SLUG, 'page');
if (old) {
  d.prepare('DELETE FROM comments WHERE content_id=?').run(old.id);
  d.prepare("DELETE FROM relationships WHERE content_id=?").run(old.id);
  d.prepare('DELETE FROM contents WHERE id=?').run(old.id);
  console.log('已清理旧示范页', old.id);
}

// ───────── 页面本身 ─────────
const body = `# 评论区演示 · 搭楼

这一页不是文章，是**评论区的样板间**。专门用来看"楼能搭多高、深到几十层之后还看不看得清"。

## 这一页有什么

- 一条主楼下面挂了 **40 层**连续回复，每层都在回上一层（越深越往右缩，缩到上限就不再缩）
- 中间还有几条**岔出去的支线**：第 3 层有人单独回第 2 层，第 12 层有人回第 5 层
- 另外几层互不相干的独立评论，各带一小段讨论
- 浏览器和系统标签取自真实 UA 字符串，不是写死的文字

## 搭楼的几条规矩

1. **缩进有上限**。桌面最多缩 5 级、平板 3 级、手机 2 级。再深的楼层不再往右挪——
   否则 40 层会把正文挤成一条竖线。这时靠昵称后面的「› 回复谁」认路。
2. **每一层都带自己的头像和浏览器信息**，所以不用猜这话是谁在什么设备上说的。
3. **赞同 / 反对**一个浏览器只能各投一票，再点一次是撤票。改票也不需要刷新页面。
4. 回复会通知对方（站内提醒，在「我的 → 通知」里看）。

想试就往下拉，随便找一层点「回复」。演示数据可以随时清掉，不影响真实内容。
`;

const nowStr = ts(0);
const pageRow = d.prepare(
  `INSERT INTO contents (type, status, title, slug, excerpt, description, keywords, content,
     words, content_format, author_id, template, "order", featured, allow_comment, views, password,
     published_at, pub_y, pub_m, created_at, updated_at, deleted_at)
   VALUES ('page','publish',?,?,?,?,?,?,?,'markdown',?,'',0,0,1,0,'',?,?,?,?,?,NULL)`
).run(
  '评论区演示 · 搭楼',
  SLUG,
  '评论区样板间：一条主楼挂了 40 层连续回复，另有支线与独立楼层。',
  '评论区演示，搭楼，楼中楼，嵌套评论',
  '评论区演示',
  body,
  Math.round(body.length / 2),
  OWNER_UID,
  nowStr,
  Number(nowStr.slice(0, 4)), Number(nowStr.slice(5, 7)),
  nowStr, nowStr
);
const CID = Number(pageRow.lastInsertRowid);
console.log('示范页 id =', CID, 'slug =', SLUG);

// ───────── 主楼：一条 40 层的连续对话 ─────────
const NAMES = ['钢笔头', '南香香', '竹下', '阿蛮', '岩韵', '半山', '素心', '老周', '茶鬼', '云水',
  '白露', '松风', '陈四', '青苔', '一盏', '阿罗', '木鱼', '小满', '岚', '薄荷',
  '秋分', '石瓢', '南糯', '易武人', '冰岛客', '昔归', '老曼峨', '刮风寨', '麻黑', '弯弓'];

// 每一层的发言：顺着上一句往下聊，读起来像真的在讨论（不是 lorem ipsum）
const FLOORS = [
  '请教一下：生茶到底放几年才开始出陈味？我这边存了五六年，感觉还是一股青味。',
  '跟存储环境关系比年份大。你那批是纸箱还是紫砂罐？',
  '纸箱，放在书房，夏天开空调。湿度没量过。',
  '那基本能确定是太干了。昆明仓的茶放十年都还青，广东仓三年就转。',
  '太干是不是也没法补救了？总不能往箱子里喷水吧。',
  '可以补，但要慢。放一盆水在同一个房间、别对着茶，让它自己吸。',
  '一盆水大概管多大空间？我书房十二平。',
  '十二平放个脸盆就够了，半个月换一次，别让水发霉。',
  '受教了。那我这批要不要挪到阳台？阳台更潮。',
  '别挪阳台。昼夜温差大，容易返潮过头长白霜。',
  '白霜是不是就废了？我有一饼好像有点白。',
  '先分清是白霜还是白霉。白霜是结晶，闻起来还是茶香；白霉有股土腥味。',
  '怎么分？我拿不准。',
  '拿棉签蘸点酒精擦一小块，白霜会化开还是茶香，白霉会糊成一片还有味。',
  '这方法靠谱吗，会不会伤茶？',
  '只擦一小块、擦完阴干，不影响整饼。嫌麻烦就拍照发上来，大家帮你看。',
  '那我明天拍。另外问一句，五年青是不是也算正常？',
  '正常。昆明仓五年青是常态，别急着下结论。',
  '我一直以为五年就该有樟香了。',
  '樟香是特定仓储和时间叠出来的，不是年份到了自然就有。',
  '那广东仓三年转，是不是太快了？会不会转坏了？',
  '快不等于坏，但要盯着。太潮的仓容易出酸味。',
  '酸味能退吗？',
  '轻微能退，重的基本没救。所以广东仓讲究"潮而不闷"。',
  '怎么做到潮而不闷？',
  '通风要有，但不能穿堂风直吹；离墙离地，留出空气走的路。',
  '离地好办，离墙有点难，我柜子贴着墙。',
  '挪出十公分就行，不用大动。',
  '好，我调整一下。顺便问，生茶和熟茶能放一个柜子吗？',
  '可以，但别贴在一起。熟茶的味会串过去，生茶吃亏。',
  '串味了还能救吗？',
  '短期能，拿出来单独放几个月会散。久了就难。',
  '那我还是分开吧。最后一个问题：要不要拆开纸包透气？',
  '不要。整提存着比单饼稳，纸包是保护层不是包装。',
  '明白了，难怪我那几饼单放的反而更青。',
  '对，单饼失水快。整提再加个纸箱，是最省心的存法。',
  '今天这楼值了，回去就调整。谢谢各位。',
  '客气。存茶这事急不得，两年后再来汇报一次。',
  '那我也把样本记一下：2019 的易武，纸箱整提，昆明，明年开一饼做对照。',
  '做对照记得留一饼别动，不然全拆了就没基准了。',
  '留了，一提七饼，每年开一饼，正好七年。',
];

// 主楼：站长发问（带 MOD）
let parentId = add(CID, null, {
  name: '老吕', uid: OWNER_UID, agent: UA.mac, at: ts(60 * 26),
  body: '开一楼专门聊存茶：生茶放几年才出陈味？我这边昆明仓和广东仓的样本都有，欢迎把各自的经验砸过来。',
});

const chain = [parentId];
FLOORS.forEach((text, i) => {
  const name = NAMES[i % NAMES.length];
  const id = add(CID, parentId, {
    name,
    // 让第 11 层（索引 10）是站长自己接话，MOD 徽章就出现在楼中间
    uid: i === 10 ? OWNER_UID : null,
    agent: UA_LIST[(i * 3) % UA_LIST.length],
    at: ts(60 * 25 - i * 7),
    body: text,
  });
  chain.push(id);
  parentId = id;
});

// ───────── 支线：岔出去回更早的楼层 ─────────
const branches = [
  [2, '南香香', '补一句：紫砂罐适合短期醒茶，长期存还是纸箱稳，罐子太透气。'],
  [4, '岩韵', '广东仓三年转是普遍说法，但我见过回南天没管好直接报废的，别只看年份。'],
  [11, '老周', '白霜那事我吃过亏，擦完一定要阴干，别晒太阳。'],
  [17, '素心', '樟香这个说法我觉得被商家用滥了，喝起来像樟脑丸的不叫樟香。'],
  [26, '竹下', '离墙十公分这条是硬经验，我柜子贴墙那几饼全返潮了。'],
  [33, '阿蛮', '整提存确实更稳，我那提没拆的比单饼好太多。'],
];
for (const [idx, name, text] of branches) {
  if (!chain[idx]) continue;
  add(CID, chain[idx], {
    name, agent: UA_LIST[(idx * 5) % UA_LIST.length],
    at: ts(60 * 20 - idx * 3), body: text,
  });
}

// ───────── 另外几层独立评论（各自带小讨论）─────────
const THREADS = [
  ['南香香', '第一次来，这个评论区能一层层回下去，比平铺的看着清楚。', [
    ['竹下', '深到几十层就不缩进了，靠"回复谁"认路，我试过。'],
    ['南香香', '刚拉到最下面看到了，确实还能跟上。'],
  ]],
  ['茶鬼', '浏览器和设备标签是怎么来的？看着不像手填的。', [
    ['老吕', '读 UA 字符串解析出来的，没拿到的就不显示，不猜。'],
    ['茶鬼', '难怪老评论没有标签。这个处理挺克制。'],
  ]],
  ['小满', '赞同反对能改票吗？手滑点错了。', [
    ['阿罗', '再点一次同一个就撤了，换另一边就是改票。'],
    ['小满', '试了，可以。'],
  ]],
  ['青苔', '手机上缩进只有两级，我觉得是对的，再多正文就没宽度了。', []],
  ['白露', '建议给深楼加个"收起"按钮，40 层翻起来有点长。', [
    ['老吕', '记下了，后面做成可折叠。'],
  ]],
];

let base = 60 * 18;
for (const [name, text, kids] of THREADS) {
  base -= 40;
  const root = add(CID, null, { name, body: text, agent: UA_LIST[base % UA_LIST.length], at: ts(base) });
  let prev = root;
  for (const [kname, ktext] of kids) {
    base -= 6;
    prev = add(CID, prev, { name: kname, body: ktext, agent: UA_LIST[(base + 3) % UA_LIST.length], at: ts(base) });
  }
}

// ───────── 造一些投票，让数字不是一片 0 ─────────
d.prepare('DELETE FROM comment_votes WHERE comment_id IN (SELECT id FROM comments WHERE content_id=?)').run(CID);
const allIds = d.prepare('SELECT id FROM comments WHERE content_id=? ORDER BY id').all(CID).map(r => r.id);
const voteIns = d.prepare('INSERT INTO comment_votes (comment_id, voter, value, created_at) VALUES (?,?,?,?)');
let votes = 0;
allIds.forEach((id, i) => {
  // 越靠前的楼层票越多（真实分布：多数人只读前几层就投票）
  const up = Math.max(0, Math.round(12 * Math.exp(-i / 14)) - (i % 3 === 0 ? 1 : 0));
  for (let k = 0; k < up; k++) {
    voteIns.run(id, 'iDEMO' + i + '-' + k, 1, ts(60 * 10));
    votes++;
  }
  if (i % 7 === 0) { voteIns.run(id, 'iDEMOd' + i, -1, ts(60 * 9)); votes++; }
});

// MOD 徽章：真实场景里由 markMod() 在超管第一次发言时自动写入，
// 这里播的是"历史数据"，所以直接把站长 uid 写进选项。
{
  const t = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const exists = d.prepare("SELECT name FROM options WHERE name='comments.mods'").get();
  if (exists) d.prepare("UPDATE options SET value=?, updated_at=? WHERE name='comments.mods'").run(String(OWNER_UID), t);
  else d.prepare("INSERT INTO options (name,value,autoload,updated_at) VALUES ('comments.mods',?,1,?)").run(String(OWNER_UID), t);
  console.log('comments.mods =', OWNER_UID);
}

const total = d.prepare('SELECT COUNT(*) n FROM comments WHERE content_id=?').get(CID).n;
console.log(`评论 ${total} 条（主楼 ${FLOORS.length + 1} 层链 + ${branches.length} 支线 + ${THREADS.length} 独立楼）`);
console.log(`投票 ${votes} 张`);
console.log(`访问路径：/${SLUG}.html`);
