'use strict';

const fs = require('fs');
const path = require('path');
const { AsyncLocalStorage } = require('async_hooks');

const DEFAULT_LOCALE = 'zh-CN';
const LOCALE_DIR = path.join(__dirname, '..', 'locales');

const LOCALES = {
  'zh-CN': { name: '简体中文', dir: 'ltr' },
  en: { name: 'English', dir: 'ltr' },
};

const als = new AsyncLocalStorage();
const tables = new Map();   // locale -> Map(原文 -> 译文)

function tableOf(locale) {
  if (tables.has(locale)) return tables.get(locale);
  let m = new Map();
  try {
    const f = path.join(LOCALE_DIR, locale + '.json');
    if (fs.existsSync(f)) {
      const raw = JSON.parse(fs.readFileSync(f, 'utf8'));
      for (const [k, v] of Object.entries(raw)) {
        if (typeof v === 'string' && !k.startsWith('_')) m.set(k, v);
      }
    }
  } catch (e) {
    console.error(`[i18n] 读取语言文件 ${locale} 失败：`, e.message);
  }
  tables.set(locale, m);
  return m;
}

function reload() { tables.clear(); }

function normalize(locale) {
  const s = String(locale || '').trim();
  if (LOCALES[s]) return s;
  const low = s.toLowerCase();
  if (low.startsWith('en')) return 'en';
  if (low.startsWith('zh')) return 'zh-CN';
  return DEFAULT_LOCALE;
}

function currentLocale() {
  return als.getStore() || DEFAULT_LOCALE;
}

function t(key, vars) {
  const locale = currentLocale();
  let s;
  if (locale === DEFAULT_LOCALE) {
    s = key;                            // 源语言就是原文本身，不用查表
  } else {
    const m = tableOf(locale);
    s = m.has(key) ? m.get(key) : key;  // 缺译文回落原文
  }
  return vars ? interp(s, vars) : s;
}

function interp(s, vars) {
  return String(s).replace(/\{(\w+)\}/g, (m0, k) =>
    Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m0);
}

function tn(one, other, n, vars) {
  const locale = currentLocale();
  const v = Object.assign({ n }, vars || {});
  if (locale === DEFAULT_LOCALE) {
    return interp(n === 1 ? one : other, v);
  }
  const m = tableOf(locale);
  const key = n === 1 ? one : other;
  const m2 = m.get(key + (n === 1 ? '|one' : '|other'));
  const s = m2 !== undefined ? m2 : (m.has(key) ? m.get(key) : key);
  return interp(s, v);
}

function runWith(locale, fn) {
  return als.run(normalize(locale), fn);
}

function detect(reqLike, urlObj) {
  try {
    const q = urlObj && urlObj.searchParams ? urlObj.searchParams.get('lang') : null;
    if (q && LOCALES[normalize(q)]) return normalize(q);
  } catch (e) { /* 忽略 */ }
  const cookie = String((reqLike && reqLike.headers && reqLike.headers.cookie) || '');
  const m = /(?:^|;\s*)mslang=(zh-CN|en)\b/.exec(cookie);
  if (m) return m[1];
  const al = String((reqLike && reqLike.headers && reqLike.headers['accept-language']) || '');
  if (al) {
    const parts = al.split(',').map(s => s.trim().split(';')[0]).filter(Boolean);
    for (const p of parts) {
      const n = normalize(p);
      if (LOCALES[n]) return n;
    }
  }
  return DEFAULT_LOCALE;
}

function list() {
  return Object.entries(LOCALES).map(([code, m]) => ({ code, name: m.name, dir: m.dir }));
}

function coverage(locale) {
  const m = tableOf(normalize(locale));
  return { locale: normalize(locale), entries: m.size };
}


function forClient(locale) {
  const loc = normalize(locale);
  if (loc === DEFAULT_LOCALE) return { locale: loc, dict: {} };
  const m = tableOf(loc);
  const dict = {};
  for (const [k, v] of m) dict[k] = v;
  return { locale: loc, dict };
}

function clientScript(locale) {
  const { locale: loc, dict } = forClient(locale);
  const json = JSON.stringify({ locale: loc, dict }).replace(/</g, '\\u003c');
  return `<script>window.__MSI18N=${json};
(function(){var d=window.__MSI18N.dict;window.T=function(s,v){var x=d&&Object.prototype.hasOwnProperty.call(d,s)?d[s]:s;
if(v)x=String(x).replace(/\\{(\\w+)\\}/g,function(m0,k){return Object.prototype.hasOwnProperty.call(v,k)?String(v[k]):m0});return x;};})();</script>`;
}

module.exports = {
  DEFAULT_LOCALE, LOCALES, t, tn, runWith, detect, currentLocale,
  list, coverage, reload, normalize, tableOf, interp, forClient, clientScript,
};
