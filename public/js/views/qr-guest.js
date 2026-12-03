// صفحة الزبون «اطلب من الطاولة» (#/q/<رمز الطاولة>): القائمة، اختيار الحجم والإضافات، السلة، الإرسال، وحالة الطلب.
// بلا حساب: معرّف عشوائي للجهاز في التخزين المحلي (يستخدمه الكاشير للحظر). الخادم يسعّر ويتحقق من شبكة المقهى.
import { unitPrice } from '../../../shared/calc.js';
import { esc, money } from '../../../shared/format.js';
import { get, post } from '../api.js';
import { icon } from '../icons.js';
import { mark, shopLogo } from '../brand.js';
import { alertReady, askNotify, canNotify, restoreTitle, unlockAudio } from '../notify.js';
import { loyaltyCard } from '../card.js';
import { itemEmoji } from '../emoji.js';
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
  if (g.token !== token) Object.assign(g, { token, info: undefined, menu: undefined, error: null, cart: [], orders: [], sheet: null, review: false });
  clearInterval(timer);
  await loadMenu();
  // كل 5 ثوانٍ: الزبون ينتظر «جاهز»، والتأخير أكثر من هذا يُلاحظ
  timer = setInterval(() => { if (location.hash.startsWith('#/q/')) loadStatus().catch(() => {}); else clearInterval(timer); }, 5_000);
}

// أولاً «info» (تعمل من أي شبكة): اسم المقهى والطاولة والواي فاي، ثم القائمة إن كان على شبكة المقهى
async function loadMenu() {
  const g = G();
  try {
    g.info = await get('/api/qr/info', { t: g.token });
    if (!g.info.enabled) throw Object.assign(new Error(), { code: 'QR_DISABLED' });
    if (!g.info.onNetwork) throw Object.assign(new Error(), { code: 'QR_NOT_ON_NETWORK' });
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
  g.orders = orders;
  if (me) g.card = me.card;
  // طلب صار «جاهز» منذ آخر تحديث (لا عند فتح الصفحة أول مرة على طلب جاهز من قبل)
  for (const o of g.orders) {
    if (o.status === 'accepted' && o.prep?.status === 'ready' && before.has(o.id) && before.get(o.id) !== 'ready') notifyReady(o);
  }
  render();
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
function me() { try { return { name: '', phone: '', ...JSON.parse(localStorage.getItem(ME_KEY) ?? '{}') }; } catch { return { name: '', phone: '' }; } }
function rememberMe(name, phone) { try { localStorage.setItem(ME_KEY, JSON.stringify({ name: String(name ?? '').trim(), phone: String(phone ?? '').trim() })); } catch { /* التخزين ممنوع */ } }

const modsOf = (item) => (G().menu.modifiers ?? []).filter((m) => item.modifierIds.includes(m.id));
const lineTotal = (l) => unitPrice(l.price, l.options.map((o) => o.price)) * l.qty;
const cartTotal = () => G().cart.reduce((a, l) => a + lineTotal(l), 0);
const imgOf = (item) => { const im = G().images[item.id]; return im && im.v === item.imageV ? im.src : null; };

const STATUS = { pending: ['بانتظار تأكيد الكاشير', 'warn', 'clock'], accepted: ['انقبل وصار يتحضّر', 'ok', 'check'], rejected: ['ما انقبل', 'bad', 'x'], expired: ['انتهت مهلته — اطلب من جديد أو اسأل الكاشير', 'bad', 'clock'] };
// الطلب المقبول يتبع شاشة التحضير: بالدور ← يتحضّر ← جاهز ← سُلّم
const PREP = { new: ['انقبل وبالدور', 'ok', 'check'], preparing: ['يتحضّر هسه', 'ok', 'clock'], ready: ['طلبك جاهز!', 'ready', 'cup'], served: ['سُلّم · بالعافية', 'done', 'check'] };
const waitingOrder = (g) => (g.orders ?? []).some((o) => o.status === 'pending' || (o.status === 'accepted' && ['new', 'preparing'].includes(o.prep?.status)));
// بلا شاشة تحضير يُعلَّم الطلب «مسلَّماً» لحظة قبوله: يبقى «انقبل» لا «سُلّم»
const stateOf = (o) => (o.status === 'accepted' && o.prep?.status === 'served' && String(o.prep.updatedAt) === String(o.decidedAt) ? STATUS.accepted : null)
  || (o.status === 'accepted' && PREP[o.prep?.status]) || STATUS[o.status] || [o.status, '', 'clock'];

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
          <li><span>2</span><div>اختار شبكة ${info?.wifi ? `<b class="qg-ssid" dir="auto">${esc(info.wifi)}</b>` : '<b>المقهى</b> (اسألنا عن الاسم وكلمة السر)'}</div></li>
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
        <div class="qg-chips">${closed && !takeaway ? `<span class="qg-where off">${icon('check', 'sm')} ما عندك طاولة مفتوحة</span>` : `<span class="qg-where">${takeaway ? `${icon('sale', 'sm')} طلب سفري` : `${icon('table', 'sm')} ${esc(liveTable ?? m.table.name)}`}</span>`}<span class="qg-chip">${icon('cash', 'sm')} الدفع عند الكاشير</span></div>
        <ol class="qg-how"><li><b>1</b>اختار</li><li><b>2</b>أضف للسلة</li><li><b>3</b>أرسل${takeaway ? ' واستلم' : ''}</li></ol></div></header>
    ${closed ? `<section class="qg-orders"><div class="qg-order closed"><span class="qg-oi">${icon('check', 'sm')}</span><div><b>${takeaway ? 'انسدّ طلبك · بالعافية' : `انسدّ حسابك على ${esc(latest.tableName)} · شكراً لزيارتك`}</b>
      <span>${takeaway ? 'إذا تريد شي ثاني اطلب من المنيو.' : 'ما عندك طاولة مفتوحة هسه. إذا تريد تطلب مرة ثانية اختار من المنيو.'}</span></div></div></section>` : ''}
    ${live.length ? `<section class="qg-orders">${live.slice(0, 3).map((o) => { const [t, cls, ic] = stateOf(o); return `<div class="qg-order ${cls}"><span class="qg-oi">${icon(ic, 'sm')}</span><div><b>${t}${o.number ? ` · رقم طلبك Q${o.number}` : ''}</b>
      <span>${o.prep?.status === 'ready' ? (takeaway ? 'استلمه من الكاشير' : 'يوصلك هسه') : `${o.lines.reduce((a, l) => a + l.qty, 0)} صنف · ${money(o.total)}`}${o.reason ? ` · ${esc(o.reason)}` : ''}</span></div></div>`; }).join('')}
      ${waitingOrder(g) && canNotify() && Notification.permission === 'default' ? `<button class="qg-notify" data-action="qg-notify">${icon('alert', 'sm')} نبهني على التلفون لما يجهز</button>`
        : waitingOrder(g) ? `<p class="qg-keep">${icon('alert', 'sm')} خلي الصفحة مفتوحة: ننبهك بصوت لما يجهز طلبك</p>` : ''}</section>` : ''}
    ${g.ready ? `<div class="qg-ready" role="alertdialog" aria-live="assertive" data-stop><div class="qg-ready-card"><span class="qg-ready-ic">${icon('cup')}</span>
      <h2>طلبك جاهز!</h2><p class="qg-ready-no">Q${g.ready.number}</p><p>${g.ready.takeaway ? 'تفضل استلمه من الكاشير' : 'يوصلك للطاولة هسه'}</p>
      <button class="qg-btn" data-action="qg-ready-ok">تمام</button></div></div>` : ''}
    ${g.card ? `<div class="qg-card-wrap">${loyaltyCard(g.card, { compact: true })}</div>` : ''}
    <div class="qg-sticky"><label class="qg-search">${icon('search', 'sm')}<input id="qg-q" type="search" placeholder="دوّر بالمنيو…" value="${esc(g.q ?? '')}" data-input="qg-q" autocomplete="off" enterkeyhint="search"></label>
      ${q ? '' : `<nav class="qg-cats" aria-label="أقسام المنيو">${cats.map((c) => `<button class="${c.id === (g.activeCat ?? cats[0]?.id) ? 'on' : ''}" data-action="qg-cat" data-id="${c.id}">${esc(c.name)}</button>`).join('')}</nav>`}</div>
    <main class="qg-menu">${shown.length ? shown.map(({ c, items }) => `<section class="qg-sec" id="qg-sec-${c.id}" data-cat="${c.id}"><h2><span>${esc(c.name)}</span><small>${items.length}</small></h2>
      <div class="qg-grid">${items.map(row).join('')}</div></section>`).join('') : `<p class="qg-empty">ما لكينا «${esc(q)}» بالمنيو</p>`}
      <p class="qg-foot">${mark()} يعمل بـ مور كاش</p></main>
    ${count ? `<div class="qg-bar"><button data-action="qg-review"><span class="qg-count">${count}</span> عرض السلة <b>${money(cartTotal())}</b></button></div>` : ''}
    ${g.sheet ? itemSheet(g) : ''}${g.review ? reviewSheet(g) : ''}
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

function reviewSheet(g) {
  return `<div class="qg-scrim" data-action="qg-close"></div><section class="qg-sheet" role="dialog" aria-label="سلتك">
    <header><b>سلتك</b><button class="qg-x" data-action="qg-close" aria-label="إغلاق">${icon('x', 'sm')}</button></header>
    <ul class="qg-cart">${g.cart.map((l, i) => `<li><div><b>${esc(l.itemName)}</b>${l.variantName ? ` <small>${esc(l.variantName)}</small>` : ''}
      ${l.options.length ? `<div class="muted small">${l.options.map((o) => esc(o.name)).join(' · ')}</div>` : ''}${l.note ? `<div class="small">✎ ${esc(l.note)}</div>` : ''}</div>
      <div class="qg-step sm"><button data-action="qg-line" data-i="${i}" data-d="-1" aria-label="أقل">${icon(l.qty > 1 ? 'minus' : 'trash', 'sm')}</button><b>${l.qty}</b><button data-action="qg-line" data-i="${i}" data-d="1" aria-label="أكثر">${icon('plus', 'sm')}</button></div>
      <b class="num">${money(lineTotal(l))}</b></li>`).join('')}</ul>
    <form data-form="qg-send" class="qg-form" data-keep>
      <input name="name" id="qg-name" maxlength="30" placeholder="${g.menu.table.takeaway ? 'اسمك (حتى نناديك من يجهز)' : 'اسمك (اختياري)'}" autocomplete="given-name" value="${esc(me().name)}" ${g.menu.table.takeaway ? 'required minlength="2"' : ''}>
      <input name="phone" id="qg-phone" maxlength="20" inputmode="tel" dir="ltr" autocomplete="tel" value="${esc(me().phone)}" placeholder="${g.menu.loyalty ? 'رقم موبايلك: تجمع نقاط على طلباتك' : 'رقم موبايلك (اختياري)'}">
      <input name="note" id="qg-onote" maxlength="200" placeholder="ملاحظة للطلب (اختياري)">
      <button class="qg-btn" type="submit" ${state.busy ? 'disabled' : ''}>أرسل الطلب · ${money(cartTotal())}</button>
      <p class="muted small">${g.menu.table.takeaway ? 'يوصل طلبك للكاشير، ونناديك باسمك من يجهز. الدفع عند الاستلام.' : 'يوصل طلبك للكاشير، ومن يقبله يبدأ التحضير. الدفع عند الكاشير.'}</p></form></section>`;
}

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
  'qg-notify': () => askNotify(),
  'qg-ready-ok': () => { G().ready = null; restoreTitle(); render(); },
  'qg-send': (_el, _e, d) => busy(async () => {
    unlockAudio();
    const g = G();
    if (g.menu.table.takeaway && String(d.name ?? '').trim().length < 2) { toast('اكتب اسمك حتى نناديك من يجهز طلبك', 'bad'); document.getElementById('qg-name')?.focus(); return; }
    g.clientId ??= uidv();
    try {
      await post('/api/qr/order', {
        t: g.token, guestId: guestId(), clientId: g.clientId, name: d.name || null, phone: d.phone || null, note: d.note || null,
        lines: g.cart.map((l) => ({ variantId: l.variantId, qty: l.qty, modifierOptionIds: l.options.map((o) => o.id), note: l.note })),
      });
    } catch (e) {
      if (ERR[e.code]) { g.menu = null; g.error = e.code; render(); return; }
      throw e;
    }
    Object.assign(g, { cart: [], review: false, clientId: null });
    rememberMe(d.name, d.phone);
    toast('وصل طلبك للكاشير', 'ok');
    await loadStatus();
  }),
});
