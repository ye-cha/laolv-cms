'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULT = 'zh';
const RTL = new Set(['ar']);
const NAMES = {
  zh: '中文（简）', tw: '中文（繁）', en: 'English', ja: '日本語',
  ko: '한국어', fr: 'Français', es: 'Español', ru: 'Русский', ar: 'العربية',
};
const HTML_LANG = {
  zh: 'zh-CN', tw: 'zh-TW', en: 'en', ja: 'ja', ko: 'ko',
  fr: 'fr', es: 'es', ru: 'ru', ar: 'ar',
};

let dict = {};
try {
  dict = JSON.parse(fs.readFileSync(path.join(__dirname, 'locales', 'ui.json'), 'utf8'));
} catch (e) {
  console.error('[i18n] 语言包加载失败:', e.message);
  dict = {};
}

function tableOf(lang) {
  return dict[lang] || dict[DEFAULT] || {};
}

function t(lang, key, vars) {
  const tb = tableOf(lang);
  let s = tb[key];
  if (s === undefined) s = tableOf(DEFAULT)[key];
  if (s === undefined) return key;
  if (vars) {
    s = String(s).replace(/\{(\w+)\}/g, (m0, k) =>
      Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m0);
  }
  return s;
}

const langName = code => NAMES[code] || code;

const htmlLang = code => HTML_LANG[code] || code;

const isRtl = code => RTL.has(code);

function allLangs() {
  /* ★ 多语言关掉时只有中文（2026-12-08 老吕：「所有的翻译功能先都不要」）。
     闸门在 db.js 的 I18N_ON，这里跟着它走 —— 「多语言」后台页、
     编辑器翻译面板、feed 的 hreflang 都从 allLangs() 取语言列表，
     改这一处它们同时闭嘴。 */
  try { if (!require('./db').i18nOn()) return [DEFAULT]; } catch (e) { /* 取不到就按开 */ }
  return Object.keys(dict);
}

function tn(lang, key, n, extra) {
  const own = dict[lang] || {};
  const k = (Number(n) === 1 && own[key + '_one'] !== undefined) ? key + '_one' : key;
  const vars = Object.assign({ n }, extra || {});
  return t(lang, k, vars);
}

module.exports = { t, tn, langName, htmlLang, isRtl, allLangs, DEFAULT, NAMES };
