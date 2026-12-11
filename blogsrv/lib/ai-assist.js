'use strict';


const API = String(process.env.AI_ASSIST_API
  || process.env.AI_API
  || 'https://api.deepseek.com/chat/completions').trim();

const KEY = String(process.env.AI_ASSIST_KEY || process.env.DEEPSEEK_API_KEY || '').trim();
const MODEL = String(process.env.AI_ASSIST_MODEL || process.env.AI_MODEL || 'deepseek-chat').trim();
const TIMEOUT = Number(process.env.AI_ASSIST_TIMEOUT_MS || 25000);


const MAX_IN = 6000;      
const MAX_ITEMS = 6;      
const MAX_ITEM = 900;     
const MIN_ITEM = 12;      


function enabled() { return !!KEY; }


const KINDS = {
  
  continue: {
    label: '接着写',
    sys: '你是中文写作助手。只输出正文段落，不要标题、不要解释、不要编号、不要 Markdown 代码围栏。'
      + '每段之间空一行。语气与已给的文字保持一致。',
    user: (o) => `这篇文章的标题是《${o.title || '（未命名）'}》。\n\n已经写好的部分：\n${o.draft}\n\n`
      + `请接着往下写 ${o.n} 段，直接给正文。`,
  },
  
  outline: {
    label: '出提纲',
    sys: '你是中文编辑。只输出提纲条目，一行一条，不要解释、不要编号符号以外的内容。',
    user: (o) => `标题：《${o.title || '（未命名）'}》。\n\n${o.draft ? '已有内容片段：\n' + o.draft + '\n\n' : ''}`
      + `请给 ${o.n} 条提纲，每条一行。`,
  },
  
  polish: {
    label: '润色这一段',
    sys: '你是中文编辑。只输出改写后的正文，不要解释改了哪里、不要加引号、不要代码围栏。',
    user: (o) => `请把下面这段中文改得更顺、更准确，保持原意与长度，只输出改写后的这一段：\n\n${o.draft}`,
  },
};


function splitSuggest(src) {
  let s = String(src == null ? '' : src);
  s = s.replace(/\r\n?/g, '\n');
  s = s.replace(/```[a-zA-Z0-9]*\n?/g, '').replace(/```/g, '');   
  s = s.replace(/<\/?[a-zA-Z][^>]*>/g, '');                        
  s = s.replace(/^#{1,6}\s+/gm, '');                               
  const blocks = s.split(/\n{2,}/);
  const out = [];
  for (const b of blocks) {
    const t = b.trim();
    if (t.length < MIN_ITEM) continue;                             
    out.push(t.length > MAX_ITEM ? t.slice(0, MAX_ITEM) : t);
    if (out.length >= MAX_ITEMS) break;
  }
  return out.map((text, i) => ({ id: 's' + (i + 1), text }));
}


async function suggest(o) {
  const opt = o || {};
  if (!enabled()) return { ok: false, err: '这个站没配 AI 服务' };

  const kind = KINDS[String(opt.kind || '')] ? String(opt.kind) : 'continue';
  const K = KINDS[kind];
  const draft = String(opt.draft == null ? '' : opt.draft)
    .replace(/\r\n?/g, '\n')
    .slice(0, MAX_IN);
  const n = Math.max(1, Math.min(MAX_ITEMS, Number(opt.n) || 3));
  const title = String(opt.title == null ? '' : opt.title).slice(0, 120);

  
  if (kind === 'polish' && draft.trim().length < MIN_ITEM) {
    return { ok: false, err: '先把要润色的那一段写出来（或者选中一段），空的话没法润色。' };
  }

  const t0 = Date.now();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT);
  try {
    const r = await fetch(API, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + KEY,
      },
      signal: ctl.signal,
      body: JSON.stringify({
        model: MODEL,
        temperature: kind === 'polish' ? 0.3 : 0.7,
        max_tokens: 1200,
        messages: [
          { role: 'system', content: K.sys },
          { role: 'user', content: K.user({ title, draft, n }) },
        ],
      }),
    });
    if (!r.ok) {
      
      return { ok: false, err: 'AI 服务这次没成功（HTTP ' + r.status + '），可以再点一次。', ms: Date.now() - t0 };
    }
    let j = null;
    try { j = await r.json(); } catch (e) { j = null; }
    const txt = j && j.choices && j.choices[0] && j.choices[0].message
      ? String(j.choices[0].message.content || '') : '';
    const items = splitSuggest(txt);
    if (!items.length) return { ok: false, err: 'AI 返回的内容切不出可用的段落，再点一次试试。', ms: Date.now() - t0 };
    
    console.log('[ai-assist] ' + kind + ' ' + items.length + ' 段 ' + (Date.now() - t0) + 'ms');
    return { ok: true, items, kind, ms: Date.now() - t0 };
  } catch (e) {
    const aborted = e && (e.name === 'AbortError' || /abort/i.test(String(e.message)));
    return {
      ok: false,
      err: aborted ? 'AI 服务响应太慢，先不等了。草稿没动，可以再试一次。'
        : '连不上 AI 服务，草稿没动，可以再试一次。',
      ms: Date.now() - t0,
    };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { enabled, suggest, splitSuggest, KINDS, MAX_ITEMS, MAX_ITEM, MAX_IN, MODEL };
