'use strict';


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
      
      console.log('  插件 ' + n + ' 加载失败：' + (e && e.message));
    }
  }
  return loaded;
}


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


function afterPost(ev, ctx) {
  for (const p of list()) {
    if (typeof p.afterPost !== 'function') continue;
    try { p.afterPost(ev, ctx); }
    catch (e) { console.log('[plugin ' + p.name + '] afterPost 出错：' + (e && e.stack || e)); }
  }
}

module.exports = { mount, afterPost, list };
