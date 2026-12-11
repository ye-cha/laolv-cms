'use strict';


const crypto = require('crypto');
const vm = require('vm');


const REGEX_PREV = new Set([
  '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%',
  '<', '>', '~', '^', '=>',
]);
const REGEX_KEYWORDS = new Set([
  'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void',
  'throw', 'case', 'do', 'else', 'yield', 'await',
]);


function stripJsComments(code) {
  if (typeof code !== 'string' || (code.indexOf('//') === -1 && code.indexOf('/*') === -1)) return code;
  
  if (code.indexOf('<!--') !== -1) return code;

  let out = '';
  let i = 0;
  const n = code.length;
  let last = '';            
  let lastWord = '';
  let guardPrev = -1;       

  const push = (s) => { out += s; };

  while (i < n) {
    
    if (i === guardPrev) { push(code[i]); i++; continue; }
    guardPrev = i;

    const c = code[i], d = code[i + 1];

    
    if (c === '"' || c === "'") {
      const q = c;
      push(c); i++;
      while (i < n) {
        const ch = code[i];
        push(ch);
        if (ch === '\\') { if (i + 1 < n) { push(code[i + 1]); i += 2; continue; } i++; break; }
        i++;
        if (ch === q) break;
      }
      last = 'str'; lastWord = '';
      continue;
    }

    
    if (c === '`') {
      push(c); i++;
      let depth = 0;
      while (i < n) {
        const ch = code[i];
        if (ch === '\\') { push(ch); if (i + 1 < n) { push(code[i + 1]); i += 2; continue; } i++; continue; }
        if (ch === '$' && code[i + 1] === '{') { push('${'); i += 2; depth++; continue; }
        if (ch === '}' && depth > 0) { push('}'); i++; depth--; continue; }
        push(ch); i++;
        if (ch === '`' && depth === 0) break;
      }
      last = 'str'; lastWord = '';
      continue;
    }

    
    if (c === '/' && d === '/') {
      const nl = code.indexOf('\n', i);
      i = nl === -1 ? n : nl;
      
      continue;
    }
    if (c === '/' && d === '*') {
      const end = code.indexOf('*/', i + 2);
      i = end === -1 ? n : end + 2;
      push(' ');   
      continue;
    }

    
    if (c === '/') {
      const prevIsRegex = REGEX_PREV.has(last) || REGEX_KEYWORDS.has(lastWord);
      if (prevIsRegex) {
        push(c); i++;
        let inClass = false;
        while (i < n) {
          const ch = code[i];
          push(ch);
          if (ch === '\\') { if (i + 1 < n) { push(code[i + 1]); i += 2; continue; } i++; continue; }
          if (ch === '[') inClass = true;
          else if (ch === ']') inClass = false;
          else if (ch === '/' && !inClass) { i++; break; }
          else if (ch === '\n') { break; }   
          i++;
        }
        
        while (i < n && /[a-z]/i.test(code[i])) { push(code[i]); i++; }
        last = 'regex'; lastWord = '';
        continue;
      }
    }

    
    push(c);
    if (!/\s/.test(c)) {
      if (/[A-Za-z_$]/.test(c)) {
        let w = c, j = i + 1;
        while (j < n && /[A-Za-z0-9_$]/.test(code[j])) { w += code[j]; j++; }
        if (j > i + 1) push(w.slice(1));
        i = j;              
        lastWord = w; last = 'word';
        continue;
      }
      lastWord = '';
      last = c;
    }
    i++;
  }

  
  try {
    new vm.Script(out, { filename: 'inline.js' });
  } catch (_) {
    return code;
  }
  return out;
}


const cache = new Map();
const CACHE_MAX = 500;

function stripCached(code) {
  if (typeof code !== 'string' || !code) return code;
  const key = crypto.createHash('sha1').update(code).digest('hex');
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const val = stripJsComments(code);
  if (cache.size >= CACHE_MAX) cache.clear();
  cache.set(key, val);
  return val;
}


const NON_JS_TYPE = /^(application\/(ld\+json|json)|text\/(template|plain|html)|importmap)$/i;


function stripScriptsInHtml(htmlStr) {
  if (typeof htmlStr !== 'string' || htmlStr.indexOf('<script') === -1) return htmlStr;
  return htmlStr.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (m, attr, body) => {
    const t = /type\s*=\s*["']?([^"'\s>]+)/i.exec(attr);
    if (t && NON_JS_TYPE.test(t[1])) return m;
    if (!body || body.indexOf('//') === -1 && body.indexOf('/*') === -1) return m;
    return `<script${attr}>${stripCached(body)}</script>`;
  });
}

module.exports = { stripJsComments, stripScriptsInHtml };
