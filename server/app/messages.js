// «رسائل أبو الكوفي» (باقة بلس، طلب المالك 2026-12-07): صاحب المقهى يكتب رسالة قصيرة، يختار لمن (الكل، الغايبين، الميلاد)،
// ويرفق كوبون اختياري، ويرسلها هسه أو بوقت يحدده — توصل إشعاراً على تلفونات الزبائن اللي فعّلوا الإشعارات
// (من صفحة الطلب أو البيجر أو «بطاقتي»)، حتى والمتصفح مسكّر.
//
// - الإرسال عبر ctx.push (طبقة المنصة، push.js) لاشتراكات هذا المقهى فقط؛ بدونه (النسخة التجريبية) = PUSH_UNAVAILABLE.
// - الضغط على الإشعار يفتح «بطاقتي» للعميل (رابط دائم يُنشأ عند الحاجة)، أو منيو الطاولة لزائر بلا ملف.
// - المجدولة تُرسل عند أول طلب من أجهزة المقهى بعد موعدها (dispatchDue، كل دقيقة على الأكثر) — ما يحتاج cron.
// - الحدود: بلس 30 رسالة بالشهر، والتجربة رسالتان (PLUS_LIMITS / TRIAL_LIMITS). لا نقول «قريب من المقهى»: ما نعرف موقع الزبون.
import { AppError, audit, bad, getSettings, id as checkId, str } from './core.js';
import { loyaltyOf } from '../../shared/loyalty.js';
import { PLUS_LIMITS, TRIAL_LIMITS } from '../../shared/plans.js';
import { randomToken } from './security.js';

export const AUDIENCES = ['all', 'away', 'birthday'];
const MAX_AHEAD_MS = 30 * 86400_000;

export function createMessages(ctx) {
  const { db, now, newId } = ctx;
  const C = (n) => db.collection(n);

  const manager = (actor) => {
    if (!actor) throw new AppError(401, 'NOT_AUTHENTICATED');
    if (actor.role !== 'owner' && actor.role !== 'manager') throw new AppError(403, 'FORBIDDEN', 'messages');
  };
  const plusOnly = () => { if (ctx.plan !== 'plus') throw new AppError(402, 'PLAN_UPGRADE', 'messages'); };
  const monthStart = (tz) => {
    const local = new Date(now().getTime() + tz * 60000);
    return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - tz * 60000);
  };

  async function usage() {
    const tz = (await getSettings(db)).tzOffsetMin ?? 180;
    const q = { status: { $ne: 'cancelled' } };
    if (ctx.trial) return { used: await C('campaigns').countDocuments(q), max: TRIAL_LIMITS.messages, trial: true };
    return { used: await C('campaigns').countDocuments({ ...q, createdAt: { $gte: monthStart(tz) } }), max: PLUS_LIMITS.messages, trial: false };
  }

  /** عملاء الجمهور (null = الكل: كل الاشتراكات بما فيها زوار بلا ملف) */
  async function audienceCustomers(audience) {
    if (audience === 'all') return null;
    const st = await getSettings(db);
    if (audience === 'away') {
      const before = new Date(now().getTime() - loyaltyOf(st).awayDays * 86400_000);
      return C('customers').find({ lastVisitAt: { $lt: before } }).project({ _id: 1, guestKey: 1 }).toArray();
    }
    const tz = st.tzOffsetMin ?? 180;
    const days = Array.from({ length: 8 }, (_, i) => new Date(now().getTime() + tz * 60000 + i * 86400000).toISOString().slice(5, 10));
    return C('customers').find({ birthday: { $in: days } }).project({ _id: 1, guestKey: 1 }).toArray();
  }

  /** اشتراكات الجمهور، تلفون واحد مرة وحدة */
  async function audienceSubs(audience) {
    const cs = await audienceCustomers(audience);
    let subs;
    if (cs === null) subs = await C('push_subs').find({}).toArray();
    else {
      if (!cs.length) return [];
      const ids = cs.map((c) => c._id);
      const keys = cs.map((c) => c.guestKey).filter(Boolean);
      const byKey = new Map(cs.filter((c) => c.guestKey).map((c) => [c.guestKey, c._id]));
      subs = (await C('push_subs').find({ $or: [{ customerId: { $in: ids } }, ...(keys.length ? [{ guestKey: { $in: keys } }] : [])] }).toArray())
        .map((s) => ({ ...s, customerId: s.customerId ?? byKey.get(s.guestKey) ?? null }));
    }
    const seen = new Set();
    return subs.filter((s) => !seen.has(s.endpoint) && seen.add(s.endpoint));
  }

  async function counts() {
    const out = {};
    for (const a of AUDIENCES) out[a] = (await audienceSubs(a)).length;
    return out;
  }

  const view = (c) => ({ id: c._id, title: c.title ?? null, text: c.text, audience: c.audience, coupon: c.couponCode ?? null, status: c.status,
    sendAt: c.sendAt ?? null, sentAt: c.sentAt ?? null, createdAt: c.createdAt, by: c.byName ?? null, stats: c.stats ?? null });

  async function overview(actor) {
    manager(actor);
    const coupons = ctx.plan === 'basic' ? [] : (await C('coupons').find({ active: { $ne: false } }).sort({ createdAt: -1 }).limit(50).toArray())
      .filter((c) => !c.expiresAt || new Date(c.expiresAt) > now()).map((c) => ({ id: c._id, code: c.code, name: c.name ?? null }));
    return {
      plan: ctx.plan, ready: !!ctx.push?.ready(), usage: await usage(), audiences: ctx.plan === 'plus' ? await counts() : null, coupons,
      campaigns: (await C('campaigns').find({}).sort({ createdAt: -1 }).limit(30).toArray()).map(view),
    };
  }

  async function create(actor, body = {}) {
    manager(actor);
    plusOnly();
    if (!ctx.push?.ready()) throw new AppError(503, 'PUSH_UNAVAILABLE');
    const clientId = str(body.clientId, { field: 'clientId', min: 8, max: 64 });
    const prev = await C('campaigns').findOne({ clientId });
    if (prev) return view(prev);
    const text = str(body.text, { field: 'text', min: 5, max: 180 });
    const title = str(body.title, { field: 'title', max: 40, optional: true }) || null;
    if (!AUDIENCES.includes(body.audience)) throw bad('INVALID_CHOICE', 'audience');
    let coupon = null;
    if (body.couponId) {
      coupon = await C('coupons').findOne({ _id: checkId(body.couponId) });
      if (!coupon || coupon.active === false || (coupon.expiresAt && new Date(coupon.expiresAt) <= now())) throw bad('COUPON_INVALID');
    }
    let sendAt = null;
    if (body.sendAt) {
      const d = new Date(body.sendAt);
      if (Number.isNaN(d.getTime()) || d.getTime() < now().getTime() - 60_000 || d.getTime() > now().getTime() + MAX_AHEAD_MS) throw bad('INVALID_DATE', 'sendAt');
      if (d.getTime() > now().getTime() + 60_000) sendAt = d;
    }
    const u = await usage();
    if (u.used >= u.max) throw new AppError(429, 'MESSAGES_LIMIT', String(u.max));
    const doc = { _id: newId(), clientId, title, text, audience: body.audience, couponId: coupon?._id ?? null, couponCode: coupon?.code ?? null,
      status: sendAt ? 'scheduled' : 'sending', sendAt, createdAt: now(), byId: actor.id, byName: actor.name };
    await C('campaigns').insertOne(doc);
    await audit({ ...ctx, actor }, 'messages.create', { id: doc._id, audience: doc.audience, scheduled: !!sendAt });
    if (!sendAt) await deliver(doc);
    return view(await C('campaigns').findOne({ _id: doc._id }));
  }

  async function cancel(actor, id) {
    manager(actor);
    const r = await C('campaigns').updateOne({ _id: checkId(id), status: 'scheduled' }, { $set: { status: 'cancelled', cancelledAt: now(), cancelledBy: actor.name } });
    if (!r.matchedCount) throw new AppError(409, 'MESSAGE_NOT_SCHEDULED');
    await audit({ ...ctx, actor }, 'messages.cancel', { id });
    return { ok: true };
  }

  async function cardUrl(customerId) {
    let link = await C('card_links').findOne({ customerId });
    if (!link) {
      const doc = { _id: randomToken(18), customerId, createdAt: now() };
      try { await C('card_links').insertOne(doc); link = doc; } catch { link = await C('card_links').findOne({ customerId }); }
    }
    return link ? `/#/c/${link._id}` : null;
  }

  /** إرسال حملة (مرة وحدة: status → sending ذرياً قبلها) */
  async function deliver(c) {
    if (c.status === 'scheduled') {
      const r = await C('campaigns').updateOne({ _id: c._id, status: 'scheduled' }, { $set: { status: 'sending' } });
      if (!r.matchedCount) return;
    }
    const st = await getSettings(db);
    const subs = await audienceSubs(c.audience);
    const urls = new Map();
    for (const s of subs) if (s.customerId && !urls.has(s.customerId)) urls.set(s.customerId, await cardUrl(s.customerId));
    const body = c.couponCode ? `${c.text}\nكود الخصم: ${c.couponCode}` : c.text;
    const stats = subs.length ? await ctx.push.sendMany(subs, (s) => ({
      title: c.title || st.name || 'عرض من المقهى', body, url: (s.customerId && urls.get(s.customerId)) || s.openUrl || '/', tag: `msg-${c._id}`,
    }), { ttl: 6 * 3600 }) : { sent: 0, failed: 0, gone: 0 };
    await C('campaigns').updateOne({ _id: c._id }, { $set: { status: 'sent', sentAt: now(), stats: { targets: subs.length, ...stats } } });
  }

  /** المجدولة اللي حان وقتها (تُستدعى من طبقة المنصة مع طلبات أجهزة المقهى) */
  async function dispatchDue() {
    if (ctx.plan !== 'plus' || !ctx.push?.ready()) return 0;
    const due = await C('campaigns').find({ status: 'scheduled', sendAt: { $lte: now() } }).limit(3).toArray();
    for (const c of due) await deliver(c);
    return due.length;
  }

  return { overview, create, cancel, dispatchDue };
}
