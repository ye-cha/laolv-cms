'use strict';


const AI = require('../../blogsrv/lib/ai-content');

const AV = process.argv.slice(2);
const CMD = AV[0] || 'help';
function arg(name, dflt) {
  const i = AV.indexOf('--' + name);
  if (i < 0) return dflt;
  const v = AV[i + 1];
  return v && !v.startsWith('--') ? v : true;
}
const has = (n) => AV.includes('--' + n);

function table(rows, cols) {
  if (!rows.length) { console.log('（空）'); return; }
  const w = cols.map(c => Math.max(...[c[0], ...rows.map(r => String(c[1](r) == null ? '' : c[1](r)).length)]));
  console.log(cols.map((c, i) => c[0].padEnd(w[i])).join('  '));
  console.log(cols.map((c, i) => '-'.repeat(w[i])).join('  '));
  for (const r of rows) console.log(cols.map((c, i) => String(c[1](r) == null ? '' : c[1](r)).padEnd(w[i])).join('  '));
}

async function main() {
  const d = AI.db();
  AI.ensure(d);

  if (CMD === 'plan') {
    
    const low = Number(arg('if-low', 0)) || 0;
    if (low) {
      const have = d.prepare("SELECT COUNT(*) c FROM content_plan WHERE status='queued' AND due_at<=? AND due_at>?")
        .get(AI.nowBJ(7 * 86400), AI.nowBJ()).c;
      if (have >= low) { console.log('未来 7 天已有 ' + have + ' 条（阈值 ' + low + '），本次不新增。'); return; }
      console.log('未来 7 天只有 ' + have + ' 条（阈值 ' + low + '），补池。');
    }
    
    const apply = has('apply');
    const r = AI.planSeed({ weeks: Number(arg('weeks', 1)) || 1, dry: !apply });
    console.log('选题池' + (apply ? '已写入 ' : '试算（未写库）') + r.n + ' 条（--weeks ' + (arg('weeks', 1)) + '）');
    if (!apply) for (const s of r.sample) console.log('  ' + s[6] + '  ' + s[2] + '  《' + s[4] + '》');
    return;
  }

  if (CMD === 'list') {
    const st = String(arg('status', ''));
    const rows = d.prepare('SELECT p.*, b.subdomain FROM content_plan p LEFT JOIN blogs b ON b.id=p.blog_id'
      + (st ? ' WHERE p.status=?' : '') + ' ORDER BY p.due_at LIMIT 200')
      .all(...(st ? [st] : []));
    table(rows, [
      ['id', r => r.id], ['计划时间', r => r.due_at], ['人设', r => r.subdomain],
      ['状态', r => r.status], ['试', r => r.tries], ['题目', r => r.title],
      ['备注', r => String(r.note || '').slice(0, 40)],
    ]);
    return;
  }

  if (CMD === 'run') {
    const limit = Math.max(1, Number(arg('limit', 1)) || 1);
    const dry = has('dry');
    
    const force = has('force');
    
    const stale = d.prepare(`UPDATE content_plan
      SET status='queued', note=substr(note || ' | 超时复位 ', 1, 200)
      WHERE status='running' AND started_at<>'' AND started_at < ?`).run(AI.nowBJ(-40 * 60));
    if (stale.changes) console.log('（复位超时占用 ' + stale.changes + ' 条）');
    
    const now = AI.nowBJ();
    const rows = d.prepare(`SELECT p.*, b.subdomain FROM content_plan p JOIN blogs b ON b.id=p.blog_id
      WHERE p.status='queued' AND (?=1 OR p.due_at<=?) ORDER BY p.due_at LIMIT ?`)
      .all(force ? 1 : 0, now, limit);
    if (!rows.length) { console.log('没有到点的选题（当前 ' + now + '）。先 plan 或等时间到。'); return; }
    for (const row of rows) {
      d.prepare('UPDATE content_plan SET status=?, started_at=? WHERE id=?')
        .run('running', AI.nowBJ(), row.id);
      process.stdout.write(`▶ #${row.id} ${row.subdomain} 《${row.title}》 … `);
      const r = await AI.runOne(row, { dry });
      
      if (dry) d.prepare("UPDATE content_plan SET status='queued', started_at=? WHERE id=?").run('', row.id);
      if (r && r.ok && r.dry) {
        console.log('闸门通过（dry）风险=' + r.g.risk + ' 字数=' + AI.cnLen(AI.stripMd(r.art.body)));
      } else if (r && r.ok) {
        console.log(`已发布 content#${r.pub.contentId} /${r.pub.slug}.html 风险=${r.pub.risk}`);
      } else {
        console.log('未通过：' + ((r && r.why) || '未知'));
      }
    }
    return;
  }

  if (CMD === 'add') {
    
    const sub = String(arg('persona', '')).trim();
    const title = String(arg('title', '')).trim();
    const points = String(arg('points', '')).trim();
    const due = String(arg('due', '')).trim();
    if (!sub || !title) { console.log('用法：add --persona <子域> --title "题目" [--due "YYYY-MM-DD HH:MM"] [--points "要点；要点"]'); return; }
    const b = d.prepare("SELECT id, user_id, subdomain FROM blogs WHERE subdomain=?").get(sub);
    if (!b) {
      const all = d.prepare("SELECT subdomain FROM blogs WHERE subdomain<>''").all().map(r => r.subdomain);
      console.log('没有人设 ' + sub + '。可选：' + all.join(', '));
      return;
    }
    
    
    const toMin = (hhmm) => Number(String(hhmm).slice(0, 2)) * 60 + Number(String(hhmm).slice(3, 5));
    const minOf = (ts) => toMin(String(ts).slice(11, 16));
    let when = due;
    if (!when) {
      const dayMin = {};
      for (const r of d.prepare("SELECT due_at FROM content_plan WHERE status IN ('queued','running')").all()) {
        const k = String(r.due_at || '').slice(0, 10);
        if (!k) continue;
        (dayMin[k] = dayMin[k] || []).push(minOf(r.due_at));
      }
      const slots = ['07:23', '08:07', '12:41', '13:12', '19:34', '20:18', '21:47', '22:26'];
      const GAP = 30;
      for (let i = 1; i <= 7 && !when; i++) {
        const day = AI.nowBJ(i * 86400).slice(0, 10);
        const used = dayMin[day] || [];
        const s = slots.find(x => used.every(m => Math.abs(m - toMin(x)) >= GAP));
        if (s) when = day + ' ' + s + ':00';
      }
      if (!when) { console.log('未来 7 天每条槽都挤满了（每条间隔都要 ≥' + GAP + ' 分钟），请用 --due 指定时间'); return; }
    } else {
      
      if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(when)) {
        console.log('--due 要写成 "YYYY-MM-DD HH:MM"，收到的是：' + when); return;
      }
      if (when.length === 16) when += ':00';
      if (when < AI.nowBJ()) { console.log('--due 在过去：' + when + '（现在 ' + AI.nowBJ() + '）'); return; }
    }
    d.prepare(`INSERT INTO content_plan (blog_id, author_id, persona, kind, title, points, due_at, status, created_at)
      VALUES (?,?,?,?,?,?,?,'queued',?)`).run(b.id, b.user_id, sub, 'post', title, points, when, AI.nowBJ());
    d.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    console.log('已排入：' + when + '  ' + sub + '  《' + title + '》');
    return;
  }

  if (CMD === 'review') {
    const st = String(arg('state', ''));
    const rows = d.prepare(`SELECT r.*, c.title, c.slug, c.status st FROM ai_review r
      LEFT JOIN contents c ON c.id=r.content_id`
      + (st ? ' WHERE r.state=?' : '') + " ORDER BY CASE r.risk WHEN 'high' THEN 0 WHEN 'mid' THEN 1 ELSE 2 END, r.id DESC LIMIT 100")
      .all(...(st ? [st] : []));
    table(rows, [
      ['id', r => r.id], ['风险', r => r.risk], ['状态', r => r.state], ['人设', r => r.persona],
      ['文章', r => String(r.title || '').slice(0, 22)], ['正文状态', r => r.st || '-'],
      ['命中', r => { try { return JSON.parse(r.hits || '[]').slice(0, 4).join(','); } catch (e) { return ''; } }],
    ]);
    const pend = d.prepare("SELECT COUNT(*) c FROM ai_review WHERE state='pending'").get().c;
    const hold = d.prepare("SELECT COUNT(*) c FROM ai_review WHERE state='hold'").get().c;
    console.log(`\n待处理 ${pend} 条，待决策(high) ${hold} 条`);
    return;
  }

  if (CMD === 'act') {
    const r = AI.reviewAct(Number(arg('id', 0)), String(arg('action', '')), String(arg('by', 'cli')));
    console.log(r.ok ? `已处理 #${r.id} → ${r.action}` : '失败：' + r.err);
    return;
  }

  console.log(`用法：
  plan   --weeks 1 [--apply] [--if-low 12]  生成选题池（不给 --apply 只试算）
  add    --persona puer_cang --title "题目" [--due "YYYY-MM-DD HH:MM"] [--points "要点；要点"]
  list   [--status queued]        看选题池
  run    --limit 2 [--dry] [--force]  跑流水线（八道闸门 → 直接发布 → 进待审）
  review [--state pending]        看待审队列
  act    --id 3 --action hidden --by laolv`);
}

main().catch(e => { console.error(e && e.stack || e); process.exit(1); });
