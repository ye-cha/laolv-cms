'use strict';
const fs = require('fs');
const path = require('path');

const BUILD_ID = (function () {
  const t = Date.now().toString(36);
  try {
    const st = fs.statSync(path.join(__dirname, '..', 'public', 'admin.js'));
    return t + '-' + Math.floor(st.mtimeMs).toString(36);
  } catch (e) { return t; }
})();

function asset(p) {
  const s = String(p || '');
  return s + (s.includes('?') ? '&' : '?') + 'v=' + BUILD_ID;
}

module.exports = { BUILD_ID, asset };
