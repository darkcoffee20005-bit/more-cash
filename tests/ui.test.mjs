// اختبار الواجهة بلا متصفح: الإجراءات الحقيقية (نفس ما تطلقه النقرات) + الخادم الحقيقي في الذاكرة،
// ورسم كل شاشة ونافذة إلى HTML للتأكد من خلوها من الأخطاء والقيم الفارغة.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoBackend, DEMO_PINS } from '../demo/backend.js';

globalThis.location = { hash: '' };
globalThis.history = { replaceState: (_s, _t, url) => { location.hash = url; } };
const { views, navigate } = await import('../public/js/app.js');
const { state, runAction } = await import('../public/js/ui.js');

const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/[⁦⁩]/g, '').replace(/\s+/g, ' ');
const screen = () => views.app(state) + (state.modal ? views.modal(state) : '');
const clean = (html, where) => {
  assert.doesNotMatch(html, /undefined|NaN|\[object Object\]|null د\.ع/, `قيم فارغة في ${where}`);
};
const el = (dataset = {}, extra = {}) => ({ dataset, value: '', checked: false, ...extra });
async function go(hash) { location.hash = hash; await navigate(); }
async function login(pin) {
  state.view = { pin: '' };
  for (const k of pin) await runAction('pin-key', el({ k }));
  if (pin.length < 6) await runAction('pin-submit');
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(state.employee, `الدخول بالرمز ${pin}`);
}

const { backend } = await createDemoBackend();
globalThis.MORECASH_BACKEND = backend;
state.ready = true;

test('الصفحة الرئيسية، إنشاء حساب مقهى جديد، ثم الدخول للمقهى التجريبي', async () => {
  let html = screen();
  assert.match(text(html), /بنظام واحد/);
  assert.match(html, /href="#\/signup"/);
  clean(html, 'الرئيسية');
  for (const part of ['كوب لاتيه واحد', 'يوم كامل بمقهاك', 'كل شي متصل بنظام واحد', 'واشترك لما تحتاج أكثر', '50,000', 'كل اللي تحتاج تعرفه']) assert.match(text(html), new RegExp(part));
  assert.equal(html.match(/جرّب مجاناً/g).length, 1, 'قرار المالك 2026-12-17: «جرّب مجاناً» على الباقة الأولى فقط');
  await go('#/book'); html = screen(); clean(html, 'احجز عرضك'); assert.match(html, /data-form="st-lead"/);
  await go('#/login'); html = screen(); clean(html, 'الدخول'); assert.match(text(html), /تسجيل الدخول/);
  await go('#/signup'); html = screen(); clean(html, 'إنشاء حساب'); assert.match(text(html), /إنشاء الحساب وفتح المقهى/);

  await runAction('signup', el(), {}, { shopName: 'قهوة دجلة', ownerName: 'زهراء', email: 'zahraa@dijla.iq', password: 'dijla-coffee-1', password2: 'dijla-coffee-1', pin: '4826', pin2: '4826', seed: true });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(state.shop.name, 'قهوة دجلة');
  assert.equal(state.employee.name, 'زهراء');
  assert.ok(state.catalog.items.length > 10, 'قائمة جاهزة للمقهى الجديد');
  await go('#/admin/settings');
  html = screen(); clean(html, 'إعدادات المالك');
  assert.match(text(html), /حساب المقهى/);
  assert.match(text(html), /zahraa@dijla\.iq/);

  await runAction('leave-ask');
  assert.equal(state.modal.type, 'leave-device');
  clean(screen(), 'نافذة الخروج');
  await runAction('leave-confirm');
  assert.equal(state.shop, null);
  assert.match(text(screen()), /بنظام واحد/);

  await runAction('demo-enter');
  assert.equal(state.shop.name, 'مقهى مور');
  assert.equal(state.employee, null);
});

test('النسخة التجريبية لا تنشئ حسابات تضيع: التسجيل يوجّه للموقع الحقيقي', async () => {
  const shop = state.shop;
  globalThis.MORECASH_DEMO_PAGE = true;
  Object.assign(state, { shop: null, authPage: 'signup' });
  const html = screen();
  assert.match(text(html), /نسخة تجريبية/);
  assert.match(html, /href="https:\/\/more-cashpro\.vercel\.app\/#\/signup"/);
  assert.doesNotMatch(html, /data-form="signup"/, 'لا نموذج تسجيل في التجربة');
  state.authPage = '';
  assert.doesNotMatch(screen(), /href="#\/signup"/, 'روابط الصفحة الرئيسية تذهب للموقع الحقيقي');
  Object.assign(state, { shop, authPage: '' });
  delete globalThis.MORECASH_DEMO_PAGE;
});

test('شاشة الرمز ثم الكاشير: طلب بإضافات وخصم وعميل ودفع مقسّم', async () => {
  let html = screen();
  assert.match(text(html), /أدخل رمزك/);
  clean(html, 'الدخول');

  await login(DEMO_PINS.cashier);
  assert.equal(state.employee.role, 'cashier');
  await go('#/pos');
  html = screen();
  clean(html, 'البيع');
  assert.match(text(html), /قهوة ساخنة/);
  assert.doesNotMatch(html, /href="#\/admin"/, 'الكاشير لا يرى الإدارة');
  // تنبيه المخزون المنخفض ظاهر للكاشير (بلا رابط للمخزون)، ويُخفى حتى تتغير القائمة
  assert.ok(state.catalog.lowStock.length > 0, 'بيانات التجربة فيها مواد منخفضة');
  assert.match(html, /class="low-banner/);
  assert.doesNotMatch(html, /href="#\/admin\/inventory"/);
  await runAction('low-dismiss');
  assert.doesNotMatch(screen(), /class="low-banner/);
  assert.match(screen(), /class="splitter"/, 'مقبض تغيير حجم نافذة الطلب');
  await runAction('ticket-toggle');
  assert.match(screen(), /class="ticket-fab"/, 'إخفاء نافذة الطلب يُظهر زر إعادتها');
  assert.match(screen(), /class="pos ticket-hidden/);
  await runAction('ticket-toggle');
  assert.doesNotMatch(screen(), /class="ticket-fab"/);

  const latte = state.catalog.items.find((i) => i.name === 'لاتيه');
  // النقر على الصنف يضيفه بالشكل القياسي مباشرة، والتفاصيل بالضغط على سطره
  await runAction('pos-item', el({ id: latte.id }));
  assert.equal(state.modal, null, 'لا نافذة عند اختيار الصنف');
  assert.equal(state.pos.cart.lines.length, 1);
  assert.equal(state.pos.cart.lines[0].variantId, latte.variants[0].id, 'الحجم القياسي');
  assert.equal(state.pos.cart.lines[0].modifiers.length, 1, 'الحليب الإلزامي مختار تلقائياً');
  await runAction('pos-line', el({ key: state.pos.cart.lines[0].key }));
  assert.equal(state.modal.type, 'item');
  assert.equal(state.modal.options.length, 1, 'الحليب الإلزامي مختار مسبقاً');
  html = screen(); clean(html, 'نافذة الصنف');
  assert.match(text(html), /نوع الحليب/);
  const milk = state.catalog.modifiers.find((m) => m.name === 'نوع الحليب');
  const oat = milk.options.find((o) => o.name === 'حليب شوفان');
  const extras = state.catalog.modifiers.find((m) => m.name === 'إضافات');
  await runAction('item-variant', el({ id: latte.variants[1].id }));
  await runAction('item-option', el({ group: milk.id, id: oat.id }));
  await runAction('item-option', el({ group: extras.id, id: extras.options[0].id }));
  await runAction('item-qty', el({ d: '1' }));
  assert.equal(state.modal.options.length, 2, 'الحليب الواحد استُبدل لا أُضيف');
  await runAction('item-save');
  assert.equal(state.pos.cart.lines.length, 1, 'التعديل يستبدل السطر نفسه');
  const water = state.catalog.items.find((i) => i.name === 'ماء');
  await runAction('pos-item', el({ id: water.id }));
  await runAction('pos-item', el({ id: water.id }));
  assert.equal(state.pos.cart.lines.length, 2, 'الماء المكرر دُمج');
  // سطر لحجم لم يعد في القائمة (تذكرة قديمة مثلاً): نافذة حذف بدل تجمّد الشاشة
  state.pos.cart.lines.push({ ...state.pos.cart.lines[1], key: 'ghost', variantId: 'no-such-variant', qty: 1 });
  await runAction('pos-line', el({ key: 'ghost' }));
  assert.equal(state.modal.type, 'line-missing');
  clean(screen(), 'سطر محذوف من القائمة');
  await runAction('line-remove');
  assert.equal(state.pos.cart.lines.length, 2);
  html = screen(); clean(html, 'التذكرة');
  // 2 × (6000 + 1000 + 750) + 2 × 500 = 16,500
  assert.match(text(html), /دفع 16,500 د\.ع/);

  const morning = state.catalog.discounts.find((d) => d.name === 'عرض الصباح');
  await runAction('pos-discounts');
  html = screen(); clean(html, 'الخصومات');
  assert.doesNotMatch(text(html), /خصم الموظفين/, 'الخصم المقيد مخفي عن الكاشير');
  await runAction('ticket-discount', el({ id: morning.id }));
  await runAction('close-modal');
  assert.match(text(screen()), /دفع 14,850 د\.ع/);

  await runAction('pos-customer');
  await runAction('customer-search', el({}, { value: 'علي' }));
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(state.modal.results.length, 1);
  await runAction('customer-pick', el({ id: state.modal.results[0].id }));
  assert.equal(state.pos.cart.customer.name, 'علي حسن');

  await runAction('pos-charge');
  html = screen(); clean(html, 'الدفع');
  // المستويات الافتراضية زيادة نقاط فقط: لا خصم مستوى إلا إذا اختاره صاحب المقهى
  assert.doesNotMatch(text(screen()), /خصم فضي/);
  assert.equal(state.modal.total, 14850);
  await runAction('pay-type', el({ id: 'qi' }));
  await runAction('pay-amount', el({}, { value: '4850' }));
  await runAction('pay-add');
  assert.equal(state.modal.payments.length, 1);
  await runAction('pay-type', el({ id: 'cash' }));
  assert.doesNotMatch(screen(), /المستلم من العميل|data-action="pay-bill"/, 'لا قسم للمستلم: التأكيد مباشرة');
  html = screen(); clean(html, 'الدفع المقسّم');
  assert.match(text(html), /المتبقي 10,000 د\.ع/);
  await runAction('pay-confirm');
  assert.equal(state.modal.stage, 'done');
  html = screen(); clean(html, 'تم الدفع');
  assert.match(text(html), /تم الدفع · إيصال #\d+/);
  assert.equal(state.pos.cart.lines.length, 0);
  await runAction('pay-print');
  assert.equal(state.modal.type, 'receipt-preview', 'المعاينة بدل نافذة الطباعة في النسخة التجريبية');
  clean(screen(), 'معاينة الإيصال');
  assert.match(text(screen()), /علي حسن/);
});

test('التذاكر المفتوحة، التحضير، الوردية، العملاء، الإيصالات', async () => {
  await runAction('close-modal');
  await runAction('pos-tickets');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(state.modal.list.length, 2);
  clean(screen(), 'التذاكر');
  await runAction('ticket-open', el({ id: state.modal.list[0].id }));
  assert.ok(state.pos.cart.ticket);
  assert.ok(state.pos.cart.lines.length > 0);
  await runAction('pos-save');
  assert.equal(state.pos.cart.lines.length, 0, 'التحديث يحفظ ويفرغ السلة');

  await go('#/kds');
  let html = screen(); clean(html, 'التحضير');
  const first = state.view.kds[0];
  await runAction('kds-advance', el({ id: first.id, from: first.prep.status }));

  await go('#/shift');
  html = screen(); clean(html, 'الوردية');
  assert.match(text(html), /النقد المتوقع في الدرج/);

  await go('#/customers');
  html = screen(); clean(html, 'العملاء');
  assert.match(text(html), /نور الهدى/);
  assert.doesNotMatch(text(html), /إعدادات الولاء/, 'الكاشير لا يعدّل الولاء');

  await go('#/receipts');
  html = screen(); clean(html, 'الإيصالات');
  const sale = state.view.receipts.list.find((r) => r.type === 'sale');
  await runAction('receipt-open', el({ id: sale.id }));
  await new Promise((r) => setTimeout(r, 0));
  html = screen(); clean(html, 'تفاصيل الإيصال');
  assert.doesNotMatch(html, /data-action="refund-start"/, 'الكاشير لا يرى زر الاسترجاع');
});

test('المدير: استرجاع جزئي، إغلاق وردية، ولوحة الإدارة بكل أقسامها', async () => {
  await runAction('lock');
  assert.equal(state.employee, null);
  await login(DEMO_PINS.owner);
  await go('#/receipts');
  const sale = state.view.receipts.list.find((r) => r.type === 'sale' && r.itemsCount > 1);
  await runAction('receipt-open', el({ id: sale.id }));
  await new Promise((r) => setTimeout(r, 0));
  await runAction('refund-start');
  await runAction('refund-qty', el({ i: '0', d: '1' }));
  clean(screen(), 'نافذة الاسترجاع');
  await runAction('refund-submit', el(), {}, { reason: 'بارد', paymentTypeId: 'cash', restock: false });
  assert.equal(state.modal, null);
  assert.equal(state.view.receipts.detail.refunds.length, 1);

  for (const sub of ['dashboard', 'daily', 'reports', 'expenses', 'shifts', 'audit', 'branches', 'items', 'categories', 'modifiers', 'discounts', 'inventory', 'employees', 'settings']) {
    await go(`#/admin/${sub}`);
    const html = screen();
    clean(html, `الإدارة/${sub}`);
    assert.ok(html.length > 1500, `قسم ${sub} مرسوم`);
  }
  // الفروع: التقرير المجمّع يعرض الفرع الحالي، وإنشاء فرع بنسخة من القائمة
  await go('#/admin/branches');
  assert.equal(state.view.admin.branchReport.rows.length, 1);
  assert.ok(state.view.admin.branchReport.rows[0].current);
  await runAction('branch-new');
  clean(screen(), 'نافذة الفرع الجديد');
  await runAction('branch-create', el(), {}, { name: 'فرع الكرادة', pin: '٣٦٩٢', pin2: '3692' });
  assert.equal(state.view.admin.branches.length, 2);
  assert.equal(state.view.admin.branchReport.rows.length, 2);
  clean(screen(), 'الفروع بعد الإنشاء');

  // مصروف جديد يظهر في القائمة ويُطرح في التقرير اليومي
  await go('#/admin/expenses');
  await runAction('exp-new');
  clean(screen(), 'نافذة المصروف');
  await runAction('exp-cat', el({ k: 'utilities' }));
  await runAction('exp-save', el(), {}, { amount: '25000', note: 'كهرباء', date: '' });
  assert.equal(state.view.admin.expenses.rows[0].categoryName, 'كهرباء وماء');
  assert.ok(state.view.admin.expenses.total >= 25000);

  // التقرير اليومي: مبيعات اليوم + الموارد المصروفة، معاينة الطباعة، والمشاركة (نسخ عند غياب navigator.share)
  await go('#/admin/daily');
  const daily = state.view.admin.daily;
  assert.ok(daily.summary.salesCount > 0, 'مبيعات اليوم في التقرير');
  assert.ok(daily.consumption.some((c) => c.ingredient && c.used > 0), 'موارد مصروفة من الوصفات');
  assert.match(text(screen()), /الموارد المصروفة اليوم/);
  assert.equal(daily.summary.netProfit, daily.summary.profit - daily.summary.expenses - daily.summary.stockLoss, 'صافي الربح بعد المصروفات ونقص المخزون');
  assert.match(text(screen()), /صافي الربح/);
  await runAction('daily-print');
  assert.equal(state.modal.type, 'receipt-preview');
  assert.match(text(screen()), /التقرير اليومي/);
  await runAction('close-modal');
  let copied = '';
  const nav = globalThis.navigator;
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async (t) => { copied = t; } } }, configurable: true });
  await runAction('daily-share');
  Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true });
  assert.match(copied, /صافي المبيعات/);
  assert.match(copied, /الموارد المصروفة/);

  await go('#/admin/reports');
  for (const k of ['items', 'categories', 'employees', 'payments', 'modifiers', 'discounts', 'dining', 'days']) {
    await runAction('report-tab', el({ k }));
    clean(screen(), `تقرير ${k}`);
  }
  await runAction('report-preset', el({ k: 'week' }));
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(state.view.admin.report.summary.salesCount > 100, 'تقرير الأسبوع يحوي بيانات');
  const s = state.view.admin.report.summary;
  assert.equal(s.gross - s.refunds - s.discounts, s.net, 'معادلة صافي المبيعات');

  // تحرير صنف وإضافة مكون للوصفة
  await go('#/admin/items');
  const latte = state.view.admin.items.find((i) => i.name === 'لاتيه');
  await runAction('item-edit', el({ id: latte.id }));
  clean(screen(), 'محرر الصنف');
  assert.match(text(screen()), /الكميات التقريبية لكل وحدة مباعة/);
  await runAction('v-field', el({ i: '0', k: 'price' }, { value: '5250' }));
  await runAction('item-submit');
  assert.equal(state.modal, null);
  assert.equal(state.view.admin.items.find((i) => i.name === 'لاتيه').variants[0].price, 5250);

  // استلام مخزون
  await go('#/admin/inventory');
  const milk = state.view.admin.inventory.rows.find((r) => r.name === 'حليب كامل');
  await runAction('inv-adjust', el({ id: milk.variantId }));
  clean(screen(), 'تعديل المخزون');
  await runAction('inv-adjust-submit', el(), {}, { qty: '6000', cost: '2.75', note: 'المورد' });
  assert.equal(state.view.admin.inventory.rows.find((r) => r.name === 'حليب كامل').stock, milk.stock + 6000);
  assert.match(screen(), /class="alert-low"/, 'تنبيه واضح بالمواد تحت الحد');

  // استلام مشتريات متعددة يدوياً مع مراجعة قبل التأكيد
  await runAction('rcv-open');
  assert.equal(state.modal.type, 'receive');
  const bean = state.view.admin.stockItems.find((x) => x.name === 'بن إسبريسو');
  const cups = state.view.admin.stockItems.find((x) => x.name === 'كوب 8 أونصة');
  assert.match(screen(), /data-action="rcv-submit" disabled/, 'سطر فارغ يمنع التأكيد');
  await runAction('rcv-field', el({ i: '0', k: 'variantId' }, { value: bean.id }));
  await runAction('rcv-field', el({ i: '0', k: 'qty' }, { value: '١٠٠٠' }));
  await runAction('rcv-field', el({ i: '0', k: 'total' }, { value: '40000' }));
  await runAction('rcv-add');
  await runAction('rcv-field', el({ i: '1', k: 'variantId' }, { value: cups.id }));
  await runAction('rcv-field', el({ i: '1', k: 'qty' }, { value: '200' }));
  let rcv = screen(); clean(rcv, 'استلام المشتريات');
  assert.match(text(rcv), /التكلفة: 40 د\.ع لكل غ/);
  assert.match(text(rcv), /تأكيد وإضافة للمخزون \(2\)/);
  const beanBefore = state.view.admin.inventory.rows.find((r) => r.variantId === bean.id).stock;
  await runAction('rcv-submit');
  assert.equal(state.modal, null);
  assert.equal(state.view.admin.inventory.rows.find((r) => r.variantId === bean.id).stock, beanBefore + 1000);

  // الإعدادات: تفعيل ضريبة مضافة 10% ثم إعادتها
  await go('#/admin/settings');
  const st = state.view.admin.settings;
  const form = { name: st.name, address: '', phone: '', reportPhone: '0770 123 4567', header: '', footer: 'شكراً', showCustomer: true, taxMode: 'added', taxRate: '10', taxName: 'ضريبة',
    loyaltyEnabled: true, loyaltyRate: '5', cashVarianceAlert: '1000', dining: 'محلي، سفري', kds: true, openTickets: true };
  st.paymentTypes.forEach((p, i) => { form[`pt_name_${i}`] = p.name; form[`pt_kind_${i}`] = p.kind; form[`pt_active_${i}`] = p.active; });
  await runAction('settings-save', el(), {}, form);
  assert.equal(state.settings.tax.rateBp, 1000);
  assert.equal(state.settings.reportPhone, '9647701234567', 'رقم واتساب بصيغة دولية');
  assert.equal(state.settings.diningOptions.length, 2);

  // إعدادات الولاء من صفحة العملاء (انتقلت من الإعدادات العامة)
  await go('#/customers');
  assert.match(text(screen()), /إعدادات الولاء/);
  await runAction('loyalty-edit');
  clean(screen(), 'نافذة الولاء');
  await runAction('loyalty-save', el(), {}, { enabled: true, rate: '5', welcome: '100', away: '21', tier_name_0: 'فضي', tier_min_0: '150,000', tier_kind_0: 'points', tier_val_0: '25', tier_name_1: 'ذهبي', tier_min_1: '500,000', tier_kind_1: 'discount', tier_val_1: '5' });
  assert.equal(state.modal, null);
  assert.equal(state.settings.loyalty.rateBp, 500);
  assert.equal(state.settings.loyalty.welcomePoints, 100);
  assert.equal(state.settings.loyalty.awayDays, 21);
  // صاحب المقهى يختار ميزة كل مستوى: الفضي زيادة نقاط، والذهبي خصم فاتورة
  assert.deepEqual(state.settings.loyalty.tiers.map((t) => [t.name, t.minSpent, t.bonusBp, t.discountBp]), [['فضي', 150000, 2500, 0], ['ذهبي', 500000, 0, 500]]);
  assert.match(text(screen()), /برنامج النقاط مفعّل/);

  // إغلاق الوردية
  await go('#/shift');
  const expected = state.view.shift.live.expectedCash;
  await runAction('shift-close', el(), {}, { actualCash: String(expected), note: '' });
  assert.equal(state.shift, null);
  assert.equal(state.modal.type, 'shift-report', 'تقرير الوردية جاهز للإرسال بعد الإغلاق');
  const report = screen();
  clean(report, 'تقرير الوردية');
  assert.match(report, /href="https:\/\/wa\.me\/9647701234567\?text=/);
  assert.match(decodeURIComponent(report.match(/text=([^"]+)/)[1]), /صافي المبيعات/);
  await runAction('shift-report-close');
  await go('#/pos');
  assert.match(text(screen()), /فتح وردية جديدة/);
  clean(screen(), 'بوابة الوردية');
});

test('فاتورة وحدة بكل المزايا: كوبون + محفظة + ملف الزبون من شاشة البيع', async () => {
  await runAction('open-shift', el(), {}, { startingCash: '50,000' });
  assert.ok(state.shift?.id);
  // كوبون من الإدارة
  await go('#/admin/discounts');
  assert.match(text(screen()), /الكوبونات/);
  await runAction('coupon-new');
  clean(screen(), 'نافذة الكوبون');
  await runAction('coupon-save', el(), {}, { code: 'hala10', name: '', type: 'percent', value: '10', minTotal: '', maxUses: '', expiresAt: '', oncePerCustomer: false });
  assert.deepEqual(state.view.admin.coupons.map((c) => c.code), ['HALA10']);
  clean(screen(), 'قائمة الكوبونات');

  // ملف الزبون: حساسية وعيد ميلاد وشحن محفظة
  await go('#/customers');
  const ali = (await (await import('../public/js/api.js')).get('/api/customers', { search: 'علي' }))[0];
  await runAction('customer-edit', el({ id: ali.id }));
  await new Promise((r) => setTimeout(r, 0));
  await runAction('customer-save', el(), {}, { name: ali.name, phone: ali.phone, note: '', prefs: 'حليب شوفان', allergy: 'مكسرات', bmonth: '03', bday: '21' });
  await runAction('customer-edit', el({ id: ali.id }));
  await new Promise((r) => setTimeout(r, 0));
  clean(screen(), 'ملف الزبون');
  await runAction('cust-topup', el(), {}, { amount: '20,000', method: 'cash' });
  assert.equal(state.modal.customer.wallet, 20000);
  await runAction('close-modal');
  await runAction('customers-away', el({ v: 'bday' }));
  await new Promise((r) => setTimeout(r, 0));
  clean(screen(), 'أعياد الميلاد');

  // شاشة البيع: الزبون، طلبه المعتاد، كوبون، ودفع من المحفظة
  await go('#/pos');
  const water = state.catalog.items.find((i) => i.name === 'ماء');
  await runAction('pos-item', el({ id: water.id }));
  await runAction('pos-customer');
  await runAction('customer-search', el({}, { value: '0770' }));
  await new Promise((r) => setTimeout(r, 300));
  await runAction('customer-pick', el({ id: ali.id }));
  assert.equal(state.pos.cart.customer.allergy, 'مكسرات');
  assert.equal(state.pos.cart.customer.wallet, 20000);
  if (state.modal) { clean(screen(), 'ملف الزبون في البيع'); await runAction('close-modal'); }
  assert.match(text(screen()), /حساسية: مكسرات/);
  await runAction('pos-discounts');
  await runAction('coupon-apply', el(), {}, { code: 'hala10' });
  assert.equal(state.pos.cart.coupon.code, 'HALA10');
  const { cartTotals } = await import('../public/js/views/pos.js');
  const due = cartTotals().total;
  assert.ok(cartTotals().ticketDiscount > 0, 'خصم الكوبون محسوب على الجهاز');
  await runAction('pos-charge');
  assert.match(screen(), /data-id="wallet"/, 'المحفظة طريقة دفع');
  await runAction('pay-type', el({ id: 'wallet' }));
  clean(screen(), 'الدفع بالمحفظة');
  await runAction('pay-confirm');
  assert.equal(state.modal.stage, 'done', 'الإجمالي طابق الخادم');
  assert.equal(state.modal.receipt.payments[0].kind, 'wallet');
  assert.equal(state.modal.receipt.coupon.code, 'HALA10');
  assert.equal(state.modal.receipt.totals.total, due);
  await runAction('close-modal');
});
