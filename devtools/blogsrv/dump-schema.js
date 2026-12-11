const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(process.argv[2], { readOnly: true });
const t = db.prepare("SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND sql IS NOT NULL ORDER BY name").all();
const idx = db.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND sql IS NOT NULL ORDER BY name").all();
const out = ['BEGIN;'];
for (const x of t) out.push(x.sql.replace(/^CREATE TABLE /, 'CREATE TABLE IF NOT EXISTS ') + ';');
for (const x of idx) out.push(x.sql.replace(/^CREATE (UNIQUE )?INDEX /, (m, u) => 'CREATE ' + (u || '') + 'INDEX IF NOT EXISTS ') + ';');
out.push('COMMIT;');
process.stdout.write(out.join('\n') + '\n');
