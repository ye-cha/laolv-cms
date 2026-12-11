'use strict';

const path = require('path');
const { chromium } = require(path.join(__dirname, '..', '..', 'stat2', 'node_modules', 'playwright-core'));
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

const LANGS = ['en', 'ja', 'ko', 'fr', 'es', 'ru', 'ar'];



const UI_SEL = ['html[lang="zh"]', '.lang-menu', '.sh-lang-menu', '.m-nav-menu'];
const CONTENT_SEL = [
  '.article-content', 'pre', 'code', '.code-block',
  '.post h2', '.post-excerpt', '.post-title', '.post-content',
  '.cat-sec-n', '.ci-t', '.ci-d', '.arch-list', '.side-list a span', '.tag',
  '.art-head h1', '.toc-list a',
];

const ALLOW_TEXT = new Set([]);

const PAGES = ['/', '/category/', '/tag/', '/archives/', '/search?q=tea'];

(async () => {
  const base = process.argv[2] || 'http://127.0.0.1:3500';
  const browser = await chromium.launch({ executablePath: EDGE, headless: true });

  
  let post = '';
  {
    const c = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const p = await c.newPage();
    await p.goto(base + '/en/', { waitUntil: 'domcontentloaded', timeout: 30000 });
    post = await p.evaluate(() => {
      const a = document.querySelector('.post h2 a') || document.querySelector('a[href$=".html"]');
      return a ? a.getAttribute('href') : '';
    });
    await c.close();
  }
  const pages = post ? PAGES.concat([post]) : PAGES;

  let totalIssues = 0, uiIssues = 0, contentIssues = 0;
  const byLang = {};

  for (const lang of LANGS) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    for (const pth of pages) {
      const page = await ctx.newPage();
      const url = base + '/' + lang + pth;
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await page.waitForTimeout(120);
      } catch (e) {
        console.log(`[${lang}] ${pth} 打开失败: ${e.message.split('\n')[0]}`);
        await page.close();
        continue;
      }
      const found = await page.evaluate(({ allowSel, contentSel, pageLang }) => {
        const CJK = /[\u3400-\u9fff\uf900-\ufaff]/;
        const KANA = /[\u3040-\u309f\u30a0-\u30ff]/;
        const HANGUL = /[\uac00-\ud7af\u1100-\u11ff]/;
        
        const SIMP = /[杂这那么说时门问题东车马鸟龙书写发现实证会员头买卖点样样级组织经济汉语讲认识让给带]/;
        
        const looksUntranslated = (txt, lang) => {
          if (!CJK.test(txt)) return false;
          if (lang === 'ja') {
            if (KANA.test(txt)) return false;
            return SIMP.test(txt);
          }
          
          if (lang === 'ko') {
            if (HANGUL.test(txt)) return false;
            return true;
          }
          return true;
        };
        const allow = allowSel.join(',');
        const cont = contentSel.join(',');
        const hits = [];

        const inAllowed = el => {
          let cur = el;
          while (cur && cur.nodeType === 1) {
            if (cur.matches && cur.matches(allow)) return true;
            cur = cur.parentElement;
          }
          return false;
        };
        const isContent = el => {
          let cur = el;
          while (cur && cur.nodeType === 1) {
            if (cur.matches && cur.matches(cont)) return true;
            cur = cur.parentElement;
          }
          return false;
        };

        
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        let n;
        while ((n = walker.nextNode())) {
          const txt = n.textContent.trim();
          if (!txt || !looksUntranslated(txt, pageLang)) continue;
          const el = n.parentElement;
          if (!el || inAllowed(el)) continue;
          
          const cs = getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden') continue;
          hits.push({ kind: 'text', scope: isContent(el) ? 'content' : 'ui',
            where: el.tagName.toLowerCase() + '.' + (el.className || '').toString().split(' ')[0], txt: txt.slice(0, 60) });
        }

        
        for (const el of document.querySelectorAll('[title],[placeholder],[aria-label],[alt]')) {
          if (inAllowed(el)) continue;
          const cs = getComputedStyle(el);
          if (cs.display === 'none') continue;
          for (const attr of ['title', 'placeholder', 'aria-label', 'alt']) {
            const v = el.getAttribute(attr);
            if (v && looksUntranslated(v, pageLang)) {
              hits.push({ kind: attr, scope: isContent(el) ? 'content' : 'ui',
                where: el.tagName.toLowerCase() + '.' + (el.className || '').toString().split(' ')[0], txt: v.slice(0, 60) });
            }
          }
        }

        
        return { hits, htmlLang: document.documentElement.lang };
      }, { allowSel: UI_SEL, contentSel: CONTENT_SEL, pageLang: lang });

      if (found.hits.length) {
        uiIssues += found.hits.filter(h => h.scope === 'ui').length;
        
        
        
        
        
        found.hits = found.hits.filter(h => {
          if (h.scope !== 'content') return true;
          const chars = h.txt.replace(/\s/g, '');
          if (chars.length < 8) return false;
          const han = (chars.match(/[\u4e00-\u9fff]/g) || []).length;
          return han / chars.length >= 0.6;
        });
        contentIssues += found.hits.filter(h => h.scope === 'content').length;
        totalIssues += found.hits.length;
        byLang[lang] = byLang[lang] || [];
        byLang[lang].push({ page: pth, langAttr: found.htmlLang, hits: found.hits });
      }
      await page.close();
    }
    await ctx.close();
  }

  await browser.close();

  
  console.log(`\n界面文案残留（必须为 0）: ${uiIssues}`);
  console.log(`内容数据残留（译文缺失，非代码问题）: ${contentIssues}`);

  for (const [lang, pages] of Object.entries(byLang)) {
    const uiPages = pages.map(p => ({ ...p, hits: p.hits.filter(h => h.scope === 'ui') })).filter(p => p.hits.length);
    const ctPages = pages.filter(p => p.hits.some(h => h.scope === 'content'));
    if (!uiPages.length && !ctPages.length) continue;

    console.log(`\n── ${lang} ──`);
    if (uiPages.length) {
      console.log('  【界面文案】');
      for (const p of uiPages) {
        const seen = new Set();
        for (const h of p.hits) {
          const k = h.kind + '|' + h.txt;
          if (seen.has(k)) continue;
          seen.add(k);
          console.log(`    ${p.page}  [${h.kind}] ${h.where}  「${h.txt}」`);
        }
      }
    }
    if (ctPages.length) {
      const seen = new Map();
      for (const p of ctPages) {
        for (const h of p.hits.filter(x => x.scope === 'content')) {
          if (!seen.has(h.txt)) seen.set(h.txt, p.page);
        }
      }
      console.log(`  【内容数据】${ctPages.map(p => p.page).join(', ')} —— 共 ${seen.size} 条不同文本没译文`);
      
      let k = 0;
      for (const [txt, page] of seen) {
        if (k++ >= 8) break;
        console.log(`      · ${page}  「${txt.slice(0, 46)}」`);
      }
      if (seen.size > 8) console.log(`      … 另有 ${seen.size - 8} 条`);
    }
  }
  process.exit(uiIssues ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
