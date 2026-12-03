// «بطاقتي»: الزبون يعرف مستواه ونقاطه وقيمتها، ومشروبه المجاني، ورصيده، وهدية عيد ميلاده، والعروض الظاهرة له.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryDb } from '../server/db/memory.js';
import { ensureIndexes } from '../server/db/indexes.js';
import { createPlatform } from '../server/app/platform.js';

test('بطاقة الولاء: الرابط العام، البيجر، وصفحة الطلب، بلا بيانات حساسة', async () => {
  const db = new MemoryDb({ newId: () => crypto.randomUUID() });
  await ensureIndexes(db);
  const clock = new Date('2026-12-01T09:00:00Z');
  const p = createPlatform({ db, now: () => clock, passwordIterations: 1000, log: { error: console.error, warn() {}, info() {} } });
  const jar = {};
  const call = async (dev, method, path, body, query) => {
    const c = (jar[dev] ??= {});
    const r = await p.handle({ method, path, body, query, token: c.token ?? null, deviceToken: c.deviceToken ?? null, ip: dev });
    if (r.setToken !== undefined) c.token = r.setToken;
    if (r.setDevice !== undefined) c.deviceToken = r.setDevice;
    return r;
  };
  const ok = async (...a) => { const r = await call(...a); assert.equal(r.status, 200, `${a[1]} ${a[2]} → ${r.status} ${JSON.stringify(r.body)}`); return r.body; };

  await ok('a', 'POST', '/api/account/signup', { shopName: 'مقهى الزيتون', ownerName: 'أحمد', email: 'a@z.iq', password: 'qahwa-2026!', pin: '1357' });
  await ok('b', 'POST', '/api/account/signup', { shopName: 'كوفي دجلة', ownerName: 'سارة', email: 'b@d.iq', password: 'dijla-2026!', pin: '2468' });
  await ok('a', 'PUT', '/api/admin/settings', { features: { kds: true }, loyalty: { enabled: true, rateBp: 1000, welcomePoints: 1000, birthdayPoints: 3000, tiers: [{ id: 'silver', name: 'فضي', minSpent: 100_000, bonusBp: 2500 }] } });
  const noor = await ok('a', 'POST', '/api/customers', { name: 'نور', phone: '07701234567', birthday: '12-02' });
  await ok('a', 'POST', `/api/customers/${noor.id}/wallet`, { clientId: crypto.randomUUID(), amount: 15_000, method: 'other' });
  await ok('a', 'POST', '/api/admin/coupons', { code: 'HALA10', type: 'percent', value: 1000, showToCustomers: true });
  await ok('a', 'POST', '/api/admin/coupons', { code: 'SECRET', type: 'amount', value: 2000 });
  await ok('a', 'POST', '/api/shifts/open', { startingCash: 0 });
  const v = (await ok('a', 'GET', '/api/pos/bootstrap')).catalog.items.find((i) => i.name === 'ماء').variants[0];
  const sell = (qty) => ok('a', 'POST', '/api/sales', { clientId: crypto.randomUUID(), diningOption: 'takeaway', customerId: noor.id, lines: [{ variantId: v.id, qty, modifierOptionIds: [] }], clientTotal: v.price * qty, payments: [{ typeId: 'cash', amount: v.price * qty }] });
  await sell(2); await sell(2);
  const sale = (await sell(1)).receipt;

  const { token } = await ok('a', 'POST', `/api/customers/${noor.id}/card-link`, {});
  assert.equal((await ok('a', 'POST', `/api/customers/${noor.id}/card-link`, {})).token, token, 'رابط واحد دائم');
  assert.equal((await call('b', 'POST', `/api/customers/${noor.id}/card-link`, {})).body.error, 'NOT_FOUND', 'مقهى آخر لا يصل لعميل غيره');

  const card = await ok('phone', 'GET', '/api/card', null, { t: token });
  assert.equal(card.shop, 'مقهى الزيتون');
  assert.equal(card.name, 'نور');
  assert.equal(card.tier.name, 'برونزي');
  assert.equal(card.next.name, 'فضي');
  assert.equal(card.next.remaining, 100_000 - v.price * 5);
  const pts = (await db.collection('customers').findOne({ _id: noor.id })).points;
  assert.equal(card.points, pts, 'نقاطه = رصيده (ترحيب + هدية عيد الميلاد + الفواتير)');
  assert.ok(pts >= 1000 + 3000, 'الترحيب وهدية عيد الميلاد');
  assert.equal(card.wallet, 15_000);
  assert.ok(card.birthday, 'عيد ميلادها قريب');
  assert.equal(card.birthday.received, true, 'الهدية وصلت مع أول فاتورة بالأيام القريبة');
  assert.equal(card.reward.name.startsWith('ماء'), true, 'المشروب المجاني من طلبها المعتاد');
  assert.equal(card.reward.free, pts >= card.reward.price);
  assert.deepEqual(card.offers.map((o) => o.code), ['HALA10'], 'العروض الظاهرة فقط، لا الرموز الخاصة');
  const raw = JSON.stringify(card);
  for (const secret of ['07701234567', 'SECRET', 'totalSpent']) assert.equal(raw.includes(secret), false, `بلا ${secret}`);

  // البيجر يحمل البطاقة إن كان الطلب لعميل
  const pager = await ok('a', 'POST', `/api/pos/pager/${sale.id}`, {});
  assert.equal((await ok('phone', 'GET', '/api/pager', null, { t: pager.token })).card.name, 'نور');
  assert.equal((await call('phone', 'GET', '/api/card', null, { t: 'x'.repeat(24) })).body.error, 'CARD_NOT_FOUND');
});
