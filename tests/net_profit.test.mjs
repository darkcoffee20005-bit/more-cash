// صافي الربح وكلفة المبيعات: السلسلة من صافي المبيعات للربح الصافي، والأصناف المباعة بلا كلفة تُنبَّه.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReport, noCostItems, withNetProfit } from '../shared/reports.js';

const line = (itemName, qty, net, cost, tax = 0) => ({ itemId: itemName, itemName, variantName: '', categoryId: 'c', categoryName: 'ق', qty, gross: net, discount: 0, net, tax, cost, modifiers: [] });
const receipt = (lines, taxMode = 'none') => ({ type: 'sale', createdAt: new Date('2026-12-01T10:00:00Z'), employeeId: 'e', employeeName: 'أحمد', diningOption: 'd',
  totals: { taxMode, total: lines.reduce((a, l) => a + l.net, 0) }, lines, payments: [{ typeId: 'cash', kind: 'cash', name: 'نقد', amount: lines.reduce((a, l) => a + l.net, 0) }], discounts: [] });

test('صافي الربح = صافي المبيعات − كلفة المبيعات − الضريبة المشمولة − المصروفات − نقص المخزون', () => {
  const rep = buildReport([receipt([line('لاتيه', 2, 8000, 3000, 800), line('ماء', 1, 1000, 0, 100)], 'included')]);
  withNetProfit(rep, { expenses: 2000, stockLoss: 500 });
  const sm = rep.summary;
  assert.equal(sm.cogs, 3000, 'كلفة المبيعات = كلفة ما انباع');
  assert.equal(sm.taxIncluded, 900);
  assert.equal(sm.profit, 9000 - 3000 - 900);
  assert.equal(sm.netProfit, 5100 - 2000 - 500);
  assert.deepEqual(sm.noCost.map((x) => x.label), ['ماء'], 'الماء انباع بلا كلفة: ينبَّه');
});

test('الأصناف المسترجعة كلها أو بلا مبيعات لا تُنبَّه', () => {
  assert.deepEqual(noCostItems([{ label: 'أ', qty: 2, refundedQty: 2, net: 0, cogs: 0 }, { label: 'ب', qty: 1, refundedQty: 0, net: 500, cogs: 200 }]), []);
});

// ---------------------------------------------------------------- عبر الخادم: الاستلام بسعر غلط يُسأل عنه، والتقرير يشرح السبب
import { MemoryDb } from '../server/db/memory.js';
import { ensureIndexes } from '../server/db/indexes.js';
import { createPlatform } from '../server/app/platform.js';

test('استلام بالكيلو والمادة بالغرام: يُوقف ويشرح، والتأكيد يمرّره، والتقرير يبيّن ليش الربح بالسالب', async () => {
  const db = new MemoryDb({ newId: () => crypto.randomUUID() });
  await ensureIndexes(db);
  const p = createPlatform({ db, passwordIterations: 1000, log: { error: console.error, warn() {}, info() {} } });
  const c = {};
  const call = async (method, path, body, query) => {
    const r = await p.handle({ method, path, body, query, token: c.token ?? null, deviceToken: c.dev ?? null, ip: '203.0.113.5' });
    if (r.setToken !== undefined) c.token = r.setToken; if (r.setDevice !== undefined) c.dev = r.setDevice;
    return r;
  };
  const ok = async (...a) => { const r = await call(...a); assert.equal(r.status, 200, `${a[1]} → ${JSON.stringify(r.body)}`); return r.body; };
  await ok('POST', '/api/account/signup', { shopName: 'مقهى الزيتون', ownerName: 'أحمد', email: 'a@z.iq', password: 'qahwa-2026!', pin: '1357', seed: true });
  const inv = await ok('GET', '/api/admin/inventory');
  const beans = inv.rows.find((r) => r.name.startsWith('بن'));
  // البن خلص (جرد صفر)، ثم كيلو بن بـ 25,000 لكن الكمية انكتبت 1 والوحدة غرام
  await ok('POST', '/api/admin/inventory/adjust', { clientId: crypto.randomUUID(), variantId: beans.variantId, type: 'count', qty: 0 });
  const bad = { supplier: 'مورد', lines: [{ id: crypto.randomUUID(), variantId: beans.variantId, qty: 1, total: 25000 }] };
  const r = await call('POST', '/api/admin/inventory/receive', bad);
  assert.equal(r.status, 409);
  assert.equal(r.body.error, 'COST_ABOVE_PRICE');
  const issue = JSON.parse(r.body.detail);
  assert.equal(issue.ingredient, beans.name.split(' — ')[0]);
  assert.equal(issue.unit, 'غ');
  assert.equal(issue.unitCost, '25000');
  assert.ok(issue.cost > issue.price);
  assert.equal((await ok('GET', '/api/admin/inventory')).rows.find((x) => x.variantId === beans.variantId).stock, 0, 'ما انكتب شي');
  // الصحيح: 1000 غ بنفس المبلغ يمر بلا سؤال
  await ok('POST', '/api/admin/inventory/receive', { lines: [{ id: crypto.randomUUID(), variantId: beans.variantId, qty: 1000, total: 25000 }] });
  // متأكد (والرصيد صفر): يمر، وبيع لاتيه بعدها يطلع ربحه بالسالب ويظهر السبب
  await ok('POST', '/api/admin/inventory/adjust', { clientId: crypto.randomUUID(), variantId: beans.variantId, type: 'count', qty: 0 });
  await ok('POST', '/api/admin/inventory/receive', { lines: [{ id: crypto.randomUUID(), variantId: beans.variantId, qty: 100, total: 2_500_000 }], confirmCost: true });
  await ok('POST', '/api/shifts/open', { startingCash: 0 });
  const cat = (await ok('GET', '/api/pos/bootstrap')).catalog;
  const latte = cat.items.find((i) => i.name === 'لاتيه');
  const v = latte.variants[0];
  const req = (latte.modifierIds ?? []).map((id) => cat.modifiers.find((m) => m.id === id)).filter((m) => m?.required).map((m) => m.options[0]);
  const unit = v.price + req.reduce((a, o) => a + o.price, 0);
  await ok('POST', '/api/sales', { clientId: crypto.randomUUID(), lines: [{ variantId: v.id, qty: 1, modifierOptionIds: req.map((o) => o.id) }], discountIds: [], clientTotal: unit, payments: [{ typeId: 'cash', amount: unit, tendered: unit }] });
  const today = (await ok('GET', '/api/admin/dashboard')).today;
  const rep = await ok('GET', '/api/admin/reports', null, { from: today, to: today });
  assert.ok(rep.summary.profit < 0, 'الربح الإجمالي بالسالب');
  const why = rep.summary.costIssues[0];
  assert.equal(why.cause.name, beans.name.split(' — ')[0], 'السبب: البن');
  assert.ok(why.unitCost > why.unitPrice);
  const sp = await ok('GET', '/api/admin/expenses/summary', null, { from: today, to: today });
  assert.equal(sp.costs.issues.length, 1);
});
