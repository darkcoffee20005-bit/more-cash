// البيع والاسترجاع وشاشة التحضير والتذاكر المفتوحة والعملاء.
//
// قواعد الاعتماد:
//  - الخادم يعيد بناء التذكرة من الكتالوج (الأسعار، الإضافات، الخصومات) ويرفض إن اختلف الإجمالي عن الجهاز.
//  - clientId فريد لكل عملية: إعادة الإرسال تعيد نفس الإيصال دون أي أثر جديد.
//  - الآثار الجانبية (المخزون، النقاط) تُطبَّق بمفاتيح فريدة في الدفاتر، والإيصال يحمل effectsPending
//    حتى تكتمل؛ أي إيصال بقي معلقاً (انقطاع كهرباء) يُستكمل عند تشغيل الخادم.
import { calculateTicket, costOf, refundPortion, settlePayments, unitPrice } from '../../shared/calc.js';
import { MoneyError } from '../../shared/money.js';
import { earnPoints, loyaltyOf, nearBirthday, nextTier, stampDiscount, stampEligible, stampFreeLine, stampsEarned, stampsOf, tierDiscountOf, tierOf } from '../../shared/loyalty.js';
import { WALLET_TYPE } from './wallet.js';
import { BASIC } from './plans.js';
import { can } from '../../shared/perms.js';
import { AppError, audit, bad, conflict, escapeRegex, forbidden, getSettings, id as checkId, int, isDup, nextSeq, notFound, out, requirePerm, str } from './core.js';

const RECEIPT_BASE = 1000;
const PREP_FLOW = { new: 'preparing', preparing: 'ready', ready: 'served' };
// القفزات المسموحة بلمسة واحدة: «جاهز» من جديد مباشرة (المطبخ لا يحتاج خطوة «بدء» دائماً)
const PREP_JUMPS = { new: ['preparing', 'ready'], preparing: ['ready'], ready: ['served'] };

export function createSales(ctx) {
  // النسخة الأساسية: الولاء لا يعمل (الإعدادات والنقاط محفوظة وتعود بالاشتراك)
  const planSettings = (st) => (ctx.plan === 'basic' ? { ...st, loyalty: { ...(st.loyalty ?? {}), enabled: false, stamps: { ...(st.loyalty?.stamps ?? {}), enabled: false } } } : st);
  const { db, now, newId } = ctx;
  const C = (n) => db.collection(n);

  // ---------------------------------------------------------------- بناء التذكرة من الكتالوج
  async function buildTicket(actor, input, settings) {
    if (!Array.isArray(input.lines) || input.lines.length === 0) throw bad('EMPTY_TICKET');
    if (input.lines.length > 100) throw bad('TOO_MANY_LINES');
    const variantIds = [...new Set(input.lines.map((l) => checkId(l.variantId, 'variantId')))];
    const variants = new Map((await C('variants').find({ _id: { $in: variantIds }, active: true }).toArray()).map((v) => [v._id, v]));
    const items = new Map((await C('items').find({ _id: { $in: [...new Set([...variants.values()].map((v) => v.itemId))] }, active: true, forSale: true }).toArray()).map((i) => [i._id, i]));
    const categories = new Map((await C('categories').find({}).toArray()).map((c) => [c._id, c]));
    const modifiers = new Map((await C('modifiers').find({}).toArray()).map((m) => [m._id, m]));
    const discounts = new Map((await C('discounts').find({ active: true }).toArray()).map((d) => [d._id, d]));

    const usedDiscounts = [];
    const pickDiscounts = (ids = []) => {
      if (!Array.isArray(ids)) throw bad('INVALID_LIST', 'discountIds');
      return [...new Set(ids)].map((did) => {
        const d = discounts.get(checkId(did, 'discountId'));
        if (!d) throw bad('UNKNOWN_DISCOUNT');
        if (!can(actor.role, 'pos.discount')) throw forbidden('pos.discount');
        if (d.restricted && !can(actor.role, 'pos.discount_restricted')) throw forbidden('pos.discount_restricted');
        usedDiscounts.push(d);
        return { id: d._id, name: d.name, type: d.type, value: d.value };
      });
    };

    const lines = input.lines.map((l, i) => {
      const no = String(i + 1);
      const v = variants.get(l.variantId);
      const item = v && items.get(v.itemId);
      if (!v || !item) throw bad('UNKNOWN_ITEM', no);
      const qty = int(l.qty, { field: `lines.${no}.qty`, min: 1, max: 999 });
      const optionIds = Array.isArray(l.modifierOptionIds) ? l.modifierOptionIds.map((o) => checkId(o, 'modifierOptionId')) : [];
      const chosen = [];
      for (const mid of item.modifierIds) {
        const m = modifiers.get(mid);
        if (!m || m.active === false) continue;
        const sel = m.options.filter((o) => optionIds.includes(o.id));
        if (m.selection === 'single' && sel.length > 1) throw bad('MODIFIER_SINGLE', `${no}:${m.name}`);
        if (m.required && sel.length === 0) throw bad('MODIFIER_REQUIRED', `${no}:${m.name}`);
        for (const o of sel) chosen.push({ modifierId: m._id, modifierName: m.name, optionId: o.id, name: o.name, price: o.price });
      }
      if (chosen.length !== new Set(optionIds).size) throw bad('INVALID_MODIFIERS', no);
      const cat = categories.get(item.categoryId);
      return {
        variant: v,
        itemId: item._id, itemName: item.name, variantId: v._id, variantName: v.name, categoryId: item.categoryId, categoryName: cat?.name ?? '',
        qty, unitPrice: unitPrice(v.price, chosen.map((c) => c.price)), modifiers: chosen,
        note: str(l.note, { field: 'note', max: 120, optional: true }),
        // ما وصل المطبخ مسبقاً (طلب طاولة QR مقبول): لا يظهر مرة ثانية في شاشة التحضير
        sentQty: Math.min(qty, int(l.sentQty ?? 0, { field: `lines.${no}.sentQty`, min: 0, max: 999 })),
        discounts: pickDiscounts(l.discountIds ?? []),
      };
    });
    const ticketDiscounts = pickDiscounts(input.discountIds ?? []);

    let customer = null;
    if (input.customerId) {
      customer = await C('customers').findOne({ _id: checkId(input.customerId, 'customerId') });
      if (!customer) throw bad('UNKNOWN_CUSTOMER');
    } else if (input.ticketId) {
      // تذكرة لعميل (طلب طاولة من تلفون الزبون): البيع له ولو لم يصل اسمه لشاشة الكاشير بعد، فتنضاف نقاطه
      const tk = await C('tickets').findOne({ _id: checkId(input.ticketId, 'ticketId') }, { projection: { customerId: 1 } });
      if (tk?.customerId) customer = await C('customers').findOne({ _id: tk.customerId });
    }
    // خصم مستوى الزبون: الجهاز يرسل المستوى الذي طبّقه، ولا يُقبل أعلى من مستواه الحالي
    if (input.tierId && customer) {
      const L = loyaltyOf(settings);
      const tier = L.enabled ? L.tiers.find((x) => x.id === input.tierId) : null;
      if (!tier || tier.minSpent > (customer.totalSpent ?? 0)) throw bad('TIER_NOT_REACHED');
      const d = tierDiscountOf(tier);
      if (d) ticketDiscounts.push(d);
    }
    // الكوبون: خصم على الفاتورة كلها، يُتحقق منه هنا فيدخل الإجمالي المقارَن مع الجهاز
    let coupon = null;
    if (input.couponCode) {
      if (ctx.plan === 'basic') throw new AppError(402, 'PLAN_UPGRADE', 'loyalty');
      const gross = lines.reduce((a, l) => a + l.unitPrice * l.qty, 0);
      coupon = await ctx.wallet.checkCoupon(input.couponCode, { gross, customerId: customer?._id ?? null });
      ticketDiscounts.push({ id: `coupon:${coupon._id}`, name: `كوبون ${coupon.code}`, type: coupon.type, value: coupon.value });
    }
    // بطاقة الأختام: الجهاز يطلب «الكوب المجاني» والخادم يختار نفس السطر (أرخص مؤهل) ويتحقق من رصيد الأختام
    const stampCfg = stampsOf(settings);
    let stampFree = -1;
    if (input.stampRedeem === true) {
      if (!stampCfg.enabled || !customer || (customer.stamps ?? 0) < stampCfg.need) throw bad('STAMP_NOT_AVAILABLE');
      stampFree = stampFreeLine(lines, stampCfg);
      if (stampFree < 0) throw bad('STAMP_NO_ITEM');
      lines[stampFree].discounts.push(stampDiscount(lines[stampFree].unitPrice, stampCfg));
    }
    const stamps = stampCfg.enabled && customer ? { need: stampCfg.need, redeemed: stampFree >= 0 ? stampCfg.need : 0, freeIndex: stampFree, earned: stampsEarned(lines, stampCfg, stampFree >= 0) } : null;
    const pointsRedeemed = int(input.pointsRedeemed ?? 0, { field: 'pointsRedeemed' });
    if (pointsRedeemed > 0) {
      if (!settings.loyalty?.enabled || !customer) throw bad('POINTS_NOT_AVAILABLE');
      if (pointsRedeemed > customer.points) throw bad('INSUFFICIENT_POINTS');
    }

    let totals;
    try {
      totals = calculateTicket(lines, { discounts: ticketDiscounts, pointsRedeemed, tax: settings.tax });
    } catch (e) {
      if (e instanceof MoneyError) throw bad(e.code, e.detail);
      throw e;
    }
    const dining = settings.diningOptions.find((d) => d.id === (input.diningOption ?? settings.diningOptions[0].id));
    if (!dining) throw bad('UNKNOWN_DINING_OPTION');
    return { lines, ticketDiscounts, customer, pointsRedeemed, totals, dining, usedDiscounts, coupon, stamps, stampCfg };
  }

  async function lineCost(line) {
    const v = line.variant;
    if (v.recipe?.length) {
      const comps = await C('variants').find({ _id: { $in: v.recipe.map((r) => r.variantId) } }).toArray();
      const byId = new Map(comps.map((c) => [c._id, c]));
      return v.recipe.reduce((acc, r) => acc + costOf(r.qty * line.qty, byId.get(r.variantId)?.costMilli ?? 0), 0);
    }
    return costOf(line.qty, v.costMilli ?? 0);
  }

  // ---------------------------------------------------------------- البيع
  async function createSale(actor, input = {}) {
    requirePerm(actor, 'pos.sell');
    const clientId = checkId(input.clientId, 'clientId');
    const prior = await C('receipts').findOne({ clientId });
    if (prior) {
      if (prior.type !== 'sale') throw conflict('IDEMPOTENCY_KEY_REUSED');
      return { receipt: out(prior), duplicate: true };
    }
    const settings = planSettings(await getSettings(db));
    // بيع سُجّل بلا إنترنت يُنسب لوردية لحظة البيع الفعلية (حتى لو أُغلقت بعدها)، فيبقى نقد كل درج صحيحاً
    let offlineAt = null;
    if (input.offlineAt) {
      const at = new Date(input.offlineAt);
      if (!Number.isNaN(at.getTime()) && at <= now() && now() - at <= 72 * 3600_000) offlineAt = at;
    }
    const shift = (offlineAt && await ctx.shifts.shiftAt(offlineAt)) || await ctx.shifts.requireOpen();
    const t = await buildTicket(actor, input, settings);
    // المخزون لا يصبح سالباً: البيع المباشر يُرفض إن لم يكفِ رصيد الصنف أو مكونات وصفته.
    // البيع بلا إنترنت قد حدث فعلاً، فيُقبل ويُخصم من المخزون ما هو متوفر فقط (لا ينزل تحت الصفر).
    // النسخة الأساسية: لا استلام مخزون فيها، فالبيع لا يُرفض لنفاده (يُخصم المتوفر فقط كالبيع بلا إنترنت)
    if (!offlineAt && ctx.plan !== 'basic') await checkStock(t.lines);

    if (!Number.isSafeInteger(input.clientTotal) || input.clientTotal !== t.totals.total) {
      throw conflict('TOTAL_MISMATCH', `client=${input.clientTotal} server=${t.totals.total}`);
    }

    const types = new Map(settings.paymentTypes.filter((p) => p.active).map((p) => [p.id, p]));
    let payments;
    try {
      payments = settlePayments((input.payments ?? []).map((p) => {
        const type = p.typeId === WALLET_TYPE.id ? WALLET_TYPE : types.get(p.typeId);
        if (!type) throw bad('UNKNOWN_PAYMENT_TYPE');
        return { typeId: type.id, typeName: type.name, kind: type.kind, amount: p.amount, tendered: p.tendered };
      }), t.totals.total);
    } catch (e) {
      if (e instanceof MoneyError) throw bad(e.code, e.detail);
      throw e;
    }

    const walletPaid = payments.filter((p) => p.kind === 'wallet').reduce((a, p) => a + p.amount, 0);
    if (walletPaid > 0 && !t.customer) throw bad('WALLET_NEEDS_CUSTOMER');

    // قبل إنشاء الإيصال: خصم المحفظة، حجز الكوبون، خصم النقاط (كلها بمفاتيح هذا البيع، وبشرط رصيد كافٍ ذرياً).
    // إن فشل أي منها أو فشل حفظ الإيصال: يُعاد ما خُصم في هذه المحاولة فقط.
    const undo = [];
    try {
      if (walletPaid > 0 && await ctx.wallet.debit(t.customer._id, walletPaid, `sale:${clientId}`, { reason: 'sale' })) {
        undo.push(async () => { await C('wallet_moves').deleteOne({ key: `sale:${clientId}` }); await C('customers').updateOne({ _id: t.customer._id }, { $inc: { wallet: walletPaid } }); });
      }
      if (t.coupon && await ctx.wallet.useCoupon(t.coupon, { clientId, customerId: t.customer?._id })) {
        undo.push(async () => { await C('coupon_uses').deleteOne({ key: `${t.coupon._id}:${clientId}` }); await C('coupons').updateOne({ _id: t.coupon._id }, { $inc: { uses: -1 } }); });
      }
      if (t.stamps?.redeemed && await useStamps(t.customer._id, t.stamps.redeemed, clientId)) {
        undo.push(async () => { await C('stamp_moves').deleteOne({ key: `stampuse:${clientId}` }); await C('customers').updateOne({ _id: t.customer._id }, { $inc: { stamps: t.stamps.redeemed } }); });
      }
      if (t.pointsRedeemed > 0 && await redeemPoints(t.customer._id, t.pointsRedeemed, clientId)) {
        undo.push(async () => { await C('point_moves').deleteOne({ key: `redeem:${clientId}` }); await C('customers').updateOne({ _id: t.customer._id }, { $inc: { points: t.pointsRedeemed } }); });
      }
    } catch (e) {
      for (const u of undo.reverse()) await u();
      throw e;
    }

    const lines = [];
    for (const [i, l] of t.lines.entries()) {
      const calc = t.totals.lines[i];
      lines.push({
        itemId: l.itemId, itemName: l.itemName, variantId: l.variantId, variantName: l.variantName,
        categoryId: l.categoryId, categoryName: l.categoryName, qty: l.qty, unitPrice: l.unitPrice,
        modifiers: l.modifiers.map(({ modifierName, name, price }) => ({ group: modifierName, name, price })),
        discounts: l.discounts.map((d) => d.name), note: l.note,
        gross: calc.gross, discount: calc.discount, net: calc.net, tax: calc.tax, total: calc.total,
        cost: await lineCost(l), refundedQty: 0, ...(l.sentQty ? { sentQty: l.sentQty } : {}),
        ...(t.stamps && stampEligible(t.stampCfg, l.categoryId) ? { stamp: true } : {}),
      });
    }

    // النقاط حسب مستوى الزبون قبل هذه الفاتورة (المستوى يرتفع بإجمالي صرفه)
    const earned = t.customer ? earnPoints(t.totals.net, loyaltyOf(settings), t.customer.totalSpent ?? 0) : 0;
    // بيع سُجّل على الجهاز بلا إنترنت: يُحفظ بوقته الفعلي (ضمن الوردية وآخر 72 ساعة) لا بوقت وصوله
    let createdAt = now();
    let offline = false;
    if (offlineAt && offlineAt >= new Date(shift.openedAt)) { createdAt = offlineAt; offline = true; }
    const receipt = {
      _id: newId(),
      number: RECEIPT_BASE + (await nextSeq(db, 'receipt')),
      clientId, type: 'sale', status: 'paid', createdAt, ...(offline ? { offline: true } : {}),
      shiftId: shift._id, employeeId: actor.id, employeeName: actor.name,
      diningOption: t.dining.name, diningOptionId: t.dining.id,
      customerId: t.customer?._id ?? null, customerName: t.customer?.name ?? null,
      ticketName: str(input.ticketName, { field: 'ticketName', max: 40, optional: true }),
      lines,
      discounts: t.totals.appliedDiscounts.map((d) => ({ name: d.name, type: d.type, value: d.value, amount: d.amount })),
      pointsRedeemed: t.pointsRedeemed, pointsEarned: earned,
      ...(t.stamps ? { stamps: t.stamps } : {}),
      ...(t.coupon ? { coupon: { id: t.coupon._id, code: t.coupon.code } } : {}),
      // تفضيلات الزبون وحساسيته تظهر على تذكرة التحضير
      ...(t.customer?.prefs || t.customer?.allergy ? { customerPrefs: [t.customer.allergy ? `حساسية: ${t.customer.allergy}` : null, t.customer.prefs].filter(Boolean).join(' · ') } : {}),
      totals: {
        gross: t.totals.gross, discountTotal: t.totals.discountTotal, net: t.totals.net, tax: t.totals.tax,
        taxMode: t.totals.taxMode, total: t.totals.total, cost: lines.reduce((a, l) => a + l.cost, 0),
      },
      payments, refundTotal: 0,
      prep: { status: settings.features?.kds && t.lines.some((l) => l.qty > (l.sentQty ?? 0)) ? 'new' : 'served', updatedAt: now() },
      effectsPending: true,
    };

    try {
      await C('receipts').insertOne(receipt);
    } catch (e) {
      if (isDup(e) && (await C('receipts').findOne({ clientId }))) return { receipt: out(await C('receipts').findOne({ clientId })), duplicate: true };
      for (const u of undo.reverse()) await u();
      throw e;
    }
    await applySaleEffects(receipt, input.ticketId);
    // الوردية أُغلقت قبل وصول هذا البيع (بلا إنترنت، أو في نفس لحظة الإغلاق): يُحدَّث ملخصها وفرقها
    await ctx.shifts.refreshClosed(shift._id);
    for (const d of t.usedDiscounts.filter((x) => x.restricted)) await audit({ ...ctx, actor }, 'discount.restricted', { receipt: receipt.number, discount: d.name });
    return { receipt: out(await C('receipts').findOne({ _id: receipt._id })), duplicate: false };
  }

  /** استبدال أختام الكوب المجاني (ذرياً، بمفتاح البيع) */
  async function useStamps(customerId, n, clientId) {
    try {
      await C('stamp_moves').insertOne({ _id: newId(), key: `stampuse:${clientId}`, customerId, delta: -n, at: now() });
    } catch (e) {
      if (isDup(e)) return false;
      throw e;
    }
    const r = await C('customers').updateOne({ _id: customerId, stamps: { $gte: n } }, { $inc: { stamps: -n } });
    if (!r.matchedCount) {
      await C('stamp_moves').deleteOne({ key: `stampuse:${clientId}` });
      throw conflict('STAMP_NOT_AVAILABLE');
    }
    return true;
  }

  async function redeemPoints(customerId, points, clientId) {
    try {
      await C('point_moves').insertOne({ _id: newId(), key: `redeem:${clientId}`, customerId, delta: -points, at: now() });
    } catch (e) {
      if (isDup(e)) return false; // خُصمت في محاولة سابقة
      throw e;
    }
    const r = await C('customers').updateOne({ _id: customerId, points: { $gte: points } }, { $inc: { points: -points } });
    if (!r.matchedCount) {
      await C('point_moves').deleteOne({ key: `redeem:${clientId}` });
      throw conflict('INSUFFICIENT_POINTS');
    }
    return true;
  }

  async function checkStock(lines) {
    const need = new Map(); // variantId → { qty, item }
    for (const l of lines) {
      const v = l.variant;
      const parts = v.recipe?.length ? v.recipe.map((r) => ({ variantId: r.variantId, qty: r.qty * l.qty })) : v.trackStock ? [{ variantId: v._id, qty: l.qty }] : [];
      for (const p of parts) {
        const n = need.get(p.variantId) ?? { qty: 0, item: l.itemName };
        n.qty += p.qty;
        need.set(p.variantId, n);
      }
    }
    if (!need.size) return;
    const stock = new Map((await C('variants').find({ _id: { $in: [...need.keys()] } }).toArray()).map((v) => [v._id, v.stock]));
    for (const [variantId, n] of need) {
      if ((stock.get(variantId) ?? 0) < n.qty) throw conflict('OUT_OF_STOCK', n.item);
    }
  }

  async function applySaleEffects(receipt, ticketId = null) {
    const variantIds = [...new Set(receipt.lines.map((l) => l.variantId))];
    const variants = new Map((await C('variants').find({ _id: { $in: variantIds } }).toArray()).map((v) => [v._id, v]));
    for (const [i, line] of receipt.lines.entries()) {
      const v = variants.get(line.variantId);
      if (!v) continue;
      const parts = v.recipe?.length ? v.recipe.map((r) => ({ variantId: r.variantId, qty: r.qty * line.qty })) : v.trackStock ? [{ variantId: v._id, qty: line.qty }] : [];
      for (const p of parts) {
        await ctx.inventory.applyMove({ key: `sale:${receipt._id}:${i}:${p.variantId}`, variantId: p.variantId, delta: -p.qty, reason: 'sale', refId: receipt._id, by: { id: receipt.employeeId, name: receipt.employeeName } });
      }
    }
    if (receipt.customerId) {
      let fresh = true;
      try {
        await C('point_moves').insertOne({ _id: newId(), key: `sale:${receipt._id}`, customerId: receipt.customerId, delta: receipt.pointsEarned, at: now() });
      } catch (e) {
        if (!isDup(e)) throw e;
        fresh = false;
      }
      if (fresh) {
        await C('customers').updateOne({ _id: receipt.customerId }, {
          $inc: { points: receipt.pointsEarned, visits: 1, totalSpent: receipt.totals.total, ...(receipt.stamps?.earned ? { stamps: receipt.stamps.earned } : {}) }, $set: { lastVisitAt: receipt.createdAt },
        });
        if (receipt.stamps?.earned) await C('stamp_moves').insertOne({ _id: newId(), key: `stamp:${receipt._id}`, customerId: receipt.customerId, delta: receipt.stamps.earned, at: now() }).catch((e) => { if (!isDup(e)) throw e; });
        await birthdayGift(receipt);
      }
    }
    if (ticketId) await C('tickets').deleteOne({ _id: ticketId });
    await C('receipts').updateOne({ _id: receipt._id }, { $set: { effectsPending: false } });
  }

  /** هدية عيد الميلاد: نقاط مرة واحدة بالسنة إن زار خلال 3 أيام من عيد ميلاده (الدفتر بمفتاح السنة) */
  async function birthdayGift(receipt) {
    const settings = planSettings(await getSettings(db));
    const L = loyaltyOf(settings);
    if (!L.enabled || !L.birthdayPoints) return;
    const c = await C('customers').findOne({ _id: receipt.customerId });
    const day = new Date(new Date(receipt.createdAt).getTime() + (settings.tzOffsetMin ?? 180) * 60000).toISOString().slice(0, 10);
    if (!c?.birthday || !nearBirthday(c.birthday, day)) return;
    try {
      await C('point_moves').insertOne({ _id: newId(), key: `bday:${c._id}:${day.slice(0, 4)}`, customerId: c._id, delta: L.birthdayPoints, at: now(), reason: 'birthday' });
    } catch (e) {
      if (isDup(e)) return;
      throw e;
    }
    await C('customers').updateOne({ _id: c._id }, { $inc: { points: L.birthdayPoints } });
    await C('receipts').updateOne({ _id: receipt._id }, { $set: { birthdayPoints: L.birthdayPoints } });
  }

  /** يُستدعى عند تشغيل الخادم: يستكمل آثار أي إيصال انقطع تطبيقه */
  async function recoverPending() {
    const pending = await C('receipts').find({ effectsPending: true }).toArray();
    for (const r of pending) {
      if (r.type === 'sale') await applySaleEffects(r);
      else await applyRefundEffects(r);
    }
    return pending.length;
  }

  // ---------------------------------------------------------------- الاسترجاع
  /**
   * طرق إرجاع المبلغ. بلا اختيار صريح: يُرجع المبلغ بنفس طرق الدفع الأصلية، النقد أولاً حتى ما دُفع نقداً
   * (ناقص ما أُرجع نقداً سابقاً) ثم البقية، فلا يُرجَع بطريقة أكثر مما دُفع بها ويبقى النقد المتوقع في الدرج صحيحاً.
   * باختيار صريح (مثلاً إرجاع بيع بالبطاقة نقداً): يُرجع كله بالطريقة المختارة.
   */
  function splitRefund({ sale, previous, total, explicit, settings, drawer }) {
    const active = new Map(settings.paymentTypes.filter((p) => p.active).map((p) => [p.id, p]));
    const line = (type, amount) => ({ typeId: type.id, typeName: type.name, kind: type.kind, amount, tendered: amount, change: 0 });
    if (total === 0) return [];
    if (explicit) {
      // الإرجاع إلى محفظة زبون الفاتورة (ولو دفع نقداً)
      if (explicit === WALLET_TYPE.id) {
        if (!sale.customerId) throw bad('WALLET_NEEDS_CUSTOMER');
        return [line(WALLET_TYPE, total)];
      }
      const type = active.get(explicit);
      if (!type) throw bad('UNKNOWN_PAYMENT_TYPE');
      if (type.kind === 'cash' && total > drawer) throw bad('DRAWER_INSUFFICIENT', String(drawer));
      return [line(type, total)];
    }
    const paid = new Map();
    for (const p of sale.payments) paid.set(p.typeId, (paid.get(p.typeId) ?? 0) + p.amount);
    for (const r of previous) for (const p of r.payments) if (paid.has(p.typeId)) paid.set(p.typeId, paid.get(p.typeId) - p.amount);
    const order = [...paid.keys()].sort((a, b) => Number((sale.payments.find((p) => p.typeId === b)?.kind) === 'cash') - Number((sale.payments.find((p) => p.typeId === a)?.kind) === 'cash'));
    const out = [];
    let left = total;
    let cashLeft = Math.max(0, drawer);
    for (const id of order) {
      const orig0 = sale.payments.find((p) => p.typeId === id);
      // النقد محدود بما في الدرج الآن؛ ما لا يتوفر نقداً يُرجع بالطريقة الأخرى التي دُفع بها
      const cap = orig0.kind === 'cash' ? cashLeft : Infinity;
      const take = Math.min(left, Math.max(0, paid.get(id)), cap);
      if (orig0.kind === 'cash') cashLeft -= Math.max(0, take);
      if (take <= 0) continue;
      const orig = sale.payments.find((p) => p.typeId === id);
      out.push(line(active.get(id) ?? { id, name: orig.typeName, kind: orig.kind }, take));
      left -= take;
    }
    if (left > 0) {
      // نقص النقد في الدرج عن حصة النقد الأصلية: لا يُحوَّل للبطاقة بأكثر مما دُفع بها، بل يُرفض بوضوح
      const uncovered = total - [...paid.values()].reduce((a, v) => a + Math.max(0, v), 0);
      if (left > Math.max(0, uncovered)) throw bad('DRAWER_INSUFFICIENT', String(drawer));
      // ما تبقى لأن جزءاً سبق إرجاعه بطريقة أخرى صراحةً: بأول طريقة غير نقدية دُفع بها، أو نقداً إن كفى الدرج
      const first = sale.payments.find((p) => p.kind !== 'cash') ?? (cashLeft >= left ? sale.payments[0] : null);
      if (!first) throw bad('DRAWER_INSUFFICIENT', String(drawer));
      const type = active.get(first.typeId) ?? { id: first.typeId, name: first.typeName, kind: first.kind };
      const same = out.find((p) => p.typeId === type.id);
      if (same) { same.amount += left; same.tendered += left; } else out.push(line(type, left));
    }
    return out;
  }

  async function refund(actor, saleId, input = {}) {
    // الإلغاء (من التحضير أو الإيصالات): متاح للكاشير لطلبات ورديته الحالية فقط؛ الاسترجاع العام للمدير والمالك
    const cancel = input.cancel === true;
    if (!cancel) requirePerm(actor, 'pos.refund');
    else if (!can(actor.role, 'pos.refund')) requirePerm(actor, 'pos.cancel');
    const clientId = checkId(input.clientId, 'clientId');
    const prior = await C('receipts').findOne({ clientId });
    if (prior) {
      if (prior.type !== 'refund' || prior.refundOf !== saleId) throw conflict('IDEMPOTENCY_KEY_REUSED');
      return { receipt: out(prior), duplicate: true };
    }
    const sale = await C('receipts').findOne({ _id: checkId(saleId), type: 'sale' });
    if (!sale) throw notFound('RECEIPT_NOT_FOUND');
    const shift = await ctx.shifts.requireOpen();
    if (cancel && !can(actor.role, 'pos.refund') && sale.shiftId !== shift._id) throw new AppError(403, 'FORBIDDEN', 'cancel.other_shift');
    const settings = await getSettings(db);
    const reason = str(input.reason, { field: 'reason', min: 2, max: 120 });
    const restockIngredients = input.restockIngredients === true && sale.prep?.status === 'new';
    const lineVariants = new Map((await C('variants').find({ _id: { $in: [...new Set(sale.lines.map((l) => l.variantId))] } }).toArray()).map((v) => [v._id, v]));

    if (!Array.isArray(input.lines) || input.lines.length === 0) throw bad('EMPTY_REFUND');
    const req = new Map();
    for (const l of input.lines) {
      const index = int(l.index, { field: 'index', max: sale.lines.length - 1 });
      const qty = int(l.qty, { field: 'qty', min: 1, max: 999 });
      req.set(index, (req.get(index) ?? 0) + qty);
    }

    // حجز الكميات ذرياً: يفشل إن تجاوزت أي كمية المتبقي (حتى مع استرجاعين متزامنين)
    const filter = { _id: sale._id };
    const inc = {};
    for (const [index, qty] of req) {
      if (qty > sale.lines[index].qty) throw bad('REFUND_QTY_EXCEEDS', String(index + 1));
      filter[`lines.${index}.refundedQty`] = { $lte: sale.lines[index].qty - qty };
      inc[`lines.${index}.refundedQty`] = qty;
    }
    const reserved = await C('receipts').updateOne(filter, { $inc: inc });
    if (!reserved.matchedCount) throw conflict('REFUND_QTY_EXCEEDS');

    try {
      const previous = await C('receipts').find({ refundOf: sale._id, type: 'refund' }).toArray();
      const already = (index, field) => previous.flatMap((r) => r.lines).filter((x) => x.index === index).reduce((a, x) => a + (x[field] ?? 0), 0);
      const alreadyQty = (index) => previous.flatMap((r) => r.lines).filter((x) => x.index === index).reduce((a, x) => a + x.qty, 0);

      const lines = [...req].map(([index, qty]) => {
        const s = sale.lines[index];
        const part = (field) => refundPortion({ amount: s[field], qty: s.qty, refundQty: qty, alreadyQty: alreadyQty(index), alreadyAmount: already(index, field) });
        const gross = part('gross');
        const net = part('net');
        const tax = part('tax');
        // ما لم تعد مكوناته أو الصنف نفسه للمخزون فهو هدر: تكلفته تبقى على الربح ولا تُطرح من تكلفة البضاعة
        const v = lineVariants.get(s.variantId);
        const returned = v?.recipe?.length ? restockIngredients : v?.trackStock ? input.restock === true : sale.prep?.status === 'new';
        // التكلفة المسترجعة سابقاً = ما عاد للمخزون + ما سُجّل هدراً؛ وإلا تجاوز آخر جزء تكلفة السطر
        const cost = refundPortion({ amount: s.cost, qty: s.qty, refundQty: qty, alreadyQty: alreadyQty(index), alreadyAmount: already(index, 'cost') + already(index, 'wasteCost') });
        return {
          index, itemId: s.itemId, itemName: s.itemName, variantId: s.variantId, variantName: s.variantName,
          categoryId: s.categoryId, categoryName: s.categoryName, qty, unitPrice: s.unitPrice, modifiers: s.modifiers,
          gross, discount: gross - net, net, tax, total: sale.totals.taxMode === 'added' ? net + tax : net,
          cost: returned ? cost : 0, wasteCost: returned ? 0 : cost,
        };
      });
      const total = lines.reduce((a, l) => a + l.total, 0);
      const refundPayments = splitRefund({ sale, previous, total, explicit: input.paymentTypeId, settings, drawer: await ctx.shifts.cashInDrawer(shift) });

      const netRefunded = lines.reduce((a, l) => a + l.net, 0);
      // النقاط المعكوسة تراكمياً: (المكتسب × صافي كل ما استُرجع حتى الآن ÷ صافي البيع) − ما عُكس سابقاً.
      // فلا يتراكم التقريب، والاسترجاع الكامل يعكس المكتسب بالضبط لا أكثر.
      const netBefore = previous.reduce((a, r) => a + r.totals.net, 0);
      const reversedBefore = previous.reduce((a, r) => a + (r.pointsReversed ?? 0), 0);
      const pointsTarget = sale.pointsEarned && sale.totals.net
        ? Number((BigInt(sale.pointsEarned) * BigInt(netBefore + netRefunded) * 2n + BigInt(sale.totals.net)) / (2n * BigInt(sale.totals.net))) : 0;
      const pointsReversed = Math.max(0, Math.min(sale.pointsEarned ?? 0, pointsTarget) - reversedBefore);
      // الأختام: تُعكس بعدد الوحدات المؤهلة المسترجعة (تراكمياً، لا أكثر من المكتسب)، والاسترجاع الكامل يعيد أختام الكوب المجاني
      let stampsReversed = 0;
      let stampsRestored = 0;
      if (sale.stamps) {
        const eligibleBack = sale.lines.reduce((a, l, i) => a + (l.stamp ? alreadyQty(i) + (req.get(i) ?? 0) : 0), 0);
        const before = previous.reduce((a, r) => a + (r.stampsReversed ?? 0), 0);
        stampsReversed = Math.max(0, Math.min(sale.stamps.earned, eligibleBack) - before);
        const full = sale.lines.every((l, i) => alreadyQty(i) + (req.get(i) ?? 0) >= l.qty);
        if (full && sale.stamps.redeemed && !previous.some((r) => r.stampsRestored)) stampsRestored = sale.stamps.redeemed;
      }

      const doc = {
        _id: newId(), number: RECEIPT_BASE + (await nextSeq(db, 'receipt')), clientId, type: 'refund', refundOf: sale._id,
        refundOfNumber: sale.number, createdAt: now(), shiftId: shift._id, employeeId: actor.id, employeeName: actor.name,
        diningOption: sale.diningOption, customerId: sale.customerId, customerName: sale.customerName, reason,
        restock: input.restock === true,
        // إلغاء قبل بدء التحضير: مكونات الوصفة لم تُستعمل فتعود للمخزون
        restockIngredients, cancel, source: input.source === 'kds' ? 'kds' : null, lines,
        totals: {
          gross: lines.reduce((a, l) => a + l.gross, 0), discountTotal: lines.reduce((a, l) => a + l.discount, 0), net: netRefunded,
          tax: lines.reduce((a, l) => a + l.tax, 0), taxMode: sale.totals.taxMode, total, cost: lines.reduce((a, l) => a + l.cost, 0),
        },
        wasteCost: lines.reduce((a, l) => a + l.wasteCost, 0),
        payments: refundPayments,
        pointsReversed, ...(stampsReversed || stampsRestored ? { stampsReversed, stampsRestored } : {}), explicitPayment: !!input.paymentTypeId, effectsPending: true, prep: { status: 'served' },
      };
      await C('receipts').insertOne(doc);
      await ctx.shifts.refreshClosed(shift._id);
      const updated = await C('receipts').findOne({ _id: sale._id });
      const fully = updated.lines.every((l) => l.refundedQty >= l.qty);
      const cancelPrep = fully && ['new', 'preparing', 'ready'].includes(updated.prep?.status) ? { 'prep.status': 'cancelled', 'prep.updatedAt': now(), 'prep.cancelledAt': now() } : {};
      const cancelled = cancel ? { cancelled: { at: now(), byName: actor.name, reason, number: doc.number, full: fully } } : {};
      await C('receipts').updateOne({ _id: sale._id }, { $set: { status: fully ? 'refunded' : 'partially_refunded', ...cancelPrep, ...cancelled }, $inc: { refundTotal: total } });
      await applyRefundEffects(doc);
      await audit({ ...ctx, actor }, cancel ? 'receipt.cancel' : 'receipt.refund', { sale: sale.number, refund: doc.number, total, reason, ...(doc.wasteCost ? { wasteCost: doc.wasteCost } : {}), ...(doc.source ? { source: doc.source } : {}) });
      return { receipt: out(await C('receipts').findOne({ _id: doc._id })), duplicate: false };
    } catch (e) {
      // فك الحجز إن لم يُنشأ إيصال الاسترجاع
      const created = await C('receipts').findOne({ clientId });
      if (!created) {
        const undo = {};
        for (const [k, v] of Object.entries(inc)) undo[k] = -v;
        await C('receipts').updateOne({ _id: sale._id }, { $inc: undo });
      }
      if (isDup(e) && created) return { receipt: out(created), duplicate: true };
      throw e;
    }
  }

  async function applyRefundEffects(doc) {
    if (doc.restock || doc.restockIngredients) {
      const variants = new Map((await C('variants').find({ _id: { $in: doc.lines.map((l) => l.variantId) } }).toArray()).map((v) => [v._id, v]));
      const by = { id: doc.employeeId, name: doc.employeeName };
      for (const [i, l] of doc.lines.entries()) {
        const v = variants.get(l.variantId);
        // الصنف الجاهز يعود عند طلب ذلك؛ مكونات المشروب تعود فقط إن أُلغي قبل تحضيره
        if (doc.restock && v?.trackStock && !v.recipe?.length) {
          await ctx.inventory.applyMove({ key: `refund:${doc._id}:${i}`, variantId: v._id, delta: l.qty, reason: 'refund', refId: doc._id, by });
        }
        if (doc.restockIngredients && v?.recipe?.length) {
          for (const r of v.recipe) {
            await ctx.inventory.applyMove({ key: `refund:${doc._id}:${i}:${r.variantId}`, variantId: r.variantId, delta: r.qty * l.qty, reason: 'refund', refId: doc._id, by });
          }
        }
      }
    }
    // ما يُرجع بطريقة «المحفظة» يعود لرصيد الزبون
    const toWallet = doc.payments.filter((p) => p.kind === 'wallet').reduce((a, p) => a + p.amount, 0);
    if (toWallet > 0 && doc.customerId) await ctx.wallet.credit(doc.customerId, toWallet, `refund:${doc._id}`, { reason: 'refund', refId: doc._id });
    if (doc.customerId) {
      const c = await C('customers').findOne({ _id: doc.customerId });
      // إن صرف العميل نقاطه قبل الاسترجاع: يُعكس المتاح فقط، ويُسجَّل في الدفتر ما عُكس فعلاً ليبقى الرصيد = مجموع الدفتر
      const taken = c ? Math.min(doc.pointsReversed, Math.max(0, c.points)) : 0;
      let fresh = true;
      try {
        await C('point_moves').insertOne({ _id: newId(), key: `refund:${doc._id}`, customerId: doc.customerId, delta: -taken, at: now() });
      } catch (e) {
        if (!isDup(e)) throw e;
        fresh = false;
      }
      // الأختام: يُعكس المتاح فقط (لا رصيد سالب)، ويُعاد ما استُبدل إن أُلغيت الفاتورة كلها؛ الدفتر يسجل الفرق الفعلي
      const stampDelta = c && fresh ? Math.max(-(c.stamps ?? 0), (doc.stampsRestored ?? 0) - (doc.stampsReversed ?? 0)) : 0;
      if (fresh && c) await C('customers').updateOne({ _id: c._id }, { $inc: { points: -taken, totalSpent: -doc.totals.total, ...(stampDelta ? { stamps: stampDelta } : {}) } });
      if (stampDelta) await C('stamp_moves').insertOne({ _id: newId(), key: `stampback:${doc._id}`, customerId: doc.customerId, delta: stampDelta, at: now() }).catch((e) => { if (!isDup(e)) throw e; });
    }
    await C('receipts').updateOne({ _id: doc._id }, { $set: { effectsPending: false } });
  }

  // ---------------------------------------------------------------- الإيصالات
  async function getReceipt(actor, receiptId) {
    requirePerm(actor, 'receipts.view');
    const r = await C('receipts').findOne({ _id: checkId(receiptId) });
    if (!r) throw notFound('RECEIPT_NOT_FOUND');
    const refunds = r.type === 'sale' ? await C('receipts').find({ refundOf: r._id }).sort({ createdAt: 1 }).toArray() : [];
    return { ...out(r, ['clientId', 'effectsPending']), refunds: refunds.map((x) => out(x, ['clientId', 'effectsPending'])) };
  }

  async function listReceipts(actor, { search = '', from = null, to = null, limit = 60, before = null } = {}) {
    requirePerm(actor, 'receipts.view');
    const q = {};
    if (from && to) q.createdAt = { $gte: from, $lt: to };
    if (before) q.createdAt = { ...(q.createdAt ?? {}), $lt: before };
    // النسخة الأساسية: سجل آخر 30 يوماً فقط (الأقدم محفوظ ويظهر بالاشتراك)
    if (ctx.plan === 'basic') {
      const floor = new Date(now().getTime() - BASIC.historyDays * 86400_000);
      q.createdAt = { ...(q.createdAt ?? {}), $gte: q.createdAt?.$gte && q.createdAt.$gte > floor ? q.createdAt.$gte : floor };
    }
    const s = String(search).trim().replace(/^#/, '');
    if (s) {
      if (/^\d+$/.test(s)) q.number = Number(s);
      else q.customerName = { $regex: escapeRegex(s.slice(0, 40)), $options: 'i' };
    }
    const rows = await C('receipts').find(q).sort({ createdAt: -1 }).limit(Math.min(limit, 200)).toArray();
    return rows.map((r) => ({
      id: r._id, number: r.number, type: r.type, status: r.status, createdAt: r.createdAt, total: r.totals.total,
      employeeName: r.employeeName, customerName: r.customerName, diningOption: r.diningOption,
      payments: r.payments.map((p) => p.typeName), kinds: [...new Set(r.payments.map((p) => p.kind))], refundOfNumber: r.refundOfNumber ?? null,
      cancel: r.type === 'refund' ? !!r.cancel : !!r.cancelled, reason: r.type === 'refund' ? r.reason ?? null : r.cancelled?.reason ?? null,
      itemsCount: r.lines.reduce((a, l) => a + l.qty, 0),
    }));
  }

  // ---------------------------------------------------------------- شاشة التحضير (KDS)
  async function kdsList(actor) {
    requirePerm(actor, 'kds.use');
    const since = new Date(now().getTime() - 12 * 3600_000);
    const rows = await C('receipts').find({ type: 'sale', 'prep.status': { $in: ['new', 'preparing', 'ready'] }, createdAt: { $gte: since } }).sort({ createdAt: 1 }).limit(80).toArray();
    // آخر الطلبات المسلّمة في الوردية الحالية: لإلغاء طلب لم يستلمه الزبون
    const shift = await C('shifts').findOne({ status: 'open' });
    const served = shift ? await C('receipts').find({ type: 'sale', shiftId: shift._id, 'prep.status': 'served', status: { $ne: 'refunded' } }).sort({ 'prep.updatedAt': -1 }).limit(30).toArray() : [];
    // المبالغ لمن يرى الإيصالات أو يلغي (نافذة الإلغاء تعرض المبلغ المُرجع)، لا للباريستا
    const money = can(actor.role, 'receipts.view') || can(actor.role, 'pos.cancel');
    return [...rows, ...served].map((r) => ({
      id: r._id, number: r.number, createdAt: r.createdAt, prep: r.prep, diningOption: r.diningOption, diningOptionId: r.diningOptionId ?? null, customerName: r.customerName,
      ticketName: r.ticketName, customerPrefs: r.customerPrefs ?? null, employeeName: r.employeeName, status: r.status, paymentTypeId: r.payments[0]?.typeId ?? null,
      lines: r.lines.map((l) => ({ name: l.itemName, variant: l.variantName, qty: l.qty, refundedQty: l.refundedQty, sentQty: l.sentQty ?? 0, ...(money ? { total: l.total } : {}), modifiers: l.modifiers.map((m) => m.name), note: l.note })),
    }));
  }

  async function kdsAdvance(actor, receiptId, { from, to } = {}) {
    requirePerm(actor, 'kds.use');
    const next = to ?? PREP_FLOW[from];
    if (!PREP_JUMPS[from]?.includes(next)) throw bad('INVALID_CHOICE', 'from');
    // الانتقال مشروط بالحالة الحالية: نقرتان متزامنتان لا تقفزان مرحلتين
    const set = { $set: { 'prep.status': next, 'prep.updatedAt': now(), [`prep.${next}At`]: now() } };
    let r = await C('receipts').updateOne({ _id: checkId(receiptId), 'prep.status': from }, set);
    if (!r.matchedCount) r = await C('qr_orders').updateOne({ _id: receiptId, status: 'accepted', 'prep.status': from }, set);
    return { advanced: r.matchedCount === 1, status: next };
  }

  /** «عاجل»: يقدّم الطلب على غيره في شاشة التحضير */
  async function kdsUrgent(actor, receiptId, { urgent } = {}) {
    requirePerm(actor, 'kds.use');
    const q = { _id: checkId(receiptId), 'prep.status': { $in: ['new', 'preparing', 'ready'] } };
    let r = await C('receipts').updateOne(q, { $set: { 'prep.urgent': urgent === true } });
    if (!r.matchedCount) r = await C('qr_orders').updateOne(q, { $set: { 'prep.urgent': urgent === true } });
    if (!r.matchedCount) throw notFound();
    return { urgent: urgent === true };
  }

  // ---------------------------------------------------------------- التذاكر المفتوحة
  function cleanTicketLines(lines) {
    if (!Array.isArray(lines) || lines.length > 100) throw bad('INVALID_LIST', 'lines');
    return lines.map((l) => ({
      variantId: checkId(l.variantId, 'variantId'), qty: int(l.qty, { field: 'qty', min: 1, max: 999 }),
      modifierOptionIds: Array.isArray(l.modifierOptionIds) ? l.modifierOptionIds.map((o) => checkId(o, 'modifierOptionId')) : [],
      discountIds: Array.isArray(l.discountIds) ? l.discountIds.map((o) => checkId(o, 'discountId')) : [],
      note: str(l.note, { field: 'note', max: 120, optional: true }),
      ...(l.sentQty ? { sentQty: Math.min(int(l.qty, { field: 'qty', min: 1, max: 999 }), int(l.sentQty, { field: 'sentQty', min: 0, max: 999 })) } : {}),
    }));
  }

  async function saveTicket(actor, input = {}) {
    requirePerm(actor, 'pos.tickets');
    const doc = {
      name: str(input.name, { field: 'name', min: 1, max: 40 }),
      note: str(input.note, { field: 'note', max: 120, optional: true }),
      lines: cleanTicketLines(input.lines),
      discountIds: Array.isArray(input.discountIds) ? input.discountIds.map((d) => checkId(d, 'discountId')) : [],
      customerId: input.customerId ? checkId(input.customerId, 'customerId') : null,
      diningOption: input.diningOption ? checkId(input.diningOption, 'diningOption') : null,
      displayTotal: Number.isSafeInteger(input.displayTotal) ? input.displayTotal : 0,
      updatedAt: now(), updatedBy: actor.name,
    };
    if (doc.lines.length === 0) throw bad('EMPTY_TICKET');
    // طاولة من الخريطة: اسم التذكرة اسم الطاولة، ولا تذكرتان مفتوحتان على طاولة واحدة
    if (input.tableId) {
      const table = ((await getSettings(db)).floor?.tables ?? []).find((t) => t.id === input.tableId && t.kind === 'table');
      if (!table) throw bad('UNKNOWN_TABLE');
      const taken = await C('tickets').findOne({ tableId: table.id });
      if (taken && taken._id !== input.id) throw conflict('TABLE_TAKEN', table.name);
      Object.assign(doc, { tableId: table.id, name: table.name });
    }
    // فهرس فريد جزئي على tableId يمنع حجز طاولة واحدة من جهازين في نفس اللحظة
    const takenErr = (e) => (isDup(e) ? conflict('TABLE_TAKEN', doc.name) : e);
    if (input.id) {
      // تحقق النسخة: جهازان يعدّلان نفس التذكرة لا يكتب أحدهما فوق الآخر
      let r;
      try {
        r = await C('tickets').updateOne({ _id: checkId(input.id), version: int(input.version, { field: 'version' }) },
          { $set: doc, $inc: { version: 1 }, ...(doc.tableId ? {} : { $unset: { tableId: '' } }) });
      } catch (e) { throw takenErr(e); }
      if (!r.matchedCount) throw conflict('TICKET_CHANGED');
      return out(await C('tickets').findOne({ _id: input.id }));
    }
    const created = { _id: newId(), ...doc, version: 1, createdAt: now(), employeeId: actor.id, employeeName: actor.name };
    try { await C('tickets').insertOne(created); } catch (e) { throw takenErr(e); }
    return out(created);
  }

  /**
   * نقل تذكرة طاولة إلى طاولة فارغة (الزبائن انتقلوا من طاولة 4 إلى 6): الأسطر كما هي، يتغير الطاولة والاسم فقط.
   * الطاولة المشغولة تُرفض TABLE_TAKEN (والفهرس الفريد يحمي من جهازين في نفس اللحظة).
   */
  async function moveTicket(actor, ticketId, input = {}) {
    requirePerm(actor, 'pos.tickets');
    const t = await C('tickets').findOne({ _id: checkId(ticketId) });
    if (!t) throw notFound();
    const table = ((await getSettings(db)).floor?.tables ?? []).find((x) => x.id === input.tableId && x.kind === 'table');
    if (!table) throw bad('UNKNOWN_TABLE');
    if (t.tableId === table.id) return out(t);
    const taken = await C('tickets').findOne({ tableId: table.id });
    if (taken) throw conflict('TABLE_TAKEN', table.name);
    try {
      await C('tickets').updateOne({ _id: t._id }, { $set: { tableId: table.id, name: table.name, updatedAt: now(), updatedBy: actor.name }, $inc: { version: 1 } });
    } catch (e) {
      if (isDup(e)) throw conflict('TABLE_TAKEN', table.name);
      throw e;
    }
    await audit({ ...ctx, actor }, 'ticket.move', { from: t.name, to: table.name });
    return out(await C('tickets').findOne({ _id: t._id }));
  }

  async function listTickets(actor) {
    requirePerm(actor, 'pos.tickets');
    return (await C('tickets').find({}).sort({ updatedAt: -1 }).toArray()).map((t) => out(t));
  }

  async function deleteTicket(actor, ticketId) {
    requirePerm(actor, 'pos.void_saved');
    const t = await C('tickets').findOne({ _id: checkId(ticketId) });
    if (!t) throw notFound();
    await C('tickets').deleteOne({ _id: t._id });
    await audit({ ...ctx, actor }, 'ticket.delete', { name: t.name, lines: t.lines.length });
    return { ok: true };
  }

  // ---------------------------------------------------------------- العملاء
  async function listCustomers(actor, { search = '', away, birthdays, phone } = {}) {
    requirePerm(actor, 'customers.manage');
    // بحث برقم الهاتف من شاشة البيع: آخر أرقام الموبايل تكفي (07701234567 أو 1234567)
    if (phone) {
      const d = String(phone).replace(/\D/g, '').slice(-10);
      if (d.length < 4) return [];
      return (await C('customers').find({ phone: { $regex: `${escapeRegex(d)}$` } }).limit(10).toArray()).map((c) => out(c));
    }
    // أعياد الميلاد خلال الأيام السبعة القادمة (لرسالة تهنئة وهدية)
    if (birthdays === '1' || birthdays === true) {
      const tz = (await getSettings(db)).tzOffsetMin ?? 180;
      const days = Array.from({ length: 8 }, (_, i) => new Date(now().getTime() + tz * 60000 + i * 86400000).toISOString().slice(5, 10));
      const list = await C('customers').find({ birthday: { $in: days } }).limit(200).toArray();
      return list.sort((a, b) => days.indexOf(a.birthday) - days.indexOf(b.birthday)).map((c) => out(c));
    }
    // الغائبون: زاروا من قبل ولم يرجعوا منذ «أيام الغياب» في إعدادات الولاء، ولهم رقم نتواصل عليه
    if (away === '1' || away === true) {
      const days = loyaltyOf(await getSettings(db)).awayDays;
      const before = new Date(now().getTime() - days * 86400_000);
      return (await C('customers').find({ lastVisitAt: { $lt: before }, phone: { $ne: null } }).sort({ lastVisitAt: 1 }).limit(200).toArray()).map((c) => out(c));
    }
    const s = String(search).trim().slice(0, 40);
    // رقم بطاقة الولاء (MC-5472-7170): ممسوح بقارئ رموز أو مكتوب، بالأرقام العربية هم
    const no = s.replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/^mc/i, '').replace(/[\s·-]/g, '');
    const q = s ? { $or: [...(/^\d{4,8}$/.test(no) ? [{ cardNo: { $regex: `^${no}` } }] : []), { name: { $regex: escapeRegex(s), $options: 'i' } }, { phone: { $regex: escapeRegex(s) } }] } : {};
    return (await C('customers').find(q).sort({ lastVisitAt: -1, name: 1 }).limit(100).toArray()).map((c) => out(c));
  }

  async function saveCustomer(actor, input = {}) {
    requirePerm(actor, 'customers.manage');
    const phone = str(input.phone, { field: 'phone', max: 20, optional: true });
    if (phone && !/^[0-9+\- ]{7,20}$/.test(phone)) throw bad('INVALID_PHONE');
    const birthday = str(input.birthday, { field: 'birthday', max: 5, optional: true });
    if (birthday && !/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(birthday)) throw bad('INVALID_DATE', 'birthday');
    const doc = {
      name: str(input.name, { field: 'name', min: 2, max: 50 }),
      phone: phone ? phone.replace(/[\s-]/g, '') : null,
      note: str(input.note, { field: 'note', max: 200, optional: true }),
      // ملف العميل: تفضيلات وحساسية تظهر للكاشير وعلى تذكرة التحضير، وعيد ميلاد (شهر-يوم) لهدية ورسالة
      prefs: str(input.prefs, { field: 'prefs', max: 120, optional: true }),
      allergy: str(input.allergy, { field: 'allergy', max: 80, optional: true }),
      birthday: birthday || null,
      updatedAt: now(),
    };
    try {
      if (input.id) {
        const r = await C('customers').updateOne({ _id: checkId(input.id) }, { $set: doc });
        if (!r.matchedCount) throw notFound();
        return out(await C('customers').findOne({ _id: input.id }));
      }
      // نقاط الترحيب: تُسجَّل في دفتر النقاط مثل أي حركة (رصيد الزبون = مجموع دفتره)
      const welcome = loyaltyOf(planSettings(await getSettings(db)));
      const gift = welcome.enabled ? welcome.welcomePoints : 0;
      const created = { _id: newId(), ...doc, points: gift, wallet: 0, visits: 0, totalSpent: 0, lastVisitAt: null, createdAt: now() };
      await C('customers').insertOne(created);
      if (gift > 0) await C('point_moves').insertOne({ _id: newId(), key: `welcome:${created._id}`, customerId: created._id, delta: gift, at: now() });
      return out(created);
    } catch (e) {
      if (isDup(e)) throw conflict('PHONE_IN_USE');
      throw e;
    }
  }

  /** رقم بطاقة الولاء: 8 أرقام ثابتة للعميل، تنعطى أول مرة تنفتح بطاقته (ما تبدي بصفر حتى ما تشبه رقم الموبايل) */
  async function withCardNo(c) {
    for (let i = 0; i < 5 && !c.cardNo; i++) {
      const cardNo = String(10_000_000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 90_000_000));
      try { await C('customers').updateOne({ _id: c._id, cardNo: { $exists: false } }, { $set: { cardNo } }); } catch (e) { if (!isDup(e)) throw e; }
      c = await C('customers').findOne({ _id: c._id }) ?? c;
    }
    return c;
  }

  /**
   * «بطاقتي»: ما يراه الزبون على هاتفه (صفحة الطلب، البيجر، رابط البطاقة). بلا هاتفه الكامل ولا سجل مشترياته.
   * المستوى وما بقي للتالي، النقاط وقيمتها، «مشروب مجاني» من نقاطه (1 نقطة = 1 د.ع: طلبه المعتاد أو أغلى صنف تكفيه)،
   * رصيد المحفظة، هدية عيد الميلاد القريبة، والعروض (كوبونات المقهى المعلّمة «تظهر للزبائن»).
   */
  async function customerCard(customerId) {
    const found = await C('customers').findOne({ _id: customerId });
    if (!found) return null;
    const c = await withCardNo(found);
    const settings = planSettings(await getSettings(db));
    const L = loyaltyOf(settings);
    const SC = stampsOf(settings);
    const tz = settings.tzOffsetMin ?? 180;
    const today = new Date(now().getTime() + tz * 60000).toISOString().slice(0, 10);
    // «مشروب مجاني بالنقاط» فقط إذا حدده المقهى في إعدادات الولاء (الصنف وحجمه، ويُستبدل بسعره نقاطاً: 1 نقطة = 1 د.ع)
    let reward = null;
    if (L.enabled && L.reward) {
      const v = await C('variants').findOne({ _id: L.reward.variantId, active: { $ne: false } });
      const item = v && await C('items').findOne({ _id: v.itemId, active: { $ne: false } });
      if (item && v.price > 0) {
        const name = [item.name, v.name].filter(Boolean).join(' ');
        reward = c.points >= v.price ? { free: true, name, price: v.price } : { free: false, name, price: v.price, remaining: v.price - c.points };
      }
    }
    const tier = L.enabled ? tierOf(c.totalSpent ?? 0, L.tiers) : null;
    const next = L.enabled ? nextTier(c.totalSpent ?? 0, L.tiers) : null;
    const coupons = await C('coupons').find({ active: true, showToCustomers: true }).limit(20).toArray();
    const used = new Set((await C('coupon_uses').find({ customerId: c._id }).project({ couponId: 1 }).toArray()).map((u) => u.couponId));
    const offers = coupons.filter((x) => (!x.expiresAt || new Date(x.expiresAt) > now()) && (x.maxUses === null || x.uses < x.maxUses) && !(x.oncePerCustomer && used.has(x._id)))
      .map((x) => ({ code: x.code, name: x.name, type: x.type, value: x.value, minTotal: x.minTotal, expiresAt: x.expiresAt ?? null }));
    return {
      shop: settings.name, logo: settings.logo?.src ?? null, name: c.name, cardNo: c.cardNo ?? null, loyalty: L.enabled,
      tier: tier ? { id: tier.id, name: tier.name, bonusBp: tier.bonusBp, discountBp: tier.discountBp ?? 0 } : null,
      // progressBp: كم قطع من المستوى الحالي للتالي (للشريط فقط، بلا مبلغ صرفه)
      // pointsLeft (2026-12-07، طلب المالك): «باقي X نقطة» بدل الدينار — النقاط اللي يجمعها الزبون لحد ما يوصل المستوى (حسب نسبة النقاط ومستواه الحالي)
      next: next ? { id: next.tier.id, name: next.tier.name, remaining: next.remaining, pointsLeft: Math.max(1, earnPoints(next.remaining, L, c.totalSpent ?? 0)), bonusBp: next.tier.bonusBp, discountBp: next.tier.discountBp ?? 0,
        progressBp: Math.max(0, Math.min(10000, Math.floor((10000 * (next.tier.minSpent - (tier?.minSpent ?? 0) - next.remaining)) / Math.max(1, next.tier.minSpent - (tier?.minSpent ?? 0))))) } : null,
      points: L.enabled ? c.points : 0, reward, wallet: c.wallet ?? 0, visits: c.visits ?? 0,
      birthday: L.enabled && L.birthdayPoints && nearBirthday(c.birthday, today)
        ? { points: L.birthdayPoints, received: !!(await C('point_moves').findOne({ key: `bday:${c._id}:${today.slice(0, 4)}` })) } : null,
      offers: ctx.plan === 'basic' ? [] : offers,
      // بطاقة الأختام: كم ختم عنده من كم، وهل الكوب المجاني جاهز
      stamps: SC.enabled ? { need: SC.need, have: c.stamps ?? 0, label: SC.label, free: (c.stamps ?? 0) >= SC.need } : null,
    };
  }

  /** عميل من طلب QR (بلا موظف): نقاط الترحيب كالعميل العادي، و guestKey يربط جهاز الزبون به في الزيارات القادمة */
  async function createGuestCustomer({ name, phone = null, guestKey, birthday = null }) {
    const welcome = loyaltyOf(planSettings(await getSettings(db)));
    const gift = welcome.enabled ? welcome.welcomePoints : 0;
    const created = { _id: newId(), name: String(name).slice(0, 50), phone, note: null, prefs: null, allergy: null, birthday, guestKey, source: 'qr',
      points: gift, wallet: 0, visits: 0, totalSpent: 0, lastVisitAt: null, createdAt: now(), updatedAt: now() };
    try {
      await C('customers').insertOne(created);
    } catch (e) {
      if (!isDup(e)) throw e;
      // سبقه طلب ثانٍ لنفس الزبون (نفس الرقم أو الجهاز): نفس العميل
      const same = await C('customers').findOne(phone ? { $or: [{ phone }, { guestKey }] } : { guestKey });
      if (same) return same;
      throw e;
    }
    if (gift > 0) await C('point_moves').insertOne({ _id: newId(), key: `welcome:${created._id}`, customerId: created._id, delta: gift, at: now() });
    return created;
  }

  async function getCustomer(actor, customerId) {
    requirePerm(actor, 'customers.manage');
    const c = await C('customers').findOne({ _id: checkId(customerId) });
    if (!c) throw notFound();
    const receipts = await C('receipts').find({ customerId: c._id }).sort({ createdAt: -1 }).limit(50).toArray();
    return { ...out(c), wallet: c.wallet ?? 0, usual: usualOrder(receipts), receipts: !can(actor?.role, 'receipts.view') ? null : receipts.slice(0, 20).map((r) => ({ id: r._id, number: r.number, type: r.type, createdAt: r.createdAt, total: r.totals.total })) };
  }

  /** «طلبه المعتاد»: أكثر 3 أصناف (بحجمها وإضافاتها) في آخر 50 فاتورة، ما تكرر مرتين على الأقل */
  function usualOrder(receipts) {
    const count = new Map();
    for (const r of receipts) {
      if (r.type !== 'sale') continue;
      for (const l of r.lines) {
        const left = l.qty - (l.refundedQty ?? 0);
        if (left <= 0) continue;
        const key = `${l.variantId}|${(l.modifiers ?? []).map((m) => m.name).sort().join(',')}`;
        const e = count.get(key) ?? { variantId: l.variantId, itemName: l.itemName, variantName: l.variantName, modifiers: (l.modifiers ?? []).map((m) => m.name), times: 0 };
        e.times += 1;
        count.set(key, e);
      }
    }
    return [...count.values()].filter((e) => e.times >= 2).sort((a, b) => b.times - a.times).slice(0, 3);
  }

  return {
    createSale, refund, recoverPending, getReceipt, listReceipts, kdsList, kdsAdvance, kdsUrgent,
    saveTicket, moveTicket, listTickets, deleteTicket, listCustomers, saveCustomer, createGuestCustomer, customerCard, getCustomer, AppError,
  };
}
