#!/usr/bin/env node

const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DB_FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');
const APPLY = process.argv.includes('--apply');
const now = new Date().toISOString().replace('T', ' ').slice(0, 19);


const JA = {
  'QQ群': 'QQグループ', '七夕': '七夕', '个人经历': '個人の体験', '中国文化': '中国文化',
  '中国茶': '中国茶', '云南': '雲南', '云南茶': '雲南茶', '云南茶文化': '雲南の茶文化',
  '人物故事': '人物の物語', '众筹': 'クラウドファンディング', '众筹茶': 'クラウドファンディング茶',
  '假老茶': '偽の古茶', '健康茶': '健康茶', '内容创作': 'コンテンツ制作', '创作指南': '制作ガイド',
  '初心': '初心', '初见': '初めての出会い', '前夜': '前夜', '发酵': '発酵',
  '口感': '口当たり', '口感分析': '口当たり分析', '古树熟茶': '古樹の熟茶', '古树茶': '古樹茶',
  '台地茶': '台地茶', '名山茶': '名山茶', '品茶': 'お茶の試飲', '品饮指南': '試飲ガイド',
  '唐寅': '唐寅', '商业隐喻': 'ビジネスの隠喩', '国学': '国学', '多语言': '多言語',
  '孤独': '孤独', '少数民族': '少数民族', '工艺创新': '製法の革新', '幸福': '幸福',
  '徐静蕾': '徐静蕾', '微信': 'WeChat', '德宏古茶': '徳宏の古茶', '感官分析': '官能分析',
  '投资反思': '投資の反省', '揉捻': '揉捻', '斗士': '闘士', '新标签': '新しいタグ',
  '昆明': '昆明', '易武': '易武', '易武茶': '易武茶', '晒红': '晒紅',
  '曼松': '曼松', '极简': 'ミニマル', '森林茶': '森林茶', '武侠小说': '武侠小説',
  '江湖': '江湖', '法律': '法律', '消费警示': '消費者の注意', '滇红': '滇紅',
  '炒茶': '茶の炒り', '熟茶': '熟茶', '生茶': '生茶', '白茶': '白茶',
  '直播卖茶': 'ライブ配信で茶を売る', '红茶': '紅茶', '红茶发展': '紅茶の発展',
  '老班章': '老班章', '老茶': '古茶', '茶人': '茶人', '茶友': '茶友',
  '茶叶发酵': '茶葉の発酵', '茶山行': '茶山巡り', '茶文化': '茶文化', '茶王': '茶王',
  '茶视频': '茶動画', '茶道': '茶道', '萎凋': '萎凋', '营销故事': 'マーケティングの物語',
  '行业乱象': '業界の混乱', '行业故事': '業界の物語', '行业百态': '業界の諸相',
  '行业诚信': '業界の誠実さ', '视频教程': '動画チュートリアル',
  '越陈越香': '長く寝かせるほど香り高く', '造假': '偽造', '页面风格': 'ページスタイル',
};


const PAGE_STYLE = {
  en: 'Page Style', tw: '頁面風格', ko: '페이지 스타일',
  fr: 'Style de page', es: 'Estilo de página', ru: 'Оформление страницы', ar: 'نمط الصفحة',
};

const d = new DatabaseSync(DB_FILE);
d.exec('PRAGMA busy_timeout = 5000');

let n = 0, miss = [];


function merge(id, lang, val, label) {
  const row = d.prepare('SELECT names_i18n FROM metas WHERE id=?').get(id);
  let o = {};
  try { o = JSON.parse((row && row.names_i18n) || '{}') || {}; } catch (e) { o = {}; }
  if (o[lang] === val) return;
  o[lang] = val;
  n++;
  if (APPLY) {
    d.prepare('UPDATE metas SET names_i18n=?, updated_at=? WHERE id=?')
      .run(JSON.stringify(o), now, id);
  }
  if (n <= 6) console.log(`  ${label} → [${lang}] ${val}`);
}

for (const [name, ja] of Object.entries(JA)) {
  const row = d.prepare("SELECT id FROM metas WHERE type='tag' AND name=?").get(name);
  if (!row) { miss.push(name); continue; }
  merge(row.id, 'ja', ja, name);
}

const ps = d.prepare("SELECT id FROM metas WHERE type='tag' AND name='页面风格'").get();
if (ps) for (const [lang, val] of Object.entries(PAGE_STYLE)) merge(ps.id, lang, val, '页面风格');
else miss.push('页面风格');

console.log('────────────────────────────');
console.log(`${APPLY ? '已写入' : '将写入'} ${n} 处标签译文；未找到: ${miss.length ? miss.join(', ') : '无'}`);
if (!APPLY) console.log('（预览。加 --apply 写库）');
