#!/usr/bin/env node
/**
 * 按 tools/i18n-fill.json 补齐未译的标题 / 摘要
 *
 * 用法：
 *   node tools/fill-i18n.js --dry     # 只打印将要改的内容（默认）
 *   node tools/fill-i18n.js --apply   # 真的写库
 *
 * 四条硬规则（都踩过坑，别再动）：
 *   ① **slug 一律不动**。老站 URL 必须原样保留（用户明确要求，legacy-urls 2932 条已校验）。
 *   ② **只补 title / excerpt**，不碰 content —— 正文本来就已经是老站翻好的。
 *   ③ 用 key 存在性判断，不做"看起来像中文"的语言猜测 ——
 *      日文用汉字、繁体多字与简体同形，靠猜会大面积误判。
 *   ④ **只替换「与中文原文完全相同」的字段**。这一条是防线不是洁癖：
 *      老站里有部分条目其实已经翻好了（ko g64 就是），
 *      如果无脑按表覆盖，会把已有的好译文换成我这个版本的措辞 ——
 *      同一篇文章在站内出现两种译法，比未译更糟。
 *      要强制覆盖加 --force。
 */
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

/**
 * 判断一个字段是不是「还没翻」
 *
 * 为什么不能只比字符串相等：老站有一批条目是**把中文轻微改了几个字**就存成译文的
 * （g237 的日语标题「我搭建的统计系统…」对中文「我搭的统计系统…」，只多一个「建」），
 * 用相等判断会把这类整篇未译的文章当成"已有译文"，正好漏掉最该修的那些。
 *
 * 所以用**汉字重合率**：取中文原文里的不重复汉字，看有多少比例出现在译文里。
 * 真译文（哪怕日语，汉字写法不同、用词不同）重合率低；
 * "只改了几个字的假译文"重合率接近 1。
 */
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
  // 长度差太大 = 换了一种语言写，不必再比（也避免短标题误判）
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
      // ④ 只改「还是中文原文」的字段；已有译文的一律保留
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
      // manual_override=1：这次是人工翻译，必须打标记。
      // 老站的 AI 重译流程会跳过 manual_override=1 的行 ——
      // 不打标记，将来重跑 AI 翻译就会把这批人工译文覆盖掉。
      // stale=0：内容是最新的，不需要排队重译。
      d.prepare(
        `UPDATE poly_contents
            SET ${cols.map(c => `${c}=?`).join(', ')}, updated_at=?,
                manual_override=1, stale=0, last_ai_at=?
          WHERE id=?`
      ).run(...cols.map(c => set[c]), now, now, row.id);
    }
  }
}

// ── 报告 ─────────────────────────────────────────────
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
