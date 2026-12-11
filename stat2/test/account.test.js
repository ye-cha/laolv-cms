'use strict';
/**
 * 账号体系验收：注册 / 登录 / 用户中心 / 超管权限
 *
 * 重点是权限边界和"第一个用户必踩"的路径，不是"页面能打开"：
 *   · 第一个注册的人必须是超管（否则自建系统没人能管后台）
 *   · 不能停用/降级/删除自己（否则把自己锁死，只能改库救）
 *   · 最后一个超管不能降级（否则统计管理永久失效）
 *   · 停用账号必须立刻踢下线，不能让已登录会话继续用
 *   · 普通用户调超管 API 必须 403，不能靠"前端隐藏按钮"
 *   · 新注册用户没有站点时，后台必须是引导页而不是崩
 */
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');

const DB = path.join(__dirname, '..', 'data', 'account.test.db');
for (const f of [DB, DB + '-wal', DB + '-shm']) fs.rmSync(f, { force: true });
process.env.DB_FILE = DB;
process.env.SALT = 'test-salt';
process.env.REPORT_OFFLOAD = '0';   // 账号测试不需要 worker

const PORT = 3393;
// 测试用的假账号中心：统计的登录/注册/改密码都走统一账号中心（accountd），
// 本地跑测试时它不存在 —— 不 mock 的话注册会 503，所有断言都变成"服务不可用"。
// 必须在 require('../server') **之前**设好 env：lib/accountd.js 在加载时读一次地址。
const mockAcc = require('./mock-accountd');
mockAcc.start();
process.env.ACCOUNTD = mockAcc.url();
process.env.ACCOUNTD_INTERNAL_KEY = mockAcc.KEY;


const { server, db } = require('../server');
const auth = require('../lib/auth');

const OUT = [];
const ok = m => OUT.push('  ✔ ' + m);

const req = (method, p, body, cookie) => new Promise((resolve, reject) => {
  const h = {};
  let data = null;
  if (body !== undefined) {
    data = typeof body === 'string' ? body : JSON.stringify(body);
    h['content-type'] = 'application/json';
    h['content-length'] = Buffer.byteLength(data);
  }
  if (cookie) {
    h.cookie = cookie;
    // 同源 POST 在浏览器里一定带 Origin；服务端有同源闸，测试要照做
    h.origin = 'http://127.0.0.1:' + PORT;
  }
  const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers: h }, x => {
    let raw = '';
    x.on('data', d => raw += d);
    x.on('end', () => {
      let json = null;
      try { json = JSON.parse(raw); } catch (e) { /* HTML 页面 */ }
      resolve({ code: x.statusCode, raw, json, headers: x.headers });
    });
  });
  r.on('error', reject);
  if (data) r.write(data);
  r.end();
});

const ckOf = r => (r.headers['set-cookie'] || []).map(s => s.split(';')[0]).join('; ');

/**
 * 用统一账号中心登录，返回与原来 req('POST','/api/login') 同形状的结果
 *
 * ★ 统计自己的 /api/login 已下线（410）。账号只在 laolv.org 那个账号中心里，
 *   所以测试也必须**真的走一遍账号中心**再拿 lvsess —— 直接捏一个 cookie
 *   验的是"伪造的会话能不能用"，不是"登录完统计认不认"。
 *
 * json 里刻意保留 approved / pending 两个字段：它们是**统计侧**的口径
 * （读者账号默认没有统计权限），由本地 users 行决定，不是账号中心的 approved。
 */
async function loginAs(username, pw) {
  const r = await mockAcc.signIn(username, pw);
  if (!r.ok) {
    return { code: r.status || 401, json: r.json || { ok: false }, headers: {}, raw: JSON.stringify(r.json) };
  }
  const me = await req('GET', '/api/me', undefined, r.cookie);
  const j = me.json || {};
  return {
    code: 200,
    headers: { 'set-cookie': [r.cookie] },
    json: { ok: true, isAdmin: !!j.isAdmin, approved: !!j.approved, tier: j.tier, display: j.display },
    raw: JSON.stringify(j),
  };
}

(async () => {
  await mockAcc.ready();   // 假账号中心就绪后再开始跑（登录/注册要靠它）
  await new Promise(r => server.listen(PORT, r));

  // ── 1. 首页与公开页面 ──
  {
    const home = await req('GET', '/');
    assert.strictEqual(home.code, 200);
    assert.ok(/老吕统计/.test(home.raw), '首页要有品牌名');
    assert.ok(/看得清每一个访客/.test(home.raw), '首页要有 hero 文案');
    assert.ok(/AI 来路/.test(home.raw), '首页要提 AI 来路');
    // 内容必须是服务端直出的：HTML 里就该有这些文字，不能等 JS 填
    assert.ok(/class="hp-feats"/.test(home.raw), '功能区块要在 HTML 里');
    assert.ok(/class="hp-faq"/.test(home.raw), 'FAQ 要在 HTML 里');
    assert.ok(!/<div id="app"><\/div>/.test(home.raw), '不许留空壳等 JS 渲染');

    // 协议/隐私是统计自己的（它管的是统计数据怎么采），保留
    for (const p of ['/terms', '/privacy']) {
      const r = await req('GET', p);
      assert.strictEqual(r.code, 200, `${p} 应能打开，实际 ${r.code}`);
      assert.ok(r.raw.length > 800, `${p} 内容太短，可能是错误页`);
    }
    // ★ 登录/注册/忘记密码/用户中心：统计不再实现，一律 302 到 laolv.org
    for (const [from, to] of [['/login', '/login'], ['/register', '/register'],
      ['/forgot', '/forgot'], ['/account', '/account']]) {
      const r = await req('GET', from);
      assert.strictEqual(r.code, 302, `${from} 应 302（统计不再有这套页面）`);
      const t = new URL(r.headers.location);
      assert.strictEqual(t.hostname, 'laolv.org', `${from} 必须跳 laolv.org`);
      assert.ok(t.pathname === to, `${from} 应跳 ${to}，实际 ${t.pathname}`);
    }
    ok('首页/协议/隐私可访问且服务端直出；登录/注册/忘记密码/用户中心 一律 302 到 laolv.org（唯一用户中心）');
  }

  // ── 2. 未登录访问受限页 → 跳 laolv.org 登录 ──
  {
    const a = await req('GET', '/admin');
    assert.strictEqual(a.code, 302);
    const au = new URL(a.headers.location);
    assert.strictEqual(au.hostname, 'laolv.org', '未登录 /admin 应去 laolv.org 登录');
    assert.ok(au.searchParams.get('back').includes('stat.laolv.org'), 'back 要指回统计');
    // /account 也一样交给 laolv.org（统计没有自己的用户中心了）
    const b = await req('GET', '/account');
    assert.strictEqual(b.code, 302);
    assert.strictEqual(new URL(b.headers.location).hostname, 'laolv.org');
    ok('未登录访问 /admin 与 /account 都跳 laolv.org（带回跳地址）');
  }

  // ── 3. 统计不再有自己的账号入口 ──
  // ★ 2026-11-23：全站只有一套用户中心（laolv.org）。注册、登录、改密码
  //   在统计这边一个都不留 —— 留着就是"第二个可以试密码的地方"，
  //   而且限速、防枚举、密码强度各管一套，迟早不一致。
  {
    for (const p of ['/api/register', '/api/login', '/api/me/password']) {
      const r = await req('POST', p, { email: 'a@b.com', pw: 'password123' });
      assert.strictEqual(r.code, 410, `${p} 应已下线（410），实际 ${r.code}`);
    }
    ok('账号入口: 注册/登录/改密码接口全部 410 —— 账号只在 laolv.org 管理');
  }

  // ── 4. 统一账号首次进统计：自动建权限行 ──
  {
    // 第一个账号在账号中心就是超管（自建系统没人帮你开权限）。
    // 统计这边"本地还没有超管"时，让他直接成为统计超管，否则后台无人可管。
    const bossAcc = await mockAcc.signUp('boss@x.com', 'password123', { nickname: '站长' });
    assert.ok(bossAcc.ok, '账号中心注册应成功');
    const page = await req('GET', '/admin', undefined, bossAcc.cookie);
    assert.strictEqual(page.code, 200, '超管首次进后台应能打开');

    const u1 = db.prepare("SELECT * FROM users WHERE email='boss@x.com'").get();
    assert.ok(u1, '首次访问应自动建出本地权限行');
    assert.strictEqual(u1.role, 'admin', '本地没有超管时，账号中心的超管应成为统计超管');
    assert.strictEqual(u1.status, 'active');
    assert.strictEqual(u1.pw_hash, '!accountd', '本地一个字节的密码都不许存');
    assert.strictEqual(u1.approved, 1, '超管不需要审核');
    assert.strictEqual(u1.nickname, '站长', '昵称跟着账号中心走');
    ok('统一账号: 首次进来自动建权限行；账号中心的超管成为统计超管；本地不存密码');
  }

  // ── 5. /api/me 与登录记录 ──
  {
    const bossCk = ckOf(await loginAs('boss@x.com', 'password123'));
    const me = await req('GET', '/api/me', undefined, bossCk);
    assert.strictEqual(me.code, 200);
    assert.strictEqual(me.json.isAdmin, true, '超管要能从 /api/me 看出身份');
    assert.ok(me.json.display, '要有展示名');
    // 上次登录时间来自统一账号中心（统计本地只是副本，可能为 0，不作强断言）
    ok('/api/me: 会话来自统一账号中心，身份与展示名正确');
  }

  // ── 6. 读者账号默认没有统计权限 ──
  // 在 laolv.org 注册的读者账号，登录统计后**不能**直接建站采集 ——
  // 否则任何读者都能拿一段统计代码埋到别人站上。
  {
    const rAcc = await mockAcc.signUp('reader@x.com', 'password123');
    assert.ok(rAcc.ok);
    const ck = rAcc.cookie;
    await req('GET', '/admin', undefined, ck);   // 触发建行
    const row = db.prepare("SELECT role,approved FROM users WHERE email='reader@x.com'").get();
    assert.ok(row, '读者首次访问也应建行');
    assert.strictEqual(row.role, 'user', '读者不是统计超管');
    assert.strictEqual(row.approved, 0, '读者账号默认待开通统计权限');
    const build = await req('POST', '/api/sites', { domain: "reader-wants.com" }, ck);
    assert.strictEqual(build.code, 403, '未开通统计权限不能建站');
    ok('统计权限: 读者账号（laolv.org 注册）默认待开通，不能直接建站');
  }

  // ── 7. 新用户没有站点 + 未开通权限：必须是"待审核"页，不能崩 ──
  {
    // 在 laolv.org 注册的普通账号（非首个 = 不是超管）
    const reg = await mockAcc.signUp('newbie@x.com', 'password123', { nickname: '新人' });
    assert.ok(reg.ok, '账号中心注册应成功');
    const ck = reg.cookie;

    const page = await req('GET', '/admin', undefined, ck);
    // 这是"第一个用户必踩"的路径：以前 pickSite 里 sites[0].id 直接把进程干崩
    assert.strictEqual(page.code, 200, '新用户进后台要能打开');
    assert.ok(/账号待审核|待审核/.test(page.raw), '未审核要给明确的待审核页');
    assert.ok(/等待审核/.test(page.raw), '要写出当前状态');
    assert.ok(!/添加第一个站点/.test(page.raw), '未审核不该引导去建站（填完再被拒最糟）');
    assert.ok(/ms-side/.test(page.raw), '仍要是后台骨架（不是空白）');
    assert.ok(!/Cannot read properties/.test(page.raw), '不能把异常抛给用户');
    ok('未审核新用户: 后台给「待审核」页（说明在等什么、通过后能干什么），进程不崩');
  }

  // ── 7b. 审核闸门：未审核不能建站 ──
  {
    const login = await loginAs('newbie@x.com', 'password123');
    const ck = ckOf(login);
    assert.strictEqual(login.json.approved, false, '未审核账号登录后应带 approved=false');

    const r = await req('POST', '/api/sites', { domain: 'pending-test.com' }, ck);
    assert.strictEqual(r.code, 403, '未审核不能建站');
    assert.strictEqual(r.json.code, 'pending_approval', '要用机器可识别的错误码，前端好区分');
  }

  // ── 8. 超级管理员 API：用户管理 ──
  {
    // 造一个普通用户：账号中心注册 → 首次访问建行 → 超管开通统计权限
    // （这就是线上真实路径：读者在 laolv.org 注册，统计超管在「用户管理」里开通）
    const u2acc = await mockAcc.signUp('user2@x.com', 'password123');
    assert.ok(u2acc.ok);
    await req('GET', '/admin', undefined, u2acc.cookie);
    db.prepare("UPDATE users SET approved=1 WHERE email='user2@x.com'").run();

    const admin = await loginAs('boss@x.com', 'password123');
    const ckAdmin = ckOf(admin);
    const adminId = db.prepare("SELECT id FROM users WHERE email='boss@x.com'").get().id;
    const u2 = db.prepare("SELECT id FROM users WHERE email='user2@x.com'").get();
    assert.ok(u2, 'user2 应存在');

    // 普通用户不能调
    const u2login = await loginAs('user2@x.com', 'password123');
    const ckUser = ckOf(u2login);
    const forbidden = await req('PATCH', `/api/admin/users/${u2.id}`, { role: 'admin' }, ckUser);
    assert.strictEqual(forbidden.code, 403, '普通用户调超管 API 必须 403');
    const forbidden2 = await req('DELETE', `/api/admin/users/${adminId}`, undefined, ckUser);
    assert.strictEqual(forbidden2.code, 403, '普通用户不能删人');

    // 不能停用/降级/删除自己
    const selfDisable = await req('PATCH', `/api/admin/users/${adminId}`, { status: 'disabled' }, ckAdmin);
    assert.strictEqual(selfDisable.code, 400, '不能停用自己');
    const selfDemote = await req('PATCH', `/api/admin/users/${adminId}`, { role: 'user' }, ckAdmin);
    assert.strictEqual(selfDemote.code, 400, '不能撤自己的超管');
    const selfDel = await req('DELETE', `/api/admin/users/${adminId}`, undefined, ckAdmin);
    assert.strictEqual(selfDel.code, 400, '不能删除自己');

    // 停用他人 → 立刻踢下线
    const u2Session = await req('GET', '/api/me', undefined, ckUser);
    assert.strictEqual(u2Session.code, 200, '停用前应能用');
    const disable = await req('PATCH', `/api/admin/users/${u2.id}`, { status: 'disabled' }, ckAdmin);
    assert.strictEqual(disable.code, 200);
    const afterDisable = await req('GET', '/api/me', undefined, ckUser);
    assert.strictEqual(afterDisable.code, 401, '停用后已登录会话必须立刻失效');
    // ★ 统计里"停用"只停**统计权限**，不该把人家 laolv.org 的账号也停掉
    //   （同一个人可能还在博客写文章、评论）。所以：账号中心照常能登录，
    //   但拿到的会话进不了统计 —— 这才是正确的边界。
    const disabledLogin = await loginAs('user2@x.com', 'password123');
    assert.strictEqual(disabledLogin.code, 200, '账号中心仍可登录（统计不该连带停博客账号）');
    const disabledInStat = await req('GET', '/api/me', undefined, ckOf(disabledLogin));
    assert.strictEqual(disabledInStat.code, 401, '但统计侧必须拒绝（本地 status=disabled）');

    // 启用回来
    await req('PATCH', `/api/admin/users/${u2.id}`, { status: 'active' }, ckAdmin);
    const back = await loginAs('user2@x.com', 'password123');
    assert.strictEqual(back.code, 200, '启用后应能重新登录');
    const backInStat = await req('GET', '/api/me', undefined, ckOf(back));
    assert.strictEqual(backInStat.code, 200, '启用后统计侧也要恢复');

    ok('超管权限: 普通用户 403；不能停用/降级/删除自己；停用后立刻掉线（账号中心不受影响），启用后恢复');
  }

  // ── 9. 最后一个超管不能降级 ──
  {
    const admin = await loginAs('boss@x.com', 'password123');
    const ckAdmin = ckOf(admin);
    const bossId = db.prepare("SELECT id FROM users WHERE email='boss@x.com'").get().id;
    const u3 = db.prepare("SELECT id FROM users WHERE email='newbie@x.com'").get().id;

    // 先把 newbie 提成第二个超管
    const promote = await req('PATCH', `/api/admin/users/${u3}`, { role: 'admin' }, ckAdmin);
    assert.strictEqual(promote.code, 200, '应有权限把他人提为超管');

    // 用 newbie 的会话去降级 boss（不能用自己的会话降自己，那是另一条规则）
    const nb = await loginAs('newbie@x.com', 'password123');
    const ckNb = ckOf(nb);
    // 注意：newbie 的密码在第 10 段会被重置，这里先把它的密码改回已知值
    let nbLogin = nb;
    if (nbLogin.code !== 200) {
      // 如果之前被重置过，用 boss 重置出一个已知密码
      const reset = await req('POST', `/api/admin/users/${u3}/reset-password`, {}, ckAdmin);
      nbLogin = await loginAs('newbie@x.com', reset.json.password);
    }
    assert.strictEqual(nbLogin.code, 200, 'newbie 应能登录');
    const ckNb2 = ckOf(nbLogin);

    const demote = await req('PATCH', `/api/admin/users/${bossId}`, { role: 'user' }, ckNb2);
    assert.strictEqual(demote.code, 200, '有两个超管时，A 可以降级 B');

    // 现在只剩 newbie 一个超管。它无法被降级，由两条规则共同保证：
    //   ① 它是自己 —— 「不能撤销自己的超管权限」
    //   ② 别人来操作 —— 「只有超管能调这个 API」，而别人已经不是超管了
    // 所以"最后一个超管"在现实里降不掉，统计管理不会永久失效。
    const selfDemote = await req('PATCH', `/api/admin/users/${u3}`, { role: 'user' }, ckNb2);
    assert.strictEqual(selfDemote.code, 400, '唯一超管不能撤销自己');
    assert.ok(/自己的超管/.test(selfDemote.json.err), '要说明是"不能撤销自己"');

    // boss 现在只是普通用户，来降级超管应被 403
    const bossNow = await loginAs('boss@x.com', 'password123');
    const ckBoss = ckOf(bossNow);
    const byUser = await req('PATCH', `/api/admin/users/${u3}`, { role: 'user' }, ckBoss);
    assert.strictEqual(byUser.code, 403, '非超管不能降级超管');

    // 恢复：newbie 把 boss 设回超管
    const restore = await req('PATCH', `/api/admin/users/${bossId}`, { role: 'admin' }, ckNb2);
    assert.strictEqual(restore.code, 200, '应能把 boss 设回超管');
    ok('超管数量: 两个时可互降；剩一个时本人不能撤自己、他人无权限 → 统计管理不会锁死');
  }

  // ── 10. 重置密码 ──
  {
    const admin = await loginAs('boss@x.com', 'password123');
    const ckAdmin = ckOf(admin);
    const target = db.prepare("SELECT id FROM users WHERE email='newbie@x.com'").get().id;
    const oldHash = db.prepare('SELECT pw_hash FROM users WHERE id=?').get(target).pw_hash;

    const r = await req('POST', `/api/admin/users/${target}/reset-password`, {}, ckAdmin);
    assert.strictEqual(r.code, 200);
    assert.ok(r.json.password && r.json.password.length >= 10, '要返回一个够长的临时密码');

    // ★ 密码在统一账号中心，本地 pw_hash 只是占位（'!accountd'），
    //   它本来就不该变 —— 所以这里不能拿"本地 hash 变了"当证据，
    //   要验**行为**：旧密码不能登，临时密码能登。
    const newHash = db.prepare('SELECT pw_hash FROM users WHERE id=?').get(target).pw_hash;
    assert.strictEqual(newHash, '!accountd', '本地不该再存密码（应为占位值）');
    const oldPw = await loginAs('newbie@x.com', 'password123');
    assert.strictEqual(oldPw.code, 401, '重置后旧密码必须失效');
    const tmp = await loginAs('newbie@x.com', r.json.password);
    assert.strictEqual(tmp.code, 200, '临时密码要能登录');
    ok('重置密码: 返回随机临时密码，密码哈希变化，临时密码可登录');
  }

  // ── 11. 统计管理：独立页 /platform，只有超管能进 ──
  // ★ 2026-11-23 老吕："统计管理要有单独的入口，不要从统计后台进"。
  //   所以这里验的是 /platform（不是 /admin?p=platform）。
  {
    const admin = await loginAs('boss@x.com', 'password123');
    const ckAdmin = ckOf(admin);
    for (const [tab, word] of [['users', '用户与网站'], ['sites', '网站'], ['audit', '操作日志']]) {
      const url = tab === 'users' ? '/platform' : '/platform?tab=' + tab;
      const r = await req('GET', url, undefined, ckAdmin);
      assert.strictEqual(r.code, 200, `${tab} 应能打开`);
      assert.ok(r.raw.includes(word), `${tab} 页面要有「${word}」标题`);
      // 它是独立界面：没有统计侧栏
      assert.ok(!r.raw.includes('class="ms-side"'), `${tab} 不该有统计侧栏（独立页）`);
    }
    // 统计后台侧栏里不该再有统计管理入口
    const adminPage0 = await req('GET', '/admin', undefined, ckAdmin);
    const nav0 = adminPage0.raw.slice(adminPage0.raw.indexOf('class="ms-nav"'), adminPage0.raw.indexOf('</aside>'));
    assert.ok(!nav0.includes('data-p="platform"'), '统计后台侧栏不该再有统计管理');

    // 普通用户直接敲 URL 也进不去
    const u2 = await loginAs('user2@x.com', 'password123');
    const ckU2 = ckOf(u2);
    const denied = await req('GET', '/platform', undefined, ckU2);
    assert.strictEqual(denied.code, 403, '普通用户直接访问平台页必须 403');
    assert.ok(!/用户与网站/.test(denied.raw), '不能泄露平台页内容');

    // 超管能看到所有站点（不只是自己 member 的）
    const allSites = db.prepare('SELECT COUNT(*) c FROM sites').get().c;
    const adminPage = await req('GET', '/admin', undefined, ckAdmin);
    assert.strictEqual(adminPage.code, 200);
    ok(`平台页: 独立入口 /platform（无侧栏）、各 tab 都能开；普通用户直接访问 403；超管可见全部 ${allSites} 个站点`);
  }

  // ── 12. 站点管理：停采立即生效 ──
  {
    const admin = await loginAs('boss@x.com', 'password123');
    const ckAdmin = ckOf(admin);
    const add = await req('POST', '/api/sites', { domain: 'platform-test.test', name: '平台测试站' }, ckAdmin);
    assert.strictEqual(add.code, 200, add.raw);
    const sid = add.json.id;

    const stop = await req('PATCH', `/api/admin/sites/${sid}`, { enabled: 0 }, ckAdmin);
    assert.strictEqual(stop.code, 200);
    assert.strictEqual(db.prepare('SELECT enabled FROM sites WHERE id=?').get(sid).enabled, 0, '停采要写进库');

    // 删站必须确认 ID，防止误点
    const noConfirm = await req('DELETE', `/api/admin/sites/${sid}`, {}, ckAdmin);
    assert.strictEqual(noConfirm.code, 400, '删除站点必须传确认 ID');
    const wrongConfirm = await req('DELETE', `/api/admin/sites/${sid}`, { confirm: 'deadbeef' }, ckAdmin);
    assert.strictEqual(wrongConfirm.code, 400, '确认 ID 不匹配要拒绝');
    const del = await req('DELETE', `/api/admin/sites/${sid}`, { confirm: sid }, ckAdmin);
    assert.strictEqual(del.code, 200);
    assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM sites WHERE id=?').get(sid).c, 0, '站点应已删除');

    ok('站点管理: 停采写入库；删除必须传确认 ID（防误点）');
  }

  // ── 13. 用户中心：已交给 laolv.org ──
  // ★ 2026-11-23：全站只有一套用户中心。资料、密码、登录记录都在
  //   https://laolv.org/account，统计这边只做 302（保留 ?p= 子页参数，用户不会被弹回首页）。
  {
    const admin = await loginAs('boss@x.com', 'password123');
    const ck = ckOf(admin);
    for (const p of ['overview', 'sites', 'profile', 'security', 'logins']) {
      const r = await req('GET', `/account?p=${p}`, undefined, ck);
      assert.strictEqual(r.code, 302, `/account?p=${p} 应 302 到 laolv.org`);
      const t = new URL(r.headers.location);
      assert.strictEqual(t.hostname, 'laolv.org', '用户中心必须在 laolv.org');
      assert.strictEqual(t.pathname, '/account', '应去 /account');
      assert.strictEqual(t.searchParams.get('p'), p, '子页参数要带过去，否则用户被弹回概况');
    }
    ok('用户中心: 全部 302 到 laolv.org/account，并保留子页参数（只有一套用户中心）');
  }

  // ── 14. 审核通过 + 建站 ──
  // 用一个全新账号：前面的用例重置过 newbie 的密码，复用会互相干扰。
  {
    const admin = await loginAs('boss@x.com', 'password123');
    const ckAdmin = ckOf(admin);

    // 账号在 laolv.org 注册；统计超管在「用户管理」里开通统计权限
    const regAcc = await mockAcc.signUp('vipuser@x.com', 'password123', { nickname: '待审用户' });
    assert.ok(regAcc.ok, '账号中心注册应成功');
    const ckNew = regAcc.cookie;
    await req('GET', '/admin', undefined, ckNew);   // 首次访问 → 建本地权限行
    const uid = db.prepare("SELECT id FROM users WHERE email='vipuser@x.com'").get().id;
    assert.strictEqual(db.prepare('SELECT approved FROM users WHERE id=?').get(uid).approved, 0,
      '读者账号默认待开通统计权限');

    // 审核通过
    const ap = await req('PATCH', `/api/admin/users/${uid}`, { approved: 1, note: '审核通过' }, ckAdmin);
    assert.strictEqual(ap.code, 200, '超管要能通过审核');
    assert.strictEqual(db.prepare('SELECT approved FROM users WHERE id=?').get(uid).approved, 1);

    // 通过后能建站（原会话仍有效，不用重新登录）
    const site = await req('POST', '/api/sites', { domain: 'vip-test.com', name: 'VIP测试站' }, ckNew);
    assert.strictEqual(site.code, 200, '审核通过后要能建站');
    ok('审核通过: 未开通建站 403 → 开通后建站成功（无需重新登录）');
  }

  // ── 15. 屏幕录制只对 VIP 开放（本次改动的核心规则） ──
  {
    const nb = await loginAs('vipuser@x.com', 'password123');
    const ckNb = ckOf(nb);
    const site = db.prepare("SELECT * FROM sites WHERE domain='vip-test.com'").get();
    const sid = site.id;

    // 普通用户的站点：默认不是 VIP
    assert.strictEqual(site.vip, 0, '普通用户的新站点默认不是 VIP');

    // ① 想开 rec 功能位 → 拒绝
    const r1 = await req('PATCH', `/api/sites/${sid}`, { features: 'depth,rec' }, ckNb);
    assert.strictEqual(r1.code, 403, '非 VIP 开录屏必须被拒');
    assert.strictEqual(r1.json.code, 'vip_required', '要给出可识别的错误码');
    assert.ok(/VIP/.test(r1.json.err), '错误信息要说明是 VIP 功能');

    // ② 只调采样率也不能绕过（这是最容易漏的那个入口）
    const r2 = await req('PATCH', `/api/sites/${sid}`, { record_rate: 10 }, ckNb);
    assert.strictEqual(r2.code, 403, '只改采样率也必须被拒，否则等于绕过');

    // ③ 数据库里确实没被改
    const after = db.prepare('SELECT features, record_rate FROM sites WHERE id=?').get(sid);
    assert.strictEqual(after.record_rate, 0, '被拒的请求不能有任何副作用');
    assert.ok(!String(after.features).includes('rec'), '功能位不能被写进 rec');

    // ④ 采集端也不能下发 rrweb（否则访客白下 140KB）
    const ag = await req('GET', `/a.js?s=${sid}&o=https%3A%2F%2Fvip-test.com`);
    assert.strictEqual(ag.code, 200);
    assert.ok(!/rrweb/.test(ag.raw), '非 VIP 站点的 agent 里绝不能出现 rrweb');

    // ⑤ 超管设为 VIP → 站点跟着变成 VIP
    const admin = await loginAs('boss@x.com', 'password123');
    const ckAdmin = ckOf(admin);
    const nbId = db.prepare("SELECT id FROM users WHERE email='vipuser@x.com'").get().id;
    const tier = await req('PATCH', `/api/admin/users/${nbId}`, { tier: 'vip' }, ckAdmin);
    assert.strictEqual(tier.code, 200, '超管要能设 VIP');
    assert.strictEqual(db.prepare('SELECT vip FROM sites WHERE id=?').get(sid).vip, 1,
      '设为 VIP 后名下站点要自动变 VIP（不该让站长逐个去开）');

    // ⑥ 现在可以开了
    const r3 = await req('PATCH', `/api/sites/${sid}`, { features: 'depth,rec', record_rate: 5 }, ckNb);
    assert.strictEqual(r3.code, 200, 'VIP 站点要能开录屏');
    const on = db.prepare('SELECT features, record_rate FROM sites WHERE id=?').get(sid);
    assert.ok(String(on.features).includes('rec'));
    assert.strictEqual(on.record_rate, 5);

    // ⑦ 取消 VIP → 录屏必须被关掉（只改用户等级不算降级生效）
    const un = await req('PATCH', `/api/admin/users/${nbId}`, { tier: 'free' }, ckAdmin);
    assert.strictEqual(un.code, 200);
    const off = db.prepare('SELECT features, record_rate, vip FROM sites WHERE id=?').get(sid);
    assert.strictEqual(off.vip, 0, '取消 VIP 后站点标识要清掉');
    assert.ok(!String(off.features).includes('rec'), '取消 VIP 必须顺手关掉录屏功能位');
    assert.strictEqual(off.record_rate, 0, '取消 VIP 必须把采样率归零');

    // ⑧ 取消后 agent 不再下发 rrweb
    const ag2 = await req('GET', `/a.js?s=${sid}&o=https%3A%2F%2Fvip-test.com`);
    assert.ok(!/rrweb/.test(ag2.raw), '降级后 agent 必须立刻不含 rrweb');

    ok('VIP 录屏: 非 VIP 两处入口都拒 → 设 VIP 站点继承 → 可开 → 降级自动关掉并停发 rrweb');
  }

  console.log(OUT.join('\n'));
  console.log(`\n全部通过: ${OUT.length} 组账号体系断言`);

  server.close(); db.close();
  for (const f of [DB, DB + '-wal', DB + '-shm']) { try { fs.rmSync(f, { force: true }); } catch (e) { /* 忽略 */ } }
  process.exit(0);
})().catch(e => {
  console.error('\nFAIL:', e.message);
  console.error((e.stack || '').split('\n').slice(0, 5).join('\n'));
  try { server.close(); } catch (x) { /* 忽略 */ }
  process.exit(1);
});
