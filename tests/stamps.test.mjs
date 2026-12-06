// بطاقة الأختام («كل 6 أكواب، السابع مجاناً») + صلاحيات الإيصالات و«سجلي» (طلب المالك 2026-12-06).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryDb } from '../server/db/memory.js';
import { ensureIndexes } from '../server/db/indexes.js';
import { createApp } from '../server/app/index.js';

async function boot() {
  const db = new MemoryDb({ newId: () => crypto.randomUUID() });
  await ensureIndexes(db);
  const app = createApp({ db, now: () => new Date('2026-12-06T09:00:00Z'), log: { error: console.error, warn() {}, info() {} } });
  const tokens = {};
  const call = async (who, method, path, body, query) => {
    const r = await app.handle({ method, path, body, query, token: tokens[who] ?? null, ip: who });
    if (r.setToken !== undefined) tokens[who] = r.setToken;
    return r;
  };
  const ok = async (who, method, path, body, query) => {
    const r = await call(who, method, path, body, query);
    assert.equal(r.status, 200, `${method} ${path} → ${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  };
  assert.equal((await call('owner', 'POST', '/api/setup', { storeName: 'مقهى الزيتون', ownerName: 'أحمد', pin: '1357', seed: true })).status, 200);
  await ok('owner', 'POST', '/api/auth/pin', { pin: '1357' });
  return { db, call, ok, app };
}

test('بطاقة الأختام: كل 3 مؤهلة الرابعة مجاناً، أرخص سطر مؤهل، والاسترجاع يرجّع الأختام', async () => {
  const { db, call, ok, app } = await boot();
  const boot0 = await ok('owner', 'GET', '/api/pos/bootstrap');
  const items = boot0.catalog.items.filter((i) => i.variants[0]?.price > 0 && !i.modifierIds?.length);
  const byCat = new Map();
  for (const i of items) byCat.set(i.categoryId, [...(byCat.get(i.categoryId) ?? []), i]);
  const [catA, catB] = [...byCat.keys()];
  const A = byCat.get(catA)[0].variants[0];
  const B = byCat.get(catB)[0].variants[0];

  // مطفأة: لا أختام ولا كوب مجاني
  const c = await ok('owner', 'POST', '/api/customers', { name: 'نور', phone: '07701234567' });
  await ok('owner', 'POST', '/api/shifts/open', { startingCash: 100_000 });
  const sell = (lines, extra = {}) => {
    const total = extra.total ?? lines.reduce((a, [v, q]) => a + v.price * q, 0);
    return call('owner', 'POST', '/api/sales', { clientId: crypto.randomUUID(), diningOption: 'takeaway', customerId: c.id, lines: lines.map(([v, qty]) => ({ variantId: v.id, qty, modifierOptionIds: [] })), clientTotal: total, payments: [{ typeId: 'cash', amount: total }], ...extra.body });
  };
  assert.equal((await sell([[A, 1]], { body: { stampRedeem: true } })).body.error, 'STAMP_NOT_AVAILABLE');

  // التفعيل: 3 من تصنيف A فقط (والبقية لا تُختم)، والنقاط تبقى مطفأة
  assert.equal((await call('owner', 'PUT', '/api/admin/settings', { loyalty: { enabled: false, rateBp: 0, stamps: { enabled: true, need: 1, categoryIds: [] } } })).body.error, 'INVALID_NUMBER');
  await ok('owner', 'PUT', '/api/admin/settings', { loyalty: { enabled: false, rateBp: 0, stamps: { enabled: true, need: 3, categoryIds: [catA], label: 'كوب' } } });
  const r1 = await sell([[A, 2], [B, 5]]);
  assert.equal(r1.status, 200, JSON.stringify(r1.body));
  const s1 = r1.body.receipt;
  assert.equal(s1.stamps.earned, 2, 'الوحدات المؤهلة فقط');
  assert.equal((await db.collection('customers').findOne({ _id: c.id })).stamps, 2);
  assert.equal((await sell([[A, 1]], { body: { stampRedeem: true } })).body.error, 'STAMP_NOT_AVAILABLE', 'ما كمّل بعد');
  await sell([[A, 1]]);
  assert.equal((await db.collection('customers').findOne({ _id: c.id })).stamps, 3);

  // بطاقة الزبون تقول «جاهز»
  assert.equal((await ok('owner', 'GET', `/api/customers/${c.id}`)).stamps, 3);
  assert.deepEqual((await app.ctx.services.sales.customerCard(c.id)).stamps, { need: 3, have: 3, label: 'كوب', free: true });

  // الاستبدال: سعر وحدة A مخصوم، والوحدة المجانية لا تُختم، بلا صنف مؤهل = STAMP_NO_ITEM
  assert.equal((await sell([[B, 1]], { body: { stampRedeem: true } })).body.error, 'STAMP_NO_ITEM');
  const free = (await sell([[A, 2], [B, 1]], { total: A.price + B.price, body: { stampRedeem: true } })).body.receipt;
  assert.equal(free.totals.total, A.price + B.price, 'وحدة A مجانية');
  assert.deepEqual([free.stamps.redeemed, free.stamps.earned], [3, 1]);
  assert.equal((await db.collection('customers').findOne({ _id: c.id })).stamps, 1, '3 − 3 + 1');
  assert.equal((await sell([[A, 1]], { body: { stampRedeem: true } })).body.error, 'STAMP_NOT_AVAILABLE', 'لا استبدال مرتين');

  // الاسترجاع الكامل للفاتورة المجانية: يعكس ختمها ويرجّع الثلاثة
  await ok('owner', 'POST', `/api/receipts/${free.id}/refund`, { clientId: crypto.randomUUID(), reason: 'غلط', lines: free.lines.map((l, index) => ({ index, qty: l.qty })) });
  assert.equal((await db.collection('customers').findOne({ _id: c.id })).stamps, 3, '1 − 1 + 3');
  // استرجاع جزئي لفاتورة عادية: يعكس الوحدات المؤهلة المسترجعة فقط
  await ok('owner', 'POST', `/api/receipts/${s1.id}/refund`, { clientId: crypto.randomUUID(), reason: 'غلط', lines: [{ index: 0, qty: 1 }, { index: 1, qty: 5 }] });
  const cust = await db.collection('customers').findOne({ _id: c.id });
  assert.equal(cust.stamps, 2);
  const ledger = await db.collection('stamp_moves').find({ customerId: c.id }).toArray();
  assert.equal(ledger.reduce((a, m) => a + m.delta, 0), cust.stamps, 'الرصيد = مجموع الدفتر');
});

test('الإيصالات للمالك والكاشير فقط، والباريستا بلا مبالغ بشاشة التحضير، و«سجلي» يفتحه المسؤول', async () => {
  const { call, ok } = await boot();
  await ok('owner', 'PUT', '/api/admin/settings', { features: { kds: true } });
  const sara = await ok('owner', 'POST', '/api/admin/employees', { name: 'سارة', role: 'cashier', pin: '2468' });
  const ali = await ok('owner', 'POST', '/api/admin/employees', { name: 'علي', role: 'barista', pin: '1122' });
  await ok('owner', 'POST', '/api/admin/employees', { name: 'زينب', role: 'manager', pin: '2580' });
  for (const [who, pin] of [['sara', '2468'], ['ali', '1122'], ['mgr', '2580']]) await ok(who, 'POST', '/api/auth/pin', { pin });
  await ok('sara', 'POST', '/api/shifts/open', { startingCash: 0 });
  const v = (await ok('sara', 'GET', '/api/pos/bootstrap')).catalog.items.find((i) => i.variants[0]?.price > 0).variants[0];
  const sale = (await ok('sara', 'POST', '/api/sales', { clientId: crypto.randomUUID(), diningOption: 'takeaway', lines: [{ variantId: v.id, qty: 1, modifierOptionIds: [] }], clientTotal: v.price, payments: [{ typeId: 'cash', amount: v.price }] })).receipt;

  assert.equal((await ok('sara', 'GET', '/api/receipts')).length, 1, 'الكاشير يشوف الإيصالات');
  assert.equal((await call('ali', 'GET', '/api/receipts')).status, 403, 'الباريستا لا');
  assert.equal((await call('mgr', 'GET', `/api/receipts/${sale.id}`)).status, 403, 'المدير لا');
  const kdsAli = await ok('ali', 'GET', '/api/kds');
  assert.equal(kdsAli[0].lines[0].total, undefined, 'شاشة التحضير بلا مبالغ للباريستا');
  assert.equal((await ok('sara', 'GET', '/api/kds'))[0].lines[0].total, v.price, 'الكاشير يلغي فيحتاج المبلغ');

  // «سجلي»: مقفل للكاشير والباريستا حتى يفتحه المسؤول، والمدير مفتوح دائماً
  const locked = await ok('ali', 'GET', '/api/hr/record/me');
  assert.equal(locked.locked, true);
  assert.equal(locked.summary, undefined);
  assert.equal((await ok('mgr', 'GET', '/api/hr/record/me')).locked, false);
  await ok('owner', 'POST', '/api/admin/employees', { id: ali.id, name: 'علي', role: 'barista', selfPage: true });
  assert.equal((await ok('ali', 'GET', '/api/hr/record/me')).locked, false);
  assert.equal((await ok('sara', 'GET', '/api/hr/record/me')).locked, true);
  assert.ok(sara.id);
});
