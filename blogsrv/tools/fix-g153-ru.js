#!/usr/bin/env node
/**
 * 把 g153（猪八戒的猪）俄语版的**开头 37 段**换成人译
 *
 * 背景：这篇 3 万字小说，俄语版其实早就翻完了 181 段（到结尾"未完但无续~~"），
 *       只有开头 37 段（4409 字）还是中文。之前误判成"整篇只翻了 3%"，
 *       是按汉字总量估的 —— 中文字密度远高于俄语，汉字数会严重低估进度。
 *
 * 做法：按 \n\n 切段 → 替换前 37 段 → 原样拼回。
 *       不整篇重写（会动到已翻好的 181 段，风险大且没必要）。
 *
 * 用法：node tools/fix-g153-ru.js [--apply]
 */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DB_FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');
const HEAD = JSON.parse(fs.readFileSync(path.join(__dirname, 'g153-ru-head.json'), 'utf8'));
const APPLY = process.argv.includes('--apply');

const d = new DatabaseSync(DB_FILE);
d.exec('PRAGMA busy_timeout = 5000');

const row = d.prepare("SELECT id, content, title FROM poly_contents WHERE group_id=153 AND lang='ru'").get();
if (!row) { console.error('找不到 g153 俄语行'); process.exit(1); }

const paras = row.content.split(/\n{2,}/);
const HAN = /[\u4e00-\u9fff]/g, CYR = /[\u0400-\u04ff]/g;

// 再确认一次：前 N 段确实是中文，之后确实是俄语
let lastZh = -1;
for (let i = 0; i < paras.length; i++) {
  const h = (paras[i].match(HAN) || []).length;
  const c = (paras[i].match(CYR) || []).length;
  if (h > 3 && c < 5) lastZh = i;
}

console.log('库里段落 ' + paras.length + '，中文段落到索引 ' + lastZh + '（共 ' + (lastZh + 1) + ' 段）');
console.log('待替换译文 ' + HEAD.length + ' 段');

if (HEAD.length !== lastZh + 1) {
  console.error('✗ 段数不匹配：库里 ' + (lastZh + 1) + ' 段，译文 ' + HEAD.length + ' 段');
  process.exit(1);
}

const out = [...HEAD, ...paras.slice(lastZh + 1)].join('\n\n');
const leftHan = (out.match(HAN) || []).length;

console.log('替换后：总 ' + out.length + ' 字符，残余汉字 ' + leftHan);
if (leftHan > 20) {
  console.error('✗ 替换后仍有较多汉字（' + leftHan + '），检查是否漏段');
  process.exit(1);
}

if (APPLY) {
  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
  // manual_override=1：人工译文，AI 重译会跳过，不会被覆盖
  d.prepare('UPDATE poly_contents SET content=?, updated_at=?, manual_override=1, stale=0 WHERE id=?')
    .run(out, now, row.id);
  console.log('✓ 已写入（manual_override=1）');
} else {
  console.log('（预览。加 --apply 写库）');
}
