'use strict';
/* ============================================================================
   企业站域名绑定（2026-12-02）
   ----------------------------------------------------------------------------
   老吕要的是：**一套库、一套后台，两个域名**。
     · company.laolv.org → 企业站（corp）
     · laolv.org         → 博客，一个字都不变

   ★ 为什么不做第二个容器、第二个库：
     企业站和博客共用同一批内容（文章还能当"茶事"用）、同一套账号、同一个 admin。
     分库就要同步两份数据，分久必合必然出事。

   ★ 为什么版式不靠 `blog.layout` 切：
     `blog.layout` 是**整站**一个值。写成 corp，laolv.org 也变企业站 ——
     这正是第一版的做法，等于企业站把博客顶掉了。域名绑定就是来解决这个的：
     同一个进程，按请求的 Host 决定"这一条请求算哪个站"。

   ★ 判据只有一处：`site.company_host`（后台「设置 → 站点 → 企业站域名」）。
     留空 = 不绑定，行为与加这个文件之前**完全一致**。
     这是回滚开关：出问题把那一个格清空即可，不用改代码、不用重启。
   ========================================================================== */

const D = require('./db');

/** 规范化成裸主机名：去协议、去路径、去端口、小写 */
function norm(v) {
  return String(v || '').trim().toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '');
}

/** 绑定的主机名（空串 = 没绑定） */
function host() {
  try { return norm(D.opt('site.company_host', '')); } catch (e) { return ''; }
}

/** 这条请求是不是企业站域名 */
function isCompany(req) {
  const H = host();
  if (!H) return false;
  /* ★ 必须认 `x-forwarded-host`：Caddy 反代时 `host` 通常还是对的，
     但 CF/其它代理链路会把它改掉；两个都看，取第一个值。 */
  const raw = String((req && req.headers
    && (req.headers['x-forwarded-host'] || req.headers.host)) || '');
  const h = norm(raw.split(',')[0]);
  return h === H || h === 'www.' + H;
}

/** corp 模块装了没有（关闭时 company 域名也不接管前台） */
function corpOn() {
  try { return require('./installed').has('corp'); } catch (e) { return false; }
}

/** 真正生效：域名匹配 + 模块已启用 */
function active(req) { return isCompany(req) && corpOn(); }

/** 企业站域名的对外基址（用于 canonical / JSON-LD / sitemap） */
function origin() {
  const H = host();
  if (!H) return '';
  /* 本机调试（localhost / 127.x / 无点主机名）走 http，其余一律 https */
  const local = /^(localhost|127\.)/.test(H) || !H.includes('.');
  return (local ? 'http://' : 'https://') + H;
}

/**
 * 这些路径在 company 域名下**不许跳走**：页面自己要用的静态资源与本地接口。
 * ★ 白名单而不是黑名单 —— 漏一个就是"企业站没样式"或"表单提交 301 丢 POST"。
 */
const KEEP = [
  '/theme.css', '/theme/', '/uploads/', '/static/', '/favicon', '/site.webmanifest',
  '/robots.txt', '/sitemap.xml', '/account-api/', '/health', '/inquiry',
];
function keepPath(p) {
  const s = String(p || '');
  return KEEP.some(k => (k.endsWith('/') ? s.startsWith(k) : s === k || s.startsWith(k)));
}

module.exports = { host, isCompany, corpOn, active, origin, keepPath, norm };
