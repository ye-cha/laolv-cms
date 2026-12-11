'use strict';
/* ============================================================================
   平台管理员名单（2026-12-07 老吕第 1 条：「我的账号 ynwuse，把这个账号设置为管理员」）
   ----------------------------------------------------------------------------
   为什么要这一层，而不是去账号中心改 role：
     chake 的登录走 laolv.org 账号中心（AUTH_LOCAL=0），`me.role` 是那边给的。
     在那边把 ynwuse 提成 admin，**laolv.org 名下所有站**都会跟着变 ——
     那是别人的账号体系，不该为了一个站动全局。

   所以 chake 自己在 `session()` 出口处加一层**本地提权名单**：
   命中就把 role 覆写成 admin，只影响这个站，随时能撤。

   名单存在 options.site.admins，两种写法都认：
     id:5219        按账号 id（最稳，改名不影响）
     name:ynwuse    按用户名（兜底；账号中心 id 与本地有时对不上）

   ★ 只**提升**，不降级：本来就 admin 的原样返回，谁也不会被这层踢掉。
   ★ 判据失败（options 读不到 / 格式烂）一律**不提权**，宁可他进不去后台，
     也不能让一个拼错的名字把所有人变成超管。
   ========================================================================== */
const D = require('./db');
const ISSUE = 'site.admins';

let cached = { at: 0, set: null };

function parse(raw) {
  const out = new Set();
  String(raw || '').split(/[\s,;]+/).forEach(x => {
    const s = String(x || '').trim().toLowerCase();
    if (s) out.add(s);
  });
  return out;
}

function list() {
  const now = Date.now();
  /* 30s 缓存与 D.opt 同节奏：后台改完不用等重启，也不会每个请求都读库 */
  if (cached.set && now - cached.at < 30000) return cached.set;
  let raw = '';
  try { raw = String(D.opt(ISSUE, '') || ''); } catch (e) { raw = ''; }
  const set = parse(raw);
  cached = { at: now, set };
  return set;
}

function bust() { cached = { at: 0, set: null }; }

/** 这条 user 是否在名单里 */
function hit(u) {
  if (!u) return false;
  const set = list();
  if (!set.size) return false;
  const id = Number(u.id || u.uid || 0);
  if (id && set.has('id:' + id)) return true;
  const nm = String(u.username || u.name || '').trim().toLowerCase();
  if (nm && set.has('name:' + nm)) return true;
  return false;
}

/** session() 出口统一过这一道 */
function apply(u) {
  if (!u) return u;
  try {
    if (String(u.role || '') === 'admin') return u;
    if (!hit(u)) return u;
    console.log('[admin-roster] 本地提权：' + String(u.username || '') + ' (id ' + Number(u.id || 0) + ') -> admin');
    return Object.assign({}, u, { role: 'admin' });
  } catch (e) {
    /* ★ 静默失败最狠：这层抛错会让所有人登录态变成 null（页面看着像"掉登录"）。
       所以任何异常都要原样放行 user，只是不提权。 */
    console.error('[admin-roster] apply 失败（按普通用户放行）：' + (e && e.message));
    return u;
  }
}

module.exports = { apply, hit, list, bust, ISSUE };
