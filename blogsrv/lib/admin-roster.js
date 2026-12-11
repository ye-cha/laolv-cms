'use strict';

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
  
  if (cached.set && now - cached.at < 30000) return cached.set;
  let raw = '';
  try { raw = String(D.opt(ISSUE, '') || ''); } catch (e) { raw = ''; }
  const set = parse(raw);
  cached = { at: now, set };
  return set;
}

function bust() { cached = { at: 0, set: null }; }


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


function apply(u) {
  if (!u) return u;
  try {
    if (String(u.role || '') === 'admin') return u;
    if (!hit(u)) return u;
    console.log('[admin-roster] 本地提权：' + String(u.username || '') + ' (id ' + Number(u.id || 0) + ') -> admin');
    return Object.assign({}, u, { role: 'admin' });
  } catch (e) {
    
    console.error('[admin-roster] apply 失败（按普通用户放行）：' + (e && e.message));
    return u;
  }
}

module.exports = { apply, hit, list, bust, ISSUE };
