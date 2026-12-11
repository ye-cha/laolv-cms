'use strict';

const http = require('http');

const BASE = String(process.env.INSTALLER_URL || 'http://installer:8099').replace(/\/$/, '');
const KEY = String(process.env.CHANNEL_ADMIN_KEY || '');

function req(pathname, method, payload, timeoutMs) {
  return new Promise(resolve => {
    if (!KEY) return resolve({ ok: false, off: true, err: '没有 CHANNEL_ADMIN_KEY' });
    let u;
    try { u = new URL(BASE + pathname); } catch (e) { return resolve({ ok: false, off: true, err: 'INSTALLER_URL 不对' }); }
    const body = payload ? Buffer.from(JSON.stringify(payload)) : null;
    let done = false;
    const finish = v => { if (!done) { done = true; resolve(v); } };
    let r;
    try {
      r = http.request({
        method: method || 'GET',
        hostname: u.hostname,
        port: u.port || 80,
        path: u.pathname + u.search,
        timeout: Number(timeoutMs) || 1500,
        headers: Object.assign({ 'x-laolv-key': KEY, accept: 'application/json' },
          body ? { 'content-type': 'application/json', 'content-length': body.length } : {}),
      }, res => {
        let b = '';
        res.setEncoding('utf8');
        res.on('data', d => { b += d; if (b.length > 512 * 1024) { try { r.destroy(); } catch (e) {} finish({ ok: false, err: '响应太大' }); } });
        res.on('end', () => {
          let j = null;
          try { j = JSON.parse(b); } catch (e) { return finish({ ok: false, err: '返回不是 JSON' }); }
          if (res.statusCode >= 400) return finish({ ok: false, err: (j && j.err) || ('HTTP ' + res.statusCode), data: j });
          finish({ ok: true, data: j });
        });
      });
    } catch (e) { return finish({ ok: false, err: String(e && e.message) }); }
    r.on('timeout', () => { try { r.destroy(); } catch (e) {} finish({ ok: false, off: true, err: '安装器没响应' }); });
    r.on('error', e => finish({ ok: false, off: true, err: String(e && e.message) }));
    if (body) r.write(body);
    r.end();
  });
}

async function online() {
  const r = await req('/health', 'GET', null, 1200);
  if (!r.ok) return { online: false, err: r.err };
  return { online: true, version: (r.data && r.data.version) || '', busy: !!(r.data && r.data.busy) };
}

async function state() {
  const h = await online();
  if (!h.online) return { online: false, err: h.err, installed: [], catalog: { channels: {} } };
  const r = await req('/channels', 'GET', null, 4000);
  if (!r.ok) return { online: false, err: r.err, installed: [], catalog: { channels: {} } };
  return {
    online: true,
    version: h.version,
    busy: h.busy,
    installed: (r.data && r.data.installed) || [],
    catalog: (r.data && r.data.catalog) || { channels: {} },
  };
}

async function install(key) {
  const r = await req('/install', 'POST', { key }, 10000);
  if (!r.ok) return { ok: false, err: r.err };
  return { ok: true, id: r.data && r.data.id };
}

async function job(id) {
  const r = await req('/jobs/' + encodeURIComponent(id), 'GET', null, 4000);
  if (!r.ok) return { ok: false, err: r.err };
  return { ok: true, data: r.data };
}

module.exports = { online, state, install, job, BASE };
