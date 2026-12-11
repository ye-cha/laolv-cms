'use strict';


const { stripScriptsInHtml } = require('./js-strip');


const COMMENT_KEEP_RE =
  /(<pre\b[^>]*>[\s\S]*?<\/pre>|<code\b[^>]*>[\s\S]*?<\/code>|<textarea\b[^>]*>[\s\S]*?<\/textarea>|<script\b[^>]*>[\s\S]*?<\/script>)|<!--[\s\S]*?-->/gi;


function stripCssComments(css) {
  if (typeof css !== 'string' || css.indexOf('/*') === -1) return css;
  let out = '', quote = null;
  for (let i = 0; i < css.length; i++) {
    const c = css[i], d = css[i + 1];
    if (quote) {
      out += c;
      if (c === '\\') { if (d !== undefined) { out += d; i++; } continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") { quote = c; out += c; continue; }
    if (c === '/' && d === '*') {
      const end = css.indexOf('*/', i + 2);
      i = end < 0 ? css.length : end + 1;
      out += ' ';
      continue;
    }
    out += c;
  }
  return out;
}

const STYLE_RE = /<style\b([^>]*)>([\s\S]*?)<\/style>/gi;


function stripComments(s) {
  
  if (typeof s !== 'string'
    || (s.indexOf('<!--') === -1 && s.indexOf('<style') === -1 && s.indexOf('<script') === -1)) return s;

  let out = s;

  
  if (out.indexOf('<style') !== -1) {
    out = out.replace(STYLE_RE, (m, attr, css) => `<style${attr}>${stripCssComments(css)}</style>`);
  }

  
  if (out.indexOf('<!--') !== -1) {
    out = out.replace(COMMENT_KEEP_RE, (m, keep) => (keep === undefined ? '' : keep));
  }

  
  if (out.indexOf('<script') !== -1) {
    out = stripScriptsInHtml(out);
  }

  return out;
}

module.exports = { stripComments, stripCssComments };
