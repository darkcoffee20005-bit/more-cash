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
  // رقم البطاقة: ثابت، ويلقى العميل بالبحث (قارئ رموز، مكتوب بشرطات، أو بأرقام عربية)، ولا يظهر عند مقهى آخر
  assert.match(card.cardNo, /^[1-9]\d{7}$/);
  assert.equal((await ok('phone', 'GET', '/api/card', null, { t: token })).cardNo, card.cardNo, 'الرقم ما يتغير');
  for (const q of [card.cardNo, `MC-${card.cardNo.slice(0, 4)}-${card.cardNo.slice(4)}`, card.cardNo.replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[d])]) {
    assert.deepEqual((await ok('a', 'GET', '/api/customers', null, { search: q })).map((x) => x.id), [noor.id], q);
  }
  assert.equal((await ok('b', 'GET', '/api/customers', null, { search: card.cardNo })).length, 0);
  assert.equal(card.name, 'نور');
  assert.equal(card.tier.name, 'برونزي');
  assert.equal(card.next.name, 'فضي');
  assert.equal(card.next.remaining, 100_000 - v.price * 5);
  assert.ok(card.next.pointsLeft > 0 && card.next.pointsLeft < card.next.remaining, 'باقي بالنقاط (حسب نسبة النقاط)، مو بالدينار');
  const pts = (await db.collection('customers').findOne({ _id: noor.id })).points;
  assert.equal(card.points, pts, 'نقاطه = رصيده (ترحيب + هدية عيد الميلاد + الفواتير)');
  assert.ok(pts >= 1000 + 3000, 'الترحيب وهدية عيد الميلاد');
  assert.equal(card.wallet, 15_000);
  assert.ok(card.birthday, 'عيد ميلادها قريب');
  assert.equal(card.birthday.received, true, 'الهدية وصلت مع أول فاتورة بالأيام القريبة');
  assert.equal(card.reward, null, 'لا «مشروب مجاني» إلا إذا حدده المقهى');
  await ok('a', 'PUT', '/api/admin/settings', { loyalty: { enabled: true, rateBp: 1000, reward: { variantId: v.id } } });
  const withReward = await ok('phone', 'GET', '/api/card', null, { t: token });
  assert.equal(withReward.reward.name.startsWith('ماء'), true, 'المشروب الذي حدده المقهى');
  assert.equal(withReward.reward.price, v.price);
  assert.equal(withReward.reward.free, pts >= v.price);
  assert.deepEqual(card.offers.map((o) => o.code), ['HALA10'], 'العروض الظاهرة فقط، لا الرموز الخاصة');
  const raw = JSON.stringify(card);
  for (const secret of ['07701234567', 'SECRET', 'totalSpent']) assert.equal(raw.includes(secret), false, `بلا ${secret}`);

  // كل ما صعد المستوى يزيد الخصم: نور تصير فضية (100,000) فتاخذ خصم المستوى، ولا يُقبل مستوى أعلى من مستواها
  await ok('a', 'PUT', '/api/admin/settings', { loyalty: { enabled: true, rateBp: 1000, tiers: [{ id: 'silver', name: 'فضي', minSpent: 100_000, bonusBp: 2500, discountBp: 500 }, { id: 'gold', name: 'ذهبي', minSpent: 900_000, bonusBp: 5000, discountBp: 1000 }] } });
  await db.collection('customers').updateOne({ _id: noor.id }, { $set: { totalSpent: 120_000 } });
  const silver = await ok('phone', 'GET', '/api/card', null, { t: token });
  assert.deepEqual([silver.tier.name, silver.tier.discountBp, silver.next.name, silver.next.discountBp], ['فضي', 500, 'ذهبي', 1000]);
  const gross = v.price * 10; const disc = gross * 5 / 100;
  const tierSale = await ok('a', 'POST', '/api/sales', { clientId: crypto.randomUUID(), diningOption: 'takeaway', customerId: noor.id, tierId: 'silver', lines: [{ variantId: v.id, qty: 10, modifierOptionIds: [] }], clientTotal: gross - disc, payments: [{ typeId: 'cash', amount: gross - disc }] });
  assert.equal(tierSale.receipt.totals.total, gross - disc, 'خصم الفضي 5% على الفاتورة');
  assert.ok(tierSale.receipt.discounts.some((d) => d.name === 'خصم فضي'));
  const cheat = await call('a', 'POST', '/api/sales', { clientId: crypto.randomUUID(), diningOption: 'takeaway', customerId: noor.id, tierId: 'gold', lines: [{ variantId: v.id, qty: 10, modifierOptionIds: [] }], clientTotal: gross * 0.9, payments: [{ typeId: 'cash', amount: gross * 0.9 }] });
  assert.equal(cheat.body.error, 'TIER_NOT_REACHED', 'لا خصم مستوى ما وصله');

  // شعار المقهى: صورة data: صغيرة فقط، ويظهر في بطاقة الزبون
  const logo = `data:image/png;base64,${'iVBORw0KGgo'.padEnd(200, 'A')}`;
  assert.equal((await call('a', 'PUT', '/api/admin/settings', { logo: { src: 'javascript:alert(1)' } })).body.error, 'INVALID_IMAGE');
  assert.equal((await call('a', 'PUT', '/api/admin/settings', { logo: { src: `data:image/png;base64,${'A'.repeat(70_000)}` } })).body.error, 'INVALID_IMAGE', 'حجم كبير');
  assert.equal((await ok('a', 'PUT', '/api/admin/settings', { logo: { src: logo } })).logo.src, logo);
  assert.equal((await ok('phone', 'GET', '/api/card', null, { t: token })).logo, logo);
  assert.equal((await ok('a', 'PUT', '/api/admin/settings', { logo: null })).logo, null, 'حذف الشعار');

  // البيجر يحمل البطاقة إن كان الطلب لعميل
  const pager = await ok('a', 'POST', `/api/pos/pager/${sale.id}`, {});
  assert.equal((await ok('phone', 'GET', '/api/pager', null, { t: pager.token })).card.name, 'نور');
  assert.equal((await call('phone', 'GET', '/api/card', null, { t: 'x'.repeat(24) })).body.error, 'CARD_NOT_FOUND');
});
