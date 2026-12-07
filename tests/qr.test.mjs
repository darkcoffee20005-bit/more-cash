// «اطلب من الطاولة»: رمز سري لكل طاولة، الطلب من شبكة المقهى فقط، قرار الكاشير (قبول/رفض/حظر)،
// والطلب المقبول يدخل تذكرة الطاولة وشاشة التحضير مرة واحدة فقط (لا يتكرر عند الدفع).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryDb } from '../server/db/memory.js';
import { ensureIndexes } from '../server/db/indexes.js';
import { createPlatform } from '../server/app/platform.js';
import { ipKey } from '../server/app/qr-links.js';

const CAFE = '203.0.113.5';
const HOME = '198.51.100.7';

test('مفتاح الشبكة: IPv4 كما هو، وIPv6 بأول 64 بت', () => {
  assert.equal(ipKey('203.0.113.5'), '203.0.113.5');
  assert.equal(ipKey('::ffff:203.0.113.5'), '203.0.113.5');
  assert.equal(ipKey('2001:db8:aa:1:1111:2222:3333:4444'), ipKey('2001:0db8:00aa:0001::9'), 'نفس الشبكة، جهاز آخر');
  assert.notEqual(ipKey('2001:db8:aa:1::1'), ipKey('2001:db8:aa:2::1'));
  assert.equal(ipKey(''), null);
});

async function setup() {
  const db = new MemoryDb({ newId: () => crypto.randomUUID() });
  await ensureIndexes(db);
  const p = createPlatform({ db, passwordIterations: 1000, log: { error: console.error, warn() {}, info() {} } });
  const jar = {};
  const call = async (dev, method, path, body, query, ip = CAFE) => {
    const c = (jar[dev] ??= {});
    const r = await p.handle({ method, path, body, query, token: c.token ?? null, deviceToken: c.deviceToken ?? null, ip });
    if (r.setToken !== undefined) c.token = r.setToken;
    if (r.setDevice !== undefined) c.deviceToken = r.setDevice;
    return r;
  };
  const ok = async (...a) => { const r = await call(...a); assert.equal(r.status, 200, `${a[1]} ${a[2]} → ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  await ok('pos', 'POST', '/api/account/signup', { shopName: 'مقهى الزيتون', ownerName: 'أحمد', email: 'a@z.iq', password: 'qahwa-2026!', pin: '1357', seed: true });
  await ok('pos', 'PUT', '/api/admin/floor', { tables: [{ id: 't1', kind: 'table', name: 'طاولة 1', shape: 'rect', x: 10, y: 10, w: 100, h: 80, seats: 4 }, { id: 't2', kind: 'table', name: 'طاولة 2', shape: 'round', x: 200, y: 10, w: 90, h: 90, seats: 2 }] });
  return { db, call, ok };
}

test('الطلب من الطاولة: من الشبكة فقط، قبول للتذكرة والتحضير، دفع بلا تكرار، رفض وحظر وتغيير الرمز', async () => {
  const { db, call, ok } = await setup();
  const links = await ok('pos', 'GET', '/api/admin/qr-links');
  assert.equal(links.length, 3, 'سفري + طاولتان');
  const t1 = links.find((l) => l.tableId === 't1').token;
  const guest = (path, q = {}, ip = CAFE) => call('guest', 'GET', path, null, { t: t1, ...q }, ip);
  const order = (body, ip = CAFE) => call('guest', 'POST', '/api/qr/order', { t: t1, guestId: 'g-ali', clientId: crypto.randomUUID(), ...body }, null, ip);

  assert.equal((await guest('/api/qr/menu')).body.error, 'QR_DISABLED', 'الميزة مطفأة افتراضياً');
  await ok('pos', 'PUT', '/api/admin/settings', { features: { kds: true, openTickets: true, qr: true } });
  assert.equal((await guest('/api/qr/menu', {}, HOME)).status, 200, 'المنيو يتصفحه من خارج المقهى (2026-12-07)');
  assert.equal((await call('guest', 'GET', '/api/qr/menu', null, { t: 'f'.repeat(36) })).body.error, 'QR_UNKNOWN_TABLE');
  const menu = (await guest('/api/qr/menu')).body;
  assert.equal(menu.table.name, 'طاولة 1');
  assert.equal(menu.items[0].variants[0].cost, undefined, 'لا تكاليف للزبون');
  const latte = menu.items.find((i) => i.name === 'لاتيه');
  const v = latte.variants[0];
  const groups = menu.modifiers.filter((m) => latte.modifierIds.includes(m.id));
  const req = groups.filter((m) => m.required).map((m) => m.options[0]);
  const opt = groups.find((m) => !m.required)?.options[0];
  const picks = [...req, ...(opt ? [opt] : [])];
  const extra = picks.reduce((a, o) => a + o.price, 0);

  // الطلب مسعّر من الخادم (سعر الجهاز يُتجاهل)
  const r1 = await order({ name: 'علي', lines: [{ variantId: v.id, qty: 2, modifierOptionIds: picks.map((o) => o.id), note: 'سكر قليل', unitPrice: 1 }] });
  assert.equal(r1.status, 200, JSON.stringify(r1.body));
  const o1 = r1.body;
  assert.equal(o1.status, 'pending');
  assert.equal(o1.total, (v.price + extra) * 2);
  assert.equal((await order({ lines: [{ variantId: v.id, qty: 1 }] })).body.error, 'MODIFIER_REQUIRED', 'الإضافة الإلزامية');
  assert.equal((await order({ lines: [{ variantId: v.id, qty: 1 }] }, HOME)).body.error, 'QR_NOT_ON_NETWORK');
  assert.equal((await order({ lines: [{ variantId: v.id, qty: 50 }] })).body.error, 'INVALID_NUMBER', 'كمية غير معقولة');

  // الكاشير يقبل: تذكرة الطاولة + شاشة التحضير
  const pending = await ok('pos', 'GET', '/api/pos/qr');
  assert.equal(pending.length, 1);
  const acc = await ok('pos', 'POST', `/api/pos/qr/${o1.id}/accept`);
  assert.equal(acc.status, 'accepted');
  assert.equal((await call('pos', 'POST', `/api/pos/qr/${o1.id}/accept`)).body.error, 'QR_ALREADY_DECIDED', 'القرار مرة واحدة');
  const tickets = await ok('pos', 'GET', '/api/tickets');
  const ticket = tickets.find((t) => t.tableId === 't1');
  assert.equal(ticket.lines[0].sentQty, 2, 'السطر معلّم أنه بالمطبخ');
  let kds = await ok('pos', 'GET', '/api/kds');
  const k = kds.find((x) => x.qr);
  assert.equal(k.ticketName, 'طاولة 1');
  await ok('pos', 'POST', `/api/kds/${k.id}/advance`, { from: 'new', to: 'ready' });
  assert.equal((await guest('/api/qr/status', { g: 'g-ali' })).body[0].status, 'accepted', 'الزبون يرى القبول');
  const seen = (await guest('/api/qr/status', { g: 'g-ali' })).body[0];
  assert.equal(seen.prep.status, 'ready', 'الزبون يرى «جاهز» من شاشة التحضير لحظة تعليمه (لإشعار هاتفه)');
  assert.equal(seen.guestId, undefined, 'بلا معرّف الجهاز');
  assert.equal(seen.ipKey, undefined, 'بلا عنوان الشبكة');
  assert.equal(seen.closed, false, 'التذكرة مفتوحة');
  assert.equal(seen.ticketId, undefined, 'بلا معرّف التذكرة');
  // نقل الطاولة: الزبون يرى اسم طاولته الجديدة
  await ok('pos', 'POST', `/api/tickets/${ticket.id}/move`, { tableId: 't2' });
  assert.equal((await guest('/api/qr/status', { g: 'g-ali' })).body[0].tableName, 'طاولة 2');

  // الدفع من التذكرة: لا يظهر الطلب في التحضير مرة ثانية
  await ok('pos', 'POST', '/api/shifts/open', { startingCash: 0 });
  const unit = v.price + extra;
  const sale = await ok('pos', 'POST', '/api/sales', { clientId: crypto.randomUUID(), ticketId: ticket.id, ticketName: 'طاولة 2', diningOption: 'dine_in',
    lines: ticket.lines.map((l) => ({ variantId: l.variantId, qty: l.qty, modifierOptionIds: l.modifierOptionIds, note: l.note, sentQty: l.sentQty })),
    discountIds: [], clientTotal: unit * 2, payments: [{ typeId: 'cash', amount: unit * 2, tendered: unit * 2 }] });
  assert.equal(sale.receipt.prep?.status ?? 'served', 'served');
  kds = await ok('pos', 'GET', '/api/kds');
  assert.equal(kds.filter((x) => !x.qr && x.number === sale.receipt.number && x.prep.status !== 'served').length, 0, 'لا تكرار في التحضير');
  assert.equal((await ok('pos', 'GET', '/api/tickets')).filter((t) => t.tableId === 't2').length, 0, 'الطاولة تحررت');
  const after = (await guest('/api/qr/status', { g: 'g-ali' })).body[0];
  assert.equal(after.closed, true, 'انسدّت التذكرة: هاتف الزبون يعرف أنه ما عاد على طاولة');

  // رفض ثم حظر
  const L1 = [{ variantId: v.id, qty: 1, modifierOptionIds: req.map((o) => o.id) }];
  const o2 = (await order({ lines: L1 })).body;
  await ok('pos', 'POST', `/api/pos/qr/${o2.id}/reject`, { reason: 'خلص الحليب' });
  const o3 = (await order({ lines: L1 })).body;
  await ok('pos', 'POST', `/api/pos/qr/${o3.id}/block`);
  assert.equal((await order({ lines: L1 })).body.error, 'QR_BLOCKED');
  const st = (await guest('/api/qr/status', { g: 'g-ali' })).body;
  assert.ok(st.some((x) => x.status === 'rejected' && x.reason === 'خلص الحليب'));
  assert.equal((await ok('pos', 'GET', '/api/pos/qr-blocks')).length, 1);
  // زبون آخر من نفس الطاولة غير متأثر
  assert.equal((await call('guest', 'POST', '/api/qr/order', { t: t1, guestId: 'g-zahra', clientId: crypto.randomUUID(), lines: L1 })).status, 200);

  // رمز جديد: القديم يتوقف
  await ok('pos', 'POST', '/api/admin/qr-links/rotate', { tableId: 't1' });
  assert.equal((await guest('/api/qr/menu')).body.error, 'QR_UNKNOWN_TABLE');
  void db;
});

test('رمز السفري واسم الواي فاي: الاسم مطلوب، تذكرة مستقلة بلا طاولة، ومن خارج الشبكة تظهر معلومات فقط', async () => {
  const { call, ok } = await setup();
  await ok('pos', 'PUT', '/api/admin/settings', { features: { kds: true, openTickets: true, qr: true }, qrWifi: 'Zaytoon-Guests' });
  const links = await ok('pos', 'GET', '/api/admin/qr-links');
  const tw = links.find((l) => l.takeaway);
  assert.ok(tw && tw.tableName === 'سفري', 'رمز السفري أول القائمة');
  const info = (await call('g', 'GET', '/api/qr/info', null, { t: tw.token }, HOME)).body;
  assert.deepEqual(info, { shop: { name: 'مقهى الزيتون', logo: null }, table: { name: 'سفري', takeaway: true }, wifi: 'Zaytoon-Guests', enabled: true, onNetwork: false, orderFrom: 'network', canOrder: false }, 'من البيت: يتصفح بس ما يطلب');
  assert.equal((await call('g', 'GET', '/api/qr/menu', null, { t: tw.token }, HOME)).status, 200);
  assert.equal((await call('g', 'GET', '/api/qr/info', null, { t: tw.token })).body.onNetwork, true);

  const menu = (await call('g', 'GET', '/api/qr/menu', null, { t: tw.token })).body;
  assert.equal(menu.table.takeaway, true);
  const water = menu.items.find((i) => i.name === 'ماء');
  const send = (name) => call('g', 'POST', '/api/qr/order', { t: tw.token, guestId: 'g-1', clientId: crypto.randomUUID(), name, lines: [{ variantId: water.variants[0].id, qty: 2 }] });
  assert.equal((await send(null)).body.error, 'REQUIRED', 'السفري يحتاج اسم');
  const o = (await send('مصطفى')).body;
  await ok('pos', 'POST', `/api/pos/qr/${o.id}/accept`);
  const t = (await ok('pos', 'GET', '/api/tickets')).find((x) => x.name.startsWith('سفري'));
  assert.equal(t.name, 'سفري · مصطفى');
  assert.equal(t.tableId, undefined, 'بلا طاولة');
  assert.equal(t.diningOption, 'takeaway');
  const k = (await ok('pos', 'GET', '/api/kds')).find((x) => x.qr);
  assert.equal(k.diningOption, 'سفري');
  assert.equal(k.customerName, 'مصطفى');
});

test('الطلب المعلّق ينتهي بعد 3 ساعات: يخرج من صندوق الكاشير ومن الحدود، ولا يُقبل، ويراه الزبون منتهياً', async () => {
  const { db, call, ok } = await setup();
  await ok('pos', 'PUT', '/api/admin/settings', { features: { kds: true, openTickets: true, qr: true } });
  const t1 = (await ok('pos', 'GET', '/api/admin/qr-links')).find((l) => l.tableId === 't1').token;
  const water = (await call('g', 'GET', '/api/qr/menu', null, { t: t1 })).body.items.find((i) => i.name === 'ماء');
  const send = () => call('g', 'POST', '/api/qr/order', { t: t1, guestId: 'g-1', clientId: crypto.randomUUID(), lines: [{ variantId: water.variants[0].id, qty: 1 }] });
  const ids = [];
  for (let i = 0; i < 3; i++) ids.push((await send()).body.id);
  assert.equal((await send()).body.error, 'QR_TOO_MANY', '3 معلّقة للزبون');
  // مرّت 4 ساعات بلا قرار
  await db.collection('qr_orders').updateMany({}, { $set: { createdAt: new Date(Date.now() - 4 * 3600_000) } });
  assert.equal((await ok('pos', 'GET', '/api/pos/qr')).length, 0, 'صندوق الكاشير فارغ');
  const late = await call('pos', 'POST', `/api/pos/qr/${ids[0]}/accept`);
  assert.equal(late.body.error, 'QR_EXPIRED');
  const status = (await call('g', 'GET', '/api/qr/status', null, { t: t1, g: 'g-1' })).body;
  assert.ok(status.length >= 1 && status.every((o) => o.status === 'expired'), JSON.stringify(status.map((o) => o.status)));
  assert.equal((await send()).status, 200, 'الزبون يطلب من جديد');
  assert.equal((await ok('pos', 'GET', '/api/pos/qr')).length, 1);
});

test('الزبون يعدّل أو يلغي طلبه خلال أول دقيقة فقط وقبل القبول، والكاشير يتبلّغ ولا يقبل نسخة قديمة', async () => {
  const { db, call, ok } = await setup();
  await ok('pos', 'PUT', '/api/admin/settings', { features: { kds: true, openTickets: true, qr: true } });
  const t1 = (await ok('pos', 'GET', '/api/admin/qr-links')).find((l) => l.tableId === 't1').token;
  const items = (await call('g', 'GET', '/api/qr/menu', null, { t: t1 })).body.items;
  const water = items.find((i) => i.name === 'ماء').variants[0];
  const send = (g = 'g-1') => call('g', 'POST', '/api/qr/order', { t: t1, guestId: g, clientId: crypto.randomUUID(), lines: [{ variantId: water.id, qty: 1 }] });
  const edit = (body, g = 'g-1') => call('g', 'POST', '/api/qr/edit', { t: t1, guestId: g, clientId: crypto.randomUUID(), ...body });

  const o = (await send()).body;
  assert.equal(o.rev, 1);
  assert.ok(o.editLeftMs > 55_000 && o.editLeftMs <= 60_000, `مهلة التعديل ${o.editLeftMs}`);
  assert.equal(o.lastEditId, undefined);
  assert.equal((await edit({ orderId: o.id, lines: [{ variantId: water.id, qty: 2 }] }, 'g-other')).body.error, 'NOT_FOUND', 'جهاز ثاني ما يعدّل طلب غيره');
  const cid = crypto.randomUUID();
  const e1 = await call('g', 'POST', '/api/qr/edit', { t: t1, guestId: 'g-1', clientId: cid, orderId: o.id, note: 'بارد', lines: [{ variantId: water.id, qty: 3 }] });
  assert.equal(e1.status, 200, JSON.stringify(e1.body));
  assert.equal(e1.body.total, water.price * 3, 'يُسعَّر من الخادم');
  assert.equal(e1.body.rev, 2);
  assert.equal(e1.body.note, 'بارد');
  const again = await call('g', 'POST', '/api/qr/edit', { t: t1, guestId: 'g-1', clientId: cid, orderId: o.id, lines: [{ variantId: water.id, qty: 9 }] });
  assert.equal(again.body.rev, 2, 'نفس clientId ما يتكرر');

  // الكاشير شاف النسخة القديمة: ما يقبلها
  const inbox = await ok('pos', 'GET', '/api/pos/qr');
  assert.equal(inbox[0].rev, 2, 'الكاشير يشوف إنه معدّل');
  assert.equal((await call('pos', 'POST', `/api/pos/qr/${o.id}/accept`, { rev: 1 })).body.error, 'QR_CHANGED');
  await ok('pos', 'POST', `/api/pos/qr/${o.id}/accept`, { rev: 2 });
  const ticket = (await ok('pos', 'GET', '/api/tickets')).find((t) => t.tableId === 't1');
  assert.equal(ticket.lines[0].qty, 3, 'التذكرة بالطلب المعدّل');
  assert.equal((await edit({ orderId: o.id, lines: [{ variantId: water.id, qty: 1 }] })).body.error, 'QR_ALREADY_DECIDED', 'بعد القبول ما يتعدّل');

  // بعد الدقيقة: لا تعديل ولا إلغاء
  const o2 = (await send()).body;
  await db.collection('qr_orders').updateOne({ _id: o2.id }, { $set: { createdAt: new Date(Date.now() - 70_000) } });
  assert.equal((await edit({ orderId: o2.id, cancel: true })).body.error, 'QR_EDIT_CLOSED');
  assert.equal((await call('g', 'GET', '/api/qr/status', null, { t: t1, g: 'g-1' })).body.find((x) => x.id === o2.id).editLeftMs, 0);

  // الإلغاء: يطلع من الانتظار، الكاشير يشوفه ملغى ولا يقبله، والحدود تتحرر
  const o3 = (await send()).body;
  assert.equal((await edit({ orderId: o3.id, cancel: true })).body.status, 'cancelled');
  const box = await ok('pos', 'GET', '/api/pos/qr');
  assert.equal(box.find((x) => x.id === o3.id).status, 'cancelled', 'الكاشير يتبلّغ بالإلغاء');
  assert.equal(box.filter((x) => x.status === 'pending').length, 1);
  assert.equal((await call('pos', 'POST', `/api/pos/qr/${o3.id}/accept`, { rev: 1 })).body.error, 'QR_CANCELLED');
  assert.equal((await call('g', 'GET', '/api/qr/status', null, { t: t1, g: 'g-1' })).body.find((x) => x.id === o3.id).status, 'cancelled');
});

test('كل من يطلب من تلفونه يصير عميلاً: بالرقم أو بجهازه، بلا تكرار، والتذكرة والنقاط له، والمرفوض لا يُحفظ', async () => {
  const { db, call, ok } = await setup();
  await ok('pos', 'PUT', '/api/admin/settings', { features: { kds: true, openTickets: true, qr: true }, loyalty: { enabled: true, rateBp: 1000, welcomePoints: 500 } });
  const links = await ok('pos', 'GET', '/api/admin/qr-links');
  const t1 = links.find((l) => l.tableId === 't1').token;
  const tw = links.find((l) => l.takeaway).token;
  const menu = (await call('g', 'GET', '/api/qr/menu', null, { t: t1 })).body;
  assert.equal(menu.loyalty, true, 'الصفحة تعرف أن الرقم يجمع نقاطاً');
  const water = menu.items.find((i) => i.name === 'ماء').variants[0];
  const send = (t, guestId, extra = {}) => call('g', 'POST', '/api/qr/order', { t, guestId, clientId: crypto.randomUUID(), lines: [{ variantId: water.id, qty: 1 }], ...extra });
  const count = () => db.collection('customers').countDocuments({});
  const before = await count();

  assert.equal((await send(t1, 'g-noor', { phone: '123' })).body.error, 'INVALID_PHONE');
  // مرفوض: لا عميل
  const rej = (await send(t1, 'g-spam', { name: 'مزعج' })).body;
  await ok('pos', 'POST', `/api/pos/qr/${rej.id}/reject`, { reason: 'خطأ' });
  assert.equal(await count(), before, 'الطلب المرفوض لا يُنشئ عميلاً');

  // نور: اسم ورقم بالأرقام العربية → عميل جديد بنقاط الترحيب، والتذكرة باسمها
  const o1 = (await send(t1, 'g-noor', { name: 'نور', phone: '٠٧٧٠ ١٢٣ ٤٥٦٧' })).body;
  await ok('pos', 'POST', `/api/pos/qr/${o1.id}/accept`);
  const noor = await db.collection('customers').findOne({ phone: '07701234567' });
  assert.ok(noor, 'عميل بالرقم');
  assert.deepEqual([noor.name, noor.guestKey, noor.points, noor.source], ['نور', 'g-noor', 500, 'qr']);
  const ticket = (await ok('pos', 'GET', '/api/tickets')).find((t) => t.tableId === 't1');
  assert.equal(ticket.customerId, noor._id, 'التذكرة للعميل: نقاط الفاتورة له');
  // نفس الجهاز مرة ثانية بلا رقم → نفس العميل
  const o2 = (await send(t1, 'g-noor')).body;
  await ok('pos', 'POST', `/api/pos/qr/${o2.id}/accept`);
  assert.equal(await count(), before + 1, 'بلا تكرار');

  // زبون بلا رقم ولا اسم (سفري يحتاج اسم) → عميل بجهازه
  const o3 = (await send(tw, 'g-anon', { name: 'علي' })).body;
  await ok('pos', 'POST', `/api/pos/qr/${o3.id}/accept`);
  const ali = await db.collection('customers').findOne({ guestKey: 'g-anon' });
  assert.equal(ali.name, 'علي');
  assert.equal(ali.phone, null);
  // رجع بجهاز ثانٍ وكتب رقماً مسجلاً عند الكاشير → يرتبط بالعميل الموجود
  const old = await ok('pos', 'POST', '/api/customers', { name: 'حسين', phone: '07809998877' });
  const o4 = (await send(tw, 'g-new-phone', { name: 'حسين', phone: '07809998877' })).body;
  await ok('pos', 'POST', `/api/pos/qr/${o4.id}/accept`);
  const h = await db.collection('customers').findOne({ _id: old.id });
  assert.equal(h.guestKey, 'g-new-phone', 'الجهاز صار مربوطاً بالعميل المسجّل');
  const tk = (await ok('pos', 'GET', '/api/tickets')).find((t) => t.name === 'سفري · حسين');
  assert.equal(tk.customerId, old.id);

  // البيع: نقاط الفاتورة لنور
  await ok('pos', 'POST', '/api/shifts/open', { startingCash: 0 });
  const t = (await ok('pos', 'GET', '/api/tickets')).find((x) => x.tableId === 't1');
  // الكاشير دفع قبل ما يوصل اسم العميل لشاشته (بلا customerId): البيع يبقى للعميل من التذكرة وتنضاف نقاطه
  const sale = await ok('pos', 'POST', '/api/sales', { clientId: crypto.randomUUID(), diningOption: 'dine_in', ticketId: t.id, lines: t.lines, clientTotal: t.displayTotal, payments: [{ typeId: 'cash', amount: t.displayTotal }] });
  assert.equal(sale.receipt.customerId, noor._id);
  assert.ok(sale.receipt.pointsEarned > 0);
  assert.equal((await db.collection('customers').findOne({ _id: noor._id })).points, 500 + sale.receipt.pointsEarned);
});

test('ميلاد الزبون من صفحة الطلب: اختياري، يُحفظ بملفه عند القبول، ولا يغيّر ميلاداً مسجّلاً', async () => {
  const { db, call, ok } = await setup();
  await ok('pos', 'PUT', '/api/admin/settings', { features: { kds: true, openTickets: true, qr: true }, loyalty: { enabled: true, rateBp: 1000 } });
  const t1 = (await ok('pos', 'GET', '/api/admin/qr-links')).find((l) => l.tableId === 't1').token;
  const water = (await call('g', 'GET', '/api/qr/menu', null, { t: t1 })).body.items.find((i) => i.name === 'ماء').variants[0];
  // كل زبون بعد الأول على نفس الطاولة = حساب منفصل
  const send = (guestId, extra = {}) => call('g', 'POST', '/api/qr/order', { t: t1, guestId, clientId: crypto.randomUUID(), lines: [{ variantId: water.id, qty: 1 }], bill: 'separate', ...extra });

  for (const bad of ['13-01', '00-10', '04-32', '3-4']) assert.equal((await send('g-x', { birthday: bad })).body.error, 'INVALID_DATE', bad);
  assert.equal((await send('g-x', { birthday: '2026-03-14' })).status, 400, 'بالسنة مرفوض');
  // زبون جديد: الاسم والرقم والميلاد بملفه
  const o1 = (await send('g-sara', { name: 'سارة', phone: '07711112222', birthday: '03-14' })).body;
  await ok('pos', 'POST', `/api/pos/qr/${o1.id}/accept`);
  const sara = await db.collection('customers').findOne({ phone: '07711112222' });
  assert.deepEqual([sara.name, sara.birthday], ['سارة', '03-14']);
  // عميل مسجّل بلا ميلاد: يُضاف ميلاده
  const old = await ok('pos', 'POST', '/api/customers', { name: 'زيد', phone: '07733334444' });
  const o2 = (await send('g-zaid', { phone: '07733334444', birthday: '11-02' })).body;
  await ok('pos', 'POST', `/api/pos/qr/${o2.id}/accept`);
  assert.equal((await db.collection('customers').findOne({ _id: old.id })).birthday, '11-02');
  // ميلاد مسجّل لا يتغيّر من صفحة الطلب (حتى ما تتكرر هدية الميلاد)
  const o3 = (await send('g-sara', { birthday: '12-25' })).body;
  await ok('pos', 'POST', `/api/pos/qr/${o3.id}/accept`);
  assert.equal((await db.collection('customers').findOne({ _id: sara._id })).birthday, '03-14');
  // بلا ميلاد: عادي
  const o4 = (await send('g-anon')).body;
  await ok('pos', 'POST', `/api/pos/qr/${o4.id}/accept`);
  assert.equal((await db.collection('customers').findOne({ guestKey: 'g-anon' })).birthday, null);
});

test('من وين ينطلب (يحدده صاحب المقهى): المنيو و«بطاقتي» من أي مكان، والطلب من الواي فاي فقط إلا إذا انفتح للعامة', async () => {
  const { db, call, ok } = await setup();
  await ok('pos', 'PUT', '/api/admin/settings', { features: { kds: true, openTickets: true, qr: true }, loyalty: { enabled: true, rateBp: 1000 } });
  const t1 = (await ok('pos', 'GET', '/api/admin/qr-links')).find((l) => l.tableId === 't1').token;
  const water = (await call('g', 'GET', '/api/qr/menu', null, { t: t1 }, HOME)).body.items.find((i) => i.name === 'ماء').variants[0];
  const send = (ip, extra = {}) => call('g', 'POST', '/api/qr/order', { t: t1, guestId: 'g-home', clientId: crypto.randomUUID(), lines: [{ variantId: water.id, qty: 1 }], ...extra }, null, ip);

  // الافتراضي: من البيت يتصفح ويشوف طلباته وبطاقته، بس ما يرسل
  assert.equal((await send(HOME)).body.error, 'QR_NOT_ON_NETWORK');
  const fromCafe = (await send(CAFE, { phone: '07711112222', name: 'سارة' })).body;
  await ok('pos', 'POST', `/api/pos/qr/${fromCafe.id}/accept`);
  assert.equal((await call('g', 'GET', '/api/qr/status', null, { t: t1, g: 'g-home' }, HOME)).status, 200, 'حالة طلباته من أي مكان');
  const me = (await call('g', 'GET', '/api/qr/me', null, { t: t1, g: 'g-home' }, HOME)).body;
  assert.ok(me.card, '«بطاقتي» (نقاطه وعروضه) من برا المقهى');
  assert.equal((await call('g', 'POST', '/api/qr/edit', { t: t1, guestId: 'g-home', orderId: fromCafe.id, clientId: crypto.randomUUID(), cancel: true }, null, HOME)).body.error, 'QR_NOT_ON_NETWORK', 'التعديل مثل الإرسال');
  assert.equal((await ok('pos', 'GET', '/api/admin/settings')).qrOrderFrom ?? 'network', 'network');

  // صاحب المقهى يفتح الطلب للعامة: يرسل من البيت، والكاشير يشوفه معلّم
  await ok('pos', 'PUT', '/api/admin/settings', { qrOrderFrom: 'anywhere' });
  const info = (await call('g', 'GET', '/api/qr/info', null, { t: t1 }, HOME)).body;
  assert.deepEqual([info.onNetwork, info.orderFrom, info.canOrder], [false, 'anywhere', true]);
  const o = (await send(HOME)).body;
  assert.equal(o.status, 'pending');
  const pend = (await ok('pos', 'GET', '/api/pos/qr')).find((x) => x.id === o.id) ?? (await ok('pos', 'GET', '/api/pos/qr')).orders?.find((x) => x.id === o.id);
  assert.equal(pend.offNetwork, true, 'الكاشير يعرف إنه من برا المقهى');
  assert.equal((await db.collection('qr_orders').findOne({ _id: fromCafe.id })).offNetwork, undefined, 'طلب من داخل المقهى بلا علامة');
  // كلمة سر الواي فاي: تطلع للزبون بس إذا صاحب المقهى اختار، وبس وهو برا الشبكة
  await ok('pos', 'PUT', '/api/admin/settings', { qrWifi: 'Zaytoon-Guests', qrWifiPass: 'qahwa 2026!' });
  assert.equal((await call('g', 'GET', '/api/qr/info', null, { t: t1 }, HOME)).body.wifiPass, undefined, 'الافتراضي: بس «اتصل بالشبكة»');
  await ok('pos', 'PUT', '/api/admin/settings', { qrWifiShowPass: true });
  assert.equal((await call('g', 'GET', '/api/qr/info', null, { t: t1 }, HOME)).body.wifiPass, 'qahwa 2026!', 'كما هي بالمسافات');
  assert.equal((await call('g', 'GET', '/api/qr/info', null, { t: t1 }, CAFE)).body.wifiPass, undefined, 'المتصل ما يحتاجها');
  assert.equal((await call('pos', 'PUT', '/api/admin/settings', { qrWifiPass: 'x'.repeat(64) })).body.error, 'INVALID_TEXT');
  await ok('pos', 'PUT', '/api/admin/settings', { qrWifiShowPass: false });
  assert.equal((await call('g', 'GET', '/api/qr/info', null, { t: t1 }, HOME)).body.wifiPass, undefined);
  // ويرجّعها: الواي فاي فقط
  await ok('pos', 'PUT', '/api/admin/settings', { qrOrderFrom: 'network' });
  assert.equal((await send(HOME)).body.error, 'QR_NOT_ON_NETWORK');
  assert.equal((await ok('pos', 'PUT', '/api/admin/settings', { qrOrderFrom: 'evil' })).qrOrderFrom ?? 'network', 'network', 'قيمة غريبة = الواي فاي فقط');
});

test('«وين قاعد؟»: الزبون يبدّل طاولته أو سفري من نفس الرابط، وطلباته تتبعه', async () => {
  const { call, ok } = await setup();
  await ok('pos', 'PUT', '/api/admin/settings', { features: { kds: true, openTickets: true, qr: true } });
  const links = await ok('pos', 'GET', '/api/admin/qr-links');
  const t1 = links.find((l) => l.tableId === 't1').token;
  const places = (await call('g', 'GET', '/api/qr/places', null, { t: t1 }, HOME)).body;
  assert.deepEqual(places.map((p) => [p.name, p.takeaway, p.current]), links.map((l) => [l.tableName, l.takeaway, l.tableId === 't1']), 'سفري والطاولات، والحالية معلّمة (من أي مكان)');
  assert.ok(places.every((p) => /^[A-Za-z0-9_-]{16,64}$/.test(p.token)));
  assert.equal((await call('g', 'GET', '/api/qr/places', null, { t: 'z'.repeat(36) })).body.error, 'QR_UNKNOWN_TABLE');

  const water = (await call('g', 'GET', '/api/qr/menu', null, { t: t1 })).body.items.find((i) => i.name === 'ماء').variants[0];
  const o = (await call('g', 'POST', '/api/qr/order', { t: t1, guestId: 'g-move', clientId: crypto.randomUUID(), lines: [{ variantId: water.id, qty: 1 }] }, null, CAFE)).body;
  const away = places.find((p) => p.takeaway).token;
  // بدّل لسفري: طلبه الأول باقي ظاهر ويگدر يعدّله، وطلب السفري يطلب اسم
  const mine = (await call('g', 'GET', '/api/qr/status', null, { t: away, g: 'g-move' }, CAFE)).body;
  assert.deepEqual(mine.map((x) => x.id), [o.id]);
  assert.equal((await call('g', 'POST', '/api/qr/edit', { t: away, guestId: 'g-move', orderId: o.id, clientId: crypto.randomUUID(), cancel: true }, null, CAFE)).status, 200);
  assert.equal((await call('g', 'POST', '/api/qr/order', { t: away, guestId: 'g-move', clientId: crypto.randomUUID(), lines: [{ variantId: water.id, qty: 1 }] }, null, CAFE)).body.error, 'REQUIRED');
  const o2 = (await call('g', 'POST', '/api/qr/order', { t: away, guestId: 'g-move', clientId: crypto.randomUUID(), name: 'زيد', lines: [{ variantId: water.id, qty: 1 }] }, null, CAFE)).body;
  assert.equal(o2.tableName, 'سفري');
  // جهاز ثاني ما يشوف ولا يعدّل طلبات غيره
  assert.deepEqual((await call('x', 'GET', '/api/qr/status', null, { t: t1, g: 'g-other' }, CAFE)).body, []);
  assert.equal((await call('x', 'POST', '/api/qr/edit', { t: t1, guestId: 'g-other', orderId: o2.id, clientId: crypto.randomUUID(), cancel: true }, null, CAFE)).status, 404);
});

test('تطبيق المقهى على الشاشة الرئيسية: دليل باسم المقهى يفتح المنيو، وأيقونة شعاره (أو أول حرف)', async () => {
  const { call, ok } = await setup();
  await ok('pos', 'PUT', '/api/admin/settings', { features: { kds: true, openTickets: true, qr: true } });
  const t1 = (await ok('pos', 'GET', '/api/admin/qr-links')).find((l) => l.tableId === 't1').token;
  const m = await call('g', 'GET', '/api/app/manifest', null, { k: 'q', t: t1 }, HOME);
  assert.equal(m.status, 200);
  assert.match(m.raw.type, /^application\/manifest\+json/);
  const man = JSON.parse(m.raw.body);
  assert.deepEqual([man.name, man.start_url, man.display, man.scope], ['مقهى الزيتون', `/?mcq=${t1}`, 'standalone', '/'], 'يفتح على منيو هذي الطاولة');
  assert.equal(man.icons.length, 1, 'بلا شعار: أيقونة SVG بأول حرف');
  const svg = (await call('g', 'GET', '/api/app/icon', null, { k: 'q', t: t1, f: 'svg' })).raw;
  assert.ok(svg.type === 'image/svg+xml' && svg.body.includes('>م</text>'));
  assert.equal((await call('g', 'GET', '/api/app/icon', null, { k: 'q', t: t1, f: 'img' })).status, 404);
  // بشعار المقهى
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await ok('pos', 'PUT', '/api/admin/settings', { logo: { src: `data:image/png;base64,${png.toString('base64')}` } });
  const man2 = JSON.parse((await call('g', 'GET', '/api/app/manifest', null, { k: 'q', t: t1 })).raw.body);
  assert.deepEqual(man2.icons.map((i) => i.type), ['image/svg+xml', 'image/png']);
  const img = (await call('g', 'GET', '/api/app/icon', null, { k: 'q', t: t1, f: 'img' })).raw;
  assert.ok(img.type === 'image/png' && Buffer.compare(img.body, png) === 0, 'نفس الشعار');
  assert.ok((await call('g', 'GET', '/api/app/icon', null, { k: 'q', t: t1, f: 'svg' })).raw.body.includes('data:image/png;base64,'));
  // رموز غلط
  for (const q of [{ k: 'q', t: 'x'.repeat(36) }, { k: 'z', t: t1 }, { k: 'q', t: '../../x' }, { k: 'c', t: t1 }]) assert.equal((await call('g', 'GET', '/api/app/manifest', null, q)).status, 404, JSON.stringify(q));
});

test('طاولة عليها حساب مفتوح لغيره: الزبون يأكد، وطلبه حساب منفصل دائماً، وطلباته الجاية لنفس حسابه', async () => {
  const { db, call, ok } = await setup();
  await ok('pos', 'PUT', '/api/admin/settings', { features: { kds: true, openTickets: true, qr: true } });
  const t1 = (await ok('pos', 'GET', '/api/admin/qr-links')).find((l) => l.tableId === 't1').token;
  const water = (await call('g', 'GET', '/api/qr/menu', null, { t: t1 })).body.items.find((i) => i.name === 'ماء').variants[0];
  const send = (g, extra = {}) => call(g, 'POST', '/api/qr/order', { t: t1, guestId: g, clientId: crypto.randomUUID(), lines: [{ variantId: water.id, qty: 1 }], ...extra }, null, CAFE);
  const accept = async (id) => ok('pos', 'POST', `/api/pos/qr/${id}/accept`);

  // الزبون الأول يفتح حساب الطاولة
  const a1 = (await send('g-first', { name: 'علي' })).body;
  await accept(a1.id);
  const tableTicket = await db.collection('tickets').findOne({ tableId: 't1' });
  assert.ok(tableTicket);
  // هو نفسه: طاولته مو «مشغولة» عليه، وطلبه الثاني ينضاف بلا سؤال
  assert.equal((await call('g-first', 'GET', '/api/qr/places', null, { t: t1, g: 'g-first' })).body.find((p) => p.current).busy, undefined);
  await accept((await send('g-first')).body.id);
  assert.equal((await db.collection('tickets').findOne({ _id: tableTicket._id })).lines.length, 2);

  // زبون ثاني: الطاولة مشغولة عليه، والإرسال بلا تأكيد يُرفض
  assert.equal((await call('g2', 'GET', '/api/qr/places', null, { t: t1, g: 'g-second' })).body.find((p) => p.current).busy, true);
  const no = await send('g-second', { name: 'زيد' });
  assert.deepEqual([no.status, no.body.error, no.body.detail], [409, 'QR_TABLE_BUSY', 'طاولة 1']);
  // أكّد: حساب منفصل
  const s1 = (await send('g-second', { name: 'زيد', bill: 'separate' })).body;
  const pend = await ok('pos', 'GET', '/api/pos/qr');
  assert.equal((Array.isArray(pend) ? pend : pend.orders).find((x) => x.id === s1.id).separate, true, 'الكاشير يشوف «حساب منفصل»');
  await accept(s1.id);
  const sep = await db.collection('tickets').findOne({ qrGuest: 'g-second' });
  assert.ok(sep && sep._id !== tableTicket._id);
  assert.deepEqual([sep.name, sep.tableId ?? null, sep.lines.length], ['طاولة 1 · زيد', null, 1]);
  assert.equal((await db.collection('tickets').findOne({ _id: tableTicket._id })).lines.length, 2, 'حساب الأول ما تغيّر');
  // طلبه الثاني: لحسابه المنفصل بلا سؤال
  await accept((await send('g-second')).body.id);
  assert.equal((await db.collection('tickets').findOne({ _id: sep._id })).lines.length, 2);
  assert.equal((await call('g2', 'GET', '/api/qr/places', null, { t: t1, g: 'g-second' })).body.find((p) => p.current).busy, undefined);

  // لا يوجد «ضيفه على حسابهم»: أي قيمة غير separate تُرفض، وحساب الطاولة ما يتغيّر
  assert.equal((await send('g-third', { bill: 'join' })).body.error, 'QR_TABLE_BUSY');
  assert.equal((await db.collection('tickets').findOne({ _id: tableTicket._id })).lines.length, 2);
  assert.equal((await send('g-fourth', { bill: 'weird' })).body.error, 'QR_TABLE_BUSY');
});
