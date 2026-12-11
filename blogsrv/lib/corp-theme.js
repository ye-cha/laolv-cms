'use strict';


const fs = require('fs');
const path = require('path');
const D = require('./db');
const CSS = require('./theme-css');

const THEMES_DIR = path.join(__dirname, '..', 'themes');


const THEMES = [
  {
    key: 'corp',
    pfx: 'c-',
    swatch: ['#1b241e', '#a8541f', '#f4f1ea'],
    name: '森林茶',
    en: 'Forest',
    desc: '分段叙事：首屏带产品卡与三项数据，往下是茶品、优势、工艺、茶山、品牌、资讯、询盘。信息最全，适合当默认。',
  },
  {
    key: 'corp-sujian',
    pfx: 'sj-',
    swatch: ['#f7f3ea', '#2b2b28', '#8a6d3b'],
    name: '素笺',
    en: 'Editorial',
    desc: '杂志式单栏：超大衬线标题、大留白、图片横向穿插、以文字为主角。适合品牌故事讲得比产品多的时候。',
  },
  {
    key: 'corp-huojia',
    pfx: 'hj-',
    swatch: ['#ffffff', '#2f6b3f', '#c0392b'],
    name: '货架',
    en: 'Catalog',
    desc: '电商促购：左侧分类筛选、四列密排商品格、价格与规格前置。适合茶品数量多、要让人快速比价下单。',
  },
  {
    key: 'corp-yeshan',
    pfx: 'ys-',
    swatch: ['#0e0f10', '#c8a45c', '#e8e6e1'],
    name: '夜山',
    en: 'Noir',
    desc: '深色影像：全屏大图首屏、暗底金字、图文交错。适合高端线、限量茶，视觉冲击最强但文字承载最少。',
  },
  {
    key: 'corp-zhusha',
    pfx: 'zs-',
    
    swatch: ['#c0392b', '#96271d', '#faf7f1'],
    name: '朱砂',
    en: 'Vermilion',
    desc: '品牌红满版：米纸底 + 朱红大色块、印章式小标、红底白字的理念带。最适合演示与招商，一眼就记住。',
  },
];

const KEYS = new Set(THEMES.map(t => t.key));


function current() {
  let k = '';
  try { k = String(D.opt('corp.theme', '') || '').trim().toLowerCase(); } catch (e) { k = ''; }
  return KEYS.has(k) ? k : 'corp';
}


function layoutOf(key) {
  const k = String(key || '').trim().toLowerCase();
  return KEYS.has(k) ? k : 'corp';
}


function layout() { return layoutOf(current()); }


function nameOf(key) {
  try { return CSS.layoutName(layoutOf(key)); } catch (e) { return layoutOf(key); }
}


const _cache = new Map();
function views(layoutKey) {
  const k = layoutOf(layoutKey);
  if (_cache.has(k)) return _cache.get(k);
  let m = {};
  try {
    const f = path.join(THEMES_DIR, k, 'views.js');
    if (fs.existsSync(f)) m = require(f) || {};
  } catch (e) {
    console.error('[corp-theme] views 加载失败 ' + k + '：' + (e && e.message));
    m = {};
  }
  _cache.set(k, m);
  return m;
}


function bust() { _cache.clear(); }

module.exports = { THEMES, current, layout, layoutOf, nameOf, views, bust };
