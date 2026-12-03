// محاكاة استخدام حقيقي لعدة أيام: مبيعات بإضافات وخصومات ونقاط ودفع مقسّم، استرجاع وإلغاء، مصروفات (من الدرج وخارجه)،
// إدخال وسحب نقد، إغلاق ورديات بفروقات، استلام وهدر وجرد، وتغيير الضريبة — مع إعادة إرسال عشوائية لكل عملية.
// بعد كل خطوة تُطابَق أرقام النظام مع دفتر مستقل يبنيه الاختبار من ردود الخادم نفسها، ومع ثوابت محاسبية:
// لا كسور، المجاميع تساوي مجموع أجزائها، الاسترجاع لا يتجاوز البيع، النقد المتوقع، المخزون = دفتر الحركات،
// النقاط = دفتر النقاط، والتقارير (يومي، فترة، وردية، لوحة) متفقة فيما بينها.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MemoryDb } from '../server/db/memory.js';
import { ensureIndexes } from '../server/db/indexes.js';
import { createApp } from '../server/app/index.js';
import { calculateTicket, costOf, unitPrice } from '../shared/calc.js';
import { localDate } from '../shared/format.js';

/** مولّد عشوائي ثابت البذرة حتى تتكرر أي مشكلة بنفس الخطوات */
function rng(seed) {
  let s = seed >>> 0;
  const next = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { next, int: (a, b) => a + Math.floor(next() * (b - a + 1)), pick: (arr) => arr[Math.floor(next() * arr.length)], chance: (p) => next() < p };
}

const TZ = 180;
const isMoney = (v) => Number.isSafeInteger(v);

async function boot() {
  const db = new MemoryDb({ newId: randomUUID });
  await ensureIndexes(db);
  let clock = new Date('2026-10-14T05:00:00Z'); // 08:00 بغداد
  const app = createApp({ db, now: () => clock, log: { error() {}, warn() {}, info() {} } });
  const tokens = {};
  const pins = { owner: '1357', mgr: '2580', sara: '2468' };
  const call = async (who, method, path, body, query) => {
    let r = await app.handle({ method, path, body, query, token: tokens[who] ?? null, ip: who });
    if (r.setToken !== undefined) tokens[who] = r.setToken;
    // الجلسة تنتهي بعد 12 ساعة: الموظف يُدخل رمزه من جديد كما في الواقع
    if (r.status === 401 && path !== '/api/auth/pin' && tokens[who]) {
      const l = await app.handle({ method: 'POST', path: '/api/auth/pin', body: { pin: pins[who] }, token: null, ip: who });
      if (l.setToken !== undefined) tokens[who] = l.setToken;
      r = await app.handle({ method, path, body, query, token: tokens[who] ?? null, ip: who });
    }
    return r;
  };
  const ok = async (who, method, path, body, query) => {
    const r = await call(who, method, path, body, query);
    assert.equal(r.status, 200, `${who} ${method} ${path} → ${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  };
  assert.equal((await call('owner', 'POST', '/api/setup', { storeName: 'مقهى المحاكاة', ownerName: 'أحمد', pin: '1357', seed: true })).status, 200);
  await ok('owner', 'POST', '/api/auth/pin', { pin: '1357' });
  return { db, call, ok, tick: (ms) => { clock = new Date(clock.getTime() + ms); }, now: () => clock };
}

async function simulate(seed, steps) {
  const R = rng(seed);
  const { db, call, ok, tick, now } = await boot();
  const zainab = await ok('owner', 'POST', '/api/admin/employees', { name: 'زينب', role: 'manager', pin: '2580', salary: R.int(4, 12) * 100000 });
  const saraEmp = await ok('owner', 'POST', '/api/admin/employees', { name: 'سارة', role: 'cashier', pin: '2468', salary: R.int(3, 9) * 100000 });
  const payees = [zainab.id, saraEmp.id];
  await ok('owner', 'POST', '/api/hr/policy', { advanceMaxBp: 10000, overtimeHourly: 2500 });
  await ok('mgr', 'POST', '/api/auth/pin', { pin: '2580' });
  await ok('sara', 'POST', '/api/auth/pin', { pin: '2468' });
  const staff = ['owner', 'mgr', 'sara'];

  let { catalog, settings } = await ok('owner', 'GET', '/api/pos/bootstrap');
  const modsById = new Map(catalog.modifiers.map((m) => [m.id, m]));
  const customers = [];
  for (const [i, name] of ['علي حسن', 'نور', 'مصطفى', 'هدى'].entries()) customers.push(await ok('sara', 'POST', '/api/customers', { name, phone: `0770000000${i}` }));
  // «فاتورة وحدة»: كوبون 10% بلا حدود، ورصيد محفظة لكل زبون (دفتر مستقل)
  await ok('owner', 'POST', '/api/admin/coupons', { code: 'SIM10', type: 'percent', value: 1000 });
  const COUPON = { id: 'coupon', name: 'كوبون SIM10', type: 'percent', value: 1000 };
  const wallet = new Map(customers.map((c) => [c.id, 0]));

  // الدفتر المستقل
  const sales = new Map(); // id → receipt
  const refundsOf = new Map(); // saleId → [refund receipts]
  const expenses = new Map(); // id → { amount, day }
  const stockLoss = new Map(); // يوم → قيمة نقص المخزون (هدر وجرد) بتكلفة الوحدة لحظة الحركة
  const advances = new Map(); // id → { amount, expenseId }
  const payrolls = new Map(); // id → { net, expenseId }
  let shift = null; // { id, starting, cashIn, cashOut, payIn, payOut }
  const closedShifts = [];
  const days = new Set();
  const stats = { topup: 0, walletPay: 0, coupon: 0, advance: 0, advanceDel: 0, payroll: 0, payrollDel: 0, sale: 0, refund: 0, cancel: 0, expense: 0, expenseDel: 0, payIn: 0, payOut: 0, close: 0, receive: 0, loss: 0, count: 0, tax: 0, replay: 0, rejected: {} };
  const reject = (code) => { stats.rejected[code] = (stats.rejected[code] ?? 0) + 1; };

  const today = () => localDate(now(), TZ);
  const cashOf = (receipt) => receipt.payments.filter((p) => p.kind === 'cash').reduce((a, p) => a + p.amount, 0);

  async function openShift() {
    const startingCash = R.int(0, 8) * 5000;
    const s = await ok(R.pick(staff), 'POST', '/api/shifts/open', { startingCash });
    shift = { id: s.id, number: s.number, starting: startingCash, cashIn: 0, cashOut: 0, payIn: 0, payOut: 0 };
  }

  function priceOf(line) {
    const item = catalog.items.find((i) => i.variants.some((v) => v.id === line.variantId));
    const v = item.variants.find((x) => x.id === line.variantId);
    const mods = catalog.modifiers.flatMap((m) => m.options).filter((o) => line.modifierOptionIds.includes(o.id)).map((o) => o.price);
    return unitPrice(v.price, mods);
  }

  function randomLines() {
    const n = R.int(1, 4);
    const lines = [];
    for (let i = 0; i < n; i++) {
      const item = R.pick(catalog.items);
      const v = R.pick(item.variants);
      const opts = [];
      for (const mid of item.modifierIds) {
        const g = modsById.get(mid);
        if (!g) continue;
        if (g.required || R.chance(0.35)) {
          if (g.selection === 'multiple') { for (const o of g.options) if (R.chance(0.4)) opts.push(o.id); if (g.required && !g.options.some((o) => opts.includes(o.id))) opts.push(g.options[0].id); }
          else opts.push(R.pick(g.options).id);
        }
      }
      const discountIds = R.chance(0.12) ? [R.pick(catalog.discounts.filter((d) => !d.restricted)).id] : [];
      lines.push({ variantId: v.id, qty: R.int(1, 3), modifierOptionIds: opts, discountIds });
    }
    return lines;
  }

  async function doSale(who) {
    const lines = randomLines();
    const allowed = catalog.discounts.filter((d) => who !== 'sara' || !d.restricted);
    const discountIds = R.chance(0.25) ? [R.pick(allowed).id, ...(R.chance(0.3) ? [R.pick(allowed).id] : [])].filter((x, i, a) => a.indexOf(x) === i) : [];
    const customer = R.chance(0.45) ? R.pick(customers) : null;
    const disc = (ids) => ids.map((id) => catalog.discounts.find((d) => d.id === id));
    const coupon = R.chance(0.12);
    const calc = (points) => calculateTicket(lines.map((l) => ({ qty: l.qty, unitPrice: priceOf(l), discounts: disc(l.discountIds) })), { discounts: [...disc(discountIds), ...(coupon ? [COUPON] : [])], pointsRedeemed: points, tax: settings.tax });
    let points = 0;
    if (customer) {
      const c = await ok(who, 'GET', `/api/customers/${customer.id}`);
      const before = calc(0);
      if (c.points > 0 && R.chance(0.4)) points = Math.min(c.points, R.int(1, c.points), before.net);
    }
    const t = calc(points);
    const total = t.total;
    let payments;
    const bal = customer ? wallet.get(customer.id) : 0;
    if (total === 0) payments = [];
    else if (bal > 0 && R.chance(0.35)) {
      // من المحفظة (كاملاً أو جزءاً والباقي نقد/كي)
      const part = Math.min(bal, R.chance(0.5) ? total : R.int(1, total));
      payments = [{ typeId: 'wallet', amount: part }, ...(total > part ? [{ typeId: R.chance(0.6) ? 'cash' : 'qi', amount: total - part }] : [])];
    }
    else if (R.chance(0.25) && total > 1) { const part = R.int(1, total - 1); payments = [{ typeId: 'qi', amount: part }, { typeId: 'cash', amount: total - part }]; }
    else payments = [{ typeId: R.chance(0.6) ? 'cash' : 'qi', amount: total }];
    const body = { clientId: randomUUID(), lines, discountIds, customerId: customer?.id ?? null, pointsRedeemed: points, clientTotal: total, payments, diningOption: 'dine_in', ...(coupon ? { couponCode: 'sim10' } : {}) };
    if (R.chance(0.08)) body.offlineAt = new Date(now().getTime() - R.int(1, 20) * 60000).toISOString();
    const r = await call(who, 'POST', '/api/sales', body);
    if (r.status !== 200) {
      reject(r.body.error);
      // نفد صنف: المقهى يستلم بضاعة جديدة (كما في الواقع) والبيع يُرفض ولا ينزل المخزون تحت الصفر
      if (r.body.error === 'OUT_OF_STOCK') await restock();
      return;
    }
    const receipt = r.body.receipt;
    assert.equal(receipt.totals.total, total, 'الخادم والجهاز يتفقان على المجموع');
    // إعادة الإرسال بنفس المعرف: نفس الإيصال ولا أثر إضافي
    if (R.chance(0.15)) {
      stats.replay += 1;
      const again = await ok(who, 'POST', '/api/sales', body);
      assert.equal(again.duplicate, true);
      assert.equal(again.receipt.id, receipt.id);
    }
    sales.set(receipt.id, receipt);
    refundsOf.set(receipt.id, []);
    const fromWallet = receipt.payments.filter((p) => p.kind === 'wallet').reduce((a, p) => a + p.amount, 0);
    if (fromWallet) { wallet.set(customer.id, wallet.get(customer.id) - fromWallet); stats.walletPay += 1; }
    if (coupon) { assert.equal(receipt.coupon.code, 'SIM10'); stats.coupon += 1; }
    if (receipt.shiftId === shift.id) shift.cashIn += cashOf(receipt);
    days.add(localDate(receipt.createdAt, TZ));
    stats.sale += 1;
  }

  async function doRefund(cancel) {
    const open = [...sales.values()].filter((s) => s.lines.some((l, i) => l.qty > refunded(s.id, i)));
    if (!open.length) return;
    const who = cancel ? R.pick(staff) : R.pick(['owner', 'mgr']);
    const candidates = cancel && who === 'sara' ? open.filter((s) => s.shiftId === shift.id) : open;
    if (!candidates.length) return;
    const sale = R.pick(candidates);
    const lines = [];
    sale.lines.forEach((l, i) => { const left = l.qty - refunded(sale.id, i); if (left > 0 && R.chance(0.6)) lines.push({ index: i, qty: R.int(1, left) }); });
    if (!lines.length) { const i = sale.lines.findIndex((l, j) => l.qty > refunded(sale.id, j)); lines.push({ index: i, qty: 1 }); }
    const body = { clientId: randomUUID(), lines, reason: cancel ? 'لم يستلمه الزبون' : 'طلب خاطئ', cancel, restock: R.chance(0.5), restockIngredients: R.chance(0.5) };
    if (R.chance(0.3)) body.paymentTypeId = R.pick(['cash', 'qi', ...(sale.customerId ? ['wallet'] : [])]);
    const r = await call(who, 'POST', `/api/receipts/${sale.id}/refund`, body);
    if (r.status !== 200) { reject(r.body.error); return; }
    const refund = r.body.receipt;
    if (R.chance(0.15)) {
      stats.replay += 1;
      const again = await ok(who, 'POST', `/api/receipts/${sale.id}/refund`, body);
      assert.equal(again.duplicate, true);
    }
    refundsOf.get(sale.id).push(refund);
    const toWallet = refund.payments.filter((p) => p.kind === 'wallet').reduce((a, p) => a + p.amount, 0);
    if (toWallet) wallet.set(sale.customerId, wallet.get(sale.customerId) + toWallet);
    sales.set(sale.id, await ok('owner', 'GET', `/api/receipts/${sale.id}`));
    if (refund.shiftId === shift.id) shift.cashOut += cashOf(refund);
    days.add(localDate(refund.createdAt, TZ));
    stats[cancel ? 'cancel' : 'refund'] += 1;
  }

  const refunded = (saleId, index) => refundsOf.get(saleId).flatMap((r) => r.lines).filter((l) => l.index === index).reduce((a, l) => a + l.qty, 0);

  async function doExpense() {
    const fromDrawer = R.chance(0.5);
    const amount = R.int(1, 60) * 250;
    const body = { clientId: randomUUID(), amount, category: R.pick(['rent', 'salaries', 'utilities', 'supplies', 'maintenance', 'other']), note: 'محاكاة', fromDrawer };
    const r = await call(R.pick(['owner', 'mgr']), 'POST', '/api/admin/expenses', body);
    if (r.status !== 200) { reject(r.body.error); return; }
    if (R.chance(0.15)) { stats.replay += 1; await ok('owner', 'POST', '/api/admin/expenses', body); }
    expenses.set(r.body.id, { amount, day: r.body.day, fromDrawer, shiftId: fromDrawer ? shift.id : null });
    if (fromDrawer) shift.payOut += amount;
    stats.expense += 1;
  }

  async function doDeleteExpense() {
    const ids = [...expenses.keys()];
    if (!ids.length) return;
    const id = R.pick(ids);
    const r = await call('owner', 'DELETE', `/api/admin/expenses/${id}`);
    if (r.status !== 200) { reject(r.body.error); return; }
    const e = expenses.get(id);
    // مصروف من الدرج حُذف في نفس الوردية: يعود المبلغ للدرج المتوقع
    if (e.fromDrawer && e.shiftId === shift.id) shift.payOut -= e.amount;
    expenses.delete(id);
    stats.expenseDel += 1;
  }

  // ------------------------------------------------------------ الموارد البشرية: سحوبات من الراتب ورواتب تمر بالمصروفات والدرج
  const trackExpense = (exp) => {
    expenses.set(exp.id, { amount: exp.amount, day: exp.day, fromDrawer: exp.fromDrawer, shiftId: exp.fromDrawer ? shift.id : null });
    if (exp.fromDrawer) shift.payOut += exp.amount;
  };
  const untrackExpense = (id) => {
    const e = expenses.get(id);
    if (!e) return;
    if (e.fromDrawer && e.shiftId === shift?.id) shift.payOut -= e.amount;
    expenses.delete(id);
  };
  async function expenseById(id) {
    const d = today();
    return (await ok('owner', 'GET', '/api/admin/expenses', null, { from: '2026-01-01', to: d })).rows.find((x) => x.id === id);
  }

  async function doAdvance() {
    const body = { clientId: randomUUID(), employeeId: R.pick(payees), amount: R.int(1, 20) * 5000, fromDrawer: R.chance(0.5) };
    const r = await call(R.pick(['owner', 'mgr']), 'POST', '/api/hr/advances', body);
    if (r.status !== 200) { reject(r.body.error); return; }
    if (R.chance(0.2)) { stats.replay += 1; assert.equal((await ok('mgr', 'POST', '/api/hr/advances', body)).id, r.body.id); }
    const adv = await db.collection('hr_advances').findOne({ _id: r.body.id });
    const exp = await expenseById(adv.expenseId);
    assert.equal(exp.amount, body.amount, 'مصروف السحب = مبلغه');
    assert.equal(exp.category, 'salaries', 'السحب جزء من الرواتب');
    advances.set(r.body.id, { amount: body.amount, expenseId: adv.expenseId });
    trackExpense(exp);
    stats.advance += 1;
  }

  async function doCancelAdvance() {
    const ids = [...advances.keys()];
    if (!ids.length) return;
    const id = R.pick(ids);
    const r = await call('mgr', 'DELETE', `/api/hr/advances/${id}`);
    if (r.status !== 200) { reject(r.body.error); return; }
    untrackExpense(advances.get(id).expenseId);
    advances.delete(id);
    stats.advanceDel += 1;
  }

  async function doPayroll() {
    const month = today().slice(0, 7);
    const body = { clientId: randomUUID(), month, employeeIds: [R.pick(payees)], fromDrawer: R.chance(0.4) };
    const r = await call('owner', 'POST', '/api/hr/payroll/pay', body);
    if (r.status !== 200) { reject(r.body.error); return; }
    for (const p of r.body.rows) {
      // القسيمة متسقة داخلياً: الإجمالي = المكونات، والصافي = max(0, الإجمالي) − السحب، والسحب المخصوم لا يتجاوز المتاح
      assert.equal(p.gross, p.base + p.overtimePay + p.bonus - p.fine - p.leaveDeduction - p.absenceDeduction, 'القسيمة: الإجمالي');
      assert.equal(p.net, Math.max(0, p.gross) - p.advance, 'القسيمة: الصافي');
      assert.ok(p.net >= 0 && p.advance <= Math.max(0, p.gross), 'القسيمة: لا صافي سالب');
      assert.equal(p.advanceParts.reduce((a, x) => a + x.amount, 0), p.advance);
      if (payrolls.has(p.id)) continue; // صُرف سابقاً
      if (p.expenseId) {
        const exp = await expenseById(p.expenseId);
        assert.equal(exp.amount, p.net, 'مصروف الراتب = الصافي');
        trackExpense(exp);
      } else assert.equal(p.net, 0);
      payrolls.set(p.id, { net: p.net, expenseId: p.expenseId });
      stats.payroll += 1;
    }
  }

  async function doCancelPayroll() {
    const ids = [...payrolls.keys()];
    if (!ids.length) return;
    const id = R.pick(ids);
    const r = await call('owner', 'DELETE', `/api/hr/payroll/${id}`);
    if (r.status !== 200) { reject(r.body.error); return; }
    if (payrolls.get(id).expenseId) untrackExpense(payrolls.get(id).expenseId);
    payrolls.delete(id);
    stats.payrollDel += 1;
  }

  /** السحوبات: ما خُصم من كل سحب عبر القسائم لا يتجاوز مبلغها، والمصروفات المرتبطة لا تُحذف من صفحة المصروفات */
  async function checkHr(label) {
    const pays = await db.collection('payrolls').find({}).toArray();
    for (const a of await db.collection('hr_advances').find({}).toArray()) {
      const repaid = pays.flatMap((p) => p.advanceParts ?? []).filter((x) => x.advanceId === a._id).reduce((x, y) => x + y.amount, 0);
      assert.ok(repaid <= a.amount, `${label}: المخصوم لا يتجاوز مبلغ السحب`);
    }
    assert.equal(pays.length, payrolls.size, `${label}: عدد القسائم`);
  }

  async function doMove(type) {
    const amount = R.int(1, 40) * 250;
    const body = { clientId: randomUUID(), type, amount, note: type === 'pay_in' ? 'فكة' : 'ثلج' };
    const who = R.pick(['owner', 'mgr']);
    const r = await call(who, 'POST', '/api/shifts/move', body);
    if (r.status !== 200) { reject(r.body.error); return; }
    if (R.chance(0.2)) { stats.replay += 1; await ok(who, 'POST', '/api/shifts/move', body); }
    if (type === 'pay_in') { shift.payIn += amount; stats.payIn += 1; } else { shift.payOut += amount; stats.payOut += 1; }
  }

  async function doTopUp() {
    const c = R.pick(customers);
    const amount = R.int(1, 40) * 500;
    const cash = R.chance(0.7);
    const body = { clientId: randomUUID(), amount, method: cash ? 'cash' : 'other' };
    const who = R.pick(staff);
    const r = await ok(who, 'POST', `/api/customers/${c.id}/wallet`, body);
    if (R.chance(0.2)) { stats.replay += 1; assert.equal((await ok(who, 'POST', `/api/customers/${c.id}/wallet`, body)).wallet, r.wallet, 'إعادة الشحن بلا أثر'); }
    wallet.set(c.id, wallet.get(c.id) + amount);
    if (cash) shift.payIn += amount; // الشحن النقدي إدخال في الدرج، وليس مبيعات
    stats.topup += 1;
  }

  async function doClose() {
    const cur = await ok('sara', 'GET', '/api/shifts/current');
    const expected = shift.starting + shift.cashIn - shift.cashOut + shift.payIn - shift.payOut;
    assert.equal(cur.live.expectedCash, expected, `النقد المتوقع للوردية #${shift.number}`);
    const diff = R.chance(0.6) ? 0 : Math.max(-expected, R.int(-4, 4) * 250) || 0;
    const closed = await ok('sara', 'POST', '/api/shifts/close', { actualCash: expected + diff, note: diff ? 'فرق عدّ' : undefined });
    assert.equal(closed.difference, diff);
    assert.equal(closed.summary.expectedCash, expected);
    closedShifts.push({ ...shift, actual: expected + diff, diff });
    shift = null;
    stats.close += 1;
  }

  async function restock() {
    const inv = await ok('owner', 'GET', '/api/admin/inventory');
    for (const row of inv.rows.filter((x) => x.stock < 200)) {
      await ok('owner', 'POST', '/api/admin/inventory/adjust', { clientId: randomUUID(), variantId: row.variantId, type: 'receive', qty: row.unit === 'قطعة' ? 40 : 3000, cost: `${R.int(1, 30)}.${R.int(0, 999)}`, confirmCost: true });
    }
    stats.receive += 1;
  }

  async function doInventory() {
    const inv = await ok('owner', 'GET', '/api/admin/inventory');
    const row = R.pick(inv.rows);
    const kind = R.pick(['receive', 'receive', 'loss', 'count']);
    if (kind === 'receive' && shift && R.chance(0.35)) {
      // استلام بقائمة مدفوع نقداً من الدرج: سحب واحد بمجموع الأسطر، والإعادة لا تسحب مرتين
      const lines = [{ id: randomUUID(), variantId: row.variantId, qty: R.int(1, 500), total: R.int(1, 40) * 500 }];
      const body = { supplier: 'مورد', lines, fromDrawer: true, confirmCost: true };
      const r = await call(R.pick(['owner', 'mgr']), 'POST', '/api/admin/inventory/receive', body);
      if (r.status !== 200) { reject(r.body.error); return; }
      assert.equal(r.body.paidFromDrawer, lines[0].total);
      shift.payOut += lines[0].total;
      if (R.chance(0.3)) { stats.replay += 1; assert.equal((await ok('owner', 'POST', '/api/admin/inventory/receive', body)).received, 0); }
      stats.receive += 1;
      return;
    }
    const body = { clientId: randomUUID(), variantId: row.variantId, type: kind, qty: kind === 'count' ? R.int(0, 3000) : R.int(1, 500), note: kind === 'loss' ? 'انسكب' : null, confirmCost: true };
    if (kind === 'receive' && R.chance(0.7)) body.cost = `${R.int(0, 40)}.${R.int(0, 999)}`;
    const r = await call('owner', 'POST', '/api/admin/inventory/adjust', body);
    if (r.status !== 200) { reject(r.body.error); return; }
    if (kind !== 'receive' && r.body.applied) {
      // الدفتر المستقل: القيمة من رصيد وتكلفة المادة قبل الحركة كما رآها المستخدم في جدول المخزون
      const delta = kind === 'loss' ? -body.qty : body.qty - row.stock;
      assert.equal(r.body.delta, delta, 'فرق الجرد');
      const loss = delta < 0 ? costOf(-delta, row.costMilli) : -costOf(delta, row.costMilli);
      stockLoss.set(today(), (stockLoss.get(today()) ?? 0) + loss);
    }
    if (R.chance(0.2)) { stats.replay += 1; assert.equal((await ok('owner', 'POST', '/api/admin/inventory/adjust', body)).applied, false); }
    stats[kind] += 1;
  }

  async function doTax() {
    const tax = R.pick([{ mode: 'none', rateBp: 0 }, { mode: 'added', rateBp: R.int(1, 2000) }, { mode: 'included', rateBp: R.int(1, 2000) }]);
    await ok('owner', 'PUT', '/api/admin/settings', { tax: { ...tax, name: 'ضريبة' } });
    ({ settings, catalog } = await ok('owner', 'GET', '/api/pos/bootstrap'));
    stats.tax += 1;
  }

  // ------------------------------------------------------------ الفحوص
  async function checkInvariants(label) {
    // المحفظة: رصيد كل زبون = الدفتر المستقل = مجموع حركاته، ولا يكون سالباً
    for (const c of customers) {
      const doc = await db.collection('customers').findOne({ _id: c.id });
      assert.equal(doc.wallet ?? 0, wallet.get(c.id), `${label}: رصيد محفظة ${c.name}`);
      const moves = await db.collection('wallet_moves').find({ customerId: c.id }).toArray();
      assert.equal(moves.reduce((a, m) => a + m.delta, 0), doc.wallet ?? 0, `${label}: دفتر محفظة ${c.name}`);
      assert.ok((doc.wallet ?? 0) >= 0);
    }
    const all = await db.collection('receipts').find({}).toArray();
    for (const r of all) {
      const T = r.totals;
      for (const k of ['gross', 'discountTotal', 'net', 'tax', 'total', 'cost']) assert.ok(isMoney(T[k]) && T[k] >= 0, `${label}: ${k} صحيح موجب في #${r.number}`);
      assert.equal(r.lines.reduce((a, l) => a + l.gross, 0), T.gross, `${label}: مجموع الأسطر = الإجمالي #${r.number}`);
      assert.equal(r.lines.reduce((a, l) => a + l.net, 0), T.net, `${label}: صافي #${r.number}`);
      assert.equal(r.lines.reduce((a, l) => a + l.tax, 0), T.tax, `${label}: ضريبة #${r.number}`);
      assert.equal(r.lines.reduce((a, l) => a + l.total, 0), T.total, `${label}: مجموع #${r.number}`);
      assert.equal(r.lines.reduce((a, l) => a + l.cost, 0), T.cost, `${label}: تكلفة #${r.number}`);
      assert.equal(T.total, T.taxMode === 'added' ? T.net + T.tax : T.net, `${label}: الإجمالي حسب نوع الضريبة #${r.number}`);
      assert.equal(r.payments.reduce((a, p) => a + p.amount, 0), T.total, `${label}: الدفعات = الإجمالي #${r.number}`);
      for (const l of r.lines) {
        assert.equal(l.gross - l.discount, l.net, `${label}: سطر صافي = إجمالي − خصم #${r.number}`);
        assert.ok(l.net >= 0 && l.discount >= 0 && l.tax >= 0, `${label}: لا قيم سالبة #${r.number}`);
      }
      if (r.type === 'sale') {
        assert.equal(T.gross - T.discountTotal, T.net, `${label}: الخصم الكلي #${r.number}`);
        const refunds = all.filter((x) => x.refundOf === r._id);
        const refundedTotal = refunds.reduce((a, x) => a + x.totals.total, 0);
        assert.equal(r.refundTotal, refundedTotal, `${label}: refundTotal #${r.number}`);
        assert.ok(refundedTotal <= T.total, `${label}: المسترجع لا يتجاوز البيع #${r.number}`);
        r.lines.forEach((l, i) => {
          const parts = refunds.flatMap((x) => x.lines).filter((x) => x.index === i);
          const q = parts.reduce((a, x) => a + x.qty, 0);
          assert.equal(l.refundedQty, q, `${label}: كمية مسترجعة #${r.number}/${i}`);
          assert.ok(q <= l.qty);
          const s = (k) => parts.reduce((a, x) => a + x[k], 0);
          for (const k of ['gross', 'net', 'tax', 'total']) assert.ok(s(k) <= l[k], `${label}: ${k} المسترجع ≤ السطر #${r.number}/${i}`);
          assert.ok(s('cost') + parts.reduce((a, x) => a + (x.wasteCost ?? 0), 0) <= l.cost, `${label}: التكلفة المسترجعة ≤ السطر #${r.number}/${i}`);
          if (q === l.qty) {
            for (const k of ['gross', 'net', 'tax', 'total']) assert.equal(s(k), l[k], `${label}: استرجاع كامل يساوي السطر بالضبط (${k}) #${r.number}/${i}`);
            assert.equal(s('cost') + parts.reduce((a, x) => a + (x.wasteCost ?? 0), 0), l.cost, `${label}: التكلفة + الهدر = تكلفة السطر #${r.number}/${i}`);
          }
        });
        const fully = r.lines.every((l) => l.refundedQty >= l.qty);
        const any = r.lines.some((l) => l.refundedQty > 0);
        assert.equal(r.status, fully ? 'refunded' : any ? 'partially_refunded' : 'paid', `${label}: حالة #${r.number}`);
        if (r.customerId) {
          const reversed = refunds.reduce((a, x) => a + (x.pointsReversed ?? 0), 0);
          assert.ok(reversed <= r.pointsEarned, `${label}: النقاط المعكوسة ≤ المكتسبة #${r.number} (${reversed} > ${r.pointsEarned})`);
          if (fully) assert.equal(reversed, r.pointsEarned, `${label}: استرجاع كامل يعكس كل النقاط #${r.number}`);
        }
        // الدفع لكل طريقة: بلا اختيار صريح لا يُرجع لطريقة أكثر مما دُفع بها
        if (!refunds.some((x) => x.explicitPayment)) for (const p of r.payments) {
          const back = refunds.flatMap((x) => x.payments).filter((x) => x.typeId === p.typeId).reduce((a, x) => a + x.amount, 0);
          const paid = r.payments.filter((x) => x.typeId === p.typeId).reduce((a, x) => a + x.amount, 0);
          assert.ok(back <= paid, `${label}: المُرجع بـ${p.typeName} (${back}) ≤ المدفوع به (${paid}) #${r.number}`);
        }
      }
    }
    // المخزون = دفتر الحركات
    const variants = await db.collection('variants').find({ trackStock: true }).toArray();
    const moves = await db.collection('stock_moves').find({}).toArray();
    for (const v of variants) {
      const sum = moves.filter((m) => m.variantId === v._id).reduce((a, m) => a + m.delta, 0);
      assert.equal(v.stock, sum, `${label}: رصيد ${v.name || v._id} = دفتر الحركات`);
      assert.ok(v.stock >= 0, `${label}: المخزون لا يصبح سالباً (${v.name || v._id} = ${v.stock})`);
      assert.ok(isMoney(v.costMilli) && v.costMilli >= 0, `${label}: تكلفة الوحدة صحيحة`);
    }
    // النقاط = دفتر النقاط
    for (const c of await db.collection('customers').find({}).toArray()) {
      const pm = await db.collection('point_moves').find({ customerId: c._id }).toArray();
      assert.equal(c.points, pm.reduce((a, m) => a + m.delta, 0), `${label}: نقاط ${c.name} = دفترها`);
      assert.ok(c.points >= 0, `${label}: نقاط ${c.name} غير سالبة`);
    }
    // النقد المتوقع للوردية المفتوحة
    if (shift) {
      const cur = await ok('owner', 'GET', '/api/shifts/current');
      assert.equal(cur.live.expectedCash, shift.starting + shift.cashIn - shift.cashOut + shift.payIn - shift.payOut, `${label}: النقد المتوقع`);
      assert.ok(cur.live.expectedCash >= 0, `${label}: الدرج لا يصبح سالباً`);
    }
  }

  async function checkReports() {
    const all = await db.collection('receipts').find({}).toArray();
    const sorted = [...days].sort();
    const agg = { net: 0, gross: 0, tax: 0, cogs: 0, profit: 0, expenses: 0, waste: 0, loss: 0 };
    for (const day of sorted) {
      const d = await ok('owner', 'GET', '/api/admin/reports/daily', null, { date: day });
      const inDay = all.filter((r) => localDate(r.createdAt, TZ) === day);
      const sign = (r) => (r.type === 'refund' ? -1 : 1);
      const net = inDay.reduce((a, r) => a + sign(r) * r.totals.net, 0);
      const tax = inDay.reduce((a, r) => a + sign(r) * r.totals.tax, 0);
      const cogs = inDay.reduce((a, r) => a + sign(r) * r.totals.cost, 0);
      const incl = inDay.reduce((a, r) => a + (r.totals.taxMode === 'included' ? sign(r) * r.totals.tax : 0), 0);
      const total = inDay.reduce((a, r) => a + sign(r) * r.totals.total, 0);
      const waste = inDay.reduce((a, r) => a + (r.wasteCost ?? 0), 0);
      const exp = [...expenses.values()].filter((e) => e.day === day).reduce((a, e) => a + e.amount, 0);
      const S = d.summary;
      assert.equal(S.net, net, `${day}: صافي المبيعات`);
      assert.equal(S.tax, tax, `${day}: الضريبة`);
      assert.equal(S.cogs, cogs, `${day}: تكلفة البضاعة`);
      assert.equal(S.profit, net - incl - cogs, `${day}: الربح الإجمالي`);
      assert.equal(S.expenses, exp, `${day}: المصروفات`);
      const loss = stockLoss.get(day) ?? 0;
      assert.equal(S.stockLoss, loss, `${day}: نقص المخزون`);
      assert.equal(S.netProfit, S.profit - exp - loss, `${day}: صافي الربح`);
      assert.equal(S.wasteCost, waste, `${day}: الهدر`);
      assert.equal(S.gross - S.refunds - S.discounts, S.net, `${day}: إجمالي − مرتجعات − خصومات = صافي`);
      assert.equal(d.byPayment.reduce((a, p) => a + p.net, 0), total, `${day}: طرق الدفع = المحصّل`);
      assert.equal(d.byItem.reduce((a, i) => a + i.net, 0), net, `${day}: الأصناف = الصافي`);
      assert.equal(S.salesCount, inDay.filter((r) => r.type === 'sale').length, `${day}: عدد الإيصالات`);
      assert.equal(d.cancelled.length, inDay.filter((r) => r.type === 'refund' && r.cancel).length, `${day}: الإلغاءات`);
      for (const k of Object.keys(agg)) agg[k] += { net, gross: S.gross, tax, cogs, profit: S.profit, expenses: exp, waste, loss }[k];
    }
    // تقرير الفترة = مجموع الأيام
    const range = await ok('owner', 'GET', '/api/admin/reports', null, { from: sorted[0], to: sorted.at(-1) });
    assert.equal(range.summary.net, agg.net, 'الفترة: الصافي = مجموع الأيام');
    assert.equal(range.summary.gross, agg.gross, 'الفترة: الإجمالي');
    assert.equal(range.summary.tax, agg.tax, 'الفترة: الضريبة');
    assert.equal(range.summary.cogs, agg.cogs, 'الفترة: التكلفة');
    assert.equal(range.summary.profit, agg.profit, 'الفترة: الربح');
    assert.equal(range.summary.expenses, agg.expenses, 'الفترة: المصروفات');
    assert.equal(range.summary.stockLoss, agg.loss, 'الفترة: نقص المخزون');
    assert.equal(range.summary.netProfit, agg.profit - agg.expenses - agg.loss, 'الفترة: صافي الربح');
    // ملخص «إلى أين ذهبت الفلوس» يطابق التقارير والمصروفات
    const sp = await ok('owner', 'GET', '/api/admin/expenses/summary', null, { from: sorted[0], to: sorted.at(-1) });
    assert.equal(sp.profit.netProfit, range.summary.netProfit, 'الملخص: صافي الربح = التقرير');
    assert.equal(sp.costs.stockLoss, agg.loss);
    assert.equal(sp.cash.operating + sp.cash.salaries, agg.expenses, 'الملخص: المصروفات بأنواعها = مجموعها');
    // السلسلة من صافي المبيعات للربح الصافي تنجمع بالضبط (الحلقة والأسطر)
    const P = sp.profit;
    assert.equal(P.net, agg.net); assert.equal(P.cogs, agg.cogs, 'الملخص: كلفة المبيعات');
    assert.equal(P.net - P.cogs - P.taxIncluded, P.profit, 'الملخص: الربح الإجمالي = المبيعات − الكلفة − الضريبة المشمولة');
    assert.equal(P.profit - P.operating - P.salaries - P.stockLoss, P.netProfit, 'الملخص: صافي الربح = الإجمالي − التشغيل − الرواتب − النقص');
    assert.equal(range.summary.taxIncluded, P.taxIncluded);
    assert.equal(range.summary.wasteCost, agg.waste, 'الفترة: الهدر');
    assert.equal(range.byCategory.reduce((a, c) => a + c.net, 0), agg.net, 'الفترة: التصنيفات = الصافي');
    assert.equal(range.byEmployee.reduce((a, c) => a + c.net, 0), agg.net, 'الفترة: الموظفون = الصافي');
    assert.equal(range.byDay.reduce((a, c) => a + c.net, 0), agg.net, 'الفترة: الأيام = الصافي');
    // كل وردية مغلقة: ملخصها المخزّن = إعادة الحساب من الإيصالات والحركات
    const shifts = await db.collection('shifts').find({ status: 'closed' }).toArray();
    for (const sh of shifts) {
      const rs = all.filter((r) => r.shiftId === sh._id);
      const cash = (r) => r.payments.filter((p) => p.kind === 'cash').reduce((a, p) => a + p.amount, 0);
      const cashSales = rs.filter((r) => r.type === 'sale').reduce((a, r) => a + cash(r), 0);
      const cashRefunds = rs.filter((r) => r.type === 'refund').reduce((a, r) => a + cash(r), 0);
      const pin = sh.movements.filter((m) => m.type === 'pay_in').reduce((a, m) => a + m.amount, 0);
      const pout = sh.movements.filter((m) => m.type === 'pay_out').reduce((a, m) => a + m.amount, 0);
      assert.equal(sh.summary.expectedCash, sh.startingCash + cashSales - cashRefunds + pin - pout, `وردية #${sh.number}: المتوقع المخزّن = إعادة الحساب`);
      assert.equal(sh.difference, sh.actualCash - sh.summary.expectedCash, `وردية #${sh.number}: الفرق`);
    }
    // المخزون: المطابقة لا تجد ما تصلحه
    assert.deepEqual((await ok('owner', 'POST', '/api/admin/inventory/reconcile', {})).fixed, [], 'لا انحراف بين الرصيد والدفتر');
  }

  // ------------------------------------------------------------ التشغيل
  await openShift();
  for (let step = 0; step < steps; step++) {
    tick(R.int(1, 25) * 60000);
    const hour = new Date(now().getTime() + TZ * 60000).getUTCHours();
    if (!shift) await openShift();
    const roll = R.next();
    if (roll < 0.5) await doSale(R.pick(staff));
    else if (roll < 0.6) await doRefund(false);
    else if (roll < 0.68) await doRefund(true);
    else if (roll < 0.74) await doExpense();
    else if (roll < 0.76) await doDeleteExpense();
    else if (roll < 0.78) await doMove('pay_in');
    else if (roll < 0.8) await doTopUp();
    else if (roll < 0.85) await doMove('pay_out');
    else if (roll < 0.9) await doInventory();
    else if (roll < 0.907) await doTax();
    else if (roll < 0.915) await doAdvance();
    else if (roll < 0.92) await doPayroll();
    else if (roll < 0.923) await doCancelAdvance();
    else if (roll < 0.926) await doCancelPayroll();
    else if (roll < 0.93) { const s = R.pick([...sales.values()]); if (s?.prep && ['new', 'preparing', 'ready'].includes(s.prep.status)) await call('sara', 'POST', `/api/kds/${s.id}/advance`, { from: s.prep.status }); }
    if (hour >= 23 || R.chance(0.02)) { await doClose(); tick(R.int(6, 9) * 3600000); }
    if (step % 10 === 9) { await checkInvariants(`خطوة ${step + 1}`); await checkHr(`خطوة ${step + 1}`); }
  }
  if (shift) await doClose();
  await checkInvariants('النهاية');
  await checkReports();
  return stats;
}

// SIM_SEEDS=30 لتشغيل موسّع (يدوياً قبل الإصدارات): بذور إضافية وخطوات أطول
const extra = Number(process.env.SIM_SEEDS ?? 0);
const seeds = extra ? Array.from({ length: extra }, (_, i) => 1000 + i * 7919) : [11, 2024, 777];
for (const seed of seeds) {
  test(`محاكاة استخدام حقيقي (بذرة ${seed}): كل الحسابات متطابقة`, { timeout: 240_000 }, async () => {
    const stats = await simulate(seed, extra ? 900 : 450);
    if (process.env.SIM_STATS) console.log(JSON.stringify(stats));
    assert.ok(stats.sale > 150 && stats.refund + stats.cancel > 40 && stats.expense > 10 && stats.close >= 2 && stats.advance + stats.payroll > 0, JSON.stringify(stats));
  });
}
