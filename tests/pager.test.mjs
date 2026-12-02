// «البيجر»: الزبون يمسح رمز طلبه من شاشة الكاشير ويتابع مرحلة تحضيره من تلفونه، بلا حساب ومن أي شبكة.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryDb } from '../server/db/memory.js';
import { ensureIndexes } from '../server/db/indexes.js';
import { createPlatform } from '../server/app/platform.js';

test('البيجر: رابط لكل طلب، عام بلا جلسة، يتبع شاشة التحضير، معزول بين المقاهي، وينتهي بعد 12 ساعة', async () => {
  const db = new MemoryDb({ newId: () => crypto.randomUUID() });
  await ensureIndexes(db);
  let clock = new Date('2026-12-01T09:00:00Z');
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
  const err = async (...a) => (await call(...a)).body.error;

  await ok('a', 'POST', '/api/account/signup', { shopName: 'مقهى الزيتون', ownerName: 'أحمد', email: 'a@z.iq', password: 'qahwa-2026!', pin: '1357' });
  await ok('b', 'POST', '/api/account/signup', { shopName: 'كوفي دجلة', ownerName: 'سارة', email: 'b@d.iq', password: 'dijla-2026!', pin: '2468' });
  await ok('a', 'PUT', '/api/admin/settings', { features: { kds: true } });
  await ok('a', 'POST', '/api/shifts/open', { startingCash: 0 });
  const v = (await ok('a', 'GET', '/api/pos/bootstrap')).catalog.items.find((i) => i.name === 'ماء').variants[0];
  const sale = (await ok('a', 'POST', '/api/sales', { clientId: crypto.randomUUID(), diningOption: 'takeaway', lines: [{ variantId: v.id, qty: 2, modifierOptionIds: [] }], clientTotal: v.price * 2, payments: [{ typeId: 'cash', amount: v.price * 2 }] })).receipt;
  assert.equal(sale.prep.status, 'new');

  const { token } = await ok('a', 'POST', `/api/pos/pager/${sale.id}`, {});
  assert.match(token, /^[A-Za-z0-9_-]{20,}$/);
  assert.equal((await ok('a', 'POST', `/api/pos/pager/${sale.id}`, {})).token, token, 'رابط واحد لكل طلب');
  assert.equal(await err('b', 'POST', `/api/pos/pager/${sale.id}`, {}), 'RECEIPT_NOT_FOUND', 'مقهى آخر لا يصل لإيصال غيره');
  assert.equal(await err('nobody', 'POST', `/api/pos/pager/${sale.id}`, {}), 'NO_SHOP');

  // الزبون: بلا جهاز مرتبط ولا جلسة، ومن أي شبكة
  const s1 = await ok('phone', 'GET', '/api/pager', null, { t: token });
  assert.deepEqual([s1.shop, s1.number, s1.status, s1.items], ['مقهى الزيتون', sale.number, 'new', 2]);
  assert.equal(JSON.stringify(s1).includes(String(v.price)), false, 'بلا مبالغ ولا تفاصيل دفع');
  await ok('a', 'POST', `/api/kds/${sale.id}/advance`, { from: 'new', to: 'ready' });
  assert.equal((await ok('phone', 'GET', '/api/pager', null, { t: token })).status, 'ready', '«جاهز» من شاشة التحضير');
  await ok('a', 'POST', `/api/kds/${sale.id}/advance`, { from: 'ready', to: 'served' });
  assert.equal((await ok('phone', 'GET', '/api/pager', null, { t: token })).status, 'served');

  assert.equal(await err('phone', 'GET', '/api/pager', null, { t: 'x'.repeat(24) }), 'PAGER_EXPIRED', 'رمز غير موجود');
  assert.equal(await err('phone', 'GET', '/api/pager', null, { t: '../etc' }), 'PAGER_EXPIRED');
  clock = new Date(clock.getTime() + 13 * 3600_000);
  assert.equal(await err('phone', 'GET', '/api/pager', null, { t: token }), 'PAGER_EXPIRED', 'ينتهي بعد 12 ساعة');
});
