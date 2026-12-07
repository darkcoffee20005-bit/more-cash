// إشعارات Web Push بلا مكتبات (2026-12-07): تشفير المحتوى RFC 8291 (aes128gcm) + هوية الخادم VAPID RFC 8292.
// يعمل على الخادم فقط (node:crypto)؛ لا تستورده من خدمات المقهى (النسخة التجريبية تُبنى منها للمتصفح) — يُمرَّر من نقاط الدخول.
import { createCipheriv, createECDH, createHmac, createPrivateKey, randomBytes, sign as signData } from 'node:crypto';

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const fromB64u = (s) => Buffer.from(String(s), 'base64url');
const hmac = (key, data) => createHmac('sha256', key).update(data).digest();
/** HKDF-Expand بطول ≤ 32 (كتلة واحدة) */
const expand = (prk, info, len) => hmac(prk, Buffer.concat([info, Buffer.from([1])])).subarray(0, len);

/** مفاتيح VAPID جديدة (P-256): العام 65 بايت غير مضغوط، والخاص 32 بايت — base64url */
export function generateVapidKeys() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return { publicKey: b64u(ecdh.getPublicKey()), privateKey: b64u(ecdh.getPrivateKey()) };
}

function vapidKeyObject({ publicKey, privateKey }) {
  const pub = fromB64u(publicKey);
  return createPrivateKey({ key: { kty: 'EC', crv: 'P-256', d: b64u(fromB64u(privateKey)), x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) }, format: 'jwk' });
}

/** ترويسة Authorization (VAPID): JWT بـ ES256، الجمهور = أصل عنوان خدمة الإشعارات */
export function vapidHeader(endpoint, keys, { subject = 'mailto:support@morecash.iq', now = Date.now() } = {}) {
  const aud = new URL(endpoint).origin;
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64u(JSON.stringify({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject }));
  const sig = signData('sha256', Buffer.from(`${head}.${body}`), { key: vapidKeyObject(keys), dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${keys.publicKey}`;
}

/**
 * تشفير رسالة لاشتراك متصفح (RFC 8291): يرجع جسم الطلب (ترويسة 86 بايت + النص المشفّر).
 * salt وasKeys للاختبار فقط.
 */
export function encryptPayload(subscription, payload, { salt = randomBytes(16), asKeys } = {}) {
  const uaPublic = fromB64u(subscription?.keys?.p256dh);
  const authSecret = fromB64u(subscription?.keys?.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4 || authSecret.length < 16) throw new Error('bad subscription keys');
  const as = createECDH('prime256v1');
  if (asKeys) as.setPrivateKey(fromB64u(asKeys.privateKey)); else as.generateKeys();
  const asPublic = as.getPublicKey();
  const shared = as.computeSecret(uaPublic);
  // PRK_key = HMAC(auth_secret, ecdh_secret)؛ IKM = HKDF-Expand(PRK_key, "WebPush: info\0" || ua_public || as_public, 32)
  const ikm = expand(hmac(authSecret, shared), Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]), 32);
  const prk = hmac(salt, ikm);
  const cek = expand(prk, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = expand(prk, Buffer.from('Content-Encoding: nonce\0'), 12);
  const plain = Buffer.concat([Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload)), Buffer.from([2])]); // 0x02 = آخر سجل
  const rs = 4096;
  if (plain.length + 16 > rs) throw new Error('payload too large');
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(rs, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, body]);
}

/** خدمات الإشعارات المعروفة فقط (لا يرسل الخادم لأي عنوان يكتبه زائر) */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /(^|\.)push\.apple\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/, /(^|\.)push\.microsoft\.com$/];
export function validEndpoint(endpoint) {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && !u.port && endpoint.length <= 800 && PUSH_HOSTS.some((re) => re.test(u.hostname));
  } catch { return false; }
}

/**
 * مرسل الإشعارات: send(subscription, payload) → { ok, gone } (gone = الاشتراك انتهى: يُحذف).
 * fetchImpl للاختبار. لا يرمي أبداً (فشل إشعار واحد لا يوقف الباقي).
 */
export function createPushSender({ keys, subject, fetchImpl = globalThis.fetch, timeoutMs = 8000 }) {
  return async function send(subscription, payload, { ttl = 86400, urgency = 'normal', topic } = {}) {
    try {
      if (!validEndpoint(subscription?.endpoint)) return { ok: false, gone: true, status: 0 };
      const body = encryptPayload(subscription, payload);
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), timeoutMs);
      try {
        const r = await fetchImpl(subscription.endpoint, {
          method: 'POST', body, signal: ctl.signal,
          headers: { 'Content-Type': 'application/octet-stream', 'Content-Encoding': 'aes128gcm', TTL: String(ttl), Urgency: urgency,
            ...(topic ? { Topic: topic } : {}), Authorization: vapidHeader(subscription.endpoint, keys, { subject }) },
        });
        return { ok: r.status >= 200 && r.status < 300, gone: r.status === 404 || r.status === 410, status: r.status };
      } finally { clearTimeout(timer); }
    } catch {
      return { ok: false, gone: false, status: 0 };
    }
  };
}
