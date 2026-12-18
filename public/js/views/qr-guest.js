// صفحة الزبون «اطلب من الطاولة» (#/q/<رمز الطاولة>): القائمة، اختيار الحجم والإضافات، السلة، الإرسال، وحالة الطلب.
// بلا حساب: معرّف عشوائي للجهاز في التخزين المحلي (يستخدمه الكاشير للحظر). الخادم يسعّر ويتحقق من شبكة المقهى.
import { unitPrice } from '../../../shared/calc.js';
import { esc, money } from '../../../shared/format.js';
import { get, post } from '../api.js';
import { icon } from '../icons.js';
import { customerApp, mark, shopLogo } from '../brand.js';
import { alertReady, askNotify, canNotify, iosInstallHint, iosNeedsInstall, pushOn, pushSupported, readyOverlay, restoreTitle, unlockAudio } from '../notify.js';
import { hidden, hideBtn } from '../plan.js';
import { loyaltyCard } from '../card.js';
import { itemEmoji } from '../emoji.js';
import { blobUrl } from '../blob-url.js';
import { itemArt } from '../item-art.js';
import { cleanPhone, markWelcome, nextWelcome, readWelcome } from '../welcome.js';
import { busy, on, render, state, toast } from '../ui.js';

const G = () => state.qrg ?? (state.qrg = { token: null, info: undefined, menu: undefined, error: null, cat: null, cart: [], sheet: null, review: false, orders: [], images: {}, clientId: null });
const uidv = () => crypto.randomUUID();
function guestId() {
  try {
    let g = localStorage.getItem('mc_guest');
    if (!g || !/^[A-Za-z0-9_-]{8,64}$/.test(g)) { g = uidv(); localStorage.setItem('mc_guest', g); }
    return g;
  } catch { return (G().gid ??= uidv()); }
}

const ERR = {
  QR_NOT_ON_NETWORK: ['wifi', 'اتصل بواي فاي المقهى', 'الطلب من الطاولة يشتغل بس من موبايل متصل بشبكة المقهى. اتصل بالواي فاي وارجع اضغط «حاول مرة ثانية».'],
  QR_DISABLED: ['alert', 'الطلب من الطاولة غير متاح الآن', 'تگدر تطلب من الكاشير مباشرة.'],
  QR_UNKNOWN_TABLE: ['table', 'هذا الرمز قديم', 'امسح الرمز الموجود على طاولتك من جديد، أو اسأل الكاشير.'],
  QR_BLOCKED: ['lock', 'ما تگدر تطلب من هذا الجهاز', 'تواصل ويا الكاشير.'],
  TOO_MANY_ATTEMPTS: ['clock', 'محاولات كثيرة', 'انتظر شوية وارجع حاول.'],
};

let timer = null;
let spyOn = false;
function markCat(id) {
  document.querySelectorAll('.qg-cats button').forEach((b) => {
    const on = b.dataset.id === id;
    b.classList.toggle('on', on);
    // تمرير الشريط أفقياً فقط (scrollIntoView هنا يقطع تمرير الصفحة نحو القسم)
    if (on) { const bar = b.parentElement; bar.scrollTo({ left: b.offsetLeft - (bar.clientWidth - b.clientWidth) / 2, behavior: 'smooth' }); }
  });
}
/** القسم الظاهر يُعلَّم في شريط الأقسام أثناء التمرير (بلا إعادة رسم) */
function spy() {
  if (spyOn) return;
  const root = document.getElementById('app');
  if (!root) return;
  spyOn = true;
  let raf = 0;
  root.addEventListener('scroll', () => {
    if (raf || !location.hash.startsWith('#/q/')) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      const bar = document.querySelector('.qg-sticky');
      const top = (bar?.getBoundingClientRect().bottom ?? 0) + 8;
      let current = null;
      for (const sec of document.querySelectorAll('.qg-sec')) if (sec.getBoundingClientRect().top <= top + 40) current = sec.dataset.cat;
      current ??= document.querySelector('.qg-sec')?.dataset.cat;
      if (current && current !== G().activeCat) { G().activeCat = current; markCat(current); }
    });
  }, { passive: true });
}
export async function enterGuest(token) {
  spy();
  const g = G();
  // تبديل الطاولة/السفري من نفس الصفحة (2026-12-07): نفس المقهى، فالسلة والطلبات تبقى
  if (g.token !== token && g.switchTo === token) Object.assign(g, { token, switchTo: null, places: null, sheet: null, error: null });
  else if (g.token !== token) Object.assign(g, { token, info: undefined, menu: undefined, error: null, cart: [], orders: [], sheet: null, review: false, places: null, picking: false, welcome: null });
  clearInterval(timer);
  await loadMenu();
  // كل 5 ثوانٍ: الزبون ينتظر «جاهز»، والتأخير أكثر من هذا يُلاحظ
  timer = setInterval(() => { if (location.hash.startsWith('#/q/')) loadStatus().catch(() => {}); else clearInterval(timer); }, 5_000);
}

// «info» ثم القائمة — من أي شبكة (2026-12-07). الإرسال بس من واي فاي المقهى، إلا إذا صاحب المقهى فتحه من أي مكان (canOrder)
async function loadMenu() {
  const g = G();
  try {
    g.info = await get('/api/qr/info', { t: g.token });
    if (!g.info.enabled) throw Object.assign(new Error(), { code: 'QR_DISABLED' });
    g.canOrder = g.info.canOrder ?? g.info.onNetwork;
    customerApp('q', g.token, g.info.shop?.name, !!g.info.shop?.logo);
    g.menu = await get('/api/qr/menu', { t: g.token });
    g.error = null;
    loadStatus().catch(() => {});
    if (g.menu.items.some((i) => i.imageV)) get('/api/qr/images', { t: g.token }).then((im) => { g.images = im; render(); }).catch(() => {});
  } catch (e) { g.menu = null; g.error = e.code ?? 'NETWORK'; }
  render();
}
async function loadStatus() {
  const g = G();
  if (!g.menu) return;
  const before = new Map((g.orders ?? []).map((o) => [o.id, o.prep?.status]));
  // بطاقة الولاء (بعد أول طلب مقبول يصير الجهاز عميلاً): مع كل تحديث، وفشلها لا يوقف الطلبات
  const [orders, me] = await Promise.all([get('/api/qr/status', { t: g.token, g: guestId() }), get('/api/qr/me', { t: g.token, g: guestId() }).catch(() => null)]);
  // مهلة التعديل حسب ساعة الخادم: نحوّلها لوقت على ساعة هذا التلفون
  const at = Date.now();
  g.orders = orders.map((o) => ({ ...o, until: o.editLeftMs > 0 ? at + o.editLeftMs : 0 }));
  if (g.editing && !g.orders.some((o) => o.id === g.editing.id && o.status === 'pending')) stopEditing('ما عاد تگدر تعدّل: الكاشير استلم طلبك');
  if (me) g.card = me.card;
  offerWelcome();
  tick();
  // طلب صار «جاهز» منذ آخر تحديث (لا عند فتح الصفحة أول مرة على طلب جاهز من قبل)
  for (const o of g.orders) {
    if (o.status === 'accepted' && o.prep?.status === 'ready' && before.has(o.id) && before.get(o.id) !== 'ready') notifyReady(o);
  }
  // الزبون يكتب اسمه أو رقمه: إعادة الرسم تسكّر لوحة المفاتيح على الآيفون، فننتظر
  if (!g.ready && document.activeElement?.closest?.('.qg-sheet form, .qg-wl form')) return;
  render();
}

// ---------------------------------------------------------------- الترحيب: بيانات الزبون والإشعارات (public/js/welcome.js)
/** الناقص من هذا الزبون: بياناته (إلا إذا المقهى يعرفه)، والإشعارات إذا تلفونه يدعمها وما رفضها */
function welcomeNeed(g) {
  const who = me();
  return { data: !g.card && !(who.name && who.phone), push: !pushOn({ kind: 'qr', t: g.token }) && pushSupported() && !iosNeedsInstall() && Notification.permission !== 'denied' };
}
function offerWelcome() {
  const g = G();
  if (g.welcome || !g.menu) return;
  const busyNow = !!(g.sheet || g.review || g.picking || g.confirmTable || g.editing || g.ready || g.cart.length || g.q);
  const kind = nextWelcome(readWelcome(g.menu.shop.name), { now: Date.now(), need: welcomeNeed(g), waiting: waitingOrder(g), busy: busyNow });
  if (!kind) return;
  g.welcome = { kind, need: welcomeNeed(g) };
  markWelcome(g.menu.shop.name, Date.now());
}
const welcomeFields = (small) => `<input name="name" id="wl-name" required minlength="2" maxlength="30" placeholder="اسمك" aria-label="اسمك" autocomplete="given-name" value="${esc(me().name)}">
  <input name="phone" id="wl-phone" required maxlength="20" inputmode="tel" dir="ltr" placeholder="07xx xxx xxxx" aria-label="رقم موبايلك" autocomplete="tel" value="${esc(me().phone)}">${small ? '' : birthdayPicker(me().birthday)}`;
/** ثلاث أشكال لنفس الطلب: شاشة أول فتحة، بطاقة صغيرة فوق المنيو، وبطاقة عضوية. وبعدها خطوة الآيفون */
function welcomeView(g) {
  const { kind, need } = g.welcome;
  const m = g.menu;
  const shop = esc(m.shop.name);
  const later = (t = 'بعدين') => `<button type="button" class="qg-link" data-action="wl-later">${t}</button>`;
  const go = need.push ? `${icon('bell', 'sm')} ${need.data ? 'احفظ وفعّل الإشعارات' : 'فعّل الإشعارات'}` : 'احفظ';
  if (kind === 'ios') {
    return `<div class="qg-scrim" data-action="wl-later"></div><section class="qg-sheet qg-wl" role="dialog" aria-label="الإشعارات على الآيفون">
      <header><b>باقي خطوة حتى توصلك الإشعارات</b><button class="qg-x" data-action="wl-later" aria-label="إغلاق">${icon('x', 'sm')}</button></header>
      <ol class="qg-steps sm"><li><span>1</span><div>اضغط زر المشاركة <b>⎋</b> بالمتصفح</div></li><li><span>2</span><div>اختار <b>إضافة إلى الشاشة الرئيسية</b></div></li><li><span>3</span><div>افتح ${shop} من شاشة تلفونك واسمح بالإشعارات</div></li></ol>
      <button class="qg-btn" data-action="wl-later">تمام</button></section>`;
  }
  if (kind === 'float') {
    const wait = waitingOrder(g);
    return `<section class="qg-wl qg-wl-float" role="dialog" aria-label="كمّل بياناتك"><button class="qg-x" data-action="wl-later" aria-label="بعدين">${icon('x', 'sm')}</button>
      <b>${need.push ? (wait ? 'نخبرك لما يجهز طلبك؟' : `توصلك عروض ${shop}؟`) : 'نسجّل اسمك؟'}</b>
      <span>${need.data ? `اسمك ورقمك${need.push ? ' وضغطة وحدة' : ''}، وما نسألك مرة ثانية.` : 'ضغطة وحدة، حتى لو سكّرت الصفحة.'}</span>
      <form data-form="wl-save">${need.data ? `<div class="qg-wl-two">${welcomeFields(true)}</div>` : ''}<button class="qg-btn" type="submit">${go}</button></form></section>`;
  }
  if (kind === 'gift') {
    const card = m.loyalty && need.data;
    return `<div class="qg-scrim" data-action="wl-later"></div><section class="qg-wl qg-wl-gift" role="dialog" aria-label="بطاقتك">
      <div class="qg-wl-card">${shopLogo(m.shop.logo, 'shop-logo', mark())}<b>${shop}</b><span>${need.data ? 'الاسم: ................' : esc(me().name)}</span></div>
      <h2>${card ? 'بطاقتك ناقصها اسمك' : `خلّيك قريب من ${shop}`}</h2>
      <p>${card ? 'اكتب اسمك ورقمك، ومن أول طلب تبدي نقاطك تنجمع.' : need.push ? 'العروض وتنبيه «طلبك جاهز» يوصلون على تلفونك. توقفها بأي وقت.' : 'اسمك ورقمك مرة وحدة، وطلباتك الجاية أسرع.'}</p>
      <form data-form="wl-save" class="qg-form">${need.data ? welcomeFields(false) : ''}<button class="qg-btn" type="submit">${go}</button></form>${later('مو هسه')}</section>`;
  }
  // ما نوعد بإشعارات إذا المتصفح رافضها
  const notes = need.push || iosNeedsInstall();
  const why = [...(notes ? [['bell', 'ننبهك لما يجهز طلبك']] : []), ...(m.loyalty ? [['star', 'تجمع نقاط على طلباتك']] : []), ...(notes ? [['tag', 'توصلك عروض المقهى']] : [])];
  return `<div class="qg-scrim"></div><section class="qg-sheet qg-wl" role="dialog" aria-label="هلا بيك">
    <div class="qg-wl-head">${shopLogo(m.shop.logo, 'shop-logo', mark())}<div><b>هلا بيك في ${shop}</b><span>${need.data ? 'عرّفنا بنفسك مرة وحدة بس' : 'باقي تسمح بالإشعارات'}</span></div></div>
    ${why.length ? `<ul class="qg-wl-why">${why.map(([ic, t]) => `<li>${icon(ic, 'sm')} ${t}</li>`).join('')}</ul>` : ''}
    <form data-form="wl-save" class="qg-form">${need.data ? welcomeFields(false) : ''}
      <button class="qg-btn" type="submit">${go}</button></form>
    ${need.push ? '<p class="push-small">راح يطلعلك سؤال من التلفون: اضغط «سماح». توقف الإشعارات بأي وقت.</p>' : ''}${later('بعدين، أريد أشوف المنيو')}</section>`;
}

// ---------------------------------------------------------------- تنبيه «طلبك جاهز» (public/js/notify.js)
function notifyReady(o) {
  const g = G();
  const takeaway = g.menu?.table?.takeaway;
  g.ready = { id: o.id, number: o.number, takeaway };
  alertReady({ title: `طلبك جاهز ☕ رقم Q${o.number}`, body: takeaway ? 'تكدر تستلمه من الكاشير هسه.' : `من ${g.menu?.shop?.name ?? 'المقهى'} — بالعافية!`, tag: `qr-${o.id}`, tabTitle: `☕ طلبك جاهز! Q${o.number}` });
}

// الاسم والرقم يُحفظان على جهاز الزبون: الطلب الجاي بلا كتابة، ونفس العميل عند المقهى
const ME_KEY = 'mc_guest_me';
function me() { try { return { name: '', phone: '', birthday: '', ...JSON.parse(localStorage.getItem(ME_KEY) ?? '{}') }; } catch { return { name: '', phone: '', birthday: '' }; } }
function rememberMe(name, phone, birthday) { try { localStorage.setItem(ME_KEY, JSON.stringify({ name: String(name ?? '').trim(), phone: String(phone ?? '').trim(), birthday: birthday || '' })); } catch { /* التخزين ممنوع */ } }
const MONTHS = ['كانون الثاني', 'شباط', 'آذار', 'نيسان', 'أيار', 'حزيران', 'تموز', 'آب', 'أيلول', 'تشرين الأول', 'تشرين الثاني', 'كانون الأول'];
const pad2 = (n) => String(n).padStart(2, '0');
/** يوم وشهر الميلاد (بلا سنة) → «MM-DD»، أو null إن ما اختار الاثنين */
export function birthdayOf(day, month) {
  const d = Number(day), m = Number(month);
  if (!d || !m) return null;
  const max = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
  return d >= 1 && d <= max ? `${pad2(m)}-${pad2(d)}` : null;
}
function birthdayPicker(saved) {
  const [sm, sd] = (saved || '').split('-').map(Number);
  const opt = (v, label, sel) => `<option value="${v}" ${sel ? 'selected' : ''}>${label}</option>`;
  return `<fieldset class="qg-bday"><legend>🎂 ميلادك (اختياري)</legend>
    <select name="bdDay" id="qg-bd-day" aria-label="يوم الميلاد">${opt('', 'اليوم', !sd)}${Array.from({ length: 31 }, (_, i) => opt(i + 1, i + 1, sd === i + 1)).join('')}</select>
    <select name="bdMonth" id="qg-bd-month" aria-label="شهر الميلاد">${opt('', 'الشهر', !sm)}${MONTHS.map((n, i) => opt(i + 1, n, sm === i + 1)).join('')}</select></fieldset>`;
}

const modsOf = (item) => (G().menu.modifiers ?? []).filter((m) => item.modifierIds.includes(m.id));
const lineTotal = (l) => unitPrice(l.price, l.options.map((o) => o.price)) * l.qty;
const cartTotal = () => G().cart.reduce((a, l) => a + lineTotal(l), 0);
const imgOf = (item) => { const im = G().images[item.id]; return im && im.v === item.imageV ? blobUrl(`item:${item.id}`, im.v, im.src) : itemArt(item); };

const STATUS = { cancelled: ['ألغيت هذا الطلب', 'bad', 'x'], pending: ['بانتظار تأكيد الكاشير', 'warn', 'clock'], accepted: ['انقبل وصار يتحضّر', 'ok', 'check'], rejected: ['ما انقبل', 'bad', 'x'], expired: ['انتهت مهلته — اطلب من جديد أو اسأل الكاشير', 'bad', 'clock'] };
// الطلب المقبول يتبع شاشة التحضير: بالدور ← يتحضّر ← جاهز ← سُلّم
const PREP = { new: ['انقبل وبالدور', 'ok', 'check'], preparing: ['يتحضّر هسه', 'ok', 'clock'], ready: ['طلبك جاهز!', 'ready', 'cup'], served: ['سُلّم · بالعافية', 'done', 'check'] };
const waitingOrder = (g) => (g.orders ?? []).some((o) => o.status === 'pending' || (o.status === 'accepted' && ['new', 'preparing'].includes(o.prep?.status)));
// بلا شاشة تحضير يُعلَّم الطلب «مسلَّماً» لحظة قبوله: يبقى «انقبل» لا «سُلّم»
const stateOf = (o) => (o.status === 'accepted' && o.prep?.status === 'served' && String(o.prep.updatedAt) === String(o.decidedAt) ? STATUS.accepted : null)
  || (o.status === 'accepted' && PREP[o.prep?.status]) || STATUS[o.status] || [o.status, '', 'clock'];

/**
 * سطر الشبكة: اسمها، وكلمة السر بزر نسخ إذا صاحب المقهى اختار يظهرها (2026-12-07)،
 * وإلا «اسأل الكاشير عن كلمة السر».
 */
function wifiLine(info) {
  const ssid = info?.wifi ? `<b class="qg-ssid" dir="auto">${esc(info.wifi)}</b>` : '<b>المقهى</b>';
  if (info?.wifiPass) return `اختار شبكة ${ssid} واكتب كلمة السر:
    <span class="qg-pass"><b dir="ltr">${esc(info.wifiPass)}</b><button type="button" data-action="qg-copy-pass">${icon('check', 'sm')} نسخ</button></span>`;
  return `اختار شبكة ${ssid} (اسأل الكاشير عن كلمة السر)`;
}

/**
 * «وصلني عروض المقهى» أعلى المنيو (2026-12-07، افتراضي لكل المنيوات): يطلع لكل زبون ما مشترك بإشعارات هذا المقهى بعد،
 * حتى لو فاتح المنيو من قبل. يختفي بعد الاشتراك، أو أسبوع بزر ✕، أو إذا الإشعارات ممنوعة بالمتصفح.
 */
function pushInvite(g) {
  const where = { kind: 'qr', t: g.token };
  if (g.welcome || pushOn(where) || hidden(`push-${g.token}`)) return '';
  const shop = esc(g.menu?.shop?.name ?? 'المقهى');
  if (iosNeedsInstall()) return `<div class="qg-push">${icon('bell', 'sm')}<div><b>توصلك عروض ${shop} وتنبيه لما يجهز طلبك</b>${iosInstallHint()}</div>${hideBtn(`push-${g.token}`)}</div>`;
  if (!pushSupported() || Notification.permission === 'denied') return '';
  return `<div class="qg-push">${icon('bell', 'sm')}<div><b>خلي توصلك عروض ${shop}</b><span>وتنبيه على تلفونك لما يجهز طلبك، حتى لو سكّرت الصفحة. توقفها بأي وقت.</span></div>
    <button class="qg-push-btn" data-action="qg-push">${icon('bell', 'sm')} فعّل</button>${hideBtn(`push-${g.token}`)}</div>`;
}

/** خطوات الاتصال بواي فاي المقهى (داخل السلة لما الزبون يريد يرسل وهو برا الشبكة) */
function wifiSteps(info) {
  return `<div class="qg-netbox">
    <b>${icon('wifi', 'sm')} حتى ترسل طلبك اتصل بواي فاي المقهى</b>
    <ol class="qg-steps sm">
      <li><span>1</span><div>افتح <b>الإعدادات ← Wi-Fi</b> بموبايلك</div></li>
      <li><span>2</span><div>${wifiLine(info)}</div></li>
      <li><span>3</span><div>إذا مشغّل <b>بيانات الموبايل</b>، طفّيها شوية</div></li></ol>
    <button type="button" class="qg-btn" data-action="qg-netcheck">${icon('wifi', 'sm')} اتصلت، كمّل الطلب</button>
    <p class="qg-alt">سلتك محفوظة. وتگدر تطلب من الكاشير مباشرة هم.</p></div>`;
}

/** شاشة «مو على شبكة المقهى» وباقي الأسباب: مرتبة، بالسبب والخطوات */
function blockedView(g) {
  const info = g.info;
  const shop = info?.shop?.name ? `<div class="qg-brand">${shopLogo(info.shop.logo, 'shop-logo qg-logo-sm', mark())}<b>${esc(info.shop.name)}</b>${info.table?.name ? `<span>${info.table.takeaway ? 'طلب سفري' : esc(info.table.name)}</span>` : ''}</div>` : '';
  if (g.error === 'QR_NOT_ON_NETWORK') {
    return `<div class="qg qg-gate">${shop}
      <div class="qg-gate-card">
        <svg class="qg-wifi" viewBox="0 0 120 96" aria-hidden="true"><path d="M8 34a74 74 0 0 1 104 0" /><path d="M24 50a52 52 0 0 1 72 0" /><path d="M40 66a30 30 0 0 1 40 0" /><circle cx="60" cy="82" r="7" /></svg>
        <h1>اتصل بواي فاي المقهى حتى تطلب</h1>
        <p>حتى نضمن إنّ الطلبات تجي من داخل المقهى، الطلب من الموبايل يشتغل بس على شبكة ${info?.shop?.name ? `<b>${esc(info.shop.name)}</b>` : 'المقهى'}.</p>
        <ol class="qg-steps">
          <li><span>1</span><div>افتح <b>الإعدادات ← Wi-Fi</b> بموبايلك</div></li>
          <li><span>2</span><div>${wifiLine(info)}</div></li>
          <li><span>3</span><div>إذا مشغّل <b>بيانات الموبايل</b>، طفّيها شوية</div></li>
          <li><span>4</span><div>ارجع هنا واضغط «حاول مرة ثانية»</div></li>
        </ol>
        <button class="qg-btn" data-action="qg-retry">${icon('wifi', 'sm')} حاول مرة ثانية</button>
        <p class="qg-alt">تگدر تطلب من الكاشير مباشرة هم.</p>
      </div></div>`;
  }
  const [ic, title, text] = ERR[g.error] ?? ['alert', 'تعذّر تحميل القائمة', 'تأكد من الاتصال بالإنترنت وحاول مرة ثانية.'];
  return `<div class="qg qg-gate">${shop}<div class="qg-gate-card"><span class="qg-ic">${icon(ic)}</span><h1>${title}</h1><p>${text}</p>
    <button class="qg-btn" data-action="qg-retry">حاول مرة ثانية</button></div></div>`;
}

export function guestView() {
  const g = G();
  if (g.menu === undefined) return '<div class="qg qg-gate"><div class="qg-loading">جارٍ تحميل المنيو…</div></div>';
  if (!g.menu) return blockedView(g);
  const m = g.menu;
  const count = g.cart.reduce((a, l) => a + l.qty, 0);
  const cats = m.categories.filter((c) => m.items.some((i) => i.categoryId === c.id));
  const takeaway = m.table.takeaway;
  const row = (i) => {
    const out = i.variants.every((v) => v.soldOut);
    const prices = [...new Set(i.variants.filter((v) => !v.soldOut).map((v) => v.price))].sort((a, b) => a - b);
    const src = imgOf(i);
    const inCart = g.cart.filter((l) => l.itemName === i.name).reduce((a, l) => a + l.qty, 0);
    const sizes = i.variants.length > 1 ? i.variants.map((v) => esc(v.name)).filter(Boolean).join(' · ') : '';
    return `<button class="qg-card ${out ? 'out' : ''} ${src ? 'has-img' : ''}" data-action="qg-open" data-id="${i.id}" ${out ? 'disabled' : ''} style="--c: var(--tile-${esc(i.color ?? 'olive')}, #0a7c55)" aria-label="${esc(i.name)}">
      ${src ? `<img class="qg-card-media" src="${src}" alt="">` : `<span class="qg-card-media qg-card-emoji" aria-hidden="true">${esc(itemEmoji(i, cats.find((c) => c.id === i.categoryId)?.name))}</span>`}
      ${inCart ? `<span class="qg-card-count">${inCart} بالسلة</span>` : ''}
      ${out ? '<span class="qg-card-out">نفد</span>' : ''}
      <span class="qg-card-info"><b>${esc(i.name)}</b>${sizes ? `<small>${sizes}</small>` : ''}
        <span class="qg-card-foot"><span class="qg-card-price">${out ? '—' : `${prices.length > 1 ? '<small>من</small> ' : ''}${money(prices[0])}`}</span>${out ? '' : `<span class="qg-card-add">${icon('plus', 'sm')}</span>`}</span></span>
    </button>`;
  };
  // تذكرة الطاولة انسدّت (انباعت عند الكاشير): الزبون ما عاد على أي طاولة، والطلبات القديمة تختفي
  const latest = g.orders[0];
  const closed = !!(latest && latest.status === 'accepted' && latest.closed);
  const live = g.orders.filter((o) => !o.closed);
  const liveTable = live.find((o) => o.status === 'accepted')?.tableName;
  const q = (g.q ?? '').trim();
  const match = (i) => !q || i.name.includes(q) || (i.variants ?? []).some((v) => (v.name ?? '').includes(q));
  const shown = cats.map((c) => ({ c, items: m.items.filter((i) => i.categoryId === c.id && match(i)) })).filter((x) => x.items.length);
  return `<div class="qg">
    <header class="qg-hero"><div class="qg-cover" aria-hidden="true"></div>
      <div class="qg-id">${shopLogo(m.shop.logo, 'qg-logo', `<span class="qg-logo qg-logo-fb">${mark()}</span>`)}
        <h1>${esc(m.shop.name)}</h1>
        <div class="qg-chips">${closed && !takeaway ? `<span class="qg-where off">${icon('check', 'sm')} ما عندك طاولة مفتوحة</span>` : `<button class="qg-where" data-action="qg-pick" aria-label="غيّر الطاولة أو سفري">${takeaway ? `${icon('sale', 'sm')} طلب سفري` : `${icon('table', 'sm')} ${esc(liveTable ?? m.table.name)}`}<small>غيّر</small></button>`}<span class="qg-chip">${icon('cash', 'sm')} الدفع عند الكاشير</span></div>
        <ol class="qg-how"><li><b>1</b>اختار</li><li><b>2</b>أضف للسلة</li><li><b>3</b>أرسل${takeaway ? ' واستلم' : ''}</li></ol></div></header>
    ${pushInvite(g)}
    ${g.canOrder === false ? `<div class="qg-netnote">${icon('wifi', 'sm')}<span>تتصفح المنيو من برا المقهى. حتى ترسل طلب اتصل بواي فاي ${g.info?.wifi ? `<b dir="auto">${esc(g.info.wifi)}</b>` : 'المقهى'}.</span></div>` : ''}
    ${closed ? `<section class="qg-orders"><div class="qg-order closed"><span class="qg-oi">${icon('check', 'sm')}</span><div><b>${takeaway ? 'انسدّ طلبك · بالعافية' : `انسدّ حسابك على ${esc(latest.tableName)} · شكراً لزيارتك`}</b>
      <span>${takeaway ? 'إذا تريد شي ثاني اطلب من المنيو.' : 'ما عندك طاولة مفتوحة هسه. إذا تريد تطلب مرة ثانية اختار من المنيو.'}</span></div></div></section>` : ''}
    ${live.length ? `<section class="qg-orders">${live.slice(0, 3).map((o) => { const [t, cls, ic] = stateOf(o); return `<div class="qg-order ${cls}"><span class="qg-oi">${icon(ic, 'sm')}</span><div><b>${t}${o.number ? ` · رقم طلبك Q${o.number}` : ''}</b>
      <span>${o.prep?.status === 'ready' ? (takeaway ? 'استلمه من الكاشير' : 'يوصلك هسه') : `${o.lines.reduce((a, l) => a + l.qty, 0)} صنف · ${money(o.total)}`}${o.reason ? ` · ${esc(o.reason)}` : ''}${o.rev > 1 && o.status === 'pending' ? ' · معدّل' : ''}</span>
      ${editable(o) ? `<div class="qg-edit-row"><button data-action="qg-edit" data-id="${o.id}">${icon('edit', 'sm')} عدّل الطلب</button><button class="ghost" data-action="qg-cancel" data-id="${o.id}">${g.confirmCancel === o.id ? 'اضغط مرة ثانية للإلغاء' : 'إلغاء'}</button><span class="qg-left" data-until="${o.until}">${leftText(o.until)}</span></div>` : ''}</div></div>`; }).join('')}
      ${waitingOrder(g) && canNotify() && Notification.permission === 'default' && !pushOn({ kind: 'qr', t: g.token }) ? `<button class="qg-notify" data-action="qg-notify">${icon('alert', 'sm')} نبهني على التلفون لما يجهز</button><p class="push-small">وراح توصلك عروض المقهى؛ تقدر توقفها بأي وقت من إعدادات الإشعارات بتلفونك.</p>`
        : waitingOrder(g) ? `<p class="qg-keep">${icon('alert', 'sm')} خلي الصفحة مفتوحة: ننبهك بصوت لما يجهز طلبك</p>` : ''}</section>` : ''}
    ${g.ready ? readyOverlay(`Q${g.ready.number}`, g.ready.takeaway ? 'تفضل استلمه من الكاشير' : 'يوصلك للطاولة هسه', 'qg-ready-ok') : ''}
    ${g.card ? `<div class="qg-card-wrap">${loyaltyCard(g.card, { compact: true })}</div>` : ''}
    <div class="qg-sticky"><label class="qg-search">${icon('search', 'sm')}<input id="qg-q" type="search" placeholder="دوّر بالمنيو…" value="${esc(g.q ?? '')}" data-input="qg-q" autocomplete="off" enterkeyhint="search"></label>
      ${q ? '' : `<nav class="qg-cats" aria-label="أقسام المنيو">${cats.map((c) => `<button class="${c.id === (g.activeCat ?? cats[0]?.id) ? 'on' : ''}" data-action="qg-cat" data-id="${c.id}">${esc(c.name)}</button>`).join('')}</nav>`}</div>
    <main class="qg-menu">${shown.length ? shown.map(({ c, items }) => `<section class="qg-sec" id="qg-sec-${c.id}" data-cat="${c.id}"><h2><span>${esc(c.name)}</span><small>${items.length}</small></h2>
      <div class="qg-grid">${items.map(row).join('')}</div></section>`).join('') : `<p class="qg-empty">ما لكينا «${esc(q)}» بالمنيو</p>`}
      <p class="qg-foot">${mark()} يعمل بـ مور كاش</p></main>
    ${count ? `<div class="qg-bar"><button data-action="qg-review"><span class="qg-count">${count}</span> ${g.editing ? 'ارجع لتعديل طلبك' : 'عرض السلة'} <b>${money(cartTotal())}</b></button></div>` : ''}
    ${g.sheet ? itemSheet(g) : ''}${g.review ? reviewSheet(g) : ''}${g.picking ? placesSheet(g) : ''}${g.confirmTable ? confirmTableSheet(g) : ''}${g.welcome && !g.ready && !(g.welcome.kind === 'float' && count) && !g.review && !g.sheet && !g.picking && !g.confirmTable ? welcomeView(g) : ''}
  </div>`;
}

function itemSheet(g) {
  const sh = g.sheet;
  const item = g.menu.items.find((i) => i.id === sh.itemId);
  const v = item.variants.find((x) => x.id === sh.variantId);
  const groups = modsOf(item);
  const opts = groups.flatMap((gr) => gr.options).filter((o) => sh.options.includes(o.id));
  const total = unitPrice(v.price, opts.map((o) => o.price)) * sh.qty;
  const src = imgOf(item);
  const catName = g.menu.categories.find((c) => c.id === item.categoryId)?.name;
  return `<div class="qg-scrim" data-action="qg-close"></div><section class="qg-sheet" role="dialog" aria-label="${esc(item.name)}">
    <div class="qg-sheet-hero" style="--c: var(--tile-${esc(item.color ?? 'olive')}, #0a7c55)">${src ? `<img src="${src}" alt="">` : `<span aria-hidden="true">${esc(itemEmoji(item, catName))}</span>`}</div>
    <header><b>${esc(item.name)}</b><button class="qg-x" data-action="qg-close" aria-label="إغلاق">${icon('x', 'sm')}</button></header>
    ${item.variants.length > 1 ? `<h3>الحجم</h3><div class="qg-choices">${item.variants.map((x) => `<button class="${x.id === sh.variantId ? 'on' : ''}" data-action="qg-variant" data-id="${x.id}" ${x.soldOut ? 'disabled' : ''}>${esc(x.name || 'عادي')}<small>${x.soldOut ? 'نفد' : money(x.price)}</small></button>`).join('')}</div>` : ''}
    ${groups.map((gr) => `<h3>${esc(gr.name)}${gr.required ? ' <span class="qg-req">مطلوب</span>' : gr.selection === 'single' ? '' : ' <span class="muted">(اختياري)</span>'}</h3>
      <div class="qg-choices">${gr.options.map((o) => `<button class="${sh.options.includes(o.id) ? 'on' : ''}" data-action="qg-opt" data-g="${gr.id}" data-id="${o.id}">${esc(o.name)}${o.price ? `<small>+${money(o.price)}</small>` : ''}</button>`).join('')}</div>`).join('')}
    <h3>ملاحظة</h3><input id="qg-note" maxlength="120" placeholder="مثلاً: سكر قليل" value="${esc(sh.note ?? '')}" data-input="qg-note">
    <footer><div class="qg-step"><button data-action="qg-qty" data-d="-1" aria-label="أقل">${icon('minus', 'sm')}</button><b>${sh.qty}</b><button data-action="qg-qty" data-d="1" aria-label="أكثر">${icon('plus', 'sm')}</button></div>
      <button class="qg-btn" data-action="qg-add">أضف للسلة · ${money(total)}</button></footer></section>`;
}

function cartList(g) {
  return `<ul class="qg-cart">${g.cart.map((l, i) => `<li><div><b>${esc(l.itemName)}</b>${l.variantName ? ` <small>${esc(l.variantName)}</small>` : ''}
      ${l.options.length ? `<div class="muted small">${l.options.map((o) => esc(o.name)).join(' · ')}</div>` : ''}${l.note ? `<div class="small">✎ ${esc(l.note)}</div>` : ''}</div>
      <div class="qg-step sm"><button data-action="qg-line" data-i="${i}" data-d="-1" aria-label="أقل" ${g.editing && g.cart.length === 1 && l.qty === 1 ? 'disabled' : ''}>${icon(l.qty > 1 ? 'minus' : 'trash', 'sm')}</button><b>${l.qty}</b><button data-action="qg-line" data-i="${i}" data-d="1" aria-label="أكثر">${icon('plus', 'sm')}</button></div>
      <b class="num">${money(lineTotal(l))}</b></li>`).join('')}</ul>`;
}

async function actionsPick() {
  const g = G();
  g.picking = true; g.review = false; g.places = null; render();
  try { g.places = await get('/api/qr/places', { t: g.token, g: guestId() }); } catch { g.places = []; toast('ما كدرنا نجيب الطاولات', 'bad'); }
  render();
}

/** «وين قاعد؟»: سفري أو أي طاولة بالمقهى — الرابط المحفوظ ما يربط الزبون بطاولة وحدة */
function placesSheet(g) {
  const list = g.places;
  const body = !list ? '<p class="muted">جارٍ التحميل…</p>' : !list.length ? '<p class="muted">ما في طاولات بعد.</p>'
    : `<div class="qg-places">${list.map((p) => `<button class="qg-place ${p.takeaway ? 'away' : ''} ${p.current ? 'on' : ''} ${p.busy ? 'busy' : ''}" data-action="qg-place" data-t="${esc(p.token)}">
        ${icon(p.takeaway ? 'sale' : 'table', 'sm')}<b>${esc(p.name)}</b>${p.current ? `<small>${icon('check', 'sm')} هسه</small>` : p.busy ? '<small class="busy">عليها حساب مفتوح</small>' : ''}</button>`).join('')}</div>`;
  return `<div class="qg-scrim" data-action="qg-pick-close"></div><section class="qg-sheet" role="dialog" aria-label="وين قاعد؟">
    <header><b>وين قاعد؟</b><button class="qg-x" data-action="qg-pick-close" aria-label="إغلاق">${icon('x', 'sm')}</button></header>
    <p class="muted small" style="margin:0 0 10px">اختار طاولتك، أو «سفري» إذا تريد تاخذ طلبك وتطلع. سلتك تبقى مثل ما هي.</p>${body}</section>`;
}

/** الطاولة المختارة عليها حساب مفتوح لغيره (طلب المالك 2026-12-07): يأكد إنه فعلاً عليها، وطلبه يصير حساب منفصل (لا ينضاف لحساب غيره أبداً) */
function confirmTableSheet(g) {
  const c = g.confirmTable;
  return `<div class="qg-scrim" data-action="qg-bill-cancel"></div><section class="qg-sheet qg-confirm" role="alertdialog" aria-label="تأكيد الطاولة">
    <header><b>${icon('table', 'sm')} أنت فعلاً على ${esc(c.name)}؟</b><button class="qg-x" data-action="qg-bill-cancel" aria-label="إغلاق">${icon('x', 'sm')}</button></header>
    <p>على <b>${esc(c.name)}</b> حساب مفتوح لزبون ثاني. إذا أنت قاعد عليها، طلبك ينفتحله <b>حساب منفصل</b> باسمك.</p>
    <button class="qg-btn" data-action="qg-bill" data-mode="separate">${icon('check', 'sm')} إي، أنا على ${esc(c.name)} · حساب منفصل</button>
    <button class="qg-link" data-action="qg-bill-other">لا، أختار طاولة ثانية</button></section>`;
}

function reviewSheet(g) {
  if (g.editing) return editSheet(g);
  return `<div class="qg-scrim" data-action="qg-close"></div><section class="qg-sheet" role="dialog" aria-label="سلتك">
    <header><b>سلتك</b><button class="qg-x" data-action="qg-close" aria-label="إغلاق">${icon('x', 'sm')}</button></header>
    ${cartList(g)}
    <form data-form="qg-send" class="qg-form" data-keep>
      <input name="name" id="qg-name" maxlength="30" placeholder="${g.menu.table.takeaway ? 'اسمك (حتى نناديك من يجهز)' : 'اسمك (اختياري)'}" autocomplete="given-name" value="${esc(me().name)}" ${g.menu.table.takeaway ? 'required minlength="2"' : ''}>
      <input name="phone" id="qg-phone" maxlength="20" inputmode="tel" dir="ltr" autocomplete="tel" value="${esc(me().phone)}" placeholder="${g.menu.loyalty ? 'رقم موبايلك: تجمع نقاط على طلباتك' : 'رقم موبايلك (اختياري)'}">
      ${birthdayPicker(me().birthday)}
      <input name="note" id="qg-onote" maxlength="200" placeholder="ملاحظة للطلب (اختياري)">
      <div class="qg-for">${icon(g.menu.table.takeaway ? 'sale' : 'table', 'sm')}<span>طلبك لـ <b>${g.menu.table.takeaway ? 'سفري' : esc(g.menu.table.name)}</b>${g.bill?.[g.token] === 'separate' ? ' · حساب منفصل' : ''}</span><button type="button" data-action="qg-pick">غيّر</button></div>
      ${g.canOrder === false ? wifiSteps(g.info) : `<button class="qg-btn" type="submit" ${state.busy ? 'disabled' : ''}>أرسل الطلب · ${money(cartTotal())}</button>`}
      <p class="muted small">${g.menu.table.takeaway ? 'يوصل طلبك للكاشير، ونناديك باسمك من يجهز. الدفع عند الاستلام.' : 'يوصل طلبك للكاشير، ومن يقبله يبدأ التحضير. الدفع عند الكاشير.'} تگدر تعدّله أو تلغيه خلال أول دقيقة.</p></form></section>`;
}

/** تعديل طلب مرسَل: نفس السلة، والكاشير يتبلّغ بالتعديل. «أضف من المنيو» يسكّر النافذة والسلة تبقى */
function editSheet(g) {
  const o = g.orders.find((x) => x.id === g.editing.id);
  return `<div class="qg-scrim" data-action="qg-close"></div><section class="qg-sheet" role="dialog" aria-label="عدّل طلبك">
    <header><b>عدّل طلبك</b><span class="qg-left" data-until="${o?.until ?? 0}">${leftText(o?.until ?? 0)}</span><button class="qg-x" data-action="qg-close" aria-label="إغلاق">${icon('x', 'sm')}</button></header>
    ${cartList(g)}
    <button class="qg-more" data-action="qg-close">${icon('plus', 'sm')} أضف من المنيو</button>
    <form data-form="qg-send" class="qg-form" data-keep>
      <input name="note" id="qg-onote" maxlength="200" placeholder="ملاحظة للطلب (اختياري)" value="${esc(g.editing.note ?? '')}">
      <button class="qg-btn" type="submit" ${state.busy ? 'disabled' : ''}>احفظ التعديل · ${money(cartTotal())}</button>
      <button class="qg-link" type="button" data-action="qg-edit-stop">تراجع بدون تعديل</button>
      <p class="muted small">الكاشير يشوف إنك عدّلت الطلب. بعد الدقيقة أو من يقبله الكاشير ما يتعدّل.</p></form></section>`;
}

// ---------------------------------------------------------------- تعديل الطلب خلال أول دقيقة
const editable = (o) => o.status === 'pending' && o.until > Date.now();
function leftText(until) {
  const sec = Math.max(0, Math.ceil((until - Date.now()) / 1000));
  return `⏱ ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}
let ticker = null;
/** العدّاد يتحدّث كل ثانية بلا إعادة رسم (حتى ما ينقطع الكتابة)، ومن تخلص المهلة نعيد الرسم مرة */
function tick() {
  clearInterval(ticker);
  if (!G().orders.some(editable)) return;
  ticker = setInterval(() => {
    if (!location.hash.startsWith('#/q/')) { clearInterval(ticker); return; }
    for (const el of document.querySelectorAll('.qg-left[data-until]')) el.textContent = leftText(Number(el.dataset.until));
    if (!G().orders.some(editable)) {
      clearInterval(ticker);
      if (G().editing) stopEditing('خلصت دقيقة التعديل — إذا تريد تغيّر شي كلّم الكاشير');
      render();
    }
  }, 1000);
}
function stopEditing(msg) {
  const g = G();
  if (!g.editing) return;
  g.cart = g.editing.savedCart ?? [];
  g.editing = null;
  g.review = false;
  if (msg) toast(msg, 'bad');
}
// المنيو → سطر السلة (السعر والإضافات من المنيو الحالي؛ الخادم يعيد التسعير على أي حال)
function cartLineOf(l) {
  const item = G().menu.items.find((i) => i.variants.some((v) => v.id === l.variantId));
  const v = item?.variants.find((x) => x.id === l.variantId);
  if (!v) return null;
  const options = (G().menu.modifiers ?? []).flatMap((m) => m.options).filter((o) => l.modifierOptionIds.includes(o.id));
  return { variantId: v.id, itemName: item.name, variantName: v.name, price: v.price, options, qty: l.qty, note: l.note ?? null };
}
function editFailed(e) {
  if (e.code === 'QR_EDIT_CLOSED') stopEditing('خلصت دقيقة التعديل — إذا تريد تغيّر شي كلّم الكاشير');
  else if (e.code === 'QR_ALREADY_DECIDED') stopEditing('الكاشير استلم طلبك قبل التعديل — إذا تريد تغيّر شي كلّمه');
  else if (e.code === 'QR_EXPIRED') stopEditing('انتهت مهلة هذا الطلب');
  else if (e.code === 'QR_NOT_ON_NETWORK') { G().canOrder = false; toast('حتى تعدّل أو تلغي اتصل بواي فاي المقهى', 'bad'); }
  else throw e;
  render();
}
const linesOut = (cart) => cart.map((l) => ({ variantId: l.variantId, qty: l.qty, modifierOptionIds: l.options.map((o) => o.id), note: l.note }));

on({
  'qg-retry': () => { G().menu = undefined; render(); loadMenu(); },
  'qg-cat': (el) => {
    document.getElementById(`qg-sec-${el.dataset.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    G().activeCat = el.dataset.id;
    markCat(el.dataset.id);
  },
  'qg-open': (el) => {
    const g = G();
    const item = g.menu.items.find((i) => i.id === el.dataset.id);
    const v = item.variants.find((x) => !x.soldOut) ?? item.variants[0];
    // الاختيار الأول من كل مجموعة مطلوبة جاهز مسبقاً
    const options = modsOf(item).filter((m) => m.required).map((m) => m.options[0]?.id).filter(Boolean);
    g.sheet = { itemId: item.id, variantId: v.id, options, qty: 1, note: '' };
    render();
  },
  'qg-close': () => { const g = G(); g.sheet = null; g.review = false; render(); },
  'qg-pick': () => actionsPick(),
  'qg-pick-close': () => { G().picking = false; render(); },
  'qg-bill': (el) => {
    const g = G();
    const c = g.confirmTable;
    if (!c) return;
    g.bill = { ...(g.bill ?? {}), [c.token]: 'separate' };
    g.confirmTable = null;
    toast(`تمام، حساب منفصل على ${c.name}`, 'ok');
    if (c.token !== g.token) { g.switchTo = c.token; g.review = g.cart.length > 0; location.hash = `#/q/${c.token}`; return; }
    // رجع يرسل نفس الطلب
    g.review = g.cart.length > 0; render();
    if (c.resend) requestAnimationFrame(() => document.querySelector('form[data-form="qg-send"] button[type=submit]')?.click());
  },
  'qg-bill-cancel': () => { G().confirmTable = null; render(); },
  'qg-bill-other': () => { const g = G(); g.confirmTable = null; actionsPick(); },
  'qg-place': (el) => {
    const g = G();
    const t = el.dataset.t;
    g.picking = false;
    const p = g.places?.find((x) => x.token === t);
    // مشغولة بحساب غيره: نأكد أولاً (حتى لو هي طاولته الحالية)
    if (p?.busy && !g.bill?.[t]) { g.confirmTable = { token: t, name: p.name }; render(); return; }
    if (!t || t === g.token) { render(); return; }
    g.switchTo = t;
    g.review = g.cart.length > 0; // يرجع للسلة إذا عنده أصناف
    toast(p ? (p.takeaway ? 'صار طلبك سفري' : `صرت على ${p.name}`) : 'تم', 'ok');
    location.hash = `#/q/${t}`;
  },
  'qg-variant': (el) => { G().sheet.variantId = el.dataset.id; render(); },
  'qg-opt': (el) => {
    const g = G();
    const gr = g.menu.modifiers.find((m) => m.id === el.dataset.g);
    const sh = g.sheet;
    const id = el.dataset.id;
    if (gr.selection === 'single') {
      const others = gr.options.map((o) => o.id);
      const had = sh.options.includes(id);
      sh.options = sh.options.filter((x) => !others.includes(x));
      if (!had || gr.required) sh.options.push(id);
    } else sh.options = sh.options.includes(id) ? sh.options.filter((x) => x !== id) : [...sh.options, id];
    render();
  },
  'qg-note': (el) => { if (G().sheet) G().sheet.note = el.value; },
  'qg-q': (el) => { G().q = el.value; render(); },
  'qg-qty': (el) => { const sh = G().sheet; sh.qty = Math.min(20, Math.max(1, sh.qty + Number(el.dataset.d))); render(); },
  'qg-add': () => {
    const g = G();
    const sh = g.sheet;
    const item = g.menu.items.find((i) => i.id === sh.itemId);
    const missing = modsOf(item).find((m) => m.required && !m.options.some((o) => sh.options.includes(o.id)));
    if (missing) { toast(`اختر ${missing.name}`, 'bad'); return; }
    const v = item.variants.find((x) => x.id === sh.variantId);
    const options = modsOf(item).flatMap((m) => m.options).filter((o) => sh.options.includes(o.id));
    g.cart.push({ variantId: v.id, itemName: item.name, variantName: v.name, price: v.price, options, qty: sh.qty, note: sh.note?.trim() || null });
    g.sheet = null;
    toast('انضاف للسلة', 'ok');
    render();
  },
  'qg-review': () => { G().review = true; G().clientId ??= uidv(); render(); },
  'qg-line': (el) => {
    const g = G();
    const l = g.cart[Number(el.dataset.i)];
    l.qty += Number(el.dataset.d);
    if (l.qty <= 0) g.cart.splice(Number(el.dataset.i), 1);
    else l.qty = Math.min(20, l.qty);
    if (!g.cart.length) g.review = false;
    render();
  },
  'qg-edit': (el) => {
    const g = G();
    const o = g.orders.find((x) => x.id === el.dataset.id);
    if (!o || !editable(o)) return;
    const cart = o.lines.map(cartLineOf).filter(Boolean);
    if (!cart.length) { toast('أصناف هذا الطلب ما عادت بالمنيو — كلّم الكاشير', 'bad'); return; }
    g.editing = { id: o.id, note: o.note, clientId: uidv(), savedCart: g.editing ? g.editing.savedCart : g.cart };
    g.cart = cart;
    g.review = true;
    render();
  },
  'qg-edit-stop': () => { stopEditing(); render(); },
  'qg-cancel': (el) => busy(async () => {
    const g = G();
    if (g.confirmCancel !== el.dataset.id) { g.confirmCancel = el.dataset.id; render(); return; }
    g.confirmCancel = null;
    try {
      await post('/api/qr/edit', { t: g.token, guestId: guestId(), orderId: el.dataset.id, clientId: uidv(), cancel: true });
      if (g.editing?.id === el.dataset.id) stopEditing();
      toast('انلغى طلبك، والكاشير تبلّغ', 'ok');
    } catch (e) { editFailed(e); }
    await loadStatus();
  }),
  'wl-later': () => { G().welcome = null; render(); },
  'wl-save': async (_el, _e, d) => {
    const g = G();
    const { need } = g.welcome ?? {};
    if (!need) return;
    if (need.data) {
      const phone = cleanPhone(d.phone);
      if (String(d.name ?? '').trim().length < 2) { toast('اكتب اسمك', 'bad'); document.getElementById('wl-name')?.focus(); return; }
      if (!phone) { toast('رقم الموبايل مو صحيح', 'bad'); document.getElementById('wl-phone')?.focus(); return; }
      const birthday = d.bdDay === undefined ? me().birthday : birthdayOf(d.bdDay, d.bdMonth);
      if ((d.bdDay || d.bdMonth) && !birthday) { toast('اختار يوم وشهر ميلادك الاثنين، أو خلّهم فارغين', 'bad'); return; }
      rememberMe(d.name, phone, birthday);
    }
    document.activeElement?.blur?.();
    // الإذن لازم ينطلب من نفس اللمسة: قبل أي انتظار
    g.welcome = need.data && iosNeedsInstall() ? { kind: 'ios', need } : null;
    if (need.push) await askNotify({ kind: 'qr', t: g.token, g: guestId() }, { okText: 'تمام، راح يوصلك لما يجهز طلبك وعروض المقهى' });
    else { toast(`هلا ${String(d.name ?? '').trim()}`, 'ok'); render(); }
  },
  'qg-notify': () => askNotify({ kind: 'qr', t: G().token, g: guestId() }, { okText: 'تمام، راح يوصلك إشعار لما يجهز وبعروض المقهى' }),
  'qg-ready-ok': () => { G().ready = null; restoreTitle(); render(); },
  'qg-push': () => askNotify({ kind: 'qr', t: G().token, g: guestId() }, { okText: 'تمام، راح توصلك عروض المقهى وتنبيه لما يجهز طلبك' }),
  'qg-copy-pass': async () => {
    try { await navigator.clipboard.writeText(G().info?.wifiPass ?? ''); toast('انسخت كلمة السر', 'ok'); } catch { toast('انسخها يدوياً', 'bad'); }
  },
  // «اتصلت»: نعيد فحص الشبكة بلا ما تضيع السلة
  'qg-netcheck': () => busy(async () => {
    const g = G();
    try { g.info = await get('/api/qr/info', { t: g.token }); g.canOrder = g.info.canOrder ?? g.info.onNetwork; } catch { /* نبقى كما نحن */ }
    toast(g.canOrder ? 'تمام، صرت على شبكة المقهى. أرسل طلبك' : 'بعدك مو على شبكة المقهى', g.canOrder ? 'ok' : 'bad');
    render();
  }),
  'qg-send': (_el, _e, d) => busy(async () => {
    unlockAudio();
    const g = G();
    if (g.menu.table.takeaway && String(d.name ?? '').trim().length < 2) { toast('اكتب اسمك حتى نناديك من يجهز طلبك', 'bad'); document.getElementById('qg-name')?.focus(); return; }
    if (g.editing) {
      try {
        await post('/api/qr/edit', { t: g.token, guestId: guestId(), orderId: g.editing.id, clientId: g.editing.clientId, note: d.note || null, lines: linesOut(g.cart) });
        stopEditing();
        toast('انحفظ التعديل، والكاشير تبلّغ', 'ok');
      } catch (e) { editFailed(e); }
      await loadStatus();
      return;
    }
    const birthday = birthdayOf(d.bdDay, d.bdMonth);
    if ((d.bdDay || d.bdMonth) && !birthday) { toast('اختار يوم وشهر ميلادك الاثنين، أو خلّهم فارغين', 'bad'); document.getElementById(d.bdDay ? 'qg-bd-month' : 'qg-bd-day')?.focus(); return; }
    g.clientId ??= uidv();
    try {
      await post('/api/qr/order', {
        t: g.token, guestId: guestId(), clientId: g.clientId, name: d.name || null, phone: d.phone || null, birthday, note: d.note || null,
        lines: linesOut(g.cart), ...(g.bill?.[g.token] ? { bill: g.bill[g.token] } : {}),
      });
    } catch (e) {
      // الطاولة عليها حساب مفتوح لغيره: نسأله (حساب منفصل أو ويّاهم) ثم يرجع يرسل بنفس السلة
      if (e.code === 'QR_TABLE_BUSY') { g.confirmTable = { token: g.token, name: e.detail || g.menu.table.name, resend: true }; render(); return; }
      // طلع من شبكة المقهى (أو صاحب المقهى رجّع الطلب للواي فاي فقط): السلة تبقى وتطلع خطوات الاتصال
      if (e.code === 'QR_NOT_ON_NETWORK') { g.canOrder = false; render(); return; }
      if (ERR[e.code]) { g.menu = null; g.error = e.code; render(); return; }
      throw e;
    }
    Object.assign(g, { cart: [], review: false, clientId: null });
    rememberMe(d.name, d.phone, birthday);
    toast('وصل طلبك للكاشير', 'ok');
    await loadStatus();
  }),
});
