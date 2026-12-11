'use strict';

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const APPLY = process.argv.includes('--apply');
const FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');


const BAD = /[^\x20-\x7e]/;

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

  const all = d.prepare("SELECT id, blog_id, status, title, slug FROM contents WHERE slug IS NOT NULL AND slug<>''").all();
  const posts = all.filter(r => BAD.test(String(r.slug)));

  const taken = new Set(all.map(r => String(r.slug)));
  const plan = [];
  for (const r of posts) {
    const want = 'p' + r.id;
    if (taken.has(want) && String(r.slug) !== want) {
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
      kids.push({ name: nm, existId: hit ? hit.id : 0, slug: slug || '' });
    }
    task2.push({ meta: m, kids });
  }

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

  const bak = backup(d);
  console.log('');
  console.log('备份：' + bak);

  d.exec(`CREATE TABLE IF NOT EXISTS url_alias (
    old_path   TEXT PRIMARY KEY,
    new_path   TEXT NOT NULL,
    old_url    TEXT NOT NULL DEFAULT '',
    kind       TEXT NOT NULL DEFAULT 'post',
    hits       INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`);

  d.exec('BEGIN');
  try {
    const ts = new Date().toISOString();
    for (const p of plan) {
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
        metas.push({ id, type: t.meta.type, name: k.name, slug: k.slug || '', blog_id: bid });
      }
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
