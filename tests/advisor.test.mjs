// المستشار الذكي: ضمن باقة «بلس» (والتجربة بحد صغير، والإضافة القديمة على «الكاملة» لحد ما تخلص)، للمالك فقط، بيانات مقهاه فقط، ذاكرة دائمة، وحد شهري.
// النموذج هنا وهمي (بلا إنترنت): يستدعي كل الأدوات ويحفظ ما رآه حتى نفحص ما يصله.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryDb } from '../server/db/memory.js';
import { ensureIndexes } from '../server/db/indexes.js';
import { createPlatform } from '../server/app/platform.js';
import { ADVISOR_TOOLS } from '../server/app/advisor.js';

function fakeModel(seen) {
  return async ({ system, context, history, question, tools, runTool }) => {
    const results = {};
    const range = { from: '2026-01-01', to: '2026-12-31' };
    for (const t of tools) results[t.name] = await runTool(t.name, t.name === 'remember' ? { text: `هدف: ${question.slice(0, 30)}` } : t.input_schema.required.includes('from') ? range : {});
    seen.push({ system, context, history, question, results });
    return { text: `**تمام** — جواب على: ${question}`, usage: { input: 1000, output: 200, cacheRead: 0, cacheWrite: 0, costMicroUsd: 8000 }, toolCalls: tools.map((t) => t.name) };
  };
}

async function setup() {
  const db = new MemoryDb({ newId: () => crypto.randomUUID() });
  await ensureIndexes(db);
  const seen = [];
  const p = createPlatform({ db, passwordIterations: 1000, admins: ['boss@morecash.iq'], advisorModel: fakeModel(seen), approval: true, log: { error: console.error, warn() {}, info() {} } });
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
  await ok('boss', 'POST', '/api/account/signup', { shopName: 'مقهى المزوّد', ownerName: 'المدير', email: 'boss@morecash.iq', password: 'boss-pass-2026', pin: '9087' });
  await ok('admin', 'POST', '/api/platform/login', { email: 'boss@morecash.iq', password: 'boss-pass-2026' });
  return { db, seen, call, ok };
}

const ask = (q) => ({ clientId: crypto.randomUUID(), question: q });

test('مقفل حتى يفعّله المزوّد، ثم يجاوب بأدوات مقهاه فقط، بلا معرّف المقهى ولا هواتف العملاء', async () => {
  const { db, seen, call, ok } = await setup();
  await ok('a', 'POST', '/api/account/signup', { shopName: 'مقهى الزيتون', ownerName: 'أحمد', email: 'a@z.iq', password: 'qahwa-2026!', pin: '1357', seed: true });
  await ok('b', 'POST', '/api/account/signup', { shopName: 'مقهى السرّي', ownerName: 'علي', email: 'b@z.iq', password: 'qahwa-2026!', pin: '2468', seed: false });
  // مقهى ب: صنف ومصروف ومادة وعميل بأسماء مميزة لا يجب أن تظهر لمقهى أ
  await ok('b', 'POST', '/api/admin/items', { name: 'مشروب_ب_السري', forSale: true, variants: [{ name: '', price: 9999 }] });
  await ok('b', 'POST', '/api/admin/items', { name: 'مادة_ب_السرية', forSale: false, unit: 'غ', variants: [{ name: '', price: 0, cost: '3', initialStock: 50 }] });
  await ok('a', 'POST', '/api/customers', { name: 'زبون أ', phone: '07701234567' });

  const shops = (await ok('admin', 'GET', '/api/platform/shops')).rows;
  const A = shops.find((r) => r.name === 'مقهى الزيتون');
  const B = shops.find((r) => r.name === 'مقهى السرّي');
  // التجربة = بلس بحدود: المستشار مفتوح بـ 10 أسئلة
  const tr = await ok('a', 'GET', '/api/advisor');
  assert.equal(tr.enabled, true);
  assert.equal(tr.trial, true);
  assert.equal(tr.usage.limit, 10);
  // اشتراك «الكاملة»: المستشار يحتاج بلس
  for (const S of [A, B]) await ok('admin', 'POST', `/api/platform/shops/${S.id}/subscription`, { method: 'cash', months: 1, tier: 'full' });
  const st = await ok('a', 'GET', '/api/advisor');
  assert.equal(st.enabled, false);
  assert.equal(st.reason, 'plus');
  const up = (await call('a', 'POST', '/api/advisor/ask', ask('شلون المبيعات؟'))).body;
  assert.deepEqual([up.error, up.detail], ['PLAN_UPGRADE', 'advisor']);
  assert.deepEqual([A.advisor.enabled, A.advisor.viaPlan, A.advisor.trial, A.advisor.addon], [true, true, true, false], 'المزوّد يشوف: بالتجربة (بلس)');
  const fullRow = (await ok('admin', 'GET', '/api/platform/shops')).rows.find((r) => r.id === A.id);
  assert.deepEqual([fullRow.advisor.enabled, fullRow.subscription.tier], [false, 'full'], 'الكاملة بلا الإضافة');
  assert.equal((await call('x', 'POST', `/api/platform/shops/${A.id}/advisor`, { enabled: true })).status, 401, 'المزوّد فقط');
  await ok('admin', 'POST', `/api/platform/shops/${A.id}/advisor`, { enabled: true, months: 1, limit: 20 });
  const tot = (await ok('admin', 'GET', '/api/platform/shops')).totals;
  assert.equal(tot.advisorOn, 1, 'تبويب «المستشار الذكي» بلوحة المزوّد يعدّ المفعّلين');
  assert.equal(tot.advisorReady, true, 'المفتاح موجود (نموذج تجريبي)');

  // أ: المالك يسأل، الكاشير لا
  await ok('a', 'POST', '/api/admin/employees', { name: 'سارة', role: 'cashier', pin: '2580' });
  const r = await ok('a', 'POST', '/api/advisor/ask', ask('شنو أكثر صنف يربح؟'));
  assert.ok(r.text.includes('شنو أكثر صنف يربح'));
  assert.equal(r.usage.questions, 1);
  assert.equal(r.usage.limit, 20);

  const s = seen.at(-1);
  const everything = JSON.stringify(s);
  assert.ok(!everything.includes(A.id) && !everything.includes(B.id), 'لا معرّف مقهى يوصل للنموذج');
  assert.ok(!everything.includes('مشروب_ب_السري') && !everything.includes('مادة_ب_السرية') && !everything.includes('مقهى السرّي'), 'لا شي من مقهى ثاني');
  assert.ok(!everything.includes('07701234567') && !everything.includes('زبون أ'), 'لا هواتف ولا أسماء عملاء');
  assert.ok(!everything.includes('pinHash') && !everything.includes('1357'), 'لا رموز دخول');
  assert.ok(s.context.includes('مقهى الزيتون'));
  assert.ok(s.results.menu_items.length > 0 && s.results.inventory_status.materials.length > 0);
  for (const t of ADVISOR_TOOLS) assert.ok(t.name in s.results, `الأداة ${t.name} اشتغلت`);

  // ب ما مفعّل له
  assert.equal((await call('b', 'POST', '/api/advisor/ask', ask('هلو'))).body.error, 'PLAN_UPGRADE');
  // الإيقاف من المزوّد يقفل فوراً
  await ok('admin', 'POST', `/api/platform/shops/${A.id}/advisor`, { enabled: false });
  assert.equal((await call('a', 'POST', '/api/advisor/ask', ask('هلو'))).body.error, 'PLAN_UPGRADE');
  // ترقية ب لـ«بلس»: مفتوح بحد بلس الشهري
  await ok('admin', 'POST', `/api/platform/shops/${B.id}/subscription`, { method: 'cash', months: 1, tier: 'plus' });
  const pb = await ok('b', 'GET', '/api/advisor');
  assert.deepEqual([pb.enabled, pb.trial, pb.usage.limit], [true, false, 150]);
  const row = (await ok('admin', 'GET', '/api/platform/shops')).rows.find((x) => x.id === A.id);
  assert.equal(row.advisor.questions, 1, 'المزوّد يشوف الاستهلاك');
  assert.ok(row.advisor.costUsd > 0);
  void db;
});

test('الذاكرة: يتذكر الملاحظات والمحادثة بين الأسئلة، وإعادة الإرسال ما تُحسب مرتين، والحد الشهري', async () => {
  const { seen, call, ok } = await setup();
  await ok('a', 'POST', '/api/account/signup', { shopName: 'مقهى الذاكرة', ownerName: 'نور', email: 'n@z.iq', password: 'qahwa-2026!', pin: '1357', seed: true });
  // التجربة: 10 أسئلة بالشهر

  await ok('a', 'POST', '/api/advisor/notes', { text: 'نفتح فرع ثاني بالصيف' });
  const q1 = ask('نريد نرفع المبيعات 20%');
  const a1 = await ok('a', 'POST', '/api/advisor/ask', q1);
  assert.deepEqual(await ok('a', 'POST', '/api/advisor/ask', q1), a1, 'نفس clientId = نفس الجواب بلا سؤال جديد');
  await ok('a', 'POST', '/api/advisor/ask', ask('والخطة؟'));
  const last = seen.at(-1);
  assert.ok(last.context.includes('نفتح فرع ثاني بالصيف'), 'ملاحظة المالك بالذاكرة');
  assert.ok(last.context.includes('هدف: نريد نرفع المبيعات 20%'), 'ملاحظة حفظها المستشار');
  assert.deepEqual(last.history.map((m) => m.role), ['user', 'assistant'], 'المحادثة السابقة');
  const st = await ok('a', 'GET', '/api/advisor');
  assert.equal(st.usage.questions, 2);
  assert.equal(st.thread.length, 4);
  assert.ok(st.notes.some((n) => n.by === 'owner') && st.notes.some((n) => n.by === 'advisor'));
  await ok('a', 'DELETE', `/api/advisor/notes/${st.notes.find((n) => n.by === 'owner').id}`);

  // الحد الشهري
  for (let i = 0; i < 8; i++) await ok('a', 'POST', '/api/advisor/ask', ask(`سؤال ${i}`));
  const over = await call('a', 'POST', '/api/advisor/ask', ask('واحد زيادة'));
  assert.equal(over.status, 429);
  assert.equal(over.body.error, 'ADVISOR_LIMIT');
  await ok('a', 'DELETE', '/api/advisor/thread');
  assert.equal((await ok('a', 'GET', '/api/advisor')).thread.length, 0);
});

test('بلا مفتاح Claude: الحالة تقول غير متاح ولا يُحسب سؤال', async () => {
  const db = new MemoryDb({ newId: () => crypto.randomUUID() });
  await ensureIndexes(db);
  const p = createPlatform({ db, passwordIterations: 1000, admins: [], log: { error() {}, warn() {}, info() {} } });
  const c = {};
  const call = async (method, path, body) => { const r = await p.handle({ method, path, body, token: c.token ?? null, deviceToken: c.dev ?? null, ip: 'z' }); if (r.setToken !== undefined) c.token = r.setToken; if (r.setDevice !== undefined) c.dev = r.setDevice; return r; };
  await call('POST', '/api/account/signup', { shopName: 'مقهى بلا مفتاح', ownerName: 'زيد', email: 'k@z.iq', password: 'qahwa-2026!', pin: '1357' });
  await db.collection('accounts').updateOne({ email: 'k@z.iq' }, { $set: { 'addons.advisor': { enabled: true } } });
  const st = (await call('GET', '/api/advisor')).body;
  assert.equal(st.reason, 'unavailable');
  assert.equal((await call('POST', '/api/advisor/ask', ask('هلو'))).body.error, 'ADVISOR_UNAVAILABLE');
});
