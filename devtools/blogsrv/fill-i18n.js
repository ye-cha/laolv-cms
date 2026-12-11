#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DB_FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');
const MAP_FILE = path.join(__dirname, 'i18n-fill.json');
const APPLY = process.argv.includes('--apply');
const FORCE = process.argv.includes('--force');

const map = JSON.parse(fs.readFileSync(MAP_FILE, 'utf8'));
const d = new DatabaseSync(DB_FILE);
d.exec('PRAGMA busy_timeout = 5000');

const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
let plan = 0, miss = 0, same = 0, kept = 0;
const changes = [];


const HAN = /[\u4e00-\u9fff]/g;
function hanOverlap(translated, zh) {
  const zhChars = new Set(zh.match(HAN) || []);
  if (!zhChars.size) return 0;
  const tChars = new Set(translated.match(HAN) || []);
  let hit = 0;
  for (const c of zhChars) if (tChars.has(c)) hit++;
  return hit / zhChars.size;
}
function isUntranslated(translated, zh) {
  if (!translated) return !!zh;
  if (!zh) return false;
  if (translated.trim() === zh.trim()) return true;
  
  const ratio = translated.length / zh.length;
  if (ratio < 0.5 || ratio > 2.2) return false;
  return hanOverlap(translated, zh) > 0.65;
}


for (const [lang, items] of Object.entries(map)) {
  if (lang.startsWith('_')) continue;
  for (const [gid, fields] of Object.entries(items)) {
    const row = d.prepare(
      `SELECT p.id, p.title, p.excerpt, p.content,
              c.title AS zt, c.excerpt AS ze, c.content AS zc
         FROM poly_contents p JOIN contents c ON c.id = p.group_id
        WHERE p.group_id=? AND p.lang=? AND p.status='publish'`
    ).get(Number(gid), lang);
    if (!row) {
      console.log(`  ✗ 找不到 ${lang} g${gid} 的译文行`);
      miss++;
      continue;
    }
    const set = {};
    for (const k of ['title', 'excerpt', 'content']) {
      if (fields[k] === undefined) continue;
      const old = (row[k] || '');
      if (old === fields[k]) { same++; continue; }
      
      const zhKey = k === 'title' ? 'zt' : k === 'excerpt' ? 'ze' : 'zc';
      const zh = (row[zhKey] || '');
      if (!FORCE && !isUntranslated(old, zh)) {
        console.log(`  · 跳过 ${lang} g${gid} ${k}（已有译文，不覆盖）`);
        kept++;
        continue;
      }
      set[k] = fields[k];
    }
    if (!Object.keys(set).length) continue;

    plan++;
    changes.push({ pid: row.id, lang, gid, set, oldTitle: row.title, oldExcerpt: row.excerpt });

    if (APPLY) {
      const cols = Object.keys(set);
      
      
      
      
      d.prepare(
        `UPDATE poly_contents
            SET ${cols.map(c => `${c}=?`).join(', ')}, updated_at=?,
                manual_override=1, stale=0, last_ai_at=?
          WHERE id=?`
      ).run(...cols.map(c => set[c]), now, now, row.id);
    }
  }
}


for (const c of changes) {
  console.log(`\n[${c.lang}] g${c.gid}  (pid ${c.pid})`);
  if (c.set.title !== undefined) {
    console.log(`   title  : ${c.oldTitle}`);
    console.log(`         →  ${c.set.title}`);
  }
  if (c.set.excerpt !== undefined) {
    const o = (c.oldExcerpt || '').replace(/\s+/g, ' ').slice(0, 60);
    console.log(`   excerpt: ${o}…`);
    console.log(`         →  ${c.set.excerpt.replace(/\s+/g, ' ').slice(0, 60)}…`);
  }
}

console.log('\n────────────────────────────');
console.log(`${APPLY ? '已写入' : '将修改'} ${plan} 条；未找到 ${miss} 条；与现状相同 ${same} 项；已有译文保留 ${kept} 项`);
if (!APPLY) console.log('（这是预览。确认无误后加 --apply 真正写库）');
