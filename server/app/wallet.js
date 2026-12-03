// «فاتورة وحدة بكل المزايا» (2026-12): كوبونات الخصم ورصيد محفظة الزبون.
//
// الكوبون: رمز (HALA10) بنسبة أو مبلغ، اختياري: حد أدنى للفاتورة، تاريخ انتهاء، عدد استخدامات كلي، ومرة لكل زبون.
//   يُطبَّق كخصم على الفاتورة كلها (يدخل حساب calculateTicket مثل أي خصم)، ويُحسب استخدامه بمفتاح فريد لكل بيع.
// المحفظة: رصيد مدفوع مسبقاً للزبون (دينار صحيح). الشحن نقداً = إدخال في درج الوردية (ليس مبيعات: التزام على المقهى)،
//   والدفع منه = طريقة دفع «محفظة» تُحسب مبيعات وقت البيع ولا تدخل الدرج. الرصيد = مجموع دفتر wallet_moves دائماً.
import { AppError, audit, bad, conflict, id as checkId, int, isDup, notFound, out, requirePerm, str } from './core.js';

export const WALLET_TYPE = { id: 'wallet', name: 'المحفظة', kind: 'wallet' };
export const normCode = (s) => String(s ?? '').trim().toUpperCase().replace(/\s+/g, '');

export function createWallet(ctx) {
  const { db, now, newId } = ctx;
  const C = (n) => db.collection(n);

  // ---------------------------------------------------------------- الكوبونات (الإدارة)
  async function listCoupons(actor) {
    requirePerm(actor, 'admin.catalog');
    return (await C('coupons').find({}).sort({ createdAt: -1 }).limit(200).toArray()).map((c) => out(c));
  }

  async function saveCoupon(actor, input = {}) {
    requirePerm(actor, 'admin.catalog');
    const code = normCode(input.code);
    if (!/^[A-Z0-9؀-ۿ_-]{3,20}$/.test(code)) throw bad('INVALID_CODE', 'code');
    const type = input.type === 'amount' ? 'amount' : input.type === 'percent' ? 'percent' : null;
    if (!type) throw bad('INVALID_CHOICE', 'type');
    const value = type === 'percent' ? int(input.value, { field: 'value', min: 1, max: 10000 }) : int(input.value, { field: 'value', min: 1, max: 10_000_000 });
    let expiresAt = null;
    if (input.expiresAt) {
      expiresAt = new Date(input.expiresAt);
      if (Number.isNaN(expiresAt.getTime())) throw bad('INVALID_DATE', 'expiresAt');
    }
    const doc = {
      code, type, value, expiresAt,
      name: str(input.name, { field: 'name', max: 40, optional: true }) || code,
      minTotal: int(input.minTotal ?? 0, { field: 'minTotal', max: 100_000_000 }),
      maxUses: input.maxUses === null || input.maxUses === '' || input.maxUses === undefined ? null : int(input.maxUses, { field: 'maxUses', min: 1, max: 1_000_000 }),
      oncePerCustomer: input.oncePerCustomer === true,
      // يظهر في «بطاقتي» عند الزبائن (عرض عام)؛ بدونه الرمز خاص يُرسل لمن تريد
      showToCustomers: input.showToCustomers === true,
      active: input.active !== false, updatedAt: now(),
    };
    try {
      if (input.id) {
        const r = await C('coupons').updateOne({ _id: checkId(input.id) }, { $set: doc });
        if (!r.matchedCount) throw notFound();
        await audit({ ...ctx, actor }, 'coupon.update', { code, type, value });
        return out(await C('coupons').findOne({ _id: input.id }));
      }
      const created = { _id: newId(), ...doc, uses: 0, createdAt: now() };
      await C('coupons').insertOne(created);
      await audit({ ...ctx, actor }, 'coupon.create', { code, type, value });
      return out(created);
    } catch (e) {
      if (isDup(e)) throw conflict('COUPON_CODE_TAKEN');
      throw e;
    }
  }

  /**
   * التحقق من كوبون لفاتورة (الخادم عند البيع، وشاشة البيع قبل الدفع لتعرض الخصم).
   * gross = إجمالي الأسطر قبل الخصومات. يرمي برمز واضح إن لم يصلح.
   */
  async function checkCoupon(codeRaw, { gross = null, customerId = null } = {}) {
    const code = normCode(codeRaw);
    if (!code) throw bad('COUPON_INVALID');
    const c = await C('coupons').findOne({ code });
    if (!c || !c.active) throw bad('COUPON_INVALID');
    if (c.expiresAt && new Date(c.expiresAt) < now()) throw bad('COUPON_EXPIRED');
    if (c.maxUses !== null && c.uses >= c.maxUses) throw bad('COUPON_USED_UP');
    if (gross !== null && c.minTotal && gross < c.minTotal) throw bad('COUPON_MIN_TOTAL', String(c.minTotal));
    if (c.oncePerCustomer) {
      if (!customerId) throw bad('COUPON_NEEDS_CUSTOMER');
      if (await C('coupon_uses').findOne({ couponId: c._id, customerId })) throw bad('COUPON_ALREADY_USED');
    }
    return c;
  }

  const couponPreview = (c) => ({ id: c._id, code: c.code, name: c.name, type: c.type, value: c.value, minTotal: c.minTotal });

  async function previewCoupon(actor, { code, customerId } = {}) {
    requirePerm(actor, 'pos.sell');
    return couponPreview(await checkCoupon(code, { customerId: customerId ? checkId(customerId, 'customerId') : null }));
  }

  /** يُحجز استخدام الكوبون قبل إنشاء الإيصال (ذرياً مع الحد الكلي)؛ إعادة الإرسال بنفس clientId لا تحسبه مرتين */
  async function useCoupon(coupon, { clientId, customerId }) {
    try {
      await C('coupon_uses').insertOne({ _id: newId(), key: `${coupon._id}:${clientId}`, couponId: coupon._id, customerId: customerId ?? null, at: now() });
    } catch (e) {
      if (isDup(e)) return false; // حُسب في محاولة سابقة لنفس البيع
      throw e;
    }
    const filter = coupon.maxUses !== null ? { _id: coupon._id, uses: { $lt: coupon.maxUses } } : { _id: coupon._id };
    const r = await C('coupons').updateOne(filter, { $inc: { uses: 1 } });
    if (!r.matchedCount) {
      await C('coupon_uses').deleteOne({ key: `${coupon._id}:${clientId}` });
      throw conflict('COUPON_USED_UP');
    }
    return true;
  }

  // ---------------------------------------------------------------- المحفظة
  /** خصم من الرصيد ذرياً (لا ينزل تحت الصفر)؛ المفتاح يجعل إعادة الإرسال بلا أثر */
  async function debit(customerId, amount, key, extra = {}) {
    try {
      await C('wallet_moves').insertOne({ _id: newId(), key, customerId, delta: -amount, at: now(), ...extra });
    } catch (e) {
      if (isDup(e)) return false;
      throw e;
    }
    const r = await C('customers').updateOne({ _id: customerId, wallet: { $gte: amount } }, { $inc: { wallet: -amount } });
    if (!r.matchedCount) {
      await C('wallet_moves').deleteOne({ key });
      throw conflict('WALLET_INSUFFICIENT');
    }
    return true;
  }

  async function credit(customerId, amount, key, extra = {}) {
    if (amount <= 0) return false;
    try {
      await C('wallet_moves').insertOne({ _id: newId(), key, customerId, delta: amount, at: now(), ...extra });
    } catch (e) {
      if (isDup(e)) return false;
      throw e;
    }
    await C('customers').updateOne({ _id: customerId }, { $inc: { wallet: amount } });
    return true;
  }

  /**
   * شحن رصيد: نقداً (يدخل درج الوردية المفتوحة كإدخال نقد) أو بطريقة أخرى (تحويل/بطاقة: لا يمس الدرج).
   * clientId فريد: إعادة الإرسال لا تشحن مرتين.
   */
  async function topUp(actor, customerId, input = {}) {
    requirePerm(actor, 'customers.manage');
    const clientId = checkId(input.clientId, 'clientId');
    const amount = int(input.amount, { field: 'amount', min: 250, max: 10_000_000 });
    const cash = input.method !== 'other';
    const c = await C('customers').findOne({ _id: checkId(customerId, 'customerId') });
    if (!c) throw notFound();
    const shift = cash ? await ctx.shifts.requireOpen() : null;
    const fresh = await credit(c._id, amount, `topup:${clientId}`, { reason: 'topup', method: cash ? 'cash' : 'other', by: actor.id, byName: actor.name, shiftId: shift?._id ?? null });
    if (fresh && cash) {
      const movement = { id: `wallet-${clientId}`, type: 'pay_in', kind: 'wallet', customerId: c._id, amount, note: `شحن محفظة: ${c.name}`, at: now(), by: actor.id, byName: actor.name };
      await C('shifts').updateOne({ _id: shift._id, 'movements.id': { $ne: movement.id } }, { $push: { movements: movement } });
    }
    if (fresh) await audit({ ...ctx, actor }, 'wallet.topup', { customer: c.name, amount, method: cash ? 'cash' : 'other' });
    return out(await C('customers').findOne({ _id: c._id }));
  }

  async function moves(actor, customerId) {
    requirePerm(actor, 'customers.manage');
    return (await C('wallet_moves').find({ customerId: checkId(customerId, 'customerId') }).sort({ at: -1 }).limit(50).toArray()).map((m) => out(m));
  }

  return { listCoupons, saveCoupon, checkCoupon, previewCoupon, couponPreview, useCoupon, debit, credit, topUp, moves, AppError };
}
