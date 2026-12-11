'use strict';

const crypto = require('crypto');
const { execFileSync } = require('child_process');

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const dk = crypto.scryptSync(String(pw), salt, SCRYPT.keylen, {
    N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p,
    maxmem: 128 * SCRYPT.N * SCRYPT.r * 2,
  });
  return {
    hash: ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), dk.toString('base64')].join('$'),
    algo: 'scrypt',
  };
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) {
    crypto.timingSafeEqual(ba, ba);
    return false;
  }
  return crypto.timingSafeEqual(ba, bb);
}

function verifyScrypt(pw, stored) {
  const parts = String(stored).split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, saltB64, hashB64] = parts;
  try {
    const dk = crypto.scryptSync(String(pw), Buffer.from(saltB64, 'base64'),
      Buffer.from(hashB64, 'base64').length,
      { N: Number(N), r: Number(r), p: Number(p), maxmem: 128 * Number(N) * Number(r) * 2 });
    return safeEqual(dk.toString('base64'), hashB64);
  } catch (e) {
    return false;
  }
}

let phpBinCache;
function phpBin() {
  if (phpBinCache !== undefined) return phpBinCache;
  phpBinCache = null;
  if (process.env.PHP_BIN) {
    phpBinCache = process.env.PHP_BIN;
    return phpBinCache;
  }
  for (const p of ['/usr/bin/php', '/usr/local/bin/php', '/www/server/php/83/bin/php']) {
    try {
      require('fs').accessSync(p, require('fs').constants.X_OK);
      phpBinCache = p;
      break;
    } catch (e) { /* 继续找 */ }
  }
  return phpBinCache;
}

function verifyBcryptWithPhp(pw, stored) {
  const bin = phpBin();
  if (!bin) return 'unavailable';
  const code = '$h=getenv("BC_H");$p=stream_get_contents(STDIN);'
    + 'echo (is_string($h)&&$h!==""&&password_verify($p,$h))?"ok":"bad";';
  try {
    const out = execFileSync(bin, ['-d', 'display_errors=0', '-r', code], {
      input: String(pw),
      env: { ...process.env, BC_H: String(stored) },
      timeout: 8000,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    return out.trim() === 'ok' ? 'ok' : 'bad';
  } catch (e) {
    return 'unavailable';
  }
}

function verifyPassword(pw, stored, algo) {
  if (!stored) return { ok: false, needUpgrade: false, reason: 'no_hash' };

  if (String(stored).startsWith('scrypt$')) {
    return { ok: verifyScrypt(pw, stored), needUpgrade: false };
  }
  if (/^\$2[aby]\$/.test(String(stored))) {
    const r = verifyBcryptWithPhp(pw, stored);
    if (r === 'ok') return { ok: true, needUpgrade: true };     // 验过了，顺手升级
    if (r === 'bad') return { ok: false, needUpgrade: false };
    return { ok: false, needUpgrade: false, reason: 'bcrypt_unavailable' };
  }
  return { ok: verifyScrypt(pw, stored), needUpgrade: false };
}

function checkStrength(pw) {
  const s = String(pw == null ? '' : pw);
  if (s.length < 8) return '密码至少 8 位';
  if (s.length > 128) return '密码太长了（最多 128 位）';
  if (/^[0-9]+$/.test(s)) return '不要用纯数字做密码';
  if (/^(.)\1+$/.test(s)) return '不要用重复字符做密码';
  return null;
}

module.exports = { hashPassword, verifyPassword, checkStrength, phpBin, PHP_AVAILABLE: () => !!phpBin() };
