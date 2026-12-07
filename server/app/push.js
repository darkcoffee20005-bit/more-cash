// إشعارات تلفون الزبون (طبقة المنصة، 2026-12-07): الاشتراك من صفحات الزبون (الطلب من الطاولة، البيجر، «بطاقتي»)،
// وإرسال «طلبك جاهز» للبيجر والتلفون مسكّر، ورسائل أبو الكوفي (server/app/messages.js) عبر ctx.push.
//
// - مفاتيح VAPID تُولَّد مرة وتُحفظ بالقاعدة (platform_config 'vapid') — لا متغير بيئة.
// - الاشتراك لكل مقهى: _id = `<tenantId>:<sha256(endpoint)>` (نفس التلفون ممكن يشترك بأكثر من مقهى).
// - الخادم يرسل لخدمات الإشعارات المعروفة فقط (validEndpoint)، والاشتراك المنتهي (404/410) يُحذف.
// - webpush (التشفير وVAPID) يُمرَّر من نقاط الدخول؛ بدونه (النسخة التجريبية) الإشعارات غير متاحة.
import { AppError, bad, str } from './core.js';
import { sha256 } from './security.js';

const MAX_SUBS_PER_TENANT = 20_000;
const TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;

export function createPush({ db, now, log = console, webpush = null }) {
  const SUBS = () => db.collection('push_subs');
  let keysP = null;
  let sender = null;

  async function keys() {
    if (!webpush) return null;
    keysP ??= (async () => {
      const cur = await db.collection('platform_config').findOne({ _id: 'vapid' });
      if (cur?.publicKey && cur?.privateKey) return { publicKey: cur.publicKey, privateKey: cur.privateKey };
      const k = webpush.generateVapidKeys();
      try { await db.collection('platform_config').insertOne({ _id: 'vapid', ...k, createdAt: now() }); return k; } catch {
        const again = await db.collection('platform_config').findOne({ _id: 'vapid' }); // خادمان ولّدا بنفس اللحظة: نأخذ المحفوظ
        return { publicKey: again.publicKey, privateKey: again.privateKey };
      }
    })().catch((e) => { keysP = null; throw e; });
    return keysP;
  }
  async function getSender() {
    if (!webpush) return null;
    if (!sender) sender = webpush.createPushSender({ keys: await keys() });
    return sender;
  }
  const ready = () => !!webpush;

  function cleanSub(s) {
    const endpoint = typeof s?.endpoint === 'string' ? s.endpoint : '';
    if (!webpush?.validEndpoint(endpoint)) throw bad('INVALID_SUBSCRIPTION');
    const p256dh = str(s?.keys?.p256dh, { field: 'p256dh', min: 80, max: 100 });
    const auth = str(s?.keys?.auth, { field: 'auth', min: 16, max: 32 });
    if (!/^[A-Za-z0-9_-]+=*$/.test(p256dh) || !/^[A-Za-z0-9_-]+=*$/.test(auth)) throw bad('INVALID_SUBSCRIPTION');
    return { endpoint, keys: { p256dh, auth } };
  }

  /**
   * اشتراك تلفون زبون بمقهى. where = { tenantId, customerId?, guestKey?, receiptId?, openUrl }
   * التحديث يحتفظ بالعميل المعروف سابقاً إن لم يُعرف الآن.
   */
  async function subscribe(where, subscription) {
    if (!ready()) throw new AppError(503, 'PUSH_UNAVAILABLE');
    const sub = cleanSub(subscription);
    const _id = `${where.tenantId}:${await sha256(sub.endpoint)}`;
    const prev = await SUBS().findOne({ _id });
    if (!prev && (await SUBS().countDocuments({ tenantId: where.tenantId })) >= MAX_SUBS_PER_TENANT) throw new AppError(429, 'TOO_MANY');
    const set = {
      tenantId: where.tenantId, endpoint: sub.endpoint, keys: sub.keys, updatedAt: now(),
      customerId: where.customerId ?? prev?.customerId ?? null, guestKey: where.guestKey ?? prev?.guestKey ?? null,
      openUrl: where.openUrl ?? prev?.openUrl ?? null, receiptId: where.receiptId ?? prev?.receiptId ?? null, fails: 0,
    };
    if (prev) await SUBS().updateOne({ _id }, { $set: set });
    else await SUBS().insertOne({ _id, ...set, createdAt: now() });
    return { ok: true };
  }

  async function unsubscribe(endpoint) {
    if (typeof endpoint !== 'string' || endpoint.length > 800) throw bad('INVALID_SUBSCRIPTION');
    const r = await SUBS().deleteMany({ endpoint });
    return { ok: true, removed: r.deletedCount ?? 0 };
  }

  /** إرسال لقائمة اشتراكات (من نفس المقهى)، 10 بالمرة؛ المنتهي يُحذف. يرجع { sent, failed, gone } */
  async function sendMany(subs, payloadFor, opts = {}) {
    const send = await getSender();
    if (!send) return { sent: 0, failed: subs.length, gone: 0 };
    let sent = 0, failed = 0, gone = 0;
    for (let i = 0; i < subs.length; i += 10) {
      const batch = subs.slice(i, i + 10);
      const res = await Promise.all(batch.map((s) => send({ endpoint: s.endpoint, keys: s.keys }, typeof payloadFor === 'function' ? payloadFor(s) : payloadFor, opts)));
      for (let j = 0; j < res.length; j++) {
        if (res[j].ok) sent++;
        else {
          failed++;
          if (res[j].gone) { gone++; await SUBS().deleteOne({ _id: batch[j]._id }).catch(() => {}); }
          else await SUBS().updateOne({ _id: batch[j]._id }, { $inc: { fails: 1 } }).catch(() => {});
        }
      }
    }
    return { sent, failed, gone };
  }

  /** «طلبك جاهز» لكل تلفون اشترك من بيجر هذا الإيصال (يرن والصفحة مسكّرة) */
  async function pagerReady(tenantId, receipt, shopName) {
    if (!ready()) return;
    const subs = await SUBS().find({ tenantId, receiptId: receipt._id }).toArray();
    if (!subs.length) return;
    await sendMany(subs, (s) => ({ title: shopName || 'طلبك جاهز', body: `طلبك رقم ${receipt.number} جاهز ☕ تعال استلمه`, url: s.openUrl || '/', tag: `ready-${receipt._id}`, ring: true }),
      { ttl: 1800, urgency: 'high', topic: `ready${String(receipt.number).replace(/\W/g, '')}`.slice(0, 32) }).catch((e) => log.warn?.('pager push failed', e?.message));
  }

  return { ready, keys, subscribe, unsubscribe, sendMany, pagerReady, TOKEN_RE };
}
