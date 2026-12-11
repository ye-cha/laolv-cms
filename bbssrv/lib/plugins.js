'use strict';
/* ============================================================================
   plugins.js —— 论坛插件宿主（2026-12-04）
   ----------------------------------------------------------------------------
   ★ 为什么要有这一层：`@茶小二` 是**这一个站**要的功能，不是"论坛必须有"。
     直接写进 server.js 的后果是每次跟 laolvforum 升级都要手动 merge，
     漏一次就被覆盖，而且**不报错**——只是功能静默消失。

   ★ 契约故意定得很小（小到核心只加两行就能接住）：
       plugins/<name>/plugin.js 导出
         name        插件名（日志用）
         enabled()   返回 false 就不挂（默认挂）
         mount(req,res,rest,u,ctx)  返回 true = 已处理。
                     挂载点在「后台 API 之后、页面路由之前」
         afterPost(ev, ctx)         帖子/回复落库之后调用。
                     **fire-and-forget**：插件抛错绝不许影响发帖本身。

   ★ 一条纪律：插件不许改核心文件。需要的能力从 ctx 拿，拿不到就说"这个插件装不了"，
     而不是回头去改 server.js —— 那样插件就成了核心的一部分。
   ========================================================================== */

const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'plugins');

let loaded = null;

function list() {
  if (loaded) return loaded;
  loaded = [];
  let names = [];
  try { names = fs.readdirSync(DIR, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort(); }
  catch (e) { return loaded; }
  for (const n of names) {
    const file = path.join(DIR, n, 'plugin.js');
    if (!fs.existsSync(file)) continue;
    try {
      const p = require(file);
      if (!p || typeof p !== 'object') continue;
      let on = true;
      try { on = p.enabled ? !!p.enabled() : true; } catch (e) { on = false; }
      if (!on) { console.log('  插件 ' + n + ' 已禁用'); continue; }
      loaded.push(Object.assign({ name: p.name || n }, p));
      console.log('  插件 ' + (p.name || n) + ' 已挂载');
    } catch (e) {
      /* ★ 插件坏了不许把论坛带崩。启动日志里留一行，能看见就行。 */
      console.log('  插件 ' + n + ' 加载失败：' + (e && e.message));
    }
  }
  return loaded;
}

/** 路由挂载点。返回 true 表示这个请求已被插件处理完。 */
async function mount(req, res, rest, u, ctx) {
  for (const p of list()) {
    if (typeof p.mount !== 'function') continue;
    try {
      if (await p.mount(req, res, rest, u, ctx)) return true;
    } catch (e) {
      console.log('[plugin ' + p.name + '] mount 出错：' + (e && e.stack || e));
    }
  }
  return false;
}

/** 帖子/回复落库之后。同步调用、立即返回；插件内部自己做 setTimeout / 异步。 */
function afterPost(ev, ctx) {
  for (const p of list()) {
    if (typeof p.afterPost !== 'function') continue;
    try { p.afterPost(ev, ctx); }
    catch (e) { console.log('[plugin ' + p.name + '] afterPost 出错：' + (e && e.stack || e)); }
  }
}

module.exports = { mount, afterPost, list };
