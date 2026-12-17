// مراجعة المخزون (2026-12-18): تصحيح استلام بلا سعر، كلفة المادة عند تعديل الصنف، الرصيد اللي يطلع من التتبع، والفاصلة العشرية.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryDb } from '../server/db/memory.js';
import { ensureIndexes } from '../server/db/indexes.js';
import { createPlatform } from '../server/app/platform.js';
import { parseMilli } from '../shared/calc.js';

const today = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);

async function shop() {
  const db = new MemoryDb({ newId: () => crypto.randomUUID() });
  await ensureIndexes(db);
  const p = createPlatform({ db, passwordIterations: 1000, log: { error: console.error, warn() {}, info() {} } });
  const c = {};
  const call = async (method, path, body, query) => {
    const r = await p.handle({ method, path, body, query, token: c.token ?? null, deviceToken: c.dev ?? null, ip: '203.0.113.9' });
    if (r.setToken !== undefined) c.token = r.setToken; if (r.setDevice !== undefined) c.dev = r.setDevice;
    return r;
  };
  const ok = async (...a) => { const r = await call(...a); assert.equal(r.status, 200, `${a[1]} → ${JSON.stringify(r.body)}`); return r.body; };
  await ok('POST', '/api/account/signup', { shopName: 'مقهى المراجعة', ownerName: 'سارة', email: 'inv@z.iq', password: 'qahwa-2026!', pin: '1357', seed: true });
  const row = async (name) => (await ok('GET', '/api/admin/inventory')).rows.find((r) => r.name.startsWith(name));
  return { db, call, ok, row };
}

test('استلام بلا سعر ثم تصحيحه بسعر: المبلغ يدخل المشتريات كاملاً وما يبقى «بلا سعر»', async () => {
  const { ok, row } = await shop();
  const milk = await row('حليب كامل');
  await ok('POST', '/api/admin/inventory/receive', { lines: [{ id: crypto.randomUUID(), variantId: milk.variantId, qty: 1000, total: null }] });
  let sp = await ok('GET', '/api/admin/expenses/summary', null, { from: today(), to: today() });
  assert.equal(sp.cash.purchases, 0);
  assert.equal(sp.cash.purchasesNoCost, 1);
  const [rec] = await ok('GET', '/api/admin/inventory/receipts');
  // تصحيح الكمية بس: يبقى بلا سعر (ما ينحسب له سعر وهمي)
  await ok('POST', `/api/admin/inventory/receipts/${rec.id}/fix`, { clientId: crypto.randomUUID(), qty: 900, note: 'كمية' });
  assert.equal((await ok('GET', '/api/admin/inventory/receipts'))[0].unitCostMilli, null);
  sp = await ok('GET', '/api/admin/expenses/summary', null, { from: today(), to: today() });
  assert.equal(sp.cash.purchases, 0);
  assert.equal(sp.cash.purchasesNoCost, 1);
  // إضافة السعر: 900 × 3 = 2,700
  await ok('POST', `/api/admin/inventory/receipts/${rec.id}/fix`, { clientId: crypto.randomUUID(), qty: 900, cost: '3', note: 'نسيت السعر' });
  sp = await ok('GET', '/api/admin/expenses/summary', null, { from: today(), to: today() });
  assert.equal(sp.cash.purchases, 2700);
  assert.equal(sp.cash.purchasesNoCost, 0);
  // تصحيح ثاني للسعر: الفرق فقط
  await ok('POST', `/api/admin/inventory/receipts/${rec.id}/fix`, { clientId: crypto.randomUUID(), qty: 900, cost: '2.5', note: 'السعر الصحيح' });
  sp = await ok('GET', '/api/admin/expenses/summary', null, { from: today(), to: today() });
  assert.equal(sp.cash.purchases, 2250);
});

test('تعديل اسم مادة ما يرجّع متوسط كلفتها، وتغيير الكلفة يدوياً ينسجل', async () => {
  const { ok, row } = await shop();
  const items = await ok('GET', '/api/admin/items');
  const mat = (items.items ?? items).find((i) => i.name.startsWith('حليب كامل'));
  await ok('POST', '/api/admin/inventory/adjust', { clientId: crypto.randomUUID(), variantId: mat.variants[0].id, type: 'receive', qty: 1000, cost: '4' });
  const avg = (await row('حليب كامل')).costMilli;
  assert.notEqual(avg, 2500);
  await ok('POST', '/api/admin/items', { id: mat.id, name: 'حليب كامل الدسم', forSale: false, unit: mat.unit, variants: [{ id: mat.variants[0].id, name: '', price: 0, lowStock: 4000 }] });
  assert.equal((await row('حليب كامل')).costMilli, avg, 'بلا كلفة مرسلة تبقى كما هي');
  await ok('POST', '/api/admin/items', { id: mat.id, name: 'حليب كامل الدسم', forSale: false, unit: mat.unit, variants: [{ id: mat.variants[0].id, name: '', price: 0, lowStock: 4000, cost: '3' }] });
  assert.equal((await row('حليب كامل')).costMilli, 3000);
});

test('حجم محذوف أو صنف انشال عنه تتبع المخزون: رصيده ينسجل هدراً بتكلفته', async () => {
  const { ok } = await shop();
  const items = await ok('GET', '/api/admin/items');
  const ck = (items.items ?? items).find((i) => i.forSale && i.variants.filter((v) => v.trackStock && v.stock > 0).length >= 2);
  const [a, b] = ck.variants;
  const expected = Math.round((a.stock * a.costMilli) / 1000) + Math.round((b.stock * b.costMilli) / 1000);
  const before = (await ok('GET', '/api/admin/expenses/summary', null, { from: today(), to: today() })).costs.stockLoss;
  // الحجم الثاني ينحذف، والأول ينشال عنه التتبع
  await ok('POST', '/api/admin/items', { id: ck.id, name: ck.name, forSale: true, categoryId: ck.categoryId, color: ck.color, variants: [{ id: a.id, name: a.name, price: a.price, trackStock: false, lowStock: 0, recipe: [] }] });
  const after = (await ok('GET', '/api/admin/expenses/summary', null, { from: today(), to: today() })).costs.stockLoss;
  assert.equal(after - before, expected);
  const r = await ok('POST', '/api/admin/inventory/reconcile', {});
  assert.deepEqual(r.fixed, []);
});

test('الفاصلة العشرية بسعر الوحدة', () => {
  assert.equal(parseMilli('2,5'), 2500);
  assert.equal(parseMilli('2،75'), 2750);
  assert.equal(parseMilli('1,500'), 1500000);
  assert.equal(parseMilli('1,000,000'), 1000000000);
  assert.equal(parseMilli('٢٫٥'), 2500);
});
