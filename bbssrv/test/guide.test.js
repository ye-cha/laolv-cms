'use strict';

/**
 * 新人引导回归（P0-8，2026-11-25）
 *
 * 跑法：node test/guide.test.js
 *
 * ★ 这一份守的是"别变成骚扰"的三条：
 *   ① 老账号看不到（注册超 7 天）
 *   ② 关过的人看不到，**而且换设备也看不到**（服务端有标记）
 *   ③ 拿不到注册时间时不显示 —— 把老用户当新人冒犯一次，他就觉得这站不懂事
 *
 * ★ 另外守"不做点不通的按钮"：站长没指定自我介绍帖时，卡片里不许出现那个链接。
 *   产品观：用户拿到的东西必须能直接用（见用户级记忆）。
 */

const os = require('os');
const path = require('path');
const fs = require('fs');

const TMP = path.join(os.tmpdir(), 'bbs-guide-test-' + process.pid + '.db');
process.env.BBS_DB = TMP;

const { db } = require('../lib/db');
const G = require('../lib/guide');
const V = require('../views/guide');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✅', name); }
  else { fail++; console.log('  ❌', name, extra === undefined ? '' : '→ ' + JSON.stringify(extra)); }
}
const nowSec = () => Math.floor(Date.now() / 1000);
const DAY = 86400;

console.log('\n【1】谁该看到');
ok('刚注册（1 小时）→ 看得到', G.shouldShow('newbie', nowSec() - 3600) === true);
ok('注册 3 天 → 还看得到', G.shouldShow('newbie', nowSec() - 3 * DAY) === true);
ok('注册 8 天 → 看不到（老账号不该被当新人）', G.shouldShow('olduser', nowSec() - 8 * DAY) === false);
ok('注册 7 天整 → 刚好还在窗口内', G.shouldShow('edge', nowSec() - 7 * DAY + 60) === true);
ok('拿不到注册时间（0）→ 不显示', G.shouldShow('unknown', 0) === false);
ok('游客（空名字）→ 不显示', G.shouldShow('', nowSec()) === false);
ok('用户名两头有空格也认', G.shouldShow('  spaced  ', nowSec() - 3600) === true);

console.log('\n【2】关掉之后');
ok('一开始没关过', G.off('newbie') === false);
ok('setOff 成功', G.setOff('newbie') === true);
ok('关掉后 shouldShow = false', G.shouldShow('newbie', nowSec() - 3600) === false);
ok('off() 读得到', G.off('newbie') === true);
ok('点两次不报错（幂等）', G.setOff('newbie') === true && G.off('newbie') === true);
ok('只有一条记录（不重复插）',
  db.prepare("SELECT COUNT(*) c FROM user_flags WHERE user_name='newbie'").get().c === 1);
ok('只影响自己（别人照常显示）', G.shouldShow('other_newbie', nowSec() - 3600) === true);
ok('大小写不敏感（同一账号换个写法也认）', G.shouldShow('NEWBIE', nowSec() - 3600) === false);
ok('★ 换设备也看不到（标记在服务端，不在浏览器）',
  G.off('newbie') === true && G.shouldShow('newbie', nowSec() - 3600) === false);

console.log('\n【3】自我介绍帖的设置');
ok('默认 0（没设）', G.introTopicId() === 0);
db.prepare("INSERT INTO settings (k,v) VALUES ('intro_topic','23') ON CONFLICT(k) DO UPDATE SET v='23'").run();
ok('设了就返回 23', G.introTopicId() === 23);
db.prepare("UPDATE settings SET v='abc' WHERE k='intro_topic'").run();
ok('填了非数字按 0（不出现那一项）', G.introTopicId() === 0);

console.log('\n【4】卡片内容');
const cats = G.cats(5);
ok('版块最多 5 个', cats.length <= 5, cats.length);
ok('版块带 name 与 slug（能生成链接）', cats.every(c => c.slug && c.name));

const noIntro = V.card({ lang: 'zh', introTopicId: 0, cats: cats });
ok('没设自我介绍帖 → 卡片里没有 /topic/ 链接（不做点不通的按钮）',
  !/href="\/topic\//.test(noIntro), (noIntro.match(/href="\/topic\/\d+/) || [])[0]);
ok('没设时仍然有规则入口', /href="\/rules"/.test(noIntro));
ok('没设时仍然有版块入口', cats.length ? /href="\/category\//.test(noIntro) : true);

const withIntro = V.card({ lang: 'zh', introTopicId: 23, cats: cats });
ok('设了 → 指向该主题并直达回复框', /href="\/topic\/23#reply"/.test(withIntro), withIntro.slice(0, 200));
ok('关闭按钮是 POST 表单（GET 会被预取、会被前进后退重放）',
  /method="post"/.test(withIntro) && /action="\/guide\/off"/.test(withIntro));
ok('关闭按钮有 aria-label', /aria-label="不再显示这个引导"/.test(withIntro));

const emptyCats = V.card({ lang: 'zh', introTopicId: 0, cats: [] });
ok('一个版块都没有时卡片不炸，也不出现空的版块区', !/guide-cats/.test(emptyCats), emptyCats.length);
ok('卡片里没有未转义的用户输入（标题都过 esc）',
  (() => {
    const h = V.card({ lang: 'zh', introTopicId: 0, cats: [{ slug: 'a"b', name: '<script>x</script>', topic_count: 1 }] });
    return !h.includes('<script>x') && h.includes('&lt;script&gt;');
  })());

try { db.close(); } catch (e) {}
for (const f of [TMP, TMP + '-wal', TMP + '-shm']) { try { fs.unlinkSync(f); } catch (e) {} }
console.log('\n' + (fail ? '❌ 失败 ' + fail + ' 条' : '✅ 全部通过') + `（${pass} 通过 / ${fail} 失败）`);
process.exit(fail ? 1 : 0);
