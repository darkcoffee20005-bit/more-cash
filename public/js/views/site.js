// الموقع التعريفي لمور كاش (الصفحة الرئيسية لمن لم يربط جهازه بمقهى) وصفحة «احجز عرضك المجاني».
// الصفحة الرئيسية في js/site/ (landing = البناء والتفاعل، data = المحتوى، css، scene = الـ3D)، وهنا ربطها بالبرنامج.
// «يثقون بمور كاش» وآراء العملاء يحررها المزوّد من لوحته (GET /api/site)، وبدونها لا يظهر قسمها.
import { DEFAULT_PRICES } from '../../../shared/plans.js';
import { get, post } from '../api.js';
import { icon } from '../icons.js';
import { mark } from '../brand.js';
import { mountLanding, page } from '../site/landing.js';
import { busy, field, on, onRendered, render, state } from '../ui.js';

const LIVE_URL = 'https://more-cashpro.vercel.app';
const DEMO = () => !!globalThis.MORECASH_BACKEND; // المقهى يعمل داخل المتصفح
const DEMO_PAGE = () => !!globalThis.MORECASH_DEMO_PAGE;
const SAME_ORIGIN = () => !DEMO_PAGE() || globalThis.location?.hostname?.endsWith('vercel.app');
// المحاكي (صفحة واحدة خارج الموقع) يضبط مكان الصور بنفسه
const BASE = () => globalThis.MORECASH_IMG_BASE ?? (SAME_ORIGIN() ? '' : LIVE_URL);
// المتصفح يحتفظ بالصور يوماً كاملاً: غيّر الرقم مع كل لقطات جديدة
const SHOTS_V = '20261218c';
const img = (name) => `${BASE()}/img/site/${name}.webp?v=${SHOTS_V}`;
const href = (route) => (SAME_ORIGIN() ? `#/${route}` : `${LIVE_URL}/#/${route}`);
const PRICE = { ...DEFAULT_PRICES };
// السعر من إعدادات المزوّد (نفس صفحة الاشتراك)، والقيم الثابتة احتياط قبل التحميل
const plans = () => ({ ...PRICE, ...(S().info?.plans ?? {}) });

const S = () => state.site ?? (state.site = { info: undefined, menu: false, sent: false, clientId: null });

async function loadSite() {
  const s = S();
  if (s.info !== undefined || s.loading) return;
  s.loading = true;
  try { s.info = await get('/api/site'); } catch { s.info = null; }
  s.loading = false;
  render();
}
const wa = (text) => {
  const n = S().info?.whatsapp ?? globalThis.MORECASH_SUPPORT;
  return n ? `https://wa.me/${n}?text=${encodeURIComponent(text)}` : null;
};
const WA_HELLO = 'مرحباً، أريد أعرف أكثر عن مور كاش لمقهاي.';

// ---------------------------------------------------------------- أجزاء مشتركة
function nav(s) {
  const links = [['cup', 'حساب الكوب'], ['platform', 'المنصة'], ['screens', 'الشاشات'], ['pricing', 'الأسعار'], ['faq', 'الأسئلة']];
  return `<header class="st-nav ${s.menu ? 'open' : ''}"><div class="st-wrap st-nav-in">
    <a class="st-logo" href="#/" aria-label="مور كاش — الرئيسية">${mark()}<span>مور كاش</span></a>
    <nav class="st-links" aria-label="أقسام الموقع">${links.map(([id, t]) => `<button type="button" data-action="st-go" data-to="${id}">${t}</button>`).join('')}</nav>
    <div class="st-nav-cta">
      <a class="st-btn ghost sm hide-xs" href="${href('login')}">تسجيل الدخول</a>
      <a class="st-btn dark sm" href="${href('signup')}">ابدأ مجاناً</a>
      <button type="button" class="st-burger" data-action="st-menu" aria-label="القائمة" aria-expanded="${s.menu}">${icon(s.menu ? 'x' : 'list')}</button>
    </div></div>
    <div class="st-drawer">${links.map(([id, t]) => `<button type="button" data-action="st-go" data-to="${id}">${t}</button>`).join('')}<a href="${href('login')}">تسجيل الدخول</a></div>
  </header>`;
}

const eyebrow = (t) => `<p class="st-eyebrow"><span></span>${t}<span></span></p>`;
function waFloat() {
  const link = wa(WA_HELLO);
  return link ? `<a class="st-wa" href="${link}" target="_blank" rel="noopener" aria-label="تواصل واتساب">${icon('chat')}</a>` : '';
}

// ---------------------------------------------------------------- الصفحة الرئيسية
// تُبنى مرة واحدة (js/site/landing.js) وتبقى نفس العنصر: كل رسم يعيد innerHTML فنرجّعها لمكانها بموضع تمريرها،
// وإلا تضيع مشاهد الـ3D وما كتبه الزائر مع وصول /api/site أو أي إشعار.
let landing = null;
let top = 0;

const ctx = () => ({
  img, href, wa, prices: plans,
  art: (k) => globalThis.MORECASH_ITEM_ART?.[k] ?? `${BASE()}/img/items/${k}.webp`,
  demo: DEMO() ? () => document.querySelector('#site-host [data-action="demo-enter"]')?.click() : null,
});

export function siteView() {
  loadSite();
  if (typeof document === 'undefined') return page(ctx()); // الاختبارات
  top = landing?.host.isConnected ? document.getElementById('app').scrollTop : 0;
  // زر «ادخل المقهى التجريبي» داخل الـShadow يضغط هذا المخفي (أفعال البرنامج على #app)
  return `<div id="site-host">${DEMO() ? '<button type="button" hidden data-action="demo-enter"></button>' : ''}</div>`;
}

onRendered(() => {
  const slot = document.getElementById('site-host');
  if (!slot) return;
  const { info } = S();
  if (!landing) {
    const host = document.createElement('div');
    slot.append(host); // قبل البناء: القياسات تحتاج عرضاً حقيقياً
    landing = { host, info: undefined, page: mountLanding(host, ctx()) };
  }
  const active = landing.host.shadowRoot.activeElement;
  if (landing.host.parentElement !== slot) slot.append(landing.host);
  if (landing.info !== info) { landing.info = info; landing.page.sync(info); }
  if (top) document.getElementById('app').scrollTop = top;
  active?.focus({ preventScroll: true });
});

// ---------------------------------------------------------------- صفحة «احجز عرضك المجاني»
export function bookView() {
  const st = S();
  loadSite();
  st.clientId ??= crypto.randomUUID();
  const link = wa('مرحباً، أريد أحجز عرض مجاني لمور كاش.');
  const body = st.sent
    ? `<div class="st-done">${icon('check')}<h1>وصل طلبك، شكراً!</h1><p>نتواصل وياك قريباً على رقمك حتى نحدد موعد العرض.</p>
        <div class="st-cta-row">${link ? `<a class="st-btn light lg" href="${link}" target="_blank" rel="noopener">${icon('chat', 'sm')} أو راسلنا واتساب هسه</a>` : ''}<a class="st-btn dark lg" href="#/">الرجوع للرئيسية</a></div></div>`
    : DEMO_PAGE() && !SAME_ORIGIN()
      ? `<div class="st-done"><h1>احجز عرضك المجاني</h1><p>الحجز يتم من موقع مور كاش.</p><a class="st-btn dark lg" href="${href('book')}">افتح صفحة الحجز</a></div>`
      : `<form class="st-form" data-form="st-lead" data-keep novalidate>
        <div class="grid-2">
          ${field('اسمك', '<input name="name" id="ld-name" required minlength="2" maxlength="60" autocomplete="name">')}
          ${field('رقم الهاتف (واتساب)', '<input name="phone" id="ld-phone" required inputmode="tel" dir="ltr" maxlength="20" placeholder="07xxxxxxxxx" autocomplete="tel">')}
        </div>
        ${field('اسم المقهى أو المطعم', '<input name="shop" id="ld-shop" required minlength="2" maxlength="80" autocomplete="organization">')}
        <div class="grid-2">
          ${field('نوع المحل', `<select name="type" id="ld-type">${[['cafe', 'كافيه / كوفي شوب'], ['restaurant', 'مطعم'], ['quick', 'خدمة سريعة'], ['bakery', 'مخبز / حلويات'], ['other', 'غير ذلك']].map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>`)}
          ${field('عدد الفروع', '<select name="branches" id="ld-branches"><option value="1">فرع واحد</option><option value="2">2</option><option value="3">3</option><option value="5">4 – 5</option><option value="10">أكثر من 5</option></select>')}
        </div>
        <div class="grid-2">
          ${field('المدينة', '<input name="city" id="ld-city" maxlength="40" placeholder="بغداد، البصرة، أربيل…">')}
          ${field('الوقت المناسب للتواصل', '<select name="when" id="ld-when"><option value="">أي وقت</option><option>الصبح</option><option>الظهر</option><option>المساء</option></select>')}
        </div>
        ${field('ملاحظة (اختياري)', '<textarea name="note" id="ld-note" rows="3" maxlength="500" placeholder="شنو أكثر شي تحتاجه بمحلك؟"></textarea>')}
        <input type="text" name="website" tabindex="-1" autocomplete="off" class="st-hp" aria-hidden="true">
        <button class="st-btn dark lg block" type="submit" ${state.busy ? 'disabled' : ''}>أرسل الطلب</button>
        ${link ? `<a class="st-btn light block" href="${link}" target="_blank" rel="noopener">${icon('chat', 'sm')} أو احجز على واتساب مباشرة</a>` : ''}
        <p class="st-form-note">${icon('lock', 'sm')} نستخدم رقمك فقط للتواصل بخصوص العرض.</p>
      </form>`;
  return `<div class="st st-book">${nav(st)}
    <section class="st-book-in"><div class="st-wrap st-book-grid">
      <div class="st-book-side">${eyebrow('عرض تجريبي مجاني')}<h1>شوف مور كاش على مقهاك</h1>
        <p>عبّي بياناتك ونتواصل وياك نحدد موعد. نوريك البرنامج على أصنافك وطريقة شغلك، بدون أي التزام.</p>
        <ul class="st-checks">${[['عرض على مقهاك', 'بأصنافك وأسعارك، مو عرض عام'], ['مساعدة بالإعداد', 'نضيف قائمتك ونجهز الأجهزة وياك'], ['بدون التزام', 'تقرر بعد ما تشوف بنفسك']].map(([t, d]) => `<li><span>${icon('check', 'sm')}</span><div><b>${t}</b><small>${d}</small></div></li>`).join('')}</ul>
      </div>
      <div class="st-book-card">${body}</div>
    </div></section>${waFloat()}</div>`;
}

// ---------------------------------------------------------------- التفاعل
on({
  // روابط الأقسام بصفحة الحجز: للرئيسية ثم للقسم
  'st-go': (el) => {
    S().menu = false;
    location.hash = state.shop ? '#/site' : '#/';
    setTimeout(() => landing?.page.go(el.dataset.to), 120);
  },
  'st-menu': () => { S().menu = !S().menu; render(); },
  'st-lead': (_el, _e, d) => busy(async () => {
    const st = S();
    await post('/api/leads', {
      clientId: st.clientId, name: d.name, shop: d.shop, type: d.type, branches: Number(d.branches) || 1,
      phone: d.phone, city: d.city || null, when: d.when || null, note: d.note || null, website: d.website || '',
    });
    st.sent = true;
    st.clientId = null;
    document.getElementById('app')?.scrollTo({ top: 0, behavior: 'smooth' });
  }),
});
