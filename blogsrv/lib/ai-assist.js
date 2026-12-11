'use strict';
/* ── P2-4 AI 辅助写作（人必须逐句确认，2026-12-12）────────────────────────────
   文档 §7.3 P2-4：「AI 辅助写作（人必须逐句确认）」。

   ★★ 这一项的全部难点不在"调通 API"，在三件事，每一件都能把产品做坏：

   ① **人必须逐句确认** —— 所以服务端**只返回建议，一个字都不写库**。
      这不是"我们暂时没接保存"，是架构上的：这个模块里没有任何
      `INSERT/UPDATE`，它连 A.open() 都不 require。闸门 A4 拿行 md5 对账。
      一旦做成"点了 AI 就把整段塞进正文"，人就从作者变成了校对员，
      而"校对员会闭眼点保存"是必然的 —— 那一刻 AI 的错就是站主的错。

   ② **没有 key 时功能整体不出现** —— 不是"点了报错"，是页面上根本没有这张卡。
      一个永远失败的按钮比没有按钮更糟：用户会反复试，然后认为站坏了。
      所以 `enabled()` 是唯一的开关，页面渲染与接口都问它。

   ③ **失败不许破坏已有草稿** —— 这条靠架构保证，不靠 try/catch：
      建议是**另一条通路**（POST 返回 JSON），草稿在 textarea 里、在用户的浏览器里。
      上游 500、超时、返回垃圾，都只会让"建议列表"空掉，草稿一个字节不动。
      反过来，如果把"生成"做成"先存空草稿再填"，上游一挂草稿就没了 ——
      那是最坏的一种：用户丢的是他已经写完的东西。

   ★ 为什么不做"一键改写全文"：
      改写要提交原文、返回全文，人只能整体接受或整体拒绝 —— 那就是"逐句确认"的反面。
      段落级建议是能让人真的一句一句挑的最小粒度。

   ★ 为什么不把建议存进库（"下次打开还在"）：
      存了就会有人以为"AI 写的已经在系统里了"，然后整段复制。
      建议是**一次性的、当下的**，关掉页面就没了 —— 这反而让人认真看。
   ──────────────────────────────────────────────────────────────────────────── */

const API = String(process.env.AI_ASSIST_API
  || process.env.AI_API
  || 'https://api.deepseek.com/chat/completions').trim();
/* ★ 复用已有的 DEEPSEEK_API_KEY：这不是"再加一个 key 要配"，
   而是"同一个模型账号，两个用途"。少一个要配的东西，就少一个忘记配的地方。 */
const KEY = String(process.env.AI_ASSIST_KEY || process.env.DEEPSEEK_API_KEY || '').trim();
const MODEL = String(process.env.AI_ASSIST_MODEL || process.env.AI_MODEL || 'deepseek-chat').trim();
const TIMEOUT = Number(process.env.AI_ASSIST_TIMEOUT_MS || 25000);

/* 上限：★ 这几个数字是"防一次把编辑器撑爆"，不是"防模型啰嗦"。
   上游返回 200 段、每段 3000 字的时候，浏览器会被一段 HTML 卡死，
   而用户看到的是"点了 AI 之后页面不动了"。 */
const MAX_IN = 6000;      // 送进去的草稿最多这么多字
const MAX_ITEMS = 6;      // 一次最多给 6 段建议
const MAX_ITEM = 900;     // 单段建议最多 900 字
const MIN_ITEM = 12;      // 太短的（"好的""如下"）不算建议

/** 功能是否可用。**唯一开关** —— 页面渲染与接口都问它，别处不许自己判断 KEY。 */
function enabled() { return !!KEY; }

/* 每种请求的提示词。
   ★ 都写明「只输出正文」：不写的话模型会带回"以下是三个版本："这种前言，
     而那段前言会被当成第一段建议塞进正文。 */
const KINDS = {
  /* 往下写：给一段开头，让它接着写 */
  continue: {
    label: '接着写',
    sys: '你是中文写作助手。只输出正文段落，不要标题、不要解释、不要编号、不要 Markdown 代码围栏。'
      + '每段之间空一行。语气与已给的文字保持一致。',
    user: (o) => `这篇文章的标题是《${o.title || '（未命名）'}》。\n\n已经写好的部分：\n${o.draft}\n\n`
      + `请接着往下写 ${o.n} 段，直接给正文。`,
  },
  /* 提纲：给标题，出结构 */
  outline: {
    label: '出提纲',
    sys: '你是中文编辑。只输出提纲条目，一行一条，不要解释、不要编号符号以外的内容。',
    user: (o) => `标题：《${o.title || '（未命名）'}》。\n\n${o.draft ? '已有内容片段：\n' + o.draft + '\n\n' : ''}`
      + `请给 ${o.n} 条提纲，每条一行。`,
  },
  /* 润色：只改这一段，返回改写后的同一段 */
  polish: {
    label: '润色这一段',
    sys: '你是中文编辑。只输出改写后的正文，不要解释改了哪里、不要加引号、不要代码围栏。',
    user: (o) => `请把下面这段中文改得更顺、更准确，保持原意与长度，只输出改写后的这一段：\n\n${o.draft}`,
  },
};

/**
 * 把模型输出切成"可以逐段取舍"的建议。
 *
 * ★ 为什么按空行切而不是按标点切：用户要"逐段接受/拒绝"，而段的边界就是他自己
 *   写作时的分段。按句子切会给出 40 条建议，一条一条点比他自己写还慢。
 * ★ 必须剥掉围栏与行内 HTML：模型偶尔会把整段包进 ``` 或 <p>，直接插进编辑器
 *   就是一堆可见的符号（而"看起来像模型抽风"是最容易被忽略的一种脏结果）。
 */
function splitSuggest(src) {
  let s = String(src == null ? '' : src);
  s = s.replace(/\r\n?/g, '\n');
  s = s.replace(/```[a-zA-Z0-9]*\n?/g, '').replace(/```/g, '');   // 围栏整段去掉标记
  s = s.replace(/<\/?[a-zA-Z][^>]*>/g, '');                        // 行内 HTML 标签
  s = s.replace(/^#{1,6}\s+/gm, '');                               // 标题井号
  const blocks = s.split(/\n{2,}/);
  const out = [];
  for (const b of blocks) {
    const t = b.trim();
    if (t.length < MIN_ITEM) continue;                             // "好的""如下"不算
    out.push(t.length > MAX_ITEM ? t.slice(0, MAX_ITEM) : t);
    if (out.length >= MAX_ITEMS) break;
  }
  return out.map((text, i) => ({ id: 's' + (i + 1), text }));
}

/**
 * 请求建议。**只读**：不碰数据库、不改任何文件。
 *
 * @returns {Promise<{ok:boolean, items?:Array, err?:string, ms?:number}>}
 *   ★ 失败一律 `ok:false` + 一句人话。**不许**用 `ok:true, items:[]` 表示失败 ——
 *     那样用户看到的是"AI 没想法"，会以为功能就是这样，而不是"这次没成功"。
 */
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

  /* 润色必须有东西可润 —— 空草稿让模型"润色"会返回一段它自己编的正文，
     而用户会以为那是从自己的文字改出来的。 */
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
      /* ★ 把上游的 HTTP 码回给前端，但不把上游的报错原文回给前端 ——
         那里面常常带 key 前缀、账号余额、内部路径。用户只需要知道"没成功、可以重试"。 */
      return { ok: false, err: 'AI 服务这次没成功（HTTP ' + r.status + '），可以再点一次。', ms: Date.now() - t0 };
    }
    let j = null;
    try { j = await r.json(); } catch (e) { j = null; }
    const txt = j && j.choices && j.choices[0] && j.choices[0].message
      ? String(j.choices[0].message.content || '') : '';
    const items = splitSuggest(txt);
    if (!items.length) return { ok: false, err: 'AI 返回的内容切不出可用的段落，再点一次试试。', ms: Date.now() - t0 };
    /* ★ 日志只记"调了一次、多久、几段"，**不记草稿内容**：
       草稿是用户还没发表的东西，进日志就等于进了一个他看不见的副本。 */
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
