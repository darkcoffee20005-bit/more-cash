// لوحة مزوّد الخدمة (أنت): ترى كل المقاهي ونشاطها، توقف حساباً أو تفعّله، وتنشئ كلمة مرور مؤقتة لصاحب مقهى نسيها.
// الدخول: بريد وكلمة مرور حساب مقهى موجود، بشرط أن يكون البريد ضمن PLATFORM_ADMINS (متغير بيئة).
// هذه الطبقة الوحيدة التي تقرأ بيانات كل المقاهي معاً — للقراءة الإجمالية فقط، ولا تمسّ بيانات البيع.
import { AppError, bad, id as checkId, str } from './core.js';
import { hashPassword, randomToken, sha256, verifyPassword } from './security.js';

const SESSION_HOURS = 4;
const FEATURE_NAMES = { inventory: 'المخزون', expenses: 'المصروفات', hr: 'الموظفين', qr: 'طلب الطاولة', branches: 'الفروع', scan: 'قراءة الصور', loyalty: 'الولاء والكوبونات', items: 'أكثر من 30 صنف', other: 'ميزات أخرى' };
const DUMMY_HASH = 'pbkdf2$210000$00000000000000000000000000000000$0000000000000000000000000000000000000000000000000000000000000000';

export function createPlatformAdmin({ db, now, newId = () => crypto.randomUUID(), admins = [], passwordIterations, checkIp, failIp, onTenantChange = () => {}, log = console, subs = null, leads = null, shopApp = null, advisorReady = false }) {
  const allowed = new Set(admins.map((e) => String(e).trim().toLowerCase()).filter(Boolean));
  const sessions = () => db.collection('platform_sessions');
  const hashOpts = passwordIterations ? { iterations: passwordIterations } : undefined;

  async function login(body = {}, ip) {
    checkIp(ip);
    const mail = String(body.email ?? '').trim().toLowerCase().replace(/\s/g, '');
    const pass = typeof body.password === 'string' ? body.password.slice(0, 128) : '';
    const acc = allowed.has(mail) ? await db.collection('accounts').findOne({ email: mail }) : null;
    // نفس زمن الاستجابة سواء كان البريد مسموحاً أم لا
    const okPass = await verifyPassword(pass, acc?.passwordHash ?? DUMMY_HASH);
    if (!acc || !okPass) { failIp(ip); throw new AppError(401, 'BAD_CREDENTIALS'); }
    const token = randomToken(32);
    await sessions().insertOne({ _id: await sha256(token), email: mail, createdAt: now(), expiresAt: new Date(now().getTime() + SESSION_HOURS * 3600_000) });
    log.warn?.(`platform login: ${mail}`);
    return { status: 200, body: { email: mail }, setPlatform: token };
  }

  async function resolve(token) {
    if (typeof token !== 'string' || token.length !== 64) return null;
    const s = await sessions().findOne({ _id: await sha256(token) });
    if (!s || s.expiresAt <= now() || !allowed.has(s.email)) return null;
    return s;
  }

  async function shops({ search = '' } = {}) {
    const tenants = await db.collection('tenants').find({}).sort({ createdAt: -1 }).limit(2000).toArray();
    const accounts = await db.collection('accounts').find({}).project({ email: 1, name: 1, tenantId: 1, branches: 1, lastLoginAt: 1, sub: 1, createdAt: 1, signals: 1, referredBy: 1, ref: 1, addons: 1 }).limit(5000).toArray();
    const pendingReq = new Set((await db.collection('sub_requests').find({ status: 'pending' }).project({ tenantId: 1 }).toArray()).map((r) => r.tenantId));
    // الفروع: كل فرع مقهى مستقل يعود لنفس حساب المالك
    const byTenant = new Map();
    for (const a of accounts) for (const t of [a.tenantId, ...(a.branches ?? [])]) byTenant.set(t, a);
    const since = new Date(now().getTime() - 30 * 86400_000);
    const q = String(search).trim().toLowerCase();
    const month = new Date(now().getTime() + 180 * 60000).toISOString().slice(0, 7);
    const advUse = new Map((await db.collection('counters').find({ _id: { $regex: `:advisor:${month}$` } }).toArray()).map((c) => [c.tenantId, c]));
    const rows = [];
    for (const t of tenants) {
      const acc = byTenant.get(t._id);
      if (q && !`${t.name} ${acc?.email ?? ''} ${acc?.name ?? ''}`.toLowerCase().includes(q)) continue;
      const [last, sales30, devices, sales7, items] = await Promise.all([
        db.collection('receipts').find({ tenantId: t._id, type: 'sale' }).sort({ createdAt: -1 }).limit(1).project({ createdAt: 1 }).toArray(),
        db.collection('receipts').countDocuments({ tenantId: t._id, type: 'sale', createdAt: { $gte: since } }),
        db.collection('devices').countDocuments({ tenantId: t._id }),
        db.collection('receipts').countDocuments({ tenantId: t._id, type: 'sale', createdAt: { $gte: new Date(now().getTime() - 7 * 86400_000) } }),
        db.collection('items').countDocuments({ tenantId: t._id, forSale: { $ne: false }, active: { $ne: false } }),
      ]);
      const subState = subs ? subs.stateOf(acc) : null;
      const referrer = acc?.referredBy ? accounts.find((a) => a._id === acc.referredBy) : null;
      rows.push({
        id: t._id, name: t.name, ownerName: acc?.name ?? null, email: acc?.email ?? null, createdAt: t.createdAt,
        lastLoginAt: acc?.lastLoginAt ?? null, lastSaleAt: last[0]?.createdAt ?? null, sales30, devices,
        disabled: !!t.disabled, disabledReason: t.disabledReason ?? null, branchOf: t.branchOf ?? null,
        subscription: subState, pendingRequest: pendingReq.has(t._id), sales7, items,
        signals: acc?.signals ? { ...acc.signals } : null, advisor: advisorRow(acc, t._id, advUse.get(t._id), subState), referredBy: referrer ? (tenants.find((x) => x._id === referrer.tenantId)?.name ?? referrer.email) : null,
        lead: !t.branchOf ? leadScore({ sub: subState, sales7, items, signals: acc?.signals, pending: pendingReq.has(t._id) }) : null,
      });
    }
    const weekAgo = now().getTime() - 7 * 86400_000;
    return {
      rows,
      totals: { shops: rows.length, active7: rows.filter((r) => r.lastSaleAt && new Date(r.lastSaleAt).getTime() >= weekAgo).length, disabled: rows.filter((r) => r.disabled).length,
        pending: rows.filter((r) => r.subscription?.status === 'pending' && !r.branchOf).length, expired: rows.filter((r) => r.subscription?.status === 'expired' && !r.branchOf).length,
        paying: rows.filter((r) => r.subscription?.status === 'active' && !r.subscription.unlimited && !r.branchOf).length, basic: rows.filter((r) => r.subscription?.status === 'basic' && !r.branchOf).length, freeTier: !!subs?.freeTier, trial: rows.filter((r) => r.subscription?.status === 'trial' && !r.branchOf).length,
        requests: pendingReq.size, approval: !!subs?.enabled, leads: rows.filter((r) => r.lead).length,
        advisorOn: rows.filter((r) => r.advisor.enabled && !r.branchOf).length, advisorReady },
    };
  }

  /** حالة «المستشار الذكي» لحساب المقهى واستهلاك هذا الشهر (الفرع يعرض حساب مالكه) */
  /** المستشار: ضمن «بلس» (viaPlan)، أو الإضافة القديمة على «الكاملة» (addon) لحد ما تخلص */
  function advisorRow(acc, tenantId, use, st = null) {
    const a = acc?.addons?.advisor;
    const addon = !!a?.enabled && (!a.until || new Date(a.until) > now());
    const viaPlan = st?.plan === 'plus' && !st.unlimited;
    return {
      enabled: addon || viaPlan, addon, viaPlan, trial: viaPlan && !!st.auto, until: a?.until ?? null, limit: a?.limit ?? null,
      questions: use?.questions ?? 0, costUsd: use ? Math.round((use.costMicroUsd ?? 0) / 10_000) / 100 : 0,
    };
  }

  /** تفعيل/إيقاف المستشار الذكي لحساب مالك المقهى: أشهر من اليوم (0 = بلا تاريخ انتهاء) وحد أسئلة شهري */
  async function setAdvisor(tenantId, body = {}, admin) {
    const acc = await db.collection('accounts').findOne({ $or: [{ tenantId }, { branches: tenantId }] });
    if (!acc) throw new AppError(404, 'NOT_FOUND');
    const enabled = body.enabled === true;
    const months = Number.isInteger(body.months) && body.months >= 0 && body.months <= 36 ? body.months : 1;
    const limit = Number.isInteger(body.limit) && body.limit >= 10 && body.limit <= 5000 ? body.limit : null;
    const until = enabled && months ? new Date(now().getTime() + months * 30 * 86400_000) : null;
    const v = enabled ? { enabled: true, until, limit, at: now(), by: admin.email } : { ...(acc.addons?.advisor ?? {}), enabled: false, at: now(), by: admin.email };
    await db.collection('accounts').updateOne({ _id: acc._id }, { $set: { 'addons.advisor': v } });
    onTenantChange(tenantId);
    if (subs) await subs.audit(admin, enabled ? 'addon.advisor_on' : 'addon.advisor_off', { tenantId, email: acc.email, months: enabled ? months : 0, limit });
    return { ok: true, advisor: { enabled, until, limit } };
  }

  /**
   * «جاهز للاشتراك»: مقهى مجاني (أو تجربته تنتهي خلال 7 أيام) يبيع فعلاً، وقرب حد الأصناف أو جرّب ميزة مقفلة.
   * يرجع null لمن لا يحتاج اتصالاً (مشترك، أو بلا نشاط)، وإلا {score, reasons[]} للترتيب والعرض.
   */
  function leadScore({ sub, sales7, items, signals, pending }) {
    if (!sub || sub.unlimited || pending || sub.status === 'active' || (sub.status === 'trial' && !sub.auto)) return null;
    if (sub.status === 'trial' && (sub.daysLeft ?? 99) > 7) return null;
    const reasons = [];
    let score = 0;
    if (sales7 >= 20) { score += 3; reasons.push(`${sales7} فاتورة بآخر 7 أيام`); } else if (sales7 >= 5) { score += 1; reasons.push(`${sales7} فاتورة بآخر 7 أيام`); }
    if (items >= 27) { score += 2; reasons.push(`${items} صنف من 30`); }
    const tried = Object.entries(signals ?? {}).filter(([k, v]) => k !== 'lastAt' && v > 0);
    if (tried.length) { score += Math.min(4, tried.reduce((a, [, v]) => a + v, 0)); reasons.push(`حاول: ${tried.map(([k]) => FEATURE_NAMES[k] ?? k).join('، ')}`); }
    if (sub.status === 'trial') { score += 2; reasons.push(`تجربته تنتهي خلال ${sub.daysLeft} يوم`); }
    return score >= 3 ? { score, reasons } : null;
  }

  async function setDisabled(tenantId, disabled, reason, admin) {
    const id = checkId(tenantId);
    const r = await db.collection('tenants').updateOne({ _id: id }, disabled
      ? { $set: { disabled: true, disabledReason: str(reason, { field: 'reason', max: 120, optional: true }), disabledAt: now(), disabledBy: admin.email } }
      : { $set: { disabled: false, disabledReason: null, enabledAt: now(), enabledBy: admin.email } });
    if (!r.matchedCount) throw new AppError(404, 'NOT_FOUND');
    onTenantChange(id);
    return { ok: true };
  }

  /** كلمة مرور مؤقتة تُعطى لصاحب المقهى؛ تُسجّل خروج كل أجهزته، ويُطلب منه تغييرها */
  async function resetPassword(tenantId, admin) {
    const id = checkId(tenantId);
    const acc = await db.collection('accounts').findOne({ tenantId: id }) ?? await db.collection('accounts').findOne({ branches: id });
    if (!acc) throw new AppError(404, 'NOT_FOUND');
    // سهلة القراءة على الهاتف: بلا حروف ملتبسة (0/O، 1/l)
    const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
    const bytes = crypto.getRandomValues(new Uint8Array(10));
    const temp = [...bytes].map((b) => alphabet[b % alphabet.length]).join('').replace(/(.{5})/, '$1-');
    await db.collection('accounts').updateOne({ _id: acc._id }, { $set: {
      passwordHash: await hashPassword(temp, hashOpts), mustChangePassword: true, failedLogins: 0, lockedUntil: null, passwordResetAt: now(), passwordResetBy: admin.email,
    } });
    await db.collection('devices').deleteMany({ accountId: acc._id });
    return { email: acc.email, tempPassword: temp };
  }

  /** نسخة احتياطية كاملة لمقهى (وفروعه) بصيغة JSON، بلا أسرار: لا كلمات مرور ولا رموز ولا جلسات */
  const BACKUP = ['settings', 'employees', 'categories', 'items', 'variants', 'modifiers', 'discounts', 'customers', 'receipts', 'shifts', 'tickets', 'stock_moves',
    'expenses', 'attendance', 'hr_adjustments', 'leaves', 'hr_awards', 'hr_advances', 'payrolls', 'audit', 'point_moves', 'stamp_moves', 'item_images', 'qr_orders', 'qr_blocks', 'counters', 'coupons', 'coupon_uses', 'wallet_moves', 'advisor_messages', 'advisor_notes'];
  async function backup(tenantId, admin) {
    const id = checkId(tenantId);
    const t = await db.collection('tenants').findOne({ _id: id });
    if (!t) throw new AppError(404, 'NOT_FOUND');
    const data = {};
    for (const name of BACKUP) {
      const rows = await db.collection(name).find({ tenantId: id }).toArray();
      data[name] = rows.map((r) => {
        const { pinLookup, secret, ...rest } = r; // أسرار الدخول لا تخرج في النسخة
        return rest;
      });
    }
    if (subs) await subs.audit(admin, 'backup.download', { tenantId: id, shopName: t.name });
    return { format: 'morecash-backup', version: 1, exportedAt: now(), tenant: { id: t._id, name: t.name, createdAt: t.createdAt }, data };
  }

  // ---------------------------------------------------------------- ربط منيو المقهى (عن طريق الدعم)
  // الدعم يلصق منيو العميل أو يصوّره ويستورده في مقهاه مباشرة؛ يظهر في سجل عمليات المقهى باسم «الدعم الفني»
  const supportActor = (admin) => ({ id: `platform:${admin.email}`, name: 'الدعم الفني', role: 'owner' });
  async function shopCatalog(tenantId) {
    const id = checkId(tenantId);
    if (!shopApp || !(await db.collection('tenants').findOne({ _id: id }, { projection: { _id: 1 } }))) throw new AppError(404, 'NOT_FOUND');
    return { id, catalog: (await shopApp(id)).ctx.services.catalog };
  }

  // ---------------------------------------------------------------- حذف مقهى نهائياً
  // للحسابات التجريبية والمهجورة. شروط الأمان: الحظر أولاً، وكتابة اسم المقهى كما هو، ولا يُحذف حساب مزوّد.
  // حذف المقهى الرئيسي يحذف الحساب وكل فروعه؛ حذف فرع يحذف الفرع فقط.
  const TENANT_DATA = [...new Set([...BACKUP, 'devices', 'sessions', 'qr_links', 'pager_links', 'card_links', 'menu_imports', 'sub_requests'])];
  async function deleteShop(tenantId, body, admin) {
    const id = checkId(tenantId);
    const t = await db.collection('tenants').findOne({ _id: id });
    if (!t) throw new AppError(404, 'NOT_FOUND');
    if (!t.disabled) throw new AppError(409, 'DISABLE_FIRST');
    if (String(body?.confirm ?? '').trim() !== String(t.name).trim()) throw bad('CONFIRM_MISMATCH', 'confirm');
    const acc = await db.collection('accounts').findOne({ tenantId: id }) ?? await db.collection('accounts').findOne({ branches: id });
    if (acc && allowed.has(String(acc.email).toLowerCase())) throw new AppError(403, 'PROTECTED_ACCOUNT');
    const main = acc && acc.tenantId === id;
    const ids = main ? [id, ...(acc.branches ?? []).filter((b) => b !== id)] : [id];
    const names = [];
    for (const tid of ids) {
      const tt = tid === id ? t : await db.collection('tenants').findOne({ _id: tid });
      if (tt) names.push(tt.name);
      for (const name of TENANT_DATA) await db.collection(name).deleteMany({ tenantId: tid });
      await db.collection('leads').updateMany({ tenantId: tid }, { $set: { tenantId: null } });
      await db.collection('tenants').deleteOne({ _id: tid });
      onTenantChange(tid);
    }
    if (acc && main) {
      await db.collection('devices').deleteMany({ accountId: acc._id });
      await db.collection('sub_requests').deleteMany({ accountId: acc._id });
      await db.collection('accounts').deleteOne({ _id: acc._id });
      subs?.forget?.(acc._id);
    } else if (acc) {
      await db.collection('accounts').updateOne({ _id: acc._id }, { $pull: { branches: id } });
    }
    if (subs) await subs.audit(admin, 'shop.delete', { tenantId: id, shopName: t.name, email: acc?.email ?? null, shops: names });
    log.warn?.(`platform: shop deleted ${id} by ${admin.email}`);
    return { deleted: ids.length, shops: names, account: main ? acc.email : null };
  }

  async function handle(req) {
    const key = `${req.method} ${req.path}`;
    if (key === 'POST /api/platform/login') {
      if (!allowed.size) throw new AppError(404, 'NOT_FOUND');
      return login(req.body, req.ip);
    }
    if (key === 'POST /api/platform/logout') {
      if (req.platformToken) await sessions().deleteOne({ _id: await sha256(req.platformToken) }).catch(() => {});
      return { status: 200, body: { ok: true }, setPlatform: null };
    }
    const admin = await resolve(req.platformToken);
    if (key === 'GET /api/platform/me') return { status: 200, body: { email: admin?.email ?? null, enabled: allowed.size > 0 } };
    if (!admin) throw new AppError(401, 'PLATFORM_AUTH');
    if (key === 'GET /api/platform/shops') return { status: 200, body: await shops(req.query ?? {}) };
    if (key === 'GET /api/platform/errors') {
      const since = new Date(now().getTime() - 86400_000);
      const recent = await db.collection('platform_errors').find({}).sort({ at: -1 }).limit(30).toArray();
      return { status: 200, body: { count24h: await db.collection('platform_errors').countDocuments({ at: { $gte: since } }), recent: recent.map(({ _id, ...x }) => x) } };
    }
    // طلبات العرض المجاني ومحتوى الموقع التعريفي
    if (leads) {
      if (key === 'GET /api/platform/leads') return { status: 200, body: await leads.list(req.query ?? {}) };
      if (key === 'GET /api/platform/site') return { status: 200, body: await leads.site() };
      if (key === 'PUT /api/platform/site') return { status: 200, body: await leads.saveSite(admin, req.body) };
      const ld = /^\/api\/platform\/leads\/([A-Za-z0-9_-]{1,64})$/.exec(req.path);
      if (ld && req.method === 'POST') return { status: 200, body: await leads.update(admin, ld[1], req.body) };
    }
    // الاشتراكات: الطلبات، الموافقة/الرفض، التمديد من صف العميل، بيانات التحويل والتفاصيل، والسجل
    if (subs) {
      if (key === 'GET /api/platform/requests') return { status: 200, body: await subs.listRequests(req.query ?? {}) };
      if (key === 'GET /api/platform/config') return { status: 200, body: await subs.config() };
      if (key === 'PUT /api/platform/config') return { status: 200, body: await subs.saveConfig(admin, req.body) };
      if (key === 'GET /api/platform/audit') return { status: 200, body: await subs.auditLog(req.query ?? {}) };
      const rq = /^\/api\/platform\/requests\/([A-Za-z0-9_-]{1,64})\/(image|approve|reject)$/.exec(req.path);
      if (rq && rq[2] === 'image' && req.method === 'GET') return { status: 200, body: await subs.requestImage(rq[1]) };
      if (rq && req.method === 'POST') return { status: 200, body: await subs.decide(admin, rq[1], req.body, rq[2] === 'approve') };
      const sb = /^\/api\/platform\/shops\/([A-Za-z0-9_-]{1,64})\/subscription$/.exec(req.path);
      if (sb && req.method === 'POST') return { status: 200, body: await subs.setForTenant(admin, sb[1], req.body) };
    }
    const mi = /^\/api\/platform\/shops\/([A-Za-z0-9_-]{1,64})\/(menu-import|menu-scan|delete)$/.exec(req.path);
    if (mi && req.method === 'POST') {
      if (mi[2] === 'delete') return { status: 200, body: await deleteShop(mi[1], req.body, admin) };
      const { id, catalog } = await shopCatalog(mi[1]);
      if (mi[2] === 'menu-scan') return { status: 200, body: await catalog.scanMenu(supportActor(admin), req.body) };
      const r = await catalog.importMenu(supportActor(admin), req.body);
      if (subs) await subs.audit(admin, 'shop.menu_import', { tenantId: id, items: r.itemsCreated, categories: r.categoriesCreated });
      return { status: 200, body: r };
    }
    const ad = /^\/api\/platform\/shops\/([A-Za-z0-9_-]{1,64})\/advisor$/.exec(req.path);
    if (ad && req.method === 'POST') return { status: 200, body: await setAdvisor(ad[1], req.body, admin) };
    const bk = /^\/api\/platform\/shops\/([A-Za-z0-9_-]{1,64})\/backup$/.exec(req.path);
    if (bk && req.method === 'GET') return { status: 200, body: await backup(bk[1], admin) };
    const m = /^\/api\/platform\/shops\/([A-Za-z0-9_-]{1,64})\/(disable|enable|reset-password)$/.exec(req.path);
    if (m && req.method === 'POST') {
      if (m[2] === 'reset-password') {
        const r = await resetPassword(m[1], admin);
        if (subs) await subs.audit(admin, 'account.reset_password', { tenantId: m[1] });
        return { status: 200, body: r };
      }
      if (m[2] === 'disable' && !String(req.body?.reason ?? '').trim()) throw bad('REQUIRED', 'reason');
      const r = await setDisabled(m[1], m[2] === 'disable', req.body?.reason, admin);
      if (subs) await subs.audit(admin, m[2] === 'disable' ? 'shop.disable' : 'shop.enable', { tenantId: m[1], note: req.body?.reason ?? null });
      return { status: 200, body: r };
    }
    throw new AppError(404, 'NOT_FOUND');
  }

  return { handle };
}
