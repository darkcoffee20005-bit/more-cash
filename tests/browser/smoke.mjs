// فحص في متصفح حقيقي (Chromium عبر Playwright): يشغّل الخادم، ينفّذ دورة بيع كاملة بالنقر، ويلتقط صوراً.
// التشغيل: node tests/browser/smoke.mjs [مجلد_الصور]   (يتطلب playwright مثبتاً)
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
let playwright;
try { playwright = require('playwright'); } catch { playwright = require('/opt/npm-tools/node_modules/playwright'); }

const shots = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? join(tmpdir(), 'mc-shots');
mkdirSync(shots, { recursive: true });
const PORT = 40500 + Math.floor(Math.random() * 400);
const dir = mkdtempSync(join(tmpdir(), 'mcb-'));
// --vercel: يختبر نسخة النشر على Vercel (out/ + api/index.js) بدل خادم Node
const VERCEL = process.argv.includes('--vercel');
const server = spawn(process.execPath, [VERCEL ? 'scripts/vercel_dev.mjs' : 'server/index.js'], { env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DATA_FILE: join(dir, 'db.json'), MONGODB_URI: '', MORECASH_ALLOW_MEMORY: '1', PLATFORM_ADMINS: 'ahmed@zaytoon.iq', SUPPORT_WHATSAPP: '9647700000000', REQUIRE_APPROVAL: 'true' }, stdio: 'pipe' });
await new Promise((r, j) => { server.stdout.on('data', (d) => String(d).includes('يعمل') && r()); setTimeout(() => j(new Error('server timeout')), 8000); });

const browser = await playwright.chromium.launch();
const errors = [];
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ar-IQ' });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  let lastStep = 'start';
  let offlineWindow = false; // أثناء قطع الشبكة عمداً: أخطاء الاتصال متوقعة
  // 503 متوقع مرة واحدة: تصوير فاتورة بلا ANTHROPIC_API_KEY (يُتحقق من رسالته أدناه)
  let expected503 = 0;
  page.on('response', (r) => { if (r.status() === 503 && r.url().endsWith('/api/admin/inventory/scan')) expected503 += 1; });
  // 401 متوقع: رمز خاطئ مقصود في شاشة الحضور
  let expected401 = 0;
  page.on('response', (r) => { if (r.status() === 401 && r.url().endsWith('/api/hr/kiosk/clock')) expected401 += 1; });
  page.on('console', (m) => {
    if (m.type() !== 'error' || /fonts\.g|ERR_FAILED/.test(m.text())) return;
    if (offlineWindow && /ERR_INTERNET_DISCONNECTED/.test(m.text())) return;
    if (/status of 503/.test(m.text()) && expected503 > 0) { expected503 -= 1; return; }
    if (/status of 401/.test(m.text()) && expected401 > 0) { expected401 -= 1; return; }
    errors.push(`console: ${m.text()}`);
  });
  page.on('requestfailed', (r) => { if (offlineWindow && /ERR_INTERNET_DISCONNECTED/.test(r.failure()?.errorText ?? '')) return; if (!/fonts\.(googleapis|gstatic)/.test(r.url())) errors.push(`requestfailed: ${r.url()} (${r.failure()?.errorText} @ ${page.url()} after ${lastStep})`); });
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  const shot = async (name) => { lastStep = name; await page.waitForTimeout(260); await page.screenshot({ path: join(shots, `${name}.png`) }); };

  await page.goto(`http://127.0.0.1:${PORT}/`);
  await page.waitForSelector('#site-host .hero');
  await page.waitForTimeout(600);
  await shot('00-landing');
  await page.setViewportSize({ width: 390, height: 844 });
  await shot('00-landing-phone');
  if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)) errors.push('landing overflow at 390px');
  await page.setViewportSize({ width: 1280, height: 800 });
  // احجز عرضك المجاني: الطلب يصل للخادم وتظهر رسالة الشكر
  await page.click('#site-host .hero a[href="#/book"]');
  await page.waitForSelector('form[data-form="st-lead"]');
  await page.fill('#ld-name', 'علي حسن');
  await page.fill('#ld-phone', '07701234567');
  await page.fill('#ld-shop', 'كوفي الرصافة');
  await page.click('form[data-form="st-lead"] button[type=submit]');
  await page.waitForSelector('.st-done');
  await shot('00-book-sent');
  await page.goto(`http://127.0.0.1:${PORT}/#/`);
  await page.waitForSelector('#site-host .hero');
  await page.click('#site-host .foot a[href="#/signup"]');
  await page.waitForSelector('form[data-form="signup"]');
  await shot('01-signup');
  await page.fill('#su-shop', 'مقهى الزيتون');
  await page.fill('#su-owner', 'أحمد');
  await page.fill('#su-email', 'ahmed@zaytoon.iq');
  await page.fill('#su-pass', 'qahwa-2026!');
  await page.fill('#su-pass2', 'qahwa-2026!');
  await page.fill('#su-pin', '1357');
  await page.fill('#su-pin2', '1357');
  await page.click('form[data-form="signup"] button[type=submit]');
  await page.waitForSelector('#shift-start');
  await shot('02-open-shift');
  await page.fill('#shift-start', '50000');
  await page.click('form[data-form="open-shift"] button[type=submit]');
  await page.waitForSelector('.tile');
  await shot('03-pos-empty');

  await page.click('.tile:has-text("لاتيه")');
  // النقر يضيف الصنف القياسي مباشرة؛ الحجم والإضافات بالضغط على سطره
  if (await page.isVisible('.modal')) errors.push('item tap should not open the options window');
  await page.click('.line:has-text("لاتيه")');
  await page.waitForSelector('.modal [data-action="item-save"]');
  await page.waitForSelector('.modal .opt');
  await page.click('.modal .opt:has-text("كبير")');
  await page.click('.modal .opt:has-text("حليب شوفان")');
  await page.click('.modal .opt:has-text("شوت إضافي")');
  await shot('04-item-modal');
  await page.click('[data-action="item-save"]');
  await page.click('.tile:has-text("كرواسون")');
  await page.click('.tile:has-text("ماء")');
  await page.click('[data-action="pos-customer"]');
  await page.fill('#cust-name', 'علي حسن');
  await page.fill('#cust-phone', '07701234567');
  await page.click('form[data-form="customer-create"] button');
  await page.waitForSelector('.customer-chip.set');
  await shot('05-pos-ticket');
  const due = await page.textContent('.charge .amount');
  await page.click('[data-action="pos-charge"]');
  await page.waitForSelector('.pay [data-action="pay-confirm"]');
  // زر التأكيد ظاهر بلا تمرير داخل نافذة الدفع
  const box = await page.locator('[data-action="pay-confirm"]').boundingBox();
  const vh = page.viewportSize().height;
  if (!box || box.y + box.height > vh) errors.push(`pay-confirm below the fold (${box?.y}+${box?.height} > ${vh})`);
  await shot('06-payment');
  await page.click('[data-action="pay-confirm"]');
  await page.waitForSelector('.done');
  await shot('07-done');
  await page.click('[data-action="pay-new"]');
  await page.waitForLoadState('networkidle');

  await page.goto(`http://127.0.0.1:${PORT}/#/kds`);
  await page.waitForSelector('.kd-card');
  // إلغاء من شاشة التحضير: السبب إلزامي، وزر التنفيذ يُظهر المبلغ المسترجع
  {
    const before = await page.locator('.kd-card').count();
    await page.click('.kd-card >> nth=0 >> [data-action="kds-cancel"]');
    await page.waitForSelector('form[data-form="kds-cancel-submit"]');
    if (!(await page.isDisabled('button[form="kds-cancel-form"]'))) errors.push('kds cancel allowed without a reason');
    await page.click('[data-action="kds-cancel-reason"] >> nth=0');
    const label = await page.textContent('button[form="kds-cancel-form"]');
    if (!/إرجاع .*د\.ع/.test(label)) errors.push(`kds cancel button label: ${label}`);
    const fb = await page.locator('button[form="kds-cancel-form"]').boundingBox();
    if (!fb || fb.y + fb.height > page.viewportSize().height) errors.push('kds cancel confirm below the fold');
    await shot('08a-kds-cancel');
    await page.click('button[form="kds-cancel-form"]');
    await page.waitForSelector('.toast.ok:has-text("أُلغي")');
    await page.waitForFunction((n) => document.querySelectorAll('.kd-card').length === n - 1, before).catch(() => errors.push('cancelled order still on KDS'));
  }
  await shot('08-kds');
  // «جاهز» بلمسة: من جديد إلى جاهز للتسليم، ثم «تم التسليم» يخرجه من القائمة
  if (await page.locator('.kd-card').count()) {
    const n = await page.locator('.kd-card').count();
    await page.click('.kd-card >> nth=0 >> .kd-go');
    await page.waitForSelector('.kd-card.ready .kd-go:has-text("تم التسليم")').catch(() => errors.push('KDS ready button did not move the order to ready'));
    await page.click('.kd-card.ready >> nth=0 >> .kd-go');
    await page.waitForFunction((x) => document.querySelectorAll('.kd-card').length === x - 1, n).catch(() => errors.push('served order still on KDS'));
  }
  await page.goto(`http://127.0.0.1:${PORT}/#/receipts`);
  await page.waitForSelector('.rc-row');
  await page.waitForSelector('.rc-row .pill.bad:has-text("ملغى")').catch(() => errors.push('cancelled sale not marked in receipts list'));
  await page.click('.rc-row:has(.pill:has-text("ملغى"))');
  await page.waitForSelector('.receipt-paper:has-text("أُلغي")').catch(() => errors.push('cancel note missing on receipt'));
  await shot('09-receipts');
  await page.goto(`http://127.0.0.1:${PORT}/#/shift`);
  await page.waitForSelector('#shift-counted');
  // سحب من الدرج كمصروف: يظهر في المصروفات ويقل النقد المتوقع بنفس المبلغ
  {
    const before = await page.evaluate(async () => (await (await fetch('/api/shifts/current')).json()).live.expectedCash);
    await page.click('[data-action="cash-move"][data-type="pay_out"]');
    await page.fill('#move-amount', '1500');
    await page.fill('#move-note', 'ثلج');
    await page.selectOption('#move-kind', 'supplies');
    await page.click('form[data-form="cash-move-submit"] button[type=submit]');
    await page.waitForSelector('.toast.ok:has-text("سُجّلت")');
    const after = await page.evaluate(async () => {
      const cur = await (await fetch('/api/shifts/current')).json();
      const d = new Date(Date.now() + 180 * 60000).toISOString().slice(0, 10);
      const exp = await (await fetch(`/api/admin/expenses?from=${d}&to=${d}`)).json();
      return { cash: cur.live.expectedCash, exp: exp.rows.filter((x) => x.fromDrawer && x.amount === 1500).length };
    });
    if (after.cash !== before - 1500 || after.exp !== 1) errors.push(`drawer expense: ${JSON.stringify({ before, after })}`);
  }
  await shot('10-shift');
  await page.goto(`http://127.0.0.1:${PORT}/#/admin/dashboard`);
  await page.waitForSelector('.kpis');
  await shot('11-dashboard');
  // الرسم التفاعلي: اليوم مقابل أمس، ثم أيام الأسبوع، واللمس يُظهر بطاقة التفاصيل
  if (!(await page.isVisible('.dash-chart .tc svg'))) errors.push('dashboard chart missing');
  await page.click('[data-action="dash-view"][data-k="weekdays"]');
  await page.waitForSelector('.dash-chart p:has-text("آخر 8 أسابيع")').catch(() => errors.push('best weekdays chart missing'));
  {
    const b = await page.locator('.dash-chart .tc svg').boundingBox();
    await page.mouse.click(b.x + b.width * 0.5, b.y + b.height * 0.7);
    await page.waitForSelector('.dash-chart .tc-tip').catch(() => errors.push('dashboard chart tooltip missing'));
  }
  // خريطة الطاولات: المالك يضيف طاولتين ويحرّك واحدة بالسحب ويحفظ، ثم الكاشير يحفظ تذكرة على طاولة ويفتحها من الخريطة
  await page.goto(`http://127.0.0.1:${PORT}/#/admin/floor`);
  await page.waitForSelector('h1:has-text("خريطة الطاولات")');
  await page.click('[data-action="floor-add"][data-shape="rect"]');
  await page.click('[data-action="floor-add"][data-shape="round"]');
  await page.click('[data-action="floor-add"][data-kind="zone"]');
  const fbox = await page.locator('[data-floor-edit] >> nth=0').boundingBox();
  await page.mouse.move(fbox.x + fbox.width / 2, fbox.y + fbox.height / 2);
  await page.mouse.down();
  await page.mouse.move(fbox.x + fbox.width / 2 + 160, fbox.y + fbox.height / 2 + 120, { steps: 8 });
  await page.mouse.up();
  const fafter = await page.locator('[data-floor-edit] >> nth=0').boundingBox();
  if (Math.abs(fafter.x - fbox.x - 160) > 20 || Math.abs(fafter.y - fbox.y - 120) > 20) errors.push(`floor drag: ${JSON.stringify({ fbox, fafter })}`);
  await shot('11a-floor-editor');
  await page.click('[data-action="floor-save"]');
  await page.waitForSelector('.toast.ok:has-text("خريطة الطاولات")');
  await page.goto(`http://127.0.0.1:${PORT}/#/pos`);
  await page.waitForSelector('.tile');
  await page.click('.tile:has-text("ماء")');
  await page.click('[data-action="pos-save"]');
  await page.waitForSelector('.modal button.ft[data-action="floor-pick"]');
  await shot('11b-floor-pick');
  await page.click('.modal button.ft:has-text("طاولة 1")');
  await page.waitForSelector('.toast.ok:has-text("طاولة 1")');
  await page.click('[data-action="pos-tickets"]');
  await page.waitForSelector('.modal button.ft.busy[data-action="ticket-open"]');
  await page.click('.modal button.ft.busy[data-action="ticket-open"]');
  await page.waitForSelector('.ticket .line');
  await page.click('[data-action="pos-save"]');
  await page.waitForSelector('.toast.ok:has-text("طاولة 1")');
  // الحضور والانصراف: شاشة مشتركة، اسم + رمز (لا تغيّر جلسة الكاشير)، ثم سجلي وطلب إجازة، ثم لوحة الإدارة
  await page.click('.topbar [data-action="kiosk-open"]');
  await page.waitForSelector('.kiosk-emp');
  await page.click('.kiosk-emp >> nth=0');
  for (const k of '9999') await page.click(`.kiosk-pad [data-k="${k}"]`);
  await page.click('[data-action="kiosk-submit"]');
  await page.waitForSelector('.pin-dots.shake, .toast.bad').catch(() => errors.push('kiosk wrong pin not rejected'));
  for (const k of '1357') await page.click(`.kiosk-pad [data-k="${k}"]`);
  await page.click('[data-action="kiosk-submit"]');
  await page.waitForSelector('.toast.ok:has-text("سُجّل حضورك")');
  await page.waitForSelector('.kiosk-emp.in');
  await shot('11c-kiosk');
  await page.click('[data-action="kiosk-close"]');
  await page.waitForSelector('.topbar');
  await page.goto(`http://127.0.0.1:${PORT}/#/me`);
  await page.waitForSelector('h1:has-text("سجلي")');
  await page.waitForSelector('td .pill.ok:has-text("الآن")');
  await page.click('[data-action="hr-leave-new"]');
  const d1 = await page.evaluate(() => new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10));
  await page.fill('#lv-from', d1);
  await page.fill('#lv-to', d1);
  await page.click('form[data-form="hr-leave-save"] button[type=submit]');
  await page.waitForSelector('.pill.warn:has-text("بانتظار الموافقة")');
  await shot('11e-my-record');
  await page.goto(`http://127.0.0.1:${PORT}/#/admin/hr`);
  await page.waitForSelector('h1:has-text("الحضور والرواتب")');
  await page.waitForSelector('tr.click');
  await page.click('[data-action="hr-adj-new"][data-type="fine"]');
  await page.fill('#adj-amount', '2000');
  await page.fill('#adj-reason', 'تأخير');
  await page.click('form[data-form="hr-adj-save"] button[type=submit]');
  await page.waitForSelector('.toast.ok:has-text("الغرامة")');
  await page.click('[data-action="hr-award"]');
  await page.fill('#aw-bonus', '25000');
  await page.click('form[data-form="hr-award-save"] button[type=submit]');
  await page.waitForSelector('.alert-low:has-text("موظف الشهر")');
  await page.click('[data-action="hr-tab"][data-k="leaves"]');
  await page.click('[data-action="hr-leave-decide"][data-s="approved"]');
  await page.waitForSelector('.toast.ok:has-text("الموافقة")');
  await page.click('[data-action="hr-tab"][data-k="team"]');
  await shot('11f-hr');
  await page.click('tr.click >> nth=0');
  await page.waitForSelector('.modal:has-text("سجل")');
  await shot('11g-hr-record');
  await page.click('[data-action="close-modal"]');
  // جدول الدوام والأجر من ملف الموظف، ثم سلفة، ثم كشف الرواتب والصرف والقسيمة
  await page.click('[data-action="hr-tab"][data-k="schedule"]');
  await page.click('tr.click[data-action="hr-profile"] >> nth=0');
  await page.waitForSelector('.modal .sched');
  await page.check('#sc-on-6');
  await page.click('[data-action="hr-sched-copy"]');
  await page.fill('#pf-phone', '07701234567');
  await page.fill('#pf-salary', '750000');
  await shot('11h-hr-profile');
  await page.click('[data-action="hr-profile-save"]');
  await page.waitForSelector('.toast.ok:has-text("ملف الموظف")');
  await page.waitForSelector('td:has-text("09:00–17:00")').catch(() => errors.push('schedule not shown in HR schedule tab'));
  await page.click('[data-action="hr-adv-new"]');
  await page.fill('#adv-amount', '100000');
  if (await page.$('#adv-drawer')) await page.uncheck('#adv-drawer');
  await page.click('form[data-form="hr-adv-save"] button[type=submit]');
  await page.waitForSelector('.toast.ok:has-text("السحب من الراتب")');
  await page.click('[data-action="hr-tab"][data-k="payroll"]');
  await page.waitForSelector('[data-action="hr-pay"][data-id]:not([data-id=""])');
  await shot('11i-hr-payroll');
  await page.click('[data-action="hr-pay"][data-id]:not([data-id=""]) >> nth=0');
  await page.click('[data-action="hr-pay"][data-id]:not([data-id=""]) >> nth=0');
  await page.waitForSelector('.toast.ok:has-text("صُرفت رواتب")');
  await page.waitForSelector('.pill.ok:has-text("مصروف")').catch(() => errors.push('payroll not marked paid'));
  await page.click('[data-action="hr-slip"] >> nth=0');
  await page.waitForSelector('.modal:has-text("قسيمة")');
  await shot('11j-hr-slip');
  await page.click('[data-action="close-modal"]');
  await page.click('[data-action="hr-policy"]');
  await page.fill('#po-fine', '1000');
  await page.click('form[data-form="hr-policy-save"] button[type=submit]');
  await page.waitForSelector('.toast.ok:has-text("الإعدادات")');
  await page.click('[data-action="hr-tab"][data-k="late"]');
  await page.waitForSelector('h2:has-text("الغياب")');
  // المصروفات: ملخص «خرج من المقهى» يربط الراتب المصروف والسحب من الراتب والمشتريات، والمصروف المرتبط لا يُحذف من هنا
  await page.goto(`http://127.0.0.1:${PORT}/#/admin/expenses`);
  await page.waitForSelector('h2:has-text("خرج من المقهى")');
  await page.waitForSelector('a.pill:has-text("راتب")').catch(() => errors.push('payroll expense not marked as linked'));
  await shot('11k-spending');
  await page.goto(`http://127.0.0.1:${PORT}/#/admin/hr`);
  await page.waitForSelector('[data-action="hr-tab"][data-k="team"]');
  await page.click('[data-action="hr-tab"][data-k="team"]');
  await page.goto(`http://127.0.0.1:${PORT}/#/admin/items`);
  await page.waitForSelector('tr.click');
  await page.click('tr.click:has-text("لاتيه")');
  await page.waitForSelector('.modal');
  await shot('12-item-editor');
  await page.keyboard.press('Escape');
  await page.goto(`http://127.0.0.1:${PORT}/#/admin/inventory`);
  await page.waitForSelector('td');
  await shot('13-inventory');
  await page.goto(`http://127.0.0.1:${PORT}/#/admin/reports`);
  await page.waitForSelector('tfoot');
  await shot('14-reports');

  // الآيباد: التذكرة لوحة على اليمين بالوضعين، والدفع بفئات العملة
  for (const [name, w, h] of [['ipad-landscape', 1180, 820], ['ipad-portrait', 820, 1180]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto(`http://127.0.0.1:${PORT}/#/pos`);
    await page.waitForSelector('.tile');
    await page.click('.tile:has-text("كرواسون")');
    await page.click('.tile:has-text("ماء")');
    const side = await page.evaluate(() => {
      const t = document.querySelector('.ticket').getBoundingClientRect();
      const c = document.querySelector('.catalog').getBoundingClientRect();
      return { ticketRight: t.left > c.left, sameRow: Math.abs(t.top - c.top) < 16 };
    });
    if (!side.ticketRight || !side.sameRow) errors.push(`${name}: ticket panel is not on the right side`);
    const fit = await page.evaluate(() => {
      const t = document.querySelector('.ticket').getBoundingClientRect().width;
      const c = document.querySelector('.catalog').getBoundingClientRect().width;
      const pay = document.querySelector('.charge').getBoundingClientRect();
      return { narrower: t < c && t > c * 0.7, payVisible: pay.bottom <= innerHeight + 1, noScroll: document.documentElement.scrollHeight <= innerHeight + 1 };
    });
    if (!fit.narrower) errors.push(`${name}: ticket should be slightly narrower than the items area`);
    if (!fit.payVisible || !fit.noScroll) errors.push(`${name}: pay button needs scrolling`);
    if (name === 'ipad-landscape') {
      // سحب المقبض يكبّر نافذة الطلب، ويبقى الحجم بعد إعادة التحميل
      const w0 = await page.evaluate(() => document.querySelector('.ticket').getBoundingClientRect().width);
      const bar = await page.locator('.splitter').boundingBox();
      await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height / 2);
      await page.mouse.down();
      await page.mouse.move(bar.x - 120, bar.y + bar.height / 2, { steps: 6 });
      await page.mouse.up();
      const w1 = await page.evaluate(() => document.querySelector('.ticket').getBoundingClientRect().width);
      if (Math.abs(w1 - w0 - 120) > 8) errors.push(`splitter drag: ${w0} → ${w1}`);
      await page.waitForLoadState('networkidle');
      await page.reload();
      await page.waitForSelector('.tile');
      const w2 = await page.evaluate(() => document.querySelector('.ticket').getBoundingClientRect().width);
      if (Math.abs(w2 - w1) > 2) errors.push(`ticket width not kept after reload: ${w1} → ${w2}`);
      await page.click('.tile:has-text("كرواسون")');
      await page.click('.tile:has-text("ماء")');
      await page.dblclick('.splitter');
      if (await page.evaluate(() => localStorage.getItem('morecash.ticketW')) !== null) errors.push('double-click should reset width');
      if (!(await page.isVisible('[data-action="fullscreen"]'))) errors.push('fullscreen button missing');
    }
    await shot(`19-${name}`);
    if (name === 'ipad-landscape') {
      for (const t of ['إسبريسو', 'أمريكانو', 'كابتشينو', 'موكا', 'فلات وايت', 'قهوة تركية', 'آيس لاتيه', 'كولد برو', 'شاي عراقي', 'كوكيز', 'تشيز كيك', 'هوت شوكليت', 'ماتشا لاتيه', 'آيس أمريكانو']) {
        await page.click(`.tile:has-text("${t}")`);
      }
      const scroll = await page.evaluate(() => { const ul = document.querySelector('.ticket .lines'); const t = document.querySelector('.ticket'); return { lines: ul.scrollHeight - ul.clientHeight, ticket: t.scrollHeight - t.clientHeight, more: !document.querySelector('.more-lines').hidden }; });
      if (scroll.lines > 1 || scroll.ticket > 1) errors.push(`order panel scrolls: ${JSON.stringify(scroll)}`);
      if (!scroll.more) errors.push('long order should fold older lines into "+N"');
      await shot('19b-long-order');
      await page.click('.more-lines');
      await page.waitForSelector('.modal tr.click');
      await page.keyboard.press('Escape');
      await page.click('[data-action="pos-clear"]');
      await page.click('[data-action="pos-clear"]');
      await page.click('[data-action="ticket-toggle"]');
      await page.waitForSelector('.ticket-fab');
      await page.click('.tile:has-text("كرواسون")');
      await shot('19c-ticket-hidden');
      await page.click('.ticket-fab');
      await page.waitForSelector('.ticket .line');
      await page.click('.tile:has-text("ماء")');
    }
    await page.click('[data-action="pos-charge"]');
    await page.waitForSelector('.pay [data-action="pay-confirm"]');
    await shot(`20-${name}-pay`);
    await page.click('[data-action="pay-confirm"]');
    await page.waitForSelector('.done');
    await page.click('[data-action="pay-new"]');
    await page.waitForLoadState('networkidle');
  }
  await page.setViewportSize({ width: 1280, height: 800 });

  // العمل بلا إنترنت: بيع، إعادة تحميل الصفحة بلا اتصال، بيع ثانٍ، ثم الإرسال التلقائي عند عودة الاتصال
  {
    const ctx0 = page.context();
    await page.goto(`http://127.0.0.1:${PORT}/#/pos`);
    await page.waitForSelector('.tile');
    await page.evaluate(() => navigator.serviceWorker?.ready);
    await page.reload(); // يصبح التطبيق تحت تحكم Service Worker ويحفظ ملفاته
    await page.waitForSelector('.tile');
    const before = await page.evaluate(async () => (await (await fetch('/api/receipts?limit=200')).json()).length);
    offlineWindow = true;
    await ctx0.setOffline(true);
    await page.click('.tile:has-text("كوكيز")');
    await page.click('[data-action="pos-charge"]');
    await page.click('[data-action="pay-confirm"]');
    await page.waitForSelector('.done:has-text("محفوظ على الجهاز")');
    await page.click('[data-action="pay-new"]');
    await page.waitForSelector('.net-banner.off');
    await page.reload();
    await page.waitForSelector('.tile', { timeout: 15000 });
    if (!(await page.isVisible('.net-banner.off'))) errors.push('offline: banner missing after reload');
    await page.click('.tile:has-text("ماء")');
    await page.click('[data-action="pos-charge"]');
    await page.click('[data-action="pay-confirm"]');
    await page.waitForSelector('.done:has-text("محفوظ على الجهاز")');
    await page.click('[data-action="pay-new"]');
    if (!(await page.textContent('.net-banner')).includes('2 بانتظار الإرسال')) errors.push(`offline: queue count — ${await page.textContent('.net-banner')}`);
    await shot('26-offline');
    await ctx0.setOffline(false);
    await page.waitForSelector('.net-banner', { state: 'detached', timeout: 30000 }).catch(() => errors.push('offline: queue not flushed after reconnect'));
    offlineWindow = false;
    const after = await page.evaluate(async () => await (await fetch('/api/receipts?limit=200')).json());
    if (after.slice(0, 2).some((r) => r.type !== 'sale')) errors.push('offline: synced receipts missing');
    if (after.length !== before + 2) errors.push(`offline: expected ${before + 2} receipts, got ${after.length}`);
  }

  // لوحة المزوّد في سياق منفصل (جلسة مستقلة)
  {
    const pc = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const pp = await pc.newPage();
    pp.on('pageerror', (e) => errors.push(`pageerror(platform): ${e.message}`));
    await pp.route(/fonts\.(googleapis|gstatic)/, (r) => r.abort());
    await pp.goto(`http://127.0.0.1:${PORT}/#/platform`);
    await pp.waitForSelector('form[data-form="platform-login"]');
    await pp.fill('#pf-email', 'ahmed@zaytoon.iq');
    await pp.fill('#pf-pass', 'qahwa-2026!');
    await pp.click('form[data-form="platform-login"] button[type=submit]');
    await pp.waitForSelector('[data-action="pf-tab"][data-k="clients"]');
    // بيانات التحويل التي يراها العميل
    await pp.click('[data-action="pf-tab"][data-k="config"]');
    await pp.fill('#cf-pm', '25000');
    await pp.fill('#cf-py', '250000');
    await pp.fill('#cf-l-0', 'زين كاش');
    await pp.fill('#cf-v-0', '07701234567');
    await pp.click('[data-action="pf-cfg-save"]');
    await pp.waitForSelector('.toast.ok:has-text("بيانات التحويل")');
    // نفس السعر يظهر في الموقع (معاينة من جهاز المزوّد المرتبط بمقهاه)
    const sp = await pc.newPage();
    await sp.route(/fonts\.(googleapis|gstatic)/, (r) => r.abort());
    await sp.goto(`http://127.0.0.1:${PORT}/#/site`);
    await sp.waitForSelector('#site-host .plan.hot .amt:has-text("25,000")');
    await sp.close();
    // عميل جديد: يعمل فوراً بالتجربة الكاملة، يفتح صفحة الاشتراك، يرى السعر ورقم التحويل، ويرسل طلباً
    const cc = await browser.newContext({ viewport: { width: 1180, height: 820 } });
    const cp = await cc.newPage();
    cp.on('pageerror', (e) => errors.push(`pageerror(client): ${e.message}`));
    await cp.route(/fonts\.(googleapis|gstatic)/, (r) => r.abort());
    await cp.goto(`http://127.0.0.1:${PORT}/#/signup`);
    await cp.waitForSelector('form[data-form="signup"]');
    await cp.fill('#su-shop', 'كوفي النخلة');
    await cp.fill('#su-owner', 'حسين');
    await cp.fill('#su-email', 'hussein@nakhla.iq');
    await cp.fill('#su-pass', 'nakhla-2026!');
    await cp.fill('#su-pass2', 'nakhla-2026!');
    await cp.fill('#su-pin', '2580');
    await cp.fill('#su-pin2', '2580');
    await cp.click('form[data-form="signup"] button[type=submit]');
    // النسخة المجانية: الحساب الجديد يعمل فوراً (أول 30 يوم كاملة)، والاشتراك من الإعدادات
    await cp.waitForSelector('.shell');
    await cp.goto(`http://127.0.0.1:${PORT}/#/admin/settings`);
    await cp.click('#st-sub [data-action="sub-open"]');
    await cp.waitForSelector('.sub-page');
    await cp.waitForSelector('.sub-plans .sp-card.full');
    await cp.waitForSelector('.sub-number:has-text("07701234567")');
    await cp.waitForSelector('.sp-card.full .sp-price:has-text("25,000")');
    await cp.fill('#sub-phone', '07709998877');
    await cp.fill('#sub-ref', 'ZC-778899');
    await cp.click('form[data-form="sub-submit"] button[type=submit]');
    await cp.waitForSelector('.toast.ok:has-text("وصل طلبك")');
    await cp.screenshot({ path: join(shots, '25a-subscription.png') });
    // المزوّد يوافق بشهر
    await pp.click('[data-action="platform-refresh"]');
    await pp.click('[data-action="pf-tab"][data-k="requests"]');
    await pp.waitForSelector('.card:has-text("كوفي النخلة") [data-action="pf-approve"]');
    await pp.screenshot({ path: join(shots, '25-platform.png') });
    await pp.click('[data-action="pf-approve"]');
    await pp.click('form[data-form="pf-approve-submit"] button[type=submit]');
    await pp.waitForSelector('.toast.ok:has-text("فُعّل")');
    await pp.click('[data-action="pf-tab"][data-k="clients"]');
    await pp.waitForSelector('td:has-text("كوفي النخلة") >> xpath=.. >> .pill.ok:has-text("مشترك")');
    await pp.screenshot({ path: join(shots, '25b-platform-clients.png') });
    // العميل يحدّث الحالة فينفتح البرنامج
    await cp.click('[data-action="sub-refresh"]');
    await cp.waitForSelector('.toast.ok:has-text("تم تفعيل حسابك")');
    await cp.waitForSelector('.shell, #shift-start, .pin-card');
    await cc.close();
    await pp.goto(`http://127.0.0.1:${PORT}/#/forgot`);
    await pp.waitForSelector('a[href^="https://wa.me/9647700000000"]');
    await pc.close();
  }

  await page.goto(`http://127.0.0.1:${PORT}/#/admin/daily`);
  await page.waitForSelector('.kpis');
  await shot('21-daily-report');

  // المخزون: تنبيه، استلام يدوي، وتصوير فاتورة (بلا مفتاح API هنا → رسالة واضحة ويبقى الإدخال اليدوي)
  await page.goto(`http://127.0.0.1:${PORT}/#/admin/inventory`);
  await page.waitForSelector('[data-action="rcv-open"]');
  await page.setInputFiles('#rcv-file', { name: 'invoice.png', mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64') });
  await page.waitForSelector('.toast.bad:has-text("غير مفعّلة")', { timeout: 10000 }).catch(() => errors.push('scan without key: unclear message'));
  await page.waitForSelector('.rcv-row');
  await page.selectOption('#rcv-v-0', { label: 'بن إسبريسو (غ)' });
  await page.fill('#rcv-q-0', '1000');
  await page.fill('#rcv-t-0', '40000');
  await shot('22-receive');
  await page.click('[data-action="rcv-submit"]');
  await page.waitForSelector('.toast.ok');
  await shot('23-inventory');
  // مراجعة الاستلام: تصحيح الاستلام الذي سُجّل للتو (1000 → 900) دون حذفه
  await page.click('[data-action="rcv-review"]');
  await page.waitForSelector('[data-action="rcv-fix"]');
  await page.click('tr:has-text("بن إسبريسو") [data-action="rcv-fix"]');
  await page.fill('#rf-qty', '900');
  await page.fill('#rf-note', 'الكيس الأخير لم يصل');
  await page.click('form[data-form="rcv-fix-save"] button[type=submit]');
  await page.waitForSelector('.cf-prev'); // المعاينة أولاً، ثم الحفظ
  await page.click('form[data-form="rcv-fix-save"] button[type=submit]');
  await page.waitForSelector('.toast.ok:has-text("صُحّح الاستلام")');
  await page.waitForSelector('.modal td:has-text("صُحّح مرة")').catch(() => errors.push('receipt fix not shown in review'));
  await shot('23a-receive-fix');
  await page.click('[data-action="close-modal"]');
  // إضافة مادة جديدة من صفحة المخزون
  await page.click('[data-action="mat-new"]');
  await page.fill('#mat-name', 'هيل مطحون');
  await page.click('[data-action="mat-unit"][data-u="غ"]');
  await page.fill('#mat-stock', '٥٠٠');
  await page.fill('#mat-cost', '12.5');
  await page.fill('#mat-low', '100');
  await shot('23b-new-material');
  await page.click('form[data-form="mat-save"] button[type=submit]');
  await page.waitForSelector('td:has-text("هيل مطحون")');
  const matRow = await page.locator('tr', { hasText: 'هيل مطحون' }).innerText();
  if (!matRow.includes('500') || !matRow.includes('12.5')) errors.push(`new material row wrong: ${matRow}`);
  await page.click('[data-action="rcv-open"]');
  await page.waitForSelector('#rcv-v-0 option:has-text("هيل مطحون")', { state: 'attached' }).catch(() => errors.push('new material missing from receive list'));
  await page.click('[data-action="close-modal"]');
  // تعديل حد التنبيه من جدول المخزون
  await page.click('tr:has-text("هيل مطحون") [data-action="inv-low"]');
  await page.fill('#adj-low', '600');
  await page.click('form[data-form="inv-low-submit"] button[type=submit]');
  await page.waitForSelector('.toast.ok:has-text("حد التنبيه")');
  await page.waitForSelector('tr:has-text("هيل مطحون") .pill.warn').catch(() => errors.push('threshold edit did not mark material low'));
  // صورة لصنف: ترفع من محرر الصنف وتظهر على بطاقة البيع
  await page.goto(`http://127.0.0.1:${PORT}/#/admin/items`);
  await page.click('tr.click:has-text("موكا")');
  await page.waitForSelector('.item-photo');
  const png = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 400; c.height = 300; const g = c.getContext('2d'); g.fillStyle = '#6b4a3a'; g.fillRect(0, 0, 400, 300); g.fillStyle = '#f2e9d3'; g.beginPath(); g.arc(200, 150, 90, 0, 7); g.fill(); return c.toDataURL('image/png').split(',')[1]; });
  // المعرض يُفتح بعنصر خارج الشاشة المرسومة: إعادة الرسم أثناء الاختيار (تحديث الطلبات كل 10 ثوانٍ) لا تضيّع الصورة
  const chooserP = page.waitForEvent('filechooser');
  await page.click('label:has(#it-image)');
  const chooser = await chooserP;
  await page.evaluate(() => { const a = document.getElementById('app'); a.innerHTML = a.innerHTML; });
  await chooser.setFiles({ name: 'mocha.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await page.waitForSelector('.item-photo img');
  await shot('23c-item-photo');
  await page.click('[data-action="item-submit"]');
  await page.waitForSelector('.toast.ok:has-text("حُفظ الصنف")');
  await page.waitForSelector('tr.click:has-text("موكا") img.thumb').catch(() => errors.push('item thumbnail missing in list'));
  // إيموجي لصنف بلا صورة: يُختار من المحرر ويظهر على البطاقة المربعة، والصورة تملأ بطاقة الموكا
  await page.click('tr.click:has-text("ماء")');
  await page.click('[data-action="it-media"][data-v="emoji"]');
  await page.click('[data-action="it-emoji"][data-v="🧊"]');
  await page.waitForSelector('.item-preview .t-emoji:has-text("🧊")');
  await shot('23d-item-emoji');
  await page.click('[data-action="item-submit"]');
  await page.waitForSelector('.toast.ok:has-text("حُفظ الصنف")');
  await page.goto(`http://127.0.0.1:${PORT}/#/pos`);
  await page.waitForSelector('.tile');
  await page.waitForSelector('.tile:has-text("ماء") .t-emoji:has-text("🧊")').catch(() => errors.push('chosen emoji not on POS tile'));
  await page.waitForSelector('.tile:has-text("موكا") img.t-media').catch(() => errors.push('item photo not on POS tile'));
  // التصميم المعتمد 2026-12-17: الصورة 5:4 فوق، والاسم والسعر تحتها (لا فوقها)
  const tl = await page.locator('.tile').first().evaluate((el) => { const m = el.querySelector('.t-media').getBoundingClientRect(); const i = el.querySelector('.t-info').getBoundingClientRect(); return { ratio: m.width / m.height, below: i.top >= m.bottom - 1 }; });
  if (Math.abs(tl.ratio - 1.25) > 0.03 || !tl.below) errors.push(`POS tile layout: ${JSON.stringify(tl)}`);
  await shot('23e-pos-square-tiles');
  await page.goto(`http://127.0.0.1:${PORT}/#/admin/inventory`);
  await page.waitForSelector('[data-action="rcv-open"]');
  // جرد يُنزل مادة تحت الحد → تنبيه على شاشة البيع وشارة على الإدارة
  await page.evaluate(async () => {
    const inv = await (await fetch('/api/admin/inventory')).json();
    const cake = inv.rows.find((r) => r.name.startsWith('تشيز كيك'));
    await fetch('/api/admin/inventory/adjust', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'morecash' },
      body: JSON.stringify({ clientId: crypto.randomUUID(), variantId: cake.variantId, type: 'count', qty: 2 }) }).then((r) => r.json());
  });
  // تحميل كامل للصفحة (لا تغيير hash ثم reload، فذلك يقطع طلب البيانات الجاري)
  await page.goto('about:blank');
  await page.goto(`http://127.0.0.1:${PORT}/#/pos`);
  await page.waitForSelector('.low-banner');
  if (!(await page.isVisible('.rail .badge.bad'))) errors.push('low-stock badge missing on admin');
  await page.waitForSelector('.tile:has-text("موكا") img.t-media').catch(() => errors.push('item photo not shown on POS tile'));
  // المخزون لا يصبح سالباً: تشيز كيك بقي منه 2، والثالثة تُرفض برسالة واضحة
  for (let i = 0; i < 3; i++) await page.click('.tile:has-text("تشيز كيك")');
  await page.waitForSelector('.toast.bad:has-text("المتوفر 2")').catch(() => errors.push('no stock limit message on POS'));
  await shot('24b-out-of-stock');
  await page.click('[data-action="pos-clear"]');
  await page.click('[data-action="pos-clear"]');
  await shot('24-low-banner');

  // الألوان فاتحة حتى لو كان الجهاز في الوضع الداكن، وعرض الهاتف
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(`http://127.0.0.1:${PORT}/#/pos`);
  await page.waitForSelector('.tile');
  await shot('15-pos-dark');
  await page.setViewportSize({ width: 400, height: 860 });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForTimeout(100);
  await shot('16-pos-phone');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  if (overflow) errors.push('horizontal overflow at 400px');
  await page.click('[data-action="lock"]');
  await page.waitForSelector('.keypad');
  await page.setViewportSize({ width: 1280, height: 800 });
  await shot('17-pin');
  // جهاز جديد: الدخول بالبريد وكلمة المرور ثم رمز الموظف
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ar-IQ' });
  const p2 = await ctx2.newPage();
  p2.on('pageerror', (e) => errors.push(`pageerror(2): ${e.message}`));
  await p2.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await p2.goto(`http://127.0.0.1:${PORT}/#/login`);
  await p2.waitForSelector('form[data-form="login"]');
  await p2.fill('#li-email', 'ahmed@zaytoon.iq');
  await p2.fill('#li-pass', 'wrong-password');
  await p2.click('form[data-form="login"] button[type=submit]');
  await p2.waitForSelector('.toast.bad');
  await p2.waitForTimeout(200);
  await p2.screenshot({ path: join(shots, '18-login-error.png') });
  await p2.fill('#li-pass', 'qahwa-2026!');
  await p2.click('form[data-form="login"] button[type=submit]');
  await p2.waitForSelector('.keypad');
  for (const k of '1357') await p2.click(`[data-k="${k}"]`);
  await p2.click('[data-action="pin-submit"]');
  await p2.waitForSelector('.tile');
  await p2.screenshot({ path: join(shots, '19-second-device.png') });

  // الفروع (على الجهاز الثاني): فرع جديد بنسخة من القائمة، ثم التبديل إليه والدخول برمزه
  await p2.goto(`http://127.0.0.1:${PORT}/#/admin/branches`);
  await p2.waitForSelector('[data-action="branch-new"]');
  await p2.click('[data-action="branch-new"]');
  await p2.fill('#br-name', 'الزيتون — المنصور');
  await p2.fill('#br-pin', '2468');
  await p2.fill('#br-pin2', '2468');
  await p2.click('form[data-form="branch-create"] button[type=submit]');
  await p2.waitForSelector('td:has-text("الزيتون — المنصور")');
  await p2.waitForSelector('tfoot');
  await p2.waitForTimeout(200);
  await p2.screenshot({ path: join(shots, '27-branches.png') });
  await p2.click('[data-action="branch-switch"]');
  await p2.click('[data-action="branch-switch"]');
  await p2.waitForSelector('.keypad');
  for (const k of '2468') await p2.click(`[data-k="${k}"]`);
  await p2.click('[data-action="pin-submit"]');
  await p2.waitForSelector('form[data-form="open-shift"]');
  if (!(await p2.textContent('body')).includes('المنصور')) errors.push('branch switch: new branch name not shown');

  // النسخة التجريبية (ملف واحد يُحزم من نفس الوحدات): تبدأ بلا أخطاء وتفتح المقهى النموذجي
  {
    const { execFileSync } = await import('node:child_process');
    const demoFile = join(dir, 'demo.html');
    execFileSync(process.execPath, ['scripts/build_demo.mjs', demoFile], { stdio: 'ignore' });
    const pd = await browser.newPage({ viewport: { width: 1180, height: 820 } });
    const demoErrors = [];
    pd.on('pageerror', (e) => demoErrors.push(e.message));
    await pd.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await pd.goto(`file://${demoFile}`);
    await pd.waitForFunction(() => document.querySelector('#app')?.children.length > 0, null, { timeout: 15000 }).catch(() => {});
    if (demoErrors.length || /تعذر التشغيل/.test(await pd.innerText('body'))) errors.push(`demo bundle failed: ${demoErrors.join(' | ')}`);
    await pd.screenshot({ path: join(shots, '28-demo.png') });
  }
  console.log(`charged ${due}; screenshots in ${shots}`);
} finally {
  await browser.close();
  await new Promise((r) => { server.once('exit', r); server.kill(); });
  rmSync(dir, { recursive: true, force: true });
}
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
console.log('browser smoke: OK');
