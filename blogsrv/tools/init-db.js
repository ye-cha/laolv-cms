#!/usr/bin/env node
'use strict';
/* ============================================================================
   初始化内容库（2026-12-11 · P0-1）
   ----------------------------------------------------------------------------
   ★★ 解决什么问题：
     全站升级计划 P0-1 的验收是「四个目录各自 docker compose up，**60 秒内 200**」。
     而 blogsrv 的 lib/db.js 是 `new DatabaseSync(file, { readOnly: true })` ——
     库文件不存在时它连打开都做不到，报 `unable to open database file`，
     进程直接退出、容器无限重启。**全新部署 100% 起不来。**
     （真正的根因不是"少了初始化脚本"，是这套程序历来靠"从老站迁数据"上线，
       从来没走过"从零装一台"的路。开源版必须能走。）

   ★ 做什么（幂等，跑多少次都一样）：
     1. 库文件不存在就创建
     2. 执行 db/schema.sql（从真实生产库导出的 44 张表 + 42 个索引）
     3. 补最小种子：options 里的站名等，以及 blogs 表的一条主站记录
     4. 打印一句能读懂的结论（表数 / 种子情况），不许静默成功

   ★ 不做什么：不建管理员账号。账号真源在 accountd（一个用户中心），
     这里造一个 admin 只会和账号中心对不上 —— 那是 P0-12 安装向导的活。

   用法：
     node tools/init-db.js                     # 用 CONTENT_DB 或 data/content.db
     node tools/init-db.js --db /path/x.db
     node tools/init-db.js --check             # 只体检不建（闸门用）
   ========================================================================== */

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

function arg(n, d) {
  const i = process.argv.indexOf('--' + n);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d;
}
const CHECK_ONLY = process.argv.includes('--check');
const DBF = arg('db', process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db'));
const SCHEMA = path.join(__dirname, '..', 'db', 'schema.sql');

function tables(db) {
  return db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all().map(r => r.name);
}

/* ── 体检模式：只报告现状，不改任何东西（闸门可以用它断言）────────────── */
if (CHECK_ONLY) {
  if (!fs.existsSync(DBF)) {
    console.log(`库不存在：${DBF}（没初始化过）`);
    process.exit(1);
  }
  const db = new DatabaseSync(DBF, { readOnly: true });
  const t = tables(db);
  const opts = (() => { try { return db.prepare('SELECT COUNT(*) c FROM options').get().c; } catch (e) { return -1; } })();
  console.log(`库：${DBF}`);
  console.log(`表 ${t.length} 张；options ${opts} 行`);
  process.exit(t.length >= 40 ? 0 : 1);
}

/* ── 建库 ─────────────────────────────────────────────────────────────── */
if (!fs.existsSync(SCHEMA)) {
  console.error(`找不到 schema 文件：${SCHEMA}`);
  console.error('这个文件是从真实库导出的 DDL，必须跟程序一起发布 —— 缺了它就不是"能装起来的发行版"。');
  process.exit(2);
}

fs.mkdirSync(path.dirname(DBF), { recursive: true });

const existed = fs.existsSync(DBF);
const db = new DatabaseSync(DBF);      // 可写连接
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA busy_timeout = 5000');
db.exec('PRAGMA foreign_keys = ON');

const before = tables(db).length;
db.exec(fs.readFileSync(SCHEMA, 'utf8'));
const after = tables(db).length;

/* ── 种子：只补"没有就活不下去"的那几行 ─────────────────────────────────
   ★ 判断标准是"缺了它页面会崩或全是空白"，不是"最好有点内容"。
     options 的站名缺了，页头就是空的；blogs 的主站记录缺了，博客作用域算不出来。 */
const nowSec = Math.floor(Date.now() / 1000);
/* ★ options 表有 4 列且 autoload / updated_at 是 NOT NULL（真实库结构），
   只写 name/value 会抛 `NOT NULL constraint failed: options.autoload`。
   这种"表结构跟记忆不一样"的坑，唯一可靠的办法是先看 schema.sql。 */
const nowIso = new Date().toISOString();
const optSet = db.prepare('INSERT INTO options (name, value, autoload, updated_at) VALUES (?, ?, 1, ?) ON CONFLICT(name) DO NOTHING');
const seeds = [
  ['site.name', '我的站点'],
  ['site.subtitle', ''],
  ['site.lang', 'zh'],
  ['site.timezone', 'Asia/Shanghai'],
  ['blog.layout', 'default'],
  ['admin.modules', ''],          // 空 = 交给 site.config.js / env，不在这里锁死
];
let seeded = 0;
for (const [k, v] of seeds) {
  const r = optSet.run(k, v, nowIso);
  if (r.changes) seeded++;
}

/* 主站记录：lib/blog-host.js 的 blogId() 在单站部署里返回 0，
   但 blogs 表为空时后台「博客」列表页会是一张空表、前端面包屑也取不到名字。
   ★ 只补 id=1 且只在表为空时补 —— 已经有多租户数据的库绝不许动。 */
let blogSeeded = false;
try {
  const n = db.prepare('SELECT COUNT(*) c FROM blogs').get().c;
  if (n === 0) {
    db.prepare(`INSERT INTO blogs (id, user_id, subdomain, title, desc, status, created_at)
        VALUES (1, 0, 'main', ?, '', 'open', ?)`).run('我的站点', nowSec);
    blogSeeded = true;
  }
} catch (e) {
  /* blogs 表结构以 schema.sql 为准；这里失败说明 DDL 与代码不一致，
     不静默吞 —— 打印出来让人看得见。 */
  console.log('提示：写主站记录失败（' + (e && e.message) + '），请核对 db/schema.sql 与 lib/blog-host.js');
}

console.log('── 内容库初始化 ──');
console.log(`  路径：${DBF}${existed ? '（已存在，只补缺失）' : '（新建）'}`);
console.log(`  表：${before} → ${after} 张`);
console.log(`  options 种子：补 ${seeded} 行 / 共 ${seeds.length} 项`);
console.log(`  主站记录：${blogSeeded ? '已建（id=1）' : '已存在，未动'}`);
console.log(`  结论：${after >= 40 ? '可用' : '异常（表数不足 40，核对 db/schema.sql）'}`);
process.exit(after >= 40 ? 0 : 1);
