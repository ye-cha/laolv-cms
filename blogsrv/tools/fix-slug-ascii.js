'use strict';
/**
 * 把地址栏里的中文清掉（2026-12-05 老吕第 7 条）。
 *
 * 老吕原话：「不能出现这样的链接
 *   （https://laolv.chake.org/%E6%B5%8B%E8%AF%95...让茶小二给我写一篇文章.html），
 *   要么是ID，要么是slug（用户填入）。还有这个页面tag也有问题。」
 *
 * 这个脚本负责**存量数据**那部分，分两段：
 *
 *   ① 文章：`contents.slug` 是非 ASCII 的 → 改成 `p<id>`，
 *      并把老地址写进 `url_alias`（`server.js` 的 404 分支会拿它 301）。
 *      ★ 新文章已经由 `createContent` 兜住了 —— 中文标题拿不出 ASCII 就直接落 `p<id>`。
 *
 *   ② 标签：`metas.name` 里带逗号的 → 拆成多个标签（「茶小二,熟茶」→「茶小二」+「熟茶」），
 *      关联一起搬过去。
 *      ★ 标签的 slug **不动**：前台地址由 `db.js` 的 `metaSlug()` 出 `t<id>`，
 *        老地址（/tag/<中文>/）还能用精确匹配打开。改数据反而要再补 301。
 *
 * 用法：
 *   node blogsrv/tools/fix-slug-ascii.js            只看不动（默认）
 *   node blogsrv/tools/fix-slug-ascii.js --apply    真写，写前自动 VACUUM INTO 备份
 *
 * 环境：
 *   CONTENT_DB 覆盖库路径（线上 `/opt/chake-blog/data/content.db`）
 */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const APPLY = process.argv.includes('--apply');
const FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');

/** 非 ASCII = 地址里必然被百分号编码（`%E6%B5%8B`）。只放行可打印 ASCII。 */
const BAD = /[^\x20-\x7e]/;
/** 标签名里的分隔符，与 `shared/tag-slug.js` 的 `parse()` 同一套。 */
const SPLIT = /[,，;；\n]/;

function stamp() {
  const t = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return t.getFullYear() + p(t.getMonth() + 1) + p(t.getDate()) + '-' +
    p(t.getHours()) + p(t.getMinutes()) + p(t.getSeconds());
}

function asciiSlugOf(s) {
  return String(s || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

function backup(d) {
  const dir = path.join(path.dirname(FILE), 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const to = path.join(dir, 'content-' + stamp() + '-pre-slugfix.db');
  /* VACUUM INTO 是 SQLite 自己的热备份：不用停服务，也不会拷到写了一半的页。 */
  d.exec(`VACUUM INTO '${to.replace(/'/g, "''")}'`);
  return to;
}

function main() {
  if (!fs.existsSync(FILE)) {
    console.error('找不到库：' + FILE);
    process.exit(1);
  }
  const d = new DatabaseSync(FILE);
  d.exec('PRAGMA busy_timeout = 5000');

  /* ── 计划 ─────────────────────────────────────────────────────────── */
  const all = d.prepare("SELECT id, blog_id, status, title, slug FROM contents WHERE slug IS NOT NULL AND slug<>''").all();
  const posts = all.filter(r => BAD.test(String(r.slug)));

  const taken = new Set(all.map(r => String(r.slug)));
  const plan = [];
  for (const r of posts) {
    const want = 'p' + r.id;
    if (taken.has(want) && String(r.slug) !== want) {
      /* 真撞了就别猜：宁可留着让人工定，也不要悄悄覆盖别人的地址。 */
      console.log(`! 跳过 id=${r.id}：${want} 已被占用（现有 slug=${r.slug}）`);
      continue;
    }
    taken.add(want);
    plan.push({ ...r, next: want });
  }

  const metas = d.prepare('SELECT id, type, name, slug, blog_id FROM metas').all();
  const commaMetas = metas.filter(m => SPLIT.test(String(m.name || '')));
  const task2 = [];
  for (const m of commaMetas) {
    const parts = String(m.name).split(SPLIT).map(s => s.trim()).filter(Boolean);
    if (parts.length < 2) continue;
    const kids = [];
    for (const nm of parts) {
      const hit = metas.find(x => x.type === m.type && String(x.name) === nm);
      let slug = hit ? hit.slug : asciiSlugOf(nm);
      /* 新建的标签也要有合法 slug：中文名拿不出 ASCII → 先留空，插入后回填 t<id>。 */
      kids.push({ name: nm, existId: hit ? hit.id : 0, slug: slug || '' });
    }
    task2.push({ meta: m, kids });
  }

  /* ── 报告 ─────────────────────────────────────────────────────────── */
  console.log('库：' + FILE);
  console.log('');
  console.log(`① 文章 slug 非 ASCII：${plan.length} 条`);
  for (const p of plan) console.log(`   id=${p.id} blog=${p.blog_id} 「${p.title}」`);
  for (const p of plan) console.log(`     /${p.slug}.html  →  /${p.next}.html  (301)`);
  console.log('');
  console.log(`② 名字带逗号的标签：${task2.length} 条`);
  for (const t of task2) {
    console.log(`   id=${t.meta.id} 「${t.meta.name}」 → ` +
      t.kids.map(k => `「${k.name}」${k.existId ? '(已有#' + k.existId + ')' : '(新建)'}`).join(' + '));
  }

  if (!APPLY) {
    console.log('');
    console.log('（只看不动。加 --apply 真写。）');
    return;
  }
  if (!plan.length && !task2.length) {
    console.log('');
    console.log('没有要改的，退出。');
    return;
  }

  /* ── 落盘 ─────────────────────────────────────────────────────────── */
  const bak = backup(d);
  console.log('');
  console.log('备份：' + bak);

  /* url_alias 可能还不存在（从没走过导入流程的库）。 */
  d.exec(`CREATE TABLE IF NOT EXISTS url_alias (
    old_path   TEXT PRIMARY KEY,
    new_path   TEXT NOT NULL,
    old_url    TEXT NOT NULL DEFAULT '',
    kind       TEXT NOT NULL DEFAULT 'post',
    hits       INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`);

  /* ★ 一个事务包完：一半改完一半没改，前台会出现"有的文章能开、有的 404"，
     而 404 和"本来就没有"长得一模一样，排查起来最费时间。 */
  d.exec('BEGIN');
  try {
    const ts = new Date().toISOString();
    for (const p of plan) {
      /* 老地址记成**解码后**的路径：`server.js` 拿到的 pathname 是 decodeURIComponent 过的。 */
      const oldPath = '/' + p.slug + '.html';
      const newPath = '/' + p.next + '.html';
      d.prepare(`INSERT INTO url_alias (old_path,new_path,old_url,kind,hits,created_at)
                 VALUES (?,?,?,'post',0,?)
                 ON CONFLICT(old_path) DO UPDATE SET new_path=excluded.new_path`)
        .run(oldPath, newPath, '/' + encodeURIComponent(String(p.slug)) + '.html', ts);
      d.prepare('UPDATE contents SET slug=? WHERE id=?').run(p.next, p.id);
    }

    for (const t of task2) {
      const ids = [];
      for (const k of t.kids) {
        if (k.existId) { ids.push(k.existId); continue; }
        const bid = Number(t.meta.blog_id || 0);
        const max = d.prepare('SELECT COALESCE(MAX("order"),0) o FROM metas WHERE type=? AND COALESCE(blog_id,1)=?')
          .get(t.meta.type, bid).o;
        const r = d.prepare(
          `INSERT INTO metas (type, name, name_en, names_i18n, slug_i18n, slug, parent, description,
                              "order", count, created_at, updated_at, blog_id)
           VALUES (?,?,?,NULL,NULL,?,0,'',?,0,?,?,?)`
        ).run(t.meta.type, k.name, k.name, k.slug || '', max + 1, ts, ts, bid);
        const id = Number(r.lastInsertRowid);
        if (!k.slug) {
          d.prepare('UPDATE metas SET slug=? WHERE id=?')
            .run((t.meta.type === 'category' ? 'c' : 't') + id, id);
        }
        ids.push(id);
        /* 放进快照：同一条命令里若有两个「a,b」的标签，第二个能找到第一个建出来的「a」。 */
        metas.push({ id, type: t.meta.type, name: k.name, slug: k.slug || '', blog_id: bid });
      }
      /* 关联搬过去（PK 是 (content_id, meta_id)，重复的直接忽略）。 */
      const rels = d.prepare('SELECT content_id,"order" FROM relationships WHERE meta_id=?').all(t.meta.id);
      let moved = 0;
      for (const rel of rels) {
        for (const id of ids) {
          const q = d.prepare('INSERT OR IGNORE INTO relationships (content_id,meta_id,"order") VALUES (?,?,?)')
            .run(rel.content_id, id, rel.order);
          moved += Number(q.changes);
        }
      }
      d.prepare('DELETE FROM relationships WHERE meta_id=?').run(t.meta.id);
      d.prepare('DELETE FROM metas WHERE id=?').run(t.meta.id);
      /* 顺手把 count 填对。前台计数其实是子查询现算的（`db.js` 的 allTags/tags），
         `metas.count` 只在个别导出的地方被读 —— 空着 0 会让那种地方显示"0 篇"。 */
      for (const id of ids) {
        d.prepare(`UPDATE metas SET count=(
          SELECT COUNT(*) FROM relationships r JOIN contents c ON c.id=r.content_id
           WHERE r.meta_id=metas.id AND c.status='publish') WHERE id=?`).run(id);
      }
      console.log(`   ✓ 拆开「${t.meta.name}」→ ${ids.map(i => '#' + i).join(' ')}，搬了 ${moved} 条关联`);
    }
    d.exec('COMMIT');
    console.log('');
    console.log(`完成：文章 ${plan.length} 条，标签 ${task2.length} 条。`);
  } catch (e) {
    d.exec('ROLLBACK');
    throw e;
  }
}

main();
