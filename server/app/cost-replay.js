// تصحيح سعر شراء دخل غلط (2026-12-18): نعيد حساب المتوسط المرجح من دفتر الحركات، من الاستلام الغلط لحد هسه، بالأرقام الصحيحة.
// «الفعلي» = المتوسط اللي كان مسجّل لحظة كل حركة، و«الصحيح» = اللي كان لازم يكون. الفرق بينهما يصحح كلفة المبيعات والهدر اللي صارت بالسعر الغلط.
import { costOf, refundPortion, weightedCost } from '../../shared/calc.js';

const STOCKED = new Set(['loss', 'count', 'adjust']); // حركات تحمل قيمة بالدينار تدخل نقص المخزون
const ms = (d) => new Date(d).getTime();
const qtyOf = (m) => m.fixedQty ?? m.delta;
const unitOf = (m) => m.fixedUnitCostMilli ?? m.unitCostMilli ?? null;

export function createCostReplay({ db }) {
  const C = (n) => db.collection(n);

  /** كل ما غيّر رصيد المادة أو كلفتها بالترتيب: حركات الدفتر + تغيير الكلفة يدوياً (من سجل العمليات) */
  async function timeline(v) {
    const moves = await C('stock_moves').find({ variantId: v._id }).toArray();
    const item = await C('items').findOne({ _id: v.itemId });
    const manual = (await C('audit').find({ action: 'inventory.cost' }).toArray()).flatMap((a) => (a.data?.costChanges ?? [])
      .filter((c) => (c.variantId ? c.variantId === v._id : a.data.name === item?.name && (c.variant ?? '') === (v.name ?? '')))
      .map((c) => ({ reason: 'manual', at: a.at, delta: 0, from: c.from, costMilli: c.to })));
    return [...moves, ...manual].sort((a, b) => ms(a.at) - ms(b.at));
  }

  /** المتوسط الفعلي قبل الحركة رقم k: آخر كلفة مسجّلة قبلها، وإلا تُستخرج من أول كلفة مسجّلة بعدها */
  function actualBefore(rows, k, v) {
    for (let i = k - 1; i >= 0; i--) {
      if (Number.isSafeInteger(rows[i].costMilli)) return rows[i].costMilli;
      if (rows[i].reason === 'initial' && Number.isSafeInteger(rows[i].unitCostMilli)) return rows[i].unitCostMilli;
    }
    let stock = 0;
    for (const [i, m] of rows.entries()) {
      if (i >= k && Number.isSafeInteger(m.costMilli)) {
        if (m.reason === 'manual') return m.from;
        if (m.reason === 'receive' && Number.isSafeInteger(m.unitCostMilli)) {
          return stock > 0 ? Math.max(0, Math.round((m.costMilli * (stock + m.delta) - m.unitCostMilli * m.delta) / stock)) : 0;
        }
        return m.costMilli;
      }
      stock += m.delta;
    }
    return v.costMilli ?? 0;
  }

  /** سعر الرصيد الافتتاحي: المصحّح، وإلا المسجّل، وإلا المستخرج (الحركات القديمة ما كانت تحفظه) */
  const initialUnit = (rows, k, v) => unitOf(rows[k]) ?? actualBefore(rows, k, v);

  /**
   * المتوسط الصحيح الآن، وكل بيع/هدر تغيّرت كلفته. target = {id, qty, unitCostMilli} القيم الصحيحة للسطر المُصحَّح.
   * لا يكتب شيئاً.
   */
  async function plan(v, target) {
    const rows = (await timeline(v)).map((m) => (m._id === target.id ? { ...m, fixedQty: target.qty, fixedUnitCostMilli: target.unitCostMilli, fixing: true } : m));
    // نبدأ من أول سطر صُحّح: تصحيحان لاستلامين مختلفين يعطيان نفس النتيجة بأي ترتيب
    const start = rows.findIndex((m) => m.fixing || ((m.reason === 'receive' || m.reason === 'initial') && m.fixes?.length));
    let actual = actualBefore(rows, start, v);
    let right = actual;
    let stock = rows.slice(0, start).reduce((a, m) => a + m.delta, 0);
    const sales = [];
    const losses = [];
    for (let i = start; i < rows.length; i++) {
      const m = rows[i];
      if (m.reason === 'initial') {
        actual = m.unitCostMilli ?? actual;
        right = unitOf(m) ?? actual;
        stock += m.delta;
        continue;
      }
      if (m.reason === 'receive') {
        const unit = unitOf(m);
        if (unit !== null && qtyOf(m) > 0) right = weightedCost(Math.max(0, stock), right, qtyOf(m), unit);
        if (Number.isSafeInteger(m.costMilli)) actual = m.costMilli;
        stock += qtyOf(m);
        continue;
      }
      if (m.reason === 'manual') { actual = m.costMilli; right = m.costMilli; continue; }
      if (m.reason === 'receive_fix' || m.reason === 'cost_fix') { actual = m.costMilli ?? actual; continue; } // أثره محسوب عند الاستلام نفسه
      if (m.reason === 'sale') {
        // البيع بلا إنترنت فوق المتوفر يخصم المتوفر فقط، لكن كلفته انحسبت للكمية كاملة
        const short = Number(/^نقص (\d+)$/.exec(m.note ?? '')?.[1] ?? 0);
        sales.push({ move: m, qty: -m.delta + short, actual, right });
      } else if (STOCKED.has(m.reason) && Number.isSafeInteger(m.value) && m.delta !== 0) {
        const value = m.delta < 0 ? -costOf(-m.delta, right) : costOf(m.delta, right);
        if (value !== m.value) losses.push({ id: m._id, from: m.value, to: value });
      }
      stock += m.delta;
    }
    return { costMilli: right, ...(await receiptChanges(sales)), losses };
  }

  /** إيصالات البيع (ومرتجعاتها) بكلفتها الصحيحة. recost.<حركة> يحفظ الكلفة المطبّقة فلا يُصحَّح الفرق مرتين */
  async function receiptChanges(sales) {
    const ids = [...new Set(sales.map((s) => s.move.refId))];
    const found = new Map();
    for (let i = 0; i < ids.length; i += 500) for (const r of await C('receipts').find({ _id: { $in: ids.slice(i, i + 500) } }).toArray()) found.set(r._id, r);
    const work = new Map();
    for (const s of sales) {
      const r = found.get(s.move.refId);
      if (!r) continue;
      const index = Number.parseInt(String(s.move.key).slice(`sale:${r._id}:`.length), 10);
      const line = r.lines[index];
      if (!line) continue;
      const w = work.get(r._id) ?? { receipt: r, costs: r.lines.map((l) => l.cost), marks: {} };
      work.set(r._id, w);
      const from = r.recost?.[s.move._id] ?? s.actual;
      if (from === s.right) continue;
      w.costs[index] = Math.max(0, w.costs[index] + costOf(s.qty, s.right) - costOf(s.qty, from));
      w.marks[s.move._id] = s.right;
    }
    const touched = [...work.values()].filter((w) => Object.keys(w.marks).length || w.receipt.recost);
    const updates = [];
    let salesCount = 0;
    let cogsBefore = 0;
    let cogsAfter = 0;
    for (const w of touched) {
      const r = w.receipt;
      if (!Object.keys(w.marks).length) continue;
      const total = w.costs.reduce((a, x) => a + x, 0);
      const set = { 'totals.cost': total };
      w.costs.forEach((c, i) => { if (c !== r.lines[i].cost) set[`lines.${i}.cost`] = c; });
      for (const [k, c] of Object.entries(w.marks)) set[`recost.${k}`] = c;
      updates.push({ id: r._id, set });
      if (total !== r.totals.cost) { salesCount += 1; cogsBefore += r.totals.cost; cogsAfter += total; }
    }
    const refunds = [];
    const saleIds = touched.map((w) => w.receipt._id);
    for (let i = 0; i < saleIds.length; i += 500) refunds.push(...await C('receipts').find({ type: 'refund', refundOf: { $in: saleIds.slice(i, i + 500) } }).toArray());
    refunds.sort((a, b) => a.number - b.number);
    const done = new Map(); // إيصال:سطر → {qty, amount} المسترجع سابقاً
    for (const f of refunds) {
      const w = work.get(f.refundOf);
      const set = {};
      let cost = 0;
      let waste = 0;
      f.lines.forEach((l, i) => {
        const key = `${f.refundOf}:${l.index}`;
        const prev = done.get(key) ?? { qty: 0, amount: 0 };
        const part = refundPortion({ amount: w.costs[l.index], qty: w.receipt.lines[l.index].qty, refundQty: l.qty, alreadyQty: prev.qty, alreadyAmount: prev.amount });
        done.set(key, { qty: prev.qty + l.qty, amount: prev.amount + part });
        // ما رجع للمخزون يُطرح من كلفة المبيعات، وما انهدر يبقى هدراً: نفس التصنيف وقت الاسترجاع
        const wasted = (l.wasteCost ?? 0) > 0 || ((l.cost ?? 0) === 0 && !f.restock && !f.restockIngredients);
        const c = wasted ? 0 : part;
        const x = wasted ? part : 0;
        if (c !== l.cost) set[`lines.${i}.cost`] = c;
        if (x !== (l.wasteCost ?? 0)) set[`lines.${i}.wasteCost`] = x;
        cost += c;
        waste += x;
      });
      if (!Object.keys(set).length) continue;
      cogsBefore -= f.totals.cost;
      cogsAfter -= cost;
      updates.push({ id: f._id, set: { ...set, 'totals.cost': cost, wasteCost: waste } });
    }
    return { updates, sales: { count: salesCount, cogsBefore, cogsAfter } };
  }

  /** كتابة النتيجة: كل إيصال تحديث واحد كامل مع علامته، فإعادة المحاولة بعد انقطاع تكمّل ولا تكرر */
  async function apply(p) {
    const jobs = [
      ...p.updates.map((u) => () => C('receipts').updateOne({ _id: u.id }, { $set: u.set })),
      ...p.losses.map((l) => () => C('stock_moves').updateOne({ _id: l.id }, { $set: { value: l.to } })),
    ];
    for (let i = 0; i < jobs.length; i += 25) await Promise.all(jobs.slice(i, i + 25).map((j) => j()));
  }

  return { timeline, plan, apply, initialUnit, actualBefore };
}
