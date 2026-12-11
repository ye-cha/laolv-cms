'use strict';

const STOP = new Set([
  '的了', '了的', '是什', '什么', '怎么', '这个', '那个', '我们', '你们', '他们',
  '可以', '一个', '没有', '就是', '不是', '还是', '因为', '所以', '但是', '如果',
  '这样', '那样', '自己', '时候', '现在', '已经', '这些', '那些', '以及', '或者',
]);
const STOP1 = new Set('的了着过和与及或是在有也不都就而把被从对为'.split(''));

function isCJK(ch) {
  const c = ch.codePointAt(0);
  return (c >= 0x3400 && c <= 0x9fff) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0x20000 && c <= 0x2ffff);
}

function segments(q) {
  const s = String(q || '');
  const out = [];
  let buf = '';
  let bufCJK = null;
  const flush = () => { if (buf) { out.push(buf); buf = ''; bufCJK = null; } };

  for (const ch of s) {
    if (/[\s\u3000,，、;；|/\\·・:：!！?？"'"'()（）[\]【】<>《》…—\-_+*=~`@#$%^&{}]+/.test(ch)) {
      flush();
      continue;
    }
    const cjk = isCJK(ch);
    if (bufCJK === null) { bufCJK = cjk; buf += ch; continue; }
    if (cjk !== bufCJK) { flush(); bufCJK = cjk; buf += ch; continue; }
    buf += ch;
  }
  flush();
  return out;
}

function analyze(q) {
  const segs = segments(q);
  const phrases = [];
  const grams = new Set();

  for (const seg of segs) {
    if (!seg) continue;
    const cjkCount = [...seg].filter(isCJK).length;
    if (cjkCount === 0) {
      if (seg.length >= 1) { grams.add(seg.toLowerCase()); phrases.push(seg); }
      continue;
    }
    const latin = seg.match(/[A-Za-z0-9][A-Za-z0-9.+#_-]*/g) || [];
    for (const w of latin) { grams.add(w.toLowerCase()); }
    const cjkRun = seg.replace(/[A-Za-z0-9.+#_-]+/g, '');
    if (cjkRun.length === 1) {
      if (!STOP1.has(cjkRun)) grams.add(cjkRun);
      phrases.push(seg);
      continue;
    }
    if (cjkRun.length >= 2) phrases.push(cjkRun);
    for (let i = 0; i + 1 < cjkRun.length; i++) {
      const bi = cjkRun.slice(i, i + 2);
      if (!STOP.has(bi)) grams.add(bi);
    }
    for (const w of latin) if (w.length >= 2) phrases.push(w);
  }

  return {
    phrases: [...new Set(phrases)].filter(p => p.length >= 2).sort((a, b) => b.length - a.length),
    grams: [...grams].filter(g => g.length >= 1),
  };
}

module.exports = { analyze, segments, isCJK, STOP, STOP1 };
