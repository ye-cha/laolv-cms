'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const DB = path.join(__dirname, '..', 'data', 'report.test.db');
for (const f of [DB, DB + '-wal', DB + '-shm']) fs.rmSync(f, { force: true });

const T = require('../lib/time');
const dbm = require('../lib/db');
const rep = require('../lib/report');
const { ingest } = require('../lib/ingest');
const sess = require('../lib/session');

const db = dbm.openDb(DB);
const TZ = 480;
const SITE = { id: 'rpt00001', tz_offset: TZ, domain: 'example.com' };
db.prepare('INSERT INTO users (id,email,pw_hash,created_at) VALUES (1,?,?,?)').run('r@x.com', 'x', 1);
db.prepare('INSERT INTO sites (id,name,domain,tz_offset,created_at) VALUES (?,?,?,?,?)')
  .run(SITE.id, '报表站', SITE.domain, TZ, 1);

const OUT = [];
const ok = m => OUT.push('  ✔ ' + m);
const L = s => Date.parse(s + '+08:00') / 1000;

let n = 0;
function mk(ts, o = {}) {
  return {
    ts, vid: o.vid || ('u' + (++n % 40)), event: o.event || 'pv',
    path: o.path || '/p' + (n % 4), title: 'T', url: 'https://example.com' + (o.path || '/'),
    host: 'example.com', dur: o.dur ?? null, ref: o.ref || '',
    src_category: o.cat || 'direct', src_name: o.name || 'direct', src_term: o.term || '',
    ua: o.ua || 'Mozilla/5.0 (Windows NT 10.0) Chrome/145.0', device: o.device || 'desktop',
    os: o.os || 'Windows 10/11', browser: o.browser || 'Chrome 145',
    lang: o.lang || 'zh-CN', tz: 'Asia/Shanghai', sr: o.sr || '1920x1080',
    scroll_max: o.sm ?? null, ip_hash: o.ip_hash || ('h' + (n % 30)), ip_prefix: '1.2.3.', ip: '',
    geo_country: '中国', geo_region: o.region || '云南', geo_city: o.city || '勐海', geo_isp: '电信',
    utm_source: '', utm_medium: '', utm_campaign: '',
    ev: o.ev ?? null, x: null, y: null, pw: null, ph: null,
    isBot: o.bot || false,
  };
}


{
  const plan = [['2026-09-10 10:00', 200], ['2026-10-12 10:00', 150], ['2026-11-05 10:00', 120]];
  for (const [d, cnt] of plan) {
    const base = L(d);
    for (let i = 0; i < cnt; i++) {
      const cat = i % 5 === 0 ? 'search' : i % 7 === 0 ? 'ai' : i % 3 === 0 ? 'referral' : 'direct';
      const name = cat === 'search' ? 'baidu' : cat === 'ai' ? 'chatgpt' : cat === 'referral' ? 'someblog.org' : 'direct';
      ingest(db, [mk(base + i * 60, {
        vid: 'v' + (i % 25), cat, name,
        term: cat === 'search' ? '茶叶' : '',
        device: i % 4 === 0 ? 'mobile' : 'desktop',
        os: i % 4 === 0 ? 'Android 14' : 'Windows 10/11',
        browser: i % 4 === 0 ? 'Chrome 145' : 'Chrome 145',
        path: '/p' + (i % 4),
      })], SITE);
    }
  }
  
  for (let i = 0; i < 15; i++) {
    ingest(db, [mk(L('2026-11-06 10:00') + i, { vid: 'bot' + i, ua: 'GPTBot/1.0', cat: 'bot_ai', name: 'GPTBot', bot: true })], SITE);
  }
  ok('造数: 9 月 200 / 10 月 150 / 11 月 120 + 15 条 GPTBot');
}

const now = L('2026-11-21 19:00');


{
  const w = rep.windowOf(SITE, { range: '90' }, now);
  const k = rep.kpi(db, SITE, w);
  assert.strictEqual(k.pv, 470, `90 天 PV 应 470 (200+150+120), 实际 ${k.pv}`);
  assert.strictEqual(k.pvBot, 15, `爬虫应 15, 实际 ${k.pvBot}`);
  const tables = T.monthsInRange(db, w.from, w.to, TZ);
  assert.deepStrictEqual(tables, ['visits_202609', 'visits_202610', 'visits_202611']);
  ok(`跨月 KPI: 90 天 PV=${k.pv} / 爬虫=${k.pvBot}, 枚举到 ${tables.length} 张月表 (旧实现只剩 2 张)`);
}


{
  for (const [day, want] of [['2026-09-10', 200], ['2026-10-12', 150], ['2026-11-05', 120]]) {
    const w = rep.windowOf(SITE, {
      from: String(T.dayStartUtc(day, TZ)), to: String(T.dayEndUtc(day, TZ)),
    }, now);
    const k = rep.kpi(db, SITE, w);
    assert.strictEqual(k.pv, want, `${day} PV 应 ${want}, 实际 ${k.pv}`);
  }
  ok('单日查询: 9/10/11 三个月各自的日期都能单独查准');
}


{
  const w = rep.windowOf(SITE, { range: '90' }, now);
  const t = rep.trend(db, SITE, w);
  assert.strictEqual(t.bucket, 'day');
  assert.strictEqual(t.series.length, w.days, `趋势应有 ${w.days} 个桶, 实际 ${t.series.length}`);
  const sumPv = t.series.reduce((a, s) => a + s.pv, 0);
  const k = rep.kpi(db, SITE, w);
  assert.strictEqual(sumPv, k.pv, `趋势 PV 求和(${sumPv}) 必须等于 KPI(${k.pv})`);
  const sumSes = t.series.reduce((a, s) => a + s.sessions, 0);
  assert.strictEqual(sumSes, k.sessions, '趋势会话求和必须等于 KPI 会话数');
  
  assert.ok(t.series.every(s => typeof s.pv === 'number' && typeof s.sessions === 'number'));
  ok(`趋势: ${t.series.length} 个桶, PV 求和 ${sumPv} == KPI, 无数据日为 0 不断档`);
}


{
  const w = rep.windowOf(SITE, { range: '90' }, now);
  const s = rep.sources(db, SITE, w);
  const k = rep.kpi(db, SITE, w);
  const sumCat = s.category.reduce((a, r) => a + r.pv, 0);
  
  assert.strictEqual(sumCat + s.internal, k.pv,
    `来路 ${sumCat} + 站内 ${s.internal} 必须等于总 PV(${k.pv})`);
  assert.ok(!s.category.some(c => c.name === 'internal'), '来路分类里不该出现站内跳转');
  assert.ok(!s.detail.some(d => d.name === 'internal'), '具体来源里不该出现站内跳转');
  assert.ok(s.category.some(c => c.name === 'search'));
  assert.ok(s.category.some(c => c.name === 'ai'));
  assert.ok(s.keywords.length > 0, '应有关键词');
  assert.ok(s.keywords.every(x => x.engine === 'baidu'), '关键词应只来自 baidu');
  assert.ok(s.keywords.every(x => x.term === '茶叶'));
  assert.ok(s.searchEngines.some(e => e.name === 'baidu'));
  ok(`来源: 分类 ${s.category.length} 项求和 ${sumCat} == PV, 关键词 ${s.keywords.length} 条全来自百度`);
}


{
  const w = rep.windowOf(SITE, { range: '90' }, now);
  const p = rep.pages(db, SITE, w);
  assert.ok(p.pages.length >= 3, `应有多个页面, 实际 ${p.pages.length}`);
  const sum = p.pages.reduce((a, r) => a + r.pv, 0);
  assert.ok(sum <= rep.kpi(db, SITE, w).pv, '页面 PV 求和不能超过总 PV');
  assert.ok(p.pages[0].pv >= p.pages[p.pages.length - 1].pv, '应按 PV 降序');
  assert.ok(p.hosts.length >= 1 && p.hosts[0].host === 'example.com');
  ok(`页面: ${p.pages.length} 个页面 + ${p.hosts.length} 个域名, 降序正确`);
}


{
  const w = rep.windowOf(SITE, { range: '90' }, now);
  const a = rep.audience(db, SITE, w);
  const k = rep.kpi(db, SITE, w);
  assert.strictEqual(a.visitorType.all.uv, k.uv, '新老 UV 之和应等于总 UV');
  assert.ok(a.visitorType.new.uv + a.visitorType.old.uv === a.visitorType.all.uv,
    `新(${a.visitorType.new.uv}) + 老(${a.visitorType.old.uv}) 应 == 全部(${a.visitorType.all.uv})`);
  assert.strictEqual(a.visitorType.all.pv, k.pv, 'PV 应一致');
  assert.ok(a.device.some(d => d.k === 'mobile'));
  assert.ok(a.os.some(o => o.k === 'Android 14'));
  assert.ok(a.city.some(c => c.k === '勐海'));
  const durSum = a.duration.reduce((x, r) => x + r.sessions, 0);
  assert.ok(durSum > 0, '时长分布应有数据');
  ok(`画像: UV ${a.visitorType.all.uv} = 新 ${a.visitorType.new.uv} + 老 ${a.visitorType.old.uv}, 设备/系统/城市齐全`);
}


{
  ingest(db, [mk(Math.floor(Date.now() / 1000) - 10, { vid: 'live1', path: '/live' })], SITE);
  const rt = rep.realtime(db, SITE);
  assert.ok(rt.onlineCount >= 1, '刚上报的访客应在线');
  const one = rt.online.find(x => x.sid === 'live1');
  assert.ok(one, '应能看到 live1');
  assert.strictEqual(one.current, '/live');
  assert.ok(one.idleSec >= 0 && one.idleSec < 300);
  ok(`实时: 在线 ${rt.onlineCount} 人, live1 当前页=${one.current}, 空闲 ${one.idleSec}s`);
}


{
  const w = rep.windowOf(SITE, { range: '90' }, now);
  const b = rep.bots(db, SITE, w);
  assert.strictEqual(b.total, 15, `蜘蛛总计应 15, 实际 ${b.total}`);
  
  assert.strictEqual(b.counts['AI 训练爬虫'], 15);
  assert.strictEqual(b.counts['AI 引用爬虫'], 0);
  assert.ok(b.list.some(x => x.name === 'GPTBot' && x.cls === 'AI 训练爬虫'));
  ok(`蜘蛛: 总 ${b.total} 次, GPTBot 归入 AI 训练爬虫`);
}


{
  const w = rep.windowOf(SITE, { range: '90' }, now);
  const ai = rep.aiReport(db, SITE, w);
  assert.ok(ai.referral.some(r => r.name === 'chatgpt'), '引荐应有 chatgpt');
  assert.ok(ai.bots.some(r => r.name === 'GPTBot'), '爬虫应有 GPTBot');
  const refPv = ai.referral.reduce((a, r) => a + r.pv, 0);
  const botHits = ai.bots.reduce((a, r) => a + r.hits, 0);
  assert.strictEqual(botHits, 15);
  ok(`AI: 引荐 chatgpt ${refPv} 次 / 爬虫 GPTBot ${botHits} 次（两者绝不混算）`);
}


{
  const w = rep.windowOf(SITE, { range: '90' }, now);
  const v1 = rep.visits(db, SITE, w, { limit: 10 });
  assert.ok(v1.list.length === 10);
  assert.ok(v1.list.every(x => x.src_category !== 'bot_ai'), '默认排除爬虫');
  
  
  assert.ok(v1.list.every(x => x.vid), '每行必须是会话（有访客标识）');
  assert.ok(v1.list.every(x => typeof x.pv === 'number'), '每行要有访问页数');
  assert.ok(v1.list.every(x => x.entry_path !== undefined), '每行要有入口页');
  const v3 = rep.visits(db, SITE, w, { cat: 'search', limit: 50 });
  assert.ok(v3.list.length > 0 && v3.list.every(x => x.src_category === 'search'));
  ok(`明细: 会话粒度 ${v1.list.length} 条(含页数/入口页), 爬虫不入明细, cat=search 筛选 ${v3.list.length} 条`);
}


{
  const d1 = L('2026-11-20 23:30'), d2 = L('2026-11-21 00:30');
  db.prepare('DELETE FROM agg_day').run();
  ingest(db, [mk(d1, { vid: 'tzA' })], SITE);
  ingest(db, [mk(d2, { vid: 'tzB' })], SITE);
  const rows = db.prepare("SELECT day, pv FROM agg_day WHERE site_id=? AND dim='category' ORDER BY day").all(SITE.id);
  assert.deepStrictEqual(rows.map(r => r.day), ['2026-11-20', '2026-11-21']);
  ok('时区: 23:30 -> 11-20, 00:30 -> 11-21（按东八区，不按 UTC）');
}


{
  for (const v of ['today', 'yesterday', '7', '30', '90']) {
    const a = rep.windowOf(SITE, { range: v }, now);
    const b = rep.windowOf(SITE, { r: v }, now);
    assert.strictEqual(a.from, b.from, `range=${v} 时 q.r 与 q.range 起点不一致`);
    assert.strictEqual(a.to, b.to, `range=${v} 时 q.r 与 q.range 终点不一致`);
  }
  const d7 = rep.windowOf(SITE, { r: '7' }, now);
  const d30 = rep.windowOf(SITE, { r: '30' }, now);
  assert.strictEqual(d7.days, 7);
  assert.strictEqual(d30.days, 30, `r=30 应算出 30 天, 实际 ${d30.days}`);
  ok('参数兼容: ?r= 与 ?range= 完全等价，r=30 真的算 30 天');
}


{
  const nowSec = L('2026-11-21 22:00');
  const w = rep.windowOf(SITE, { r: 'today' }, nowSec);
  const p = rep.prevWindow(w);
  
  assert.strictEqual(T.localDay(p.from, TZ), '2026-11-20', '环比起点应是昨天');
  assert.strictEqual(T.localDay(p.to, TZ), '2026-11-20', '环比终点也应是昨天');
  const spanCur = w.to - w.from;
  const spanPrev = p.to - p.from;
  assert.strictEqual(spanCur, spanPrev, '两段时长必须相等');
  
  const hhmm = ts => new Date((ts + TZ * 60) * 1000).toISOString().slice(11, 16);
  assert.strictEqual(hhmm(p.from), '00:00', `环比起点应为 00:00, 实际 ${hhmm(p.from)}`);
  assert.strictEqual(hhmm(p.to), hhmm(w.to), '环比终点时刻应与当前区间一致');

  
  const w7 = rep.windowOf(SITE, { r: '7' }, nowSec);
  const p7 = rep.prevWindow(w7);
  assert.strictEqual((w7.to - w7.from), (p7.to - p7.from), '7 天环比时长应相等');
  
  assert.strictEqual(p7.to, w7.from, '7 天环比的终点必须等于当前区间的起点');
  assert.strictEqual(p7.from, w7.from - 7 * T.DAY, '7 天环比起点应为当前起点再往前 7 天');

  
  assert.deepStrictEqual(rep.delta(100, 80), { diff: 20, rate: 0.25, prev: 80, cur: 100 });
  assert.deepStrictEqual(rep.delta(50, 100), { diff: -50, rate: -0.5, prev: 100, cur: 50 });
  assert.strictEqual(rep.delta(10, 0).rate, null, '上期为 0 时变化率算不出，返回 null 而不是 Infinity');
  assert.strictEqual(rep.delta(10, 0).diff, 10);
  ok('环比: 按天对齐(今天00:00↔昨天00:00)、时长相等、上期为0时变化率返回 null');
}


{
  const w = rep.windowOf(SITE, { r: '90' }, now);
  const rows = rep.dimMetrics(db, SITE, w, 'src_name', { limit: 20 });
  assert.ok(rows.length > 0, '应有来源维度数据');
  for (const r of rows) {
    for (const f of ['ip', 'pv', 'uv', 'nu', 'sessions', 'bounceRate', 'avgDur', 'avgPv']) {
      assert.strictEqual(typeof r[f], 'number', `指标 ${f} 必须是数字, 实际 ${typeof r[f]}`);
      assert.ok(r[f] >= 0, `指标 ${f} 不能为负`);
    }
    assert.ok(r.uv <= r.sessions * 3, 'UV 不应异常大于会话数');
    assert.ok(r.bounceRate >= 0 && r.bounceRate <= 1, '跳出率应在 0~1');
  }
  
  const sumPv = rows.reduce((a, r) => a + r.pv, 0);
  const sesPv = db.prepare(`SELECT COALESCE(SUM(pv),0) v FROM sessions
    WHERE site_id=? AND start_ts>=? AND start_ts<?`).get(SITE.id, w.from, w.to).v;
  assert.strictEqual(sumPv, sesPv,
    `维度 PV 求和(${sumPv}) 必须等于 sessions 表 PV 总和(${sesPv})`);
  ok(`维度指标: ${rows.length} 个来源 × 8 指标齐全，PV 求和与 sessions 严格一致`);
}


{
  const F = require('../lib/filter');
  
  const gdRows = [];
  for (let i = 0; i < 4; i++) {
    gdRows.push(mk(now - 1800 - i * 60, {
      vid: 'gdv' + i, region: '广东', city: '深圳',
      path: '/gd' + (i % 2), ip_hash: 'gd' + i, ip_prefix: '113.108.20.',
    }));
  }
  gdRows[0].ip = '113.108.20.7';
  ingest(db, gdRows, SITE);

  const all = rep.makeWindow(db, SITE, { r: '90' }, now);
  
  const totalPv = db.prepare(`SELECT COALESCE(SUM(pv),0) v FROM sessions
    WHERE site_id=? AND start_ts>=? AND start_ts<?`).get(SITE.id, all.from, all.to).v;
  assert.ok(totalPv > 0, '基础数据应有 PV');

  
  const yn = rep.makeWindow(db, SITE, { r: '90', prov: '云南' }, now);
  assert.strictEqual(yn.f.active, true, '省份条件应让筛选生效');
  const kYn = rep.kpi(db, SITE, yn);
  assert.ok(kYn.pv < totalPv, `按省份筛选后 PV 应变小: ${kYn.pv} < ${totalPv}`);
  assert.ok(kYn.pv > 0, '云南应有数据');
  
  const none = rep.makeWindow(db, SITE, { r: '90', prov: '不存在的省' }, now);
  assert.strictEqual(rep.kpi(db, SITE, none).pv, 0, '无效省份应得 0，说明条件真的下到了 SQL');

  
  const gd = rep.makeWindow(db, SITE, { r: '90', prov: '广东' }, now);
  const kGd = rep.kpi(db, SITE, gd);
  assert.ok(kGd.pv >= 4 && kGd.pv < totalPv, `广东应只有新造的几条: ${kGd.pv} / 全站 ${totalPv}`);
  assert.ok(kYn.pv + kGd.pv <= totalPv, '两省之和不应超过全站');

  
  const anyVid = db.prepare('SELECT vid FROM sessions WHERE site_id=? LIMIT 1').get(SITE.id).vid;
  const one = rep.makeWindow(db, SITE, { r: '90', vid: anyVid }, now);
  const kOne = rep.kpi(db, SITE, one);
  assert.strictEqual(kOne.uv, 1, '单访客筛选后 UV 必须是 1');
  assert.ok(kOne.pv >= 1 && kOne.pv < totalPv, '单访客 PV 应小于全站');

  
  const cond = rep.makeWindow(db, SITE, { r: '90', fmetric: 'pv', fop: '>', fval: 5 }, now);
  const rows = rep.dimMetrics(db, SITE, cond, 'src_name', { limit: 100 });
  assert.ok(rows.length > 0, '应剩下一部分来源');
  assert.ok(rows.every(r => r.pv > 5), `指标条件应过滤掉 PV<=5 的行: ${rows.map(r => r.pv)}`);

  
  const vAll = rep.visits(db, SITE, all, { limit: 200 });
  const vOne = rep.visits(db, SITE, one, { limit: 200 });
  assert.ok(vOne.total <= vAll.total, '单访客的访问次数不能多于全站');
  assert.ok(vOne.list.every(x => x.vid === anyVid), '明细里的访客应全部是这个 vid');

  ok(`筛选: 省份${kYn.pv}<全站${totalPv}、无效省份=0、单访客 UV=1、指标条件 PV>5 剩 ${rows.length} 行`);

  
  
  
  const yTs = now - 86400 - 3600;
  ingest(db, [
    mk(yTs, { vid: 'prevyn', region: '云南', name: 'prevyn-src', path: '/prevyn' }),
    mk(yTs + 60, { vid: 'prevgd', region: '广东', name: 'prevgd-src', path: '/prevgd' }),
  ], SITE);

  const todayW = rep.makeWindow(db, SITE, { r: 'today' }, now);
  const pw = rep.prevWindow(todayW);
  assert.ok(!pw.f || !pw.f.active, '未筛选时上期也不该凭空有筛选');

  const ynW = rep.makeWindow(db, SITE, { r: 'today', prov: '云南' }, now);
  const pwYn = rep.prevWindow(ynW);
  assert.ok(pwYn.f && pwYn.f.active, '上期窗口必须继承筛选条件');
  assert.strictEqual(pwYn.f.prov, '云南', '上期的省份应与当期一致');
  const prevKeys = rep.dimMetrics(db, SITE, pwYn, 'src_name', { limit: 100 }).map(r => r.key);
  assert.ok(prevKeys.includes('prevyn-src'), `上期云南应含 prevyn-src，实际 ${prevKeys}`);
  assert.ok(!prevKeys.includes('prevgd-src'), `上期云南不该混进广东的 prevgd-src，实际 ${prevKeys}`);

  const pwGd = rep.prevWindow(rep.makeWindow(db, SITE, { r: 'today', prov: '广东' }, now));
  const gdKeys = rep.dimMetrics(db, SITE, pwGd, 'src_name', { limit: 100 }).map(r => r.key);
  assert.ok(gdKeys.includes('prevgd-src') && !gdKeys.includes('prevyn-src'),
    `上期广东只应含广东的源，实际 ${gdKeys}`);
  ok('环比: 上期窗口继承筛选条件（云南/广东各只出自己那条），不会拿筛过的比没筛的');
  void F;
}


{
  const w = rep.makeWindow(db, SITE, { r: '90' }, now);
  
  const p1 = rep.dimMetrics(db, SITE, w, 'entry_path', { limit: 2, offset: 0 });
  const p2 = rep.dimMetrics(db, SITE, w, 'entry_path', { limit: 2, offset: 2 });
  assert.ok(p1.total >= 4, `页面维度总数应不少于 4（实际 ${p1.total}）`);
  assert.strictEqual(p1.length, 2, '第一页应有 2 行');
  assert.strictEqual(p2.length, 2, '第二页应有 2 行');
  const k1 = p1.map(r => r.key), k2 = p2.map(r => r.key);
  assert.ok(!k2.some(k => k1.includes(k)), `两页不能有重复项: ${k1} / ${k2}`);
  
  const p9 = rep.dimMetrics(db, SITE, w, 'entry_path', { limit: 2, offset: 900 });
  assert.strictEqual(p9.length, 0, '偏移越界应为空');
  assert.strictEqual(p9.total, p1.total, '越界页的总数仍应正确');
  ok(`分页: 共 ${p1.total} 项，第1/2页无重复，越界返回空`);
}


{
  
  const clicks = [];
  for (let i = 0; i < 12; i++) {
    const r = mk(now - 900 - i * 30, { vid: 'heat' + (i % 3), event: 'click', path: '/p0' });
    r.x = 100 + i * 20; r.y = 40 + (i % 4) * 60; r.pw = 1440; r.ph = 2600;
    clicks.push(r);
  }
  for (let i = 0; i < 6; i++) {
    const r = mk(now - 800 - i * 30, { vid: 'heat' + i, event: 'leave', path: '/p0', dur: 30 });
    r.scroll_max = [8, 25, 45, 65, 85, 99][i];   
    clicks.push(r);
  }
  ingest(db, clicks, SITE);

  const w = rep.makeWindow(db, SITE, { r: '90' }, now);
  const h = rep.heat(db, SITE, w, '/p0');
  assert.ok(Array.isArray(h.clicks), 'clicks 必须是数组');
  assert.strictEqual(h.clicks.length, 12, `应记录 12 次点击, 实际 ${h.clicks.length}`);
  assert.strictEqual(h.pw, 1440, '页面宽度应取上报值');
  assert.strictEqual(h.ph, 2600, '页面高度应取上报值');
  assert.strictEqual(h.scroll.length, 10, '滚动深度固定 10 档');
  const sumScroll = h.scroll.reduce((a, r) => a + r.n, 0);
  assert.strictEqual(sumScroll, 6, `滚动样本应为 6 条(全是 leave), 实际 ${sumScroll}`);
  
  const hit = h.scroll.map((b, i) => (b.n ? i : -1)).filter(i => i >= 0);
  assert.deepStrictEqual(hit, [0, 2, 4, 6, 8, 9], `档位落点不对: ${hit}`);

  
  const gdw = rep.makeWindow(db, SITE, { r: '90', prov: '广东' }, now);
  const hGd = rep.heat(db, SITE, gdw, '/p0');
  assert.strictEqual(hGd.clicks.length, 0, '广东没有这个页面的点击，应返回 0');
  const hYn = rep.heat(db, SITE, rep.makeWindow(db, SITE, { r: '90', prov: '云南' }, now), '/p0');
  assert.strictEqual(hYn.clicks.length, 12, '云南应能看到全部 12 次点击');
  
  for (let i = 1; i < h.scroll.length; i++) {
    assert.ok(h.scroll[i].reached <= h.scroll[i - 1].reached,
      `到达率应单调不增: 第${i}档 ${h.scroll[i].reached} > 第${i - 1}档 ${h.scroll[i - 1].reached}`);
  }
  ok(`热区: 点击 ${h.total} 次、滚动样本 ${sumScroll} 条落点 ${hit.join('/')}、10 档到达率单调不增、随省份筛选变化`);
}


{
  const nowSec = Math.floor(Date.now() / 1000);
  const rows2 = [];
  
  
  const cases = [
    { pw: 1920, ph: 3000 }, { pw: 1366, ph: 2400 },
    { pw: 1440, ph: 2600 }, { pw: 2560, ph: 3200 },
  ];
  for (let i = 0; i < cases.length; i++) {
    const c = cases[i];
    const r = mk(nowSec - 600 - i * 10, { vid: 'heatres' + i, event: 'click', path: '/res-test' });
    r.x = Math.round(c.pw * 0.25);
    r.y = Math.round(c.ph * 0.2);
    r.pw = c.pw; r.ph = c.ph;
    rows2.push(r);
  }
  ingest(db, rows2, SITE);

  const w = rep.makeWindow(db, SITE, { r: '90' }, nowSec);
  const h = rep.heat(db, SITE, w, '/res-test');
  assert.strictEqual(h.clicks.length, 4, `应有 4 次点击，实际 ${h.clicks.length}`);
  for (const c of h.clicks) {
    assert.ok(c.xr != null && c.yr != null, '每个点都要有归一化坐标 xr/yr');
    assert.ok(Math.abs(c.xr - 0.25) < 0.01, `横向相对位置应≈0.25，实际 ${c.xr}`);
    assert.ok(Math.abs(c.yr - 0.2) < 0.01, `纵向相对位置应≈0.2，实际 ${c.yr}`);
  }
  
  const xrs = h.clicks.map(c => c.xr);
  const spread = Math.max(...xrs) - Math.min(...xrs);
  assert.ok(spread < 0.02, `不同分辨率的同一位置归一化后应重合，实际跨度 ${spread}`);
  ok(`热区归一化: 4 种宽度(1920/1366/1440/2560)归一化后横向跨度仅 ${spread.toFixed(4)}，跨分辨率对齐`);
}


{
  const zlib = require('zlib');
  const nowSec = Math.floor(Date.now() / 1000);

  
  
  
  const fullSnap = { type: 0, id: -1, childNodes: [
    { type: 1, id: 0, name: 'html', publicId: '', systemId: '' },
    { type: 2, id: 1, tagName: 'html', attributes: {}, childNodes: [
      { type: 2, id: 2, tagName: 'head', attributes: {}, childNodes: [] },
      { type: 2, id: 3, tagName: 'body', attributes: {}, childNodes: [
        { type: 2, id: 4, tagName: 'div', attributes: {}, childNodes: [{ type: 3, id: 5, textContent: '内容' }] },
      ] },
    ] },
  ] };
  const ev = [
    { type: 4, data: { href: 'https://example.com/', width: 1440, height: 900 }, timestamp: nowSec * 1000 },
    { type: 2, data: { node: fullSnap, initialOffset: { left: 0, top: 0 } }, timestamp: nowSec * 1000 + 10 },
    { type: 3, data: { source: 3, x: 0, y: 100 }, timestamp: nowSec * 1000 + 1000 },
    { type: 3, data: { source: 3, x: 0, y: 200 }, timestamp: nowSec * 1000 + 2000 },
    { type: 3, data: { source: 3, x: 0, y: 300 }, timestamp: nowSec * 1000 + 3000 },
    { type: 3, data: { source: 2, type: 2 }, timestamp: nowSec * 1000 + 4000 },
    { type: 3, data: { source: 2, type: 2 }, timestamp: nowSec * 1000 + 5000 },
    { type: 3, data: { source: 5, id: 3, text: 'x' }, timestamp: nowSec * 1000 + 6000 },
  ];
  db.prepare('INSERT INTO recordings (site_id,session_id,ts,path,ua,data) VALUES (?,?,?,?,?,?)')
    .run(SITE.id, 'sess-rec', nowSec, '/rec-test', 'Mozilla/5.0 Chrome',
      zlib.gzipSync(Buffer.from(JSON.stringify(ev))));

  
  db.prepare('INSERT INTO recordings (site_id,session_id,ts,path,ua,data) VALUES (?,?,?,?,?,?)')
    .run(SITE.id, 'sess-rec2', nowSec - 60, '/empty-test', 'Mozilla/5.0 Chrome',
      zlib.gzipSync(Buffer.from(JSON.stringify([ev[0], ev[1]]))));

  const list = rep.recordings(db, SITE, 50);
  const good = list.find(x => x.path === '/rec-test');
  const bad = list.find(x => x.path === '/empty-test');

  assert.ok(good, '应能列出刚插入的录屏');
  assert.strictEqual(good.evCount, 8, `事件数应为 8，实际 ${good.evCount}`);
  assert.strictEqual(good.dur, 6, `时长应为 6 秒，实际 ${good.dur}`);
  assert.strictEqual(good.scrolls, 3, `滚动次数应为 3，实际 ${good.scrolls}`);
  assert.strictEqual(good.clicks, 2, `点击次数应为 2，实际 ${good.clicks}`);
  assert.strictEqual(good.inputs, 1, `输入次数应为 1，实际 ${good.inputs}`);
  assert.strictEqual(good.broken, false, '带 meta 的不该标记为 broken');

  assert.ok(bad, '空录制也应列出');
  assert.strictEqual(bad.dur, 0, '没有动作的录制时长为 0');
  assert.strictEqual(bad.broken, false, '有 meta 但没动作 = 空录制，不是 broken');

  
  db.prepare('INSERT INTO recordings (site_id,session_id,ts,path,ua,data) VALUES (?,?,?,?,?,?)')
    .run(SITE.id, 'sess-rec3', nowSec - 120, '/nometa-test', 'Mozilla/5.0 Chrome',
      zlib.gzipSync(Buffer.from(JSON.stringify([ev[1]]))));
  const noMeta = rep.recordings(db, SITE, 50).find(x => x.path === '/nometa-test');
  assert.strictEqual(noMeta.broken, true, '缺 meta 的必须标 broken，否则用户点了放不出来');

  
  
  db.prepare('INSERT INTO recordings (site_id,session_id,ts,path,ua,data) VALUES (?,?,?,?,?,?)')
    .run(SITE.id, 'sess-rec4', nowSec - 180, '/nosnap-test', 'Mozilla/5.0 Chrome',
      zlib.gzipSync(Buffer.from(JSON.stringify([ev[0]]))));
  const noSnap = rep.recordings(db, SITE, 50).find(x => x.path === '/nosnap-test');
  assert.strictEqual(noSnap.broken, true, '缺 fullSnapshot 的必须标 broken');

  
  
  
  const shortEv = [
    { type: 4, data: { href: 'https://example.com/short', width: 1440, height: 900 }, timestamp: nowSec * 1000 },
    { type: 2, timestamp: nowSec * 1000 + 10, data: { node: fullSnap } },
    { type: 3, data: { source: 2, type: 2 }, timestamp: nowSec * 1000 + 300 },
    { type: 3, data: { source: 2, type: 2 }, timestamp: nowSec * 1000 + 487 },
  ];
  db.prepare('INSERT INTO recordings (site_id,session_id,ts,path,ua,data) VALUES (?,?,?,?,?,?)')
    .run(SITE.id, 'sess-rec5', nowSec - 240, '/short-test', 'Mozilla/5.0 Chrome',
      zlib.gzipSync(Buffer.from(JSON.stringify(shortEv))));
  const short = rep.recordings(db, SITE, 50).find(x => x.path === '/short-test');
  assert.strictEqual(short.broken, false, '有完整快照的短录制不该标 broken');
  assert.strictEqual(short.dur, 0.5, `0.487 秒应显示为 0.5，实际 ${short.dur}`);
  assert.strictEqual(short.clicks, 2, '短录制的点击次数要照常统计');

  ok(`录屏列表: 时长 ${good.dur}s / 滚${good.scrolls}·点${good.clicks}·输${good.inputs} / ` +
    `短录制 ${short.dur}s 仍可回放 / 缺 meta 或快照都标 broken`);
}


{
  const zlib = require('zlib');
  const nowSec = Math.floor(Date.now() / 1000);
  
  function mkRec(path, title, secAgo, opt) {
    const o = opt || {};
    const htmlEl = { type: 2, id: 0, tagName: 'html', attributes: {}, childNodes: [
      { type: 2, id: 1, tagName: 'head', attributes: {}, childNodes: [] },
      { type: 2, id: 2, tagName: 'body', attributes: {}, childNodes: [
        { type: 2, id: 3, tagName: 'h1', attributes: {}, childNodes: [{ type: 3, id: 4, textContent: title }] },
      ] },
    ] };
    
    const rootKids = o.broken
      ? [{ type: 1, id: 0, name: 'html', publicId: '', systemId: '' },
         { type: 2, id: 2, tagName: 'body', attributes: {}, childNodes: [] }]
      : [{ type: 1, id: 0, name: 'html', publicId: '', systemId: '' }, htmlEl];

    const ev = [
      { type: 4, data: { href: 'https://example.com' + path, width: 1440, height: 900 }, timestamp: (nowSec - secAgo) * 1000 },
      { type: 2, timestamp: (nowSec - secAgo) * 1000 + 10, data: {
        node: { type: 0, id: -1, childNodes: rootKids },
        initialOffset: { left: 0, top: 0 },
      } },
      { type: 3, timestamp: (nowSec - secAgo) * 1000 + 500, data: { source: 3, x: 0, y: 300 } },
    ];
    db.prepare('INSERT INTO recordings (site_id,session_id,ts,path,ua,data) VALUES (?,?,?,?,?,?)')
      .run(SITE.id, 'snap' + secAgo, nowSec - secAgo, path, 'Mozilla/5.0 Chrome',
        zlib.gzipSync(Buffer.from(JSON.stringify(ev))));
  }
  mkRec('/snap-a', 'AAA页面', 200);
  mkRec('/snap-b', 'BBB页面', 100);   

  const a = rep.pageSnapshot(db, SITE, '/snap-a');
  const b = rep.pageSnapshot(db, SITE, '/snap-b');
  assert.ok(a && b, '两个页面都应有快照');

  const titleOf = snap => {
    let t = '';
    (function walk(n) {
      if (!n) return;
      if (n.tagName === 'h1') t = (n.childNodes || []).map(c => c.textContent || '').join('');
      (n.childNodes || []).forEach(walk);
    })(snap.events[1].data.node);
    return t;
  };
  assert.strictEqual(titleOf(a), 'AAA页面', `路徑 /snap-a 应拿到 AAA页面，实际 ${titleOf(a)}`);
  assert.strictEqual(titleOf(b), 'BBB页面', `路徑 /snap-b 应拿到 BBB页面，实际 ${titleOf(b)}`);

  
  assert.strictEqual(a.events.length, 2, '快照只应包含 meta + fullSnapshot');
  assert.strictEqual(a.events[0].type, 4, '第一个应是 meta');
  assert.strictEqual(a.events[1].type, 2, '第二个应是 fullSnapshot');

  
  assert.strictEqual(rep.pageSnapshot(db, SITE, '/no-such-page'), null, '无录屏应返回 null');
  assert.strictEqual(rep.hasSnapshot(db, SITE, '/snap-a'), true);
  assert.strictEqual(rep.hasSnapshot(db, SITE, '/no-such-page'), false);

  
  
  
  
  
  mkRec('/snap-broken', '残页', 50, { broken: true });
  assert.strictEqual(rep.pageSnapshot(db, SITE, '/snap-broken'), null,
    '缺 <html> 元素的残缺快照必须返回 null，让前端走 iframe，不能交出白屏');
  assert.strictEqual(rep.hasSnapshot(db, SITE, '/snap-broken'), false,
    '残缺快照不算"有快照"');

  ok('页面快照: 按 path 取对应页面的快照（AAA/BBB 不串），只含 meta+快照，' +
    '无录屏与残缺快照都返回 null');
}


{
  const fs2 = require('fs');
  const p2 = require('path');
  for (const f of ['rrweb-player.min.js', 'rrweb-player.css']) {
    const fp = p2.join(__dirname, '..', 'public', f);
    assert.ok(fs2.existsSync(fp), `缺少回放静态文件 ${f}`);
    assert.ok(fs2.statSync(fp).size > 1000, `${f} 大小异常`);
  }
  ok('录屏回放: rrweb-player.min.js / .css 就位');
}


{
  const F = require('../lib/filter');
  const now = Math.floor(Date.now() / 1000);

  
  const noF = rep.makeWindow(db, SITE, { r: '90' }, now);
  assert.strictEqual(noF.days, 90, `无筛选不该收窄，实际 ${noF.days}`);
  assert.ok(!noF.clamp, '无筛选不该有 clamp 标记');

  
  const prov = rep.makeWindow(db, SITE, { r: '90', prov: '云南' }, now);
  assert.strictEqual(prov.days, F.FILTER_MAX_DAYS, `筛选后应收到 ${F.FILTER_MAX_DAYS} 天，实际 ${prov.days}`);
  assert.ok(prov.clamp, '收窄必须留标记，界面要告诉用户');
  assert.strictEqual(prov.clamp.askedDays, 90, '要记住用户原本选了多少天');
  assert.ok(prov.from > noF.from, '收窄要切掉更早的那段');

  
  const short = rep.makeWindow(db, SITE, { r: '7', prov: '云南' }, now);
  assert.strictEqual(short.days, 7, `7 天没超上限不该动，实际 ${short.days}`);
  assert.ok(!short.clamp, '没超上限不该有 clamp 标记');

  
  const byVid = rep.makeWindow(db, SITE, { r: '90', vid: 'v-abc' }, now);
  assert.strictEqual(byVid.days, 90, `纯 vid 查找不该收窄，实际 ${byVid.days}`);
  assert.ok(!byVid.clamp, '纯 vid 查找不该有 clamp 标记');

  
  const vidProv = rep.makeWindow(db, SITE, { r: '90', vid: 'v-abc', prov: '云南' }, now);
  assert.strictEqual(vidProv.days, F.FILTER_MAX_DAYS, 'vid+省份 要扫省份，必须收窄');

  ok(`筛选跨度限制: 无筛选 90 天不动；带筛选收到 ${F.FILTER_MAX_DAYS} 天并留标记；vid 精确查找例外`);
}


{
  const F = require('../lib/filter');
  const now = Math.floor(Date.now() / 1000);
  const w = rep.makeWindow(db, SITE, { r: '7', ip: '1.2.3.4' }, now);
  assert.ok(w.f.active, 'IP 条件应生效');

  const a = F.sessWhere(w);
  assert.ok(a.sql.some(s => /vid IN \(/.test(s)), `IP 筛选应转成 vid IN (...)，实际 ${JSON.stringify(a.sql)}`);

  
  assert.ok(w.f._ipVids !== undefined, '算过之后必须把结果存在窗口上');
  const cached = w.f._ipVids;
  const b = F.sessWhere(w);
  assert.strictEqual(w.f._ipVids, cached, '第二次调用不该重算 vid 列表');
  assert.deepStrictEqual(a.args, b.args, '两次生成的参数要一致');

  
  const full = F.detailWhere(w, 'v');
  assert.ok(full.sql.some(s => /v\.ip=\?/.test(s)), '完整 IP 必须用等值匹配（能走索引）');
  assert.ok(!full.sql.some(s => /v\.ip LIKE/.test(s)), '完整 IP 不该用 LIKE');

  const w2 = rep.makeWindow(db, SITE, { r: '7', ip: '1.2.3' }, now);
  const part = F.detailWhere(w2, 'v');
  assert.ok(part.sql.some(s => /v\.ip LIKE/.test(s)), '部分 IP 只能模糊匹配');

  ok('IP 筛选: vid 列表整窗口只算一次；完整 IP 走等值索引，部分 IP 才 LIKE');
}


{
  
  db.prepare('DELETE FROM agg_day').run();
  db.prepare('DELETE FROM sessions WHERE site_id=?').run(SITE.id);

  const ins = db.prepare(`INSERT INTO sessions (id,site_id,vid,start_ts,end_ts,pv,is_new)
    VALUES (?,?,?,?,?,?,1)`);
  const b12 = T.dayStartUtc('2026-10-12', TZ) + 3600;
  ins.run('k1', SITE.id, 'vv1', b12, b12 + 60, 3);
  ins.run('k2', SITE.id, 'vv1', b12 + 120, b12 + 180, 2);   
  ins.run('k3', SITE.id, 'vv2', b12 + 240, b12 + 300, 1);
  const b13 = T.dayStartUtc('2026-10-13', TZ) + 3600;
  ins.run('k4', SITE.id, 'vv2', b13, b13 + 60, 2);          
  ins.run('k5', SITE.id, 'vv3', b13 + 120, b13 + 180, 4);

  db.prepare(`INSERT INTO agg_day (day,site_id,dim,key,pv,pv_bot) VALUES (?,?,'category','direct',?,0)`)
    .run('2026-10-12', SITE.id, 6);
  db.prepare(`INSERT INTO agg_day (day,site_id,dim,key,pv,pv_bot) VALUES (?,?,'category','direct',?,0)`)
    .run('2026-10-13', SITE.id, 6);

  require('../lib/agg').refreshDayTotal(db, SITE.id, '2026-10-12', TZ, true);
  require('../lib/agg').refreshDayTotal(db, SITE.id, '2026-10-13', TZ, true);

  
  const w = rep.windowOf(SITE, {
    from: String(T.dayStartUtc('2026-10-11', TZ)), to: String(T.dayEndUtc('2026-10-13', TZ)),
  }, now);
  const t = rep.trend(db, SITE, w);
  assert.strictEqual(t.bucket, 'day');
  const d12 = t.series.find(x => x.k === '2026-10-12');
  assert.strictEqual(d12.uv, 2, `10-12 的 UV 应 2（三个会话两个 vid），实际 ${d12.uv}`);
  assert.strictEqual(d12.sessions, 3, `10-12 会话应 3，实际 ${d12.sessions}`);
  assert.strictEqual(d12.pv, 6, `10-12 PV 应 6，实际 ${d12.pv}`);

  
  const w2 = rep.windowOf(SITE, {
    from: String(T.dayStartUtc('2026-10-12', TZ)), to: String(T.dayEndUtc('2026-10-13', TZ)),
  }, now);
  const k2 = rep.kpi(db, SITE, w2);
  assert.strictEqual(k2.uv, 3, `跨两天的 UV 应 3（去重后），实际 ${k2.uv}`);

  ok('汇总表: 每日 UV/会话数从会话表单日重算；跨天 UV 实测去重（2+2=3，不是 4）');
}


{
  db.prepare('DELETE FROM sessions WHERE site_id=?').run(SITE.id);
  
  
  const ins = db.prepare(`INSERT INTO sessions (id,site_id,vid,start_ts,end_ts,pv,is_new,src_category,src_name)
    VALUES (?,?,?,?,?,?,1,'direct','direct')`);
  const base = T.dayStartUtc('2026-10-20', TZ);
  for (let i = 0; i < 120; i++) ins.run('pg' + String(i).padStart(3, '0'), SITE.id, 'v' + (i % 7), base + i * 60, base + i * 60 + 30, 1);
  
  for (let i = 0; i < 5; i++) ins.run('tie' + i, SITE.id, 'v0', base + 7200, base + 7230, 1);

  const w = rep.windowOf(SITE, {
    from: String(T.dayStartUtc('2026-10-20', TZ)), to: String(T.dayEndUtc('2026-10-20', TZ) + 86400 * 2),
  }, now);

  const bulk = rep.visits(db, SITE, w, { limit: 200 });
  assert.strictEqual(bulk.list.length, 125, `应有 125 条，实际 ${bulk.list.length}`);

  const paged = [];
  let cur = '', guard = 0;
  for (;;) {
    const pg = rep.visits(db, SITE, w, { limit: 50, cursor: cur });
    for (const r of pg.list) paged.push(r.id);
    if (!pg.hasMore || !pg.nextCursor) break;
    cur = pg.nextCursor;
    if (++guard > 20) throw new Error('翻页没停下来，nextCursor 可能没推进');
  }
  assert.strictEqual(paged.length, 125, `分页合计应 125 条，实际 ${paged.length}`);
  assert.strictEqual(new Set(paged).size, paged.length, '分页出现重复行');
  assert.deepStrictEqual(paged, bulk.list.map(r => r.id), '分页拼起来的顺序必须和一次性取全量一致');

  
  const ties = paged.filter(id => id.startsWith('tie'));
  assert.strictEqual(ties.length, 5, `同一秒的 5 条必须都在，实际 ${ties.length}`);

  ok('游标分页: 125 条翻 3 页不漏不重，同一秒的多条也不丢，顺序与全量一致');
}

console.log(OUT.join('\n'));

{
  
  const S2 = { id: 'rpt00002', tz_offset: TZ, domain: 'laolv.org' };
  db.prepare('INSERT INTO sites (id,name,domain,tz_offset,created_at) VALUES (?,?,?,?,?)')
    .run(S2.id, '频道站', S2.domain, TZ, 1);
  const base = L('2026-11-08 10:00');
  const rows = [];
  
  for (const [h, vids] of [['laolv.org', ['a1', 'a2', 'a3']], ['bbs.laolv.org', ['b1', 'b2', 'b3']], ['blog.laolv.org', ['c1', 'c2', 'c3']]]) {
    for (let i = 0; i < vids.length; i++) {
      rows.push({ ...mk(base + i * 60, { vid: vids[i], path: '/' + h.split('.')[0] }), host: h });
    }
  }
  
  rows.push({ ...mk(base + 400, { vid: 'botX', ua: 'GPTBot/1.0', cat: 'bot_ai', name: 'GPTBot', bot: true }), host: 'laolv.org' });
  ingest(db, rows, S2);

  const w = rep.windowOf(S2, { range: '7', from: String(base), to: String(base + 86400) }, base + 3600);
  const cs = rep.channelSplit(db, S2, w);
  assert.ok(cs.multi, '三个域名时应判定为多频道');
  assert.strictEqual(cs.rows.length, 3, `应分出 3 个频道，实际 ${cs.rows.length}`);
  const hosts = cs.rows.map(r => r.key).sort();
  assert.deepStrictEqual(hosts, ['bbs.laolv.org', 'blog.laolv.org', 'laolv.org']);
  assert.strictEqual(cs.total, 9, `总 PV 应 9（不含爬虫），实际 ${cs.total}`);
  for (const r of cs.rows) {
    assert.strictEqual(r.pv, 3, `${r.key} 应 3 PV，实际 ${r.pv}`);
    assert.strictEqual(r.uv, 3, `${r.key} 应 3 UV，实际 ${r.uv}`);
  }
  
  const w1 = rep.windowOf(SITE, { range: '90' }, now);
  const cs1 = rep.channelSplit(db, SITE, w1);
  assert.strictEqual(cs1.multi, false, '单域名站点不该显示频道分布');
  ok(`频道分布: 3 个域名各自 PV/UV 独立，爬虫不计入，总量 9 = 3+3+3`);
}


{
  db.prepare('UPDATE sites SET archived=1 WHERE id=?').run('rpt00002');
  const active = db.prepare('SELECT id FROM sites WHERE COALESCE(archived,0)=0').all().map(r => r.id);
  assert.ok(!active.includes('rpt00002'), '归档站点不该出现在在用列表');
  assert.ok(active.includes('rpt00001'), '在用站点必须还在列表');
  
  const n = db.prepare('SELECT COUNT(*) c FROM visits_202611 WHERE site_id=?').get('rpt00002').c;
  assert.ok(n > 0, '归档后明细必须保留，否则就是删除了');
  db.prepare('UPDATE sites SET archived=0 WHERE id=?').run('rpt00002');
  ok(`归档: 列表隐藏但数据保留（${n} 行明细仍在），可随时恢复`);
}

console.log(`\n全部通过: ${OUT.length} 组报表断言`);

db.close();
for (const f of [DB, DB + '-wal', DB + '-shm']) { try { fs.rmSync(f, { force: true }); } catch {} }
