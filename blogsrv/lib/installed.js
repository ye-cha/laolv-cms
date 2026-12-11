'use strict';

const fs = require('fs');
const path = require('path');
const M = require('./modules');
const D = require('./db');

/* ★ SITE_CONFIG（2026-12-11 P0-1）：显式指定配置文件路径，排在最前。
   为什么需要：全家桶 compose 里四个壳的差别只有一份 site.config.js，
   而容器 rootfs 是 `read_only: true`（与线上同一套基线）——
   runc **无法在只读根里创建挂载点**，于是
   `mount site.config.js → /app/site.config.js` 直接失败：
   `openat site.config.js: read-only file system`，四个壳一个都起不来。
   解法不是关掉 read_only，而是把配置**目录**挂到一个镜像里已经存在的路径
   （/shell），再用这个环境变量指过去 —— 文件本来就在刚挂进来的目录里，
   不需要在只读根里新建任何东西。
   ★ 放在最前面：显式指定优先于"猜目录里有没有"。 */
const CONFIG_FILES = [
  ...(process.env.SITE_CONFIG ? [String(process.env.SITE_CONFIG)] : []),
  path.join(__dirname, '..', 'site.config.js'),
  path.join(__dirname, '..', 'site.config.json'),
];

let _cfg = null;
function loadConfig() {
  if (_cfg !== null) return _cfg;
  _cfg = {};
  for (const f of CONFIG_FILES) {
    try {
      if (!fs.existsSync(f)) continue;
      _cfg = f.endsWith('.json')
        ? JSON.parse(fs.readFileSync(f, 'utf8'))
        : require(f);
      break;
    } catch (e) {
      console.error('[installed] 配置文件读不了，按全装处理：', f, e && e.message);
      _cfg = { __broken: String(e && e.message || e) };
      break;
    }
  }
  return _cfg;
}

let _resolved = null;
function resolve() {
  if (_resolved) return _resolved;
  const cfg = loadConfig();
  let configured = Array.isArray(cfg.modules) ? cfg.modules : null;

  if (!configured) {
    try {
      const raw = String(D.opt('admin.modules', '') || '').trim();
      if (raw) configured = raw.split(',').map(x => x.trim()).filter(Boolean);
    } catch (e) { /* 库还没建好：走兜底 */ }
  }

  /* `MODULES_STRICT=1` + 没声明任何模块 → 只装 core（独立站默认最小集）。
     ★ 见 modules.js 里的说明：不改这个就会让"移植过来的站"默认全装。 */
  const r = M.resolveModules({
    configured,
    env: process.env.MODULES,
    strict: process.env.MODULES_STRICT,
  });
  r.configFile = CONFIG_FILES.find(f => fs.existsSync(f)) || '';
  r.configBroken = cfg.__broken || '';
  _resolved = r;
  return r;
}

function bust() { _resolved = null; }

function installed() { return resolve().installed; }

function has(key) { return installed().includes(key); }

const ROUTE_OWNER = [
  /* ★★ 媒体库 / 分类 / 标签归 **content**（2026-12-11 P0-2 闸门抓出来的）。
     原来这三条归 'blog'，而这三项是 content 模块（always 模块）声明的菜单 ——
     于是企业站、论坛、统计三个壳（都不装 blog）的侧栏里有「媒体库」，
     点进去 ownerOf 判给 blog、has('blog')=false → **404 未安装页**。
     企业站客户传不了产品图，论坛管理员换不了版块图标，全卡在这一行上。
     判据：菜单声明模块 与 ROUTE_OWNER 归属模块必须逐条相等（tools/check-p02-modules.js）。 */
  ['/admin/media', 'content'], ['/admin/cats', 'content'], ['/admin/tags', 'content'],
  ['/admin/posts', 'blog'], ['/admin/pages', 'blog'],
  ['/admin/comments', 'blog'],
  ['/admin/import', 'blog'], ['/admin/appearance', 'blog'], ['/admin/i18n', 'blog'],
  /* ★ 博客设置（2026-12-04）：漏了这一行，`ownerOf('/admin/blog')` 会兜底成 core，
     而 core 恒装 —— 于是纯企业站的客户也能打开一个"博客设置"页（内容是空的）。
     这张表必须与 modules.js 的菜单表逐条对账，历史上有过一次同样的漏行。 */
  ['/admin/blog', 'blog'],
  ['/admin/bbs', 'bbs'],
  ['/admin/dir', 'dir'],
  ['/admin/code', 'code'],
  ['/admin/theme', 'theme'],
  ['/admin/platform', 'stat'], ['/admin/stat', 'stat'],   /* 两种写法都归统计模块 */
  /* ★ 企业站漏登记（2026-12-04 判据抓出来的）：`ownerOf()` 兜底返回 'core'，
     而 core 是恒装模块 —— 结果 MODULES 里明明没写 corp，/admin/corp 仍然 200，
     后台菜单也照旧列出「企业站」。这类"漏一行就静默放行"的映射表，
     必须跟 modules.js 的菜单表对账，不能靠眼睛。 */
  ['/admin/corp', 'corp'],
  /* 平台企业站列表（2026-12-09）：`/admin/corps`（复数）必须显式登记。
     ★ 不写会兜底成 core（恒装）→ 纯博客站也能打开一个"全部企业站"的列表，
       把别人家的站名列出来。虽然 page 里还有 platform 判据再挡一次，
       但这张表本身就是"路径归谁管"的唯一真源，不能靠下游兜。
     ★ 顺序无所谓：ownerOf 取**最长前缀**，而 `/admin/corps` 不满足
       `startsWith('/admin/corp/')`（corps ≠ corp/），两条互不干扰。
     ★ 归 core 而不是 corp：它列的是**平台上的所有站**，不是"本站的企业站"；
       归 corp 的话，没装 corp 模块的平台站就看不到这个列表了。 */
  ['/admin/corps', 'core'],
  /* 门店（2026-12-07）：不登记的话 ownerOf 兜底 'core'（恒装），
     于是纯博客站也能打开 /admin/shop —— 门店属于企业站能力，
     归 corp 才与菜单的 requires:['corp'] 口径一致。 */
  ['/admin/shop', 'corp'],
  ['/admin/users', 'core'], ['/admin/settings', 'core'],
  ['/admin/audit', 'core'], ['/admin/backup', 'core'], ['/admin/modules', 'core'],
];

function ownerOf(pathname) {
  const p = String(pathname || '');
  let best = '', mod = 'core';
  for (const [pre, k] of ROUTE_OWNER) {
    if ((p === pre || p.startsWith(pre + '/') || p.startsWith(pre + '?')) && pre.length > best.length) {
      best = pre; mod = k;
    }
  }
  return mod;
}

module.exports = {
  resolve, installed, has, ownerOf, bust,
  MODULES: M.MODULES, ORDER: M.ORDER, ROLES: M.ROLES, ROLE_KEYS: M.ROLE_KEYS,
  menuFor: M.menuFor, notInstalled: M.notInstalled,
};
