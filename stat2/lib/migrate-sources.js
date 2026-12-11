'use strict';

const A = require('./attr');

const looksHost = s => /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(String(s || ''));

function run(db) {
  const ver = db.prepare('PRAGMA user_version').get().user_version | 0;

  if (ver >= 5) return { skipped: true };
  if (ver === 4) {
    let renamed = 0;
    const pairs = db.prepare(`SELECT DISTINCT src_name, src_category FROM sessions
      WHERE src_name<>'' AND src_category IN ('search','ai','social','spam')`).all();
    const up = db.prepare('UPDATE sessions SET src_name=? WHERE src_name=? AND src_category=?');
    for (const p of pairs) {
      if (!/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(p.src_name)) continue;   // 已经是名字了
      const r = A.classify({ ref: 'https://' + p.src_name + '/', ua: '', siteDomain: '' });
      if (r.name && r.name !== p.src_name) renamed += up.run(r.name, p.src_name, p.src_category).changes;
    }
    db.exec('PRAGMA user_version = 5');
    return { renamed };
  }

  const pairs = db.prepare(`SELECT src_name, src_category, COUNT(*) n FROM sessions
    WHERE src_name<>'' GROUP BY 1,2`).all();

  const moves = [];   // { name, oldCat, newCat, newName }
  for (const p of pairs) {
    if (!looksHost(p.src_name)) continue;
    const r = A.classify({ ref: 'https://' + p.src_name + '/', ua: '', siteDomain: '' });
    if (!r.category || r.category === p.src_category) continue;
    if (p.src_category === 'internal' || r.category === 'internal') continue;
    moves.push({ name: p.src_name, oldCat: p.src_category, newCat: r.category, newName: r.name });
  }

  let sChanged = 0, aggChanged = 0;
  const upSess = db.prepare('UPDATE sessions SET src_category=? WHERE src_name=? AND src_category=?');
  for (const m of moves) {
    sChanged += upSess.run(m.newCat, m.name, m.oldCat).changes;
  }

  const srcRows = db.prepare(`SELECT day, site_id, key, pv, pv_bot FROM agg_day WHERE dim='src'`).all();
  const moveMap = new Map(moves.map(m => [m.name, m]));
  const subCat = db.prepare(`UPDATE agg_day SET pv=MAX(0,pv-?), pv_bot=MAX(0,pv_bot-?)
    WHERE day=? AND site_id=? AND dim='category' AND key=?`);
  const addCat = db.prepare(`INSERT INTO agg_day (day, site_id, dim, key, pv, pv_bot) VALUES (?,?,?,?,?,?)
    ON CONFLICT(day, site_id, dim, key) DO UPDATE SET pv=pv+excluded.pv, pv_bot=pv_bot+excluded.pv_bot`);
  const delSrc = db.prepare(`DELETE FROM agg_day WHERE day=? AND site_id=? AND dim='src' AND key=?`);
  const addSrc = db.prepare(`INSERT INTO agg_day (day, site_id, dim, key, pv, pv_bot) VALUES (?,?,?,?,?,?)
    ON CONFLICT(day, site_id, dim, key) DO UPDATE SET pv=pv+excluded.pv, pv_bot=pv_bot+excluded.pv_bot`);

  for (const r of srcRows) {
    const m = moveMap.get(r.key);
    if (!m) continue;
    subCat.run(r.pv, r.pv_bot, r.day, r.site_id, m.oldCat);
    addCat.run(r.day, r.site_id, 'category', m.newCat, r.pv, r.pv_bot);
    if (m.newName && m.newName !== m.name) {
      delSrc.run(r.day, r.site_id, r.key);
      addSrc.run(r.day, r.site_id, 'src', m.newName, r.pv, r.pv_bot);
    }
    aggChanged++;
  }

  db.exec('PRAGMA user_version = 4');
  const step2 = run(db);
  return { moves, sChanged, aggChanged, renamed: step2.renamed || 0 };
}

module.exports = { run, looksHost };
