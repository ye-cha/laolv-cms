'use strict';


const D = require('../../../dirsrv/lib/db');
const R = require('../../../dirsrv/lib/rss');
const TAGS = require('./tags');

const FILES = ['a-tech', 'b-design', 'c-think', 'd-life'];
const CONCURRENCY = 6;


const SNIFF = require('../../../dirsrv/lib/sniff');
const sniffProgram = SNIFF.sniffProgram;
const sniffLang = SNIFF.sniffLang;



async function sniff(name, url) {
  try {
    const resp = await R.fetchText(url, {
      accept: 'text/html,application/xhtml+xml,*/*;q=0.8', max: 160 * 1024, timeout: 9000,
    });
    if (!resp || !resp.body) return { program: 'custom', lang: 'zh', note: '空响应' };
    if (resp.status >= 400) return { program: 'custom', lang: 'zh', note: 'HTTP ' + resp.status };
    return {
      program: sniffProgram(resp.body),
      lang: sniffLang(resp.body),
      note: '',
    };
  } catch (e) {
    return { program: 'custom', lang: 'zh', note: String(e && e.message || e) };
  }
}


async function sniffAll(list) {
  const out = new Array(list.length);
  let i = 0;
  const worker = async () => {
    while (i < list.length) {
      const k = i++;
      out[k] = await sniff(list[k][0], list[k][1]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, list.length) }, worker));
  return out;
}


function slugFromUrl(origin, name) {
  try {
    const h = new URL(origin).hostname.replace(/^www\./, '').toLowerCase();
    const parts = h.split('.');
    const COMMON = new Set(['github', 'gitlab', 'netlify', 'vercel', 'pages', 'blogspot', 'wordpress', 'neocities', 'notion']);
    let base = parts.length >= 2 ? parts[parts.length - 2] : parts[0];
    if (COMMON.has(base) && parts.length >= 3) base = parts[parts.length - 3];
    return D.slugify(base || 'blog');
  } catch (e) {
    return D.slugify(name);
  }
}

function load() {
  const all = [];
  for (const f of FILES) {
    const rows = require('./' + f + '.js');
    for (const r of rows) all.push(r);
  }
  return all;
}


function relangFromArticles() {
  const sites = D.db.prepare("SELECT id, name FROM sites WHERE reviewed_by = 'seed-more'").all();
  const q = D.db.prepare('SELECT title FROM articles WHERE site_id = ? ORDER BY published_at DESC LIMIT 12');
  const up = D.db.prepare('UPDATE sites SET lang = ? WHERE id = ?');
  let changed = 0;
  for (const s of sites) {
    const titles = q.all(s.id).map(r => r.title || '').filter(Boolean);
    if (titles.length < 3) continue;   
    const noCjk = titles.filter(t => !/[\u4e00-\u9fa5]/.test(t)).length;
    const lang = noCjk / titles.length >= 0.5 ? 'bilingual' : 'zh';
    up.run(lang, s.id);
    if (lang !== 'zh') {
      console.log('  语言复核：', s.name, '→', lang, `${noCjk}/${titles.length} 条标题无汉字`);
      changed += 1;
    }
  }
  return changed;
}

async function main() {
  const dry = process.argv.includes('--dry');
  const grab = process.argv.includes('--grab');
  const rows = load();

  const cats = D.cats('blog');
  const catId = {};
  for (const c of cats) catId[c.slug] = c.id;

  
  
  const badCat = [...new Set(rows.map(r => r[3]).filter(s => !catId[s]))];
  if (badCat.length) {
    console.error('× 未知分类：', badCat.join(', '), '\n  库内已有：', Object.keys(catId).join(' '));
    process.exit(1);
  }

  console.log(`读取 ${rows.length} 个站，嗅探首页…`);
  const t0 = Date.now();
  const sniffs = await sniffAll(rows);
  console.log(`嗅探完成，用时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);

  const prog = {}, lang = {};
  rows.forEach((r, i) => {
    prog[sniffs[i].program] = (prog[sniffs[i].program] || 0) + 1;
    lang[sniffs[i].lang] = (lang[sniffs[i].lang] || 0) + 1;
  });
  console.log('程序分布：', JSON.stringify(prog));
  console.log('语言分布：', JSON.stringify(lang));
  const failed = rows.filter((r, i) => sniffs[i].note);
  if (failed.length) {
    console.log(`嗅探失败 ${failed.length} 个（写 custom / zh）：`);
    failed.forEach((r, i) => {
      
      if (i < 12) console.log('  ·', r[0], sniffs[rows.indexOf(r)].note);
    });
  }

  if (dry) {
    rows.forEach((r, i) => {
      const s = sniffs[i];
      console.log([r[3].padEnd(9), s.program.padEnd(10), s.lang.padEnd(10), r[4].padEnd(8), r[5].padEnd(11), r[0]].join(' '));
    });
    return;
  }

  let added = 0, patched = 0, facetSet = 0, tagsSet = 0;
  rows.forEach((r, i) => {
    const [name, url, rss, cat, angle, who, intro, story] = r;
    let origin;
    try { origin = new URL(url).origin; } catch (e) { console.log('× bad url', url); return; }
    const s = sniffs[i];
    const existing = D.db.prepare('SELECT id FROM sites WHERE url = ?').get(origin);

    let id;
    if (existing) {
      
      
      id = existing.id;
      
      
      
      
      const old = D.db.prepare('SELECT program FROM sites WHERE id = ?').get(id);
      const upgrade = old && (old.program === '' || old.program === 'unknown'
        || (old.program === 'custom' && s.program !== 'custom'));
      D.db.prepare(`
        UPDATE sites SET
          story       = CASE WHEN story = '' THEN ? ELSE story END,
          rss         = CASE WHEN rss = '' THEN ? ELSE rss END,
          program     = CASE WHEN ? THEN ? ELSE program END,
          category_id = CASE WHEN category_id = 0 THEN ? ELSE category_id END
        WHERE id = ?`).run(story || '', rss || '', upgrade ? 1 : 0, s.program, catId[cat] || 0, id);
      patched += 1;
    } else {
      const slug = D.uniqueSlug(slugFromUrl(origin, name));
      const info = D.db.prepare(`
        INSERT INTO sites (slug, name, url, rss, intro, story, program, lang, category_id,
                           status, created_at, reviewed_at, reviewed_by, last_post_at)
        VALUES (?,?,?,?,?,?,?,?,?,'approved',?,?,'seed-more',0)`)
        .run(slug, name, origin, rss || '', intro.slice(0, 240), story || '',
          s.program, s.lang, catId[cat] || 0, D.now(), D.now());
      id = Number(info.lastInsertRowid);
      added += 1;
    }

    
    
    D.setSiteFacet(id, 'angle', [angle]);
    D.setSiteFacet(id, 'who', [who]);

    
    
    if (TAGS[origin] && !D.tagsOfSite(id).length) {
      D.setSiteTags(id, TAGS[origin]);
      tagsSet += 1;
    }
    facetSet += 1;
  });

  const st = D.stats();
  console.log(`导入：新增 ${added}，已存在补齐 ${patched}，维度赋值 ${facetSet}，标签 ${tagsSet}`);
  console.log(`库内：已收录 ${st.approved} 个站、${st.articles} 篇文章、${st.tags} 个标签`);

  if (grab) {
    const W = require('../../../dirsrv/lib/worker');
    const r = await W.runOnce(120);
    console.log('抓取：', JSON.stringify({
      checked: r.checked, ok: r.ok, suspect: r.suspect, dead: r.dead, added: r.added,
    }));
    const n = relangFromArticles();
    console.log(`语言复核：${n} 个站改标为双语`);
    console.log('库内：', JSON.stringify(D.stats()));
  }
}

if (require.main === module) main().catch(e => { console.error(e); process.exit(1); });
module.exports = { sniff, sniffProgram, sniffLang, slugFromUrl, load, relangFromArticles };
