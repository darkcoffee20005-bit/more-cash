// المنصة: حسابات المقاهي، ربط الجهاز بمقهى، وتوجيه كل طلب إلى تطبيق ذلك المقهى فقط.
//
// طبقتا دخول:
//   1) حساب المقهى (بريد + كلمة مرور) — مرة واحدة على كل جهاز. ينشئ "جلسة جهاز" طويلة (كوكي mc_device).
//   2) رمز الموظف (PIN) — سريع، لكل وردية/موظف، داخل المقهى المرتبط بالجهاز فقط (كوكي mc_session).
// لذلك لا يمكن تجربة رموز PIN إلا من جهاز سجّل صاحبه الدخول بكلمة المرور.
import { createApp } from './index.js';
import { AppError, bad, conflict, isDup, str } from './core.js';
import { hashPassword, normalizePin, randomToken, sha256, validPin, verifyPassword } from './security.js';
import { scopeDb } from '../db/scoped.js';
import { createPlatformAdmin } from './platform-admin.js';
import { createBranches } from './branches.js';
import { createSubscriptions } from './subscriptions.js';
import { createLeads } from './leads.js';
import { createQrLinks } from './qr-links.js';
import { createPush } from './push.js';
import { can } from '../../shared/perms.js';
import { PLUS_LIMITS, TRIAL_LIMITS } from '../../shared/plans.js';

const DEVICE_DAYS = 90;
const MAX_FAILS = 5;
const LOCK_MS = 5 * 60_000;
const IP_WINDOW_MS = 10 * 60_000;
const PAGER_TTL_MS = 12 * 3600_000; // رابط «البيجر» يكفي يوم العمل
const IP_MAX = 20;
const MAX_CACHED_APPS = 300;
const DUMMY_HASH = 'pbkdf2$210000$00000000000000000000000000000000$0000000000000000000000000000000000000000000000000000000000000000';

/** approval: كل حساب جديد ينتظر موافقة المزوّد واشتراكاً (يُفعَّل في الإنتاج من نقطة الدخول؛ معطّل في النسخة التجريبية والاختبارات) */
/** كلمة المرور كما تُحفظ: بلا مسافات طرفية (لوحة مفاتيح الهاتف تضيفها) وبأرقام لاتينية وصيغة يونيكود موحّدة */
export function normPass(v) {
  if (typeof v !== 'string') return v;
  return v.normalize('NFC').trim()
    .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x06f0));
}
const flipCase = (c) => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase());
/** أخطاء الكتابة الشائعة على الهاتف والآيباد: الحرف الأول كبير تلقائياً، أو Caps Lock.
 *  تُجرَّب فقط إن لم تطابق كما كُتبت، ولا تُحسب إلا محاولة خاطئة واحدة. */
export function passVariants(v) {
  if (typeof v !== 'string' || !v) return [v];
  const n = normPass(v);
  const out = [v, n];
  if (n) out.push(flipCase(n[0]) + n.slice(1), [...n].map(flipCase).join(''));
  return [...new Set(out)];
}
async function matchPassword(pass, hash) {
  for (const v of passVariants(pass)) if (await verifyPassword(v, hash)) return true;
  return false;
}

export function createPlatform({ db, now = () => new Date(), newId = () => crypto.randomUUID(), pepper = null, log = console, passwordIterations, readInvoice = null, readMenu = null, advisorModel = null, webpush = null, admins = [], support = null, approval = false, freeTier = true, adminReset = null } = {}) {
  const push = createPush({ db, now, log, webpush });
  /** ما تشوفه خدمات المقهى (رسائل أبو الكوفي): الإرسال لاشتراكات هذا المقهى فقط */
  const dueChecked = new Map(); // آخر فحص للرسائل المجدولة لكل مقهى
  const pushFor = (tenantId) => ({
    ready: push.ready,
    sendMany: (subs, payloadFor, opts) => push.sendMany(subs.filter((x) => String(x._id).startsWith(`${tenantId}:`)), payloadFor, opts),
  });
  const adminSet = new Set(admins.map((e) => String(e).trim().toLowerCase()).filter(Boolean));
  const subs = createSubscriptions({ db, now, newId, admins: adminSet, enabled: approval, freeTier });
  const leads = createLeads({ db, now, audit: subs.audit });
  const qrLinks = createQrLinks({ db, now });
  const apps = new Map(); // tenantId → {app, ready}
  // أخطاء الخادم غير المتوقعة تُحفظ (14 يوماً) لتظهر في لوحة المزوّد قبل أن يبلّغ عنها مقهى
  function recordError(e, where = {}) {
    db.collection('platform_errors').insertOne({
      _id: newId(), at: now(), name: String(e?.name ?? 'Error').slice(0, 60), message: String(e?.message ?? e).slice(0, 300), ...where,
    }).catch(() => {});
  }
  const appLog = (tenantId) => ({ ...log, error: (e) => { log.error?.(e); recordError(e, { tenantId }); } });
  const ipFails = new Map(); // ip → {count, since}

  function tenantApp(tenantId) {
    let entry = apps.get(tenantId);
    if (entry) {
      apps.delete(tenantId); apps.set(tenantId, entry); // الأحدث استخداماً في النهاية
      return entry;
    }
    const app = createApp({ db: scopeDb(db, tenantId), now, newId, pepper, log: appLog(tenantId), readInvoice, readMenu, advisorModel, push: pushFor(tenantId) });
    entry = { app, ready: app.start().catch((e) => log.error?.(e)) };
    apps.set(tenantId, entry);
    if (apps.size > MAX_CACHED_APPS) apps.delete(apps.keys().next().value);
    return entry;
  }

  // مقهى موقوف من لوحة المزوّد: يُرفض كل طلب له. الحالة تُخزَّن 30 ثانية لتقليل القراءات
  const disabledCache = new Map(); // tenantId → {disabled, at}
  async function isDisabled(tenantId) {
    const c = disabledCache.get(tenantId);
    if (c && Date.now() - c.at < 30_000) return c.disabled;
    const t = await db.collection('tenants').findOne({ _id: tenantId }, { projection: { disabled: 1 } });
    const disabled = !!t?.disabled;
    disabledCache.set(tenantId, { disabled, at: Date.now() });
    if (disabledCache.size > 5000) disabledCache.clear();
    return disabled;
  }

  async function appFor(tenantId) {
    const entry = tenantApp(tenantId);
    await entry.ready;
    return entry.app;
  }

  // ---------------------------------------------------------------- تحقق
  function email(v) {
    const e = str(v, { field: 'email', min: 5, max: 120 }).toLowerCase().replace(/\s/g, '');
    if (!/^[^@]+@[^@]+\.[a-z]{2,}$/i.test(e)) throw bad('INVALID_EMAIL');
    return e;
  }
  function password(v) {
    v = normPass(v);
    if (typeof v !== 'string' || v.length < 8 || v.length > 128) throw bad('WEAK_PASSWORD');
    if (/^\d+$/.test(v) || new Set(v).size < 4) throw bad('WEAK_PASSWORD');
    return v;
  }

  function checkIp(ip) {
    const f = ipFails.get(ip);
    if (f && Date.now() - f.since < IP_WINDOW_MS && f.count >= IP_MAX) throw new AppError(429, 'TOO_MANY_ATTEMPTS');
  }
  function failIp(ip) {
    const f = ipFails.get(ip);
    if (!f || Date.now() - f.since >= IP_WINDOW_MS) ipFails.set(ip, { count: 1, since: Date.now() });
    else f.count += 1;
    if (ipFails.size > 5000) ipFails.clear();
  }

  // ---------------------------------------------------------------- الأجهزة
  async function createDevice(account) {
    const token = randomToken(32);
    await db.collection('devices').insertOne({
      _id: await sha256(token), tenantId: account.tenantId, accountId: account._id,
      createdAt: now(), expiresAt: new Date(now().getTime() + DEVICE_DAYS * 86400_000),
    });
    return token;
  }

  // إضافات الحساب (المستشار الذكي) تُخزَّن 20 ثانية؛ تُمسح عند تغييرها من لوحة المزوّد
  const addonCache = new Map();
  async function advisorAddon(accountId) {
    const c = addonCache.get(accountId);
    if (c && now().getTime() - c.at < 20_000) return c.v;
    const acc = await db.collection('accounts').findOne({ _id: accountId }, { projection: { addons: 1 } });
    const a = acc?.addons?.advisor;
    const v = { enabled: !!a?.enabled && (!a.until || new Date(a.until) > now()), until: a?.until ?? null, limit: a?.limit ?? null };
    addonCache.set(accountId, { at: now().getTime(), v });
    if (addonCache.size > 5000) addonCache.clear();
    return v;
  }

  async function resolveDevice(token) {
    if (typeof token !== 'string' || token.length !== 64) return null;
    const d = await db.collection('devices').findOne({ _id: await sha256(token) });
    if (!d || d.expiresAt <= now()) return null;
    return d;
  }

  /** بطاقة ولاء زبون لمسار عام: بخطة المقهى الحالية (الأساسي بلا نقاط ولا عروض) */
  async function cardFor(tenantId, customerId) {
    const owner = await db.collection('accounts').findOne({ $or: [{ tenantId }, { branches: tenantId }] }, { projection: { email: 1, sub: 1, createdAt: 1 } });
    const app = await appFor(tenantId);
    app.ctx.plan = subs.stateOf(owner).plan;
    return app.ctx.services.sales.customerCard(customerId);
  }

  /** دليل تطبيق المقهى وأيقونته لصفحات الزبون: k = q (منيو الطاولة) أو c («بطاقتي») */
  async function appInstall(q, icon) {
    const t = typeof q.t === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(q.t) ? q.t : null;
    const link = !t ? null : q.k === 'c' ? await db.collection('card_links').findOne({ _id: t }) : q.k === 'q' ? await db.collection('qr_links').findOne({ token: t }) : null;
    if (!link || await isDisabled(link.tenantId)) throw new AppError(404, 'NOT_FOUND');
    const st = await db.collection('settings').findOne({ _id: `${link.tenantId}:store` }, { projection: { name: 1, logo: 1 } });
    const name = String(st?.name ?? 'المقهى');
    const logo = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(st?.logo?.src ?? '');
    const base = `/api/app/icon?k=${q.k}&t=${t}`;
    if (icon) {
      if (q.f === 'img') {
        if (!logo) throw new AppError(404, 'NOT_FOUND');
        return { status: 200, raw: { type: logo[1], body: Buffer.from(logo[2], 'base64'), maxAge: 86400 } };
      }
      const x = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
      const svg = logo
        ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#ffffff"/><image href="${logo[0]}" x="72" y="72" width="368" height="368" preserveAspectRatio="xMidYMid meet"/></svg>`
        : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#073c3c"/><text x="256" y="330" font-size="240" font-family="Tahoma, Arial, sans-serif" font-weight="700" fill="#e8f3c4" text-anchor="middle">${x([...name.trim()][0] ?? '☕')}</text></svg>`;
      return { status: 200, raw: { type: 'image/svg+xml', body: svg, maxAge: 86400 } };
    }
    const manifest = {
      name, short_name: [...name].length > 14 ? [...name].slice(0, 14).join('') : name, lang: 'ar', dir: 'rtl',
      id: `/?mc${q.k}=${t}`, start_url: `/?mc${q.k}=${t}`, scope: '/', display: 'standalone', orientation: 'portrait',
      background_color: '#ffffff', theme_color: '#073c3c',
      icons: [{ src: `${base}&f=svg`, sizes: 'any', type: 'image/svg+xml', purpose: 'any' }, ...(logo ? [{ src: `${base}&f=img`, sizes: '256x256', type: logo[1] }] : [])],
    };
    return { status: 200, raw: { type: 'application/manifest+json; charset=utf-8', body: JSON.stringify(manifest), maxAge: 300 } };
  }

  async function shopInfo(tenantId) {
    const t = await db.collection('tenants').findOne({ _id: tenantId });
    if (!t) return null;
    const s = await db.collection('settings').findOne({ _id: `${tenantId}:store` }, { projection: { name: 1, logo: 1 } });
    return { id: t._id, name: s?.name ?? t.name, logo: s?.logo?.src ?? null, ...(t.disabled ? { disabled: true } : {}) };
  }

  // ---------------------------------------------------------------- الحساب
  async function signup(body = {}, ip) {
    checkIp(ip);
    const shopName = str(body.shopName, { field: 'shopName', min: 2, max: 60 });
    const ownerName = str(body.ownerName, { field: 'ownerName', min: 2, max: 40 });
    const mail = email(body.email);
    const pass = password(body.password);
    body = { ...body, pin: normalizePin(body.pin) };
    if (!validPin(body.pin)) throw bad('WEAK_PIN');

    const tenantId = newId();
    const account = {
      _id: newId(), email: mail, name: ownerName, tenantId, role: 'owner',
      passwordHash: await hashPassword(pass, passwordIterations ? { iterations: passwordIterations } : undefined),
      failedLogins: 0, lockedUntil: null, createdAt: now(), lastLoginAt: now(),
    };
    try {
      await db.collection('accounts').insertOne(account);
    } catch (e) {
      if (isDup(e)) { failIp(ip); throw conflict('EMAIL_IN_USE'); }
      throw e;
    }
    try {
      await db.collection('tenants').insertOne({ _id: tenantId, name: shopName, ownerAccountId: account._id, createdAt: now() });
      const app = await appFor(tenantId);
      await app.ctx.services.auth.setup({ storeName: shopName, ownerName, pin: body.pin, seed: body.seed !== false });
      const staff = await app.ctx.services.auth.login({ pin: body.pin }, ip);
      const device = await createDevice(account);
      if (body.ref) await subs.linkReferral(account._id, body.ref).catch(() => null);
      return { status: 200, body: { shop: { id: tenantId, name: shopName, subscription: subs.stateOf(account) }, employee: staff.employee }, setDevice: device, setToken: staff.token };
    } catch (e) {
      // لا نترك حساباً بلا مقهى
      await db.collection('accounts').deleteOne({ _id: account._id }).catch(() => {});
      await db.collection('tenants').deleteOne({ _id: tenantId }).catch(() => {});
      apps.delete(tenantId);
      throw e;
    }
  }

  async function login(body = {}, ip) {
    checkIp(ip);
    let mail;
    try { mail = email(body.email); } catch { failIp(ip); throw new AppError(401, 'BAD_CREDENTIALS'); }
    const pass = typeof body.password === 'string' ? body.password.slice(0, 128) : '';
    const acc = await db.collection('accounts').findOne({ email: mail });
    if (!acc) {
      await verifyPassword(pass, DUMMY_HASH); // زمن استجابة مماثل: لا يكشف وجود البريد
      failIp(ip);
      throw new AppError(401, 'BAD_CREDENTIALS');
    }
    if (acc.lockedUntil && acc.lockedUntil > now()) {
      throw new AppError(429, 'ACCOUNT_LOCKED', String(Math.ceil((acc.lockedUntil - now()) / 60000)));
    }
    if (!(await matchPassword(pass, acc.passwordHash))) {
      failIp(ip);
      const fails = (acc.failedLogins ?? 0) + 1;
      const lock = fails >= MAX_FAILS;
      await db.collection('accounts').updateOne({ _id: acc._id }, { $set: {
        failedLogins: lock ? 0 : fails, lockedUntil: lock ? new Date(now().getTime() + LOCK_MS) : acc.lockedUntil ?? null,
      } });
      throw new AppError(401, 'BAD_CREDENTIALS');
    }
    await db.collection('accounts').updateOne({ _id: acc._id }, { $set: { failedLogins: 0, lockedUntil: null, lastLoginAt: now() } });
    const device = await createDevice(acc);
    return { status: 200, body: { shop: { ...(await shopInfo(acc.tenantId)), subscription: subs.stateOf(acc) }, mustChangePassword: !!acc.mustChangePassword }, setDevice: device, setToken: null };
  }

  async function changePassword(device, actor, body = {}) {
    if (!actor || actor.role !== 'owner') throw new AppError(403, 'FORBIDDEN', 'account.password');
    const acc = await db.collection('accounts').findOne({ _id: device.accountId });
    if (!acc || !(await matchPassword(String(body.current ?? ''), acc.passwordHash))) throw new AppError(400, 'WRONG_PASSWORD');
    const next = password(body.next);
    await db.collection('accounts').updateOne({ _id: acc._id }, { $set: {
      passwordHash: await hashPassword(next, passwordIterations ? { iterations: passwordIterations } : undefined), passwordChangedAt: now(), mustChangePassword: false,
    } });
    // تسجيل خروج كل الأجهزة الأخرى
    await db.collection('devices').deleteMany({ accountId: acc._id, _id: { $ne: device._id } });
    return { status: 200, body: { ok: true } };
  }

  // ---------------------------------------------------------------- التوجيه
  /**
   * @param {{method, path, query?, body?, token?, deviceToken?, ip?}} req
   * @returns {Promise<{status, body, setToken?, setDevice?}>}
   */
  /** إعادة تعيين كلمة مرور المزوّد عند نسيانها: متغير PLATFORM_RESET_PASSWORD بصيغة «البريد:كلمة مؤقتة».
   *  للبريد في PLATFORM_ADMINS فقط، تُطبَّق مرة واحدة لكل قيمة (بصمتها في platform_resets)، وتلزم تغيير كلمة المرور بعد الدخول. */
  let resetDone = null;
  async function applyAdminReset() {
    if (typeof adminReset !== 'string' || !adminReset.includes(':')) return;
    const i = adminReset.indexOf(':');
    const mail = adminReset.slice(0, i).trim().toLowerCase();
    const temp = normPass(adminReset.slice(i + 1));
    if (!adminSet.has(mail) || temp.length < 8) { log.warn?.('PLATFORM_RESET_PASSWORD ignored'); return; }
    const mark = await sha256(`reset:${adminReset}`);
    if (await db.collection('platform_resets').findOne({ _id: mark })) return;
    const r = await db.collection('accounts').updateOne({ email: mail }, { $set: {
      passwordHash: await hashPassword(temp, passwordIterations ? { iterations: passwordIterations } : undefined),
      mustChangePassword: true, failedLogins: 0, lockedUntil: null, passwordResetAt: now(), passwordResetBy: 'env',
    } });
    await db.collection('platform_resets').insertOne({ _id: mark, email: mail, at: now(), matched: r.matchedCount });
    log.warn?.(`platform password reset applied for ${mail} (matched ${r.matchedCount})`);
  }

  async function handle(req) {
    await (resetDone ??= applyAdminReset().catch((e) => { log.error?.('admin reset failed', e?.message); }));
    const ip = req.ip ?? 'local';
    const key = `${req.method} ${req.path}`;
    try {
      if (req.path.startsWith('/api/platform/')) return await platformAdmin.handle({ ...req, ip });
      if (key === 'GET /api/support') return { status: 200, body: { whatsapp: (await leads.site()).whatsapp || support } };
      // الموقع التعريفي: محتواه العام، وطلب «احجز عرضك المجاني» (بلا جهاز ولا حساب)
      if (key === 'GET /api/site') { const st = await leads.site(); return { status: 200, body: { ...st, whatsapp: st.whatsapp || support } }; }
      if (key === 'POST /api/leads') return { status: 200, body: await leads.submit(req.body, ip) };
      if (key === 'POST /api/account/signup') return await signup(req.body, ip);
      if (key === 'POST /api/account/login') return await login(req.body, ip);

      // «البيجر»: الزبون يمسح رمز طلبه من شاشة الكاشير ويتابعه من أي مكان، بلا تطبيق ولا حساب.
      // الرابط لا يُخمَّن (24 حرفاً)، يعرض رقم الطلب ومرحلة تحضيره فقط، وينتهي بعد 12 ساعة.
      // «بطاقتي»: رابط دائم لبطاقة ولاء الزبون يرسله المقهى بواتساب (لا يُخمَّن)
      if (key === 'GET /api/card') {
        const link = typeof req.query?.t === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(req.query.t) ? await db.collection('card_links').findOne({ _id: req.query.t }) : null;
        if (!link || await isDisabled(link.tenantId)) throw new AppError(404, 'CARD_NOT_FOUND');
        const card = await cardFor(link.tenantId, link.customerId);
        if (!card) throw new AppError(404, 'CARD_NOT_FOUND');
        return { status: 200, body: card };
      }
      // «أضف للشاشة الرئيسية» من صفحة الزبون (2026-12-07): التطبيق يفتح منيو المقهى (أو «بطاقتي») بشعار المقهى واسمه، مو موقع مور كاش
      if (key === 'GET /api/app/manifest' || key === 'GET /api/app/icon') return await appInstall(req.query ?? {}, key === 'GET /api/app/icon');
      // إشعارات تلفون الزبون: المفتاح العام، والاشتراك من صفحة الطلب / البيجر / «بطاقتي»، والإيقاف
      if (key === 'GET /api/push/key') return { status: 200, body: { key: push.ready() ? (await push.keys()).publicKey : null } };
      if (key === 'POST /api/push/unsubscribe') return { status: 200, body: await push.unsubscribe(req.body?.endpoint) };
      if (key === 'POST /api/push/subscribe') {
        checkIp(ip);
        const b = req.body ?? {};
        const t = typeof b.t === 'string' && push.TOKEN_RE.test(b.t) ? b.t : null;
        if (!t) throw new AppError(404, 'NOT_FOUND');
        let where = null;
        if (b.kind === 'card') {
          const link = await db.collection('card_links').findOne({ _id: t });
          if (link) where = { tenantId: link.tenantId, customerId: link.customerId, openUrl: `/#/c/${t}` };
        } else if (b.kind === 'pager') {
          const link = await db.collection('pager_links').findOne({ _id: t });
          const r = link && now() - new Date(link.createdAt) <= PAGER_TTL_MS ? await db.collection('receipts').findOne({ tenantId: link.tenantId, _id: link.receiptId }, { projection: { customerId: 1 } }) : null;
          if (r) where = { tenantId: link.tenantId, receiptId: r._id, customerId: r.customerId ?? null, openUrl: `/#/p/${t}` };
        } else if (b.kind === 'qr') {
          const link = await qrLinks.resolve(t, ip, { requireNetwork: false });
          const g = typeof b.g === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(b.g) ? b.g : null;
          const c = g ? await db.collection('customers').findOne({ tenantId: link.tenantId, guestKey: g }, { projection: { _id: 1 } }) : null;
          where = { tenantId: link.tenantId, guestKey: g, customerId: c?._id ?? null, openUrl: `/#/q/${t}` };
        }
        if (!where || await isDisabled(where.tenantId)) throw new AppError(404, 'NOT_FOUND');
        return { status: 200, body: await push.subscribe(where, b.subscription) };
      }
      if (key === 'GET /api/pager') {
        const link = typeof req.query?.t === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(req.query.t) ? await db.collection('pager_links').findOne({ _id: req.query.t }) : null;
        if (!link || now() - new Date(link.createdAt) > PAGER_TTL_MS) throw new AppError(404, 'PAGER_EXPIRED');
        if (await isDisabled(link.tenantId)) throw new AppError(404, 'PAGER_EXPIRED');
        const r = await db.collection('receipts').findOne({ tenantId: link.tenantId, _id: link.receiptId });
        if (!r) throw new AppError(404, 'PAGER_EXPIRED');
        const shop = await db.collection('tenants').findOne({ _id: link.tenantId }, { projection: { name: 1 } });
        const st = await db.collection('settings').findOne({ _id: `${link.tenantId}:store` }, { projection: { name: 1, logo: 1 } });
        const cancelled = r.prep?.status === 'cancelled' || (r.cancelled?.full ?? false);
        return { status: 200, body: {
          shop: st?.name ?? shop?.name ?? '', logo: st?.logo?.src ?? null, number: r.number, createdAt: r.createdAt, status: cancelled ? 'cancelled' : r.prep?.status ?? 'served',
          readyAt: r.prep?.status === 'ready' ? r.prep.updatedAt : null, items: r.lines.reduce((a, l) => a + l.qty, 0),
          card: r.customerId ? await cardFor(link.tenantId, r.customerId).catch(() => null) : null,
        } };
      }

      // «اطلب من الطاولة»: الزبون بلا حساب ولا جهاز مرتبط؛ رمز الطاولة + شبكة المقهى نفسها
      if (req.path.startsWith('/api/qr/')) {
        const q = req.query ?? {};
        // المنيو و«بطاقتي» وحالة الطلبات من أي شبكة (2026-12-07)؛ الإرسال والتعديل من شبكة المقهى إلا إذا فتحه صاحب المقهى (qrOrderFrom)
        const link = await qrLinks.resolve(req.method === 'POST' ? req.body?.t : q.t, ip, { requireNetwork: false });
        if (await isDisabled(link.tenantId)) throw new AppError(403, 'QR_DISABLED');
        // اشتراك المقهى (أو حساب المالك للفرع) لازم يكون فعّالاً حتى يستقبل طلبات الطاولات
        const owner = await db.collection('accounts').findOne({ $or: [{ tenantId: link.tenantId }, { branches: link.tenantId }] }, { projection: { email: 1, sub: 1 } });
        if (!['active', 'trial'].includes(subs.stateOf(owner).status)) throw new AppError(403, 'QR_DISABLED');
        const svc = (await appFor(link.tenantId)).ctx.services.qr;
        if (key === 'GET /api/qr/info') return { status: 200, body: await svc.info(link.tableId, link.onNetwork) };
        // «وين قاعد؟» (2026-12-07): سفري وطاولات المقهى برموزها، حتى الزبون يبدّل من نفس الصفحة بدل ما يبقى على طاولة الرابط المحفوظ
        if (key === 'GET /api/qr/places') {
          const st = await db.collection('settings').findOne({ _id: `${link.tenantId}:store` }, { projection: { floor: 1 } });
          const tables = (st?.floor?.tables ?? []).filter((t) => t.kind === 'table');
          const links = new Map((await db.collection('qr_links').find({ tenantId: link.tenantId }).toArray()).map((l) => [l.tableId, l.token]));
          const places = [{ id: 'takeaway', name: 'سفري', takeaway: true }, ...tables.map((t) => ({ id: t.id, name: t.name }))]
            .filter((p) => links.has(p.id));
          // «مشغولة»: عليها حساب مفتوح لغير هذا الجهاز → الزبون يأكد قبل يختارها
          const g = typeof q.g === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(q.g) ? q.g : null;
          const busy = g ? await svc.busyTables(g) : new Set();
          const placesOut = places.map((p) => ({ token: links.get(p.id), name: p.name, takeaway: !!p.takeaway, current: p.id === link.tableId, ...(busy.has(p.id) ? { busy: true } : {}) }));
          return { status: 200, body: placesOut };
        }
        if (key === 'GET /api/qr/menu') return { status: 200, body: await svc.menu(link.tableId) };
        if (key === 'GET /api/qr/images') return { status: 200, body: await (await appFor(link.tenantId)).ctx.services.catalog.images() };
        if (key === 'POST /api/qr/order') { await svc.requireOrderNetwork(link.onNetwork); return { status: 200, body: await svc.submit(link.tableId, req.body, { ipKey: link.key, offNetwork: !link.onNetwork }) }; }
        if (key === 'POST /api/qr/edit') { await svc.requireOrderNetwork(link.onNetwork); return { status: 200, body: await svc.edit(link.tableId, req.body) }; }
        if (key === 'GET /api/qr/status') return { status: 200, body: await svc.guestOrders(link.tableId, q.g) };
        if (key === 'GET /api/qr/me') { (await appFor(link.tenantId)).ctx.plan = subs.stateOf(owner).plan; return { status: 200, body: { card: await svc.guestCard(link.tableId, q.g) } }; }
        return { status: 404, body: { error: 'NOT_FOUND' } };
      }

      const device = await resolveDevice(req.deviceToken);
      if (device) await qrLinks.touchDevice(device, ip).catch(() => {});

      if (key === 'POST /api/account/logout') {
        if (device) {
          await db.collection('devices').deleteOne({ _id: device._id });
          if (req.token) await (await appFor(device.tenantId)).handle({ ...req, method: 'POST', path: '/api/auth/logout' });
        }
        return { status: 200, body: { ok: true }, setDevice: null, setToken: null };
      }

      if (key === 'GET /api/state') {
        const shop = device ? await shopInfo(device.tenantId) : null;
        if (!shop) return { status: 200, body: { shop: null, employee: null }, ...(req.deviceToken ? { setDevice: null } : {}) };
        shop.subscription = await subs.stateForAccount(device.accountId);
        const r = await (await appFor(device.tenantId)).handle(req);
        return { ...r, body: { shop, employee: r.body?.employee ?? null } };
      }

      if (!device) return { status: 401, body: { error: 'NO_SHOP' }, ...(req.deviceToken ? { setDevice: null } : {}) };
      if (await isDisabled(device.tenantId)) return { status: 403, body: { error: 'SHOP_DISABLED' } };
      const app = await appFor(device.tenantId);

      // صفحة الاشتراك: تعمل دائماً على الجهاز المرتبط (كلمة مرور الحساب أُدخلت عند ربطه)
      if (key === 'GET /api/subscription') return { status: 200, body: await subs.clientInfo(device) };
      if (key === 'POST /api/subscription/request') return { status: 200, body: await subs.submitRequest(device, req.body, await shopInfo(device.tenantId)) };
      const gateSt = key === 'POST /api/account/password' ? null : await subs.gate(device, req);
      const plan = gateSt?.plan ?? 'plus';
      const trial = !!gateSt?.auto; // التجربة التلقائية = بلس بحدود صغيرة (TRIAL_LIMITS)

      if (key === 'POST /api/account/password') {
        const actor = await app.ctx.services.auth.resolve(req.token);
        return await changePassword(device, actor, req.body);
      }
      if (key === 'GET /api/account/branches') return { status: 200, body: await branches.list(device, req.token) };
      if (key === 'POST /api/account/branches') return { status: 200, body: await branches.create(device, req.token, req.body) };
      if (key === 'GET /api/account/branches/report') return { status: 200, body: await branches.report(device, req.token, req.query ?? {}) };
      if (key === 'POST /api/account/branches/switch') {
        const r = await branches.switchTo(device, req.token, req.body);
        if (req.token) await app.handle({ ...req, method: 'POST', path: '/api/auth/logout' }).catch(() => {});
        return { status: 200, body: r, setToken: null };
      }
      if (key === 'GET /api/account') {
        const actor = await app.ctx.services.auth.resolve(req.token);
        if (!actor || actor.role !== 'owner') throw new AppError(403, 'FORBIDDEN', 'account.view');
        const acc = await db.collection('accounts').findOne({ _id: device.accountId }, { projection: { email: 1, name: 1, createdAt: 1 } });
        return { status: 200, body: { email: acc?.email ?? null, name: acc?.name ?? null } };
      }
      // «بطاقتي»: رابط بطاقة ولاء لعميل (من صفحة العملاء، يُرسل له بواتساب)، رابط واحد دائم لكل عميل
      const cardM = /^\/api\/customers\/([A-Za-z0-9_-]{1,64})\/card-link$/.exec(req.path);
      if (req.method === 'POST' && cardM) {
        const actor = await app.ctx.services.auth.resolve(req.token);
        if (!actor || !can(actor.role, 'customers.manage')) throw new AppError(403, 'FORBIDDEN', 'customers.manage');
        const c = await db.collection('customers').findOne({ tenantId: device.tenantId, _id: cardM[1] }, { projection: { _id: 1 } });
        if (!c) throw new AppError(404, 'NOT_FOUND');
        const prev = await db.collection('card_links').findOne({ tenantId: device.tenantId, customerId: c._id });
        if (prev) return { status: 200, body: { token: prev._id } };
        const doc = { _id: randomToken(18), tenantId: device.tenantId, customerId: c._id, createdAt: now() };
        try { await db.collection('card_links').insertOne(doc); } catch (e) {
          if (!isDup(e)) throw e;
          return { status: 200, body: { token: (await db.collection('card_links').findOne({ tenantId: device.tenantId, customerId: c._id }))._id } };
        }
        return { status: 200, body: { token: doc._id } };
      }

      // «البيجر»: رابط متابعة لطلب دُفع (من شاشة «تم الدفع»)، مرة واحدة لكل إيصال، مجاني في كل النسخ
      const pagerM = /^\/api\/pos\/pager\/([A-Za-z0-9_-]{1,64})$/.exec(req.path);
      if (req.method === 'POST' && pagerM) {
        const actor = await app.ctx.services.auth.resolve(req.token);
        if (!actor || !can(actor.role, 'pos.sell')) throw new AppError(403, 'FORBIDDEN', 'pos.sell');
        const r = await db.collection('receipts').findOne({ tenantId: device.tenantId, _id: pagerM[1], type: 'sale' }, { projection: { _id: 1 } });
        if (!r) throw new AppError(404, 'RECEIPT_NOT_FOUND');
        const prev = await db.collection('pager_links').findOne({ tenantId: device.tenantId, receiptId: r._id });
        if (prev && now() - new Date(prev.createdAt) <= PAGER_TTL_MS) return { status: 200, body: { token: prev._id } };
        const doc = { _id: randomToken(18), tenantId: device.tenantId, receiptId: r._id, createdAt: now() };
        try {
          if (prev) await db.collection('pager_links').deleteOne({ _id: prev._id });
          await db.collection('pager_links').insertOne(doc);
        } catch (e) {
          if (!isDup(e)) throw e;
          return { status: 200, body: { token: (await db.collection('pager_links').findOne({ tenantId: device.tenantId, receiptId: r._id }))._id } };
        }
        return { status: 200, body: { token: doc._id } };
      }

      // رموز QR لطاولات الخريطة (من الإدارة): عرضها للطباعة، وتغيير رمز طاولة
      if (key === 'GET /api/admin/qr-links' || key === 'POST /api/admin/qr-links/rotate') {
        const actor = await app.ctx.services.auth.resolve(req.token);
        if (!actor || !can(actor.role, 'admin.catalog')) throw new AppError(403, 'FORBIDDEN', 'admin.catalog');
        if (key === 'POST /api/admin/qr-links/rotate') return { status: 200, body: await qrLinks.rotate(device.tenantId, req.body?.tableId) };
        const st = await db.collection('settings').findOne({ _id: `${device.tenantId}:store` }, { projection: { floor: 1 } });
        const tables = (st?.floor?.tables ?? []).filter((t) => t.kind === 'table');
        return { status: 200, body: await qrLinks.list(device.tenantId, tables) };
      }
      if (req.path === '/api/setup') return { status: 404, body: { error: 'NOT_FOUND' } };
      // المستشار الذكي: ضمن «بلس» (2026-12-07). الإضافة القديمة على «الكاملة» تبقى شغّالة لحد ما تخلص مدتها (الفروع تتبع الحساب)
      if (req.path === '/api/advisor' || req.path.startsWith('/api/advisor/')) {
        const cfg = req.method === 'GET' ? await subs.config() : null;
        const legacy = plan === 'full' ? await advisorAddon(device.accountId) : { enabled: false };
        const viaPlan = plan === 'plus' ? { enabled: true, until: gateSt?.until ?? null, limit: trial ? TRIAL_LIMITS.advisor : PLUS_LIMITS.advisor, trial } : null;
        const advisor = { ...(viaPlan ?? legacy), ...(cfg ? { price: cfg.plans?.plusMonth ?? null, whatsapp: cfg.whatsapp || support || null } : {}) };
        return await app.handle({ ...req, plan, trial, addons: { advisor } });
      }
      // رسائل أبو الكوفي المجدولة: تُرسل مع أول طلب من أجهزة المقهى بعد موعدها (مرة بالدقيقة على الأكثر لكل مقهى)
      if (plan === 'plus' && push.ready() && now().getTime() - (dueChecked.get(device.tenantId) ?? 0) > 60_000) {
        dueChecked.set(device.tenantId, now().getTime());
        app.ctx.plan = plan; app.ctx.trial = trial;
        await app.ctx.services.messages.dispatchDue().catch((e) => log.warn?.('messages dispatch failed', e?.message));
      }
      const out = await app.handle({ ...req, plan, trial });
      // البيجر: «جاهز» من شاشة التحضير → إشعار لتلفونات اشتركت من بيجر هذا الإيصال (يرن والصفحة مسكّرة)
      const advM = req.method === 'POST' && /^\/api\/kds\/([A-Za-z0-9_-]{1,64})\/advance$/.exec(req.path);
      if (advM && out.status === 200 && out.body?.advanced && out.body.status === 'ready' && push.ready()) {
        const r = await db.collection('receipts').findOne({ tenantId: device.tenantId, _id: advM[1] }, { projection: { number: 1 } });
        if (r) await push.pagerReady(device.tenantId, r, (await shopInfo(device.tenantId))?.name);
      }
      return out;
    } catch (e) {
      if (e instanceof AppError) return { status: e.status, body: { error: e.code, detail: e.detail } };
      log.error?.(e);
      recordError(e, { path: req.path, method: req.method });
      return { status: 500, body: { error: 'INTERNAL' } };
    }
  }

  // الإيقاف يسري فوراً على هذه النسخة من الخادم، وخلال 30 ثانية على غيرها
  const branches = createBranches({ db, now, newId, appFor, forgetApp: (id) => apps.delete(id) });
  const platformAdmin = createPlatformAdmin({ db, now, newId, admins, passwordIterations, checkIp, failIp, onTenantChange: (id) => { disabledCache.delete(id); apps.delete(id); addonCache.clear(); }, log, subs, leads, shopApp: appFor, advisorReady: !!advisorModel });

  return { handle, appFor };
}
