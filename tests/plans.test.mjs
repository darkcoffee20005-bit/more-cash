// النسخة المجانية: أول 30 يوماً كاملة، ثم الأساسي (بيع وإيصالات على أي عدد أجهزة، 30 صنفاً، سجل 30 يوماً)
// والاشتراك يفتح الباقي. البيانات لا تُحذف عند النزول للأساسي وتعود كاملة بالاشتراك.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryDb } from '../server/db/memory.js';
import { ensureIndexes } from '../server/db/indexes.js';
import { createPlatform } from '../server/app/platform.js';

const DAY = 86400_000;

async function setup() {
  const db = new MemoryDb({ newId: () => crypto.randomUUID() });
  await ensureIndexes(db);
  let clock = new Date('2026-12-01T09:00:00Z');
  const p = createPlatform({ db, now: () => clock, passwordIterations: 1000, log: { error: console.error, warn() {}, info() {} }, admins: ['boss@morecash.iq'], approval: true });
  const jar = {};
  const call = async (dev, method, path, body, query) => {
    const c = (jar[dev] ??= {});
    const r = await p.handle({ method, path, body, query, token: c.token ?? null, deviceToken: c.deviceToken ?? null, platformToken: c.platformToken ?? null, ip: dev });
    if (r.setToken !== undefined) c.token = r.setToken;
    if (r.setPlatform !== undefined) c.platformToken = r.setPlatform;
    if (r.setDevice !== undefined) c.deviceToken = r.setDevice;
    return r;
  };
  const ok = async (...a) => { const r = await call(...a); assert.equal(r.status, 200, `${a[1]} ${a[2]} → ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const err = async (...a) => { const r = await call(...a); assert.notEqual(r.status, 200, `${a[1]} ${a[2]} كان يجب أن يُرفض`); return r.body.error + (r.body.detail ? `:${r.body.detail}` : ''); };
  return { db, call, ok, err, tick: (ms) => { clock = new Date(clock.getTime() + ms); } };
}

const SHOP = { shopName: 'مقهى الزيتون', ownerName: 'أحمد', email: 'a@z.iq', password: 'qahwa-2026!', pin: '1357' };
const row = (name, price, category = 'قهوة') => ({ category, name, size: '', price });

async function sell(ok, dev, variantId, price, extra = {}) {
  return ok(dev, 'POST', '/api/sales', { clientId: crypto.randomUUID(), diningOption: 'takeaway', lines: [{ variantId, qty: 1, modifierOptionIds: [], discountIds: [] }], clientTotal: price, payments: [{ typeId: 'cash', amount: price }], ...extra });
}

test('أول 30 يوماً كاملة ثم الأساسي: البيع يعمل والميزات المدفوعة مقفلة، والاشتراك يفتحها والبيانات باقية', async () => {
  const { ok, err, call, tick } = await setup();
  const su = await ok('a', 'POST', '/api/account/signup', { ...SHOP, seed: false });
  assert.equal(su.shop.subscription.status, 'trial', 'بلا انتظار موافقة: تجربة كاملة فوراً');
  assert.equal(su.shop.subscription.daysLeft, 30);
  assert.equal(su.shop.subscription.plan, 'plus', 'التجربة = بلس بحدود صغيرة');
  assert.equal(su.shop.subscription.auto, true);
  await ok('a', 'GET', '/api/admin/inventory');
  await ok('a', 'GET', '/api/hr/overview', null, { month: '2026-12' });

  // أثناء التجربة: ولاء، زبون، وبيع يكسب نقاطاً
  await ok('a', 'POST', '/api/admin/menu/import', { clientId: crypto.randomUUID(), rows: [row('لاتيه', 4000), row('اسبريسو', 3000)] });
  await ok('a', 'PUT', '/api/admin/settings', { loyalty: { enabled: true, rateBp: 500, welcomePoints: 0 } });
  const cust = await ok('a', 'POST', '/api/customers', { name: 'علي', phone: '07701112233' });
  await ok('a', 'POST', '/api/shifts/open', { startingCash: 0 });
  const boot = await ok('a', 'GET', '/api/pos/bootstrap');
  const latte = boot.catalog.items.find((i) => i.name === 'لاتيه').variants[0];
  const first = await sell(ok, 'a', latte.id, 4000, { customerId: cust.id });
  assert.ok(first.receipt.pointsEarned > 0 || (await ok('a', 'GET', `/api/customers/${cust.id}`)).points > 0, 'نقاط أثناء التجربة');
  const pointsBefore = (await ok('a', 'GET', `/api/customers/${cust.id}`)).points;

  // بعد 31 يوماً: الأساسي
  tick(31 * DAY);
  await ok('a', 'POST', '/api/auth/pin', { pin: SHOP.pin });
  const st = (await ok('a', 'GET', '/api/state')).shop.subscription;
  assert.equal(st.status, 'basic');
  assert.equal(st.plan, 'basic');
  for (const [m, path, q] of [['GET', '/api/admin/inventory'], ['GET', '/api/hr/overview', { month: '2027-01' }], ['GET', '/api/admin/expenses', { from: '2027-01-01', to: '2027-01-01' }],
    ['GET', '/api/pos/qr'], ['GET', '/api/admin/qr-links']]) {
    assert.match(await err('a', m, path, null, q), /^PLAN_UPGRADE:/, `${path} مقفل`);
  }
  assert.equal(await err('a', 'POST', '/api/account/branches', { name: 'فرع' }), 'PLAN_UPGRADE:branches');
  assert.equal(await err('a', 'POST', '/api/admin/menu/scan', { image: 'A'.repeat(200), mediaType: 'image/jpeg' }), 'PLAN_UPGRADE:scan');
  assert.equal(await err('a', 'POST', '/api/admin/items', { name: 'حليب', forSale: false, unit: 'مل', variants: [{ costMilli: 1 }] }), 'PLAN_UPGRADE:inventory');
  assert.equal(await err('a', 'POST', '/api/admin/items', { name: 'موكا', variants: [{ price: 5000, trackStock: true }] }), 'PLAN_UPGRADE:inventory');

  // البيع والإيصالات والتقرير اليومي تعمل؛ الولاء موقوف بلا حذف
  const b2 = await ok('a', 'GET', '/api/pos/bootstrap');
  assert.equal(b2.settings.loyalty.enabled, false, 'شاشة البيع بلا نقاط');
  assert.equal(b2.plan, 'basic');
  await sell(ok, 'a', latte.id, 4000, { customerId: cust.id });
  assert.equal((await ok('a', 'GET', `/api/customers/${cust.id}`)).points, pointsBefore, 'لا نقاط في الأساسي، والرصيد باقٍ');
  await ok('a', 'GET', '/api/admin/reports/daily', null, { date: '2027-01-01' });
  // التقارير والمتابعة متاحة لآخر 30 يوماً فقط
  await ok('a', 'GET', '/api/admin/dashboard');
  const rep = await ok('a', 'GET', '/api/admin/reports', null, { from: '2026-12-01', to: '2027-01-01' });
  assert.ok(rep.limitedFrom > '2026-12-01', 'الفترة تُقصّ لآخر 30 يوماً');
  assert.equal(rep.summary.salesCount, 1, 'بيع أول يوم (قبل 31 يوماً) لا يظهر، وبيع اليوم يظهر');
  assert.equal(await err('a', 'GET', '/api/admin/reports', null, { from: '2026-12-01', to: '2026-12-01' }), 'PLAN_HISTORY:30');
  assert.equal(await err('a', 'GET', '/api/shifts', null, { from: '2026-12-01', to: '2026-12-01' }), 'PLAN_HISTORY:30');
  assert.equal(await err('a', 'GET', '/api/admin/reports/daily', null, { date: '2026-12-01' }), 'PLAN_HISTORY:30');
  const recent = await ok('a', 'GET', '/api/receipts');
  assert.ok(!recent.some((r) => r.id === first.receipt.id), 'الإيصال الأقدم من 30 يوماً لا يظهر');
  // حفظ الإعدادات لا يطفئ الولاء المحفوظ
  await ok('a', 'PUT', '/api/admin/settings', { loyalty: { enabled: false, rateBp: 500, welcomePoints: 0 } });

  // المزوّد يفعّل شهراً: كل شيء يعود
  await ok('boss', 'POST', '/api/account/signup', { shopName: 'مقهى المزوّد', ownerName: 'المدير', email: 'boss@morecash.iq', password: 'boss-pass-2026', pin: '9087' });
  await ok('boss', 'POST', '/api/platform/login', { email: 'boss@morecash.iq', password: 'boss-pass-2026' });
  const shopId = (await ok('boss', 'GET', '/api/platform/shops')).rows.find((r) => r.name === SHOP.shopName).id;
  assert.equal((await ok('boss', 'GET', '/api/platform/shops')).rows.find((r) => r.id === shopId).subscription.status, 'basic');
  await ok('boss', 'POST', `/api/platform/shops/${shopId}/subscription`, { method: 'cash', months: 1 });
  await call('a', 'GET', '/api/state');
  tick(30_000); // ذاكرة الحالة 20 ثانية
  assert.equal((await ok('a', 'GET', '/api/state')).shop.subscription.status, 'active');
  await ok('a', 'GET', '/api/admin/inventory');
  assert.ok((await ok('a', 'GET', '/api/receipts')).some((r) => r.id === first.receipt.id), 'السجل القديم عاد');
  assert.equal((await ok('a', 'GET', '/api/pos/bootstrap')).settings.loyalty.enabled, true, 'الولاء عاد كما كان');
  await sell(ok, 'a', latte.id, 4000, { customerId: cust.id });
  assert.ok((await ok('a', 'GET', `/api/customers/${cust.id}`)).points > pointsBefore);

  // انتهاء الاشتراك المدفوع = الأساسي (لا قفل كامل)
  tick(32 * DAY);
  await ok('a', 'POST', '/api/auth/pin', { pin: SHOP.pin });
  const after = (await ok('a', 'GET', '/api/state')).shop.subscription;
  assert.equal(after.status, 'basic');
  await sell(ok, 'a', latte.id, 4000);
});

test('الأساسي: حتى 30 صنفاً للبيع (الإضافة والاستيراد)، وأكثر من جهاز', async () => {
  const { ok, err, tick } = await setup();
  await ok('a', 'POST', '/api/account/signup', { ...SHOP, seed: false });
  tick(31 * DAY);
  await ok('a', 'POST', '/api/auth/pin', { pin: SHOP.pin });
  const rows = (n, from = 0) => Array.from({ length: n }, (_, i) => row(`صنف ${from + i + 1}`, 1000));
  await ok('a', 'POST', '/api/admin/menu/import', { clientId: crypto.randomUUID(), rows: rows(29) });
  assert.equal(await err('a', 'POST', '/api/admin/menu/import', { clientId: crypto.randomUUID(), rows: rows(2, 29) }), 'PLAN_LIMIT_ITEMS:30');
  // الموجودة مسبقاً لا تُحسب: إعادة استيراد نفس القائمة + صنف واحد جديد مقبولة
  await ok('a', 'POST', '/api/admin/menu/import', { clientId: crypto.randomUUID(), rows: rows(30) });
  assert.equal(await err('a', 'POST', '/api/admin/items', { name: 'جديد', variants: [{ price: 1000 }] }), 'PLAN_LIMIT_ITEMS:30');
  // تعديل صنف موجود مسموح
  const it = (await ok('a', 'GET', '/api/admin/items')).find((i) => i.name === 'صنف 1');
  await ok('a', 'POST', '/api/admin/items', { id: it.id, name: 'صنف 1', variants: [{ id: it.variants[0].id, price: 1500 }] });

  // أكثر من جهاز يعمل معاً في المجاني
  await ok('b', 'POST', '/api/account/login', { email: SHOP.email, password: SHOP.password });
  await ok('b', 'POST', '/api/auth/pin', { pin: SHOP.pin });
  await ok('b', 'GET', '/api/admin/items');
  await ok('a', 'GET', '/api/admin/items');
});

test('الأساسي: صنف بوصفة من أيام الاشتراك يبقى قابلاً لتعديل سعره، وإضافة وصفة جديدة مقفلة', async () => {
  const { ok, err, tick } = await setup();
  await ok('a', 'POST', '/api/account/signup', { ...SHOP, seed: false });
  const milk = await ok('a', 'POST', '/api/admin/items', { name: 'حليب', forSale: false, unit: 'مل', variants: [{ costMilli: 2000 }] });
  const latte = await ok('a', 'POST', '/api/admin/items', { name: 'لاتيه', variants: [{ price: 4000, recipe: [{ variantId: milk.variants[0].id, qty: 200 }] }] });
  const tea = await ok('a', 'POST', '/api/admin/items', { name: 'شاي', variants: [{ price: 1000 }] });
  tick(31 * DAY);
  await ok('a', 'POST', '/api/auth/pin', { pin: SHOP.pin });
  const v = latte.variants[0];
  await ok('a', 'POST', '/api/admin/items', { id: latte.id, name: 'لاتيه', variants: [{ id: v.id, price: 4500, recipe: v.recipe }] });
  assert.equal(await err('a', 'POST', '/api/admin/items', { id: latte.id, name: 'لاتيه', variants: [{ id: v.id, price: 4500, recipe: [{ variantId: milk.variants[0].id, qty: 250 }] }] }), 'PLAN_UPGRADE:inventory');
  assert.equal(await err('a', 'POST', '/api/admin/items', { id: tea.id, name: 'شاي', variants: [{ id: tea.variants[0].id, price: 1000, recipe: [{ variantId: milk.variants[0].id, qty: 10 }] }] }), 'PLAN_UPGRADE:inventory');
  // الحليب صفر ولا استلام في الأساسي: البيع لا يتوقف
  await ok('a', 'POST', '/api/shifts/open', { startingCash: 0 });
  const boot = await ok('a', 'GET', '/api/pos/bootstrap');
  assert.equal(boot.catalog.items.find((i) => i.name === 'لاتيه').variants[0].available, null);
  await sell(ok, 'a', v.id, 4500);
});

test('مقهى يجيب مقهى: رمز الدعوة يضيف شهراً لمن دعا عند أول اشتراك مدفوع، وإشارات «جاهز للاشتراك» للمزوّد', async () => {
  const { ok, err, db, tick } = await setup();
  await ok('boss', 'POST', '/api/account/signup', { shopName: 'مقهى المزوّد', ownerName: 'يوسف', email: 'boss@morecash.iq', password: 'boss-pass-2026', pin: '2468' });
  await ok('boss', 'POST', '/api/platform/login', { email: 'boss@morecash.iq', password: 'boss-pass-2026' });
  await ok('a', 'POST', '/api/account/signup', { ...SHOP, seed: false });
  const info = await ok('a', 'GET', '/api/subscription');
  assert.match(info.referral.code, /^[A-Z0-9]{6}$/);
  assert.equal((await ok('a', 'GET', '/api/subscription')).referral.code, info.referral.code, 'نفس الرمز دائماً');
  // مقهى جديد بالرمز (والرمز الخاطئ لا يفشل التسجيل)
  await ok('b', 'POST', '/api/account/signup', { shopName: 'كوفي دجلة', ownerName: 'سارة', email: 'b@d.iq', password: 'dijla-2026!', pin: '1470', seed: false, ref: info.referral.code.toLowerCase() });
  await ok('c', 'POST', '/api/account/signup', { shopName: 'كوفي الفرات', ownerName: 'زيد', email: 'c@f.iq', password: 'furat-2026!', pin: '2581', seed: false, ref: 'ZZZZZZ' });
  assert.equal((await ok('a', 'GET', '/api/subscription')).referral.invited, 1);

  // بعد التجربة: المدعو يشترك نقداً → الداعي يأخذ شهراً (مرة واحدة)
  tick(31 * 86400_000);
  await ok('boss', 'POST', '/api/platform/login', { email: 'boss@morecash.iq', password: 'boss-pass-2026' });
  const shops = (await ok('boss', 'GET', '/api/platform/shops')).rows;
  const dijla = shops.find((r) => r.name === 'كوفي دجلة');
  assert.equal(dijla.referredBy, 'مقهى الزيتون');
  await ok('boss', 'POST', `/api/platform/shops/${dijla.id}/subscription`, { method: 'cash', months: 1 });
  await ok('a', 'POST', '/api/auth/pin', { pin: SHOP.pin });
  let st = (await ok('a', 'GET', '/api/subscription'));
  assert.equal(st.status, 'trial', 'الشهر الهدية فعّال');
  assert.ok(st.daysLeft >= 28);
  assert.equal(st.referral.rewarded, 1);
  await ok('boss', 'POST', `/api/platform/shops/${dijla.id}/subscription`, { method: 'cash', months: 1 });
  const zeytoun = await db.collection('accounts').findOne({ email: 'a@z.iq' });
  const until1 = new Date(zeytoun.sub.until).getTime();
  assert.equal(new Date((await db.collection('accounts').findOne({ email: 'a@z.iq' })).sub.until).getTime(), until1, 'المكافأة مرة واحدة');

  // إشارات: الفرات (أساسي) حاول ميزة مقفلة مرتين + باع بانتظام → يظهر في «جاهز للاشتراك»
  await ok('c', 'POST', '/api/auth/pin', { pin: '2581' });
  assert.equal(await err('c', 'GET', '/api/admin/inventory'), 'PLAN_UPGRADE:inventory');
  assert.equal(await err('c', 'GET', '/api/admin/expenses'), 'PLAN_UPGRADE:expenses');
  await ok('c', 'POST', '/api/admin/menu/import', { clientId: crypto.randomUUID(), rows: [row('لاتيه', 4000)] });
  await ok('c', 'POST', '/api/shifts/open', { startingCash: 0 });
  const latte = (await ok('c', 'GET', '/api/pos/bootstrap')).catalog.items.find((i) => i.name === 'لاتيه').variants[0];
  for (let i = 0; i < 5; i++) await sell(ok, 'c', latte.id, 4000);
  const furat = (await ok('boss', 'GET', '/api/platform/shops')).rows.find((r) => r.name === 'كوفي الفرات');
  assert.equal(furat.signals.inventory, 1);
  assert.ok(furat.lead, 'مرشّح للاشتراك');
  assert.match(furat.lead.reasons.join(' '), /المخزون/);
  assert.equal((await ok('boss', 'GET', '/api/platform/shops')).rows.find((r) => r.name === 'كوفي دجلة').lead, null, 'المشترك لا يظهر');
});
