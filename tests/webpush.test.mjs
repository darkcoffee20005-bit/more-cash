// تشفير Web Push (RFC 8291) وتوقيع VAPID (RFC 8292) بلا مكتبات.
// فُحص مرة يدوياً بمكتبة http_ece (لكاتب المعيار) — هنا جهة الاستقبال (فك التشفير) مكتوبة مستقلة حسب المعيار.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDecipheriv, createECDH, createHmac, createPublicKey, randomBytes, verify } from 'node:crypto';
import { encryptPayload, generateVapidKeys, validEndpoint, vapidHeader, createPushSender } from '../server/app/webpush.js';

const hmac = (k, d) => createHmac('sha256', k).update(d).digest();
function receive(body, uaEcdh, authSecret) {
  const salt = body.subarray(0, 16);
  const rs = body.readUInt32BE(16);
  const idlen = body[20];
  const asPublic = body.subarray(21, 21 + idlen);
  const ct = body.subarray(21 + idlen);
  const shared = uaEcdh.computeSecret(asPublic);
  const ikm = hmac(hmac(authSecret, shared), Buffer.concat([Buffer.from('WebPush: info\0'), uaEcdh.getPublicKey(), asPublic, Buffer.from([1])])).subarray(0, 32);
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
  const d = createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(ct.subarray(ct.length - 16));
  const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  assert.equal(plain.at(-1), 2, 'محدِّد آخر سجل');
  return { text: plain.subarray(0, -1).toString(), rs, idlen };
}

test('التشفير: المتصفح يفك الرسالة بمفتاحه وسرّه، وأي تلاعب يفشل', () => {
  const ua = createECDH('prime256v1'); ua.generateKeys();
  const auth = randomBytes(16);
  const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: ua.getPublicKey('base64url'), auth: auth.toString('base64url') } };
  const msg = JSON.stringify({ title: 'مقهى الزيتون', body: 'طلبك رقم 12 جاهز ☕' });
  const body = encryptPayload(sub, msg);
  const r = receive(body, ua, auth);
  assert.deepEqual([r.text, r.rs, r.idlen], [msg, 4096, 65]);
  assert.notDeepEqual(encryptPayload(sub, msg), body, 'كل رسالة بملح ومفتاح جديد');
  const bad = Buffer.from(body); bad[bad.length - 20] ^= 1;
  assert.throws(() => receive(bad, ua, auth));
  assert.throws(() => receive(body, ua, randomBytes(16)), 'سرّ ثاني ما يفك');
  assert.throws(() => encryptPayload({ ...sub, keys: { ...sub.keys, p256dh: 'AAAA' } }, msg));
});

test('VAPID: توقيع ES256 صحيح بجمهور خدمة الإشعارات، والعناوين المسموحة فقط', async () => {
  const k = generateVapidKeys();
  const h = vapidHeader('https://web.push.apple.com/QGuQyavXut', k, { now: Date.parse('2026-12-07T00:00:00Z') });
  const [, jwt, pub] = /^vapid t=([^,]+), k=(.+)$/.exec(h);
  assert.equal(pub, k.publicKey);
  const [hd, bd, sg] = jwt.split('.');
  const claims = JSON.parse(Buffer.from(bd, 'base64url'));
  assert.equal(claims.aud, 'https://web.push.apple.com');
  assert.equal(claims.exp, Date.parse('2026-12-07T12:00:00Z') / 1000);
  const p = Buffer.from(k.publicKey, 'base64url');
  const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: p.subarray(1, 33).toString('base64url'), y: p.subarray(33).toString('base64url') }, format: 'jwk' });
  assert.ok(verify('sha256', Buffer.from(`${hd}.${bd}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(sg, 'base64url')));

  for (const u of ['https://fcm.googleapis.com/fcm/send/x', 'https://web.push.apple.com/abc', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://wns2-db5p.notify.windows.com/w/?token=x']) assert.ok(validEndpoint(u), u);
  for (const u of ['http://fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'https://evil.com/fcm.googleapis.com', 'https://fcm.googleapis.com.evil.com/x', 'https://169.254.169.254/', 'javascript:alert(1)', '']) assert.ok(!validEndpoint(u), u);

  // المرسل: ترويسات صحيحة، والاشتراك المنتهي = gone
  const ua = createECDH('prime256v1'); ua.generateKeys();
  const calls = [];
  const send = createPushSender({ keys: k, fetchImpl: async (url, init) => { calls.push({ url, init }); return { status: url.endsWith('dead') ? 410 : 201 }; } });
  const keys = { p256dh: ua.getPublicKey('base64url'), auth: randomBytes(16).toString('base64url') };
  assert.deepEqual(await send({ endpoint: 'https://fcm.googleapis.com/fcm/send/live', keys }, { a: 1 }, { urgency: 'high', ttl: 60 }), { ok: true, gone: false, status: 201 });
  assert.equal((await send({ endpoint: 'https://fcm.googleapis.com/fcm/send/dead', keys }, { a: 1 })).gone, true);
  assert.equal((await send({ endpoint: 'https://evil.com/x', keys }, { a: 1 })).gone, true, 'ما يرسل لعنوان غريب');
  assert.equal(calls.length, 2);
  const hdrs = calls[0].init.headers;
  assert.deepEqual([hdrs['Content-Encoding'], hdrs.TTL, hdrs.Urgency], ['aes128gcm', '60', 'high']);
  assert.match(hdrs.Authorization, /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]{87}$/);
});
