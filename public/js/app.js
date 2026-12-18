// التشغيل، التوجيه، شاشتا الإعداد والدخول، والهيكل العام.
import { esc, time } from '../../shared/format.js';
import { get, post } from './api.js';
import { icon } from './icons.js';
import { bindEvents, busy, can, errorText, fail, initials, on, render, set, setViews, state, toast } from './ui.js';
import * as pos from './views/pos.js';
import * as receipts from './views/receipts.js';
import * as ops from './views/ops.js';
import * as admin from './views/admin.js';
import * as account from './views/account.js';
import * as platform from './views/platform.js';
import * as cancel from './views/cancel.js';
import * as hr from './views/hr.js';
import * as kiosk from './views/kiosk.js';
import * as subscription from './views/subscription.js';
import * as site from './views/site.js';
import * as qrGuest from './views/qr-guest.js';
import * as pager from './views/pager.js';
import * as cardPage from './views/cardpage.js';
import { applyTheme, isDark, setUserTheme } from './theme.js';
import { shopLogo } from './brand.js';
import * as menuImport from './views/menu-import.js';
import { lockTag, lockedView, locked } from './plan.js';
import { mark } from './brand.js';
import { flushSales, initOffline, rememberSession, savedSession } from './offline.js';

const modules = [pos, receipts, ops, admin, account, platform, cancel, hr, kiosk, subscription, menuImport];
const routes = Object.assign({}, ...modules.map((m) => m.routes ?? {}));
const modals = Object.assign({}, ...modules.map((m) => m.modals ?? {}));

const NAV = [
  ['pos', 'البيع', 'sale', 'pos.sell'],
  ['receipts', 'الإيصالات', 'receipt', 'receipts.view'],
  ['kds', 'التحضير', 'cup', 'kds.use'],
  ['shift', 'الوردية', 'clock', 'shift.manage'],
  ['customers', 'العملاء', 'users', 'customers.manage'],
  ['admin', 'الإدارة', 'chart', 'admin.reports'],
  ['me', 'سجلي', 'user', null, 'hr'], // لكل موظف: حضوره وحوافزه وإجازاته (ضمن الموارد البشرية)
];
const allowedNav = (p) => !p || can(p);
// «سجلي» يظهر فقط إن فتحه المسؤول للموظف (الخادم يرجع locked بدونه)
const meHidden = (r) => r === 'me' && state.me?.locked === true;

function defaultRoute() {
  return NAV.find(([r, , , p]) => r !== 'me' && can(p))?.[0] ?? 'kds';
}

function parseHash() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  return { route: parts[0] || '', sub: parts[1] || '', id: parts[2] || parts[1] || '' };
}

export async function navigate() {
  const { route, sub, id } = parseHash();
  if (route === 'platform') { state.modal = null; render(); return platform.enterPlatform(); }
  if (route === 'q') { state.modal = null; render(); return qrGuest.enterGuest(sub); } // زبون يطلب من طاولته (رمز QR)
  if (route === 'p') { state.modal = null; render(); return pager.enterPager(sub); } // «البيجر»: الزبون يتابع طلبه
  if (route === 'c') { state.modal = null; render(); return cardPage.enterCard(sub); } // «بطاقتي»: بطاقة ولاء الزبون
  if (route === 'site' || (route === 'book' && state.shop)) { state.modal = null; return render(); } // الموقع وصفحة الحجز من أي جهاز (معاينة من لوحة المزوّد)
  if (!state.employee) { state.authPage = route; state.modal = null; return render(); }
  const name = route || defaultRoute();
  const allowed = NAV.find(([r]) => r === name);
  if (allowed && (meHidden(name) || !allowedNav(allowed[3])) && !(name === 'admin' && (can('admin.catalog') || can('hr.manage')))) {
    location.hash = `#/${defaultRoute()}`;
    return undefined;
  }
  state.route = name;
  state.params = { sub, id };
  state.modal = null;
  render();
  const mod = modules.find((m) => m.routes?.[name]);
  if (locked(allowed?.[4])) return render(); // مقفل في النسخة المجانية: بطاقة الاشتراك بلا تحميل
  if (mod?.enter) await mod.enter(state.params).catch(fail);
  return render();
}

// ---------------------------------------------------------------- العرض
export const views = {
  app(s) {
    // الليلي افتراضي للبرنامج والموقع؛ صفحات الزبون فاتحة (theme.js)
    applyTheme(parseHash().route);
    if (!s.ready) return '<div class="auth-panel" style="height:100%"><p class="muted">جارٍ التحميل…</p></div>';
    // الموقع التعريفي وصفحة الحجز يفتحان حتى لو القاعدة ما متوفرة (معاينة Vercel بلا MONGODB_URI، أو انقطاع)
    if (s.fatal && !['site', 'book'].includes(parseHash().route)) return `<div class="auth-panel" style="height:100%"><div class="card pad stack" style="max-width:520px">${icon('alert')}<h2>لا يمكن تشغيل النظام الآن</h2><p>${esc(s.fatal)}</p><button class="btn primary" data-action="reload">إعادة المحاولة</button></div></div>`;
    if (parseHash().route === 'platform') return platform.platformView(s);
    if (parseHash().route === 'q') return qrGuest.guestView(s);
    if (parseHash().route === 'p') return pager.pagerView(s);
    if (parseHash().route === 'c') return cardPage.cardView(s);
    if (parseHash().route === 'site') return site.siteView(s);
    if (parseHash().route === 'book' && (s.shop || s.fatal)) return site.bookView(s);
    if (s.shop?.disabled) return account.disabledView(s);
    // حساب ينتظر موافقة المزوّد: صفحة الاشتراك فقط؛ وصفحة التجديد عند طلبها
    if (s.shop && (s.shop.subscription?.status === 'pending' || s.subPage)) return subscription.subscriptionView(s);
    if (s.kiosk && s.shop) return kiosk.kioskView(s);
    if (!s.employee) return account.gateView(s);
    const navFeature = NAV.find(([r]) => r === s.route)?.[4];
    const body = locked(navFeature) ? lockedView(navFeature) : (routes[s.route] ?? routes.pos)(s);
    return `<div class="shell">${topbarView(s)}${railView(s)}<main class="main ${subscription.subscriptionBanner(s) ? 'has-banner' : ''}" id="main">${subscription.subscriptionBanner(s)}${body}</main></div>`;
  },
  modal(s) {
    const fn = modals[s.modal?.type];
    return fn ? fn(s) : '';
  },
};

const ROLE_NAMES = { owner: 'المالك', manager: 'مدير', cashier: 'كاشير', barista: 'باريستا' };
const DATE_FMT = typeof Intl !== 'undefined' ? new Intl.DateTimeFormat('ar-IQ-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : null;
const todayLabel = (tz) => DATE_FMT?.format(new Date(Date.now() + tz * 60000)) ?? '';

/** الشريط العلوي: المقهى والوردية والتاريخ والوقت يميناً، والاتصال والموظف يساراً */
function topbarView(s) {
  const tz = s.settings?.tzOffsetMin ?? 180;
  const online = s.online !== false;
  return `<header class="topbar">
    <div class="tb-start">
      <b class="tb-shop">${shopLogo(s.settings?.logo?.src ?? s.shop?.logo, 'tb-logo')}${esc(s.settings?.name ?? s.shop?.name ?? '')}</b>
      ${s.shift ? `<span class="tb-pill">${icon('clock', 'sm')} وردية #${s.shift.number}</span>` : ''}
      <span class="tb-date">${esc(todayLabel(tz))}</span>
      <span class="tb-clock num" data-clock>${time(Date.now(), tz)}</span>
    </div>
    <div class="tb-end">
      ${globalThis.MORECASH_BACKEND ? '<span class="demo-tag" title="البيانات في هذا المتصفح فقط">تجريبي</span>' : ''}
      <span class="tb-net ${online ? '' : 'off'}" role="status"><i></i>${online ? 'متصل' : 'غير متصل'}</span>
      ${hr.clockButton(s)}
      ${canFullscreen() ? `<button class="tb-btn" data-action="fullscreen" title="${isFullscreen() ? 'تصغير' : 'ملء الشاشة'}" aria-label="${isFullscreen() ? 'تصغير' : 'ملء الشاشة'}">${icon(isFullscreen() ? 'shrink' : 'expand', 'sm')}</button>` : ''}
      <span class="tb-me"><span class="avatar">${esc(initials(s.employee.name))}</span><span class="tb-name"><b>${esc(s.employee.name)}</b><small>${ROLE_NAMES[s.employee.role] ?? ''}</small></span></span>
      <button class="tb-btn" data-action="theme-toggle" title="${isDark() ? 'الوضع النهاري' : 'الوضع الليلي'}" aria-label="${isDark() ? 'الوضع النهاري' : 'الوضع الليلي'}" aria-pressed="${isDark()}">${icon(isDark() ? 'sun' : 'moon', 'sm')}</button>
      <button class="tb-btn" data-action="lock" title="قفل الشاشة" aria-label="قفل الشاشة">${icon('lock', 'sm')}<span>قفل</span></button>
    </div>
  </header>`;
}

function railView(s) {
  const links = NAV.filter(([r, , , p]) => !meHidden(r)).filter(([r, , , p]) => allowedNav(p) || (r === 'admin' && (can('admin.catalog') || can('hr.manage')))).map(([r, label, ic, , feat]) => {
    const low = s.catalog?.lowStock?.length ?? 0;
    const badge = r === 'pos' && s.ticketsCount ? `<span class="badge">${s.ticketsCount}</span>`
      : r === 'admin' && low && can('admin.inventory') ? `<span class="badge bad" title="مواد تحت حد التنبيه">${low}</span>`
      : r === 'admin' && s.me?.pendingLeaves ? `<span class="badge" title="طلبات إجازة بانتظار الموافقة">${s.me.pendingLeaves}</span>`
      : r === 'me' && s.me?.clockedIn?.forgot ? '<span class="badge bad" title="نسيت تسجيل الانصراف">!</span>' : '';
    return `<a href="#/${r}" class="${s.route === r ? 'on' : ''}" ${s.route === r ? 'aria-current="page"' : ''}>${icon(ic)}<span>${label}</span>${badge}${lockTag(feat)}</a>`;
  }).join('');
  return `<nav class="rail" aria-label="التنقل الرئيسي">
    <a class="rail-brand" href="#/${defaultRoute()}" aria-label="مور كاش">${mark()}<span><b>مور كاش</b><small>More Cash</small></span></a>
    ${links}
  </nav>`;
}

// الساعة في الشريط العلوي تتحدث دون إعادة رسم الشاشة
if (typeof document !== 'undefined') {
  setInterval(() => {
    const el = document.querySelector('[data-clock]');
    if (el) el.textContent = time(Date.now(), state.settings?.tzOffsetMin ?? 180);
  }, 20_000);
}

// ---------------------------------------------------------------- ملء الشاشة (الآيباد والمتصفحات المكتبية؛ الآيفون لا يدعمه فيُخفى الزر)
const doc = typeof document !== 'undefined' ? document : null;
const canFullscreen = () => Boolean(doc && (doc.fullscreenEnabled || doc.webkitFullscreenEnabled));
const isFullscreen = () => Boolean(doc && (doc.fullscreenElement || doc.webkitFullscreenElement));
async function toggleFullscreen() {
  const el = doc.documentElement;
  try {
    if (isFullscreen()) await (doc.exitFullscreen ?? doc.webkitExitFullscreen).call(doc);
    else await (el.requestFullscreen ?? el.webkitRequestFullscreen).call(el, { navigationUI: 'hide' });
  } catch { toast('تعذّر ملء الشاشة. على الآيباد: شارك ← إضافة إلى الشاشة الرئيسية', 'bad'); }
}
if (doc) for (const ev of ['fullscreenchange', 'webkitfullscreenchange']) doc.addEventListener(ev, () => render());

// ---------------------------------------------------------------- الإجراءات العامة
async function loadSession(employee) {
  state.employee = employee;
  state.view = {};
  if (state.online !== false) rememberSession(state.shop, employee);
  if (can('pos.sell') || can('kds.use')) await pos.loadBootstrap().catch(fail);
  if (state.online !== false) await hr.loadMe();
  await navigate();
  flushSales();
}

on({
  'theme-toggle': () => { setUserTheme(isDark() ? 'light' : 'dark'); render(); },
  'pin-key': (el) => {
    const pin = state.view.pin ?? '';
    if (pin.length < 6) set({ view: { ...state.view, pin: pin + el.dataset.k, pinShake: false } });
    if ((state.view.pin ?? '').length === 6) submitPin();
  },
  'pin-back': () => set({ view: { ...state.view, pin: (state.view.pin ?? '').slice(0, -1) } }),
  'pin-clear': () => set({ view: { ...state.view, pin: '' } }),
  'pin-submit': () => submitPin(),
  keydown: (_el, e) => {
    if (state.employee || !state.shop || state.modal) return;
    if (document.activeElement?.tagName === 'INPUT') return;
    // لوحة مفاتيح عربية: ٠-٩ و۰-۹ تُقبل كأرقام
    const digit = /^[0-9]$/.test(e.key) ? e.key : /^[٠-٩]$/.test(e.key) ? String(e.key.charCodeAt(0) - 0x0660) : /^[۰-۹]$/.test(e.key) ? String(e.key.charCodeAt(0) - 0x06f0) : null;
    if (digit) { const pin = state.view.pin ?? ''; if (pin.length < 6) set({ view: { ...state.view, pin: pin + digit } }); }
    else if (e.key === 'Backspace') set({ view: { ...state.view, pin: (state.view.pin ?? '').slice(0, -1) } });
    else if (e.key === 'Enter') submitPin();
  },
  lock: async () => {
    if (state.online === false) { toast('لا يمكن تبديل الموظف بدون إنترنت. البيع مستمر باسم الموظف الحالي.', 'bad'); return; }
    await post('/api/auth/logout', {}).catch(() => {});
    rememberSession(state.shop, null);
    state.employee = null;
    state.modal = null;
    state.view = { pin: '' };
    render();
  },
  fullscreen: () => toggleFullscreen(),
  'close-modal': () => set({ modal: null }),
  reload: () => location.reload(),
  'modal-back': () => set({ modal: null }),
});

async function submitPin() {
  const pin = state.view.pin ?? '';
  if (pin.length < 4) return;
  await busy(async () => {
    try {
      const r = await post('/api/auth/pin', { pin });
      await loadSession(r.employee);
    } catch (e) {
      state.view = { pin: '', pinShake: true };
      throw e;
    }
  });
}

account.initAccount({ loadSession });

export async function boot() {
  // تطبيق المقهى على الشاشة الرئيسية (2026-12-07): يفتح بـ /?mcq=<رمز الطاولة> أو /?mcc=<رمز البطاقة> → منيو المقهى أو «بطاقتي»
  try {
    const sp = new URLSearchParams(location.search);
    const q = sp.get('mcq'); const c = sp.get('mcc');
    const ok = (v) => v && /^[A-Za-z0-9_-]{16,64}$/.test(v);
    if ((ok(q) || ok(c)) && !location.hash.replace('#', '').replace('/', '')) history.replaceState(null, '', `/#/${ok(q) ? 'q' : 'c'}/${ok(q) ? q : c}`);
  } catch { /* عنوان غريب: نكمل عادي */ }
  setViews(views);
  bindEvents(document.getElementById('app'));
  window.addEventListener('hashchange', () => navigate());
  initOffline();
  try {
    const s = await get('/api/state');
    state.online = true;
    rememberSession(s.shop, s.employee);
    state.shop = s.shop;
    state.authPage = parseHash().route;
    state.ready = true;
    if (['platform', 'q', 'p', 'c'].includes(parseHash().route)) await navigate();
    else if (s.employee) await loadSession(s.employee);
    else render();
  } catch (e) {
    state.ready = true;
    // بلا إنترنت: يفتح المقهى المحفوظ على هذا الجهاز باسم آخر موظف، والمبيعات تُحفظ حتى يعود الاتصال
    const saved = e.code === 'NETWORK' ? savedSession() : null;
    if (saved?.shop) {
      state.online = false;
      state.shop = saved.shop;
      if (saved.employee) { await loadSession(saved.employee); return; }
      render();
      return;
    }
    if (e.code === 'DB_NOT_CONFIGURED' || e.code === 'DB_UNAVAILABLE' || e.code === 'NETWORK') state.fatal = errorText(e);
    else fail(e);
    render();
  }
}
