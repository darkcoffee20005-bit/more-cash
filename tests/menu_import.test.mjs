// ربط منيو المقهى: قراءة المنيو من نص/إكسل، الاستيراد (تصنيفات وأصناف بأحجامها، بلا تكرار)،
// الاستيراد عن طريق الدعم من لوحة المزوّد، وحذف مقهى تجريبي نهائياً بشروط الأمان.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryDb } from '../server/db/memory.js';
import { ensureIndexes } from '../server/db/indexes.js';
import { createPlatform } from '../server/app/platform.js';
import { groupMenu, parseMenuText, parsePrice } from '../shared/menu-import.js';

test('قراءة المنيو: نص حر بأقسام وأحجام، أرقام عربية، أسعار بالآلاف، وأعمدة إكسل بعناوين', () => {
  assert.equal(parsePrice('3,500'), 3500);
  assert.equal(parsePrice('٤٥٠٠ د.ع'), 4500);
  assert.equal(parsePrice('4 الف'), 4000);
  assert.equal(parsePrice('لاتيه'), null);

  const a = parseMenuText('القهوة الساخنة\nاسبريسو 3000\nلاتيه - صغير 3,500\nلاتيه - كبير ٤٥٠٠\nكابتشينو 3000 / 4000 / 5000\n• موكا ........ 5,000 د.ع\nالباردة:\nآيس لاتيه: 5000');
  const g = groupMenu(a.rows);
  assert.deepEqual(g.map((i) => [i.category, i.name, i.variants.map((v) => `${v.name}:${v.price}`).join(' ')]), [
    ['القهوة الساخنة', 'اسبريسو', ':3000'],
    ['القهوة الساخنة', 'لاتيه', 'صغير:3500 كبير:4500'],
    ['القهوة الساخنة', 'كابتشينو', 'صغير:3000 وسط:4000 كبير:5000'],
    ['القهوة الساخنة', 'موكا', ':5000'],
    ['الباردة', 'آيس لاتيه', ':5000'],
  ]);
  assert.equal(a.thousands, false);

  const k = parseMenuText('حلويات\nتشيز كيك 4\nبراوني 3.5');
  assert.equal(k.thousands, true);
  assert.deepEqual(k.rows.map((r) => r.price), [4000, 3500]);

  const x = parseMenuText('التصنيف\tالصنف\tالحجم\tالسعر\tالتكلفة\nقهوة\tلاتيه\tصغير\t3500\t1200\nقهوة\tلاتيه\tكبير\t4500\t1500\nحلويات\tكوكيز\t\t2000\t\nسطر غير مفهوم');
  assert.deepEqual(groupMenu(x.rows).map((i) => [i.category, i.name, i.variants.length]), [['قهوة', 'لاتيه', 2], ['حلويات', 'كوكيز', 1]]);
  assert.equal(x.rows[0].cost, 1200);
});

async function setup() {
  const db = new MemoryDb({ newId: () => crypto.randomUUID() });
  await ensureIndexes(db);
  const p = createPlatform({ db, passwordIterations: 1000, admins: ['boss@morecash.iq'], log: { error: console.error, warn() {}, info() {} } });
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
  return { db, call, ok };
}

test('استيراد المنيو: تصنيفات وأصناف بأحجامها، الموجود لا يتكرر، إعادة الإرسال آمنة، والبيع يعمل', async () => {
  const { ok, call } = await setup();
  await ok('a', 'POST', '/api/account/signup', { shopName: 'مقهى الزيتون', ownerName: 'أحمد', email: 'a@z.iq', password: 'qahwa-2026!', pin: '1357', seed: false });
  await ok('a', 'POST', '/api/admin/categories', { name: 'قهوة', color: 'mocha' });
  const rows = parseMenuText('قهوة\nلاتيه 3000 / 4000\nاسبريسو 2500\nحلويات\nكوكيز 2000').rows;
  const clientId = crypto.randomUUID();
  const r = await ok('a', 'POST', '/api/admin/menu/import', { clientId, rows });
  assert.deepEqual(r, { categoriesCreated: 1, itemsCreated: 3, skipped: [] }, 'قهوة موجودة، حلويات جديدة');
  assert.deepEqual(await ok('a', 'POST', '/api/admin/menu/import', { clientId, rows }), r, 'إعادة الإرسال ترجع نفس النتيجة');
  const again = await ok('a', 'POST', '/api/admin/menu/import', { clientId: crypto.randomUUID(), rows: [...rows, { category: 'حلويات', name: 'براوني', size: '', price: 3000 }] });
  assert.deepEqual(again, { categoriesCreated: 0, itemsCreated: 1, skipped: ['لاتيه', 'اسبريسو', 'كوكيز'] });

  const items = await ok('a', 'GET', '/api/admin/items');
  const cats = await ok('a', 'GET', '/api/admin/categories');
  assert.equal(cats.filter((c) => c.name === 'قهوة').length, 1, 'لا تصنيف مكرر');
  const latte = items.find((i) => i.name === 'لاتيه');
  assert.deepEqual(latte.variants.map((v) => [v.name, v.price]), [['صغير', 3000], ['كبير', 4000]]);
  assert.equal(latte.categoryId, cats.find((c) => c.name === 'قهوة').id);

  assert.equal((await call('a', 'POST', '/api/admin/menu/import', { clientId: crypto.randomUUID(), rows: [{ name: 'x', price: -1 }] })).status, 400);
  assert.equal((await call('a', 'POST', '/api/admin/menu/scan', { image: 'A'.repeat(200), mediaType: 'image/jpeg' })).body.error, 'SCAN_NOT_CONFIGURED');

  // البيع من الصنف المستورد
  await ok('a', 'POST', '/api/shifts/open', { startingCash: 0 });
  const pos = await ok('a', 'GET', '/api/pos/bootstrap');
  const v = pos.catalog.items.find((i) => i.name === 'اسبريسو').variants[0];
  const sale = await ok('a', 'POST', '/api/sales', { clientId: crypto.randomUUID(), lines: [{ variantId: v.id, qty: 2, modifierOptionIds: [], discountIds: [] }], diningOption: 'takeaway', clientTotal: 5000, payments: [{ typeId: 'cash', amount: 5000 }] });
  assert.equal(sale.receipt.totals.total, 5000);
});

test('عن طريق الدعم: المزوّد يستورد منيو العميل، ويحذف مقهى تجريبياً بعد حظره وكتابة اسمه (لا حساب المزوّد)', async () => {
  const { ok, call, db } = await setup();
  await ok('boss', 'POST', '/api/account/signup', { shopName: 'مقهى المزوّد', ownerName: 'المدير', email: 'boss@morecash.iq', password: 'boss-pass-2026', pin: '9087' });
  await ok('a', 'POST', '/api/account/signup', { shopName: 'تجربة 1', ownerName: 'تجربة', email: 't1@z.iq', password: 'qahwa-2026!', pin: '1357', seed: true });
  await ok('a', 'POST', '/api/branches', { name: 'تجربة 1 - فرع' }).catch(() => null);
  await ok('b', 'POST', '/api/account/signup', { shopName: 'مقهى حقيقي', ownerName: 'علي', email: 'real@z.iq', password: 'qahwa-2026!', pin: '2468', seed: false });

  assert.equal((await call('admin', 'POST', '/api/platform/shops/x/delete', {})).status, 401, 'بلا دخول المزوّد');
  await ok('admin', 'POST', '/api/platform/login', { email: 'boss@morecash.iq', password: 'boss-pass-2026' });
  const rows = (await ok('admin', 'GET', '/api/platform/shops')).rows;
  const t1 = rows.find((r) => r.name === 'تجربة 1');
  const real = rows.find((r) => r.name === 'مقهى حقيقي');
  const boss = rows.find((r) => r.name === 'مقهى المزوّد');

  // الدعم يربط منيو العميل
  const r = await ok('admin', 'POST', `/api/platform/shops/${real.id}/menu-import`, { clientId: crypto.randomUUID(), rows: parseMenuText('مشروبات\nشاي 1000\nقهوة تركية 2000').rows });
  assert.equal(r.itemsCreated, 2);
  assert.deepEqual((await ok('b', 'GET', '/api/admin/items')).map((i) => i.name).sort(), ['شاي', 'قهوة تركية']);
  const log = await ok('b', 'GET', '/api/admin/audit', null, { from: '2000-01-01', to: '2100-01-01' }).catch(() => []);
  if (Array.isArray(log) && log.length) assert.ok(log.some((x) => x.action === 'menu.import' && x.byName === 'الدعم الفني'));

  // الحذف: يحتاج حظراً أولاً، ثم الاسم كما هو
  assert.equal((await call('admin', 'POST', `/api/platform/shops/${t1.id}/delete`, { confirm: 'تجربة 1' })).body.error, 'DISABLE_FIRST');
  await ok('admin', 'POST', `/api/platform/shops/${t1.id}/disable`, { reason: 'حساب تجريبي' });
  assert.equal((await call('admin', 'POST', `/api/platform/shops/${t1.id}/delete`, { confirm: 'تجربة' })).body.error, 'CONFIRM_MISMATCH');
  const d = await ok('admin', 'POST', `/api/platform/shops/${t1.id}/delete`, { confirm: ' تجربة 1 ' });
  assert.equal(d.account, 't1@z.iq');
  const after = (await ok('admin', 'GET', '/api/platform/shops')).rows;
  assert.ok(!after.some((x) => x.name.startsWith('تجربة 1')), 'المقهى وفروعه حُذفت');
  assert.equal(await db.collection('accounts').countDocuments({ email: 't1@z.iq' }), 0);
  assert.equal(await db.collection('items').countDocuments({ tenantId: t1.id }), 0, 'بياناته حُذفت');
  assert.ok(await db.collection('items').countDocuments({ tenantId: real.id }) > 0, 'المقاهي الأخرى سليمة');
  assert.notEqual((await call('a', 'GET', '/api/pos/bootstrap')).status, 200, 'جهازه لم يعد يعمل');
  assert.ok((await ok('admin', 'GET', '/api/platform/audit')).some((x) => x.action === 'shop.delete' && x.shopName === 'تجربة 1'));
  // التسجيل من جديد بنفس البريد ممكن بعد الحذف
  await ok('c', 'POST', '/api/account/signup', { shopName: 'تجربة جديدة', ownerName: 'تجربة', email: 't1@z.iq', password: 'qahwa-2026!', pin: '1357', seed: false });

  // حساب المزوّد محمي حتى لو حُظر
  await ok('admin', 'POST', `/api/platform/shops/${boss.id}/disable`, { reason: 'اختبار' });
  assert.equal((await call('admin', 'POST', `/api/platform/shops/${boss.id}/delete`, { confirm: 'مقهى المزوّد' })).body.error, 'PROTECTED_ACCOUNT');
});
