'use strict';

const crypto = require('crypto');
const WA = require('./webauthn');

// Passkey 的 RP_ID / 允许源全部从本站的 PUBLIC_ORIGIN 推，不再写死作者域名
// （写死的话，别人把站装到自己域名上，一开 DEVICE_AUTH 就必然 origin_mismatch）。
const PUBLIC_ORIGIN = String(process.env.PUBLIC_ORIGIN || '').trim();
const hostOf = (u) => { try { return new URL(u).hostname || ''; } catch (e) { return ''; } };
const isIp = (h) => /^[\d.]+$/.test(h) || h.includes(':');

const RP_ID = String(process.env.WEBAUTHN_RP_ID || '').trim() || (() => {
  const h = hostOf(PUBLIC_ORIGIN);
  return (h && !isIp(h) && h !== 'localhost') ? h : 'localhost';
})();
const RP_NAME = String(process.env.WEBAUTHN_RP_NAME || '').trim() || RP_ID;

const ORIGINS = (String(process.env.WEBAUTHN_ORIGINS || '').trim()
  || PUBLIC_ORIGIN
  || 'http://localhost:8081')
  .split(',').map(s => s.trim().replace(/\/+$/, '')).filter(Boolean);

const CHALLENGE_TTL = 300;
const VERIFIED_TTL = 300;
const now = () => Math.floor(Date.now() / 1000);

const verified = new Map();

function sweep() {
  const t = now();
  for (const [k, v] of verified) if (v.until < t) verified.delete(k);
}

function newChallenge(db, userId, purpose) {
  const id = crypto.randomBytes(16).toString('hex');
  const data = WA.b64u(crypto.randomBytes(32));
  db.prepare('INSERT INTO device_challenges (id,user_id,purpose,data,created_at,used_at) VALUES (?,?,?,?,?,0)')
    .run(id, userId, purpose, data, now());
  db.prepare('DELETE FROM device_challenges WHERE created_at < ?').run(now() - 3600);
  return { id, data };
}

function takeChallenge(db, id, userId, purpose) {
  const t = now();
  const c = db.prepare('SELECT * FROM device_challenges WHERE id=? AND user_id=?').get(id, userId);
  if (!c || c.used_at || t - c.created_at > CHALLENGE_TTL) return null;
  if (c.purpose !== purpose) return null;
  db.prepare('UPDATE device_challenges SET used_at=? WHERE id=?').run(t, id);
  return c;
}

function listDevices(db, userId) {
  return db.prepare(`SELECT id,label,kind,level,created_at,last_used_at,last_ip,revoked_at
    FROM devices WHERE user_id=? ORDER BY revoked_at, created_at DESC`).all(userId);
}

function activeDevices(db, userId) {
  return db.prepare('SELECT * FROM devices WHERE user_id=? AND revoked_at=0 ORDER BY level DESC').all(userId);
}

function deviceAllows(db, userId, level) {
  return activeDevices(db, userId).some(d => d.level >= level);
}

function register(db, user, body) {
  const ch = takeChallenge(db, body.challengeId, user.id, 'register');
  if (!ch) throw new Error('challenge_expired');

  const r = WA.parseRegistration(
    { attestationObject: body.attestationObject, clientDataJSON: body.clientDataJSON },
    { expectedChallenge: ch.data, expectedOrigin: null, rpId: RP_ID }
  );
  const clientData = JSON.parse(Buffer.from(body.clientDataJSON, 'base64url').toString('utf8'));
  if (!ORIGINS.includes(clientData.origin)) throw new Error('origin_mismatch');

  const dup = db.prepare('SELECT id FROM devices WHERE cred_id=?').get(r.credId);
  if (dup) throw new Error('credential_exists');

  const id = crypto.randomBytes(16).toString('hex');
  const level = Number(body.level) === 2 ? 2 : 3;
  db.prepare(`INSERT INTO devices (id,user_id,label,kind,cred_id,pub_key,sign_count,level,created_at,last_used_at)
    VALUES (?,?,?,'webauthn',?,?,?,?,?,0)`)
    .run(id, user.id, String(body.label || '').slice(0, 60), r.credId,
      JSON.stringify(r.pubKey), r.signCount, level, now());
  return { id, credId: r.credId };
}

function verify(db, user, sessionToken, body) {
  const purpose = 'action:' + String(body.action || '');
  const ch = takeChallenge(db, body.challengeId, user.id, purpose);
  if (!ch) throw new Error('challenge_expired');

  const credId = String(body.credId || body.id || '');
  const dev = db.prepare('SELECT * FROM devices WHERE user_id=? AND cred_id=? AND revoked_at=0')
    .get(user.id, credId);
  if (!dev) throw new Error('device_not_found');

  const r = WA.verifyAuthentication(
    { clientDataJSON: body.clientDataJSON, authenticatorData: body.authenticatorData, signature: body.signature, id: credId },
    {
      expectedChallenge: ch.data, expectedOrigin: null, rpId: RP_ID,
      pubKey: JSON.parse(dev.pub_key), credId: dev.cred_id, lastSignCount: dev.sign_count,
    }
  );
  const clientData = JSON.parse(Buffer.from(body.clientDataJSON, 'base64url').toString('utf8'));
  if (!ORIGINS.includes(clientData.origin)) throw new Error('origin_mismatch');

  const t = now();
  db.prepare('UPDATE devices SET sign_count=?, last_used_at=?, last_ip=? WHERE id=?')
    .run(r.signCount, t, String(body.ip || '').slice(0, 60), dev.id);

  sweep();
  verified.set(sessionToken, { until: t + VERIFIED_TTL, level: dev.level, deviceId: dev.id });
  return { deviceId: dev.id, level: dev.level, until: t + VERIFIED_TTL };
}

function verifyState(sessionToken) {
  sweep();
  const v = verified.get(sessionToken);
  if (!v) return null;
  if (v.until < now()) { verified.delete(sessionToken); return null; }
  return { level: v.level, deviceId: v.deviceId, until: v.until, remain: v.until - now() };
}

function revoke(db, userId, deviceId) {
  const d = db.prepare('SELECT id FROM devices WHERE id=? AND user_id=? AND revoked_at=0').get(deviceId, userId);
  if (!d) return false;
  db.prepare('UPDATE devices SET revoked_at=? WHERE id=?').run(now(), deviceId);
  return true;
}

function check(db, user, sessionToken, level) {
  if (level <= 1) return { ok: true };
  const devices = activeDevices(db, user.id);
  if (!devices.length) return { ok: false, need: 'register', level };

  if (level === 2) {
    if (devices.some(d => d.level >= 2)) return { ok: true, deviceId: devices[0].id };
    return { ok: false, need: 'upgrade', level };
  }

  const v = verifyState(sessionToken);
  if (v && v.level >= level) {
    const d = db.prepare('SELECT id FROM devices WHERE id=? AND revoked_at=0').get(v.deviceId);
    if (d) return { ok: true, deviceId: v.deviceId, until: v.until };
  }
  if (!devices.some(d => d.level >= level)) return { ok: false, need: 'upgrade', level };
  return { ok: false, need: 'verify', level };
}

module.exports = {
  RP_ID, RP_NAME, ORIGINS, VERIFIED_TTL,
  newChallenge, takeChallenge, listDevices, activeDevices, deviceAllows,
  register, verify, verifyState, revoke, check,
};
