'use strict';
/**
 * 多语言残留检查：非中文语言的页面上，还有哪些中文没翻
 *
 * 为什么必须做成脚本：
 *   「切了语言但页面还有中文」是 i18n 最典型的半成品状态。
 *   肉眼翻 9 种语言 × 十几个页面根本看不完，而且漏掉的往往正是
 *   边角位置（页脚、空状态、按钮、aria-label、placeholder）。
 *
 * 判定：
 *   · 抓渲染后的 DOM（不是源码），只看用户看得见的文本与属性
 *   · 含 CJK 字符即为「未翻译」
 *   · 白名单：博主名「老吕」在 zh/tw/ja 是故意的；代码块内容不算；
 *     语言菜单里的「中文（简）」这类语言名必须显示中文
 *
 * 用法: node tools/check-i18n.js [baseUrl]
 */
const path = require('path');
const { chromium } = require(path.join(__dirname, '..', '..', 'stat2', 'node_modules', 'playwright-core'));
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

const LANGS = ['en', 'ja', 'ko', 'fr', 'es', 'ru', 'ar'];
// 允许出现中文的上下文（选择器或文本特征）
/**
 * 分为两类，报告时分开统计 —— 混在一起看会误判成"i18n 坏了"：
 *   interface  : 界面文案（按钮、标题、placeholder、aria-label）→ 属代码问题，必须为 0
 *   content    : 文章标题/摘要/正文/分类名/标签名 → 属数据问题（译文没写或没翻）
 */
/* ★ 语言切换菜单：每个语言用它自己的文字显示（「中文（简）」「日本語」），
   这是**规范做法**，不是未翻译 —— 英文页面上也必须这么写，
   否则读者认不出哪个是中文。2026-11-27 补 .sh-lang-menu（实际类名）。 */
const UI_SEL = ['html[lang="zh"]', '.lang-menu', '.sh-lang-menu', '.m-nav-menu'];
const CONTENT_SEL = [
  '.article-content', 'pre', 'code', '.code-block',
  '.post h2', '.post-excerpt', '.post-title', '.post-content',
  '.cat-sec-n', '.ci-t', '.ci-d', '.arch-list', '.side-list a span', '.tag',
  '.art-head h1', '.toc-list a',
];
// 允许的中文词（语言名，任何页面都可能出现在语言菜单里，但已在 ALLOW_SEL 排掉）
const ALLOW_TEXT = new Set([]);

const PAGES = ['/', '/category/', '/tag/', '/archives/', '/search?q=tea'];

(async () => {
  const base = process.argv[2] || 'http://127.0.0.1:3500';
  const browser = await chromium.launch({ executablePath: EDGE, headless: true });

  // 先找一篇有译文的文章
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
        // 简体专用字：日文不会用这些字形（日文用「雑」「時」「問」等）
        const SIMP = /[杂这那么说时门问题东车马鸟龙书写发现实证会员头买卖点样样级组织经济汉语讲认识让给带]/;
        /**
         * 这段文字在当前语言里算不算"没翻"
         *   ja  → 有假名就是日文（日文本来就用汉字，不能只看有没有汉字）
         *         纯汉字时，出现简体专用字才算没翻
         *   其他 → 出现汉字就算没翻
         */
        const looksUntranslated = (txt, lang) => {
          if (!CJK.test(txt)) return false;
          if (lang === 'ja') {
            if (KANA.test(txt)) return false;
            return SIMP.test(txt);
          }
          /* ★ ko 同理（2026-11-27）：韩语里会有「茶藝」这类汉字词，
             只要句子里有谚文就是正常的韩文，不算未翻译。 */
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

        // 1. 可见文本节点
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        let n;
        while ((n = walker.nextNode())) {
          const txt = n.textContent.trim();
          if (!txt || !looksUntranslated(txt, pageLang)) continue;
          const el = n.parentElement;
          if (!el || inAllowed(el)) continue;
          // 不可见的（display:none / 折叠的 details 内容）不算
          const cs = getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden') continue;
          hits.push({ kind: 'text', scope: isContent(el) ? 'content' : 'ui',
            where: el.tagName.toLowerCase() + '.' + (el.className || '').toString().split(' ')[0], txt: txt.slice(0, 60) });
        }

        // 2. 用户看得见的属性（title / placeholder / aria-label / alt）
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

        // 3. html lang 是否真的切了
        return { hits, htmlLang: document.documentElement.lang };
      }, { allowSel: UI_SEL, contentSel: CONTENT_SEL, pageLang: lang });

      if (found.hits.length) {
        uiIssues += found.hits.filter(h => h.scope === 'ui').length;
        // 内容类只认「整段中文」：汉字占非空白字符 60% 以上、且长度 ≥8。
        // 不这么筛会把三类正常情况算成残留（实测每次都要人工复核）：
        //   ① 日语/繁体里的短汉字词（茶書・全発酵）
        //   ② 韩语给汉字加的注音（차(茶)）
        //   ③ 文章里故意引用的后台按钮中文名（「配置」「免费申请使用」）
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

  // 界面文案的残留 = 代码问题，必须为 0；内容残留 = 数据问题，单列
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
      // 只打前 8 条样例：要能一眼看出是"文章标题没翻"还是"标签名是汉字词"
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
