'use strict';
/**
 * WebAuthn 服务端验签自测：用一个"软件认证器"跑完整两条路径。
 *
 *   node accountd/test/device-auth.test.js
 *
 * 为什么必须自己造一个认证器：真浏览器只在 https + 真实域下工作，
 * 而验签错一个字节（rpIdHash 的位置、签名的拼接顺序、ES256 的 DER/raw）
 * 会**静默返回 false** —— 表现是"按了指纹但没反应"，最难查的一类。
 * 这里把字节布局钉死，浏览器端只负责发同样的东西。
 */

const crypto = require('crypto');
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');

const WA = require('../lib/webauthn');
const DEV = require('../lib/devices');

// ── 最小的 CBOR 编码器（只为造 attestationObject）──
function cborEnc(v) {
  const head = (major, len) => {
    if (len < 24) return Buffer.from([(major << 5) | len]);
    if (len < 256) return Buffer.from([(major << 5) | 24, len]);
    if (len < 65536) { const b = Buffer.alloc(3); b[0] = (major << 5) | 25; b.writeUInt16BE(len, 1); return b; }
    const b = Buffer.alloc(5); b[0] = (major << 5) | 26; b.writeUInt32BE(len, 1); return b;
  };
  if (typeof v === 'number') {
    return v >= 0 ? head(0, v) : head(1, -1 - v);
  }
  if (typeof v === 'boolean') return Buffer.from([0xf4 | (v ? 1 : 0)]);
  if (v === null) return Buffer.from([0xf6]);
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (typeof v === 'string') { const b = Buffer.from(v, 'utf8'); return Buffer.concat([head(3, b.length), b]); }
  if (Array.isArray(v)) return Buffer.concat([head(4, v.length), ...v.map(cborEnc)]);
  if (v && typeof v === 'object') {
    const parts = [];
    for (const [k, val] of Object.entries(v)) {
      parts.push(cborEnc(isNaN(Number(k)) ? k : Number(k)), cborEnc(val));
    }
    return Buffer.concat([head(5, parts.length / 2), ...parts]);
  }
  throw new Error('cbor_enc_unsupported');
}

const RP_ID = DEV.RP_ID;
const ORIGIN = 'https://laolv.org';
const b64u = WA.b64u;

/** 软件认证器：持有一对 EC P-256 密钥 */
function makeAuthenticator() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const credId = crypto.randomBytes(32);
  // COSE_Key: {1:kty=2(EC2), 3:alg=-7(ES256), -1:crv=1(P-256), -2:x, -3:y}
  // 负数键在对象字面量里必须写成字符串，cborEnc 会把能转成数字的键转回去
  const cose = {
    1: 2,
    3: -7,
    '-1': 1,
    '-2': Buffer.from(jwk.x, 'base64url'),
    '-3': Buffer.from(jwk.y, 'base64url'),
  };
  return { privateKey, publicKey, credId, cose, signCount: 0 };
}

function rpIdHash() { return crypto.createHash('sha256').update(RP_ID).digest(); }

function makeAuthData(au, { at }) {
  const flags = Buffer.from([0x01 | 0x04 | (at ? 0x40 : 0x00)]);   // UP + UV (+ AT)
  const counter = Buffer.alloc(4); counter.writeUInt32BE(au.signCount);
  const parts = [rpIdHash(), flags, counter];
  if (at) {
    parts.push(Buffer.alloc(16));                                   // aaguid
    const len = Buffer.alloc(2); len.writeUInt16BE(au.credId.length);
    parts.push(len, au.credId, cborEnc(au.cose));
  }
  return Buffer.concat(parts);
}

function registrationResponse(au, challengeB64u) {
  const clientDataJSON = Buffer.from(JSON.stringify({
    type: 'webauthn.create', challenge: challengeB64u, origin: ORIGIN, crossOrigin: false,
  }), 'utf8');
  const attestationObject = cborEnc({
    fmt: 'none',
    attStmt: {},
    authData: makeAuthData(au, { at: true }),
  });
  return {
    clientDataJSON: clientDataJSON.toString('base64url'),
    attestationObject: attestationObject.toString('base64url'),
  };
}

function assertionResponse(au, challengeB64u) {
  au.signCount += 1;
  const clientDataJSON = Buffer.from(JSON.stringify({
    type: 'webauthn.get', challenge: challengeB64u, origin: ORIGIN, crossOrigin: false,
  }), 'utf8');
  const authData = makeAuthData(au, { at: false });
  const signed = Buffer.concat([authData, crypto.createHash('sha256').update(clientDataJSON).digest()]);
  const sig = crypto.sign('sha256', signed, { key: au.privateKey, dsaEncoding: 'ieee-p1363' });
  return {
    id: au.credId.toString('base64url'),
    clientDataJSON: clientDataJSON.toString('base64url'),
    authenticatorData: authData.toString('base64url'),
    signature: sig.toString('base64url'),
  };
}

// ── 测试 ──
let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  ' + JSON.stringify(extra) : '')); }
}

function main() {
  // 临时库
  const tmp = path.join(os.tmpdir(), 'laolv-dev-test-' + Date.now() + '.db');
  process.env.DB_FILE = tmp;
  delete require.cache[require.resolve('../lib/db')];
  const { openDb } = require('../lib/db');
  const db = openDb(tmp);

  // devices.user_id 有外键指向 users，测试账号必须先真的存在
  db.prepare("INSERT INTO users (id,username,pw_hash,role) VALUES (77,'tester','x','user')").run();
  db.prepare("INSERT INTO users (id,username,pw_hash,role) VALUES (88,'nodev','x','user')").run();

  console.log('\n── 1. CBOR 解析');
  {
    const obj = { a: 1, b: 'x', c: Buffer.from([1, 2, 3]), d: [1, -1, true] };
    const back = WA.cborDecode(cborEnc(obj)).value;
    ok('往返一致', back.a === 1 && back.b === 'x' && back.d[1] === -1 && back.d[2] === true, back);
    ok('bytes 还原', Buffer.isBuffer(back.c) && back.c.equals(Buffer.from([1, 2, 3])));
  }

  console.log('\n── 2. authData 拆解');
  {
    const au = makeAuthenticator();
    const ad = WA.parseAuthData(makeAuthData(au, { at: true }));
    ok('rpIdHash 32 字节', ad.rpIdHash.length === 32);
    ok('UP/UV 标志位', ad.up === true && ad.uv === true);
    ok('认得出 AT', ad.at === true);
    ok('credId 一致', ad.credId.equals(au.credId), { got: ad.credId.length, want: au.credId.length });
    const jwk = WA.coseToJwk(ad.coseKey);
    ok('COSE → JWK EC/P-256', jwk.kty === 'EC' && jwk.crv === 'P-256' && !!jwk.x && !!jwk.y);
  }

  console.log('\n── 3. 注册（attestation）');
  const user = { id: 77, username: 'tester', nickname: '测试' };
  let devId = null;
  {
    const au = makeAuthenticator();
    const ch = DEV.newChallenge(db, user.id, 'register');
    const body = Object.assign({ challengeId: ch.id, label: '自测设备' }, registrationResponse(au, ch.data));
    try {
      const r = DEV.register(db, user, body);
      devId = r.id;
      ok('注册成功', !!r.id);
      const row = db.prepare('SELECT * FROM devices WHERE id=?').get(r.id);
      ok('库里存了公钥、没存私钥', !!row.pub_key && !/private/i.test(row.pub_key));
      ok('cred_id 一致', row.cred_id === au.credId.toString('base64url'));
      ok('默认 level=3', row.level === 3);
      ok('sign_count 落库', row.sign_count === 0);
    } catch (e) {
      ok('注册成功', false, e.message);
    }

    // 挑战一次性
    try {
      DEV.register(db, user, Object.assign({ challengeId: ch.id }, registrationResponse(au, ch.data)));
      ok('挑战不能用第二次', false);
    } catch (e) {
      ok('挑战不能用第二次', e.message === 'challenge_expired', e.message);
    }

    // 错误 origin 必须拒
    const ch2 = DEV.newChallenge(db, user.id, 'register');
    const au2 = makeAuthenticator();
    const bad = registrationResponse(au2, ch2.data);
    const cd = JSON.parse(Buffer.from(bad.clientDataJSON, 'base64url').toString());
    cd.origin = 'https://evil.example';
    bad.clientDataJSON = Buffer.from(JSON.stringify(cd)).toString('base64url');
    try {
      DEV.register(db, user, Object.assign({ challengeId: ch2.id }, bad));
      ok('伪造 origin 被拒', false);
    } catch (e) {
      ok('伪造 origin 被拒', e.message === 'origin_mismatch', e.message);
    }

    // 错的 challenge 必须拒
    const ch3 = DEV.newChallenge(db, user.id, 'register');
    try {
      DEV.register(db, user, Object.assign({ challengeId: ch3.id }, registrationResponse(makeAuthenticator(), 'WRONG-CHALLENGE')));
      ok('错 challenge 被拒', false);
    } catch (e) {
      ok('错 challenge 被拒', e.message === 'challenge_mismatch', e.message);
    }
  }

  console.log('\n── 4. 认证（assertion）');
  {
    // 用注册过的那个认证器 —— 重新造一个会签名对不上
    // 这里把注册时用的 au 拿出来（上面是块作用域，重造一份等价流程）
    const au = makeAuthenticator();
    const ch = DEV.newChallenge(db, user.id, 'register');
    const reg = DEV.register(db, user, Object.assign({ challengeId: ch.id }, registrationResponse(au, ch.data)));
    ok('准备：注册第二台设备', !!reg.id);

    const ch2 = DEV.newChallenge(db, user.id, 'action:password');
    const aresp = assertionResponse(au, ch2.data);
    try {
      const r = DEV.verify(db, user, 'tok-test-1', Object.assign({ challengeId: ch2.id, action: 'password' }, aresp));
      ok('认证通过', !!r.deviceId);
      ok('开出 5 分钟窗口', r.until > Math.floor(Date.now() / 1000));
      const st = DEV.verifyState('tok-test-1');
      ok('verifyState 有值', !!st && st.level >= 3);
    } catch (e) {
      ok('认证通过', false, e.message);
    }

    // 签过名的 challenge 不能再给别的 action 用
    const ch3 = DEV.newChallenge(db, user.id, 'action:password');
    const a3 = assertionResponse(au, ch3.data);
    try {
      DEV.verify(db, user, 'tok-test-2', Object.assign({ challengeId: ch3.id, action: 'delete_user' }, a3));
      ok('挑战绑定了操作名', false);
    } catch (e) {
      ok('挑战绑定了操作名', e.message === 'challenge_expired', e.message);
    }

    // 篡改签名必须失败
    const ch4 = DEV.newChallenge(db, user.id, 'action:password');
    const a4 = assertionResponse(au, ch4.data);
    const sigBuf = Buffer.from(a4.signature, 'base64url');
    sigBuf[0] ^= 0xff;
    a4.signature = sigBuf.toString('base64url');
    try {
      DEV.verify(db, user, 'tok-test-3', Object.assign({ challengeId: ch4.id, action: 'password' }, a4));
      ok('篡改签名被拒', false);
    } catch (e) {
      ok('篡改签名被拒', e.message === 'signature_invalid', e.message);
    }

    // 重放：signCount 不增
    const ch5 = DEV.newChallenge(db, user.id, 'action:password');
    const a5 = assertionResponse(au, ch5.data);
    try {
      DEV.verify(db, user, 'tok-test-4', Object.assign({ challengeId: ch5.id, action: 'password' }, a5));
      // 把 signCount 改回旧值再试
      const ch6 = DEV.newChallenge(db, user.id, 'action:password');
      const past = au.signCount;
      au.signCount = 0;
      const a6 = assertionResponse(au, ch6.data);
      au.signCount = past;
      try {
        DEV.verify(db, user, 'tok-test-5', Object.assign({ challengeId: ch6.id, action: 'password' }, a6));
        ok('signCount 不增被拒', false);
      } catch (e) {
        ok('signCount 不增被拒', e.message === 'signcount_not_increasing', e.message);
      }
    } catch (e) {
      ok('signCount 检查', false, e.message);
    }
  }

  console.log('\n── 5. 分级');
  {
    const u2 = { id: 88, username: 'nodev' };
    const g0 = DEV.check(db, u2, 'tok-x', 2);
    ok('无设备 → need=register', g0.ok === false && g0.need === 'register', g0);
    ok('L1 永远放行', DEV.check(db, u2, 'tok-x', 1).ok === true);
    ok('L2 有设备即过（无感）', DEV.check(db, user, 'tok-fresh', 2).ok === true);
    const g3 = DEV.check(db, user, 'tok-fresh', 3);
    ok('L3 未验证 → need=verify', g3.ok === false && g3.need === 'verify', g3);
    ok('L3 验证后 → 过', DEV.check(db, user, 'tok-test-1', 3).ok === true);
  }

  console.log('\n── 6. 吊销');
  {
    const before = DEV.activeDevices(db, user.id).length;
    ok('吊销成功', DEV.revoke(db, user.id, devId) === true);
    ok('吊销后 active 减一', DEV.activeDevices(db, user.id).length === before - 1);
    ok('不是自己的设备不能吊销', DEV.revoke(db, 999, devId) === false);
  }

  db.close();
  try { fs.unlinkSync(tmp); } catch (e) {}

  console.log(`\n${pass} 通过${fail ? ' · ' + fail + ' 失败' : ''}`);
  process.exit(fail ? 1 : 0);
}

main();
