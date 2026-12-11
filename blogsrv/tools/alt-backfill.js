'use strict';
/**
 * 存量 alt 补齐（2026-11-24 一次性，保留在仓库里作为"改了什么"的记录）
 *
 * 33 张历史图片的 alt 是迁移时带过来的文件名（`![](34c033c4....jpeg)`），
 * 等于没写。这 33 张我逐张看过图、读了所在段落才写的 alt，所以不是规则能算出来的，
 * 只能列成表。**幂等**：按图片地址替换 alt，跑第二遍没有变化。
 *
 * 另外删掉 1 处已经不存在文件的图片引用（id 128 老班章村鸟瞰图，迁移时丢图，
 * 线上也是 404；原文紧跟着有"老班章村鸟瞰图"这句说明，删图不丢信息）。
 *
 * ```
 * CONTENT_DB=/app/data/content.db node tools/alt-backfill.js          # 预览
 * CONTENT_DB=/app/data/content.db node tools/alt-backfill.js --apply  # 落库（先备份 .bak-altfb）
 * ```
 */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DB = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');
const APPLY = process.argv.includes('--apply');

const P = 'laolv/import/202608/';

const A = {
  // id 25 · 请AI帮忙写茶山行旅游攻略（9 语言）
  'laolv/import/202608/d32f1b2dbd07f666bacb40baadbd843f.png': {
    zh: '百度 AI 按「古树茶园」提示生成的梯田茶园示意图',
    tw: '百度 AI 依「古樹茶園」提示生成的梯田茶園示意圖',
    en: 'Baidu AI rendering of a terraced tea garden, prompted as an "ancient tea garden"',
    es: 'Ilustración de una plantación de té en terrazas generada por Baidu AI con la consigna «jardín de té antiguo»',
    ja: '「古樹茶園」というプロンプトで百度 AI が生成した段々畑の茶園のイメージ',
    ko: '"고수 차밭" 프롬프트로 바이두 AI가 생성한 계단식 차밭 이미지',
    fr: 'Illustration d\'une plantation de thé en terrasses générée par Baidu AI avec la consigne « jardin de thé ancien »',
    ar: 'صورة توضيحية لمزرعة شاي على مدرجات أنشأها Baidu AI بناءً على وصف «بستان شاي قديم»',
    ru: 'Изображение террасной чайной плантации, сгенерированное Baidu AI по запросу «древний чайный сад»',
  },
  // id 35 · 茶人列传①（6 语言）
  'laolv/import/202608/a3c953794387fbb1ac2ee9d53a6d3a9a.jpeg': {
    zh: '茶苗繁育大棚里成排的扦插苗床',
    tw: '茶苗繁育大棚裡成排的扦插苗床',
    en: 'Rows of cutting beds inside a tea seedling greenhouse',
    es: 'Hileras de semilleros de esquejes en un invernadero de plantas de té',
    ja: '茶苗の育苗ハウスに並ぶ挿し木床',
    ko: '찻나무 묘목 재배 하우스에 늘어선 삽목 묘상',
    fr: 'Rangées de bacs de bouturage dans une serre de plants de thé',
  },
  'laolv/import/202608/3e8ba02baadfdf4dcb417c1ba91098eb.jpeg': {
    zh: '晒场上成排的竹筛摊着茶叶，远处插着红旗',
    tw: '晒場上成排的竹篩攤著茶葉，遠處插著紅旗',
    en: 'Tea spread on rows of bamboo trays in a drying yard, red flags in the distance',
    es: 'Té extendido en hileras de bandejas de bambú en un patio de secado, con banderas rojas al fondo',
    ja: '天日干し場に並んだ竹製の網の上に広げられた茶葉、奥には赤い旗',
    ko: '건조장에 늘어선 대나무 채반 위에 널린 찻잎, 멀리 붉은 깃발',
    fr: 'Thé étalé sur des claies de bambou dans une aire de séchage, drapeaux rouges au loin',
  },
  // id 4 · About Lao Lü（en/fr）
  '2026/09/20260906153110-5da83ab3.webp': {
    en: 'WeChat QR code for Lao Lü\'s tea account (WeChat ID 4029857)',
    fr: 'Code QR WeChat du compte thé de Lao Lü (identifiant WeChat 4029857)',
  },
  // id 53 · 做熟做透（en）
  '2026/10/20261015000152-83047b92.png': {
    en: 'Screenshot of the new tea price table from Yunyue Weizhu',
  },
  // id 105 · 红茶的六个谎言（es 版）
  'laolv/import/202608/10cbfc59982a4d644f4fa1957e91deb0.jpeg': {
    es: 'Montones de hoja de pu-erh sobre una bandeja de bambú',
  },
  'laolv/import/202608/dcda8df7b8adab1787af1b002b402698.jpeg': {
    es: 'Comparación de dos muestras de hoja seca: una compacta y otra con tallos',
  },
  'laolv/import/202608/aa1df3ce1f7ef183abef87bcdaf6d22f.jpeg': {
    es: 'Té de color ámbar en una jarra y una taza de vidrio',
  },
};;
const B = {
  [`${P}34c033c405beaf7ef17f4f6bf551eef2.jpeg`]: {
    zh: '杨凯老师朋友圈截图，指邱季瑞文化博物馆公开造假',
    tw: '楊凱老師朋友圈截圖，指邱季瑞文化博物館公開造假',
    en: 'Screenshot of Yang Kai\'s WeChat Moments post calling out the Qiu Jirui museum\'s forgery',
  },
  [`${P}3a0e84cf46c4caf2c4b78edac9d7e902.png`]: {
    zh: '那篇造假文章的公众号长截图',
    tw: '那篇造假文章的公众号長截圖',
    en: 'Long screenshot of the WeChat article that fabricates aged-tea history',
  },
  [`${P}8580ddab47453d61d39448ab2b256f61.jpeg`]: {
    zh: '邱季瑞文化博物馆公众号原文截图，宣称藏有两百多吨老茶',
    tw: '邱季瑞文化博物館公眾號原文截圖，宣稱藏有兩百多噸老茶',
    en: 'Screenshot of the museum\'s WeChat article claiming a collection of over 200 tons of aged tea',
  },
  [`${P}facec5779dc1f2a0955d0f04efbee7fe.jpeg`]: {
    zh: '造假文章的续页截图',
    tw: '造假文章的續頁截圖',
    en: 'Follow-up screenshot of the same fabricated article',
  },
  [`${P}4a2cc18a2ef6cafb13b81901f1e748e6.jpeg`]: {
    zh: '茶山上歇脚的做茶人',
    tw: '茶山上歇腳的做茶人',
    en: 'Tea makers resting on a tea mountain',
  },
  [`${P}20f7da733f3cd2dfbc082d89970c12cf.jpeg`]: {
    zh: '茶山上的采茶人与茶农',
    tw: '茶山上的採茶人與茶農',
    en: 'Tea pickers and growers on a tea mountain',
  },
  [`${P}cd99eb2e89de8ace4a6ef8584f342b70.jpeg`]: {
    zh: '通往古茶园的林间小路',
    tw: '通往古茶園的林間小路',
    en: 'A forest path leading to an old tea garden',
  },
  [`${P}bd9dbd25cad694305833f8a9a6241c31.jpeg`]: {
    zh: '茶山上的初制所门面，挂着红色横幅',
    tw: '茶山上的初製所門面，掛著紅色橫幅',
    en: 'A tea factory front on the mountain, hung with a red banner',
  },
  [`${P}75e8bfb06bee7ca6a1cac52a503d62ea.jpeg`]: {
    zh: '森林中生长的老班章古茶树',
    tw: '森林中生長的老班章古茶樹',
    en: 'Old Ban Zhang tea trees growing inside a forest',
  },
  [`${P}f094495bd6df627e2caab210cf6a8168.jpeg`]: {
    zh: '采茶人捧着一捧刚采下的鲜叶',
    tw: '採茶人捧著一捧剛採下的鮮葉',
    en: 'A picker holding a handful of freshly picked tea leaves',
  },
  [`${P}39641bbbe80b99dc78d184f46af234c5.jpeg`]: {
    zh: '竹簸箕里刚采下的鲜叶',
    tw: '竹簸箕裡剛採下的鮮葉',
    en: 'Freshly picked tea leaves in a bamboo basket',
  },
  [`${P}0a790e37d12f0798e39a4c44c67d5e15.jpeg`]: {
    zh: '后月众筹茶饼，白棉纸包装',
    tw: '後月眾籌茶餅，白棉紙包裝',
    en: 'A Houyue crowdfunded tea cake wrapped in white cotton paper',
  },
  [`${P}599bbc504a6301453d349259fe8a5b4b.jpeg`]: {
    zh: '后月老班章茶饼',
    tw: '後月老班章茶餅',
    en: 'Houyue Lao Ban Zhang tea cake',
  },
  [`${P}03d23c06d23985aeda4bed96abe2dfe0.jpeg`]: {
    zh: '后月弯弓茶饼',
    tw: '後月彎弓茶餅',
    en: 'Houyue Wan Gong tea cake',
  },
  [`${P}a2ae2db693d3118aa6db09bc45591f84.jpeg`]: {
    zh: '后月白莺山茶饼',
    tw: '後月白鶯山茶餅',
    en: 'Houyue Bai Ying Shan tea cake',
  },
  [`${P}e5cf02488ea1132b6e9d02b5a41fb6a9.png`]: {
    zh: '挂牌保护的老班章古茶树',
    tw: '掛牌保護的老班章古茶樹',
    en: 'An old Ban Zhang tea tree with a protection sign',
  },
  [`${P}713f307759bc6f2a24596f8952a2761e.png`]: {
    zh: '老班章古茶园的围栏与保护牌',
    tw: '老班章古茶園的圍欄與保護牌',
    en: 'Fence and protection sign inside an old Ban Zhang tea garden',
  },
  [`${P}05d4bfc5ac829307f23a919856bb477c.png`]: {
    zh: '游人如织的老班章茶园',
    tw: '遊人如織的老班章茶園',
    en: 'Visitors walking through the Lao Ban Zhang tea garden',
  },
  [`${P}07c0f893fc0a9f495f4680e7d0bac935.jpeg`]: {
    zh: '幽兰古白 SGS 检测报告页面截图',
    tw: '幽蘭古白 SGS 檢測報告頁面截圖',
    en: 'Screenshot of the SGS test report page for Yulan Gu Bai',
  },
  [`${P}c93ca9ea83606a61b75b7b81f8eb8544.jpeg`]: {
    zh: '后月第十四款幽兰古白白茶饼',
    tw: '後月第十四款幽蘭古白白茶餅',
    en: 'Yulan Gu Bai white tea cake, Houyue\'s fourteenth crowdfunded tea',
  },
  [`${P}ac8edaa9a58ec547f8c3baab80f22021.jpeg`]: {
    zh: '幽兰古白白茶饼面特写',
    tw: '幽蘭古白白茶餅面特寫',
    en: 'Close-up of the Yulan Gu Bai cake surface',
  },
  [`${P}268aa8d76d47cccdae74f5e99e470147.jpeg`]: {
    zh: '幽兰古白茶饼与盖碗茶汤',
    tw: '幽蘭古白茶餅與蓋碗茶湯',
    en: 'Yulan Gu Bai cake with a gaiwan and a cup of tea',
  },
  [`${P}d773e6077eb462f2dd111da4c2aff4b5.jpeg`]: {
    zh: '冲泡中的幽兰古白，茶汤倒入品杯',
    tw: '沖泡中的幽蘭古白，茶湯倒入品杯',
    en: 'Pouring brewed Yulan Gu Bai tea into a tasting cup',
  },
  [`${P}e2cb67f0b0a5c050945352a14aa2495f.jpeg`]: {
    zh: '幽兰古白产品与检测标识',
    tw: '幽蘭古白產品與檢測標識',
    en: 'Yulan Gu Bai cake with its test certification mark',
  },
  [`${P}19833555396296b34552f16ab40f94d0.png`]: {
    zh: '煮好的滇红奶茶',
    tw: '煮好的滇紅奶茶',
    en: 'A cup of freshly made Yunnan black tea milk tea',
  },
};;
const PLAN = Object.assign({}, A, B);

/** 已不存在的图：引用整段删掉 */
const GONE = ['/uploads/laolv/import/202608/1045db53ba412cd36bcdfd44409a4b9b.jpeg'];

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const db = new DatabaseSync(DB);
const changes = [];

function fix(table, id, lang, body, title) {
  let out = String(body || '');
  let n = 0;
  for (const g of GONE) {
    const re = new RegExp('!\\[[^\\]]*\\]\\(\\s*' + esc(g) + '\\s*\\)\\s*', 'g');
    const next = out.replace(re, '');
    if (next !== out) { n += 1; out = next; }
  }
  for (const [rel, alts] of Object.entries(PLAN)) {
    /* 中/繁/英本地化，其余小语种回落英文（绝不回落成空或文件名）。
       ★ 中文/繁体**不许**用英文顶：中文版里这张图本来就有合格的中文 alt
          （表里没列 zh，就是因为不需要改），回退会把好 alt 换成英文，是退步。 */
    const alt = alts[lang] || (lang === 'zh' || lang === 'tw' ? '' : alts.en);
    if (!alt) continue;
    const url = '/uploads/' + rel;
    const re = new RegExp('!\\[[^\\]]*\\]\\(\\s*' + esc(url) + '\\s*\\)', 'g');
    const next = out.replace(re, '![' + alt + '](' + url + ')');
    if (next !== out) { n += 1; out = next; }
  }
  if (n) changes.push({ table, id, lang, title: String(title || '').slice(0, 34), n, body: out });
}

for (const r of db.prepare('SELECT id, title, content FROM contents').all()) fix('contents', r.id, 'zh', r.content, r.title);
for (const r of db.prepare('SELECT group_id, lang, title, content FROM poly_contents').all()) fix('poly_contents', r.group_id, r.lang, r.content, r.title);

console.log('待改 ' + changes.length + ' 行，共 ' + changes.reduce((a, c) => a + c.n, 0) + ' 处');
for (const c of changes) console.log('  ' + c.table + '#' + c.id + ' [' + c.lang + '] ' + c.title + '  ' + c.n);

if (!APPLY) { console.log('\n（预览。加 --apply 落库）'); process.exit(0); }

const bak = DB + '.bak-altfb';
if (!fs.existsSync(bak)) fs.copyFileSync(DB, bak);
console.log('\n备份 → ' + bak);
db.exec('BEGIN IMMEDIATE');
try {
  for (const c of changes) {
    if (c.table === 'contents') db.prepare('UPDATE contents SET content = ? WHERE id = ?').run(c.body, c.id);
    else db.prepare('UPDATE poly_contents SET content = ? WHERE group_id = ? AND lang = ?').run(c.body, c.id, c.lang);
  }
  db.exec('COMMIT');
  console.log('已提交 ' + changes.length + ' 行');
} catch (e) {
  db.exec('ROLLBACK');
  console.error('回滚：' + e.message);
  process.exit(1);
}
