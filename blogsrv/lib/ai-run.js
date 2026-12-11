'use strict';
/* ============================================================================
   ai-run.js —— AI 内容流水线的命令行入口（2026-12-04）
   ----------------------------------------------------------------------------
   ★ 为什么是命令行而不是网页按钮：
     这条流水线要跑在 cron 上（每天几次、凌晨也要发），
     做成网页按钮就得有人点 —— 那就不叫"自动更新"了。
     网页只留两件事：看已发布的、下架。写和发都由这里做。

   用法（在 43.155.168.125 上，node ≥22）：
     /opt/node22/bin/node tools/ai-run.js plan   --weeks 1 [--apply]
     /opt/node22/bin/node tools/ai-run.js list   [--status queued]
     /opt/node22/bin/node tools/ai-run.js run    --limit 2 [--dry]
     /opt/node22/bin/node tools/ai-run.js review [--state pending]
     /opt/node22/bin/node tools/ai-run.js act    --id 3 --action hidden --by laolv
   ========================================================================== */

const AI = require('../lib/ai-content');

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
    /* 不传 --apply 就是**真的**不写库（只算条数与样张）。
       第一版这里打印了「未写库」却照样 INSERT —— 打印的话和实际动作必须一致。 */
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
    /* --force：忽略"到点没有"。人工补发是真实场景（今天漏了一条、想立刻见效果） */
    const force = has('force');
    /* ★ 复位僵尸：上一条进程被杀（OOM/重启/Ctrl-C）时，选题永远停在 running，
       cron 只看 queued ⇒ 那条再也不会被跑，而且不报错。
       超过 40 分钟还在 running 的，认它已经死了，退回 queued 并在 note 里留痕。 */
    const stale = d.prepare(`UPDATE content_plan
      SET status='queued', note=substr(note || ' | 超时复位 ', 1, 200)
      WHERE status='running' AND started_at<>'' AND started_at < ?`).run(AI.nowBJ(-40 * 60));
    if (stale.changes) console.log('（复位超时占用 ' + stale.changes + ' 条）');
    /* 只跑"到点了"的；没到点的排进去没意义（真人作息就是错开的） */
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
  plan   --weeks 1 [--apply]      生成选题池
  list   [--status queued]        看选题池
  run    --limit 2 [--dry] [--force]  跑流水线（八道闸门 → 直接发布 → 进待审）
  review [--state pending]        看待审队列
  act    --id 3 --action hidden --by laolv`);
}

main().catch(e => { console.error(e && e.stack || e); process.exit(1); });
