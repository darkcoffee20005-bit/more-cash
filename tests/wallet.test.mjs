// «فاتورة وحدة بكل المزايا»: الكوبونات، رصيد المحفظة، البحث بالهاتف، وملف العميل (طلبه المعتاد، حساسية، عيد ميلاد).
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MemoryDb } from '../server/db/memory.js';
import { ensureIndexes } from '../server/db/indexes.js';
import { createApp } from '../server/app/index.js';
import { nearBirthday } from '../shared/loyalty.js';

async function boot() {
  const db = new MemoryDb({ newId: randomUUID });
  await ensureIndexes(db);
  let clock = new Date('2026-10-14T07:00:00Z');
  const app = createApp({ db, now: () => clock, log: { error() {}, warn() {}, info() {} } });
  const tokens = {};
  const call = async (who, method, path, body, query) => {
    const r = await app.handle({ method, path, body, query, token: tokens[who] ?? null, ip: who });
    if (r.setToken !== undefined) tokens[who] = r.setToken;
    return r;
  };
  const ok = async (...a) => { const r = await call(...a); assert.equal(r.status, 200, `${a[1]} ${a[2]} → ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  await ok('owner', 'POST', '/api/setup', { storeName: 'مقهى الزيتون', ownerName: 'أحمد', pin: '1357', seed: true });
  await ok('owner', 'POST', '/api/auth/pin', { pin: '1357' });
  await ok('owner', 'POST', '/api/shifts/open', { startingCash: 10_000 });
  const bs = await ok('owner', 'GET', '/api/pos/bootstrap');
  const water = bs.catalog.items.find((i) => i.name === 'ماء').variants[0];
  return { db, app, call, ok, water, tick: (ms) => { clock = new Date(clock.getTime() + ms); } };
}

const saleBody = (v, qty, extra = {}) => ({
  clientId: randomUUID(), lines: [{ variantId: v.id, qty, modifierOptionIds: [] }], discountIds: [], diningOption: 'takeaway', ...extra,
});

test('عيد الميلاد قريب (مع تخطي رأس السنة)', () => {
  assert.equal(nearBirthday('10-15', '2026-10-14'), true);
  assert.equal(nearBirthday('10-20', '2026-10-14'), false);
  assert.equal(nearBirthday('01-01', '2026-12-30'), true, 'بداية السنة القادمة');
  assert.equal(nearBirthday(null, '2026-10-14'), false);
});

test('الكوبون: حدود، انتهاء، مرة لكل زبون، والحساب على الخادم', async () => {
  const { db, call, ok, water, tick } = await boot();
  const total = water.price * 10;
  await ok('owner', 'POST', '/api/admin/coupons', { code: 'hala10', type: 'percent', value: 1000, minTotal: total, maxUses: 2, oncePerCustomer: true, expiresAt: '2026-10-20T00:00:00Z' });
  assert.equal((await call('owner', 'POST', '/api/admin/coupons', { code: 'HALA10', type: 'amount', value: 500 })).body.error, 'COUPON_CODE_TAKEN');
  const ali = await ok('owner', 'POST', '/api/customers', { name: 'علي', phone: '07701112222' });
  const sara = await ok('owner', 'POST', '/api/customers', { name: 'سارة', phone: '07801112233' });

  // المعاينة من شاشة البيع
  assert.equal((await call('owner', 'GET', '/api/pos/coupon', null, { code: 'HALA10' })).body.error, 'COUPON_NEEDS_CUSTOMER');
  const pv = await ok('owner', 'GET', '/api/pos/coupon', null, { code: ' hala10 ', customerId: ali.id });
  assert.deepEqual([pv.code, pv.type, pv.value], ['HALA10', 'percent', 1000]);

  // أقل من الحد الأدنى
  const small = await call('owner', 'POST', '/api/sales', saleBody(water, 2, { customerId: ali.id, couponCode: 'HALA10', clientTotal: water.price * 2, payments: [{ typeId: 'cash', amount: water.price * 2 }] }));
  assert.equal(small.body.error, 'COUPON_MIN_TOTAL');
  // الإجمالي على الجهاز يجب أن يشمل الخصم
  const wrong = await call('owner', 'POST', '/api/sales', saleBody(water, 10, { customerId: ali.id, couponCode: 'HALA10', clientTotal: total, payments: [{ typeId: 'cash', amount: total }] }));
  assert.equal(wrong.body.error, 'TOTAL_MISMATCH');
  const due = total - Math.round(total * 0.1);
  const body = saleBody(water, 10, { customerId: ali.id, couponCode: 'HALA10', clientTotal: due, payments: [{ typeId: 'cash', amount: due }] });
  const s1 = await ok('owner', 'POST', '/api/sales', body);
  assert.equal(s1.receipt.coupon.code, 'HALA10');
  assert.equal(s1.receipt.totals.discountTotal, total - due);
  // إعادة الإرسال لا تحسب استخداماً ثانياً
  assert.equal((await ok('owner', 'POST', '/api/sales', body)).duplicate, true);
  assert.equal((await db.collection('coupons').findOne({ code: 'HALA10' })).uses, 1);
  // نفس الزبون مرة ثانية
  assert.equal((await call('owner', 'POST', '/api/sales', saleBody(water, 10, { customerId: ali.id, couponCode: 'HALA10', clientTotal: due, payments: [{ typeId: 'cash', amount: due }] }))).body.error, 'COUPON_ALREADY_USED');
  await ok('owner', 'POST', '/api/sales', saleBody(water, 10, { customerId: sara.id, couponCode: 'HALA10', clientTotal: due, payments: [{ typeId: 'cash', amount: due }] }));
  const third = await ok('owner', 'POST', '/api/customers', { name: 'زيد' });
  assert.equal((await call('owner', 'POST', '/api/sales', saleBody(water, 10, { customerId: third.id, couponCode: 'HALA10', clientTotal: due, payments: [{ typeId: 'cash', amount: due }] }))).body.error, 'COUPON_USED_UP');
  // منتهي
  await ok('owner', 'POST', '/api/admin/coupons', { code: 'OLD', type: 'amount', value: 500, expiresAt: '2026-10-15T00:00:00Z' });
  tick(2 * 86400_000);
  await ok('owner', 'POST', '/api/auth/pin', { pin: '1357' });
  assert.equal((await call('owner', 'GET', '/api/pos/coupon', null, { code: 'OLD' })).body.error, 'COUPON_EXPIRED');
  assert.equal((await call('owner', 'GET', '/api/pos/coupon', null, { code: 'NOPE' })).body.error, 'COUPON_INVALID');
});

test('المحفظة: الشحن نقداً يدخل الدرج، الدفع منه لا يدخل الدرج، والاسترجاع يعيده', async () => {
  const { db, call, ok, water } = await boot();
  const ali = await ok('owner', 'POST', '/api/customers', { name: 'علي', phone: '07701112222' });
  assert.equal(ali.wallet, 0);
  const top = { clientId: randomUUID(), amount: 25_000 };
  assert.equal((await ok('owner', 'POST', `/api/customers/${ali.id}/wallet`, top)).wallet, 25_000);
  assert.equal((await ok('owner', 'POST', `/api/customers/${ali.id}/wallet`, top)).wallet, 25_000, 'إعادة الإرسال لا تشحن مرتين');
  let shift = await ok('owner', 'GET', '/api/shifts/current');
  assert.equal(shift.live.expectedCash, 35_000, 'الافتتاحي + الشحن النقدي');
  assert.equal(shift.live.net, 0, 'الشحن ليس مبيعات');
  await ok('owner', 'POST', `/api/customers/${ali.id}/wallet`, { clientId: randomUUID(), amount: 5_000, method: 'other' });
  assert.equal((await ok('owner', 'GET', '/api/shifts/current')).live.expectedCash, 35_000, 'التحويل لا يمس الدرج');

  // فاتورة بالمحفظة + نقد (تقسيم)
  const t = water.price * 6;
  const wPart = Math.min(t, 20_000);
  const sale = await ok('owner', 'POST', '/api/sales', saleBody(water, 6, { customerId: ali.id, clientTotal: t, payments: [{ typeId: 'wallet', amount: wPart }, ...(t > wPart ? [{ typeId: 'cash', amount: t - wPart }] : [])] }));
  assert.equal(sale.receipt.payments[0].kind, 'wallet');
  let c = await ok('owner', 'GET', `/api/customers/${ali.id}`);
  assert.equal(c.wallet, 30_000 - wPart);
  shift = await ok('owner', 'GET', '/api/shifts/current');
  assert.equal(shift.live.expectedCash, 35_000 + (t - wPart), 'جزء المحفظة لا يدخل الدرج');
  assert.equal(shift.live.net, t, 'البيع بالمحفظة مبيعات');

  // رصيد غير كافٍ: لا شيء يُخصم (لا نقاط ولا كوبون)
  const zaid = await ok('owner', 'POST', '/api/customers', { name: 'زيد' });
  await ok('owner', 'POST', `/api/customers/${zaid.id}/wallet`, { clientId: randomUUID(), amount: 250, method: 'other' });
  const fail = await call('owner', 'POST', '/api/sales', saleBody(water, 1, { customerId: zaid.id, clientTotal: water.price, payments: [{ typeId: 'wallet', amount: water.price }] }));
  assert.equal(fail.body.error, 'WALLET_INSUFFICIENT');
  assert.equal((await ok('owner', 'GET', `/api/customers/${zaid.id}`)).wallet, 250, 'لا شيء خُصم');
  assert.equal(await db.collection('wallet_moves').countDocuments({ customerId: zaid.id }), 1, 'الدفتر بلا حركة معلّقة');
  // بلا زبون
  assert.equal((await call('owner', 'POST', '/api/sales', saleBody(water, 1, { clientTotal: water.price, payments: [{ typeId: 'wallet', amount: water.price }] }))).body.error, 'WALLET_NEEDS_CUSTOMER');

  // استرجاع كامل: جزء المحفظة يعود للمحفظة والنقد من الدرج
  await ok('owner', 'POST', `/api/receipts/${sale.receipt.id}/refund`, { clientId: randomUUID(), reason: 'خطأ', lines: [{ index: 0, qty: 6 }] });
  c = await ok('owner', 'GET', `/api/customers/${ali.id}`);
  assert.equal(c.wallet, 30_000);
  // الرصيد = مجموع الدفتر
  const ledger = (await db.collection('wallet_moves').find({ customerId: ali.id }).toArray()).reduce((a, m) => a + m.delta, 0);
  assert.equal(ledger, c.wallet);
  assert.ok((await ok('owner', 'GET', `/api/customers/${ali.id}/wallet`)).length >= 4);
  // إرجاع صريح إلى المحفظة لفاتورة نقدية
  const cashSale = await ok('owner', 'POST', '/api/sales', saleBody(water, 2, { customerId: ali.id, clientTotal: water.price * 2, payments: [{ typeId: 'cash', amount: water.price * 2 }] }));
  await ok('owner', 'POST', `/api/receipts/${cashSale.receipt.id}/refund`, { clientId: randomUUID(), reason: 'رصيد', paymentTypeId: 'wallet', lines: [{ index: 0, qty: 2 }] });
  assert.equal((await ok('owner', 'GET', `/api/customers/${ali.id}`)).wallet, 30_000 + water.price * 2);
});

test('البحث بالهاتف، الطلب المعتاد، الحساسية على التحضير، وهدية عيد الميلاد', async () => {
  const { call, ok, water } = await boot();
  await ok('owner', 'PUT', '/api/admin/settings', { loyalty: { enabled: true, rateBp: 0, birthdayPoints: 2000 }, features: { kds: true } });
  assert.equal((await call('owner', 'POST', '/api/customers', { name: 'نور', birthday: '13-40' })).body.error, 'INVALID_DATE');
  const nour = await ok('owner', 'POST', '/api/customers', { name: 'نور', phone: '0770 123 4567', birthday: '10-15', prefs: 'حليب شوفان', allergy: 'مكسرات' });
  assert.deepEqual((await ok('owner', 'GET', '/api/customers', null, { phone: '1234567' })).map((c) => c.name), ['نور'], 'آخر الأرقام تكفي');
  assert.deepEqual((await ok('owner', 'GET', '/api/customers', null, { phone: '12' })), [], 'رقمان لا يكفيان');
  assert.deepEqual((await ok('owner', 'GET', '/api/customers', null, { birthdays: '1' })).map((c) => c.name), ['نور'], 'عيد ميلادها بعد يوم');

  const s1 = await ok('owner', 'POST', '/api/sales', saleBody(water, 1, { customerId: nour.id, clientTotal: water.price, payments: [{ typeId: 'cash', amount: water.price }] }));
  assert.equal(s1.receipt.birthdayPoints, 2000, 'هدية عيد الميلاد');
  assert.equal(s1.receipt.customerPrefs, 'حساسية: مكسرات · حليب شوفان');
  const kds = await ok('owner', 'GET', '/api/kds');
  assert.equal(kds.find((o) => o.id === s1.receipt.id).customerPrefs, 'حساسية: مكسرات · حليب شوفان');
  await ok('owner', 'POST', '/api/sales', saleBody(water, 2, { customerId: nour.id, clientTotal: water.price * 2, payments: [{ typeId: 'cash', amount: water.price * 2 }] }));
  const c = await ok('owner', 'GET', `/api/customers/${nour.id}`);
  assert.equal(c.points, 2000, 'الهدية مرة واحدة بالسنة');
  assert.deepEqual(c.usual.map((u) => [u.itemName, u.times]), [['ماء', 2]], 'طلبها المعتاد');
});

test('النسخة الأساسية: الكوبونات والشحن ضمن الاشتراك، والصرف من رصيد موجود متاح', async () => {
  const { basicGate } = await import('../server/app/plans.js');
  const db = new MemoryDb({ newId: randomUUID });
  const gate = (method, path, body = {}) => basicGate({ db, tenantId: 't1', req: { method, path, body } }).then(() => 'ok', (e) => e.code);
  assert.equal(await gate('GET', '/api/admin/coupons'), 'PLAN_UPGRADE');
  assert.equal(await gate('GET', '/api/pos/coupon'), 'PLAN_UPGRADE');
  assert.equal(await gate('POST', '/api/customers/abc/wallet'), 'PLAN_UPGRADE');
  assert.equal(await gate('GET', '/api/customers/abc/wallet'), 'ok');
  assert.equal(await gate('POST', '/api/sales'), 'ok');
});
