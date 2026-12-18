// تصحيح سعر شراء دخل غلط (2026-12-18): بعد التصحيح لازم يطلع كل شي كأن السعر الصحيح انكتب من البداية.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryDb } from '../server/db/memory.js';
import { ensureIndexes } from '../server/db/indexes.js';
import { createPlatform } from '../server/app/platform.js';

const uid = () => crypto.randomUUID();
const today = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
const days = { from: today(), to: today() };

async function shop() {
  const db = new MemoryDb({ newId: uid });
  await ensureIndexes(db);
  const p = createPlatform({ db, passwordIterations: 1000, log: { error: console.error, warn() {}, info() {} } });
  const c = {};
  const call = async (method, path, body, query) => {
    const r = await p.handle({ method, path, body, query, token: c.token ?? null, deviceToken: c.dev ?? null, ip: '203.0.113.9' });
    if (r.setToken !== undefined) c.token = r.setToken; if (r.setDevice !== undefined) c.dev = r.setDevice;
    return r;
  };
  const ok = async (...a) => { const r = await call(...a); assert.equal(r.status, 200, `${a[1]} → ${JSON.stringify(r.body)}`); return r.body; };
  await ok('POST', '/api/account/signup', { shopName: 'مقهى الكلفة', ownerName: 'سارة', email: 'cost@z.iq', password: 'qahwa-2026!', pin: '1357', seed: true });
  await ok('POST', '/api/shifts/open', { clientId: uid(), openingFloat: 100000 });
  const row = async (name = 'بن إسبريسو') => (await ok('GET', '/api/admin/inventory')).rows.find((r) => r.name.startsWith(name));
  const receive = async (qty, total) => {
    await ok('POST', '/api/admin/inventory/receive', { confirmCost: true, lines: [{ id: uid(), variantId: (await row()).variantId, qty, total }] });
    return (await db.collection('stock_moves').find({ reason: 'receive' }).toArray()).at(-1)._id;
  };
  const items = await ok('GET', '/api/admin/items');
  const beans = await row();
  const drinks = (items.items ?? items).filter((i) => i.forSale).flatMap((i) => i.variants.map((v) => ({ ...v, itemName: i.name }))).filter((v) => v.recipe?.some((r) => r.variantId === beans.variantId));
  const sell = async (k, qty) => {
    const v = drinks[k % drinks.length];
    const r = await ok('POST', '/api/sales', { clientId: uid(), clientTotal: v.price * qty, lines: [{ variantId: v.id, qty }], payments: [{ typeId: 'cash', amount: v.price * qty }] });
    return r.receipt;
  };
  const refund = (r, qty, restockIngredients) => ok('POST', `/api/receipts/${r.id}/refund`, { clientId: uid(), lines: [{ index: 0, qty }], reason: 'طلب خاطئ', restockIngredients });
  const loss = async (qty) => ok('POST', '/api/admin/inventory/adjust', { clientId: uid(), variantId: beans.variantId, type: 'loss', qty, note: 'انسكب' });
  /** كل رقم مالي يهم المالك */
  const books = async () => {
    const rep = await ok('GET', '/api/admin/reports', null, days);
    const sp = await ok('GET', '/api/admin/expenses/summary', null, days);
    const b = await row();
    const recs = (await db.collection('receipts').find({}).toArray()).sort((x, y) => x.number - y.number).map((r) => [r.number, r.totals.cost, r.wasteCost ?? 0, r.lines.map((l) => l.cost)]);
    return { profit: sp.profit, purchases: sp.cash.purchases, summary: rep.summary.cogs, stock: b.stock, costMilli: b.costMilli, value: b.value, recs };
  };
  return { db, call, ok, row, receive, sell, refund, loss, books, beans };
}

/** نفس يوم العمل بالضبط؛ الفرق بس بسعر الاستلام الأول (والثاني إن طُلب) */
async function day(s, a, b) {
  await s.sell(0, 2);
  const id1 = await s.receive(3000, a);
  const x = await s.sell(0, 3);
  const y = await s.sell(1, 2);
  await s.loss(40);
  await s.refund(x, 1, true);
  const id2 = await s.receive(1000, b);
  await s.sell(2, 4);
  await s.refund(y, 1, false);
  await s.refund(x, 2, false);
  await s.sell(1, 1);
  return [id1, id2];
}

test('تصحيح المبلغ بعد بيع وهدر واسترجاع: كل الأرقام كأن السعر الصحيح انكتب من البداية', async () => {
  const good = await shop();
  await day(good, 84000, 31000);
  const bad = await shop();
  const [id] = await day(bad, 2800000, 31000);
  const before = await bad.books();
  assert.ok((await bad.row()).issue, 'المادة معلّمة لأن كلفتها تخلّي صنفاً بخسارة');
  const url = `/api/admin/inventory/receipts/${id}/fix`;
  const pre = await bad.ok('POST', url, { preview: true, qty: 3000, total: 84000 });
  assert.deepEqual(await bad.books(), before, 'المعاينة ما تكتب شي');
  const body = { clientId: uid(), qty: 3000, total: 84000, note: 'السعر غلط' };
  const done = await bad.ok('POST', url, body);
  assert.equal(done.applied, true);
  assert.equal(done.costMilli, pre.cost.after);
  const want = await good.books();
  assert.deepEqual(await bad.books(), want);
  assert.equal(pre.sales.cogsBefore - pre.sales.cogsAfter, before.profit.cogs - want.profit.cogs, 'المعاينة تقول الفرق الحقيقي');
  assert.equal((await bad.row()).issue, undefined);
  // إعادة الإرسال ما تغيّر شي، ونفس القيم = لا تغيير
  assert.equal((await bad.ok('POST', url, body)).applied, false);
  assert.deepEqual(await bad.books(), want);
  assert.equal((await bad.call('POST', url, { ...body, clientId: uid() })).body.error, 'NO_CHANGE');
  assert.deepEqual((await bad.ok('POST', '/api/admin/inventory/reconcile', {})).fixed, []);
});

test('استلامان غلط: الترتيب ما يفرق، والتصحيح مرتين ما يتراكم', async () => {
  const good = await shop();
  await day(good, 84000, 31000);
  const want = await good.books();
  for (const order of [[0, 1], [1, 0]]) {
    const s = await shop();
    const ids = await day(s, 2800000, 900000);
    const right = [{ qty: 3000, total: 84000 }, { qty: 1000, total: 31000 }];
    // أول تصحيح هو نفسه غلط، ثم الصحيح
    await s.ok('POST', `/api/admin/inventory/receipts/${ids[order[0]]}/fix`, { clientId: uid(), ...right[order[0]], total: 500000, note: 'غلط ثاني' });
    for (const k of order) await s.ok('POST', `/api/admin/inventory/receipts/${ids[k]}/fix`, { clientId: uid(), ...right[k], note: 'الصحيح' });
    assert.deepEqual(await s.books(), want);
  }
});

test('انقطاع بنص التصحيح: إعادة المحاولة تكمّله ولا تكرر', async () => {
  const good = await shop();
  await day(good, 84000, 31000);
  const s = await shop();
  const [id] = await day(s, 2800000, 31000);
  const body = { clientId: uid(), qty: 3000, total: 84000, note: 'السعر غلط' };
  const proto = Object.getPrototypeOf(s.db.collection('receipts'));
  const orig = proto.updateOne;
  let n = 0;
  proto.updateOne = async function (f, u, o) { if (u.$set?.['totals.cost'] !== undefined && ++n === 2) throw new Error('انقطع الاتصال'); return orig.call(this, f, u, o); };
  try { assert.equal((await s.call('POST', `/api/admin/inventory/receipts/${id}/fix`, body)).status, 500); } finally { proto.updateOne = orig; }
  await s.ok('POST', `/api/admin/inventory/receipts/${id}/fix`, body);
  assert.deepEqual(await s.books(), await good.books());
});

test('سعر الرصيد الافتتاحي ينصلح، حتى لو الحركة القديمة ما حفظت سعره', async () => {
  const good = await shop();
  const setup = async (s, cost) => {
    await s.ok('POST', '/api/admin/items', { forSale: false, name: 'هيل', unit: 'غ', variants: [{ name: '', initialStock: 500, lowStock: 0, cost }] });
    const h = await s.row('هيل');
    await s.ok('POST', '/api/admin/inventory/adjust', { clientId: uid(), variantId: h.variantId, type: 'loss', qty: 100, note: 'تالف' });
    return h;
  };
  await setup(good, '12.5');
  for (const legacy of [false, true]) {
    const s = await shop();
    const h = await setup(s, '12500');
    if (legacy) await s.db.collection('stock_moves').updateOne({ variantId: h.variantId, reason: 'initial' }, { $unset: { unitCostMilli: '' } });
    const info = await s.ok('GET', `/api/admin/inventory/${h.variantId}/cost`);
    assert.equal(info.sources.length, 1);
    assert.equal(info.sources[0].kind, 'initial');
    assert.equal(info.sources[0].unitCostMilli, 12500000);
    await s.ok('POST', `/api/admin/inventory/receipts/${info.sources[0].id}/fix`, { clientId: uid(), total: 6250, note: 'سعر الكيلو' });
    const [a, b] = [await s.row('هيل'), await good.row('هيل')];
    assert.deepEqual([a.costMilli, a.value, a.stock], [b.costMilli, b.value, b.stock]);
    assert.deepEqual((await s.books()).profit, (await good.books()).profit);
    assert.equal((await s.books()).purchases, 0, 'الرصيد الافتتاحي مو مشتريات');
  }
});

test('كلفة عدّلها المالك بيده بعد الاستلام الغلط تبقى، والمبيعات اللي قبلها تنصلح', async () => {
  const s = await shop();
  const id = await s.receive(3000, 2800000);
  const r = await s.sell(0, 2);
  const items = await s.ok('GET', '/api/admin/items');
  const it = (items.items ?? items).find((i) => i.name === 'بن إسبريسو');
  await s.ok('POST', '/api/admin/items', { id: it.id, name: it.name, forSale: false, unit: it.unit, variants: [{ id: it.variants[0].id, name: '', price: 0, lowStock: 0, cost: '28' }] });
  const pre = await s.ok('POST', `/api/admin/inventory/receipts/${id}/fix`, { preview: true, qty: 3000, total: 84000 });
  assert.equal(pre.cost.after, 28000);
  await s.ok('POST', `/api/admin/inventory/receipts/${id}/fix`, { clientId: uid(), qty: 3000, total: 84000, note: 'السعر غلط' });
  assert.equal((await s.row()).costMilli, 28000);
  const fixed = await s.db.collection('receipts').findOne({ _id: r.id });
  assert.ok(fixed.totals.cost < r.totals.cost / 5, `${r.totals.cost} → ${fixed.totals.cost}`);
});

test('«منين جاية الكلفة»: السعر الشاذ ينبيّن كم مرة أغلى من المعتاد', async () => {
  const s = await shop();
  const id = await s.receive(1000, 28000000);
  const info = await s.ok('GET', `/api/admin/inventory/${s.beans.variantId}/cost`);
  const src = info.sources.find((x) => x.id === id);
  assert.ok(src.ratio > 300, String(src.ratio));
  assert.ok(info.issue.cost > info.issue.price);
});
