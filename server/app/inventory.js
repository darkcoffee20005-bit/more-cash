// المخزون: دفتر حركات (stock_moves) بمفتاح فريد لكل حركة + رصيد مخزّن على الحجم يُحدَّث بـ $inc.
// المفتاح الفريد يجعل كل حركة تُطبَّق مرة واحدة مهما تكررت المحاولة؛ والرصيد قابل لإعادة البناء من الدفتر.
import { costOf, formatMilli, parseMilli, weightedCost } from '../../shared/calc.js';
import { AppError, audit, bad, id as checkId, int, isDup, notFound, oneOf, requirePerm, str } from './core.js';
import { createCostReplay } from './cost-replay.js';

export const MOVE_REASON = Object.freeze({
  initial: 'رصيد افتتاحي', sale: 'بيع', refund: 'استرجاع', receive: 'استلام', receive_fix: 'تصحيح استلام', cost_fix: 'تصحيح سعر', loss: 'هدر/تالف', count: 'جرد', adjust: 'تعديل',
});

/** بصمة قصيرة ثابتة (FNV-1a 32 بت) لنص: مفتاح idempotency يعمل في الخادم والمتصفح (النسخة التجريبية) */
function fnv(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0') + text.length.toString(16);
}

export function createInventory(ctx) {
  const { db, now } = ctx;
  const moves = () => db.collection('stock_moves');
  const variants = () => db.collection('variants');
  const replay = createCostReplay(ctx);

  /** يطبّق حركة مرة واحدة فقط. يعيد true إن طُبّقت الآن، false إن كانت مطبّقة سابقاً. */
  async function applyMove({ key, variantId, delta, reason, refId = null, by = null, costMilli = null, note = null, unitCostMilli = null, value = null, fromDrawer = false }) {
    if (!Number.isSafeInteger(delta) || delta === 0) return false;
    // البيع لا ينزل بالرصيد تحت الصفر (بيع بلا إنترنت أو بيعان متزامنان على آخر قطعة): يُخصم المتوفر فقط
    if (reason === 'sale' && delta < 0) return applySaleMove({ key, variantId, delta, refId, by });
    try {
      await moves().insertOne({ _id: ctx.newId(), key, variantId, delta, reason, refId, note, by: by?.id ?? null, byName: by?.name ?? null, at: now(), costMilli, ...(unitCostMilli !== null ? { unitCostMilli } : {}), ...(value !== null ? { value } : {}), ...(fromDrawer ? { fromDrawer: true } : {}) });
    } catch (e) {
      if (isDup(e)) return false;
      throw e;
    }
    const set = costMilli !== null ? { costMilli } : {};
    await variants().updateOne({ _id: variantId }, { $inc: { stock: delta }, ...(Object.keys(set).length ? { $set: set } : {}) });
    return true;
  }

  async function applySaleMove({ key, variantId, delta, refId, by }) {
    if (await moves().findOne({ key })) return false;
    for (let attempt = 0; attempt < 5; attempt++) {
      const v = await variants().findOne({ _id: variantId });
      if (!v) return false;
      const take = Math.min(-delta, Math.max(0, v.stock));
      if (take === 0) {
        await audit({ ...ctx, actor: by ? { id: by.id, name: by.name } : null }, 'inventory.shortfall', { variantId, wanted: -delta, taken: 0, refId });
        return false;
      }
      const r = await variants().updateOne({ _id: variantId, stock: { $gte: take } }, { $inc: { stock: -take } });
      if (!r.matchedCount) continue; // تغيّر الرصيد بين القراءة والخصم: أعد المحاولة
      try {
        await moves().insertOne({ _id: ctx.newId(), key, variantId, delta: -take, reason: 'sale', refId, note: take < -delta ? `نقص ${-delta - take}` : null, by: by?.id ?? null, byName: by?.name ?? null, at: now(), costMilli: null });
      } catch (e) {
        await variants().updateOne({ _id: variantId }, { $inc: { stock: take } }); // سبق تطبيقها
        if (isDup(e)) return false;
        throw e;
      }
      if (take < -delta) await audit({ ...ctx, actor: by ? { id: by.id, name: by.name } : null }, 'inventory.shortfall', { variantId, wanted: -delta, taken: take, refId });
      return true;
    }
    return false;
  }

  async function list(actor) {
    requirePerm(actor, 'admin.inventory');
    const vs = await variants().find({ active: true, trackStock: true }).toArray();
    const items = new Map((await db.collection('items').find({ _id: { $in: [...new Set(vs.map((v) => v.itemId))] } }).toArray()).map((i) => [i._id, i]));
    const issues = await costWarnings();
    const rows = vs.filter((v) => items.get(v.itemId)?.active !== false).map((v) => {
      const item = items.get(v.itemId);
      return {
        ...(issues.has(v._id) ? { issue: issues.get(v._id) } : {}),
        variantId: v._id, itemId: v.itemId, name: v.name ? `${item.name} — ${v.name}` : item.name, unit: item.unit ?? 'قطعة',
        ingredient: !item.forSale, stock: v.stock, lowStock: v.lowStock, costMilli: v.costMilli,
        value: v.stock > 0 ? costOf(v.stock, v.costMilli) : 0, low: v.stock <= v.lowStock,
      };
    });
    rows.sort((a, b) => Number(b.low) - Number(a.low) || Number(b.ingredient) - Number(a.ingredient) || a.name.localeCompare(b.name, 'ar'));
    return { rows, totalValue: rows.reduce((a, r) => a + r.value, 0), lowCount: rows.filter((r) => r.low).length };
  }

  /** المواد اللي كلفتها تخلّي صنفاً ينباع بخسارة: مادة → {item, price, cost, part} (المادة الأغلى بالوصفة، أكبر خسارة) */
  async function costWarnings() {
    const all = await variants().find({ active: { $ne: false } }).toArray();
    const byId = new Map(all.map((v) => [v._id, v]));
    const items = new Map((await db.collection('items').find({ _id: { $in: [...new Set(all.map((v) => v.itemId))] } }).toArray()).map((i) => [i._id, i]));
    const out = new Map();
    for (const v of all) {
      const item = items.get(v.itemId);
      if (!item?.forSale || item.active === false || !(v.price > 0)) continue;
      const parts = v.recipe?.length ? v.recipe.map((r) => ({ id: r.variantId, cost: costOf(r.qty, byId.get(r.variantId)?.costMilli ?? 0) })) : v.trackStock ? [{ id: v._id, cost: costOf(1, v.costMilli ?? 0) }] : [];
      const cost = parts.reduce((a, x) => a + x.cost, 0);
      if (cost <= v.price) continue;
      const top = parts.reduce((a, x) => (x.cost > a.cost ? x : a));
      if (out.has(top.id) && out.get(top.id).cost - out.get(top.id).price >= cost - v.price) continue;
      out.set(top.id, { item: v.name ? `${item.name} — ${v.name}` : item.name, price: v.price, cost, part: top.cost });
    }
    return out;
  }

  async function adjust(actor, input = {}) {
    requirePerm(actor, 'admin.inventory');
    const clientId = checkId(input.clientId, 'clientId');
    const type = oneOf(input.type, ['receive', 'loss', 'count', 'adjust'], 'type');
    const v = await variants().findOne({ _id: checkId(input.variantId, 'variantId') });
    if (!v || !v.trackStock) throw notFound('VARIANT_NOT_TRACKED');
    // إعادة إرسال نفس العملية: تُعاد النتيجة قبل أي تحقق من الرصيد (الذي تغيّر بسببها)
    const done = await moves().findOne({ key: `adj:${clientId}` });
    if (done) return { applied: false, delta: done.delta, stock: v.stock, costMilli: v.costMilli };
    const note = str(input.note, { field: 'note', max: 120, optional: true });
    let delta;
    let costMilli = null;
    let unitCostMilli = null;
    if (type === 'receive') {
      const qty = int(input.qty, { field: 'qty', min: 1, max: 10_000_000 });
      delta = qty;
      if (input.cost !== undefined && input.cost !== '') {
        unitCostMilli = parseMilli(input.cost);
        costMilli = weightedCost(v.stock, v.costMilli, qty, unitCostMilli);
        if (input.confirmCost !== true && unitCostMilli > 0) {
          const issue = await priceCheck([{ variantId: v._id, costMilli }]);
          if (issue) throw new AppError(409, 'COST_ABOVE_PRICE', JSON.stringify(issue));
        }
      }
    } else if (type === 'loss') {
      delta = -int(input.qty, { field: 'qty', min: 1, max: 10_000_000 });
      if (!note) throw bad('REQUIRED', 'note');
      if (-delta > v.stock) throw bad('INSUFFICIENT_STOCK', String(v.stock));
    } else if (type === 'count') {
      delta = int(input.qty, { field: 'qty', min: 0, max: 10_000_000 }) - v.stock;
    } else {
      if (!Number.isSafeInteger(input.qty) || input.qty === 0) throw bad('INVALID_NUMBER', 'qty');
      delta = input.qty;
      if (!note) throw bad('REQUIRED', 'note');
      if (v.stock + delta < 0) throw bad('INSUFFICIENT_STOCK', String(v.stock));
    }
    // هدر/جرد/تعديل: قيمة الحركة بتكلفة الوحدة لحظتها (دينار صحيح بإشارة) — النقص يُطرح من صافي الربح
    let value = type === 'receive' || delta === 0 ? null : (delta < 0 ? -costOf(-delta, v.costMilli ?? 0) : costOf(delta, v.costMilli ?? 0));
    // الاستلام يحفظ المبلغ المدفوع فعلاً (مجموع السطر) ليظهر في المشتريات بلا فرق تقريب
    if (type === 'receive' && Number.isSafeInteger(input.amount) && input.amount >= 0) value = input.amount;
    const applied = delta === 0 ? false : await applyMove({ key: `adj:${clientId}`, variantId: v._id, delta, reason: type, by: actor, costMilli, note, unitCostMilli, value, ...(input.fromDrawer ? { fromDrawer: true } : {}) });
    if (applied) await audit({ ...ctx, actor }, `inventory.${type}`, { variantId: v._id, delta, note });
    const after = await variants().findOne({ _id: v._id });
    return { applied, delta, stock: after.stock, costMilli: after.costMilli };
  }

  /** مواد المخزون المتاحة للاستلام (المكونات والأصناف المتتبعة) */
  async function stockItems() {
    const vs = await variants().find({ active: true, trackStock: true }).toArray();
    const items = new Map((await db.collection('items').find({ _id: { $in: [...new Set(vs.map((v) => v.itemId))] } }).toArray()).map((i) => [i._id, i]));
    return vs.filter((v) => items.get(v.itemId)?.active !== false).map((v) => {
      const item = items.get(v.itemId);
      return { id: v._id, name: v.name ? `${item.name} — ${v.name}` : item.name, unit: item.unit ?? 'قطعة' };
    });
  }

  /** قراءة صورة فاتورة: تُعاد الأسطر للمراجعة فقط، لا يُكتب شيء في المخزون هنا */
  async function scanInvoice(actor, input = {}) {
    requirePerm(actor, 'admin.inventory');
    if (!ctx.readInvoice) throw new AppError(503, 'SCAN_NOT_CONFIGURED');
    const mediaType = oneOf(input.mediaType, ['image/jpeg', 'image/png', 'image/webp'], 'mediaType');
    if (typeof input.image !== 'string' || input.image.length < 100 || input.image.length > 4_500_000 || !/^[A-Za-z0-9+/=]+$/.test(input.image)) throw bad('INVALID_IMAGE');
    const stock = await stockItems();
    let r;
    try {
      r = await ctx.readInvoice({ image: input.image, mediaType, stock });
    } catch (e) {
      ctx.log?.error?.(e);
      throw new AppError(502, 'SCAN_FAILED');
    }
    const ids = new Map(stock.map((x) => [x.id, x]));
    const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
    const lines = (Array.isArray(r?.lines) ? r.lines : []).slice(0, 60).map((l) => {
      const match = ids.get(l.matchId) ?? null;
      const qty = num(l.stockQty);
      return {
        description: String(l.description ?? '').slice(0, 80), invoiceQty: num(l.invoiceQty), invoiceUnit: l.invoiceUnit ? String(l.invoiceUnit).slice(0, 20) : null,
        lineTotal: num(l.lineTotal) === null ? null : Math.round(l.lineTotal), variantId: match?.id ?? null, unit: match?.unit ?? null,
        qty: match && qty !== null ? Math.round(qty) : null,
      };
    });
    const total = num(r?.total);
    return { supplier: r?.supplier ? String(r.supplier).slice(0, 60) : null, date: typeof r?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : null,
      total: total === null ? null : Math.round(total), lines };
  }

  /** استلام مشتريات دفعة واحدة (يدوياً أو بعد مراجعة الفاتورة). كل سطر حركة مستقلة بمفتاح ثابت → آمن لإعادة المحاولة */
  /**
   * فحص الكلفة قبل الاستلام: بالسعر الجديد هل تصير كلفة صنف للبيع أكبر من سعره؟ (غالباً كمية بالكيلو ووحدة المادة غرام)
   * changes = [{variantId, costMilli}] الكلفة بعد الاستلام. يرجع أول صنف يخسر مع سببه، أو null.
   */
  async function priceCheck(changes) {
    const next = new Map(changes.map((c) => [c.variantId, c.costMilli]));
    const all = await variants().find({ active: { $ne: false } }).toArray();
    const byId = new Map(all.map((c) => [c._id, c]));
    const sale = all.filter((v) => next.has(v._id) || (v.recipe ?? []).some((r) => next.has(r.variantId)));
    const items = new Map((await db.collection('items').find({ _id: { $in: [...new Set(all.map((v) => v.itemId))] } }).toArray()).map((i) => [i._id, i]));
    const costOfV = (id) => next.get(id) ?? byId.get(id)?.costMilli ?? 0;
    for (const v of sale) {
      const item = items.get(v.itemId);
      if (!item?.forSale || item.active === false || !(v.price > 0)) continue;
      const cost = v.recipe?.length ? v.recipe.reduce((a, r) => a + costOf(r.qty, costOfV(r.variantId)), 0) : costOf(1, costOfV(v._id));
      if (cost <= v.price) continue;
      const r = (v.recipe ?? []).find((x) => next.has(x.variantId));
      const ing = r ? byId.get(r.variantId) : v;
      const ingItem = items.get(ing.itemId);
      return { item: v.name ? `${item.name} — ${v.name}` : item.name, price: v.price, cost, ingredient: ingItem?.name ?? '', unit: ingItem?.unit ?? 'قطعة', unitCost: formatMilli(next.get(ing._id)), recipeQty: r?.qty ?? 1 };
    }
    return null;
  }

  async function receiveBatch(actor, input = {}) {
    requirePerm(actor, 'admin.inventory');
    if (!Array.isArray(input.lines) || input.lines.length === 0 || input.lines.length > 60) throw bad('INVALID_LIST', 'lines');
    const supplier = str(input.supplier, { field: 'supplier', max: 60, optional: true });
    const note = supplier ? `مشتريات من ${supplier}` : 'استلام مشتريات';
    // التحقق من كل الأسطر قبل كتابة أي شيء: الدفعة تُقبل كاملة أو تُرفض كاملة
    const lines = input.lines.map((l) => {
      if (!l || typeof l !== 'object') throw bad('INVALID_LIST', 'lines');
      const qty = int(l.qty, { field: 'lines.qty', min: 1, max: 10_000_000 });
      const total = l.total === undefined || l.total === null || l.total === '' ? null : int(l.total, { field: 'lines.total', min: 0, max: 1_000_000_000 });
      // مفتاح لكل سطر يولّده الجهاز (يتغير إن عُدّل السطر) → إعادة المحاولة لا تكرر ولا تتخطى سطراً
      return { id: checkId(l.id, 'lines.id'), variantId: checkId(l.variantId, 'lines.variantId'), qty, total };
    });
    if (new Set(lines.map((l) => l.id)).size !== lines.length) throw bad('DUPLICATE_ID', 'lines.id');
    const found = await variants().find({ _id: { $in: [...new Set(lines.map((l) => l.variantId))] } }).toArray();
    const tracked = new Set(found.filter((v) => v.trackStock && v.active !== false).map((v) => v._id));
    if (lines.some((l) => !tracked.has(l.variantId))) throw notFound('VARIANT_NOT_TRACKED');
    // سعر غلط بالاستلام (كيلو بدل غرام…) يخلّي الربح الإجمالي بالسالب: نسأل قبل ما نكتب (detail = JSON للواجهة)
    if (input.confirmCost !== true) {
      const stock = new Map(found.map((v) => [v._id, v]));
      const after = new Map();
      for (const l of lines.filter((x) => x.total !== null && x.total > 0)) {
        const v = stock.get(l.variantId);
        const prev = after.get(v._id) ?? { stock: v.stock, cost: v.costMilli ?? 0 };
        after.set(v._id, { stock: prev.stock + l.qty, cost: weightedCost(Math.max(0, prev.stock), prev.cost, l.qty, Math.round((l.total * 1000) / l.qty)) });
      }
      const issue = after.size ? await priceCheck([...after].map(([variantId, x]) => ({ variantId, costMilli: x.cost }))) : null;
      if (issue) throw new AppError(409, 'COST_ABOVE_PRICE', JSON.stringify(issue));
    }
    // الدفع نقداً من درج الوردية المفتوحة: سحب واحد بمجموع الأسطر قبل أي إضافة للمخزون (نقد غير كافٍ = لا شيء يُكتب).
    // المفتاح مشتق من معرّفات الأسطر: إعادة إرسال نفس الدفعة لا تسحب مرتين، وتعديل أي سطر يغيّره
    let paidFromDrawer = 0;
    if (input.fromDrawer === true) {
      if (lines.some((l) => l.total === null)) throw bad('PRICE_REQUIRED');
      paidFromDrawer = lines.reduce((a, l) => a + l.total, 0);
      if (paidFromDrawer > 0) {
        const key = `rcvpay-${fnv(lines.map((l) => l.id).sort().join('|'))}`;
        await ctx.shifts.move(actor, { type: 'pay_out', clientId: key, amount: paidFromDrawer, note: `مشتريات المخزون${supplier ? ` — ${supplier}` : ''}`.slice(0, 120) });
      }
    }
    const results = [];
    for (const l of lines) {
      // التكلفة لكل وحدة (بالدينار، حتى 3 منازل) = مبلغ السطر ÷ الكمية؛ تدخل متوسط التكلفة الموزون
      const cost = l.total === null ? undefined : formatMilli(Math.round((l.total * 1000) / l.qty));
      const r = await adjust(actor, { clientId: `rcv-${l.id}`.slice(0, 64), type: 'receive', variantId: l.variantId, qty: l.qty, cost, note, amount: l.total, confirmCost: true, fromDrawer: paidFromDrawer > 0 });
      results.push({ variantId: l.variantId, ...r });
    }
    return { received: results.filter((r) => r.applied).length, lines: results, paidFromDrawer };
  }

  // ---------------------------------------------------------------- مراجعة الاستلام وتصحيحه
  // استلام سُجّل خطأً (كمية أو سعر) يُصحَّح بحركة "تصحيح استلام" مرتبطة به: لا يُحذف شيء من الدفتر،
  // والرصيد ومتوسط التكلفة يُعدَّلان بالفرق فقط. الاستلام الأصلي يبقى ظاهراً ومعه ما صُحّح.
  async function receipts(actor, { days = 45 } = {}) {
    requirePerm(actor, 'admin.inventory');
    const since = new Date(now().getTime() - Math.min(Number(days) || 45, 365) * 86400000);
    const rows = (await moves().find({ reason: 'receive', at: { $gte: since } }).toArray()).sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 300);
    const vs = await variants().find({ _id: { $in: [...new Set(rows.map((m) => m.variantId))] } }).toArray();
    const items = new Map((await db.collection('items').find({ _id: { $in: [...new Set(vs.map((v) => v.itemId))] } }).toArray()).map((i) => [i._id, i]));
    const vmap = new Map(vs.map((v) => [v._id, v]));
    return rows.filter((m) => vmap.has(m.variantId)).map((m) => {
      const v = vmap.get(m.variantId);
      const item = v ? items.get(v.itemId) : null;
      return {
        id: m._id, at: m.at, variantId: m.variantId, name: item ? (v.name ? `${item.name} — ${v.name}` : item.name) : '—', unit: item?.unit ?? 'قطعة',
        qty: m.fixedQty ?? m.delta, originalQty: m.delta, unitCostMilli: m.fixedUnitCostMilli ?? m.unitCostMilli ?? null,
        originalUnitCostMilli: m.unitCostMilli ?? null, note: m.note, byName: m.byName, fixes: m.fixes ?? [],
      };
    });
  }

  /**
   * منين جاية كلفة المادة؟ كل استلام (والرصيد الافتتاحي) بسعره، مع السعر المعتاد للمقارنة:
   * وسيط الأسعار الباقية. ratio = كم مرة أغلى (أو أرخص) من المعتاد.
   */
  async function costInfo(actor, variantId) {
    requirePerm(actor, 'admin.inventory');
    const v = await variants().findOne({ _id: checkId(variantId, 'variantId') });
    if (!v || !v.trackStock) throw notFound('VARIANT_NOT_TRACKED');
    const item = await db.collection('items').findOne({ _id: v.itemId });
    const rows = await replay.timeline(v);
    const sources = rows.map((m, k) => ({ m, k })).filter(({ m }) => m.reason === 'receive' || (m.reason === 'initial' && m.delta > 0)).map(({ m, k }) => ({
      id: m._id, kind: m.reason, at: m.at, qty: m.fixedQty ?? m.delta, byName: m.byName ?? null, note: m.note ?? null, fixed: !!m.fixes?.length,
      unitCostMilli: m.reason === 'initial' ? replay.initialUnit(rows, k, v) : m.fixedUnitCostMilli ?? m.unitCostMilli ?? null,
    }));
    for (const x of sources) {
      const others = sources.filter((o) => o !== x && o.unitCostMilli > 0).map((o) => o.unitCostMilli).sort((a, b) => a - b);
      if (!others.length || !(x.unitCostMilli > 0)) continue;
      x.usualMilli = others[Math.floor((others.length - 1) / 2)];
      x.ratio = Math.round((x.unitCostMilli / x.usualMilli) * 100) / 100;
    }
    const issue = (await costWarnings()).get(v._id) ?? null;
    return {
      variantId: v._id, name: v.name ? `${item?.name} — ${v.name}` : item?.name ?? '', unit: item?.unit ?? 'قطعة', stock: v.stock, costMilli: v.costMilli ?? 0,
      value: v.stock > 0 ? costOf(v.stock, v.costMilli ?? 0) : 0, issue, sources: sources.reverse().slice(0, 60),
    };
  }

  /**
   * تصحيح استلام (أو سعر الرصيد الافتتاحي): qty الكمية الصحيحة، والسعر للوحدة cost أو المبلغ المدفوع كله total.
   * المتوسط يُعاد حسابه من وقت الاستلام بالرقم الصحيح، وكلفة ما انباع وانهدر بالسعر الغلط تتصحح معه فيرجع الربح صحيحاً.
   * preview:true يرجع الفرق (قبل/بعد) بلا كتابة شيء.
   */
  async function fixReceipt(actor, moveId, input = {}) {
    requirePerm(actor, 'admin.inventory');
    const preview = input.preview === true;
    const m = await moves().findOne({ _id: checkId(moveId) });
    if (!m || (m.reason !== 'receive' && m.reason !== 'initial')) throw notFound();
    const v = await variants().findOne({ _id: m.variantId });
    if (!v) throw notFound();
    const clientId = preview ? null : checkId(input.clientId, 'clientId');
    const key = `rcvfix:${clientId}`;
    const prior = preview ? null : await moves().findOne({ key });
    // نفس العملية وصلت مرتين: إن انقطعت الأولى بالنص نكمّلها، وإلا لا شيء
    if (prior) return finishFix(prior, v, { applied: false });
    const note = preview ? null : str(input.note, { field: 'note', min: 2, max: 120 });
    const initial = m.reason === 'initial';
    const oldQty = m.fixedQty ?? m.delta;
    // سعر الاستلام المسجّل (null = استُلم بلا سعر)
    let recorded = m.fixedUnitCostMilli ?? m.unitCostMilli ?? null;
    if (initial && recorded === null) {
      const rows = await replay.timeline(v);
      recorded = replay.initialUnit(rows, rows.findIndex((x) => x._id === m._id), v);
    }
    const newQty = initial ? oldQty : int(input.qty, { field: 'qty', min: 0, max: 10_000_000 });
    const given = (x) => !(x === undefined || x === '' || x === null);
    const total = given(input.total) ? int(input.total, { field: 'total', min: 0, max: 1_000_000_000 }) : null;
    const newRecorded = total !== null && newQty > 0 ? Math.round((total * 1000) / newQty) : given(input.cost) ? parseMilli(input.cost) : recorded;
    const delta = newQty - oldQty;
    // ما صُرف من الاستلام لا يُستعاد: لا ينزل الرصيد تحت الصفر
    if (v.stock + delta < 0) throw bad('INSUFFICIENT_STOCK', String(v.stock));
    const p = await replay.plan(v, { id: m._id, qty: newQty, unitCostMilli: newRecorded });
    if (delta === 0 && newRecorded === recorded && p.costMilli === v.costMilli && !p.updates.length && !p.losses.length) throw bad('NO_CHANGE');
    const stock = v.stock + delta;
    const summary = {
      unit: { before: recorded, after: newRecorded }, cost: { before: v.costMilli, after: p.costMilli }, stock: { before: v.stock, after: stock },
      value: { before: costOf(Math.max(0, v.stock), v.costMilli), after: costOf(Math.max(0, stock), p.costMilli) },
      sales: p.sales, loss: p.losses.reduce((a, l) => a + l.to - l.from, 0),
    };
    if (preview) return { preview: true, ...summary, issue: await priceCheck([{ variantId: v._id, costMilli: p.costMilli }]) };
    // المشتريات تتغير بفرق المبلغ المدفوع نفسه (بلا فرق تقريب من سعر الوحدة)
    const paidBefore = recorded === null ? 0 : m.fixedValue ?? (m.fixes?.length ? null : m.value) ?? costOf(oldQty, recorded);
    const paidAfter = newRecorded === null ? 0 : total ?? (delta === 0 && newRecorded === recorded ? paidBefore : costOf(newQty, newRecorded));
    const at = now();
    const doc = {
      _id: ctx.newId(), key, variantId: v._id, delta, reason: initial ? 'cost_fix' : 'receive_fix', refId: m._id, note, by: actor.id, byName: actor.name, at,
      costMilli: p.costMilli, unitCostMilli: newRecorded, fixOf: { qty: oldQty, unitCostMilli: recorded }, pending: true,
      ...(initial ? {} : { value: paidAfter - paidBefore, paid: paidAfter }),
    };
    try {
      await moves().insertOne(doc);
    } catch (e) {
      if (isDup(e)) return { applied: false };
      throw e;
    }
    await variants().updateOne({ _id: v._id }, { ...(delta ? { $inc: { stock: delta } } : {}), $set: { costMilli: p.costMilli } });
    await audit({ ...ctx, actor }, 'inventory.receive_fix', { variantId: v._id, delta, note, from: oldQty, to: newQty, unitFrom: recorded, unitTo: newRecorded, salesFixed: p.sales.count });
    return finishFix(doc, v, { applied: true, delta, ...summary }, p);
  }

  /** علامة التصحيح على الاستلام الأصلي، ثم كلفة المبيعات والهدر. تُعاد بأمان إن انقطعت */
  async function finishFix(fixMove, v, result, ready = null) {
    const after = async () => { const x = await variants().findOne({ _id: v._id }); return { ...result, stock: x.stock, costMilli: x.costMilli }; };
    if (!fixMove.pending) return after();
    const m = await moves().findOne({ _id: fixMove.refId });
    const to = { qty: fixMove.fixOf.qty + fixMove.delta, unitCostMilli: fixMove.unitCostMilli };
    if (!(m.fixes ?? []).some((f) => f.id === fixMove._id)) {
      const fix = { id: fixMove._id, at: fixMove.at, byName: fixMove.byName, note: fixMove.note, from: fixMove.fixOf, to };
      await moves().updateOne({ _id: m._id }, { $set: { fixedQty: to.qty, ...(Number.isSafeInteger(fixMove.paid) ? { fixedValue: fixMove.paid } : {}), ...(to.unitCostMilli !== null ? { fixedUnitCostMilli: to.unitCostMilli } : {}) }, $push: { fixes: fix } });
    }
    const p = ready ?? await replay.plan(v, { id: m._id, ...to });
    if (!ready) await variants().updateOne({ _id: v._id }, { $set: { costMilli: p.costMilli } });
    await replay.apply(p);
    await moves().updateOne({ _id: fixMove._id }, { $set: { pending: false } });
    return after();
  }

  async function history(actor, variantId, limit = 100) {
    requirePerm(actor, 'admin.inventory');
    const rows = await moves().find({ variantId: checkId(variantId, 'variantId') }).sort({ at: -1 }).limit(Math.min(limit, 500)).toArray();
    return rows.map((m) => ({ at: m.at, delta: m.delta, reason: m.reason, reasonName: MOVE_REASON[m.reason] ?? m.reason, note: m.note, byName: m.byName, refId: m.refId }));
  }

  /** يعيد بناء الأرصدة من الدفتر ويصحح أي اختلاف (بعد انقطاع مفاجئ مثلاً) */
  async function reconcile(actor) {
    requirePerm(actor, 'admin.inventory');
    const all = await moves().find({}).project({ variantId: 1, delta: 1 }).toArray();
    const sums = new Map();
    for (const m of all) sums.set(m.variantId, (sums.get(m.variantId) ?? 0) + m.delta);
    const fixed = [];
    for (const v of await variants().find({ trackStock: true }).toArray()) {
      const expected = sums.get(v._id) ?? 0;
      if (v.stock !== expected) {
        await variants().updateOne({ _id: v._id }, { $set: { stock: expected } });
        fixed.push({ variantId: v._id, was: v.stock, now: expected });
      }
    }
    if (fixed.length) await audit({ ...ctx, actor }, 'inventory.reconcile', { fixed });
    return { checked: sums.size, fixed };
  }

  // ---------------------------------------------------------------- حذف مادة نهائياً
  // المادة (صنف ليس للبيع) تُحذف بكل أحجامها وصورتها. لا تُحذف إن كانت في وصفة صنف للبيع (MATERIAL_IN_USE بأسماء الأصناف).
  // الرصيد المتبقي يُسجَّل هدراً بتكلفته (يُطرح من صافي الربح كأي نقص)، ودفتر الحركات يبقى كما هو للتدقيق.
  async function materialOf(itemId) {
    const item = await db.collection('items').findOne({ _id: checkId(itemId) });
    if (!item || item.forSale) throw notFound('MATERIAL_NOT_FOUND');
    const vs = await variants().find({ itemId: item._id }).toArray();
    const ids = new Set(vs.map((v) => v._id));
    const users = (await variants().find({ 'recipe.variantId': { $in: [...ids] } }).toArray());
    const owners = new Map((await db.collection('items').find({ _id: { $in: [...new Set(users.map((v) => v.itemId))] } }).toArray()).map((i) => [i._id, i]));
    const usedBy = [...new Set(users.filter((v) => owners.get(v.itemId)?.active !== false).map((v) => {
      const o = owners.get(v.itemId);
      return o ? (v.name ? `${o.name} — ${v.name}` : o.name) : null;
    }).filter(Boolean))];
    return { item, vs, ids, users, owners, usedBy };
  }

  async function materialInfo(actor, itemId) {
    requirePerm(actor, 'admin.catalog');
    const { item, vs, usedBy } = await materialOf(itemId);
    const stock = vs.reduce((a, v) => a + Math.max(0, v.stock ?? 0), 0);
    return { id: item._id, name: item.name, unit: item.unit ?? 'قطعة', stock, value: vs.reduce((a, v) => a + (v.stock > 0 ? costOf(v.stock, v.costMilli ?? 0) : 0), 0), usedBy };
  }

  async function removeMaterial(actor, itemId, input = {}) {
    requirePerm(actor, 'admin.catalog');
    requirePerm(actor, 'admin.inventory');
    const { item, vs, ids, users, owners, usedBy } = await materialOf(itemId);
    if (usedBy.length) throw new AppError(409, 'MATERIAL_IN_USE', usedBy.slice(0, 8).join('، '));
    if (str(input.confirmName, { field: 'confirmName', max: 80 }).trim() !== item.name.trim()) throw bad('NAME_MISMATCH');
    // وصفات أصناف مؤرشفة تشير للمادة: يُشال السطر حتى لا تبقى وصفة مكسورة إن رجع الصنف
    for (const v of users) if (owners.get(v.itemId)?.active === false || !owners.has(v.itemId)) {
      await variants().updateOne({ _id: v._id }, { $set: { recipe: v.recipe.filter((r) => !ids.has(r.variantId)), updatedAt: now() } });
    }
    let writtenOff = 0;
    for (const v of vs) {
      if (v.stock > 0) {
        const value = -costOf(v.stock, v.costMilli ?? 0);
        await applyMove({ key: `matdel:${v._id}`, variantId: v._id, delta: -v.stock, reason: 'loss', by: actor, note: 'حذف المادة', value });
        writtenOff += -value;
      }
    }
    await variants().deleteMany({ itemId: item._id });
    await db.collection('item_images').deleteOne({ _id: item._id });
    await db.collection('items').deleteOne({ _id: item._id });
    await audit({ ...ctx, actor }, 'inventory.delete', { itemId: item._id, name: item.name, stock: vs.reduce((a, v) => a + Math.max(0, v.stock ?? 0), 0), unit: item.unit ?? 'قطعة', writtenOff });
    return { ok: true, name: item.name, writtenOff };
  }

  /** تعديل حد التنبيه لمادة من شاشة المخزون (قيمة مطلقة، فتكرار الطلب لا يغيّر النتيجة) */
  async function setLowStock(actor, input = {}) {
    requirePerm(actor, 'admin.inventory');
    const v = await variants().findOne({ _id: checkId(input.variantId, 'variantId') });
    if (!v || !v.trackStock) throw notFound('VARIANT_NOT_TRACKED');
    const lowStock = int(input.lowStock, { field: 'lowStock', min: 0, max: 10_000_000 });
    if (lowStock !== v.lowStock) {
      await variants().updateOne({ _id: v._id }, { $set: { lowStock } });
      await audit({ ...ctx, actor }, 'inventory.threshold', { variantId: v._id, from: v.lowStock, to: lowStock });
    }
    return { variantId: v._id, lowStock, low: v.stock <= lowStock };
  }

  return { applyMove, priceCheck, list, materialInfo, removeMaterial, adjust, history, reconcile, stockItems, scanInvoice, receiveBatch, setLowStock, receipts, fixReceipt, costInfo };
}
