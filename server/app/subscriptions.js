// الاشتراكات اليدوية (تحويل أو نقد) وموافقة المزوّد على كل حساب.
//
// الحساب الجديد «بانتظار الموافقة» ولا يعمل فيه شيء إلا صفحة الاشتراك: يقرأ التفاصيل وبيانات التحويل (يتحكم بها المزوّد)،
// ويرسل طلباً (تحويل برقم ووصل، أو نقد). المزوّد يوافق بمدة (أشهر أو أيام، مدفوع أو مجاني) فينفتح البرنامج حتى تاريخ الانتهاء.
// بعد الانتهاء: القراءة (التقارير) مسموحة والكتابة (البيع…) موقوفة حتى التجديد. الفروع تتبع اشتراك حساب المالك.
import { AppError, bad, id as checkId, int, str } from './core.js';
import { TRIAL_DAYS, basicGate } from './plans.js';

export const DEFAULT_ADVISOR_PRICE = 30_000; // قديم: المستشار كان إضافة فوق الكاملة؛ صار ضمن «بلس» (2026-12-07)

const MAX_IMAGE = 600_000; // base64 لوصل التحويل (يصغّره المتصفح قبل الرفع)
import { DEFAULT_PRICES } from '../../shared/plans.js';
const DEFAULT_CONFIG = {
  price: '',
  details: 'اشتراك شهري في مور كاش: البيع، المخزون، الموظفون والرواتب، والتقارير، مع الدعم.',
  methods: [],
  whatsapp: null,
  plans: { ...DEFAULT_PRICES }, // الأسعار الموحّدة: الموقع التعريفي وصفحة الاشتراك (دينار)
};

/** إضافة أشهر تقويمية (31 كانون الثاني + شهر = آخر شباط) */
export function addMonths(date, months) {
  const d = new Date(date);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}

export function createSubscriptions({ db, now, newId, admins = new Set(), enabled = false, freeTier = false, onChange = () => {} }) {
  const REQ = () => db.collection('sub_requests');
  const AUDIT = () => db.collection('platform_audit');
  const CONFIG = () => db.collection('platform_config');

  /**
   * حالة اشتراك الحساب: active | trial | basic (النسخة المجانية) | expired | pending (الأخيرتان بلا النسخة المجانية فقط).
   * plan: plus = الكاملة + رسائل أبو الكوفي + المستشار، full = الكاملة، basic = النسخة الأساسية (plans.js)، none = مقفل.
   * tier = الباقة المدفوعة المسجّلة (sub.tier، القديم بلا tier = full). التجربة التلقائية = plus بحدود (auto:true، TRIAL_LIMITS).
   * مع النسخة المجانية: الحساب بلا اشتراك قط = أول 30 يوماً من التسجيل بكل الميزات (auto)، وبعدها basic، وكذلك بعد انتهاء أي اشتراك.
   */
  function stateOf(acc) {
    if (!enabled || !acc || admins.has(acc.email)) return { status: 'active', until: null, free: false, daysLeft: null, unlimited: true, plan: 'plus', tier: 'plus' };
    const s = acc.sub ?? {};
    const until = s.until ? new Date(s.until) : null;
    const t = now().getTime();
    const left = (d) => Math.ceil((d.getTime() - t) / 86400_000);
    const tier = s.tier === 'plus' ? 'plus' : 'full';
    if (until && until.getTime() > t) return { status: s.free ? 'trial' : 'active', until, free: !!s.free, daysLeft: left(until), plan: tier, tier };
    if (freeTier) {
      if (!until && acc.createdAt) {
        const end = new Date(new Date(acc.createdAt).getTime() + TRIAL_DAYS * 86400_000);
        if (end.getTime() > t) return { status: 'trial', auto: true, until: end, free: true, daysLeft: left(end), plan: 'plus', tier: 'plus' };
      }
      return { status: 'basic', until, free: false, daysLeft: null, plan: 'basic', tier };
    }
    if (!until) return { status: 'pending', until: null, free: false, daysLeft: null, plan: 'none' };
    return { status: 'expired', until, free: !!s.free, daysLeft: 0, plan: 'none' };
  }
  const isOpen = (st) => st.status === 'active' || st.status === 'trial';

  // حالة الحساب تُخزَّن 20 ثانية لكل جهاز لتقليل القراءات؛ تُمسح فوراً عند أي تغيير من المزوّد
  const cache = new Map();
  async function stateForAccount(accountId) {
    const c = cache.get(accountId);
    const t = now().getTime();
    if (c && t - c.at >= 0 && t - c.at < 20_000) return c.state;
    const acc = await db.collection('accounts').findOne({ _id: accountId }, { projection: { email: 1, sub: 1, createdAt: 1 } });
    const state = stateOf(acc);
    cache.set(accountId, { state, at: t });
    if (cache.size > 5000) cache.clear();
    return state;
  }
  const forget = (accountId) => { cache.delete(accountId); onChange(accountId); };

  /**
   * بوابة كل طلب لمقهى (بعد التأكد من ربط الجهاز). ترجع حالة الحساب (plan) لتعرف خدمات المقهى حدودها.
   * النسخة المجانية: الأساسي = حدود plans.js. بدونها: بانتظار الموافقة = صفحة الاشتراك فقط، ومنتهٍ = قراءة ودخول الموظف.
   */
  async function gate(device, req) {
    if (!enabled) return { plan: 'plus' };
    const st = await stateForAccount(device.accountId);
    if (isOpen(st)) return st;
    const key = `${req.method} ${req.path}`;
    if (req.path.startsWith('/api/subscription')) return st;
    if (key === 'POST /api/auth/logout') return st;
    if (st.plan === 'basic') {
      try {
        await basicGate({ db, tenantId: device.tenantId, req });
      } catch (e) {
        // إشارة للمزوّد: مقهى مجاني حاول ميزة مقفلة أو وصل حد الأصناف = مرشّح للاشتراك (لا تُفشل الطلب إن تعذّر التسجيل)
        if (e?.code === 'PLAN_UPGRADE' || e?.code === 'PLAN_LIMIT_ITEMS') {
          await db.collection('accounts').updateOne({ _id: device.accountId }, { $inc: { [`signals.${e.code === 'PLAN_LIMIT_ITEMS' ? 'items' : e.detail ?? 'other'}`]: 1 }, $set: { 'signals.lastAt': now() } }).catch(() => {});
        }
        throw e;
      }
      return st;
    }
    if (st.status === 'expired' && (req.method === 'GET' || key === 'POST /api/auth/pin')) return st;
    throw new AppError(402, st.status === 'expired' ? 'SUBSCRIPTION_EXPIRED' : 'SUBSCRIPTION_PENDING');
  }

  async function config() {
    const c = await CONFIG().findOne({ _id: 'main' });
    return { ...DEFAULT_CONFIG, ...(c ?? {}), plans: { ...DEFAULT_CONFIG.plans, ...(c?.plans ?? {}) }, _id: undefined };
  }

  const publicRequest = (r) => ({ id: r._id, method: r.method, period: r.period ?? null, tier: r.tier ?? 'full', reference: r.reference ?? null, note: r.note ?? null, phone: r.phone ?? null, hasImage: !!r.image,
    status: r.status, createdAt: r.createdAt, decidedAt: r.decidedAt ?? null, decisionNote: r.decisionNote ?? null, months: r.months ?? null, days: r.days ?? null, free: !!r.free, manual: !!r.manual });

  // ---------------------------------------------------------------- جهة العميل
  async function clientInfo(device) {
    const acc = await db.collection('accounts').findOne({ _id: device.accountId });
    const st = stateOf(acc);
    const requests = (await REQ().find({ accountId: device.accountId }).sort({ createdAt: -1 }).limit(5).toArray()).map(publicRequest);
    return { ...st, enabled, freeTier, config: await config(), requests, referral: await referralInfo(acc) };
  }

  async function submitRequest(device, body = {}, shop) {
    if (!enabled) throw new AppError(404, 'NOT_FOUND');
    const acc = await db.collection('accounts').findOne({ _id: device.accountId });
    if (!acc) throw new AppError(401, 'NO_SHOP');
    const method = body.method === 'cash' ? 'cash' : body.method === 'transfer' ? 'transfer' : null;
    if (!method) throw bad('INVALID_CHOICE', 'method');
    const phone = str(body.phone, { field: 'phone', min: 7, max: 20 });
    if (!/^[0-9+\- ]{7,20}$/.test(phone)) throw bad('INVALID_PHONE');
    const reference = str(body.reference, { field: 'reference', max: 60, optional: true });
    const note = str(body.note, { field: 'note', max: 300, optional: true });
    const period = body.period === 'year' ? 'year' : 'month'; // الباقة التي اختارها العميل (المزوّد يقرر المدة عند الموافقة)
    const tier = body.tier === 'plus' ? 'plus' : 'full'; // الكاملة أو بلس
    let image = null;
    let mediaType = null;
    if (body.image) {
      if (typeof body.image !== 'string' || body.image.length > MAX_IMAGE || !/^[A-Za-z0-9+/=]+$/.test(body.image)) throw bad('IMAGE_TOO_LARGE');
      mediaType = ['image/jpeg', 'image/png', 'image/webp'].includes(body.mediaType) ? body.mediaType : 'image/jpeg';
      image = body.image;
    }
    if (method === 'transfer' && !reference && !image) throw bad('REQUIRED', 'reference');
    const doc = {
      accountId: acc._id, tenantId: acc.tenantId, email: acc.email, ownerName: acc.name, shopName: shop?.name ?? null,
      method, period, tier, phone: phone.replace(/[\s-]/g, ''), reference, note, image, mediaType, status: 'pending', createdAt: now(),
    };
    // طلب معلّق واحد لكل حساب: الإرسال من جديد يحدّثه بدل تكرار الطلبات عند المزوّد
    const prev = await REQ().findOne({ accountId: acc._id, status: 'pending' });
    if (prev) await REQ().updateOne({ _id: prev._id }, { $set: { ...doc, createdAt: prev.createdAt, updatedAt: now() } });
    else await REQ().insertOne({ _id: newId(), ...doc });
    return clientInfo(device);
  }

  // ---------------------------------------------------------------- جهة المزوّد
  async function audit(admin, action, data = {}) {
    await AUDIT().insertOne({ _id: newId(), at: now(), admin: admin.email, action, ...data });
  }

  /** تفعيل أو تمديد اشتراك حساب: من نهاية الاشتراك الحالي إن لم ينتهِ، وإلا من اليوم */
  async function extend(acc, { months = 0, days = 0, free = false, tier }) {
    const m = Number.isSafeInteger(months) ? months : 0;
    const d = Number.isSafeInteger(days) ? days : 0;
    if (m < 0 || m > 24 || d < 0 || d > 366 || (!m && !d)) throw bad('INVALID_RANGE', 'duration');
    const current = acc.sub?.until ? new Date(acc.sub.until) : null;
    const base = current && current > now() ? current : now();
    const until = new Date(addMonths(base, m).getTime() + d * 86400_000);
    // الباقة: المطلوبة صراحةً، وإلا تبقى المسجّلة (تمديد مكافأة الدعوة لا يغيّرها)
    const t = tier === 'plus' || tier === 'full' ? tier : acc.sub?.tier === 'plus' ? 'plus' : 'full';
    await db.collection('accounts').updateOne({ _id: acc._id }, { $set: { sub: { until, free: !!free, tier: t, since: acc.sub?.since ?? now(), updatedAt: now() } } });
    forget(acc._id);
    return until;
  }

  // ---------------------------------------------------------------- «مقهى يجيب مقهى»
  // لكل حساب رمز دعوة. المقهى الجديد يكتبه عند التسجيل؛ أول اشتراك مدفوع له يضيف شهراً لاشتراك من دعاه (مرة واحدة).
  const REF_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  async function referralCode(acc) {
    if (acc.ref) return acc.ref;
    for (let i = 0; i < 5; i++) {
      const code = [...crypto.getRandomValues(new Uint8Array(6))].map((b) => REF_ALPHABET[b % REF_ALPHABET.length]).join('');
      if (await db.collection('accounts').findOne({ ref: code })) continue;
      const r = await db.collection('accounts').updateOne({ _id: acc._id, ref: { $exists: false } }, { $set: { ref: code } });
      if (r.matchedCount) return code;
      return (await db.collection('accounts').findOne({ _id: acc._id })).ref;
    }
    return null;
  }
  async function referralInfo(acc) {
    if (!acc || !enabled) return null;
    const code = await referralCode(acc);
    const invited = await db.collection('accounts').find({ referredBy: acc._id }).project({ referralRewardedAt: 1 }).toArray();
    return { code, invited: invited.length, rewarded: invited.filter((a) => a.referralRewardedAt).length };
  }
  async function rewardReferrer(admin, acc) {
    if (!acc.referredBy || acc.referralRewardedAt) return;
    const r = await db.collection('accounts').updateOne({ _id: acc._id, referralRewardedAt: { $exists: false } }, { $set: { referralRewardedAt: now() } });
    if (!r.matchedCount) return;
    const referrer = await db.collection('accounts').findOne({ _id: acc.referredBy });
    if (!referrer) return;
    const paid = stateOf(referrer).status === 'active';
    const until = await extend(referrer, { months: 1, free: !paid });
    await audit(admin, 'referral.reward', { tenantId: referrer.tenantId, from: acc.tenantId, until });
  }
  /** عند التسجيل: ربط الحساب الجديد بمن دعاه (رمز صحيح وليس نفسه) */
  async function linkReferral(accountId, code) {
    const c = String(code ?? '').trim().toUpperCase().replace(/\s/g, '');
    if (!/^[A-Z0-9]{6}$/.test(c)) return null;
    const ref = await db.collection('accounts').findOne({ ref: c });
    if (!ref || ref._id === accountId) return null;
    await db.collection('accounts').updateOne({ _id: accountId }, { $set: { referredBy: ref._id } });
    return ref._id;
  }

  async function accountOfTenant(tenantId) {
    const id = checkId(tenantId);
    return (await db.collection('accounts').findOne({ tenantId: id })) ?? (await db.collection('accounts').findOne({ branches: id }));
  }

  async function listRequests({ status = 'pending' } = {}) {
    const q = status === 'all' ? {} : { status: status === 'decided' ? { $ne: 'pending' } : 'pending' };
    const rows = await REQ().find(q).sort({ createdAt: -1 }).limit(200).project({ image: 0 }).toArray();
    return rows.map((r) => ({ ...publicRequest(r), hasImage: !!r.mediaType, tenantId: r.tenantId, email: r.email, ownerName: r.ownerName, shopName: r.shopName, decidedBy: r.decidedBy ?? null }));
  }

  async function requestImage(id) {
    const r = await REQ().findOne({ _id: checkId(id) });
    if (!r?.image) throw new AppError(404, 'NOT_FOUND');
    return { image: r.image, mediaType: r.mediaType ?? 'image/jpeg' };
  }

  async function decide(admin, id, body = {}, approve) {
    const r = await REQ().findOne({ _id: checkId(id) });
    if (!r) throw new AppError(404, 'NOT_FOUND');
    if (r.status !== 'pending') throw new AppError(409, 'ALREADY_DECIDED');
    const decisionNote = str(body.note, { field: 'note', max: 200, optional: true });
    const acc = await db.collection('accounts').findOne({ _id: r.accountId });
    if (!acc) throw new AppError(404, 'NOT_FOUND');
    let until = null;
    const tier = body.tier === 'plus' || body.tier === 'full' ? body.tier : r.tier === 'plus' ? 'plus' : 'full';
    if (approve) until = await extend(acc, { months: body.months, days: body.days, free: body.free === true, tier });
    else if (!decisionNote) throw bad('REQUIRED', 'note');
    if (approve && body.free !== true) await rewardReferrer(admin, acc);
    await REQ().updateOne({ _id: r._id, status: 'pending' }, { $set: {
      status: approve ? 'approved' : 'rejected', decidedAt: now(), decidedBy: admin.email, decisionNote,
      ...(approve ? { months: body.months ?? 0, days: body.days ?? 0, free: body.free === true, until, tier } : {}),
    } });
    await audit(admin, approve ? 'request.approve' : 'request.reject', { tenantId: r.tenantId, shopName: r.shopName, method: r.method, until, note: decisionNote, ...(approve ? { tier } : {}) });
    return { ok: true, until };
  }

  /** من صف العميل مباشرة: تفعيل/تمديد (يُسجَّل طلباً يدوياً للتاريخ)، أو إيقاف الاشتراك الآن */
  async function setForTenant(admin, tenantId, body = {}) {
    const acc = await accountOfTenant(tenantId);
    if (!acc) throw new AppError(404, 'NOT_FOUND');
    const note = str(body.note, { field: 'note', max: 200, optional: true });
    if (body.action === 'stop') {
      await db.collection('accounts').updateOne({ _id: acc._id }, { $set: { 'sub.until': now(), 'sub.updatedAt': now() } });
      forget(acc._id);
      await audit(admin, 'subscription.stop', { tenantId: acc.tenantId, note });
      return { ok: true, until: now() };
    }
    const method = ['cash', 'transfer', 'free'].includes(body.method) ? body.method : 'free';
    const tier = body.tier === 'plus' ? 'plus' : body.tier === 'full' ? 'full' : undefined;
    const until = await extend(acc, { months: body.months, days: body.days, free: method === 'free', tier });
    if (method !== 'free') await rewardReferrer(admin, acc);
    const shop = await db.collection('tenants').findOne({ _id: acc.tenantId });
    await REQ().insertOne({ _id: newId(), accountId: acc._id, tenantId: acc.tenantId, email: acc.email, ownerName: acc.name, shopName: shop?.name ?? null,
      method, phone: null, reference: null, note, status: 'approved', manual: true, createdAt: now(), decidedAt: now(), decidedBy: admin.email,
      months: body.months ?? 0, days: body.days ?? 0, free: method === 'free', until, tier: tier ?? (acc.sub?.tier === 'plus' ? 'plus' : 'full') });
    await audit(admin, 'subscription.extend', { tenantId: acc.tenantId, shopName: shop?.name ?? null, method, months: body.months ?? 0, days: body.days ?? 0, until, note, tier: tier ?? null });
    return { ok: true, until };
  }

  async function saveConfig(admin, body = {}) {
    const methods = Array.isArray(body.methods) ? body.methods.slice(0, 8).map((m) => ({
      label: str(m?.label, { field: 'methods.label', min: 1, max: 40 }), value: str(m?.value, { field: 'methods.value', min: 1, max: 80 }),
      holder: str(m?.holder, { field: 'methods.holder', max: 60, optional: true }),
    })) : [];
    const whatsapp = body.whatsapp ? str(body.whatsapp, { field: 'whatsapp', max: 20 }).replace(/\D/g, '') : null;
    const cur = await config();
    const plans = body.plans === undefined ? cur.plans : {
      month: int(body.plans?.month, { field: 'plans.month', min: 1000, max: 100_000_000 }),
      year: int(body.plans?.year, { field: 'plans.year', min: 1000, max: 1_000_000_000 }),
      plusMonth: int(body.plans?.plusMonth ?? cur.plans.plusMonth, { field: 'plans.plusMonth', min: 1000, max: 100_000_000 }),
      plusYear: int(body.plans?.plusYear ?? cur.plans.plusYear, { field: 'plans.plusYear', min: 1000, max: 1_000_000_000 }),
    };
    const c = { plans, price: str(body.price, { field: 'price', max: 80, optional: true }) ?? '', details: str(body.details, { field: 'details', max: 1200, optional: true }) ?? '', methods, whatsapp, updatedAt: now(), updatedBy: admin.email };
    await CONFIG().updateOne({ _id: 'main' }, { $set: c }, { upsert: true });
    await audit(admin, 'config.update', { methods: methods.length });
    return config();
  }

  async function auditLog({ limit = 200 } = {}) {
    return (await AUDIT().find({}).sort({ at: -1 }).limit(Math.min(Number(limit) || 200, 500)).toArray()).map(({ _id, ...x }) => x);
  }

  return { enabled, freeTier, stateOf, stateForAccount, gate, clientInfo, linkReferral, submitRequest, config, listRequests, requestImage, decide, setForTenant, saveConfig, auditLog, audit, forget };
}
