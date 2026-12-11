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
    /* ★ `--if-low N`：未来 7 天已有 ≥N 条就什么都不做。
       为什么需要：周一 cron 会按"下周 7 天"重新算一遍，而池子里**已经有**上周留下的
       未来几天选题 —— 不加这道闸，每周一都在同一个日期区间叠加 18 条，
       题目重复、密度翻倍，而两份都合法、都查不出错。 */
    const low = Number(arg('if-low', 0)) || 0;
    if (low) {
      const have = d.prepare("SELECT COUNT(*) c FROM content_plan WHERE status='queued' AND due_at<=? AND due_at>?")
        .get(AI.nowBJ(7 * 86400), AI.nowBJ()).c;
      if (have >= low) { console.log('未来 7 天已有 ' + have + ' 条（阈值 ' + low + '），本次不新增。'); return; }
      console.log('未来 7 天只有 ' + have + ' 条（阈值 ' + low + '），补池。');
    }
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
      /* ★ dry 试跑跑完必须把状态放回 queued —— runOne 在 dry 分支直接 return，
         不写 done，于是一条试跑过的选题会永远停在 running，直到 40 分钟后被复位。
         「试跑」不该改变任何状态。 */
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
    /* ★ 「选题池要人定」的入口（2026-12-04）。
       老吕每周一定 20 个题 —— 但如果没有一个不用写 SQL 的入口，
       那句设计就只能停在文档里，最后还是模板轮转。
       用法：add --persona puer_cang --title "存茶第三年我换了什么" [--due "2026-12-08 20:30"] [--points "为什么换；换完差在哪"] */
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
    /* 不给时间就排到「明天的那条空槽」—— 但「不撞分钟」是不够的判据：
       明天 07:22 已经有一条，我的槽 07:23 就不算"撞"，于是两条差一分钟先后发出去
       （cron 每 15 分钟一趟，07:30 那一趟会把两条都捞出来）—— 这比晚一天发更像刷量。
       ⇒ 改成要求与当天任一条至少隔 30 分钟；当天塞不下就往后挪一天。 */
    /* ★ 这里必须分成两个函数：`'07:23'` 和 `'2026-12-05 07:22:00'` 的切片位置不同。
       第一版写成一个 toMin(s) 取 slice(11,13)，传进去的是 `'07:23'` ⇒ 切出空串 ⇒
       Number('')=0 ⇒ 和谁比都是「差得远」⇒ 所有槽都"空"，永远选第一条。
       这种错不会报错，只会让 30 分钟间隔静默失效。 */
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
      /* --due 传进来的是人写的 'YYYY-MM-DD HH:MM'，库里其余行都是 'YYYY-MM-DD HH:MM:SS'。
         少两秒不影响"到点会发"，但两种格式混在一个字段里，以后按 due_at 排序/比较就是雷。 */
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
