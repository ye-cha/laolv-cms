'use strict';

const fs = require('fs');
const path = require('path');
const M = require('./modules');
const D = require('./db');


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
    } catch (e) {  }
  }

  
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
  
  ['/admin/media', 'content'], ['/admin/cats', 'content'], ['/admin/tags', 'content'],
  ['/admin/posts', 'blog'], ['/admin/pages', 'blog'],
  ['/admin/comments', 'blog'],
  ['/admin/import', 'blog'], ['/admin/appearance', 'blog'], ['/admin/i18n', 'blog'],
  
  ['/admin/blog', 'blog'],
  ['/admin/bbs', 'bbs'],
  ['/admin/dir', 'dir'],
  ['/admin/code', 'code'],
  ['/admin/theme', 'theme'],
  ['/admin/platform', 'stat'], ['/admin/stat', 'stat'],   
  
  ['/admin/corp', 'corp'],
  
  ['/admin/corps', 'core'],
  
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
