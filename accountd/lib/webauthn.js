'use strict';

const crypto = require('crypto');

const b64u = buf => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

function cborDecode(buf, offset) {
  let i = offset || 0;
  const head = () => {
    const b = buf[i++];
    const major = b >> 5;
    const add = b & 0x1f;
    let len = add;
    if (add === 24) { len = buf[i++]; }
    else if (add === 25) { len = buf.readUInt16BE(i); i += 2; }
    else if (add === 26) { len = buf.readUInt32BE(i); i += 4; }
    else if (add === 27) {
      const hi = buf.readUInt32BE(i), lo = buf.readUInt32BE(i + 4); i += 8;
      len = hi * 4294967296 + lo;
    }
    return { major, len };
  };
  const one = () => {
    const { major, len } = head();
    if (major === 0) return len;
    if (major === 1) return -1 - len;
    if (major === 2) { const v = buf.slice(i, i + len); i += len; return v; }
    if (major === 3) { const v = buf.slice(i, i + len).toString('utf8'); i += len; return v; }
    if (major === 4) { const a = []; for (let k = 0; k < len; k++) a.push(one()); return a; }
    if (major === 5) { const m = {}; for (let k = 0; k < len; k++) { const kk = one(); m[kk] = one(); } return m; }
    if (major === 6) return one();
    if (major === 7) {
      if (len === 20) return false;
      if (len === 21) return true;
      if (len === 22) return null;
      return undefined;
    }
    throw new Error('cbor_unsupported');
  };
  const val = one();
  return { value: val, next: i };
}

function parseAuthData(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 37) throw new Error('authdata_short');
  const rpIdHash = buf.slice(0, 32);
  const flags = buf[32];
  const signCount = buf.readUInt32BE(33);
  const out = {
    rpIdHash, flags, signCount,
    up: !!(flags & 0x01), uv: !!(flags & 0x04),
    at: !!(flags & 0x40), ed: !!(flags & 0x80),
    credId: null, coseKey: null,
  };
  if (out.at) {
    let i = 37;
    const aaguid = buf.slice(i, i + 16); i += 16;
    const credLen = buf.readUInt16BE(i); i += 2;
    out.aaguid = b64u(aaguid);
    out.credId = buf.slice(i, i + credLen); i += credLen;
    const { value } = cborDecode(buf, i);
    out.coseKey = value;
  }
  return out;
}

function coseToJwk(cose) {
  if (!cose || typeof cose !== 'object') throw new Error('cose_missing');
  const kty = cose[1];
  const alg = cose[3];
  if (kty === 2) {
    const crv = cose[-1];
    const crvName = crv === 1 ? 'P-256' : crv === 2 ? 'P-384' : crv === 3 ? 'P-521' : null;
    if (!crvName) throw new Error('cose_crv_unsupported');
    return { kty: 'EC', crv: crvName, x: b64u(cose[-2]), y: b64u(cose[-3]), _alg: alg };
  }
  if (kty === 3) {
    return { kty: 'RSA', n: b64u(cose[-1]), e: b64u(cose[-2]), _alg: alg };
  }
  throw new Error('cose_kty_unsupported');
}

function algInfo(alg) {
  if (alg === -7) return { hash: 'sha256', dsaEncoding: 'ieee-p1363' };
  if (alg === -35) return { hash: 'sha384', dsaEncoding: 'ieee-p1363' };
  if (alg === -36) return { hash: 'sha512', dsaEncoding: 'ieee-p1363' };
  if (alg === -257) return { hash: 'sha256', dsaEncoding: null };
  if (alg === -258) return { hash: 'sha384', dsaEncoding: null };
  if (alg === -259) return { hash: 'sha512', dsaEncoding: null };
  return null;
}

function verifyAssertion({ pubKeyJwk, authenticatorData, clientDataJSON, signature }) {
  const jwk = { kty: pubKeyJwk.kty, crv: pubKeyJwk.crv, x: pubKeyJwk.x, y: pubKeyJwk.y, n: pubKeyJwk.n, e: pubKeyJwk.e };
  Object.keys(jwk).forEach(k => { if (jwk[k] == null) delete jwk[k]; });
  const info = algInfo(pubKeyJwk._alg);
  if (!info) throw new Error('alg_unsupported');
  const key = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  const clientHash = crypto.createHash('sha256').update(clientDataJSON).digest();
  const signed = Buffer.concat([authenticatorData, clientHash]);
  const opts = info.dsaEncoding
    ? { key, dsaEncoding: info.dsaEncoding }
    : { key };
  return crypto.verify(info.hash, signed, opts, signature);
}

function parseRegistration(body, { expectedChallenge, expectedOrigin, rpId }) {
  const att = cborDecode(Buffer.from(body.attestationObject, 'base64url')).value;
  if (!att || !att.authData) throw new Error('attestation_invalid');
  const auth = parseAuthData(Buffer.from(att.authData));
  if (!auth.at || !auth.credId) throw new Error('attested_data_missing');
  if (!auth.up) throw new Error('user_presence_missing');

  const clientData = JSON.parse(Buffer.from(body.clientDataJSON, 'base64url').toString('utf8'));
  if (clientData.type !== 'webauthn.create') throw new Error('clientdata_type');
  if (clientData.challenge !== expectedChallenge) throw new Error('challenge_mismatch');
  if (expectedOrigin && clientData.origin !== expectedOrigin) throw new Error('origin_mismatch');

  const expectRp = crypto.createHash('sha256').update(rpId).digest();
  if (!auth.rpIdHash.equals(expectRp)) throw new Error('rpId_mismatch');

  const jwk = coseToJwk(auth.coseKey);
  return {
    credId: b64u(auth.credId),
    pubKey: jwk,
    signCount: auth.signCount,
    aaguid: auth.aaguid,
  };
}

function verifyAuthentication(body, { expectedChallenge, expectedOrigin, rpId, pubKey, credId, lastSignCount }) {
  const clientData = JSON.parse(Buffer.from(body.clientDataJSON, 'base64url').toString('utf8'));
  if (clientData.type !== 'webauthn.get') throw new Error('clientdata_type');
  if (clientData.challenge !== expectedChallenge) throw new Error('challenge_mismatch');
  if (expectedOrigin && clientData.origin !== expectedOrigin) throw new Error('origin_mismatch');

  const authBuf = Buffer.from(body.authenticatorData, 'base64url');
  const auth = parseAuthData(authBuf);
  const expectRp = crypto.createHash('sha256').update(rpId).digest();
  if (!auth.rpIdHash.equals(expectRp)) throw new Error('rpId_mismatch');
  if (!auth.up) throw new Error('user_presence_missing');

  if (credId && body.id && body.id !== credId) throw new Error('credid_mismatch');

  const ok = verifyAssertion({
    pubKeyJwk: pubKey,
    authenticatorData: authBuf,
    clientDataJSON: Buffer.from(body.clientDataJSON, 'base64url'),
    signature: Buffer.from(body.signature, 'base64url'),
  });
  if (!ok) throw new Error('signature_invalid');

  if (lastSignCount > 0 && auth.signCount > 0 && auth.signCount <= lastSignCount) {
    throw new Error('signcount_not_increasing');
  }
  return { signCount: auth.signCount, uv: auth.uv };
}

module.exports = {
  b64u, unb64u, cborDecode, parseAuthData, coseToJwk,
  parseRegistration, verifyAuthentication,
};
