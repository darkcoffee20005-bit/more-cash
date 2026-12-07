// باقة «بلس» و«رسائل أبو الكوفي» وإشعارات تلفون الزبون (2026-12-07).
// مرسل الإشعارات وهمي (بلا إنترنت) نحفظ ما يرسله؛ التشفير الحقيقي مفحوص بـ tests/webpush.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryDb } from '../server/db/memory.js';
import { ensureIndexes } from '../server/db/indexes.js';
import { createPlatform } from '../server/app/platform.js';
import { generateVapidKeys, validEndpoint } from '../server/app/webpush.js';

const KEYS = { p256dh: 'B' + 'A'.repeat(86), auth: 'q'.repeat(22) };
const subOf = (name) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: KEYS });

async function setup({ webpush = true } = {}) {
  const db = new MemoryDb({ newId: () => crypto.randomUUID() });
  await ensureIndexes(db);
  let clock = new Date('2026-12-07T09:00:00Z');
  const sent = [];
  const fake = { generateVapidKeys, validEndpoint, createPushSender: () => async (sub, payload, opts) => {
    sent.push({ endpoint: sub.endpoint, payload, opts });
    return sub.endpoint.includes('gone') ? { ok: false, gone: true, status: 410 } : { ok: true, status: 201 };
  } };
  const p = createPlatform({ db, now: () => clock, passwordIterations: 1000, approval: true, admins: ['boss@morecash.iq'], webpush: webpush ? fake : null, log: { error: console.error, warn() {}, info() {} } });
  const jar = {};
  const call = async (dev, method, path, body, query) => {
    const c = (jar[dev] ??= {});
    const r = await p.handle({ method, path, body, query, token: c.token ?? null, deviceToken: c.deviceToken ?? null, platformToken: c.platformToken ?? null, ip: dev });
    if (r.setToken !== undefined) c.token = r.setToken;
    if (r.setDevice !== undefined) c.deviceToken = r.setDevice;
    if (r.setPlatform !== undefined) c.platformToken = r.setPlatform;
    return r;
  };
  const ok = async (...a) => { const r = await call(...a); assert.equal(r.status, 200, `${a[1]} ${a[2]} → ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const err = async (...a) => (await call(...a)).body.error;
  await ok('boss', 'POST', '/api/account/signup', { shopName: 'مقهى المزوّد', ownerName: 'المدير', email: 'boss@morecash.iq', password: 'boss-pass-2026', pin: '9087' });
  await ok('admin', 'POST', '/api/platform/login', { email: 'boss@morecash.iq', password: 'boss-pass-2026' });
  return { db, sent, call, ok, err, tick: (ms) => { clock = new Date(clock.getTime() + ms); }, now: () => clock };
}

const msg = (extra) => ({ clientId: crypto.randomUUID(), text: 'اشتقنالك ☕ تعال اليوم', audience: 'all', ...extra });

test('رسائل أبو الكوفي: الاشتراك من صفحات الزبون، الإرسال والكوبون والرابط، الجدولة، حدود التجربة، والعزل بين المقاهي', async () => {
  const { db, sent, call, ok, err, tick } = await setup();
  await ok('a', 'POST', '/api/account/signup', { shopName: 'مقهى الزيتون', ownerName: 'أحمد', email: 'a@z.iq', password: 'qahwa-2026!', pin: '1357' });
  await ok('b', 'POST', '/api/account/signup', { shopName: 'كوفي دجلة', ownerName: 'سارة', email: 'b@d.iq', password: 'dijla-2026!', pin: '2468' });
  const key = (await ok('anyone', 'GET', '/api/push/key')).key;
  assert.match(key, /^[A-Za-z0-9_-]{87}$/, 'مفتاح VAPID عام (65 بايت)');
  assert.equal((await ok('anyone', 'GET', '/api/push/key')).key, key, 'نفس المفتاح دائماً (محفوظ بالقاعدة)');

  // زائر يطلب من الطاولة ويفعّل الإشعارات (بلا ملف عميل بعد)
  await ok('a', 'PUT', '/api/admin/settings', { features: { kds: true, openTickets: true, qr: true } });
  await ok('a', 'PUT', '/api/admin/floor', { tables: [{ id: 't1', kind: 'table', name: 'طاولة 1', shape: 'rect', x: 10, y: 10, w: 100, h: 80, seats: 4 }] });
  const t1 = (await ok('a', 'GET', '/api/admin/qr-links')).find((l) => l.tableId === 't1').token;
  await ok('guest-phone', 'POST', '/api/push/subscribe', { kind: 'qr', t: t1, g: 'guest-device-1', subscription: subOf('guest1') });
  // عميل مسجّل وصلته «بطاقتي» بواتساب وفعّل منها
  const ali = await ok('a', 'POST', '/api/customers', { name: 'علي', phone: '07701112233' });
  const card = (await ok('a', 'POST', `/api/customers/${ali.id}/card-link`, {})).token;
  await ok('ali-phone', 'POST', '/api/push/subscribe', { kind: 'card', t: card, subscription: subOf('ali') });
  await ok('ali-phone', 'POST', '/api/push/subscribe', { kind: 'card', t: card, subscription: subOf('ali') }); // مرة ثانية = تحديث، مو تكرار
  // حماية: عنوان مو خدمة إشعارات، أو رمز غلط
  assert.equal(await err('x', 'POST', '/api/push/subscribe', { kind: 'card', t: card, subscription: { endpoint: 'https://evil.example.com/hook', keys: KEYS } }), 'INVALID_SUBSCRIPTION');
  assert.equal(await err('x', 'POST', '/api/push/subscribe', { kind: 'card', t: 'nope'.repeat(5), subscription: subOf('x') }), 'NOT_FOUND');
  assert.equal(await err('x', 'POST', '/api/push/subscribe', { kind: 'card', t: '../x', subscription: subOf('x') }), 'NOT_FOUND');

  // التجربة = بلس بحدود: رسالتان
  const ov = await ok('a', 'GET', '/api/admin/messages');
  assert.deepEqual([ov.plan, ov.ready, ov.usage.max, ov.usage.trial, ov.audiences.all], ['plus', true, 2, true, 2]);
  const coupon = await ok('a', 'POST', '/api/admin/coupons', { code: 'QAHWA20', name: 'خصم الزيتون', type: 'percent', value: 2000 });
  const m1 = await ok('a', 'POST', '/api/admin/messages', msg({ couponId: coupon.id, title: 'عرض اليوم' }));
  assert.equal(m1.status, 'sent');
  assert.deepEqual([m1.stats.targets, m1.stats.sent], [2, 2]);
  const toAli = sent.find((x) => x.endpoint.endsWith('/ali'));
  const toGuest = sent.find((x) => x.endpoint.endsWith('/guest1'));
  assert.equal(toAli.payload.title, 'عرض اليوم');
  assert.ok(toAli.payload.body.includes('QAHWA20'), 'الكوبون بنص الإشعار');
  assert.equal(toAli.payload.url, `/#/c/${card}`, 'الضغط يفتح «بطاقتي»');
  assert.equal(toGuest.payload.url, `/#/q/${t1}`, 'زائر بلا ملف: منيو الطاولة');
  assert.equal(sent.length, 2, 'تلفون علي مرة وحدة رغم اشتراكين');
  const again = await ok('a', 'POST', '/api/admin/messages', msg({ clientId: (await db.collection('campaigns').findOne({ _id: m1.id })).clientId }));
  assert.deepEqual(again, m1, 'نفس clientId = نفس الرسالة بلا إرسال ثاني');
  assert.equal(sent.length, 2);

  // مجدولة بعد ساعتين للغايبين — تُرسل مع أول طلب من جهاز المقهى بعد موعدها
  await db.collection('customers').updateOne({ _id: ali.id }, { $set: { lastVisitAt: new Date('2026-10-01T10:00:00Z') } });
  const at = new Date(Date.parse('2026-12-07T09:00:00Z') + 2 * 3600_000).toISOString();
  const m2 = await ok('a', 'POST', '/api/admin/messages', msg({ audience: 'away', sendAt: at, text: 'وحشتنا يا علي، كوبك علينا' }));
  assert.equal(m2.status, 'scheduled');
  assert.equal(await err('a', 'POST', '/api/admin/messages', msg()), 'MESSAGES_LIMIT', 'التجربة: رسالتان بس');
  assert.equal(sent.length, 2, 'ما انرسلت قبل وقتها');
  tick(2 * 3600_000 + 5000);
  await ok('a', 'GET', '/api/state');
  const after = (await ok('a', 'GET', '/api/admin/messages')).campaigns.find((c) => c.id === m2.id);
  assert.deepEqual([after.status, after.stats.targets], ['sent', 1], 'الغايب علي بس');
  assert.equal(sent.at(-1).endpoint, subOf('ali').endpoint);

  // مقهى ب: ما يوصل لزبائن أ
  const ob = await ok('b', 'GET', '/api/admin/messages');
  assert.equal(ob.audiences.all, 0);
  const mb = await ok('b', 'POST', '/api/admin/messages', msg());
  assert.equal(mb.stats.targets, 0);
  assert.equal(sent.length, 3);
  void call;
});

test('الباقات: المجانية بلا رسائل، الكاملة تحتاج بلس، بلس 30 بالشهر؛ الاشتراك المنتهي يُحذف، والإيقاف من الزبون', async () => {
  const { db, sent, ok, err, tick } = await setup();
  await ok('a', 'POST', '/api/account/signup', { shopName: 'مقهى الزيتون', ownerName: 'أحمد', email: 'a@z.iq', password: 'qahwa-2026!', pin: '1357' });
  const shopId = (await ok('admin', 'GET', '/api/platform/shops')).rows.find((r) => r.name === 'مقهى الزيتون').id;
  const ali = await ok('a', 'POST', '/api/customers', { name: 'علي', phone: '07701112233' });
  const card = (await ok('a', 'POST', `/api/customers/${ali.id}/card-link`, {})).token;
  await ok('p1', 'POST', '/api/push/subscribe', { kind: 'card', t: card, subscription: subOf('ali') });
  await ok('p2', 'POST', '/api/push/subscribe', { kind: 'card', t: card, subscription: subOf('ali-gone') });

  tick(31 * 86400_000); // انتهت التجربة → المجانية
  await ok('a', 'POST', '/api/auth/pin', { pin: '1357' });
  await ok('admin', 'POST', '/api/platform/login', { email: 'boss@morecash.iq', password: 'boss-pass-2026' });
  assert.equal((await ok('a', 'GET', '/api/state')).shop.subscription.plan, 'basic');
  assert.deepEqual([await err('a', 'POST', '/api/admin/messages', msg()), (await ok('a', 'GET', '/api/admin/messages')).audiences], ['PLAN_UPGRADE', null]);

  await ok('admin', 'POST', `/api/platform/shops/${shopId}/subscription`, { method: 'cash', months: 1, tier: 'full' });
  const full = await ok('a', 'GET', '/api/state');
  assert.deepEqual([full.shop.subscription.plan, full.shop.subscription.tier], ['full', 'full']);
  await ok('a', 'GET', '/api/admin/inventory'); // المخزون بالكاملة
  const e = await ok('a', 'GET', '/api/admin/messages');
  assert.equal(e.plan, 'full');
  assert.equal(await err('a', 'POST', '/api/admin/messages', msg()), 'PLAN_UPGRADE');

  // ترقية لبلس: التمديد بدون باقة يحتفظ بالمسجّلة
  await ok('admin', 'POST', `/api/platform/shops/${shopId}/subscription`, { method: 'cash', months: 1, tier: 'plus' });
  await ok('admin', 'POST', `/api/platform/shops/${shopId}/subscription`, { method: 'free', days: 3 });
  const plus = (await ok('a', 'GET', '/api/state')).shop.subscription;
  assert.deepEqual([plus.plan, plus.tier], ['plus', 'plus']);
  const ov = await ok('a', 'GET', '/api/admin/messages');
  assert.deepEqual([ov.usage.max, ov.usage.trial], [30, false]);
  const m = await ok('a', 'POST', '/api/admin/messages', msg());
  assert.deepEqual([m.stats.sent, m.stats.gone], [1, 1]);
  assert.equal(await db.collection('push_subs').countDocuments({ endpoint: subOf('ali-gone').endpoint }), 0, 'الاشتراك المنتهي (410) انحذف');
  // الزبون يوقف الإشعارات
  await ok('p1', 'POST', '/api/push/unsubscribe', { endpoint: subOf('ali').endpoint });
  assert.equal((await ok('a', 'GET', '/api/admin/messages')).audiences.all, 0);
  // إلغاء مجدولة
  const s = await ok('a', 'POST', '/api/admin/messages', msg({ sendAt: new Date(Date.parse('2026-12-07T09:00:00Z') + 31 * 86400_000 + 3600_000).toISOString() }));
  await ok('a', 'POST', `/api/admin/messages/${s.id}/cancel`, {});
  assert.equal(await err('a', 'POST', `/api/admin/messages/${s.id}/cancel`, {}), 'MESSAGE_NOT_SCHEDULED');
  assert.equal(await err('a', 'POST', '/api/admin/messages', msg({ sendAt: '2020-01-01T00:00:00Z' })), 'INVALID_DATE');
  assert.equal(await err('a', 'POST', '/api/admin/messages', msg({ audience: 'nearby' })), 'INVALID_CHOICE', 'ما في جمهور «قريب»: ما نعرف موقع الزبون');
  void sent;
});

test('البيجر: «جاهز» يرن على التلفون حتى والصفحة مسكّرة؛ وبلا مرسل (النسخة التجريبية) الإشعارات غير متاحة', async () => {
  const { sent, ok } = await setup();
  await ok('a', 'POST', '/api/account/signup', { shopName: 'مقهى الزيتون', ownerName: 'أحمد', email: 'a@z.iq', password: 'qahwa-2026!', pin: '1357' });
  await ok('a', 'PUT', '/api/admin/settings', { features: { kds: true } });
  await ok('a', 'POST', '/api/shifts/open', { startingCash: 0 });
  const v = (await ok('a', 'GET', '/api/pos/bootstrap')).catalog.items.find((i) => i.name === 'ماء').variants[0];
  const sale = (await ok('a', 'POST', '/api/sales', { clientId: crypto.randomUUID(), diningOption: 'takeaway', lines: [{ variantId: v.id, qty: 1, modifierOptionIds: [] }], clientTotal: v.price, payments: [{ typeId: 'cash', amount: v.price }] })).receipt;
  const { token } = await ok('a', 'POST', `/api/pos/pager/${sale.id}`, {});
  await ok('phone', 'POST', '/api/push/subscribe', { kind: 'pager', t: token, subscription: subOf('pager') });
  await ok('a', 'POST', `/api/kds/${sale.id}/advance`, { from: 'new', to: 'preparing' });
  assert.equal(sent.length, 0, 'بس عند «جاهز»');
  await ok('a', 'POST', `/api/kds/${sale.id}/advance`, { from: 'preparing', to: 'ready' });
  assert.equal(sent.length, 1);
  assert.ok(sent[0].payload.body.includes(String(sale.number)));
  assert.deepEqual([sent[0].payload.ring, sent[0].payload.url, sent[0].opts.urgency], [true, `/#/p/${token}`, 'high']);

  const demo = await setup({ webpush: false });
  await demo.ok('a', 'POST', '/api/account/signup', { shopName: 'مقهى تجريبي', ownerName: 'زيد', email: 'z@z.iq', password: 'qahwa-2026!', pin: '1357' });
  assert.equal((await demo.ok('x', 'GET', '/api/push/key')).key, null);
  assert.equal((await demo.ok('a', 'GET', '/api/admin/messages')).ready, false);
  assert.equal(await demo.err('a', 'POST', '/api/admin/messages', msg()), 'PUSH_UNAVAILABLE');
});
