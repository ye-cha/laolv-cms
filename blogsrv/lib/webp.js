
'use strict';


const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const BIN_CWEBP = String(process.env.CWEBP_BIN || 'cwebp').trim();
const BIN_GIF2WEBP = String(process.env.GIF2WEBP_BIN || 'gif2webp').trim();
const QUALITY = clampNum(Number(process.env.WEBP_QUALITY) || 82, 1, 100);
const TIMEOUT = Math.max(5000, Number(process.env.WEBP_TIMEOUT_MS) || 25000);

const CONCURRENCY = Math.max(1, Number(process.env.WEBP_CONCURRENCY) || 2);

function clampNum(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }


const SRC = new Set(['png', 'jpg', 'jpeg', 'gif']);
const ALREADY = 'webp';


let _probe = null;
function probe() {
  if (_probe) return _probe;
  _probe = { webp: null, gif: null };
  for (const k of ['webp', 'gif']) {
    const bin = k === 'webp' ? BIN_CWEBP : BIN_GIF2WEBP;
    const r = spawnSyncShort(bin, ['-version']);
    _probe[k] = r ? { bin, ok: true, ver: (r || '').split('\n')[0] } : { bin, ok: false };
  }
  return _probe;
}


function spawnSyncShort(bin, args) {
  try {
    const { spawnSync } = require('child_process');
    const r = spawnSync(bin, args, { timeout: 4000, encoding: 'utf8' });
    if (r.error || r.status !== 0) return null;
    return String(r.stdout || r.stderr || '').trim();
  } catch (e) {
    return null;
  }
}


let active = 0;
const waiting = [];
function takeSlot() {
  if (active < CONCURRENCY) { active++; return Promise.resolve(); }
  return new Promise((res) => waiting.push(res));
}
function freeSlot() {
  const next = waiting.shift();
  if (next) return next();          
  active--;
}


function runEncode(bin, args) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      return resolve({ ok: false, why: 'spawn:' + (e && e.message) });
    }
    const err = [];
    let finished = false, killed = false;
    const timer = setTimeout(() => {
      killed = true;
      try { child.kill('SIGKILL'); } catch (e) {  }
    }, TIMEOUT);

    child.stderr.on('data', (d) => { if (err.length < 40) err.push(d); });
    child.stdout.on('data', () => {});            
    child.on('error', (e) => {
      if (finished) return;
      finished = true; clearTimeout(timer);
      resolve({ ok: false, why: 'spawn:' + (e && (e.code || e.message)) });
    });
    child.on('close', (code) => {
      if (finished) return;
      finished = true; clearTimeout(timer);
      if (killed) return resolve({ ok: false, why: 'timeout ' + TIMEOUT + 'ms' });
      if (code !== 0) {
        const msg = Buffer.concat(err).toString('utf8').replace(/\s+/g, ' ').trim().slice(0, 160);
        return resolve({ ok: false, why: 'exit' + code + (msg ? ' ' + msg : '') });
      }
      resolve({ ok: true });
    });
  });
}


async function toWebp(buf, ext) {
  const src = String(ext || '').toLowerCase().replace(/^\./, '');
  const before = buf ? buf.length : 0;

  if (!buf || !buf.length) return { buf, ext: src, converted: false, before, after: before, why: 'empty' };
  if (src === ALREADY) return { buf, ext: 'webp', converted: false, before, after: before, why: 'already-webp' };
  if (!SRC.has(src)) return { buf, ext: src, converted: false, before, after: before, why: 'not-convertible' };

  const p = probe();
  const isGif = (src === 'gif');
  const tool = isGif ? p.gif : p.webp;
  if (!tool.ok) {
    
    return {
      buf, ext: src, converted: false, before, after: before,
      why: 'no-binary:' + tool.bin,
    };
  }

  await takeSlot();
  const tag = process.pid.toString(36) + '-' + crypto.randomBytes(5).toString('hex');
  const inPath = path.join(os.tmpdir(), 'lvcms-in-' + tag + '.' + (src === 'jpeg' ? 'jpg' : src));
  const outPath = path.join(os.tmpdir(), 'lvcms-out-' + tag + '.webp');
  let res;
  try {
    fs.writeFileSync(inPath, buf);
    const q = String(QUALITY);
    
    const args = isGif
      ? ['-quiet', '-q', q, '-m', '4', '-mt', inPath, '-o', outPath]
      : ['-quiet', '-q', q, '-m', '4', '-metadata', 'all', '-mt', inPath, '-o', outPath];
    const r = await runEncode(tool.bin, args);
    if (!r.ok) {
      res = { buf, ext: src, converted: false, before, after: before, why: r.why };
    } else {
      let out = null;
      try { out = fs.readFileSync(outPath); } catch (e) { out = null; }
      
      if (!out || out.length < 16
          || out.slice(0, 4).toString('latin1') !== 'RIFF'
          || out.slice(8, 12).toString('latin1') !== 'WEBP') {
        res = { buf, ext: src, converted: false, before, after: before, why: 'bad-output' };
      } else {
        res = { buf: out, ext: 'webp', converted: true, before, after: out.length, why: '' };
      }
    }
  } catch (e) {
    res = { buf, ext: src, converted: false, before, after: before, why: 'io:' + (e && e.message) };
  } finally {
    freeSlot();
    try { fs.unlinkSync(inPath); } catch (e) {  }
    try { fs.unlinkSync(outPath); } catch (e) {  }
  }
  return res;
}


function noteIfFailed(r, ctx) {
  if (!r || r.converted || r.why === 'already-webp' || r.why === 'empty') return;
  if (r.why === 'not-convertible') return;      
  console.error('[webp] 没能转成 webp（按原格式存了）' + (ctx ? ' ' + ctx : '') + '：' + r.why);
}

module.exports = { toWebp, probe, noteIfFailed, QUALITY, CONCURRENCY, SRC };
