'use strict';

const fs = require('fs');
const path = require('path');

const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function dataDir() {
  return path.dirname(String(process.env.CONTENT_DB || path.join(__dirname, '..', '..', 'data', 'content.db')));
}

function sizeOf(p) {
  try {
    const st = fs.statSync(p);
    if (!st.isFile()) return 0;
    return st.size;
  } catch (e) { return 0; }
}

function human(n) {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return (v >= 10 ? Math.round(v) : v.toFixed(1)) + ' ' + u[i];
}

function lastBackup(dir) {
  const b = path.join(dir, 'backups');
  let names = [];
  try { names = fs.readdirSync(b).filter(n => !n.startsWith('.')); } catch (e) { return null; }
  if (!names.length) return null;
  names.sort();
  const newest = names[names.length - 1];
  let mtime = 0;
  try { mtime = fs.statSync(path.join(b, newest)).mtimeMs; } catch (e) {}
  return { name: newest, n: names.length, mtime };
}

function diskFree(dir) {
  try {
    const s = fs.statfsSync(dir);
    return { free: s.bavail * s.bsize, total: s.blocks * s.bsize };
  } catch (e) { return null; }
}

function ago(ms) {
  if (!ms) return '—';
  const d = Math.floor((Date.now() - ms) / 1000);
  if (d < 60) return '刚刚';
  if (d < 3600) return Math.floor(d / 60) + ' 分钟前';
  if (d < 86400) return Math.floor(d / 3600) + ' 小时前';
  return Math.floor(d / 86400) + ' 天前';
}

function admin() {
  const dir = dataDir();
  const db = sizeOf(path.join(dir, 'content.db'));
  let uploads = 0;
  try {
    for (const n of fs.readdirSync(path.join(dir, 'uploads'))) {
      if (/\.webp$/i.test(n)) uploads++;
    }
  } catch (e) {  }
  const bk = lastBackup(dir);
  const dk = diskFree(dir);

  const row = (k, v) => `<dt>${esc(k)}</dt><dd>${v}</dd>`;

  return `<dl class="adl">
    ${row('本站库', human(db))}
    ${row('最近备份', bk ? `${human(sizeOf(path.join(dir, 'backups', bk.name)))} · ${esc(ago(bk.mtime))}` + `<span class="amuted"> · 共 ${bk.n} 份</span>` : '<span class="amuted">还没有备份</span>')}
    ${row('磁盘剩余', dk ? `${human(dk.free)} / ${human(dk.total)}` : '读不到')}
  </dl>
  <div class="arel-bar" style="margin-top:12px">
    <a class="abtn abtn-sm" href="/admin/backup">备份与恢复</a>
    <a class="abtn abtn-sm" href="/admin/export">导出数据</a>
    <a class="abtn abtn-sm" href="/admin/modules">模块管理</a>
  </div>
  <p class="amuted asmall" style="margin:10px 0 0;line-height:1.75">
    这里只报本站自己的库。论坛 / 统计是独立进程、各自的库，容量在各自后台看。
  </p>`;
}

module.exports = { admin };
