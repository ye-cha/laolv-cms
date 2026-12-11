'use strict';



const RULES = {
  pair: { limit: 5, win: 10 * 60e3, lock: 10 * 60e3 },
  account: { limit: 12, win: 10 * 60e3, lock: 15 * 60e3 },
  ip: { limit: 25, win: 10 * 60e3, lock: 15 * 60e3 },
  
  regip: { limit: 5, win: 60 * 60e3, lock: 60 * 60e3 },
};


const MAX_KEYS = 8000;

const store = new Map();   

function normIp(v) {
  return String(v || '').trim().slice(0, 60);
}
function normName(v) {
  return String(v || '').trim().toLowerCase().slice(0, 120);
}


function isTrustedIp(ip) {
  if (!ip) return false;
  const s = String(ip).trim();
  if (!s) return false;
  
  if (/^::ffff:/i.test(s)) return isTrustedIp(s.slice(7));
  if (s === '::1' || s === '::') return false;
  const v4 = s.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const a = Number(v4[1]), b = Number(v4[2]);
    if ([a, b, Number(v4[3]), Number(v4[4])].some(n => n > 255)) return false;
    if (a === 0 || a === 10 || a === 127) return false;          
    if (a === 169 && b === 254) return false;                     
    if (a === 172 && b >= 16 && b <= 31) return false;            
    if (a === 192 && b === 168) return false;                     
    if (a === 100 && b >= 64 && b <= 127) return false;           
    return true;
  }
  
  if (/^f[cd][0-9a-f]{2}:/i.test(s)) return false;
  if (/^fe[89ab][0-9a-f]:/i.test(s)) return false;
  return true;
}


function bucket(key, rule, now) {
  let r = store.get(key);
  if (!r) {
    r = { n: 0, t0: now, until: 0 };
    store.set(key, r);
    if (store.size > MAX_KEYS) prune(now);
    return r;
  }
  if (r.until && r.until <= now) {
    
    r.until = 0; r.n = 0; r.t0 = now;
    return r;
  }
  if (now - r.t0 >= rule.win) {
    r.n = 0; r.t0 = now;
  }
  return r;
}

function prune(now) {
  for (const [k, r] of store) {
    const dead = (r.until && r.until <= now) || (!r.until && now - r.t0 >= 60 * 60e3);
    if (dead) store.delete(k);
  }
  if (store.size > MAX_KEYS) {
    
    let drop = Math.ceil(store.size / 2);
    for (const k of store.keys()) {
      if (drop-- <= 0) break;
      store.delete(k);
    }
  }
}


function keysOf(o) {
  const raw = normIp(o.ip);
  const ip = isTrustedIp(raw) ? raw : '';
  const un = normName(o.username);
  if (o.kind === 'register') {
    return ip ? [['regip', 'regip:' + ip]] : [];
  }
  const out = [];
  if (ip && un) out.push(['pair', 'pair:' + ip + '|' + un]);
  if (un) out.push(['account', 'u:' + un]);
  if (ip) out.push(['ip', 'ip:' + ip]);
  return out;
}


function check(o) {
  const opt = o || {};
  const now = Number(opt.now) || Date.now();
  for (const [scope, key] of keysOf(opt)) {
    const rule = RULES[scope];
    const r = bucket(key, rule, now);
    
    if (scope === 'regip') {
      r.n += 1;
      if (r.n > rule.limit) {
        if (!r.until) r.until = now + rule.lock;
        return deny(scope, r.until, now);
      }
      continue;
    }
    if (r.until && r.until > now) return deny(scope, r.until, now);
  }
  return { ok: true };
}

function deny(scope, until, now) {
  const sec = Math.max(1, Math.ceil((until - now) / 1000));
  const min = Math.max(1, Math.ceil(sec / 60));
  const msg = sec < 60
    ? `试得太频繁了，请 ${sec} 秒后再试。`
    : `试得太频繁了，请 ${min} 分钟后再试。`;
  
  try { console.warn('[login-guard] 触发限流 scope=' + scope + ' retryAfter=' + sec); } catch (e) {  }
  return { ok: false, retryAfter: sec, scope, msg };
}


function fail(o) {
  const opt = o || {};
  const now = Number(opt.now) || Date.now();
  for (const [scope, key] of keysOf(opt)) {
    if (scope === 'regip') continue;       
    const rule = RULES[scope];
    const r = bucket(key, rule, now);
    r.n += 1;
    if (r.n >= rule.limit && !r.until) r.until = now + rule.lock;
  }
}


function succeed(o) {
  const opt = o || {};
  const un = normName(opt.username);
  const ip = normIp(opt.ip);
  if (ip && un) store.delete('pair:' + ip + '|' + un);
  if (un) store.delete('u:' + un);
}


function stats(now) {
  const t = Number(now) || Date.now();
  let locked = 0, live = 0;
  for (const r of store.values()) {
    if (r.until && r.until > t) locked += 1;
    else live += 1;
  }
  return { keys: store.size, locked, live, rules: RULES };
}


function reset() { store.clear(); }

module.exports = { check, fail, succeed, stats, reset, RULES, isTrustedIp };
