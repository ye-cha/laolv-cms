'use strict';

const DEFAULTS = { ttl: 20000, max: 600 };

class TTLCache {
  constructor(opt = {}) {
    this.ttl = opt.ttl || DEFAULTS.ttl;
    this.max = opt.max || DEFAULTS.max;
    this.map = new Map();      // key -> { v, exp }
    this.hits = 0;
    this.misses = 0;
  }

  get(key) {
    const e = this.map.get(key);
    if (!e) { this.misses++; return undefined; }
    if (e.exp < Date.now()) { this.map.delete(key); this.misses++; return undefined; }
    this.map.delete(key);
    this.map.set(key, e);
    this.hits++;
    return e.v;
  }

  set(key, v) {
    if (this.map.size >= this.max) {
      const now = Date.now();
      for (const [k, e] of this.map) if (e.exp < now) this.map.delete(k);
      if (this.map.size >= this.max) {
        const oldest = this.map.keys().next();
        if (!oldest.done) this.map.delete(oldest.value);
      }
    }
    this.map.set(key, { v, exp: Date.now() + this.ttl });
  }

  wrap(key, fn, ttl) {
    const hit = this.get(key);
    if (hit !== undefined) return hit;
    const v = fn();
    if (ttl && ttl !== this.ttl) {
      this.map.set(key, { v, exp: Date.now() + ttl });
    } else {
      this.set(key, v);
    }
    return v;
  }

  clear() { this.map.clear(); }

  stats() {
    const total = this.hits + this.misses;
    return {
      size: this.map.size, hits: this.hits, misses: this.misses,
      hitRate: total ? +(this.hits / total).toFixed(3) : 0,
    };
  }
}

function normKey(parts) {
  return parts.map(p => {
    if (p === null || p === undefined) return '';
    if (typeof p !== 'object') return String(p);
    const keys = Object.keys(p).sort();
    return keys.map(k => {
      const v = p[k];
      if (v === null || v === undefined || v === '') return '';
      return k + '=' + (typeof v === 'object' ? normKey([v]) : String(v));
    }).filter(Boolean).join('&');
  }).join('|');
}

const panelCache = new TTLCache({ ttl: 30000, max: 400 });
const reportCache = new TTLCache({ ttl: 15000, max: 600 });
const realtimeCache = new TTLCache({ ttl: 3000, max: 100 });

function clearAll() {
  panelCache.clear();
  reportCache.clear();
  realtimeCache.clear();
}

module.exports = { TTLCache, normKey, panelCache, reportCache, realtimeCache, clearAll };
