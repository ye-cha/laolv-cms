'use strict';
/**
 * kangri.org 专属页面模块（自包含，不改动任何共享文件）。
 *
 * 导出：resolve(pathname, searchParams) / render(r, url, ctx)
 * 数据：process.env.CONTENT_DB || <blogsrv>/data/content.db，只读打开 node:sqlite。
 * 静态数据：从 themes/kangri/data/{kangri,topics}.php 与 plugins/victory/page.php 移植为 JS 常量。
 */

const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

/* ─────────────────────────────────────────────────────────────────────────────
 * 1. 静态数据（源：data/kangri.php / data/topics.php）
 * ───────────────────────────────────────────────────────────────────────────── */

const KG_STATS = {
  contents: 5341, docs: 115, wiki: 5143, topics: 55,
  replies: 96, events: 83, dated: 2273,
};

// [id, date, year, title, cat, src]
const KG_EVENTS_RAW = [
  [2, '1931-09-18', 1931, '九一八事变', '事变', '维基百科'],
  [64, '1931-11-04', 1931, '江桥抗战', '战役', '维基百科'],
  [65, '1932-01-25', 1932, '哈尔滨保卫战', '战役', '维基百科'],
  [19, '1932-01-28', 1932, '一二八事变', '事变', '维基百科'],
  [63, '1932-03-01', 1932, '伪满洲国成立', '政策', '维基百科'],
  [16, '1932-09-16', 1932, '平顶山惨案', '其他', '维基百科'],
  [17, '1933-01-01', 1933, '长城抗战', '战役', '维基百科'],
  [66, '1933-01-02', 1933, '山海关抗战', '战役', '维基百科'],
  [32, '1933-02-21', 1933, '热河抗战', '战役', '维基百科'],
  [68, '1933-03-10', 1933, '古北口战役', '战役', '维基百科'],
  [67, '1933-03-12', 1933, '喜峰口战役', '战役', '维基百科'],
  [69, '1933-05-26', 1933, '察哈尔抗战', '战役', '维基百科'],
  [1, '1933-05-31', 1933, '塘沽协定', '政策', '维基百科'],
  [33, '1935-01-15', 1935, '察东事件', '战役', '维基百科'],
  [61, '1935-06-27', 1935, '华北事变', '政策', '维基百科'],
  [29, '1935-12-09', 1935, '一二九运动', '其他', '维基百科'],
  [70, '1936-11-01', 1936, '绥远抗战', '战役', '维基百科'],
  [34, '1936-11-13', 1936, '红格尔图战役', '战役', '维基百科'],
  [35, '1936-11-20', 1936, '百灵庙战役', '战役', '维基百科'],
  [20, '1936-12-12', 1936, '西安事变', '事变', '维基百科'],
  [3, '1937-07-07', 1937, '七七事变', '事变', '维基百科'],
  [71, '1937-08-08', 1937, '南口战役', '战役', '维基百科'],
  [4, '1937-08-13', 1937, '淞沪会战', '战役', '维基百科'],
  [72, '1937-09-11', 1937, '太原会战', '战役', '维基百科'],
  [5, '1937-09-25', 1937, '平型关大捷', '战役', '维基百科'],
  [73, '1937-10-06', 1937, '娘子关战役', '战役', '维基百科'],
  [6, '1937-10-13', 1937, '忻口会战', '战役', '维基百科'],
  [36, '1937-10-26', 1937, '四行仓库保卫战', '战役', '维基百科'],
  [7, '1937-12-01', 1937, '南京保卫战', '战役', '维基百科'],
  [8, '1937-12-13', 1937, '南京大屠杀', '其他', '维基百科'],
  [18, '1938-01-01', 1938, '徐州会战', '战役', '维基百科'],
  [9, '1938-04-07', 1938, '台儿庄战役', '战役', '维基百科'],
  [62, '1938-05-20', 1938, '兰封会战', '战役', '维基百科'],
  [10, '1938-06-09', 1938, '花园口决堤', '其他', '维基百科'],
  [11, '1938-06-11', 1938, '武汉会战', '战役', '维基百科'],
  [45, '1938-10-01', 1938, '万家岭战役', '战役', '维基百科'],
  [12, '1938-10-12', 1938, '广州战役 (1938年)', '战役', '维基百科'],
  [46, '1939-03-17', 1939, '南昌会战', '战役', '维基百科'],
  [47, '1939-05-01', 1939, '随枣会战', '战役', '维基百科'],
  [13, '1939-09-14', 1939, '第一次长沙会战', '战役', '维基百科'],
  [74, '1939-11-07', 1939, '黄土岭战斗', '战役', '维基百科'],
  [48, '1939-11-15', 1939, '桂南会战', '战役', '维基百科'],
  [14, '1939-12-18', 1939, '昆仑关战役', '战役', '维基百科'],
  [15, '1940-03-30', 1940, '汪伪国民政府成立', '政策', '维基百科'],
  [49, '1940-05-01', 1940, '枣宜会战', '战役', '维基百科'],
  [31, '1940-08-20', 1940, '百团大战', '战役', '维基百科'],
  [21, '1941-01-06', 1941, '皖南事变', '事变', '维基百科'],
  [75, '1941-01-30', 1941, '豫南会战', '战役', '维基百科'],
  [50, '1941-03-14', 1941, '上高会战', '战役', '维基百科'],
  [51, '1941-05-07', 1941, '晋南会战(中条山战役)', '战役', '维基百科'],
  [76, '1941-09-07', 1941, '第二次长沙会战', '战役', '维基百科'],
  [22, '1941-12-07', 1941, '太平洋战争爆发', '国际', '维基百科'],
  [23, '1941-12-08', 1941, '香港保卫战', '战役', '维基百科'],
  [24, '1941-12-24', 1941, '第三次长沙会战', '战役', '维基百科'],
  [25, '1942-03-01', 1942, '中国远征军入缅作战', '战役', '维基百科'],
  [26, '1942-04-18', 1942, '仁安羌大捷', '战役', '维基百科'],
  [52, '1942-05-15', 1942, '浙赣会战', '战役', '维基百科'],
  [53, '1943-05-12', 1943, '鄂西会战', '战役', '维基百科'],
  [27, '1943-11-02', 1943, '常德会战', '战役', '维基百科'],
  [28, '1943-12-01', 1943, '开罗宣言', '国际', '维基百科'],
  [37, '1944-04-17', 1944, '豫湘桂会战', '战役', '维基百科'],
  [44, '1944-05-11', 1944, '滇西缅北反攻', '战役', '维基百科'],
  [56, '1944-05-11', 1944, '腾冲战役', '战役', '维基百科'],
  [54, '1944-05-17', 1944, '密支那战役', '战役', '维基百科'],
  [55, '1944-05-27', 1944, '长衡会战', '战役', '维基百科'],
  [77, '1944-05-27', 1944, '第四次长沙会战', '战役', '维基百科'],
  [57, '1944-06-04', 1944, '松山战役', '战役', '维基百科'],
  [58, '1944-06-06', 1944, '龙陵战役', '战役', '维基百科'],
  [59, '1944-06-22', 1944, '衡阳保卫战', '战役', '维基百科'],
  [60, '1944-08-16', 1944, '桂柳会战', '战役', '维基百科'],
  [38, '1945-02-04', 1945, '雅尔塔会议', '国际', '维基百科'],
  [83, '1945-04-01', 1945, '桂柳反攻作战', '战役', '维基百科'],
  [82, '1945-04-09', 1945, '湘西会战', '战役', '维基百科'],
  [39, '1945-07-26', 1945, '波茨坦公告', '国际', '维基百科'],
  [40, '1945-08-06', 1945, '广岛原子弹', '国际', '维基百科'],
  [41, '1945-08-08', 1945, '苏军出兵中国东北', '国际', '维基百科'],
  [42, '1945-08-09', 1945, '长崎原子弹', '国际', '维基百科'],
  [30, '1945-08-15', 1945, '日本宣布无条件投降', '胜利', '维基百科'],
  [78, '1945-09-02', 1945, '日本投降签字', '胜利', '维基百科'],
  [79, '1945-09-03', 1945, '抗战胜利纪念', '胜利', '维基百科'],
  [80, '1945-10-25', 1945, '台湾光复', '胜利', '维基百科'],
  [43, '1946-05-03', 1946, '东京审判', '国际', '维基百科'],
  [81, '1947-03-10', 1947, '南京审判', '国际', '维基百科'],
];
const KG_EVENTS = KG_EVENTS_RAW.map(x => ({ id: x[0], date: x[1], year: x[2], title: x[3], cat: x[4], src: x[5] }));

// 源：themes/kangri/data/topics.php（导语为史实表述，逐字移植）
const KG_TOPICS = {
  nanjing: {
    title: '南京大屠杀', sub: '1937 年 12 月 · 南京',
    lead: '1937 年 12 月 13 日日军攻占南京后，对放下武器的中国军人与平民实施大规模屠杀、强奸、纵火与劫掠，持续六周以上。战后南京审判与远东国际军事法庭均认定遇难同胞约三十万人。本馆收录事件经过、安全区与救援、加害者与受害者证词，以及相关审判史料。',
    tags: ['南京大屠杀'], kw: ['南京大屠杀', '南京安全区', '拉贝'],
  },
  '731': {
    title: '细菌战与七三一部队', sub: '哈尔滨平房 · 1936–1945',
    lead: '侵华日军第七三一部队以「防疫给水部」为掩护，在哈尔滨平房用被俘人员做人体实验，研制鼠疫、霍乱等细菌武器，并在浙江、江西等地实施细菌战。战后伯力审判与中方调查档案构成其罪行的证据链。',
    tags: ['七三一部队', '细菌战', '伯力审判'], kw: ['七三一', '731', '防疫给水', '人体实验', '石井四郎'],
  },
  comfort: {
    title: '慰安妇制度', sub: '制度性性暴力',
    lead: '「慰安妇」是二战期间日本军队以「慰安所」为形式，系统性强迫中国、朝鲜半岛、菲律宾等地妇女提供性服务的制度。幸存者的口述、调查记录与国际听证材料，是揭发这一制度、追究战争责任的关键史料。',
    tags: ['慰安妇'], kw: ['慰安妇', '慰安所', '强征妇女'],
  },
  labor: {
    title: '强制劳工与三光暴行', sub: '强征劳工 · 万人坑 · 无人区',
    lead: '日军在占领区强掳平民与战俘从事矿山、军事工程等强制劳动，条件恶劣，大量劳工死于饥饿与虐待，留下多处万人坑；在华北推行「三光作战」，制造无人区。本馆收录强征方式、主要作业地、惨案与幸存者证词。',
    tags: ['强征劳工', '三光政策', '万人坑', '劳工掠夺'], kw: ['劳工', '强制劳动', '被掳', '无人区'],
  },
  bombing: {
    title: '战时大轰炸', sub: '重庆 · 成都 · 无差别轰炸',
    lead: '1938 年起日军对重庆等大后方城市实施长期无差别轰炸，旨在摧毁抗战意志。市民死伤惨重，防空洞、疏散与救护构成战时城市生活的重要一面。',
    tags: ['重庆大轰炸'], kw: ['大轰炸', '重庆轰炸', '无差别轰炸', '防空'],
  },
  yunnan: {
    title: '滇缅战场与驼峰航线', sub: '1942–1945 · 中国远征军',
    lead: '1942 年中国远征军入缅与盟军并肩作战，滇缅公路被切断后开辟驼峰航线，以极高代价维持空中补给；1944 年滇西缅北反攻收复失地。',
    tags: ['滇缅公路', '中国远征军', '驼峰航线'], kw: ['远征军', '滇缅', '驼峰', '中印公路', '滇西'],
  },
  international: {
    title: '国际援助与并肩作战', sub: '苏联 · 美国 · 各国友人',
    lead: '中国抗战得到国际社会广泛支援：苏联援华志愿航空队、美国飞虎队与租借法案物资、各国医疗队与记者，以及海外华侨的捐款捐物。',
    tags: ['飞虎队'], kw: ['飞虎队', '美国志愿航空队', '苏联援华', '租借法案', '白求恩', '柯棣华'],
  },
  trials: {
    title: '战后审判', sub: '东京 · 南京 · 沈阳 · 伯力',
    lead: '战后同盟国对日本战犯展开系列审判：远东国际军事法庭（东京审判）、南京审判与沈阳审判，以及苏联主持的伯力审判。这些审判确立了侵略战争与反人道罪行的法律责任。',
    tags: ['东京审判', '南京审判', '伯力审判', '沈阳审判', '审判战犯'], kw: ['东京审判', '远东国际军事法庭', '南京审判', '沈阳审判', '伯力审判'],
  },
};
const TOPIC_KEYS = Object.keys(KG_TOPICS);

// 源：Front::dictCats() 硬编码 id 3408–3420（qita=0 表示未分类）
const DICT_CATS = [
  ['zhanji', '战役战斗', 3410], ['dili', '地理', 3411], ['shijian', '事件', 3409],
  ['jianzhi', '建制单位', 3412], ['jinian', '纪念地', 3413], ['wuqi', '武器装备', 3414],
  ['renwu', '人物', 3408], ['guoji', '国际', 3415], ['jingji', '经济', 3416],
  ['zuzhi', '组织机构', 3417], ['yuanxiao', '院校', 3418], ['wenkan', '文艺报刊', 3419],
  ['yiliao', '医疗卫生', 3420], ['qita', '其他', 0],
];

/* ─────────────────────────────────────────────────────────────────────────────
 * 2. /victory.html 静态数据（源：plugins/victory/page.php）
 * ───────────────────────────────────────────────────────────────────────────── */

const VICTORY_ROAD = [
  { date: '1945.7.26', title: '《波茨坦公告》发表', body: '中、美、英三国发表《波茨坦公告》，促令日本无条件投降；8 月苏联加入后，公告增至四国。', images: [['/static/img/victory-0.webp', '1945 年 7 月，波茨坦会议期间的与会者（德国联邦档案馆藏）。']] },
  { date: '1945.8.15', title: '日本宣布无条件投降', body: '昭和天皇发布《终战诏书》，接受《波茨坦公告》。历经十四年苦难的中国人民，迎来了胜利的曙光。', images: [] },
  { date: '1945.8.21', title: '芷江洽降', body: '今井武夫一行飞抵湖南芷江，洽定投降具体事宜，拉开了中国战区受降的序幕，是日军在华第一次正式洽降。', images: [] },
  { date: '1945.9.2', title: '「密苏里」号受降', body: '上午，日本外相重光葵、参谋总长梅津美治郎在停泊于东京湾的「密苏里」号战列舰上签署无条件投降书，第二次世界大战正式落下帷幕。', images: [['/static/img/victory-1.webp', '1945 年 9 月 2 日，「密苏里」号战列舰上的日本投降签字仪式。'], ['/static/img/victory-2.webp', '日本外相重光葵签署投降书。'], ['/static/img/victory-3.webp', '盟军最高司令麦克阿瑟在仪式上致辞。']] },
  { date: '1945.9.3', title: '抗战胜利纪念日', body: '中国将 9 月 3 日定为中国人民抗日战争胜利纪念日；9 月 9 日，中国战区受降典礼在南京举行，冈村宁次签署降书。', images: [] },
  { date: '1945.10.25', title: '台湾光复', body: '台湾省行政长官陈仪在台北公会堂接受日本末代总督安藤利吉投降，台湾结束日本五十年的殖民统治，重归祖国怀抱。', images: [['/static/img/victory-4.webp', '1945 年 10 月 25 日，陈仪（右）接受日本台湾总督安藤利吉投降。']] },
  { date: '1946.5.3', title: '东京审判', body: '远东国际军事法庭（东京审判）在东京市谷开庭，对东条英机等 28 名甲级战犯进行正义的审判。', images: [['/static/img/victory-5.webp', '甲级战犯东条英机。'], ['/static/img/victory-6.webp', '远东国际军事法庭庭审现场。'], ['/static/img/victory-7.webp', '东京市谷，远东国际军事法庭所在地。']] },
  { date: '1947.2', title: '南京审判', body: '中国国防部审判战犯军事法庭判处南京大屠杀主犯谷寿夫死刑，同年执行；此前 1946 年已开庭审理制造惨案的责任者。', images: [['/static/img/victory-8.webp', '战犯谷寿夫在南京受审。'], ['/static/img/victory-9.webp', '谷寿夫被依法处决。']] },
];
/* 事件 → 出口（2026-11-30）：优先已有的条目页，没有就回落到站内检索。
   ★ 用日期做 key：标题以后改字也不会让映射失效。 */
const VICTORY_LINK = {
  '1945.7.26': { href: '/search?q=' + encodeURIComponent('波茨坦公告'), label: '检索「波茨坦公告」' },
  '1945.8.15': { href: '/search?q=' + encodeURIComponent('日本投降'), label: '检索「日本投降」' },
  '1945.8.21': { href: '/4747.html', label: '芷江洽降 · 相关史料' },
  '1945.9.2': { href: '/3488.html', label: '「密苏里」号受降 · 相关史料' },
  '1945.9.3': { href: '/archives', label: '抗战大事件 · 83 个里程碑' },
  '1945.10.25': { href: '/134.html', label: '台湾光复 · 相关史料' },
  '1946.5.3': { href: '/190.html', label: '东京审判 · 相关史料' },
  '1947.2': { href: '/151.html', label: '南京审判 · 相关史料' },
};
const VICTORY_TOPICS = [
  ['洽降', '芷江洽降', '1945.8.21', '芷江是中国战区受降的前奏。日军代表在此洽定投降细节，标志着侵略者在中华儿女面前低下了头。', '', '/4747.html'],
  ['受降', '「密苏里」号受降', '1945.9.2', '东京湾上的签字仪式，为第二次世界大战画上句号。中国作为反法西斯同盟重要力量，用巨大牺牲赢得了这场胜利。', '/static/img/victory-1.webp', '/3488.html'],
  ['光复', '台湾光复', '1945.10.25', '被日本殖民五十年的台湾重归祖国。陈仪代表中国政府受降，宝岛回到中华民族大家庭。', '/static/img/victory-4.webp', '/134.html'],
  ['审判', '东京审判', '1946.5.3', '远东国际军事法庭对甲级战犯作出正义判决，将侵略者的罪行永远钉在历史耻辱柱上。', '/static/img/victory-6.webp', '/190.html'],
  ['清算', '南京审判', '1947.2', '中国法庭依法审判南京大屠杀战犯，告慰三十万冤魂，彰显民族尊严与法治精神。', '/static/img/victory-8.webp', '/151.html'],
];
const VICTORY_PORTALS = [
  ['国家公祭网', '国家公祭网', '南京大屠杀死难者国家公祭日官方网站，提供公祭资讯与在线祭奠。', 'http://www.cngongji.cn/'],
  ['中国人民抗日战争纪念馆', '国家级纪念馆', '收藏抗战文物、举办主题展览与教育活动。', 'http://www.1937china.com/'],
  ['侵华日军南京大屠杀遇难同胞纪念馆', '南京纪念馆', '国家公祭仪式举办地，悼念死难同胞。', 'https://www.19371213.com.cn/'],
  ['「九·一八」历史博物馆', '沈阳纪念馆', '铭记九一八事变，开展国防与爱国主义教育。', 'http://www.918museum.org.cn/'],
  ['中国抗战胜利网', '民间纪念平台', '抗战史料整理、纪念活动报道与线上祭奠。', 'http://www.chinavictory.com/'],
  ['中华英烈网', '退役军人事务部', '网上祭英烈，查询烈士名录与纪念设施。', 'http://www.chinamartyrs.gov.cn/'],
];

/* ─────────────────────────────────────────────────────────────────────────────
 * 3. CSS（源站自包含样式，逐字移植）
 * ───────────────────────────────────────────────────────────────────────────── */

const VICTORY_CSS = `<style>
/* ===== /victory 纪念页（自包含样式，kgv- 前缀）===== */
html:has(.kgv){scroll-behavior:smooth;overflow-x:hidden}
.kgv{--kgv-red:#a8322a;--kgv-red-d:#8d2820;--kgv-gold:#c49a4d;   /* 深底上的金（hero）—— 在 #2a1210 上 6.77:1 */
     --kgv-gold-ink:#856934; /* 浅底上的金（标签/更多链接）—— 原 #c49a4d 在米底仅 2.43:1 */--kgv-ink:#2c231d;--kgv-mute:#7a6a5c;
     --kgv-line:#e6dccd;--kgv-card:#fffdf9;font-family:inherit;color:var(--kgv-ink)}
.kgv-bleed{width:100vw;margin-left:calc(50% - 50vw);margin-right:calc(50% - 50vw)}
/* ★ .kgv-sec 自带 max-width:1220px，和 .kgv-bleed 撞车：
   width:100vw 被压成 1220，而 margin:calc(50%-50vw) 按整屏算出来是 0
   → 底色块左边贴边、右边空 220，看着就是"没居中"。
   满宽底色段必须解掉 max-width，内容居中交给里面的 .kgv-in。 */
.kgv-sec.kgv-bleed{max-width:none}
@media(max-width:1280px){.kgv-bleed{width:auto;margin-left:-16px;margin-right:-16px}
  .kgv-sec.kgv-bleed{margin-left:0;margin-right:0}}
.kgv-in{max-width:1220px;margin:0 auto;padding:0 20px}
.kgv-hero{position:relative;overflow:hidden;background:#2a1210;color:#f6efe6;margin-top:-44px}
.kgv-hero-bg{position:absolute;inset:0;background:url(/static/img/victory-1.webp) center/cover no-repeat;opacity:.22}
.kgv-hero-mask{position:absolute;inset:0;
  background:linear-gradient(135deg,rgba(60,10,10,.90) 0%,rgba(40,8,8,.93) 50%,rgba(20,4,4,.96) 100%)}
.kgv-hero-star{position:absolute;color:var(--kgv-gold);opacity:.07;pointer-events:none}
.kgv-hero-star.s1{width:280px;height:280px;right:-20px;top:40px}
.kgv-hero-star.s2{width:170px;height:170px;left:24px;bottom:30px}
.kgv-hero-in{position:relative;z-index:2;padding:96px 20px 84px;max-width:1220px;margin:0 auto}
.kgv-kicker{margin:0 0 18px;color:var(--kgv-gold);font-size:13px;font-weight:600;letter-spacing:.32em}
/* hero 导流带：深底上要能一眼看出"这些能点"。描边 + 亮字，不用 hover 才显示。 */
.kgv-route{display:flex;flex-wrap:wrap;align-items:center;gap:8px 10px;margin:26px 0 0;
  padding-top:22px;border-top:1px solid rgba(246,239,230,.16)}
.kgv-route-lb{font-size:12px;letter-spacing:.18em;color:rgba(246,239,230,.62);margin-right:4px}
.kgv-route-i{display:inline-flex;align-items:baseline;gap:7px;padding:7px 14px;
  border:1px solid rgba(216,178,90,.45);border-radius:999px;
  font-size:14px;font-weight:600;line-height:1.5;color:#f6efe6;text-decoration:none;
  transition:background .15s,border-color .15s,color .15s}
.kgv-route-i em{font-style:normal;font-size:11.5px;font-weight:400;color:rgba(246,239,230,.66)}
.kgv-route-i:hover{background:rgba(216,178,90,.16);border-color:var(--kgv-gold);color:#fff;text-decoration:none}
.kgv-hero h1{margin:0;font-size:46px;line-height:1.22;font-weight:800;color:#fff;letter-spacing:1px}
.kgv-hero h1 em{font-style:normal;color:var(--kgv-gold)}
.kgv-hero-sub{max-width:660px;margin:22px 0 0;color:#cfc0b2;font-size:15.5px;line-height:1.95}
.kgv-btns{display:flex;flex-wrap:wrap;gap:12px;margin-top:30px}
.kgv-btn{display:inline-flex;align-items:center;justify-content:center;padding:12px 24px;border-radius:7px;
  font-size:14.5px;font-weight:600;border:1px solid transparent;transition:background .15s,color .15s,border-color .15s}
.kgv-btn-red{background:var(--kgv-red);color:#fff}
.kgv-btn-red:hover{background:#bd3a2d;color:#fff}
.kgv-btn-ghost{border-color:rgba(246,239,230,.42);color:#f6efe6}
.kgv-btn-ghost:hover{border-color:#f6efe6;background:rgba(255,255,255,.07);color:#fff}
.kgv-nums{background:var(--kgv-red);color:#f4e3c8}
.kgv-nums-in{max-width:1220px;margin:0 auto;padding:30px 20px;display:grid;grid-template-columns:repeat(4,1fr);gap:20px}
.kgv-num{text-align:center}
.kgv-num b{display:block;font-size:31px;line-height:1.1;font-weight:800;color:#fff}
.kgv-num span{display:block;margin-top:7px;font-size:13px;opacity:.9}
.kgv-sec{max-width:1220px;margin:0 auto;padding:76px 20px}
.kgv-sec.alt{background:#f7f2ea}
.kgv-sec.alt>.kgv-in2{max-width:1220px;margin:0 auto;padding:0}
.kgv-head{text-align:center;margin-bottom:46px}
.kgv-head .en{margin:0;color:var(--kgv-gold-ink);font-size:12.5px;font-weight:600;letter-spacing:.3em}  /* 在浅底上，用压深的金 */
.kgv-head h2{margin:12px 0 0;font-size:29px;font-weight:800;letter-spacing:.5px}
.kgv-head p{margin:12px auto 0;max-width:640px;color:var(--kgv-mute);font-size:14px;line-height:1.85}
.kgv-road{position:relative;max-width:980px;margin:0 auto}
.kgv-road::before{content:"";position:absolute;left:50%;top:0;bottom:0;width:2px;transform:translateX(-50%);
  background:linear-gradient(to bottom,rgba(168,50,42,.25),var(--kgv-red),rgba(168,50,42,.25))}
.kgv-node{position:relative;display:flex;margin-bottom:40px}
.kgv-node:nth-child(even){flex-direction:row-reverse}
.kgv-node::before{content:attr(data-n);position:absolute;left:50%;top:8px;transform:translateX(-50%);
  z-index:2;width:26px;height:26px;border-radius:50%;background:var(--kgv-red);color:#f4e3c8;
  font-size:12px;font-weight:700;display:flex;align-items:center;justify-content:center;
  box-shadow:0 0 0 4px #fffdf9}
.kgv-node-card{width:calc(50% - 44px);background:var(--kgv-card);border:1px solid var(--kgv-line);
  border-radius:12px;padding:22px 24px;box-shadow:0 4px 18px rgba(44,35,29,.05)}
.kgv-node:nth-child(odd) .kgv-node-card{margin-right:auto}
.kgv-node:nth-child(even) .kgv-node-card{margin-left:auto}
.kgv-node-hd{display:flex;flex-wrap:wrap;align-items:center;gap:10px}
.kgv-date{font-size:17px;font-weight:800;color:var(--kgv-red);letter-spacing:.3px}
.kgv-tag{display:inline-block;padding:2px 9px;border-radius:4px;font-size:12px;font-weight:600;
  background:rgba(168,50,42,.08);color:var(--kgv-red)}
.kgv-tag.gold{background:rgba(196,154,77,.14);color:var(--kgv-gold-ink)}
.kgv-node-card p{margin:12px 0 0;font-size:14.5px;line-height:1.9;color:#3c3229}
.kgv-figs{display:grid;gap:12px;margin-top:16px;grid-template-columns:repeat(auto-fit,minmax(150px,1fr))}
.kgv-figs figure{margin:0;overflow:hidden;border:1px solid var(--kgv-line);border-radius:8px;background:#fff}
.kgv-figs img{display:block;width:100%;height:170px;object-fit:cover}
.kgv-figs figcaption{padding:7px 9px;font-size:12px;line-height:1.6;color:var(--kgv-mute)}
.kgv-grid{display:grid;gap:20px}
.kgv-grid.c3{grid-template-columns:repeat(3,1fr)}
.kgv-grid.c2{grid-template-columns:repeat(2,1fr)}
.kgv-card{display:block;background:var(--kgv-card);border:1px solid var(--kgv-line);border-radius:12px;
  overflow:hidden;transition:transform .2s,box-shadow .2s,border-color .2s}
.kgv-card:hover{transform:translateY(-3px);border-color:rgba(168,50,42,.45);box-shadow:0 12px 26px rgba(44,35,29,.10)}
.kgv-card .thumb{display:block;width:100%;height:186px;object-fit:cover;border-bottom:1px solid var(--kgv-line)}
.kgv-card .thumb-ph{height:186px;display:flex;align-items:center;justify-content:center;border-bottom:1px solid var(--kgv-line);
  background:linear-gradient(135deg,rgba(168,50,42,.10),rgba(196,154,77,.05));color:rgba(168,50,42,.45);font-size:40px}
.kgv-card-bd{padding:18px 20px 20px}
.kgv-card-bd .top{display:flex;align-items:center;justify-content:space-between;gap:10px}
.kgv-card-bd h3{margin:11px 0 0;font-size:19px;font-weight:700;line-height:1.45}
.kgv-card:hover h3{color:var(--kgv-red)}
.kgv-card-bd p{margin:10px 0 0;font-size:13.5px;line-height:1.8;color:var(--kgv-mute)}
.kgv-more{display:inline-flex;align-items:center;gap:5px;margin-top:14px;font-size:12.5px;font-weight:600;color:var(--kgv-gold-ink)}
.kgv-plain{background:var(--kgv-card);border:1px solid var(--kgv-line);border-radius:12px;padding:22px 24px}
.kgv-plain p{margin:0;font-size:14px;line-height:1.9;color:#3c3229}
.kgv-src{display:inline-block;margin-top:12px;font-size:12px;color:#8a6728}  /* 原 #96702c 在米底 4.44:1，压一档到 4.57 */
.kgv-src:hover{text-decoration:underline}
.kgv-portal{padding:20px 22px}
.kgv-portal .kgv-phd{display:flex;align-items:center;gap:12px}
.kgv-ico{flex:none;width:40px;height:40px;border-radius:50%;display:flex;align-items:center;justify-content:center;
  background:rgba(168,50,42,.08);color:var(--kgv-red);font-size:17px;font-weight:700}
.kgv-portal h3{margin:0;font-size:15.5px;font-weight:700}
.kgv-portal .org{margin:3px 0 0;font-size:12px;color:var(--kgv-mute)}
.kgv-portal em{display:block;margin-top:12px;font-size:13px;line-height:1.8;color:var(--kgv-mute);font-style:normal}
.kgv-portal .go{margin-top:12px;font-size:12px;color:#8a6728;font-weight:600}
.kgv-thread{display:block;background:var(--kgv-card);border:1px solid var(--kgv-line);border-radius:12px;padding:18px 20px;
  transition:border-color .2s,box-shadow .2s}
.kgv-thread:hover{border-color:rgba(168,50,42,.45);box-shadow:0 10px 22px rgba(44,35,29,.08)}
.kgv-thread .top{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:9px}
.kgv-thread h3{margin:0;font-size:16.5px;font-weight:700;line-height:1.5}
.kgv-thread:hover h3{color:var(--kgv-red)}
.kgv-thread p{margin:8px 0 0;font-size:13px;line-height:1.8;color:var(--kgv-mute);
  display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.kgv-empty{border:1px dashed var(--kgv-line);border-radius:12px;padding:26px;text-align:center;color:var(--kgv-mute);font-size:13.5px}
.kgv-outro{background:#2a1210;color:#f6efe6;position:relative;overflow:hidden}
.kgv-outro-in{position:relative;z-index:2;max-width:820px;margin:0 auto;padding:82px 20px;text-align:center}
.kgv-outro h2{margin:16px 0 0;font-size:31px;font-weight:800;letter-spacing:1px;color:#fff}
.kgv-outro p{margin:18px 0 0;font-size:14.5px;line-height:1.95;color:#cdbeb0}
.kgv-outro .kgv-btns{justify-content:center}
.kgv-outro .note{margin-top:26px;font-size:12px;color:rgba(246,239,230,.5)}
@media(max-width:1100px){.kgv-grid.c3{grid-template-columns:repeat(2,1fr)}.kgv-hero h1{font-size:38px}}
@media(max-width:900px){
  .kgv-road::before{left:22px}
  .kgv-node,.kgv-node:nth-child(even){flex-direction:row}
  .kgv-node::before{left:22px;top:6px}
  .kgv-node-card,.kgv-node:nth-child(even) .kgv-node-card{width:calc(100% - 56px);margin:0 0 0 56px}
  .kgv-nums-in{grid-template-columns:repeat(2,1fr);gap:18px}
  .kgv-hero-in{padding:70px 20px 62px}
  .kgv-hero{margin-top:-30px}
  .kgv-sec{padding:52px 18px}
  .kgv-head{margin-bottom:32px}
  .kgv-head h2{font-size:24px}
  .kgv-grid.c2,.kgv-grid.c3{grid-template-columns:1fr}
  .kgv-hero h1{font-size:30px;line-height:1.3}
  .kgv-hero-sub{font-size:14.5px}
  .kgv-outro h2{font-size:24px}
  .kgv-num b{font-size:26px}
  .kgv-figs img{height:150px}
  .kgv-card .thumb,.kgv-card .thumb-ph{height:170px}
}
@media(max-width:520px){.kgv-hero h1{font-size:26px}.kgv-btn{padding:11px 18px;font-size:13.5px}.kgv-figs{grid-template-columns:1fr}}
</style>`;

const SC_CSS = `<style>.sc-wrap{max-width:1120px;margin:0 auto}.sc-hero{padding:14px 0 6px}.sc-hero h1{font-size:28px;margin:8px 0 8px}.sc-hero p{color:#5f666e;font-size:14px;line-height:1.9;max-width:820px}.sc-tabs{display:flex;gap:8px;margin:14px 0 4px}.sc-tab{padding:6px 16px;border-radius:999px;border:1px solid var(--line,#e6e6e2);font-size:14px;color:#333;background:#fff}.sc-tab.on{background:#AC4429;border-color:#AC4429;color:#fff;font-weight:600}.sc-search{display:flex;gap:8px;margin:12px 0 4px;max-width:440px}.sc-search input{flex:1;border:1px solid var(--line,#e6e6e2);border-radius:999px;padding:8px 14px;font:inherit;background:#fff;color:inherit}.sc-search button{border:0;border-radius:999px;padding:8px 18px;background:#AC4429;color:#fff;font:inherit;cursor:pointer}.sc-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:14px;margin:16px 0 8px}.sc-card{border:1px solid var(--line,#e6e6e2);border-radius:16px;background:#fff;overflow:hidden;text-decoration:none;color:inherit;display:flex;flex-direction:column;transition:box-shadow .15s,transform .15s}.sc-card:hover{box-shadow:0 10px 26px rgba(0,0,0,.08);transform:translateY(-2px)}.sc-thumb{aspect-ratio:16/9;background:#f2ede6;display:block;width:100%;object-fit:cover}.sc-body{padding:12px 14px 14px}.sc-top{display:flex;align-items:center;gap:6px}.sc-chip{font-size:12px;border-radius:999px;padding:1px 9px;background:#F3E2D2;color:#8F3520}.sc-ver{margin-left:auto;color:#6d6d66;font-size:12px}.sc-name{display:block;font-size:15.5px;font-weight:700;margin:7px 0 4px;color:#1f2328}.sc-desc{color:#5f666e;font-size:12.5px;line-height:1.7;min-height:2.6em}.sc-meta{color:#6d6d66;font-size:12px;margin-top:8px;display:flex;justify-content:space-between;gap:8px}.sc-detail{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,0.95fr);gap:26px;margin:16px 0 8px}.sc-shot{width:100%;border:1px solid var(--line,#e6e6e2);border-radius:14px;display:block;background:#f2ede6}.sc-gal{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(200px,100%),1fr));gap:12px;margin-top:12px}.sc-gal .sc-fig{margin:0}.sc-gal .sc-fig img{width:100%;aspect-ratio:16/10;object-fit:cover;object-position:top;border-radius:10px;border:1px solid var(--line,#e6e6e2);display:block}.sc-gal .sc-fig figcaption{font-size:12.5px;color:#5f666e;margin-top:6px;text-align:center}.sc-gal .sc-fig img{cursor:zoom-in}.sc-lb{position:fixed;inset:0;z-index:9998;background:rgba(12,14,16,.93);display:flex;align-items:center;justify-content:center;padding:56px 64px}.sc-lb[hidden]{display:none}.sc-lb img{max-width:100%;max-height:100%;width:auto;height:auto;border-radius:8px;box-shadow:0 24px 70px rgba(0,0,0,.55);background:#fff;cursor:zoom-out}.sc-lb button{position:absolute;border:0;background:rgba(255,255,255,.15);color:#fff;width:46px;height:46px;border-radius:50%;font-size:24px;line-height:1;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0;transition:background .15s}.sc-lb button:hover{background:rgba(255,255,255,.3)}.sc-lb-x{top:16px;right:16px}.sc-lb-p{left:14px;top:50%;transform:translateY(-50%)}.sc-lb-n{right:14px;top:50%;transform:translateY(-50%)}.sc-lb-c{position:absolute;left:0;right:0;bottom:14px;text-align:center;color:#d7dbe0;font-size:13px;letter-spacing:.02em}@media(max-width:640px){.sc-lb{padding:44px 10px}.sc-lb-p{left:6px}.sc-lb-n{right:6px}}.sc-kv{width:100%;border-collapse:collapse;font-size:13.5px}.sc-kv th{text-align:left;color:#5f666e;font-weight:500;width:112px;padding:6px 0;vertical-align:top}.sc-kv td{padding:6px 0;color:#1f2328;word-break:break-word}.sc-h2{font-size:18px;margin:26px 0 8px}.sc-files{font:12px/1.7 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;background:#fbfaf7;border:1px solid var(--line,#e6e6e2);border-radius:12px;padding:12px 14px;max-height:280px;overflow:auto;white-space:pre}.sc-install{background:#fbf7f1;border:1px solid #eadfce;border-radius:14px;padding:14px 16px;margin-top:10px}.sc-cmd{font:12.5px/1.75 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;background:#1f2328;color:#f4f4f2;border-radius:10px;padding:12px 14px;overflow:auto;white-space:pre;margin:8px 0 10px}.sc-btn{display:inline-block;background:#AC4429;color:#fff;border-radius:999px;padding:9px 18px;font-size:14px;font-weight:600;text-decoration:none;border:0;cursor:pointer}.sc-btn.ghost{background:transparent;color:#AC4429;border:1px solid #AC4429}.sc-note{color:#6d6d66;font-size:12.5px;line-height:1.8}.sc-crumb{font-size:12.5px;color:#6d6d66;margin:10px 0 0}.sc-crumb a{color:#AC4429}@media(max-width:860px){.sc-detail{grid-template-columns:minmax(0,1fr)}}@media(max-width:600px){.sc-grid{grid-template-columns:minmax(0,1fr)}}html.dark .sc-card,html.dark .sc-tab,html.dark .sc-search input{background:#1f2328;border-color:#333;color:#e8e8e4}html.dark .sc-name{color:#f2f3f5}html.dark .sc-shot,html.dark .sc-thumb{background:#2a2f36}html.dark .sc-gal .sc-fig figcaption{color:#9aa3ad}html.dark .sc-files{background:#1a1e23;border-color:#333;color:#c9cfd6}html.dark .sc-install{background:#241f1a;border-color:#3a2f24}</style>`;

const ST_CSS = `<style>.st-hero h1{font-size:28px;margin:20px 0 6px}.st-hero p{color:#5f666e;max-width:780px;line-height:1.9;margin:0 0 4px}.st-tabs{display:flex;gap:6px;margin:16px 0 6px}.st-tab{padding:6px 16px;border-radius:999px;border:1px solid #d9dee3;color:#333;text-decoration:none;font-size:14px;background:#fff}.st-tab.on{background:#AC4429;border-color:#AC4429;color:#fff;font-weight:600}.st-tab:hover{border-color:#AC4429;color:#AC4429}.st-search{margin:10px 0 4px;display:flex;gap:8px;max-width:420px}.st-search input{flex:1;border:1px solid #d9dee3;border-radius:999px;padding:7px 14px;font:inherit}.st-search .btn{border-radius:999px}.st-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:14px;margin-top:16px}.st-card{display:flex;gap:12px;border:1px solid var(--line,#e6e6e2);background:#fff;border-radius:16px;padding:16px;text-decoration:none;color:inherit;transition:box-shadow .15s,transform .15s}.st-card:hover{box-shadow:0 10px 26px rgba(0,0,0,.08);transform:translateY(-2px)}.st-ic{width:52px;height:52px;border-radius:13px;flex:none;display:flex;align-items:center;justify-content:center;font-size:26px;background:#F7EDE0}.st-body{min-width:0}.st-top{display:flex;align-items:center;gap:6px}.st-chip{font-size:12px;border-radius:999px;padding:1px 9px}.st-chip.p{background:#E7EFEA;color:#2e6b34}.st-chip.t{background:#F3E2D2;color:#8F3520}.st-ver{margin-left:auto;color:#6d6d66;font-size:12px}.st-name{display:block;font-size:15.5px;margin:6px 0 4px;font-family:var(--font-serif,"Noto Serif SC",serif);color:#1f2328}.st-desc{color:#5f666e;font-size:12.5px;line-height:1.7;min-height:2.4em}.st-meta{color:#6d6d66;font-size:12px;margin-top:6px}.st-go{color:#AC4429}@media(max-width:600px){.st-grid{grid-template-columns:1fr}}</style>`;

// 源：/downloads 页表格（文件系统扫描结果，无 DB 数据）
const SHOWCASE_THEMES = [
  ['antai', '案台 Antai', '1.0.0'], ['astra', 'Astra 蓝调轻盈', '1.0.0'], ['bl', 'bl', '1.0.0'],
  ['chawiki', 'ChaWiki', '1.0.0'], ['duyi', '独一 Duyi', '1.0.0'], ['forest', '森林 Forest', '1.0.0'],
  ['hanyan', '寒砚 Hanyan', '1.0.0'], ['help', '帮助 Help', '2.3.0'], ['huangyu', '黄羽 Huangyu', '1.0.0'],
  ['kangri', 'kangri', '1.0.0'], ['kejiyuan', '科技原 Kejiyuan', '1.0.0'], ['kuake', '夸克 Kuake', '1.0.0'],
  ['liuchuan', '柳川 Liuchuan', '1.0.0'], ['lvjian', '绿简', '1.0.0'], ['mayu', '码语 Mayu', '1.0.0'],
  ['mobai', '墨白 Mobai', '2.0.0'], ['octern', '暖纸 WarmPaper', '2.0.0'], ['paiji', '派记 Paiji', '1.0.0'],
  ['pidan', '皮蛋 Pidan', '1.0.0'], ['pinyun', '品云 Pinyun', '1.0.0'], ['pyq', '朋友圈 Pyq', '2.0.0'],
  ['qichu', '琪初 Qichu', '1.0.0'], ['rongguang', '绒光 Rongguang', '1.0.0'], ['tales-hue', 'Tales Hue（Tales 彩）', '1.0.0'],
  ['tales-ink', 'Tales Ink（Tales 墨）', '1.0.0'], ['teadoc', 'TeaDoc', '1.0.1'], ['tianqing', '天青 Tianqing', '1.0.0'],
  ['wenshu', '文枢 Wenshu', '1.0.0'], ['xinglan', '星澈 Xinglan', '1.0.0'], ['xinlv', '新绿 Xinlv', '1.0.0'],
  ['yecha', 'yecha', '1.1.0'], ['yuesi', '跃思 Yuesi', '1.0.0'], ['yunku', '云库 Yunku', '1.0.0'],
  ['zhijian', '纸笺 Zhijian', '1.0.0'], ['zhiku', '知库', '1.0.0'],
];
const SHOWCASE_PLUGINS = [
  ['ai', 'AI 能力', '0.1.0'], ['autosave', '文章自动保存', '1.0.0'], ['demo', '在线体验与监控', '1.0.0'],
  ['entry-static', '词条页静态化', '1.0.0'], ['forum', '论坛 Forum', '1.2.0'], ['guardweb', '防采集', '1.0.0'],
  ['home-static', '首页生成静态', '1.0.0'], ['imgopt', '图片优化 ImgOpt', '0.1.0'], ['links', '友链·网址导航', '1.5.1'],
  ['lqbookmarks', '收藏（书签）', '1.0.0'], ['lqlegacy', '老站口令透明升级', '1.0.0'], ['lqnotes', '云笔记', '1.2.0'],
  ['lqprobe', 'lqprobe', ''], ['lqtopics', 'lqtopics', ''], ['mall', '商城 Mall', '0.1.0'],
  ['market', '应用市场收录', '1.0.0'], ['poly', '多语言', '1.0.0'], ['site', '企业官网', '0.1.1'],
  ['statx', '统计与站点健康', '1.3.2.r12'], ['subscribe', '邮件订阅', '1.0.0'], ['victory', '抗战胜利纪念页', '1.0.0'],
];

/* ─────────────────────────────────────────────────────────────────────────────
 * 4. 通用工具
 * ───────────────────────────────────────────────────────────────────────────── */

const N = x => (Number.isFinite(Number(x)) ? Number(x) : 0);
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}
function safeHref(u) {
  const s = String(u == null ? '' : u).trim();
  if (!s || s === '#') return '#';
  if (/^(https?:|mailto:)/i.test(s)) return s;
  if (/^\/(?!\/)/.test(s)) return s;
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return '#';
  return s;
}
function plain(s) {
  return String(s == null ? '' : s)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[#>*_`~|]/g, ' ')
    .replace(/\s+/g, ' ').trim();
}
function excerpt(s, n) { return plain(s).slice(0, n || 120); }
function postHref(slug) { return '/' + encodeURIComponent(String(slug || '')) + '.html'; }
function chars(s) { return Array.from(String(s == null ? '' : s)); }
function badgeCls(c) {
  return ({ '事变': 'b-shibian', '战役': 'b-zhanyi', '政策': 'b-zhengce', '国际': 'b-guoji', '胜利': 'b-shengli' })[c] || 'b-qita';
}
// 北京时间（不使用 Date.parse 解析无时区历史日期）
function bjNow() {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() };
}
/**
 * 抗战胜利周年（唯一口径，2026-11-30）
 * ---------------------------------------------------------------------------
 * 老吕：「这个年份要会自动修改，到 2027 年自动切换，包括周年纪念」。
 *
 * ★ **切换点是 9 月 3 日**（中国人民抗日战争胜利纪念日），不是 1 月 1 日。
 *   2027-01-15 打开时，"第 82 个周年" 还没到 —— 那时仍处在第 81 个周年里。
 *   按自然年切换会整整提前 8 个月把周年数说大一年，这是史实级错误。
 * ★ 时间取 bjNow()（北京时间），不取服务器本地时区 —— 见铁律"时间与时区-唯一口径"。
 * ★ **只写这一处**。首页和纪念页必须同源，否则同一时刻两个页面说两个数。
 */
function annivNow() {
  const now = bjNow();
  const passed = (now.m > 9) || (now.m === 9 && now.d >= 3);
  const annivYear = passed ? now.y : now.y - 1;
  return {
    year: now.y,                      // 自然年（"1945 — 2026" 这种跨度用）
    annivYear,                        // 这个周年所属的年份
    anniv: Math.max(1, annivYear - 1945),
    passed,                           // 今年 9·3 过了没有
  };
}

function intParam(v, def, min, max) {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : def;
}

/* ─────────────────────────────────────────────────────────────────────────────
 * 5. 只读数据库（显式 SQL，无共享依赖）
 * ───────────────────────────────────────────────────────────────────────────── */

const POST = "type='post' AND status='publish' AND deleted_at IS NULL";
const POST_C = "c.type='post' AND c.status='publish' AND c.deleted_at IS NULL";
const DICT_WHERE = POST_C + " AND lq_plain_len(c.content) < 130";
let _db = null, _dbPath = null;

function getDb() {
  const p = process.env.CONTENT_DB || path.join(__dirname, '../data/content.db');
  if (_db && _dbPath === p) return _db;
  _dbPath = p;
  try {
    const d = new DatabaseSync(p, { readOnly: true });
    if (typeof d.function === 'function') {
      // MySQL REGEXP_REPLACE 的 SQLite 等价口径：先去图片路径与 URL，再按字符计数（阈值 130）
      d.function('lq_plain_len', { deterministic: true }, s => {
        const t = String(s == null ? '' : s)
          .replace(/\/static\/img\/[^ )]+/g, '')
          .replace(/https?:\/\/[^ )]+/g, '');
        return Array.from(t).length;
      });
    }
    _db = d;
  } catch (e) { _db = null; }
  return _db;
}
function all(sql, params) {
  const d = getDb(); if (!d) return [];
  try { return d.prepare(sql).all(...(params || [])); } catch (e) { return []; }
}
function one(sql, params) {
  const d = getDb(); if (!d) return null;
  try { return d.prepare(sql).get(...(params || [])) || null; } catch (e) { return null; }
}
function opt(name) {
  const r = one('SELECT value FROM options WHERE name=?', [String(name)]);
  return r ? String(r.value == null ? '' : r.value) : '';
}
function optJson(name) { try { return JSON.parse(opt(name) || ''); } catch (e) { return null; } }
function ph(n) { return Array(n).fill('?').join(','); }
function catsFor(ids) {
  if (!ids.length) return [];
  const rows = all('SELECT r.content_id, m.type, m.name, m.slug FROM relationships r JOIN metas m ON m.id=r.meta_id'
    + ' WHERE r.content_id IN (' + ph(ids.length) + ") AND m.type IN ('category','tag')", ids);
  const m = new Map();
  for (const r of rows) {
    if (!m.has(r.content_id)) m.set(r.content_id, { cats: [], tags: [] });
    m.get(r.content_id)[r.type === 'category' ? 'cats' : 'tags'].push(r);
  }
  return ids.map(id => m.get(id) || { cats: [], tags: [] });
}
function rowsByIds(ids) {
  if (!ids.length) return [];
  const rows = all('SELECT id,type,title,slug,excerpt,content,published_at,pub_y,pub_m FROM contents WHERE id IN (' + ph(ids.length) + ')', ids);
  const by = new Map(rows.map(r => [N(r.id), r]));
  const cats = catsFor(ids);
  return ids.map((id, i) => {
    const r = by.get(id) || { id };
    return Object.assign({}, r, { cats: cats[i].cats, tags: cats[i].tags });
  });
}
function siteLabel() { return String(opt('site.label') || opt('site.name') || '抗日记忆馆'); }
function siteSub() { return String(opt('site.subtitle') || opt('site.description') || ''); }
function brandLabel() { return siteLabel(); }
function footerDesc() {
  return String(opt('site.footer') || '').trim()
    || '本站史料内容均标注出处，欢迎考证与补充。若有错漏，请在论坛反馈或投稿修正。以时间为经，以史料为纬，铭记历史，珍爱和平。';
}
function navItems(zone) {
  const raw = optJson('nav.custom');
  if (!Array.isArray(raw)) return [];
  return raw.filter(x => {
    if (!x || !x.uri) return false;
    const z = x.zone == null ? 'top' : x.zone;
    return Array.isArray(z) ? z.includes(zone) : String(z) === zone;
  }).map(x => ({
    href: safeHref(x.uri), label: String(x.label || x.uri),
    children: Array.isArray(x.children) ? x.children : null,
  }));
}

/* ─────────────────────────────────────────────────────────────────────────────
 * 6. 与 themes/kangri/views.js 一致的 shell（共享 shell 被主题 CSS 隐藏，必须自带）
 * ───────────────────────────────────────────────────────────────────────────── */

const SKIN = '/theme/kangri/';
const ICO_CHEVRON = '<svg class="ico nav-dd-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg>';
const ICO_USER = '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="5"></circle><path d="M20 21a8 8 0 0 0-16 0"></path></svg>';
const PAGE_SCRIPT = `<script>
(function () {
  var d = document.documentElement, b = document.getElementById('darkToggle');
  function apply(on){ d.classList.toggle('dark', on); }
  var saved = null;
  try { saved = localStorage.getItem('yecha-dark'); } catch (e) {}
  if (saved === null) { apply(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches); }
  else { apply(saved === '1'); }
  if (b) b.addEventListener('click', function () {
    var on = d.classList.toggle('dark');
    try { localStorage.setItem('yecha-dark', on ? '1' : '0'); } catch (e) {}
  });
})();
(function () {
  var lb = document.getElementById('langBtn'), lm = document.getElementById('langMenu');
  if (!lb || !lm) return;
  function setLang(open) { lm.hidden = !open; lb.setAttribute('aria-expanded', open ? 'true' : 'false'); }
  lb.addEventListener('click', function (ev) { ev.stopPropagation(); setLang(lm.hidden); });
  document.addEventListener('click', function () { setLang(false); });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') { setLang(false); } });
})();
(function () {
  var dds = Array.prototype.slice.call(document.querySelectorAll('.nav-dd'));
  if (!dds.length) return;
  function closeAll(except) {
    dds.forEach(function (dd) {
      if (dd === except) return;
      dd.classList.remove('open');
      var b = dd.querySelector('.nav-dd-btn');
      if (b) b.setAttribute('aria-expanded', 'false');
    });
  }
  dds.forEach(function (dd) {
    var btn = dd.querySelector('.nav-dd-btn');
    if (!btn || btn.tagName === 'A') return;
    btn.addEventListener('click', function (ev) {
      ev.preventDefault(); ev.stopPropagation();
      var open = dd.classList.toggle('open');
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      closeAll(dd);
    });
  });
  document.addEventListener('click', function () { closeAll(null); });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') { closeAll(null); } });
})();
(function () {
  var nt = document.getElementById('navToggle'), dr = document.getElementById('drawer'), dc = document.getElementById('drawerClose');
  if (!nt || !dr) return;
  function setDrawer(open) {
    dr.classList.toggle('open', open);
    nt.setAttribute('aria-expanded', open ? 'true' : 'false');
    document.body.style.overflow = open ? 'hidden' : '';
  }
  nt.addEventListener('click', function () { setDrawer(!dr.classList.contains('open')); });
  if (dc) { dc.addEventListener('click', function () { setDrawer(false); }); }
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') { setDrawer(false); } });
  window.addEventListener('resize', function () { if (window.innerWidth > 760) { setDrawer(false); } });
})();
document.addEventListener('error', function (e) {
  var t = e.target;
  if (t && t.tagName === 'IMG') {
    var s = document.createElement('span');
    s.className = 'img-miss';
    s.textContent = t.getAttribute('alt') || '图片加载失败';
    t.replaceWith(s);
  }
}, true);
</script>`;

function topNavHtml(items) {
  return items.map(it => {
    const href = esc(it.href), label = esc(it.label);
    if (it.children && it.children.length) {
      const cols = it.children.map(g => `<div class="nav-mega-col"><div class="nav-mega-cap">${esc(g.label || '')}</div>`
        + (Array.isArray(g.items) ? g.items.map(c => `<a href="${esc(safeHref(c.href))}">${esc(c.label || '')}</a>`).join('') : '') + '</div>').join('');
      return `<div class="nav-dd nav-mega"><a class="nav-dd-btn" href="${href}" aria-haspopup="true" aria-expanded="false"><span>${label}</span>${ICO_CHEVRON}</a>`
        + `<div class="nav-dd-menu nav-mega-menu"${it.children.length < 3 ? ' style="min-width:228px;grid-template-columns:1fr"' : ''}>${cols}</div></div>`;
    }
    return `<a href="${href}">${label}</a>`;
  }).join('');
}
function drawerNavHtml(items) {
  return items.map(it => {
    const href = esc(it.href), label = esc(it.label);
    if (it.children && it.children.length) {
      const cols = it.children.map(g => `<div class="drawer-sub-cap2">${esc(g.label || '')}</div>`
        + (Array.isArray(g.items) ? g.items.map(c => `<a class="drawer-sub-a" href="${esc(safeHref(c.href))}">${esc(c.label || '')}</a>`).join('') : '')).join('');
      return `<div class="drawer-sub"><a class="drawer-sub-cap" href="${href}">${label}</a>${cols}</div>`;
    }
    return `<a href="${href}">${label}</a>`;
  }).join('');
}
function shell(mainHtml, opts) {
  /* 统一走主题外壳（`.layout` 容器 + 可选右栏）。
     ★ `opts.noSide` 必须**透传**下去（2026-11-30 踩过）：这个函数原来只收
       mainHtml，调用方传的 `{noSide:true}` 被静默丢掉 → 纪念页照样带 290px
       空右栏。参数丢掉不报错、页面 200，只有量列宽才看得见。 */
  const o = opts || {};
  try {
    const TV = require('../themes/kangri/views');
    if (TV && typeof TV.shell === 'function') {
      return TV.shell('zh', mainHtml, {
        noSide: !!o.noSide,
        side: o.noSide ? '' : (typeof TV.sidebarHtml === 'function' ? TV.sidebarHtml('zh') : ''),
      });
    }
  } catch (e) { /* 主题未部署时用下面的兜底骨架 */ }
  const top = navItems('top'), foot = navItems('foot');
  const accent = String(opt('theme.accent') || '').trim();
  const accentStyle = /^#[0-9a-fA-F]{3,8}$/.test(accent) ? `<style>:root{--accent:${accent}}</style>` : '';
  const sub = siteSub(), label = brandLabel();
  const footLinks = foot.map((it, i) => `${i > 0 ? ' · ' : ''}<a href="${esc(it.href)}">${esc(it.label)}</a>`).join('');
  const header = `<header class="site-header">
  <div class="wrap">
    <a class="brand" href="/" title="${esc(label)}" aria-label="${esc(label)}">
      <img class="brand-logo" src="${SKIN}logo.svg" alt="${esc(label)}">
      <span class="brand-word">${esc(label)}</span>
    </a>
    <nav class="nav" aria-label="主导航">${topNavHtml(top)}</nav>
    <div class="hd-tools">
      <button type="button" class="icon-btn dark-toggle" id="darkToggle" aria-label="深色模式" title="深色模式">
        <span class="ico-moon"><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401"/></svg></span>
        <span class="ico-sun" hidden><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2"></path><path d="M12 20v2"></path><path d="m4.93 4.93 1.41 1.41"></path><path d="m17.66 17.66 1.41 1.41"></path><path d="M2 12h2"></path><path d="M20 12h2"></path><path d="m6.34 17.66-1.41 1.41"></path><path d="m19.07 4.93-1.41 1.41"></path></svg></span>
      </button>
      <a class="btn-login" href="/login">${ICO_USER}登录</a>
      <a class="kg-register" href="/register">注册</a>
      <button type="button" class="icon-btn nav-toggle" id="navToggle" aria-label="菜单" aria-expanded="false">
        <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h16"></path><path d="M4 12h16"></path><path d="M4 19h16"></path></svg>
      </button>
    </div>
  </div>
  <div class="drawer" id="drawer">
    <div class="drawer-in">
      <button type="button" class="drawer-close" id="drawerClose" aria-label="Close">
        <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"></path><path d="m6 6 12 12"></path></svg>
      </button>
      <nav class="drawer-nav">${drawerNavHtml(top)}</nav>
      <div class="drawer-group">
        <div class="drawer-cap">账号</div>
        <div class="drawer-langs"><a href="/login">登录</a><a href="/register">注册</a></div>
      </div>
    </div>
  </div>
</header>`;
  const footer = `<footer class="site-footer"><p class="kg-footer-desc">${esc(footerDesc())}</p><div class="wrap">
  <span>${footLinks}</span>
  <span>© ${bjNow().y} ${esc(label)}${sub ? ' · ' + esc(sub) : ''}</span>
</div></footer>`;
  return [accentStyle, header, '<div class="layout no-side">',
    `<main class="main">${mainHtml}</main>`, '<aside class="side"></aside>',
    '</div>', footer, PAGE_SCRIPT].join('\n');
}
function notFoundView(title) {
  return { html: `<div class="empty" style="padding:70px 0">404 · ${esc(title || '页面不存在')}</div>`, title: '404 · ' + siteLabel(), status: 404 };
}

/* ─────────────────────────────────────────────────────────────────────────────
 * 7. 各页面视图（模板 DOM 与源站 partials 一致）
 * ───────────────────────────────────────────────────────────────────────────── */

const MONTH_NAMES = ['', '一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月'];

function chronoOverviewView() {
  const label = siteLabel();
  const years = all('SELECT pub_y AS y, COUNT(*) AS n FROM contents WHERE ' + POST
    + ' AND pub_y BETWEEN 1931 AND 1945 GROUP BY pub_y ORDER BY y ASC');
  let total = 0;
  for (const r of years) total += N(r.n);
  const byYear = {};
  for (const r of years) {
    const y = N(r.y);
    byYear[y] = all('SELECT id,title,slug,pub_y,pub_m FROM contents WHERE ' + POST
      + " AND pub_y=? ORDER BY (content LIKE '%/static/img/wiki/%') DESC, pub_m DESC, id ASC LIMIT 3", [y]);
  }
  const span = years.length ? N(years[0].y) + '–' + N(years[years.length - 1].y) : '';
  let html = `<div class="page-head"><h1>抗战编年</h1><span class="sub">${esc(span)} · 共 ${total} 条史料</span></div>\n`
    + '<p class="kg-chrono-lead">按年份排列的全部史料。年份取自条目正文中的史实时间，<strong>没有可靠年份的条目不进这条时间轴</strong>——宁缺勿滥，以免在时间线上给出错误印象。只想看关键节点？<a href="/archives">看抗战大事件（83 个里程碑）→</a></p>\n'
    + '<nav class="kg-chrono-nav" aria-label="年份导航">'
    + years.map(r => `<a href="/chrono/${N(r.y)}">${N(r.y)}<span class="n">${N(r.n)}</span></a>`).join('') + '</nav>';
  for (const r of years) {
    const y = N(r.y), n = N(r.n), list = byYear[y] || [];
    html += `<section class="kg-chrono-y"><div class="kg-chrono-yh"><h2>${y} 年</h2><span class="cnt">${n} 条</span>`
      + (n > 3 ? `<a class="more" href="/chrono/${y}">查看全部 →</a>` : '') + '</div><ul class="kg-chrono-list">'
      + list.map(p => {
        const mm = N(p.pub_m);
        return '<li>' + (mm >= 1 && mm <= 12 ? `<span class="m">${mm}月</span>` : '')
          + `<a href="${esc(postHref(p.slug))}">${esc(p.title)}</a></li>`;
      }).join('') + '</ul></section>';
  }
  return { html, title: '抗战编年 · ' + label };
}

function chronoYearView(y) {
  const label = siteLabel();
  if (y < 1931 || y > 1945) return notFoundView('抗战编年');
  const ids = all('SELECT id FROM contents WHERE ' + POST + ' AND pub_y=? ORDER BY pub_m ASC, id ASC LIMIT 600', [y]).map(r => N(r.id));
  const rows = rowsByIds(ids);
  if (!rows.length) return notFoundView(y + ' 年 · 抗战编年');
  const byMonth = new Map();
  for (const p of rows) {
    const s = String(p.published_at == null ? '' : p.published_at);
    let m = 0;
    const mm = Number(s.slice(5, 7)), dd = Number(s.slice(8, 10));
    if (mm >= 1 && mm <= 12 && !(mm === 1 && dd === 1)) m = mm;
    if (!byMonth.has(m)) byMonth.set(m, []);
    byMonth.get(m).push(p);
  }
  const months = Array.from(byMonth.keys()).sort((a, b) => a - b);
  const prev = one('SELECT pub_y AS y FROM contents WHERE ' + POST + ' AND pub_y BETWEEN 1931 AND 1945 AND pub_y<? ORDER BY pub_y DESC LIMIT 1', [y]);
  const next = one('SELECT pub_y AS y FROM contents WHERE ' + POST + ' AND pub_y BETWEEN 1931 AND 1945 AND pub_y>? ORDER BY pub_y ASC LIMIT 1', [y]);
  let html = `<div class="page-head"><h1>${y} 年</h1><span class="sub">共 ${rows.length} 条</span></div>`
    + `<nav class="kg-chrono-crumb" aria-label="面包屑"><a href="/chrono">抗战编年</a> <span>/</span> <strong>${y} 年</strong></nav>`;
  for (const m of months) {
    const list = byMonth.get(m);
    html += `<section class="kg-chrono-m"><h2>${m === 0 ? '月份不详' : MONTH_NAMES[m]}<span class="cnt">${list.length} 条</span></h2><ul class="kg-chrono-list">`;
    for (const p of list) {
      const cat = (p.cats || [])[0];
      html += '<li>' + `<a href="${esc(postHref(p.slug))}">${esc(p.title)}</a>`
        + (cat ? `<a class="cat" href="/category/${encodeURIComponent(cat.slug)}/">${esc(cat.name)}</a>` : '')
        + (p.excerpt ? `<span class="ex">${esc(excerpt(p.excerpt, 52))}</span>` : '') + '</li>';
    }
    html += '</ul></section>';
  }
  html += '<nav class="kg-chrono-pn" aria-label="年份切换">'
    + (prev ? `<a class="prev" href="/chrono/${N(prev.y)}">← ${N(prev.y)} 年</a>` : '<span></span>')
    + '<a class="all" href="/chrono">全部年份</a>'
    + (next ? `<a class="next" href="/chrono/${N(next.y)}">${N(next.y)} 年 →</a>` : '<span></span>') + '</nav>';
  return { html, title: `${y} 年 · 抗战编年 · ${label}` };
}

function topicIndexView() {
  const label = siteLabel();
  let html = `<div class="page-head"><h1>专题馆</h1><span class="sub">${TOPIC_KEYS.length} 个专题</span></div>\n`
    + '<p class="kg-chrono-lead">时间轴之外的第二条路：按主题聚合。每个专题把散落在各年份的史料串成一条线——事件经过、施害与受害、证据与追责。</p>\n'
    + '<div class="kg-topic-grid">';
  for (const slug of TOPIC_KEYS) {
    const t = KG_TOPICS[slug];
    const parts = [], params = [];
    if (t.tags.length) {
      parts.push('EXISTS (SELECT 1 FROM relationships r WHERE r.content_id=c.id AND r.meta_id IN (SELECT id FROM metas WHERE type=\'tag\' AND name IN (' + ph(t.tags.length) + ')))');
      params.push(...t.tags);
    }
    for (const k of t.kw) { parts.push('(c.title LIKE ?)'); params.push('%' + k + '%'); }
    const cnt = N(one('SELECT COUNT(*) AS n FROM contents c WHERE ' + POST_C + ' AND (' + parts.join(' OR ') + ')', params).n);
    html += `<a class="kg-topic-card" href="/topic/${encodeURIComponent(slug)}"><div class="h">${esc(t.title)}</div>`
      + (t.sub ? `<div class="s">${esc(t.sub)}</div>` : '')
      + (t.lead ? `<div class="l">${esc(excerpt(t.lead, 76))}</div>` : '')
      + `<div class="n">${cnt} 条史料 →</div></a>`;
  }
  html += '</div>';
  /* 频道化侧栏（2026-11-30）：左栏=专题目录，右栏=全馆规模 + 关键词 + 换读法 */
  const S = require('./kg-side');
  const deps = { TOPIC_KEYS, KG_TOPICS, topicWhere, one, POST_C, N, DICT_CATS, dictWhereClause };
  return {
    html, title: '专题馆 · ' + label,
    sideLeftHtml: S.topicLeft(deps, ''),
    sideRightHtml: S.topicIndexRight(deps),
  };
}

function topicWhere(t) {
  const parts = [], params = [];
  if (t.tags && t.tags.length) {
    parts.push('EXISTS (SELECT 1 FROM relationships r WHERE r.content_id=c.id AND r.meta_id IN (SELECT id FROM metas WHERE type=\'tag\' AND name IN (' + ph(t.tags.length) + ')))');
    params.push(...t.tags);
  }
  for (const k of (t.kw || [])) { parts.push('(c.title LIKE ?)'); params.push('%' + k + '%'); }
  return { sql: parts.join(' OR '), params };
}

function topicPageView(slug) {
  const label = siteLabel();
  const t = KG_TOPICS[slug];
  if (!t) return notFoundView('专题馆');
  const w = topicWhere(t);
  if (!w.sql) return notFoundView(t.title);
  const where = POST_C + ' AND (' + w.sql + ')';
  const total = N(one('SELECT COUNT(*) AS n FROM contents c WHERE ' + where, w.params).n);
  const ids = all('SELECT c.id FROM contents c WHERE ' + where + ' ORDER BY c.pub_y DESC, c.id ASC LIMIT 600', w.params).map(r => N(r.id));
  let rows = rowsByIds(ids);
  const kw = t.kw || [];
  if (kw.length && rows.length) {
    rows = rows.slice().sort((a, b) => {
      const ta = String(a.title || '').toLowerCase(), tb = String(b.title || '').toLowerCase();
      let sa = 0, sb = 0;
      for (const k of kw) {
        const kl = String(k).toLowerCase();
        if (kl && ta.includes(kl)) sa++;
        if (kl && tb.includes(kl)) sb++;
      }
      return sa !== sb ? sb - sa : N(b.pub_y) - N(a.pub_y);
    }).slice(0, 200);
  }
  let html = `<nav class="kg-chrono-crumb" aria-label="面包屑"><a href="/topic">专题馆</a> <span>/</span> <strong>${esc(t.title)}</strong></nav>`
    + `<div class="kg-topic-head"><h1>${esc(t.title)}</h1>` + (t.sub ? `<div class="kg-topic-sub">${esc(t.sub)}</div>` : '') + '</div>'
    + (t.lead ? `<div class="kg-topic-lead">${esc(t.lead)}</div>` : '')
    + `<div class="kg-topic-meta"><span>相关史料 <strong>${total}</strong> 条</span>`
    + (kw.length ? `<span class="kw">关键词：${esc(kw.slice(0, 6).join(' · '))}</span>` : '') + '</div>';
  if (rows.length) {
    html += '<ul class="kg-chrono-list kg-topic-items">' + rows.map(p => {
      const yy = N(p.pub_y);
      return '<li>' + (yy >= 1830 && yy <= 1949 ? `<span class="m">${yy}</span>` : '')
        + `<a href="${esc(postHref(p.slug))}">${esc(p.title)}</a>`
        + (p.excerpt ? `<span class="ex">${esc(excerpt(p.excerpt, 60))}</span>` : '') + '</li>';
    }).join('') + '</ul>';
  } else html += '<div class="empty">本专题暂无条目。</div>';
  if (TOPIC_KEYS.length) {
    html += '<nav class="kg-topic-nav" aria-label="其他专题"><div class="t">其他专题</div><div class="ls">'
      + TOPIC_KEYS.filter(k => k !== slug).map(k => `<a href="/topic/${encodeURIComponent(k)}">${esc(KG_TOPICS[k].title)}</a>`).join('')
      + '<a href="/topic" class="all">全部专题 →</a></div></nav>';
  }
  const S = require('./kg-side');
  const deps = { TOPIC_KEYS, KG_TOPICS, topicWhere, one, POST_C, N, DICT_CATS, dictWhereClause };
  return {
    html, title: `${t.title} · 专题 · ${label}`,
    sideLeftHtml: S.topicLeft(deps, slug),
    sideRightHtml: S.topicRight(deps, slug, rows, total),
  };
}

function dictWhereClause(mid) {
  if (N(mid) > 0) return {
    sql: DICT_WHERE + ' AND EXISTS (SELECT 1 FROM relationships r WHERE r.content_id=c.id AND r.meta_id=?)',
    params: [N(mid)],
  };
  return {
    sql: DICT_WHERE + ' AND NOT EXISTS (SELECT 1 FROM relationships r JOIN metas m ON m.id=r.meta_id'
      + " WHERE r.content_id=c.id AND m.type='category')",
    params: [],
  };
}
function dictIndexView() {
  const groups = [];
  let total = 0;
  for (const [slug, name, mid] of DICT_CATS) {
    const w = dictWhereClause(mid);
    const r = one('SELECT COUNT(*) AS n FROM contents c WHERE ' + w.sql, w.params);
    const n = N(r && r.n);
    if (n > 0) { groups.push({ slug, name, count: n }); total += n; }
  }
  groups.sort((a, b) => b.count - a.count);
  const html = `<div class="page-head"><h1>抗战名词词典</h1><span class="sub">${groups.length} 个门类 · ${total} 条</span></div>\n`
    + '<p class="kg-chrono-lead">这里收的是站内篇幅最短的一类条目——只够交代「是什么、在哪、属于哪一类」。它们单独成篇读不出什么，并列在一起却能看出轮廓：东北的游击战密集到什么程度、哪些县是当年的后方、哪些番号反复出现。</p>\n'
    + '<div class="kg-topic-grid">' + groups.map(g => `<a class="kg-topic-card" href="/dict/${encodeURIComponent(g.slug)}"><div class="h">${esc(g.name)}</div><div class="s">${g.count} 条</div></a>`).join('') + '</div>\n'
    + '<div class="kg-dict-note">本词典条目多为简释，仅交代基本属性，不作展开。需要完整叙述的条目，请看<a href="/chrono">抗战编年</a>或<a href="/topic">专题馆</a>。</div>';
  const S = require('./kg-side');
  const deps = { DICT_CATS, dictWhereClause, one, N };
  return {
    html, title: '抗战名词词典',
    desc: `按战役战斗、地理、人物、建制单位等分类收录的抗战名词简释，共 ${total} 条，${groups.length} 个门类。`,
    sideLeftHtml: S.dictLeft(deps, ''),
    sideRightHtml: S.dictRight(deps, '', [], total, 1, 1),
  };
}
/**
 * 词典条目渲染（2026-11-30）
 * ---------------------------------------------------------------------------
 * 老吕：「词典的图片和代码都需要修正，图片显示，代码渲染好」。
 *
 * 原来 dd 里直接 esc(gloss) —— markdown 原样吐给读者：
 *   ![万全](/static/img/wiki/xxx.webp) *图片来源：中文维基百科「万全区」* 万全，河北西部坝下县。
 * 现在拆成三段分别处理：
 *   ① 图片 → <img class="kg-dict-thumb"> 右浮缩略图（图在 data/static 下，走 /static 路由）
 *   ② 「*图片来源：…*」→ 缩略图下方的小字署名（不占正文）
 *   ③ 其余正文 → md.inline()（链接、行内代码、强调都能正确渲染）
 * 保底：正文里若出现 ``` 围栏码，转成 <pre><code>（当前数据没有，防御未来）
 */
/* md 模块导出 inline()（没有 mdInline）—— 起个别名，让下面读起来仍然是"行内渲染" */
function mdInline(s) { return require('./md').inline(s); }

const DICT_IMG = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const DICT_CREDIT = /\*?图片来源[:：]\s*\[?([^\]*\n]+?)\]?\(?([^)\s*\n]+)?\)?\*?/;

function dictEntry(glossRaw, title) {
  const out = { imgs: [], html: '' };
  if (!glossRaw) return out;

  let text = String(glossRaw);
  /* ① 抽图 */
  text = text.replace(DICT_IMG, function (m0, alt, src) {
    const u = String(src || '');
    if (!/^\/(static|themes|uploads)\//.test(u) && !/^https?:\/\//i.test(u)) return '';
    out.imgs.push({ alt: alt || '', src: u });
    return ' ';
  });
  /* ② 抽来源 */
  const cm = text.match(DICT_CREDIT);
  if (cm) {
    out.credit = String(cm[1] || '').trim();
    out.creditUrl = cm[2] ? String(cm[2]).trim() : '';
    text = text.replace(DICT_CREDIT, ' ');
  }
  text = text.replace(/\s+/g, ' ').trim();

  /* ③ 正文：围栏码单独处理，其余走 inline */
  if (/\`\`\`/.test(glossRaw)) {
    const parts = String(glossRaw).split(/\`\`\`/);
    out.html = parts.map(function (seg, i) {
      if (i % 2 === 1) {
        const body = seg.replace(/^[a-zA-Z0-9+\-]*\n/, '');
        return '<pre><code>' + esc(body) + '</code></pre>';
      }
      return mdInline(seg);
    }).join('');
  } else {
    out.html = mdInline(text);
  }
  return out;
}

/** dd 的内容：缩略图（右浮）+ 正文 + 来源署名 */
function dictDd(entry) {
  if (!entry) return '';
  let h = '';
  if (entry.imgs && entry.imgs.length) {
    const im = entry.imgs[0];
    h += '<img class="kg-dict-thumb" src="' + esc(im.src) + '" alt="' + esc(im.alt || '') + '"'
      + ' loading="lazy" decoding="async" width="112">';
  }
  h += entry.html || '';
  if (entry.credit) {
    h += '<span class="kg-dict-credit">图片来源：'
      + (entry.creditUrl ? '<a href="' + esc(entry.creditUrl) + '" rel="noopener" target="_blank">' + esc(entry.credit) + '</a>'
        : esc(entry.credit)) + '</span>';
  }
  return h;
}

function dictGloss(content, title) {
  let t = String(content == null ? '' : content).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const a = chars(t), b = chars(title == null ? '' : title);
  if (b.length && a.slice(0, b.length).join('') === b.join('')) {
    t = a.slice(b.length).join('').replace(/^[，,、：:\s]+/, '');
  }
  return t;
}
function dictCatView(slug, page) {
  const cfg = DICT_CATS.find(x => x[0] === slug);
  if (!cfg) return notFoundView('抗战名词词典');
  const [, name, mid] = cfg;
  const w = dictWhereClause(mid);
  const count = N(one('SELECT COUNT(*) AS n FROM contents c WHERE ' + w.sql, w.params).n);
  const size = 250, pages = Math.max(1, Math.ceil(count / size));
  const p = intParam(page, 1, 1, pages);
  const rows = all('SELECT c.id,c.title,c.slug,c.content FROM contents c WHERE ' + w.sql
    + ' ORDER BY c.title ASC LIMIT ' + size + ' OFFSET ' + ((p - 1) * size), w.params);
  const items = [];
  for (const r of rows) {
    /* gloss 只用来判断"这条要不要显示"（有的条目正文就是标题本身）。
       渲染走 dictEntry()：图片抽成缩略图、来源变署名、其余走 md.inline()。 */
    const g = dictGloss(r.content, r.title);
    if (!g && !/!\[/.test(String(r.content || ''))) continue;
    items.push({ title: r.title, slug: r.slug, entry: dictEntry(r.content, r.title) });
  }
  const byChar = new Map();
  for (const it of items) {
    const ch = chars(it.title)[0] || '';
    if (!byChar.has(ch)) byChar.set(ch, []);
    byChar.get(ch).push(it);
  }
  const keys = Array.from(byChar.keys()).sort();
  const siblings = DICT_CATS.filter(x => x[0] !== slug).map(x => `<a href="/dict/${encodeURIComponent(x[0])}">${esc(x[1])}</a>`).join('');
  let html = `<div class="page-head"><h1>${esc(name)} · 抗战名词词典</h1><span class="sub">${count} 条${pages > 1 ? ' · 第 ' + p + '/' + pages + ' 页' : ''}</span></div>\n`
    + `<nav class="kg-dict-nav"><a href="/dict" class="back">← 全部门类</a>${siblings}</nav>`;
  if (keys.length) {
    if (keys.length > 6) {
      html += '<div class="kg-dict-idx"><span class="lb">首字</span>'
        + keys.map(ch => `<a href="#c-${encodeURIComponent(ch)}">${esc(ch)}</a>`).join('') + '</div>';
    }
    for (const ch of keys) {
      const list = byChar.get(ch);
      html += `<section class="kg-dict-sec" id="c-${encodeURIComponent(ch)}"><h2 class="kg-dict-ch">${esc(ch)}<span class="cnt">${list.length}</span></h2><dl class="kg-dict-list">`
        + list.map(it => `<dt><a href="${esc(postHref(it.slug))}">${esc(it.title)}</a></dt><dd>${dictDd(it.entry)}</dd>`).join('')
        + '</dl></section>';
    }
    if (pages > 1) {
      html += '<nav class="kg-dict-page">'
        + (p > 1 ? `<a href="/dict/${encodeURIComponent(slug)}${p - 1 > 1 ? '?p=' + (p - 1) : ''}">← 上一页</a>` : '')
        + `<span>第 ${p} / ${pages} 页</span>`
        + (p < pages ? `<a href="/dict/${encodeURIComponent(slug)}?p=${p + 1}">下一页 →</a>` : '') + '</nav>';
    }
  } else {
    html += '<div class="empty">' + (p > 1 ? '本页超出范围，<a href="/dict/' + encodeURIComponent(slug) + '">回到第 1 页</a>' : '本门类暂无条目。') + '</div>';
  }
  html += '<div class="kg-dict-note">本页条目均为简释。发现错漏请在<a href="/bbs/">论坛</a>指出，注明依据。</div>';
  const S = require('./kg-side');
  const deps = { DICT_CATS, dictWhereClause, one, N };
  return {
    html, title: `${name} · 抗战名词词典`, desc: `抗战${name}类名词简释，共 ${count} 条。`,
    sideLeftHtml: S.dictLeft(deps, slug),
    sideRightHtml: S.dictRight(deps, slug, keys, count, pages, p),
  };
}

function todayView(mmdd) {
  const label = siteLabel(), now = bjNow();
  let m = 0, d = 0;
  const mt = /^(\d{1,2})-(\d{1,2})$/.exec(String(mmdd || ''));
  if (mt) { m = Number(mt[1]); d = Number(mt[2]); }
  if (m < 1 || m > 12) m = now.m;
  if (d < 1 || d > 31) d = now.d;
  const isToday = now.m === m && now.d === d;
  const dayRows = (m === 1 && d === 1) ? [] : rowsByIds(all('SELECT id FROM contents WHERE ' + POST
    + ' AND pub_y BETWEEN 1830 AND 1949 AND substr(published_at,6,2)=? AND substr(published_at,9,2)=?'
    + ' ORDER BY pub_y ASC, id ASC LIMIT 30', [String(m).padStart(2, '0'), String(d).padStart(2, '0')]).map(r => N(r.id)));
  const monthRows = rowsByIds(all('SELECT id FROM contents WHERE ' + POST
    + ' AND pub_y BETWEEN 1830 AND 1949 AND substr(published_at,6,2)=?'
    + ' ORDER BY pub_y ASC, id ASC LIMIT 60', [String(m).padStart(2, '0')]).map(r => N(r.id)));
  const months = all('SELECT substr(published_at,6,2) AS m, COUNT(*) AS n FROM contents WHERE ' + POST
    + " AND pub_y BETWEEN 1830 AND 1949 AND NOT (substr(published_at,6,2)='01' AND substr(published_at,9,2)='01')"
    + ' GROUP BY substr(published_at,6,2) ORDER BY m ASC');
  const headText = isToday ? '抗战史上的今天' : `${m} 月 ${d} 日`;
  const dateLabel = `${now.y} 年 ${m} 月 ${d} 日`;
  let html = `<nav class="kg-chrono-crumb" aria-label="面包屑"><a href="/chrono">抗战编年</a> <span>/</span> <strong>${esc(headText)}</strong></nav>`
    + `<div class="kg-today-head"><div class="d">${esc(isToday ? dateLabel : headText)}</div><h1>${esc(headText)}</h1></div>`;
  if (dayRows.length) {
    html += '<ul class="kg-chrono-list kg-today-list">' + dayRows.map(p =>
      '<li>' + `<span class="m">${N(p.pub_y)}</span><a href="${esc(postHref(p.slug))}">${esc(p.title)}</a>`
      + (p.excerpt ? `<span class="ex">${esc(excerpt(p.excerpt, 72))}</span>` : '') + '</li>').join('') + '</ul>';
  } else if (monthRows.length) {
    html += '<p class="kg-chrono-lead">这一天<strong>暂无确切日期</strong>的史料。下面是本月可考的条目——抗战史料多只能精确到月，我们不拿相邻日期充数。</p>';
  } else {
    html += '<p class="kg-chrono-lead">这一天与这个月都暂无确切日期的史料。可以从下面的月份进入，或<a href="/chrono">按年份浏览全部编年</a>。</p>';
  }
  if (!dayRows.length && monthRows.length) {
    html += `<h2 class="kg-today-mh">${esc(MONTH_NAMES[m])} · 全部史料 <span class="cnt">${monthRows.length} 条</span></h2><ul class="kg-chrono-list">`
      + monthRows.map(p => {
        const dd = Number(String(p.published_at == null ? '' : p.published_at).slice(8, 10));
        return '<li>' + `<span class="m">${N(p.pub_y)}${dd > 1 ? '.' + dd : ''}</span><a href="${esc(postHref(p.slug))}">${esc(p.title)}</a>`
          + (p.excerpt ? `<span class="ex">${esc(excerpt(p.excerpt, 60))}</span>` : '') + '</li>';
      }).join('') + '</ul>';
  }
  if (months.length) {
    html += '<nav class="kg-topic-nav" aria-label="按月浏览"><div class="t">有确切日期的史料分布</div><div class="ls">'
      + months.map(r => `<a href="/today/${N(r.m)}-1">${N(r.m)} 月<span class="n">${N(r.n)}</span></a>`).join('')
      + '<a href="/chrono" class="all">完整编年 →</a></div></nav>';
  }
  return { html, title: headText + ' · ' + label };
}

function peopleView() {
  const label = siteLabel();
  const cat = one("SELECT id FROM metas WHERE type='category' AND name='人物' LIMIT 1");
  const catId = cat ? N(cat.id) : 0;
  let rows = [];
  if (catId) {
    const ids = all('SELECT c.id FROM contents c JOIN relationships r ON r.content_id=c.id WHERE ' + POST_C
      + ' AND r.meta_id=? ORDER BY (c.pub_y BETWEEN 1830 AND 1949) DESC, c.pub_y ASC, c.id ASC LIMIT 500', [catId]).map(r => N(r.id));
    rows = rowsByIds(ids);
  }
  const byDecade = new Map();
  for (const p of rows) {
    const y = N(p.pub_y);
    const dec = (y >= 1830 && y <= 1949) ? Math.floor(y / 10) * 10 : 0;
    if (!byDecade.has(dec)) byDecade.set(dec, []);
    byDecade.get(dec).push(p);
  }
  const keys = Array.from(byDecade.keys()).sort((a, b) => (a === 0 ? 1 : b === 0 ? -1 : a - b));
  let html = `<div class="page-head"><h1>人物名录</h1><span class="sub">共 ${rows.length} 位</span></div>\n`
    + '<p class="kg-chrono-lead">本站收录的抗战相关人物：将领、士兵、政治人物、医护人员、记者与后方工作者。按生年分组；<strong>生年不详的列在最后</strong>——不猜。点开任何一位，都能看到条目出处。</p>';
  if (rows.length) {
    for (const dec of keys) {
      const list = byDecade.get(dec);
      html += `<section class="kg-chrono-m"><h2>${dec === 0 ? '生年不详' : dec + ' 年代'}<span class="cnt">${list.length} 位</span></h2><div class="kg-people-grid">`
        + list.map(p => {
          const yy = N(p.pub_y);
          return `<a class="kg-person" href="${esc(postHref(p.slug))}"><span class="nm">${esc(p.title)}</span>`
            + (yy >= 1830 && yy <= 1949 ? `<span class="yr">${yy}</span>` : '') + '</a>';
        }).join('') + '</div></section>';
    }
  } else html += '<div class="empty">暂无人物条目。</div>';
  html += '<nav class="kg-topic-nav"><div class="t">继续浏览</div><div class="ls">'
    + '<a href="/chrono">抗战编年</a><a href="/topic">专题馆</a><a href="/category/%E4%BA%BA%E7%89%A9/">人物分类页</a><a href="/search">检索</a></div></nav>';
  return { html, title: '人物名录 · ' + label };
}

function victoryView() {
  const label = siteLabel(), now = bjNow();
  /**
   * 胜利周年怎么算（2026-11-30 老吕：「这个年份要会自动修改，到 2027 年自动切换，
   * 包括周年纪念」）
   *
   * ★ 切换点是 **9 月 3 日**（中国人民抗日战争胜利纪念日），不是 1 月 1 日。
   *   2026-01-15 打开时，"第 81 个周年" 还没到 —— 那时仍处在第 80 个周年里。
   *   按自然年切换会整整提前 8 个月就把周年数说大一年，这是史实级错误。
   *
   * ★ 全部由 bjNow() 现算，不写死年号：2027、2028… 打开就是对的，不用改代码。
   *   hero 的 "1945 — <年>" 用的是**自然年**（这是个时间跨度，不是周年数）。
   */
  const year = now.y;
  /* 周年统一走 annivNow()：首页/纪念页同一个数，别再各算一遍 */
  const { anniv, annivYear } = annivNow();
  // 源站 bug：原 SQL 查 t.body / status='published'（列为 content / normal），聚合永远为空。此处修正。
  const threads = all('SELECT t.id,t.title,t.content,t.created_at FROM kangri_forum_threads t'
    + " JOIN kangri_forum_boards b ON b.id=t.board_id WHERE b.slug='memorial' AND t.status='normal'"
    + ' ORDER BY t.created_at DESC LIMIT 4');
  const star = '<svg class="kgv-hero-star s1" viewBox="0 0 100 100" fill="currentColor" aria-hidden="true"><path d="M50 3l11.8 30.9L95 36.6 68.5 58.8 77 91 50 72.3 23 91l8.5-32.2L5 36.6l33.2-2.7z"/></svg>'
    + '<svg class="kgv-hero-star s2" viewBox="0 0 100 100" fill="currentColor" aria-hidden="true"><path d="M50 3l11.8 30.9L95 36.6 68.5 58.8 77 91 50 72.3 23 91l8.5-32.2L5 36.6l33.2-2.7z"/></svg>';
  let html = VICTORY_CSS + '\n<div class="kgv">\n'
    + `<section class="kgv-hero kgv-bleed"><div class="kgv-hero-bg" aria-hidden="true"></div><div class="kgv-hero-mask" aria-hidden="true"></div>${star}`
    + `<div class="kgv-hero-in"><p class="kgv-kicker">1945 — ${year}</p>`
    + `<h1>中国人民抗日战争<br>暨世界反法西斯战争胜利<br><em>${anniv} 周年</em></h1>`
    + `<p class="kgv-hero-sub">${anniv} 年前，中国人民取得了抗日战争的伟大胜利。铭记那段苦难与荣光，是为了不让历史的悲剧重演，也是为了让和平的种子在后来者心中生根。</p>`
    + '<div class="kgv-btns"><a class="kgv-btn kgv-btn-red" href="/archives">回顾抗战大事件</a>'
    + '<a class="kgv-btn kgv-btn-ghost" href="/category/">走进史料馆</a></div>'
    /* ★ hero 导流（2026-11-30 老吕：「链接导流加到 hero 处」）。
       纪念页是**入口页**：读完这段感言，读者要知道"下一步读什么"。
       原来只有两个大按钮，专题馆/编年/词典/论坛这些真正的深水区全埋在下半页。
       这里给一条带标签的导流带，点完就在首屏能走。
       ★ 链接必须在静止态就看得见（不能只靠 hover）——用描边胶囊 + 亮金文字。 */
    + '<nav class="kgv-route" aria-label="继续浏览"><span class="kgv-route-lb">继续浏览</span>'
    + '<a class="kgv-route-i" href="/topic">专题馆<em>42 个专题</em></a>'
    + '<a class="kgv-route-i" href="/chrono">抗战编年<em>2081 条</em></a>'
    + '<a class="kgv-route-i" href="/dict">名词词典<em>3273 条</em></a>'
    + '<a class="kgv-route-i" href="/today">史上的今天<em>按月查</em></a>'
    + '<a class="kgv-route-i" href="/bbs/">论坛<em>讨论</em></a>'
    + '</nav></div></section>'
    + `<section class="kgv-nums kgv-bleed"><div class="kgv-nums-in"><div class="kgv-num"><b>14</b><span>年浴血抗战</span></div>`
    + '<div class="kgv-num"><b>3500万+</b><span>军民伤亡（保守）</span></div>'
    + `<div class="kgv-num"><b>${anniv}</b><span>周年纪念</span></div><div class="kgv-num"><b>9·3</b><span>抗战胜利纪念日</span></div></div></section>`
    + '<section class="kgv-sec"><div class="kgv-head"><p class="en">VICTORY ROAD</p><h2>胜利之路</h2>'
    + '<p>从波茨坦到东京湾，从芷江到台北——沿着时间，重走胜利降临的每一步</p></div><div class="kgv-road">';
  let i = 0;
  for (const nd of VICTORY_ROAD) {
    i++;
    const lk = VICTORY_LINK[nd.date] || null;
    /* 标题即链接：读者第一眼看到的那行字必须能点（不能只靠底部的"相关史料"）。 */
    const titleHtml = lk
      ? `<a class="kgv-tag gold kgv-tag-link" href="${esc(lk.href)}">${esc(nd.title)}</a>`
      : `<span class="kgv-tag gold">${esc(nd.title)}</span>`;
    html += `<div class="kgv-node" data-n="${i}"><div class="kgv-node-card"><div class="kgv-node-hd">`
      + `<span class="kgv-date">${esc(nd.date)}</span>${titleHtml}</div>`
      + `<p>${esc(nd.body)}</p>`;
    if (nd.images.length) {
      html += '<div class="kgv-figs">' + nd.images.map(([src, cap]) =>
        `<figure><img src="${esc(src)}" alt="${esc(cap)}" loading="lazy" decoding="async"><figcaption>${esc(cap)}</figcaption></figure>`).join('') + '</div>';
    }
    if (lk) html += '<div class="kgv-node-ft"><a class="kgv-node-more" href="' + esc(lk.href) + '">' + esc(lk.label) + ' <span aria-hidden="true">→</span></a></div>';
    html += '</div></div>';
  }
  html += '</div></section>'
    + '<section class="kgv-sec alt kgv-bleed"><div class="kgv-in"><div class="kgv-head"><p class="en">HISTORICAL TOPICS</p>'
    + '<h2>五大史实专题</h2><p>受降、光复与审判——胜利之后的关键词</p></div><div class="kgv-grid c3">'
    + VICTORY_TOPICS.map(([tag, title, date, body, image, link]) =>
      `<a class="kgv-card" href="${esc(link)}">`
      + (image ? `<img class="thumb" src="${esc(image)}" alt="${esc(title)}" loading="lazy" decoding="async">` : '<div class="thumb-ph" aria-hidden="true">★</div>')
      + `<div class="kgv-card-bd"><div class="top"><span class="kgv-tag">${esc(tag)}</span><span class="kgv-date" style="font-size:14px">${esc(date)}</span></div>`
      + `<h3>${esc(title)}</h3><p>${esc(body)}</p><span class="kgv-more">查看专题详情 →</span></div></a>`).join('')
    + '</div></div></section>';
  const feed = [
    `${year} 年是中国人民抗日战争暨世界反法西斯战争胜利 ${anniv} 周年。各地将开展群众性主题宣传教育活动，缅怀先烈、珍爱和平。|新华网|https://www.news.cn/`,
    `${year} 年 9 月 18 日是九一八事变爆发 ${year - 1931} 周年。沈阳「九·一八」历史博物馆残历碑广场将举行「勿忘九一八」撞钟鸣警仪式，全城鸣响防空警报。|新华网|https://www.xinhuanet.com/`,
    `${year} 年 12 月 13 日是第 ${year - 2013} 个南京大屠杀死难者国家公祭日。侵华日军南京大屠杀遇难同胞纪念馆将举行国家公祭仪式，全国多地同步悼念。|中国政府网|https://www.gov.cn/`,
    '北京、南京、沈阳等地纪念馆常年推出专题展览（如《烽火抗战——抗战时期的人民军队》巡展），系统呈现人民军队的抗战历程。|中国抗战胜利网|https://www.chinavictory.com/',
  ];
  html += `<section class="kgv-sec"><div class="kgv-head"><p class="en">MEMORIAL UPDATES</p><h2>${year} 年纪念动态</h2>`
    + `<p>抗战胜利 ${anniv} 周年之际，各地纪念活动一览（持续更新）</p></div><div class="kgv-grid c2">`
    + feed.map(line => {
      const [text, src, url] = line.split('|');
      return `<div class="kgv-plain"><p>${esc(text)}</p><a class="kgv-src" href="${esc(url)}" target="_blank" rel="noreferrer noopener">来源：${esc(src)} ↗</a></div>`;
    }).join('') + '</div></section>'
    + '<section class="kgv-sec alt kgv-bleed"><div class="kgv-in"><div class="kgv-head"><p class="en">MEMORIAL PORTALS</p>'
    + '<h2>官方与民间纪念入口</h2><p>政府发布、纪念馆展览、民间祭奠——多入口铭记历史</p></div><div class="kgv-grid c3">'
    + VICTORY_PORTALS.map(([name, org, desc, url]) =>
      `<a class="kgv-plain kgv-portal" href="${esc(url)}" target="_blank" rel="noreferrer noopener"><div class="kgv-phd"><span class="kgv-ico" aria-hidden="true">纪</span>`
      + `<div><h3>${esc(name)}</h3><p class="org">${esc(org)}</p></div></div><em>${esc(desc)}</em><span class="go">访问官网 ↗</span></a>`).join('')
    + '</div></div></section>'
    + '<section class="kgv-sec"><div class="kgv-head"><p class="en">LIVE FROM FORUM</p><h2>纪念活动 · 实时</h2>'
    + '<p>每到关键纪念日，编辑部会自动推送各地纪念活动到论坛「纪念活动」板块，并在此同步</p></div>';
  if (!threads.length) {
    html += '<p class="kgv-empty">暂未到推送节点。每年七七、八一五、九三、九一八、台湾光复、国家公祭日期间将在此自动更新。</p>';
  } else {
    html += '<div class="kgv-grid c2">' + threads.map(t => {
      const txt = String(t.content == null ? '' : t.content)
        .replace(/^>\s?/gm, '').replace(/^#{1,6}\s?/gm, '').replace(/\*\*|- /g, '').replace(/\s+/g, ' ').trim();
      const date = String(t.created_at == null ? '' : t.created_at).slice(0, 10);
      return `<a class="kgv-thread" href="/forum-t${N(t.id)}.html"><div class="top"><span class="kgv-tag">纪念活动</span>`
        + `<span style="font-size:12px;color:var(--kgv-mute)">${esc(date)}</span></div><h3>${esc(t.title)}</h3>`
        + `<p>${esc(chars(txt).slice(0, 120).join(''))}</p></a>`;
    }).join('') + '</div>';
  }
  html += '<p style="margin-top:22px;text-align:center"><a class="kgv-btn kgv-btn-red" href="/bbs/">前往论坛参与讨论</a></p></section>'
    + '<section class="kgv-sec alt kgv-bleed"><div class="kgv-in"><div class="kgv-head"><p class="en">HISTORICAL VOICES</p>'
    + '<h2>历史回声</h2><p>文献里的字句，记录着一个民族不屈的尊严 · 点击卡片阅读全文（中英对照）</p></div><div class="kgv-grid c2">'
    + '<a class="kgv-plain kgv-card" href="/1526.html" style="padding:22px 24px"><div style="display:flex;align-items:center;justify-content:space-between;gap:10px">'
    + '<h3 style="margin:0;font-size:18px;font-weight:700">《波茨坦公告》（节选）</h3><span class="kgv-tag gold">中 / EN</span></div>'
    + '<p style="margin-top:12px">「吾人通告日本政府立即宣布所有日本武装部队无条件投降，并对此种行动诚意实行予以适当之各项保证……」</p>'
    + '<p style="margin-top:10px">「日本之主权必将限于本州、北海道、九州、四国及吾人所决定其他小岛之内……日本将被许维持其经济所需及可以偿付货物赔款之工业。」</p>'
    + '<p style="margin-top:10px;color:var(--kgv-mute)">公告瓦解了日本军国主义继续抵抗的幻想，为最终胜利与投降奠定了法理基础。</p>'
    + '<span class="kgv-more">阅读全文（中英对照）→</span></a>'
    + '<a class="kgv-plain kgv-card" href="/1527.html" style="padding:22px 24px"><div style="display:flex;align-items:center;justify-content:space-between;gap:10px">'
    + '<h3 style="margin:0;font-size:18px;font-weight:700">日本投降书（节选）</h3><span class="kgv-tag gold">中 / EN</span></div>'
    + '<p style="margin-top:12px">「我们谨奉日皇、日本政府与其帝国大本营之命令，并代表日皇、日本政府与其帝国大本营，接受美、中、英三国政府元首……之投降条款……」</p>'
    + '<p style="margin-top:10px">「我们兹宣布日本帝国大本营与所有日本国军队，对同盟国无条件投降。」</p>'
    + '<p style="margin-top:10px;color:var(--kgv-mute)">1945 年 9 月 2 日，这份降书在「密苏里」号上签署，世界反法西斯战争终获全胜。</p>'
    + '<span class="kgv-more">阅读全文（中英对照）→</span></a></div></div></section>'
    + `<section class="kgv-outro kgv-bleed">${star.split('</svg>')[0]}</svg>`
    + '<div class="kgv-outro-in"><svg width="52" height="52" viewBox="0 0 100 100" fill="#c49a4d" aria-hidden="true"><path d="M50 3l11.8 30.9L95 36.6 68.5 58.8 77 91 50 72.3 23 91l8.5-32.2L5 36.6l33.2-2.7z"/></svg>'
    + '<h2>铭记历史 · 珍爱和平</h2>'
    + `<p>${anniv} 载岁月流转，热血与泪水都已沉淀为民族记忆。我们纪念胜利，不是为了延续仇恨，而是为了让和平更加珍贵，让后来者永不遗忘。</p>`
    + '<div class="kgv-btns"><a class="kgv-btn kgv-btn-red" href="/bbs/">参与纪念讨论</a><a class="kgv-btn kgv-btn-ghost" href="/search">检索史料</a></div>'
    + '<p class="note">本页史料图片来源：维基共享资源（Wikimedia Commons），已本地化为 WebP 格式。</p></div></section></div>';
  return {
    /* 源站纪念页是单列（实测 cols: 1248px，无右栏）—— 必须声明 noSide，
       否则会多出 290px 空右栏，内容被挤到左边。 */
    noSide: true,
    html, title: `纪念抗战胜利 ${anniv} 周年 · 抗战记忆`,
    desc: `中国人民抗日战争暨世界反法西斯战争胜利 ${anniv} 周年纪念专题：胜利之路时间线、五大史实专题、当年纪念动态、纪念入口与论坛纪念活动实时更新。`,
  };
}

/* 展示页：源站为文件系统扫描，无 DB 数据，静态复刻同一套 sc-/st- 类名与链接 */
function showcaseCard(type, it) {
  const [id, name, ver] = it;
  const href = '/' + type + '/' + encodeURIComponent(id) + '/';
  const kind = type === 'theme' ? '主题' : '插件';
  return `<a class="sc-card" href="${esc(href)}"><img class="sc-thumb" src="/uploads/market/thumbs/${type}-${encodeURIComponent(id)}.svg" alt="${esc(name)}" loading="lazy">`
    + `<div class="sc-body"><div class="sc-top"><span class="sc-chip">${kind}</span>${ver ? `<span class="sc-ver">v${esc(ver)}</span>` : ''}</div>`
    + `<b class="sc-name">${esc(name)}</b><div class="sc-desc">${esc(type === 'theme' ? 'YeCha 主题' : 'YeCha 插件')}</div>`
    + `<div class="sc-meta"><span>YeCha</span><span>MIT</span></div></div></a>`;
}
function showcaseListView(type, q) {
  const label = siteLabel();
  const allItems = type === 'theme' ? SHOWCASE_THEMES : SHOWCASE_PLUGINS;
  const query = String(q || '').trim().slice(0, 40);
  const list = allItems.filter(it => !query || (it[0] + ' ' + it[1] + ' ' + it[2]).toLowerCase().includes(query.toLowerCase()));
  const isT = type === 'theme';
  const h1 = isT ? '主题' : '插件';
  const lead = isT
    ? '本页主题全部随站安装，可直接在后台「主题」切换；每套均可查看详情并下载安装包（tar.gz）。'
    : '本页插件全部为站点现有目录，可查看清单、依赖与安装包；启用/停用请在后台「插件」操作。';
  const cards = list.length ? list.map(it => showcaseCard(type, it)).join('')
    : `<div class="empty">没有匹配的条目。</div>`;
  const html = SC_CSS + `<div class="sc-wrap"><div class="sc-hero"><h1>${h1} · ${allItems.length} 个</h1><p>${esc(lead)}</p></div>`
    + `<div class="sc-tabs"><a class="sc-tab${isT ? ' on' : ''}" href="/theme">主题 <b>${SHOWCASE_THEMES.length}</b></a>`
    + `<a class="sc-tab${isT ? '' : ' on'}" href="/plugin">插件 <b>${SHOWCASE_PLUGINS.length}</b></a>`
    + '<a class="sc-tab" href="/store">应用市场</a></div>'
    + `<form class="sc-search" method="get" action="/${type}"><input name="q" value="${esc(query)}" placeholder="搜索名称 / 简介 / 作者…"><button type="submit">搜索</button></form>`
    + (query ? `<p class="sc-note">搜索 “${esc(query)}” · ${list.length} 个结果</p>` : '')
    + `<div class="sc-grid">${cards}</div>`
    + '<p class="sc-note" style="margin-top:16px">数据直接从 themes/ 与 plugins/ 目录元数据生成；安装包与 SHA-256 见详情页。<a href="/downloads">下载中心 →</a></p></div>';
  return {
    html, title: `${h1} · ${label}`,
    desc: isT ? `YeCha 主题目录：${SHOWCASE_THEMES.length} 套主题，含版本、许可、截图与 tar.gz 安装包下载。`
      : `YeCha 插件目录：${SHOWCASE_PLUGINS.length} 个插件，含清单、依赖、文件清单与 tar.gz 安装包下载。`,
  };
}
function downloadsView() {
  const label = siteLabel();
  const th = '<tr><th>名称</th><th>版本</th><th>大小</th><th>安装包</th></tr>';
  const rowsFor = type => (type === 'theme' ? SHOWCASE_THEMES : SHOWCASE_PLUGINS).map(it => {
    const [id, name, ver] = it;
    return `<tr><td><a href="/${type}/${encodeURIComponent(id)}/">${esc(name)}</a></td><td>v${esc(ver || '—')}</td><td>—</td><td>—</td></tr>`;
  }).join('');
  const html = SC_CSS + '<div class="sc-wrap"><div class="sc-hero"><h1>下载中心</h1>'
    + `<p>完整安装包、全部主题包与插件包都在这里，均附 SHA-256。站点当前版本 1.0.0，已装 ${SHOWCASE_THEMES.length} 套主题、${SHOWCASE_PLUGINS.length} 个插件。</p></div>`
    + '<h2 class="sc-h2">完整安装包</h2>'
    + `<h2 class="sc-h2">主题包 · ${SHOWCASE_THEMES.length}</h2><table class="sc-kv">${th}${rowsFor('theme')}</table>`
    + `<h2 class="sc-h2">插件包 · ${SHOWCASE_PLUGINS.length}</h2><table class="sc-kv">${th}${rowsFor('plugin')}</table>`
    + '<h2 class="sc-h2">文档与更新日志</h2><p><a class="sc-btn ghost" href="/docs">使用文档</a> '
    + '<a class="sc-btn ghost" href="/changelog">更新日志</a> <a class="sc-btn ghost" href="/theme">在线主题</a> '
    + '<a class="sc-btn ghost" href="/plugin">在线插件</a></p></div>';
  return { html, title: '下载中心 · ' + label };
}
function storeView() {
  const label = siteLabel();
  const html = ST_CSS + '<div class="st-hero"><h1>YeCha 应用商店</h1>'
    + '<p>主题与插件，卡片式挑应用；数据来自本站市场清单，站长在后台「云市场」安装启用。想上架？<a href="/market-app">申请上架 →</a></p></div>'
    + '<div class="st-tabs"><a class="st-tab on" href="/store">全部</a><a class="st-tab" href="/store?type=plugin">插件</a><a class="st-tab" href="/store?type=theme">主题</a></div>'
    + '<form class="st-search" method="get" action="/store"><input name="q" value="" placeholder="搜索应用…"><button class="btn" type="submit">搜</button></form>'
    + '<div class="st-grid"><div class="empty">没有匹配的应用。换个筛选词，或 <a href="/market-app">申请上架你的作品</a>。</div></div>'
    + '<p style="color:#6d6d66;font-size:12.5px;margin-top:18px;">安装：登录后台 → 云市场 → 对应应用「安装/更新」（SHA-256 强校验 + 安全解包）。<a href="/market-app">上架规范</a> · <a href="/market-guide.html">市场说明</a></p>';
  return { html, title: '应用商店 · ' + label };
}
function marketView() {
  // 源站 /market 当前 301 → /（curl 实测）
  const html = '<div class="sc-wrap"><div class="sc-hero"><h1>应用市场</h1>'
    + '<p>本页已迁往应用商店，<a href="/store">前往应用商店 →</a></p></div></div>'
    + '<meta http-equiv="refresh" content="0;url=/">';
  return { html, title: '应用市场', status: 301, location: '/' };
}

/* ─────────────────────────────────────────────────────────────────────────────
 * 8. 导出
 * ───────────────────────────────────────────────────────────────────────────── */

function resolve(pathname, searchParams) {
  let p = String(pathname == null ? '' : pathname).split('?')[0];
  try { p = decodeURIComponent(p); } catch (e) { /* 原样使用 */ }
  const segs = p.split('/').filter(Boolean);
  if (!segs.length) return null;
  const q = searchParams || new URLSearchParams();
  const head = segs[0].toLowerCase();

  /* 源站 nginx 的 301 原样保留（含 6 条历史文章别名）。 */
  const ALIAS301 = {
    '/victory': '/victory.html', '/mall': '/', '/market': '/',
    '/95.html': '/93.html', '/121.html': '/147.html', '/129.html': '/100.html',
    '/136.html': '/177.html', '/193.html': '/84.html', '/196.html': '/3492.html',
  };
  if (p === '/mall' && segs.length > 1) return { kind: 'redirect', location: '/' };
  if (ALIAS301[p]) return { kind: 'redirect', location: ALIAS301[p] };

  if (segs.length === 1) {
    if (head === 'victory.html') return { kind: 'victory' };
    if (head === 'chrono') return { kind: 'chrono' };
    if (head === 'topic') return { kind: 'topic' };
    if (head === 'dict') return { kind: 'dict', page: intParam(q.get('p'), 1, 1, 100000) };
    if (head === 'today') return { kind: 'today' };
    if (head === 'people') return { kind: 'people' };
    if (head === 'downloads' || head === 'store' || head === 'theme' || head === 'plugin' || head === 'market') {
      return { kind: head };
    }
    // /docs 与 /changelog 在源站当前 404，交给平台既有 404 处理
    return null;
  }
  if (segs.length === 2) {
    if (head === 'chrono' && /^\d{4}$/.test(segs[1])) {
      const y = Number(segs[1]);
      if (y >= 1830 && y <= 1949) return { kind: 'chrono_year', year: y };
      return null;
    }
    if (head === 'topic') return { kind: 'topic_page', slug: segs[1] };
    if (head === 'dict') return { kind: 'dict_cat', slug: segs[1], page: intParam(q.get('p'), 1, 1, 100000) };
    if (head === 'today') {
      const m = /^(\d{1,2})-(\d{1,2})$/.exec(segs[1]);
      if (m && N(m[1]) >= 1 && N(m[1]) <= 12 && N(m[2]) >= 1 && N(m[2]) <= 31) {
        return { kind: 'today', mmdd: `${N(m[1])}-${N(m[2])}` };
      }
      return null;
    }
  }
  return null;
}

function render(r, url, ctx) {
  if (!r) return null;
  const u = url && url.searchParams ? url : new URL(String(url || '/'), 'http://local');
  void ctx;
  let v;
  switch (r.kind) {
    case 'chrono': v = chronoOverviewView(); break;
    case 'chrono_year': v = chronoYearView(N(r.year)); break;
    case 'topic': v = topicIndexView(); break;
    case 'topic_page': v = topicPageView(String(r.slug || '')); break;
    case 'dict': v = dictIndexView(); break;
    case 'dict_cat': v = dictCatView(String(r.slug || ''), N(r.page) || 1); break;
    case 'today': v = todayView(r.mmdd); break;
    case 'people': v = peopleView(); break;
    case 'victory': v = victoryView(); break;
    case 'downloads': v = downloadsView(); break;
    case 'theme': v = showcaseListView('theme', u.searchParams.get('q')); break;
    case 'plugin': v = showcaseListView('plugin', u.searchParams.get('q')); break;
    case 'store': v = storeView(); break;
    case 'market': v = marketView(); break;
    default: return null;
  }
  /* ★ 2026-11-30 口径终定：专题页也走**平台默认版式**（老吕：「chrono/topic/dict
     这几项都没有彻底用默认主题改色系」「之前的抗日论坛除数据其他都不要」）。
     所以这里只输出内容 body，页头/页脚/三栏/侧栏全部交给 L.page() ——
     不再自带 .layout（那是源站版式），也不再自带 header/footer。
     ★ victory 保留单列：它不是"右栏不要"，而是这一页本来就是通栏专题页，
       平台下用 noSide 表示"不挂侧栏"，效果一致。 */
  /* ★ sideLeftHtml / sideRightHtml 交给布局层（layout.js 优先用它们）——
     频道页的侧栏必须是"本频道的内容"，不能沿用博客那套最新文章/标签云。 */
  const out = { body: v.html, title: v.title || '', noSide: !!v.noSide };
  if (v.sideLeftHtml !== undefined) out.sideLeftHtml = v.sideLeftHtml;
  if (v.sideRightHtml !== undefined) out.sideRightHtml = v.sideRightHtml;
  if (v.desc) out.desc = v.desc;
  if (v.status) out.status = v.status;
  if (v.location) out.location = v.location;
  return out;
}

/**
 * 首页 hero（`blog.home_style = 'kangri'`）
 * ---------------------------------------------------------------------------
 * 老吕：「老站首页 hero、纪念页、专题等样式需要本地化 + 特点保留」。
 *
 * 保留的是**内容特点**：一句话立场 + 三个入口 + 四个数字。
 * 本地化的是**外壳**：DOM 用平台类名（.kg-hm-*），样式写在 laolv/theme.css 里，
 * 走纸墨色板与平台字号 —— 不再加载源站那 153KB bundle，也不用源站的 15px/800。
 *
 * ★ 文章列表直接复用 views.postItem()：首页下半部分就是平台自己的列表，
 *   否则"首页"和"第 2 页"会长得不一样（这是上一版被指出的问题）。
 * ★ 延迟 require('./views')：views.js 会 require 本模块，直接互相 require 会拿到
 *   半初始化的空对象。
 */
function homeView(ctx) {
  const lang = String(ctx.lang || 'zh');
  const V = require('./views');
  const D = require('./db');
  const R = require('./route');
  const { esc } = require('./md');

  const page = Number(ctx.page || 1) || 1;
  const d = D.listPosts(lang, page);
  const site = String(D.opt('site.name', '') || '抗战记忆');
  const sub = String(D.opt('site.subtitle', '') || '');
  /* ★ 原来这里写 `new Date().getFullYear() - 1945`，两个错（2026-11-30 修）：
     ① 用服务器本地时区，不是北京时间；
     ② 没算 9·3 这个分界点 —— 2027 年 1~9 月会显示 82 周年（实际还是 81）。
     现在统一走 annivNow()，与纪念页同源。 */
  const A = annivNow();

  const hero = `<section class="kg-hm">
  <div class="kg-hm-in">
    <p class="kg-hm-kicker">1931 — 1945 · 十四年</p>
    <h1 class="kg-hm-t">${esc(site)}</h1>
    <p class="kg-hm-sub">${esc(sub)}</p>
    <p class="kg-hm-anniv">${A.year} 年 · 抗战胜利 <b>${A.anniv}</b> 周年<a class="kg-hm-anniv-cta" href="/victory.html">进入纪念页 <span aria-hidden="true">→</span></a></p>
    <div class="kg-hm-btns">
      <a class="kg-hm-btn" href="/archives">回顾抗战大事件</a>
      <a class="kg-hm-btn ghost" href="/chrono">按年份读编年</a>
      <a class="kg-hm-btn ghost" href="/bbs/">进社区讨论</a>
    </div>
  </div>
</section>
<section class="kg-hm-nums" aria-label="站内规模">
  <div class="kg-hm-nums-in">
    <div class="kg-hm-num"><b>${KG_STATS.contents.toLocaleString('en-US')}</b><span>篇史料</span></div>
    <div class="kg-hm-num"><b>${KG_STATS.events}</b><span>个抗战大事件</span></div>
    <div class="kg-hm-num"><b>${KG_STATS.topics}</b><span>个专题</span></div>
    <div class="kg-hm-num"><b>${A.anniv}</b><span>周年纪念</span></div>
  </div>
</section>`;

  const head = `<div class="page-head"><h2 class="kg-hm-list-h">最新史料</h2>
  <p>按发布时间倒序 · 共 ${d.total || d.rows.length} 篇</p></div>`;
  const items = d.rows.map((r, i) => {
    const m = D.metasOf(r.id, lang);
    return V.postItem(lang, r, (page - 1) * (d.perPage || 10) + i + 1, m.cats);
  }).join('\n');

  const pg = typeof V.pager === 'function'
    ? V.pager(lang, R.prefix(lang) + '/', d.page, d.pages)
    : '';

  return {
    /* ★ hero 走 `preMain` 插槽（2026-11-30），**不再用 100vw 全出血**：
       原来 `width:100vw; margin-left:calc(50% - 50vw)` 是在 .main（827px 的
       网格列）里算百分比的 —— 得到 -306px，hero 被推到 left:-29，
       右边留 29px 白边、文字比正文左移 269px。实测截图就是"乱版"。
       preMain 渲染在 .wrap 之外，天生全宽，不需要任何负边距。 */
    preMain: hero,
    body: head + `<div class="posts">${items}</div>` + pg,
    title: '',
    pageType: 'home-kangri',
    noSide: false,
    canonical: ctx.origin + R.prefix(lang) + '/',
  };
}

module.exports = { resolve, render, homeView };
