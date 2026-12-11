'use strict';
/**
 * M6 私信回归：会话隔离 / 未读 / 软删 / 摘要
 *
 * 跑法：node test/pm.test.js
 * 独立临时库（BBS_DB 指到系统临时目录），绝不碰 data/bbs.db。
 * 必须在 require pm 之前设好 BBS_DB —— db.js 一 require 就建连接。
 *
 * 这里守的四条线，任何一条破了都是"线上能被用户看见"的错：
 *   1. 我删掉会话 ≠ 对方也删掉（一封没读的私信不能因为对方整理列表而消失）
 *   2. A↔B 的会话，C 看列表/看会话都拿不到
 *   3. 已读只清"对方发给我的"，不清"我发出去的"
 *   4. 跨服务的摘要（用户中心用）不含正文
 */
const os = require('os');
const path = require('path');
const fs = require('fs');

const TMP = path.join(os.tmpdir(), 'bbs-pm-test-' + process.pid + '.db');
process.env.BBS_DB = TMP;

const PM = require('../lib/pm');
const { db } = require('../lib/db');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✅', name); }
  else { fail++; console.log('  ❌', name, extra === undefined ? '' : '→ ' + JSON.stringify(extra)); }
}
function eq(name, got, want) { ok(name, JSON.stringify(got) === JSON.stringify(want), { got, want }); }

const send = (from, to, body) => PM.send({ from, to, body });

console.log('\n【1】发送前的校验');
ok('不能发给自己', send('laolv', 'laolv', 'hi').err === 'self');
ok('大小写不同也还是自己', send('laolv', 'LAOLV', 'hi').err === 'self');
ok('空正文拒绝', send('laolv', 'nodefan', '   ').err === 'body');
ok('超长拒绝', send('laolv', 'nodefan', 'x'.repeat(PM.MAX_LEN + 1)).err === 'long');
ok('名字带空格拒绝', send('laolv', 'a b', 'hi').err === 'name');
ok('名字带斜杠拒绝（URL 会被打断）', send('laolv', 'a/b', 'hi').err === 'name');
ok('正常发送成功', send('laolv', 'nodefan', '第一条').ok === true);

console.log('\n【2】未读只算收件人');
ok('nodefan 未读 = 1', PM.unread('nodefan') === 1, PM.unread('nodefan'));
ok('发件人自己没有未读', PM.unread('laolv') === 0, PM.unread('laolv'));
ok('大小写不敏感', PM.unread('NODEFAN') === 1);
ok('按 peer 统计只给对方', JSON.stringify(PM.unreadByPeer('nodefan')) === JSON.stringify({ laolv: 1 }),
  PM.unreadByPeer('nodefan'));

console.log('\n【3】会话列表');
send('nodefan', 'laolv', '收到，我看看');
let t1 = PM.threads('laolv', 10);
ok('laolv 有一个会话', t1.length === 1, t1.length);
ok('会话的对方是 nodefan', t1[0] && t1[0].peer === 'nodefan', t1[0] && t1[0].peer);
// 此刻最后一条是 nodefan 发来的 → laolv 视角 mine=false、未读 1
ok('最后一条是对方发的（mine=false）', t1[0] && t1[0].mine === false);
ok('对方发的最后一条算我未读', t1[0] && t1[0].unread === 1, t1[0] && t1[0].unread);
let t2 = PM.threads('nodefan', 10);
ok('nodefan 视角最后一条是自己发的', t2[0] && t2[0].mine === true);
// 反过来：自己最后发了一条，但对方之前发的那条依然没读 → 未读仍是 1（不能归零）
ok('自己最后发言不影响未读计数', t2[0] && t2[0].unread === 1, t2[0] && t2[0].unread);

console.log('\n【4】会话内容与隔离');
send('laolv', 'nodefan', '好');
const th = PM.thread('nodefan', 'laolv', 50);
eq('会话按时间正序', th.map(m => m.body), ['第一条', '收到，我看看', '好']);
ok('第三方看不到这段对话', PM.thread('nginxer', 'laolv', 50).length === 0);
ok('第三方列表里没有别人的会话', PM.threads('nginxer', 10).length === 0);
ok('第三方未读为 0', PM.unread('nginxer') === 0);
ok('把 peer 反过来查是同一段对话', PM.thread('laolv', 'nodefan', 50).length === 3);

console.log('\n【5】已读');
const n0 = PM.unread('nodefan');
ok('清之前有未读', n0 >= 1, n0);
const cleared = PM.markRead('nodefan', 'laolv');
ok('清掉 2 条（第一条 + 第三条）', cleared === 2, cleared);
ok('清完未读归零', PM.unread('nodefan') === 0);
ok('再清一次是 0（幂等）', PM.markRead('nodefan', 'laolv') === 0);

console.log('\n【6】软删：我删我的，对方不受影响');
const hid = PM.hide('nodefan', 'laolv');
ok('删掉 3 条', hid === 3, hid);
ok('nodefan 列表空了', PM.threads('nodefan', 10).length === 0);
ok('nodefan 会话读不到内容', PM.thread('nodefan', 'laolv', 50).length === 0);
ok('laolv 那边仍在（3 条）', PM.thread('laolv', 'nodefan', 50).length === 3);
ok('laolv 列表还有这个会话', PM.threads('laolv', 10).length === 1);

console.log('\n【7】对方再发一条，会话回到我的列表');
send('laolv', 'nodefan', '在吗');
const back = PM.threads('nodefan', 10);
ok('会话重现', back.length === 1, back.length);
ok('只看得见新来的那条', PM.thread('nodefan', 'laolv', 50).map(m => m.body).join('|') === '在吗',
  PM.thread('nodefan', 'laolv', 50).map(m => m.body));
ok('未读 = 1', PM.unread('nodefan') === 1, PM.unread('nodefan'));

console.log('\n【8】会话排序：最近说话的在前');
send('nginxer', 'laolv', '另一个会话');
const order = PM.threads('laolv', 10).map(x => x.peer);
eq('laolv 的会话顺序', order, ['nginxer', 'nodefan']);

console.log('\n【8b】自己最后发言，不能把别人的未读抹成 0');
PM.markRead('laolv', 'nginxer');           // 把【8】那条清掉，从 0 开始数
send('nginxer', 'laolv', '未读一');
send('nginxer', 'laolv', '未读二');
send('laolv', 'nginxer', '我回一句');
const tn = PM.threads('laolv', 10).find(x => x.peer === 'nginxer');
ok('最后一条是我发的（mine=true）', tn && tn.mine === true);
ok('未读仍是 2（关键：不能按"最后一条是谁发的"归零）', tn && tn.unread === 2, tn && tn.unread);

console.log('\n【9】给用户中心的摘要');
const sum = PM.summaryFor('laolv', 8);
ok('有未读字段', typeof sum.unread === 'number');
ok('会话不带正文', sum.threads.every(x => x.body === undefined), sum.threads[0]);
ok('会话带 peer/at/unread', sum.threads.every(x => typeof x.peer === 'string' && typeof x.at === 'number' && typeof x.unread === 'number'));
ok('陌生人摘要为空', PM.summaryFor('nobody-here', 8).threads.length === 0);

console.log('\n【10】脏数据不炸');
ok('空名字返回 0', PM.unread('') === 0);
ok('空名字列表为空', PM.threads('', 10).length === 0);
ok('空名字发送失败', send('', 'laolv', 'x').err === 'login');
ok('超长 peer 名不合法', PM.validName('x'.repeat(41)) === false);

console.log('\n' + (fail ? '❌ 失败 ' + fail + ' 条' : '✅ 全部通过') + `（${pass} 通过 / ${fail} 失败）`);

try { db.close(); } catch (e) {}
for (const f of [TMP, TMP + '-wal', TMP + '-shm']) {
  try { fs.unlinkSync(f); } catch (e) {}
}
process.exit(fail ? 1 : 0);
