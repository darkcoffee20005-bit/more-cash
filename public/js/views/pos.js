// شاشة البيع: الأصناف ← التذكرة ← الدفع. الحساب للعرض بنفس كود الخادم (shared/calc.js).
import { calculateTicket, unitPrice } from '../../../shared/calc.js';
import { loyaltyOf, nearBirthday, nextTier, stampDiscount, stampFreeLine, stampsOf, tierDiscountOf, tierOf } from '../../../shared/loyalty.js';
import { stampCard } from '../card.js';
import { isBasic } from '../plan.js';
import { qrSvg } from '../../../shared/qrcode.js';
import { esc, money, parseAmount, pct, time } from '../../../shared/format.js';
import { del, get, post, uid } from '../api.js';
import { icon } from '../icons.js';
import { busy, can, closeModal, fail, field, modalFrame, on, onRendered, openModal, render, state, toast } from '../ui.js';
import { kitchenHtml, printHtml, printReceipt } from './receipts.js';

const printKitchen = (r) => { if (r.lines.some((l) => l.qty > (l.sentQty ?? 0))) printHtml(kitchenHtml(r), 'تذكرة المطبخ', state.settings?.receipt?.paper === '58' ? '58' : '80'); };
import { imageSrc, syncImages } from '../images.js';
import { itemEmoji } from '../emoji.js';
import { itemArt } from '../item-art.js';
import { floorLegend, floorMap, floorTables, hasFloor } from '../floor.js';
import { discardFailed, failedSales, pendingSales, queueSale, rememberBootstrap, retryFailed, savedBootstrap } from '../offline.js';

// ---------------------------------------------------------------- البيانات
export async function loadBootstrap() {
  let b;
  try {
    b = await get('/api/pos/bootstrap');
    state.online = true;
    rememberBootstrap(state.shop?.id, b);
  } catch (e) {
    // بلا إنترنت: آخر قائمة وإعدادات ووردية محفوظة على هذا الجهاز
    const saved = e.code === 'NETWORK' ? savedBootstrap(state.shop?.id) : null;
    if (!saved) throw e;
    state.online = false;
    b = saved;
  }
  state.settings = b.settings;
  state.catalog = b.catalog;
  state.shift = b.shift;
  state.ticketsCount = b.ticketsCount;
  syncImages(b.catalog.items);
  if (!state.pos) state.pos = { categoryId: null, search: '', cart: emptyCart(), ticketW: loadTicketW(), ticketHidden: loadTicketHidden() };
}

function emptyCart() {
  return { lines: [], discountIds: [], customer: null, coupon: null, pointsRedeemed: 0, diningOption: state.settings?.diningOptions?.[0]?.id ?? null, ticket: null };
}

const itemById = (id) => state.catalog.items.find((i) => i.id === id);
const discountById = (id) => state.catalog.discounts.find((d) => d.id === id);
const modifierById = (id) => state.catalog.modifiers.find((m) => m.id === id);
const lineUnit = (l) => unitPrice(l.price, l.modifiers.map((m) => m.price));

/** مستوى زبون الفاتورة إن كان له خصم (الولاء مفعّل وليس الأساسي)؛ يُرسل tierId للخادم فيطبّق نفس الخصم */
export function cartTier(cart = state.pos.cart) {
  if (!cart.customer || isBasic()) return null;
  const L = loyaltyOf(state.settings);
  if (!L.enabled) return null;
  const t = tierOf(cart.customer.totalSpent ?? 0, L.tiers);
  return t.discountBp > 0 ? t : null;
}

/** بطاقة الأختام بالفاتورة: إعداداتها، ورصيد الزبون، وسطر «الكوب المجاني» (أرخص سطر مؤهل، نفس اختيار الخادم) */
export function cartStamp(cart = state.pos.cart) {
  if (!cart.customer || isBasic()) return null;
  const cfg = stampsOf(state.settings);
  if (!cfg.enabled) return null;
  const have = cart.customer.stamps ?? 0;
  const idx = stampFreeLine(cart.lines.map((l) => ({ categoryId: itemById(l.itemId)?.categoryId ?? null, unitPrice: lineUnit(l), qty: l.qty })), cfg);
  return { cfg, have, ready: have >= cfg.need, idx, use: !!cart.stampRedeem && have >= cfg.need && idx >= 0 };
}

export function cartTotals(cart = state.pos.cart) {
  if (!cart.lines.length) return { gross: 0, discountTotal: 0, net: 0, tax: 0, total: 0, lines: [], appliedDiscounts: [], lineDiscount: 0, ticketDiscount: 0, pointsDiscount: 0 };
  const st = cartStamp(cart);
  return calculateTicket(
    cart.lines.map((l, i) => ({ qty: l.qty, unitPrice: lineUnit(l), discounts: [...l.discountIds.map(discountById).filter(Boolean), ...(st?.use && st.idx === i ? [stampDiscount(lineUnit(l), st.cfg)] : [])] })),
    // الكوبون آخر خصومات الفاتورة (نفس ترتيب الخادم)
    { discounts: [...cart.discountIds.map(discountById).filter(Boolean), ...(cartTier(cart) ? [tierDiscountOf(cartTier(cart))] : []), ...(cart.coupon ? [{ id: `coupon:${cart.coupon.id}`, name: `كوبون ${cart.coupon.code}`, type: cart.coupon.type, value: cart.coupon.value }] : [])], pointsRedeemed: cart.pointsRedeemed, tax: state.settings.tax },
  );
}

function safeTotals() {
  try { return cartTotals(); } catch { state.pos.cart.pointsRedeemed = 0; return cartTotals(); }
}

const discountLabel = (d) => (d.type === 'percent' ? pct(d.value) : money(d.value));

// ---------------------------------------------------------------- عرض نافذة الطلب (قابل للسحب، ويُحفظ على هذا الجهاز)
const TICKET_W_KEY = 'morecash.ticketW';
const TICKET_MIN = 280;

function loadTicketW() {
  try { const v = Number(localStorage.getItem(TICKET_W_KEY)); return Number.isFinite(v) && v >= TICKET_MIN ? v : null; } catch { return null; }
}
function saveTicketW(v) {
  try { if (v) localStorage.setItem(TICKET_W_KEY, String(v)); else localStorage.removeItem(TICKET_W_KEY); } catch { /* تخزين غير متاح */ }
}
/** النافذة على اليمين: السحب لليسار يكبّرها. يبقى للأصناف 340 بكسل على الأقل */
function clampTicketW(pos, w) {
  return Math.round(Math.max(TICKET_MIN, Math.min(w, pos.getBoundingClientRect().width - 340)));
}
const HIDDEN_KEY = 'morecash.ticketHidden';
function loadTicketHidden() {
  try { return localStorage.getItem(HIDDEN_KEY) === '1'; } catch { return false; }
}
function saveTicketHidden(v) {
  try { if (v) localStorage.setItem(HIDDEN_KEY, '1'); else localStorage.removeItem(HIDDEN_KEY); } catch { /* تخزين غير متاح */ }
}

// بعد تدوير الشاشة لا يتجاوز العرض المحفوظ ما يترك للأصناف 340 بكسل
const ticketWidthCss = (w) => `min(${w}px, calc(100% - 354px))`;
function setTicketW(pos, w) {
  state.pos.ticketW = w;
  if (w) pos.style.setProperty('--ticket-w', ticketWidthCss(w)); else pos.style.removeProperty('--ticket-w');
}

/** إن لم تتسع الأسطر: أولاً وضع مضغوط، ثم تُطوى الأسطر الأقدم في سطر "+N" يفتح الطلب كاملاً */
function fitLines() {
  const ul = document.querySelector('.ticket .lines');
  const more = ul?.querySelector('.more-lines');
  if (!ul || !more) return;
  const rows = [...ul.querySelectorAll('.line')];
  ul.classList.remove('dense');
  more.hidden = true;
  for (const r of rows) r.hidden = false;
  if (ul.scrollHeight <= ul.clientHeight + 1) return;
  ul.classList.add('dense');
  if (ul.scrollHeight <= ul.clientHeight + 1) return;
  more.hidden = false;
  let folded = 0;
  for (const r of rows.slice(0, -1)) {
    if (ul.scrollHeight <= ul.clientHeight + 1) break;
    r.hidden = true;
    folded += Number(r.querySelector('.qty-badge')?.textContent) || 1;
    more.textContent = `+${folded} قطعة أخرى في الطلب — اضغط لعرض الكل`;
  }
}

if (typeof document !== 'undefined') {
  onRendered(fitLines);
  onRendered(() => { if (state.pos?.flashKey) { const k = state.pos.flashKey; setTimeout(() => { if (state.pos.flashKey === k) state.pos.flashKey = null; }, 700); } });
  window.addEventListener('resize', fitLines);
  document.addEventListener('pointerdown', (e) => {
    const bar = e.target.closest?.('.splitter');
    if (!bar) return;
    e.preventDefault();
    bar.classList.add('dragging');
    const startX = e.clientX;
    const startW = bar.closest('.pos').querySelector('.ticket').getBoundingClientRect().width;
    // الشاشة تُعاد رسمها كل ثانية (الساعة) فيُستبدل المقبض أثناء السحب: المستمعون على النافذة لا على المقبض،
    // والعنصر .pos يُقرأ من جديد مع كل حركة، والحفظ عند الإفلات مهما تغيّر DOM
    const move = (ev) => {
      const pos = document.querySelector('.pos');
      if (!pos || ev.pointerId !== e.pointerId) return;
      setTicketW(pos, clampTicketW(pos, startW + (startX - ev.clientX)));
      fitLines();
    };
    const up = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      document.querySelector('.splitter')?.classList.remove('dragging');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      saveTicketW(state.pos.ticketW);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  });
  document.addEventListener('dblclick', (e) => {
    const bar = e.target.closest?.('.splitter');
    if (!bar) return;
    setTicketW(bar.closest('.pos'), null);
    saveTicketW(null);
    fitLines();
  });
  document.addEventListener('keydown', (e) => {
    const bar = e.target.closest?.('.splitter');
    if (!bar || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    const pos = bar.closest('.pos');
    const cur = state.pos.ticketW ?? pos.querySelector('.ticket').getBoundingClientRect().width;
    setTicketW(pos, clampTicketW(pos, cur + (e.key === 'ArrowLeft' ? 24 : -24)));
    saveTicketW(state.pos.ticketW);
    fitLines();
  });
}

// ---------------------------------------------------------------- العرض
export const routes = {
  pos(s) {
    if (!s.catalog) return '<div class="page"><p class="muted">جارٍ تحميل القائمة…</p></div>';
    if (!s.shift) return shiftGate();
    const w = s.pos.ticketW;
    return `<div class="pos ${s.pos.ticketHidden ? 'ticket-hidden' : ''}" ${w ? `style="--ticket-w:${ticketWidthCss(w)}"` : ''}>${catalogPane(s)}
      ${s.pos.ticketHidden ? ticketFab(s) : ''}
      <div class="splitter" role="separator" aria-orientation="vertical" aria-label="اسحب لتغيير حجم نافذة الطلب" tabindex="0" title="اسحب لتغيير الحجم · نقرتان للحجم الافتراضي"><span></span></div>
      ${ticketPane(s)}</div>`;
  },
};

function shiftGate() {
  if (!can('shift.manage')) {
    return `<div class="page"><div class="card pad empty">${icon('clock')}<h2>لا توجد وردية مفتوحة</h2><p>اطلب من المدير أو الكاشير فتح الوردية.</p></div></div>`;
  }
  return `<div class="page" style="max-width:560px"><form class="card pad stack" data-form="open-shift">
    <div class="row">${icon('clock')}<h2>فتح وردية جديدة</h2></div>
    <p class="muted">عدّ النقد الموجود في الدرج وأدخله. سيُحسب النقد المتوقع عند الإغلاق من هذا الرقم.</p>
    ${field('النقد في الدرج (د.ع)', '<input class="amount-input" name="startingCash" id="shift-start" inputmode="numeric" placeholder="0" autocomplete="off" autofocus>')}
    <button class="btn primary lg block" type="submit" ${state.busy ? 'disabled' : ''}>فتح الوردية</button>
  </form></div>`;
}

function catalogPane(s) {
  const { categoryId, search } = s.pos;
  const q = search.trim();
  const items = s.catalog.items.filter((i) => {
    if (q) return i.name.includes(q) || i.variants.some((v) => v.sku && v.sku.toLowerCase() === q.toLowerCase());
    return !categoryId || i.categoryId === categoryId;
  });
  const catNames = new Map(s.catalog.categories.map((c) => [c.id, c.name]));
  const cats = [`<button class="chip cat-chip c-slate ${!categoryId && !q ? 'on' : ''}" data-action="pos-cat" data-id="">الكل</button>`,
    ...s.catalog.categories.map((c) => `<button class="chip cat-chip c-${c.color} ${categoryId === c.id && !q ? 'on' : ''}" data-action="pos-cat" data-id="${c.id}">${esc(c.name)}</button>`)];
  return `<section class="catalog" aria-label="الأصناف">
    <div class="catalog-head">
      ${offlineBanner(s)}
      ${lowBanner(s)}
      <div class="search-box">${icon('search', 'sm')}<input type="search" id="pos-search" placeholder="ابحث باسم الصنف أو SKU" value="${esc(search)}" data-input="pos-search" autocomplete="off"></div>
      <div class="cats" role="tablist">${cats.join('')}</div>
    </div>
    <div class="tiles" data-keep-scroll="tiles">
      ${items.length ? items.map((i) => tile(i, catNames.get(i.categoryId))).join('') : `<div class="empty" style="grid-column:1/-1">${icon('search')}<p>لا أصناف مطابقة</p></div>`}
    </div>
  </section>`;
}

function ticketFab(s) {
  const cart = s.pos.cart;
  const count = cart.lines.reduce((a, l) => a + l.qty, 0);
  return `<button class="ticket-fab" data-action="ticket-toggle" aria-label="فتح نافذة الطلب">
    ${icon('sale', 'sm')}<span>${cart.ticket ? esc(cart.ticket.name) : 'الطلب'}</span>
    ${count ? `<span class="fab-count">${count}</span><b class="num">${money(safeTotals().total)}</b>` : '<span class="muted-on">فارغ</span>'}</button>`;
}

function offlineBanner(s) {
  const pending = pendingSales().length;
  const failed = failedSales().length;
  if (s.online !== false && !pending && !failed) return '';
  const parts = [];
  if (s.online === false) parts.push('<b>بدون إنترنت</b> — البيع يعمل والمبيعات تُحفظ على الجهاز');
  if (pending) parts.push(s.online === false ? `${pending} بانتظار الإرسال` : `جارٍ إرسال ${pending} ${pending === 1 ? 'عملية محفوظة' : 'عمليات محفوظة'}…`);
  return `<div class="net-banner ${s.online === false ? 'off' : ''}" role="status">${icon(s.online === false ? 'alert' : 'clock', 'sm')}
    <span class="low-text">${parts.join(' · ') || ''}${failed ? `${parts.length ? ' · ' : ''}<b>${failed} لم تُقبل</b>` : ''}</span>
    ${failed ? '<button class="btn sm" data-action="offline-review">مراجعة</button>' : ''}</div>`;
}

const lowKey = (list) => list.map((x) => `${x.variantId}:${x.out ? 0 : 1}`).join(',');

function lowBanner(s) {
  const low = s.catalog.lowStock ?? [];
  if (!low.length || s.pos.lowDismissed === lowKey(low)) return '';
  const outN = low.filter((x) => x.out).length;
  const shown = low.slice(0, 4).map((x) => `<span class="${x.out ? 'low-out' : ''}">${esc(x.name)} <b class="num">${x.stock.toLocaleString('en-US')} ${esc(x.unit)}</b></span>`).join('');
  return `<div class="low-banner ${outN ? 'has-out' : ''}" role="alert">${icon('alert', 'sm')}
    <div class="low-text"><b>${outN ? `نفد ${outN} ومنخفض ${low.length - outN}` : `مخزون منخفض: ${low.length} ${low.length === 1 ? 'مادة' : 'مواد'}`}</b>
      <span class="low-list">${shown}${low.length > 4 ? `<span>+${low.length - 4}</span>` : ''}</span></div>
    ${can('admin.inventory') && state.shop?.subscription?.plan !== 'basic' ? '<a class="btn sm" href="#/admin/inventory">المخزون</a>' : ''}
    <button class="icon-btn" data-action="low-dismiss" aria-label="إخفاء التنبيه">${icon('x', 'sm')}</button></div>`;
}

function tile(item, catName) {
  const prices = item.variants.map((v) => v.price);
  const min = Math.min(...prices);
  const out = item.variants.every((v) => v.available !== null && v.available <= 0);
  const low = !out && item.variants.some((v) => v.available !== null && v.available > 0 && v.available <= 3);
  const img = imageSrc(item) ?? itemArt(item);
  // بطاقة مربعة: صورة الصنف أو إيموجي على خلفية بلونه، والاسم والسعر فوقها بتدرّج داكن في الأسفل
  return `<button class="tile c-${item.color} ${out ? 'out' : ''} ${img ? 'has-img' : ''}" data-action="pos-item" data-id="${item.id}">
    ${img ? `<img class="t-media" src="${img}" alt="" loading="lazy">` : `<span class="t-media t-emoji" aria-hidden="true">${esc(itemEmoji(item, catName))}</span>`}
    ${out ? '<span class="t-flag pill bad">نفد</span>' : low ? '<span class="t-flag pill warn">قليل</span>' : ''}
    <span class="t-info"><span class="t-name">${esc(item.name)}</span>
    <span class="t-price num">${prices.length > 1 && Math.max(...prices) !== min ? 'من ' : ''}${money(min)}</span></span>
  </button>`;
}

function ticketPane(s) {
  const cart = s.pos.cart;
  const t = safeTotals();
  const customer = cart.customer;
  const lines = cart.lines.map((l, i) => {
    const calc = t.lines[i];
    const sub = [l.variantName, ...l.modifiers.map((m) => m.name)].filter(Boolean).join(' · ');
    const discounted = calc && calc.discount > 0 && l.discountIds.length;
    return `<li class="line ${s.pos.flashKey === l.key ? 'flash' : ''}" data-action="pos-line" data-key="${l.key}" role="button" tabindex="0">
      <div class="l-body"><div class="l-name">${esc(l.itemName)}</div>${sub ? `<div class="l-sub">${esc(sub)}</div>` : ''}
        ${l.note ? `<div class="l-sub">✎ ${esc(l.note)}</div>` : ''}
        ${l.sentQty ? `<div class="l-sent">${icon('cup', 'sm')} بالمطبخ${l.sentQty < l.qty ? ` ${l.sentQty} من ${l.qty}` : ''}</div>` : ''}
        ${l.discountIds.length ? `<div class="l-disc">${l.discountIds.map((d) => esc(discountById(d)?.name ?? '')).join('، ')}</div>` : ''}
        <div class="l-total num">${discounted ? `<s>${money(calc.gross, { symbol: false })}</s> ` : ''}${money(discounted ? calc.gross - calc.discount : lineUnit(l) * l.qty)}</div></div>
      <div class="l-step" role="group" aria-label="الكمية">
        <button data-action="line-dec" data-key="${l.key}" aria-label="${l.qty > 1 ? 'إنقاص' : 'حذف'}">${icon(l.qty > 1 ? 'minus' : 'trash', 'sm')}</button>
        <span class="qty-badge num">${l.qty}</span>
        <button data-action="line-inc" data-key="${l.key}" aria-label="زيادة">${icon('plus', 'sm')}</button>
      </div>
    </li>`;
  }).join('');
  const ticketDiscNames = [cartStamp(cart)?.use ? `${cartStamp(cart).cfg.label} مجاني (الأختام)` : null, ...cart.discountIds.map((d) => discountById(d)?.name), cartTier(cart) ? `خصم ${cartTier(cart).name} ${cartTier(cart).discountBp / 100}%` : null, cart.coupon ? `كوبون ${cart.coupon.code}` : null].filter(Boolean);
  const dining = s.settings.diningOptions;

  return `<aside class="ticket ${cart.lines.length ? '' : 'is-empty'}" aria-label="التذكرة">
    <div class="ticket-head">
      <div class="ticket-title">
        <h2>${cart.ticket ? esc(cart.ticket.name) : 'طلب جديد'}</h2>
        <span class="spacer"></span>
        ${s.settings.features.qr ? (() => { const n = qrWaiting(s).length; return `<button class="btn sm ${n ? 'qr-alert' : ''}" data-action="qr-inbox">${icon('table', 'sm')} طلبات الطاولات${n ? ` (${n})` : ''}</button>`; })() : ''}
        ${s.settings.features.openTickets && can('pos.tickets') ? `<button class="btn sm" data-action="pos-tickets">${icon('ticket', 'sm')} التذاكر${s.ticketsCount ? ` (${s.ticketsCount})` : ''}</button>` : ''}
        <button class="icon-btn" data-action="pos-clear" title="مسح الطلب" ${cart.lines.length ? '' : 'disabled'}>${icon('trash', 'sm')}</button>
        <button class="icon-btn" data-action="ticket-toggle" title="إخفاء نافذة الطلب" aria-label="إخفاء نافذة الطلب">${icon('arrow', 'sm')}</button>
      </div>
      <div class="ticket-meta">
        <select id="pos-dining" data-change="pos-dining" aria-label="نوع الطلب">${dining.map((d) => `<option value="${d.id}" ${cart.diningOption === d.id ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select>
        <button class="customer-chip ${customer ? 'set' : ''}" data-action="pos-customer">${icon('user', 'sm')} ${customer ? `${esc(customer.name)}${s.settings.loyalty?.enabled ? ` · ${customer.points} نقطة` : ''}${customer.wallet ? ` · رصيد ${money(customer.wallet, { symbol: false })}` : ''}${cartStamp() ? ` · ${cartStamp().ready ? `${esc(cartStamp().cfg.label)} مجاني جاهز` : `${cartStamp().have}/${cartStamp().cfg.need} أختام`}` : ''}` : 'إضافة عميل'}</button>
      </div>
      ${customer?.allergy || customer?.prefs || customer?.birthdaySoon ? `<div class="cust-hint">${customer.birthdaySoon ? `<span>${icon('star', 'sm')} عيد ميلاده هالأيام</span>` : ''}${customer.allergy ? `<span class="warn">${icon('alert', 'sm')} حساسية: ${esc(customer.allergy)}</span>` : ''}${customer.prefs ? `<span>${esc(customer.prefs)}</span>` : ''}</div>` : ''}
    </div>
    <ul class="lines">${lines ? `<li class="more-lines" data-action="pos-all-lines" hidden></li>${lines}` : `<li class="empty">${icon('cup')}<p>اختر مشروباً لبدء الطلب</p></li>`}</ul>
    <div class="totals">
      <div class="t-row muted"><span>عدد الأصناف</span><span class="num">${cart.lines.reduce((a, l) => a + l.qty, 0)}</span></div>
      <div class="t-row"><span>المجموع</span><span class="num">${money(t.gross)}</span></div>
      ${t.lineDiscount || t.ticketDiscount ? `<div class="t-row disc"><span>الخصم${ticketDiscNames.length ? ` (${esc(ticketDiscNames.join('، '))})` : ''}</span><span class="num">−${money(t.lineDiscount + t.ticketDiscount)}</span></div>` : ''}
      ${t.pointsDiscount ? `<div class="t-row disc"><span>استبدال نقاط</span><span class="num">−${money(t.pointsDiscount)}</span></div>` : ''}
      ${t.tax ? `<div class="t-row"><span>${esc(s.settings.tax.name)} ${s.settings.tax.mode === 'included' ? '(مشمولة)' : ''}</span><span class="num">${money(t.tax)}</span></div>` : ''}
    </div>
    <div class="ticket-actions">
      <div class="row">
        <button class="btn" data-action="pos-discounts" ${cart.lines.length && ((can('pos.discount') && s.catalog.discounts.length) || !isBasic()) ? '' : 'disabled'}>${icon('tag', 'sm')} ${cart.coupon ? 'خصم · كوبون' : 'خصم'}</button>
        ${s.settings.features.openTickets && can('pos.tickets') ? `<button class="btn" data-action="pos-save" ${cart.lines.length && !s.busy ? '' : 'disabled'}>${icon('save', 'sm')} ${cart.ticket ? 'تحديث' : 'حفظ'}</button>` : ''}
      </div>
      <button class="btn primary lg block charge" data-action="pos-charge" ${cart.lines.length && !s.busy ? '' : 'disabled'}>
        <span>دفع</span><span class="amount num">${money(t.total)}</span>
      </button>
    </div>
  </aside>`;
}

// ---------------------------------------------------------------- النوافذ
/** مستوى الزبون وما يبقى للترقية (من إعدادات الولاء) */
function tierInfo(s, c) {
  const L = loyaltyOf(s.settings);
  const t = tierOf(c.totalSpent ?? 0, L.tiers);
  const n = nextTier(c.totalSpent ?? 0, L.tiers);
  return { pill: `<span class="pill tier-${esc(t.id)}">${esc(t.name)}${t.bonusBp ? ` +${t.bonusBp / 100}%` : ''}${t.discountBp ? ` · خصم ${t.discountBp / 100}%` : ''}</span>`, next: n ? ` · باقي ${money(n.remaining)} للمستوى ${esc(n.tier.name)}` : '' };
}

export const modals = {
  'qr-inbox'(s) {
    const list = qrWaiting(s);
    const gone = (s.qrPending ?? []).filter((o) => o.status === 'cancelled');
    const tz = s.settings?.tzOffsetMin ?? 180;
    const cancelled = gone.length ? `<div class="qr-gone">${gone.map((o) => `<p>${icon('x', 'sm')} <b>${esc(o.tableName)}</b>${o.guestName ? ` · ${esc(o.guestName)}` : ''}: الزبون ألغى طلبه (${money(o.total)}) <span class="muted small">${time(o.cancelledAt, tz)}</span></p>`).join('')}</div>` : '';
    return modalFrame({ title: 'طلبات الطاولات', sub: 'من رمز QR على الطاولة. القبول يضيف الطلب لتذكرة الطاولة ويرسله للتحضير. الزبون يگدر يعدّل طلبه أو يلغيه خلال أول دقيقة.', cls: 'wide', body: cancelled + (list.length ? list.map((o) => `
      <article class="qr-card ${o.rev > 1 ? 'edited' : ''}">${o.rev > 1 ? `<div class="qr-edited">${icon('edit', 'sm')} الزبون عدّل هذا الطلب ${time(o.editedAt, tz)} — هذا هو الطلب الجديد</div>` : ''}<header><b>${icon('table', 'sm')} ${esc(o.tableName)}</b>${o.guestName ? `<span>${icon('user', 'sm')} ${esc(o.guestName)}</span>` : ''}${o.separate ? '<span class="pill" title="الطاولة عليها حساب ثاني، والزبون أكّد إنه عليها: ينفتحله حساب منفصل">حساب منفصل</span>' : ''}${o.offNetwork ? `<span class="pill warn" title="الزبون طلب وهو مو على واي فاي المقهى (الطلب مفتوح من أي مكان)">${icon('wifi', 'sm')} من برا المقهى</span>` : ''}<span class="muted small">${time(o.createdAt, tz)}</span><span class="spacer"></span><b class="num">${money(o.total)}</b></header>
        <ul>${o.lines.map((l) => `<li><b class="num">${l.qty}×</b> ${esc(l.itemName)}${l.variantName ? ` <span class="muted">${esc(l.variantName)}</span>` : ''}${l.modifiers.length ? `<div class="muted small">${l.modifiers.map(esc).join(' · ')}</div>` : ''}${l.note ? `<div class="small" style="color:var(--warn)">✎ ${esc(l.note)}</div>` : ''}</li>`).join('')}</ul>
        ${o.note ? `<p class="small" style="margin:0">ملاحظة: ${esc(o.note)}</p>` : ''}
        ${o.editLeftMs > 0 ? `<p class="small muted" style="margin:0">${icon('clock', 'sm')} أُرسل هسه: الزبون بعده يگدر يعدّله أو يلغيه لدقيقة</p>` : ''}
        <div class="row wrap"><button class="btn primary" data-action="qr-accept" data-id="${o.id}" data-rev="${o.rev ?? 1}">${icon('check', 'sm')} قبول وإرسال للتحضير</button>
          <button class="btn" data-action="qr-reject" data-id="${o.id}">رفض</button><span class="spacer"></span>
          <button class="btn sm danger" data-action="qr-block" data-id="${o.id}">${icon('lock', 'sm')} حظر هذا الزبون</button></div></article>`).join('')
      : `<div class="empty">${icon('table')}<p>لا طلبات تنتظر. تصل هنا كل 10 ثوانٍ.</p></div>`) });
  },

  item(s) {
    const m = s.modal;
    const item = itemById(m.itemId);
    const variant = item.variants.find((v) => v.id === m.variantId);
    const groups = item.modifierIds.map(modifierById).filter(Boolean);
    const chosen = groups.flatMap((g) => g.options.filter((o) => m.options.includes(o.id)));
    const unit = unitPrice(variant.price, chosen.map((o) => o.price));
    const missing = groups.filter((g) => g.required && !g.options.some((o) => m.options.includes(o.id)));
    const discounts = s.catalog.discounts.filter((d) => !d.restricted || can('pos.discount_restricted'));
    const body = `
      ${item.variants.length > 1 ? `<div class="opt-group"><h3>الحجم</h3><div class="opts">${item.variants.map((v) => `
        <button class="opt ${v.id === variant.id ? 'on' : ''}" data-action="item-variant" data-id="${v.id}">
          <span>${esc(v.name)}</span><small>${money(v.price)}${v.available !== null && v.available <= 0 ? ' · نفد' : ''}</small></button>`).join('')}</div></div>` : ''}
      ${groups.map((g) => `<div class="opt-group"><h3>${esc(g.name)} ${g.required ? '<span class="pill petrol">إلزامي</span>' : '<span class="pill">اختياري</span>'}${g.selection === 'multi' ? '<span class="muted small">أكثر من خيار</span>' : ''}</h3>
        <div class="opts">${g.options.map((o) => `<button class="opt ${m.options.includes(o.id) ? 'on' : ''}" data-action="item-option" data-group="${g.id}" data-id="${o.id}">
          <span>${esc(o.name)}</span><small>${o.price ? `+${money(o.price)}` : 'بلا إضافة'}</small></button>`).join('')}</div></div>`).join('')}
      <div class="row wrap"><h3 style="margin-inline-end:auto">الكمية</h3>
        <div class="stepper"><button data-action="item-qty" data-d="-1" aria-label="إنقاص">−</button><span>${m.qty}</span><button data-action="item-qty" data-d="1" aria-label="زيادة">+</button></div></div>
      ${field('ملاحظة للباريستا', `<input id="item-note" maxlength="120" value="${esc(m.note ?? '')}" data-input="item-note" placeholder="مثلاً: حار جداً، بدون رغوة">`)}
      ${m.lineKey && can('pos.discount') && discounts.length ? `<div class="opt-group"><h3>خصم على هذا الصنف</h3><div class="opts">${discounts.map((d) => `
        <button class="opt ${m.discountIds.includes(d.id) ? 'on' : ''}" data-action="item-discount" data-id="${d.id}"><span>${esc(d.name)}</span><small>${discountLabel(d)}${d.restricted ? ' · مقيد' : ''}</small></button>`).join('')}</div></div>` : ''}`;
    const foot = `${m.lineKey ? `<button class="btn danger" data-action="item-remove">${icon('trash', 'sm')} حذف</button>` : ''}
      <button class="btn primary lg" data-action="item-save" ${missing.length ? 'disabled' : ''}>${missing.length ? `اختر ${esc(missing[0].name)}` : `${m.lineKey ? 'حفظ' : 'إضافة'} · ${money(unit * m.qty)}`}</button>`;
    return modalFrame({ title: item.name, body, foot, cls: 'wide' });
  },

  'line-missing'(s) {
    const line = s.pos.cart.lines.find((l) => l.key === s.modal.key);
    if (!line) return '';
    return modalFrame({ title: line.itemName, sub: esc(line.variantName ?? ''),
      body: `<p>${icon('alert', 'sm')} هذا الصنف أو حجمه لم يعد متاحاً في القائمة، فلا يمكن بيعه. احذفه من الطلب ثم أضف البديل.</p>`,
      foot: `<button class="btn danger solid" data-action="line-remove">${icon('trash', 'sm')} حذف من الطلب</button>` });
  },

  'offline-failed'(s) {
    const list = failedSales();
    const reason = (x) => ({ TOTAL_MISMATCH: 'تغيّر سعر أو خصم قبل الإرسال', NO_OPEN_SHIFT: 'أُغلقت الوردية قبل الإرسال', OUT_OF_STOCK: 'نفد المخزون', UNKNOWN_VARIANT: 'صنف لم يعد في القائمة' }[x.error] ?? x.error);
    return modalFrame({ title: 'مبيعات محفوظة لم يقبلها الخادم', cls: 'wide', body: list.length ? `<p class="muted small">بيعت هذه الطلبات بلا إنترنت، ثم رفضها الخادم عند الإرسال. راجعها: أعد المحاولة بعد حل السبب، أو احذفها وسجّلها يدوياً.</p>
      <div class="table-wrap"><table><thead><tr><th>الوقت</th><th>الموظف</th><th class="num">المبلغ</th><th>السبب</th><th></th></tr></thead><tbody>
      ${list.map((x) => `<tr><td class="small">${time(x.queuedAt, s.settings?.tzOffsetMin ?? 180)}</td><td>${esc(x.summary?.employee ?? '')}</td><td class="num">${money(x.summary?.total ?? 0)}</td><td class="small">${esc(reason(x))}</td>
        <td><div class="row" style="gap:6px;justify-content:flex-end"><button class="btn sm" data-action="offline-retry" data-id="${x.body.clientId}">إعادة</button><button class="btn sm danger" data-action="offline-discard" data-id="${x.body.clientId}">حذف</button></div></td></tr>`).join('')}</tbody></table></div>`
      : '<p class="muted">لا شيء للمراجعة.</p>', foot: '<button class="btn" data-action="close-modal">إغلاق</button>' });
  },

  'all-lines'(s) {
    const t = safeTotals();
    const rows = s.pos.cart.lines.map((l, i) => `<tr class="click" data-action="pos-line" data-key="${l.key}"><td class="num">${l.qty}×</td>
      <td><b>${esc(l.itemName)}</b><div class="muted small">${esc([l.variantName, ...l.modifiers.map((x) => x.name)].filter(Boolean).join(' · '))}</div></td>
      <td class="num">${money(t.lines[i] ? t.lines[i].gross - t.lines[i].discount : lineUnit(l) * l.qty)}</td></tr>`).join('');
    return modalFrame({ title: `الطلب · ${s.pos.cart.lines.reduce((a, l) => a + l.qty, 0)} قطعة`, cls: 'wide',
      body: `<div class="table-wrap"><table><tbody>${rows}</tbody></table></div><p class="muted small">اضغط على صنف لتعديل حجمه أو إضافاته.</p>`,
      foot: `<button class="btn primary" data-action="close-modal">تم</button>` });
  },

  discounts(s) {
    const cart = s.pos.cart;
    const list = can('pos.discount') ? s.catalog.discounts.filter((d) => !d.restricted || can('pos.discount_restricted')) : [];
    const coupon = isBasic() ? '' : cart.coupon
      ? `<div class="coupon-on">${icon('tag', 'sm')}<div><b>كوبون ${esc(cart.coupon.code)}</b><div class="muted small">${discountLabel(cart.coupon)}</div></div><span class="spacer"></span><button class="btn sm danger" data-action="coupon-remove">إزالة</button></div>`
      : `<form class="row" data-form="coupon-apply" style="align-items:flex-end">${field('رمز كوبون', `<input name="code" id="coupon-code" dir="ltr" maxlength="20" autocomplete="off" autocapitalize="characters" placeholder="HALA10">`)}<button class="btn olive" type="submit" ${s.busy ? 'disabled' : ''}>تطبيق</button></form>`;
    return modalFrame({ title: 'خصم على الطلب', body: `${coupon}<div class="opts">${list.map((d) => `
      <button class="opt ${cart.discountIds.includes(d.id) ? 'on' : ''}" data-action="ticket-discount" data-id="${d.id}">
        <span>${esc(d.name)}</span><small>${discountLabel(d)}${d.restricted ? ' · يتطلب مديراً' : ''}</small></button>`).join('')}</div>
      <p class="muted small">النسبة تُحسب على المجموع بعد خصومات الأصناف، ثم يُطرح الخصم الثابت. يوزَّع الخصم على الأصناف لحساب الأرباح بدقة.</p>`,
    foot: '<button class="btn primary" data-action="close-modal">تم</button>' });
  },

  customer(s) {
    const m = s.modal;
    const cart = s.pos.cart;
    const loyalty = s.settings.loyalty?.enabled;
    const current = cart.customer;
    const list = (m.results ?? []).map((c) => `<tr class="click" data-action="customer-pick" data-id="${c.id}">
      <td><b>${esc(c.name)}</b><div class="muted small">${esc(c.phone ?? '')}</div></td>
      <td class="num">${c.visits} زيارة</td><td>${loyalty ? tierInfo(s, c).pill : ''}</td><td class="num">${loyalty ? `${c.points} نقطة` : ''}</td></tr>`).join('');
    const usual = current?.usual ?? [];
    const body = current ? `
      <div class="card pad row wrap"><div class="avatar">${esc(current.name.slice(0, 1))}</div>
        <div><b>${esc(current.name)}</b> ${loyalty ? tierInfo(s, current).pill : ''}<div class="muted small">${loyalty ? `${current.points} نقطة متاحة${tierInfo(s, current).next}` : esc(current.phone ?? '')}</div></div><span class="spacer"></span>
        <button class="btn sm danger" data-action="customer-remove">إزالة</button></div>
      ${current.allergy || current.prefs ? `<div class="cust-hint">${current.allergy ? `<span class="warn">${icon('alert', 'sm')} حساسية: ${esc(current.allergy)}</span>` : ''}${current.prefs ? `<span>${esc(current.prefs)}</span>` : ''}</div>` : ''}
      ${(() => {
        const st = cartStamp(cart);
        if (!st) return '';
        return `<div class="stack" style="gap:8px">${stampCard({ need: st.cfg.need, have: st.have, label: st.cfg.label, free: st.ready })}
          ${st.ready ? (st.idx < 0 ? `<p class="muted small">أضف ${esc(st.cfg.label)} مؤهل للطلب حتى ينحسب مجاناً</p>`
            : `<button class="btn ${st.use ? 'danger' : 'olive'} lg" data-action="stamp-use">${icon(st.use ? 'x' : 'star', 'sm')} ${st.use ? 'إلغاء الكوب المجاني' : `احسب ${esc(cart.lines[st.idx].itemName)} مجاناً`}</button>`) : ''}</div>`;
      })()}
      ${usual.length ? `<div class="stack" style="gap:6px"><span class="label">طلبه المعتاد</span><div class="row wrap">${usual.map((u, i) => `<button class="chip" data-action="customer-usual" data-i="${i}">${icon('plus', 'sm')} ${esc(u.itemName)}${u.variantName ? ` ${esc(u.variantName)}` : ''}${u.modifiers.length ? ` · ${esc(u.modifiers.join('، '))}` : ''} <small class="muted">×${u.times}</small></button>`).join('')}</div></div>` : ''}
      <div class="wallet-box"><div><span class="label">رصيد المحفظة</span><div class="wallet-amt num">${money(current.wallet ?? 0)}</div></div>
        ${isBasic() ? '' : `<form class="row" data-form="wallet-topup" style="align-items:flex-end;flex:1;justify-content:flex-end">
          ${field('شحن', '<input name="amount" id="wallet-amount" inputmode="numeric" placeholder="10,000" style="width:120px">')}
          <select name="method" id="wallet-method" aria-label="طريقة الشحن" style="width:auto"><option value="cash">نقد (للدرج)</option><option value="other">تحويل</option></select>
          <button class="btn" type="submit" ${s.busy ? 'disabled' : ''}>${icon('plus', 'sm')} شحن</button></form>`}</div>
      ${loyalty && current.points > 0 ? `<form class="stack" data-form="customer-points">
        ${field('استبدال نقاط (1 نقطة = 1 د.ع)', `<input class="amount-input" name="points" id="cust-points" inputmode="numeric" value="${cart.pointsRedeemed || ''}" placeholder="0">`, `بحد أقصى ${Math.min(current.points, cartTotals({ ...cart, pointsRedeemed: 0 }).net)} نقطة`)}
        <button class="btn olive" type="submit">${icon('star', 'sm')} تطبيق</button></form>` : ''}`
      : `<div class="search-box">${icon('search', 'sm')}<input type="search" id="cust-search" placeholder="الاسم أو الهاتف أو رقم البطاقة" value="${esc(m.search ?? '')}" data-input="customer-search" autofocus autocomplete="off"></div>
      ${list ? `<div class="table-wrap"><table><tbody>${list}</tbody></table></div>` : `<p class="muted small">${m.search ? 'لا نتائج' : 'ابحث، أو أضف عميلاً جديداً'}</p>`}
      <form class="card pad stack" data-form="customer-create"><h3>عميل جديد</h3>
        <div class="grid-2">${field('الاسم', '<input name="name" id="cust-name" required minlength="2" maxlength="50">')}${field('الهاتف', '<input name="phone" id="cust-phone" inputmode="tel" maxlength="20" dir="ltr">')}</div>
        <button class="btn" type="submit">${icon('plus', 'sm')} إضافة وربط بالطلب</button></form>`;
    return modalFrame({ title: 'العميل', body, cls: 'wide' });
  },

  tickets(s) {
    const list = s.modal.list;
    const rows = list === undefined ? '<p class="muted">جارٍ التحميل…</p>' : list.length ? `<div class="table-wrap"><table>
      <thead><tr><th>التذكرة</th><th>الأصناف</th><th>آخر تعديل</th><th class="num">الإجمالي</th><th></th></tr></thead><tbody>
      ${list.map((t) => `<tr class="click" data-action="ticket-open" data-id="${t.id}"><td><b>${esc(t.name)}</b>${t.note ? `<div class="muted small">${esc(t.note)}</div>` : ''}</td>
        <td class="num">${t.lines.reduce((a, l) => a + l.qty, 0)}</td><td class="muted small">${esc(t.updatedBy ?? '')}</td><td class="num">${money(t.displayTotal)}</td>
        <td>${can('pos.void_saved') ? `<button class="icon-btn" data-action="ticket-delete" data-id="${t.id}" aria-label="حذف التذكرة">${icon('trash', 'sm')}</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`
      : `<div class="empty">${icon('ticket')}<p>لا توجد تذاكر محفوظة</p></div>`;
    // الخريطة: الطاولة المشغولة تُفتح تذكرتها بلمسة، أو «نقل طاولة»: المشغولة ثم الفارغة الجديدة
    const occupied = new Map((list ?? []).filter((t) => t.tableId).map((t) => [t.tableId, t]));
    const mv = s.modal.move;
    const moving = mv?.fromId ? list?.find((t) => t.id === mv.fromId) : null;
    if (mv && hasFloor(s) && list) {
      const step = moving ? `اختر الطاولة الفارغة اللي انتقلوا لها من <b>${esc(moving.name)}</b>` : 'اختر الطاولة اللي تريد تنقل تذكرتها';
      return modalFrame({ title: 'نقل طاولة', cls: 'wide', body: `<div class="stack">
        <div class="move-step"><span class="n">${moving ? 2 : 1}</span><span>${step}</span><span class="spacer"></span>
          ${moving ? '<button class="btn sm" data-action="move-back">رجوع</button>' : ''}<button class="btn sm" data-action="move-cancel">إلغاء</button></div>
        ${floorMap(floorTables(s), { mode: moving ? 'move-to' : 'move-from', occupied, current: moving?.tableId ?? null })}${floorLegend()}</div>` });
    }
    const canMove = hasFloor(s) && occupied.size > 0 && occupied.size < floorTables(s).filter((t) => t.kind === 'table').length;
    const map = hasFloor(s) && list?.length ? `${canMove ? `<div class="row"><span class="spacer"></span><button class="btn sm" data-action="move-start">${icon('arrow', 'sm')} نقل طاولة</button></div>` : ''}${floorMap(floorTables(s), { mode: 'open', occupied })}${floorLegend()}` : '';
    return modalFrame({ title: 'التذاكر المفتوحة', body: `<div class="stack">${map}${rows}</div>`, cls: 'wide' });
  },

  'save-ticket'(s) {
    const cart = s.pos.cart;
    if (hasFloor(s)) {
      // اختيار الطاولة من الخريطة؛ المشغولة معطّلة، أو حفظ باسم (سفري، اسم عميل)
      const list = s.modal.list;
      const occupied = new Map((list ?? []).filter((t) => t.tableId && t.id !== cart.ticket?.id).map((t) => [t.tableId, t]));
      return modalFrame({ title: 'حفظ التذكرة على طاولة', cls: 'wide', body: `<div class="stack">
        ${list === undefined ? '<p class="muted">جارٍ تحميل الطاولات…</p>' : `${floorMap(floorTables(s), { mode: 'pick', occupied, current: cart.ticket?.tableId ?? null })}${floorLegend()}`}
        <form class="row wrap" data-form="ticket-save" id="ticket-form" style="align-items:flex-end">
          ${field('أو احفظ باسم', `<input name="name" id="ticket-name" maxlength="40" value="${esc(cart.ticket?.tableId ? '' : cart.ticket?.name ?? '')}" placeholder="سفري، أو اسم العميل">`)}
          ${field('ملاحظة', `<input name="note" id="ticket-note" maxlength="120" value="${esc(cart.ticket?.note ?? '')}">`)}
          <button class="btn" type="submit" ${s.busy ? 'disabled' : ''}>حفظ بالاسم</button></form></div>` });
    }
    return modalFrame({ title: 'حفظ التذكرة', body: `<form class="stack" data-form="ticket-save" id="ticket-form">
      ${field('اسم التذكرة', `<input name="name" id="ticket-name" required maxlength="40" value="${esc(cart.ticket?.name ?? '')}" placeholder="طاولة 3، أو اسم العميل" autofocus>`)}
      <div class="row wrap">${['طاولة 1', 'طاولة 2', 'طاولة 3', 'طاولة 4', 'سفري'].map((n) => `<button type="button" class="chip" data-action="ticket-name" data-name="${n}">${n}</button>`).join('')}</div>
      ${field('ملاحظة', '<input name="note" id="ticket-note" maxlength="120">')}
      <button class="btn primary lg" type="submit" ${s.busy ? 'disabled' : ''}>حفظ</button></form>` });
  },

  pay(s) {
    const m = s.modal;
    if (m.stage === 'done') return doneView(m);
    const total = m.total;
    const paid = m.payments.reduce((a, p) => a + p.amount, 0);
    const remaining = total - paid;
    // المحفظة طريقة دفع حين يكون للزبون رصيد (وبوجود الإنترنت: الرصيد يُتحقق منه على الخادم)
    const walletLeft = (s.pos.cart.customer?.wallet ?? 0) - m.payments.filter((p) => p.typeId === WALLET.id).reduce((a, p) => a + p.amount, 0);
    const types = [...s.settings.paymentTypes.filter((p) => p.active), ...(s.pos.cart.customer?.wallet > 0 && s.online !== false ? [WALLET] : [])];
    const type = types.find((p) => p.id === m.typeId) ?? types[0];
    const isCash = type.kind === 'cash';
    const amount = parseAmount(m.amountText) ?? remaining;
    const valid = Number.isSafeInteger(amount) && amount > 0 && amount <= remaining;
    return `<div class="modal full" role="dialog" aria-modal="true" aria-label="الدفع" data-stop><div class="pay">
      <section class="pay-side">
        <div class="row"><button class="icon-btn" style="color:#fff" data-action="close-modal" aria-label="رجوع">${icon('arrow')}</button><span class="label" style="color:#b8bf98">${s.pos.cart.ticket ? esc(s.pos.cart.ticket.name) : 'طلب جديد'}</span></div>
        <div><div class="due-label">المستحق</div><div class="due num">${money(total)}</div></div>
        <div class="pay-summary">${s.pos.cart.lines.map((l) => `<div><span>${l.qty}× ${esc(l.itemName)}${l.variantName ? ` ${esc(l.variantName)}` : ''}</span><span class="num">${money(lineUnit(l) * l.qty, { symbol: false })}</span></div>`).join('')}
          ${(() => { const t = safeTotals(); const tier = cartTier(); return t.discountTotal ? `<div><span>الخصم${cartStamp()?.use ? ` (${esc(cartStamp().cfg.label)} مجاني)` : ''}${tier ? ` (${esc(tier.name)} ${tier.discountBp / 100}%)` : ''}${s.pos.cart.coupon ? ` (كوبون ${esc(s.pos.cart.coupon.code)})` : ''}</span><span class="num">−${money(t.discountTotal, { symbol: false })}</span></div>` : ''; })()}
          ${s.pos.cart.customer ? `<div><span>${icon('user', 'sm')} ${esc(s.pos.cart.customer.name)}</span></div>` : ''}</div>
        ${m.payments.length ? `<div class="split">${m.payments.map((p, i) => `<div class="split-row"><span>${esc(p.typeName)}</span><span class="num">${money(p.amount)}</span>
          <button class="icon-btn" style="width:28px;height:28px;color:#dde2c8" data-action="pay-remove" data-i="${i}" aria-label="حذف الدفعة">${icon('x', 'sm')}</button></div>`).join('')}
          <div class="row"><span>المتبقي</span><span class="spacer"></span><span class="remaining num">${money(remaining)}</span></div></div>` : ''}
        <div class="spacer"></div>
        <p class="small" style="color:#b8bf98">التقسيم: غيّر المبلغ إلى جزء من المستحق ثم أضف الدفعة، وأكمل الباقي بطريقة أخرى.</p>
      </section>
      <section class="pay-main">
        <div class="pay-types">${types.map((p) => `<button class="pay-type ${p.id === type.id ? 'on' : ''}" data-action="pay-type" data-id="${p.id}">${icon(p.kind === 'cash' ? 'cash' : p.kind === 'card' ? 'card' : 'wallet')} ${esc(p.name)}</button>`).join('')}</div>
        ${field('المبلغ لهذه الدفعة', `<input class="amount-input" id="pay-amount" inputmode="numeric" value="${esc(m.amountText ?? String(remaining))}" data-input="pay-amount" autocomplete="off">`)}
        ${type.kind === 'wallet' ? `<p class="muted small" style="margin:0">رصيد ${esc(s.pos.cart.customer.name)}: <b class="num">${money(walletLeft)}</b>${walletLeft < remaining ? ' · أكمل الباقي بطريقة أخرى' : ''}</p>` : isCash ? '' : field('رقم المرجع (اختياري)', '<input id="pay-ref" maxlength="40" dir="ltr" autocomplete="off">')}
        <div class="spacer"></div>
        ${amount < remaining ? `<button class="btn lg block" data-action="pay-add" ${valid ? '' : 'disabled'}>${icon('plus', 'sm')} إضافة دفعة ${money(Number.isSafeInteger(amount) ? amount : 0)}</button>` : ''}
        <button class="btn primary lg block" data-action="pay-confirm" ${(valid && amount === remaining) || (remaining === 0) ? '' : 'disabled'} ${s.busy ? 'disabled' : ''}>${s.busy ? 'جارٍ الحفظ…' : `${icon('check', 'sm')} تأكيد الدفع`}</button>
      </section></div></div>`;
  },
};

function doneView(m) {
  const change = m.receipt.payments.reduce((a, p) => a + (p.change ?? 0), 0);
  return `<div class="modal" role="dialog" aria-modal="true" aria-label="تم الدفع" data-stop><div class="done">
    <div class="tick">${icon('check')}</div>
    <h2>${m.offline ? 'تم البيع · محفوظ على الجهاز' : `تم الدفع · إيصال #${m.receipt.number}`}</h2>
    ${m.offline ? '<p class="muted small">لا يوجد إنترنت الآن. سيُرسل البيع تلقائياً ويأخذ رقم إيصاله عند عودة الاتصال.</p>' : ''}
    ${change ? `<div><div class="muted">الباقي للعميل</div><div class="change num">${money(change)}</div></div>` : `<p class="muted">${money(m.receipt.totals.total)}</p>`}
    ${m.receipt.pointsEarned ? `<span class="pill olive">${icon('star', 'sm')} +${m.receipt.pointsEarned} نقطة لـ ${esc(m.receipt.customerName)}</span>` : ''}
    ${m.receipt.stamps?.redeemed ? `<span class="pill ok">${icon('cup', 'sm')} استُخدم الكوب المجاني</span>` : ''}${m.receipt.stamps?.earned ? `<span class="pill olive">${icon('cup', 'sm')} +${m.receipt.stamps.earned} ختم لـ ${esc(m.receipt.customerName)}</span>` : ''}
    ${m.receipt.birthdayPoints ? `<span class="pill olive">${icon('star', 'sm')} هدية عيد الميلاد: +${m.receipt.birthdayPoints} نقطة</span>` : ''}
    ${m.pagerToken ? `<div class="pager-qr">${qrSvg(`${location.origin}/#/p/${m.pagerToken}`, { px: 132 })}
      <div><b>خلّ تلفونك هو البيجر</b><span>امسح الرمز وتابع طلبك #${m.receipt.number}. يوصلك تنبيه لما يجهز، بلا تطبيق.</span></div></div>` : ''}
    <div class="row" style="width:100%">${m.offline ? '' : `<button class="btn lg" style="flex:1" data-action="pay-print">${icon('print', 'sm')} طباعة</button><button class="btn lg" data-action="pay-print" data-k="a4" title="فاتورة A4">${icon('receipt', 'sm')} فاتورة</button>`}
      <button class="btn primary lg" style="flex:1.4" data-action="pay-new" autofocus>طلب جديد</button></div>
  </div></div>`;
}

// ---------------------------------------------------------------- الإجراءات
function cartLineFrom({ item, variant, optionIds, qty, note, discountIds = [], key, sentQty = 0 }) {
  const mods = item.modifierIds.map(modifierById).filter(Boolean).flatMap((g) => g.options.filter((o) => optionIds.includes(o.id)));
  return {
    key: key ?? uid(), itemId: item.id, itemName: item.name, variantId: variant.id, variantName: variant.name, price: variant.price,
    modifiers: mods.map((o) => ({ id: o.id, name: o.name, price: o.price })), qty, note: note || '', discountIds,
    ...(sentQty ? { sentQty } : {}), // ما وصل المطبخ من طلب طاولة QR مقبول
  };
}

/** هل يكفي المخزون لإضافة كمية من هذا الحجم؟ (الخادم يتحقق نهائياً عند الدفع) */
function stockAllows(variantId, extra, exceptKey = null) {
  const v = state.catalog.items.flatMap((i) => i.variants).find((x) => x.id === variantId);
  if (!v || v.available === null || v.available === undefined) return true;
  const inCart = state.pos.cart.lines.filter((l) => l.variantId === variantId && l.key !== exceptKey).reduce((a, l) => a + l.qty, 0);
  return inCart + extra <= v.available;
}
function notAvailable(name, left) {
  toast(left > 0 ? `«${name}»: المتوفر ${left} فقط` : `«${name}» غير متوفر حالياً — نفد من المخزون`, 'bad');
}

function addToCart(line) {
  const cart = state.pos.cart;
  const same = cart.lines.find((l) => l.variantId === line.variantId && !l.note && !line.note && !l.discountIds.length
    && l.modifiers.map((m) => m.id).sort().join() === line.modifiers.map((m) => m.id).sort().join());
  if (same) { same.qty += line.qty; return same.key; }
  cart.lines.push(line);
  return line.key;
}

function defaultOptions(item) {
  // الإضافة الإلزامية ذات الاختيار الواحد: يُختار أول خيار تلقائياً (مثل الحليب الكامل)
  return item.modifierIds.map(modifierById).filter((g) => g && g.required && g.selection === 'single').map((g) => g.options[0]?.id).filter(Boolean);
}

on({
  'open-shift': (_el, _e, data) => busy(async () => {
    const startingCash = parseAmount(data.startingCash) ?? 0;
    if (!Number.isSafeInteger(startingCash)) throw new Error('أدخل مبلغاً صحيحاً بالدينار');
    state.shift = await post('/api/shifts/open', { startingCash });
    toast('فُتحت الوردية', 'ok');
  }),
  'pos-search': (el) => { state.pos.search = el.value; render(); },
  'pos-cat': (el) => { state.pos.categoryId = el.dataset.id || null; state.pos.search = ''; render(); },
  // النقر على الصنف يضيفه بالشكل القياسي (أول حجم + الخيارات الافتراضية) مباشرة؛ التفاصيل والإضافات بالضغط على سطره في الطلب
  'pos-item': (el) => {
    const item = itemById(el.dataset.id);
    if (item.variants.every((v) => v.available !== null && v.available <= 0)) return notAvailable(item.name, 0);
    const options = defaultOptions(item);
    const groups = item.modifierIds.map(modifierById).filter(Boolean);
    if (groups.some((g) => g.required && !g.options.some((o) => options.includes(o.id)))) {
      return openModal({ type: 'item', itemId: item.id, variantId: item.variants[0].id, options, qty: 1, note: '' });
    }
    const first = item.variants.find((v) => v.available === null || v.available > 0) ?? item.variants[0];
    if (!stockAllows(first.id, 1)) return notAvailable(item.name, first.available);
    const line = cartLineFrom({ item, variant: first, optionIds: options, qty: 1 });
    state.pos.flashKey = addToCart(line);
    return render();
  },
  'item-variant': (el) => { state.modal.variantId = el.dataset.id; render(); },
  'item-option': (el) => {
    const m = state.modal;
    const group = modifierById(el.dataset.group);
    const id = el.dataset.id;
    const inGroup = group.options.map((o) => o.id);
    if (m.options.includes(id)) {
      if (!(group.required && group.selection === 'single')) m.options = m.options.filter((x) => x !== id);
    } else if (group.selection === 'single') m.options = [...m.options.filter((x) => !inGroup.includes(x)), id];
    else m.options = [...m.options, id];
    render();
  },
  'item-qty': (el) => { state.modal.qty = Math.max(1, Math.min(999, state.modal.qty + Number(el.dataset.d))); render(); },
  'item-note': (el) => { state.modal.note = el.value; },
  'item-save': () => {
    const m = state.modal;
    const item = itemById(m.itemId);
    const variant = item.variants.find((v) => v.id === m.variantId);
    const cart = state.pos.cart;
    if (!stockAllows(variant.id, m.qty, m.lineKey ?? null)) return notAvailable(`${item.name}${variant.name ? ` ${variant.name}` : ''}`, Math.max(0, variant.available));
    if (m.lineKey) {
      const idx = cart.lines.findIndex((l) => l.key === m.lineKey);
      cart.lines[idx] = cartLineFrom({ item, variant, optionIds: m.options, qty: m.qty, note: m.note, discountIds: m.discountIds ?? cart.lines[idx].discountIds, key: m.lineKey });
    } else addToCart(cartLineFrom({ item, variant, optionIds: m.options, qty: m.qty, note: m.note }));
    closeModal();
  },
  'item-remove': () => { state.pos.cart.lines = state.pos.cart.lines.filter((l) => l.key !== state.modal.lineKey); closeModal(); },
  'line-inc': (el) => {
    const line = state.pos.cart.lines.find((l) => l.key === el.dataset.key);
    if (!line || line.qty >= 99) return;
    if (!stockAllows(line.variantId, 1)) return notAvailable(line.itemName, Math.max(0, itemById(line.itemId)?.variants.find((v) => v.id === line.variantId)?.available ?? 0));
    line.qty += 1;
    state.pos.flashKey = line.key;
    render();
  },
  'line-dec': (el) => {
    const cart = state.pos.cart;
    const line = cart.lines.find((l) => l.key === el.dataset.key);
    if (!line) return;
    if (line.qty > 1) line.qty -= 1;
    else cart.lines = cart.lines.filter((l) => l.key !== line.key);
    render();
  },
  'pos-line': (el) => {
    const line = state.pos.cart.lines.find((l) => l.key === el.dataset.key);
    if (!line) return undefined;
    const item = itemById(line.itemId);
    if (!item || !item.variants.some((v) => v.id === line.variantId)) return openModal({ type: 'line-missing', key: line.key });
    return openModal({ type: 'item', itemId: line.itemId, variantId: line.variantId, options: line.modifiers.map((m) => m.id), qty: line.qty, note: line.note, lineKey: line.key, discountIds: [...line.discountIds] });
  },
  'item-discount': (el) => {
    const m = state.modal;
    m.discountIds = m.discountIds.includes(el.dataset.id) ? m.discountIds.filter((d) => d !== el.dataset.id) : [...m.discountIds, el.dataset.id];
    render();
  },
  'line-remove': () => { state.pos.cart.lines = state.pos.cart.lines.filter((l) => l.key !== state.modal.key); closeModal(); },
  'offline-review': () => openModal({ type: 'offline-failed' }),
  'offline-retry': (el) => { retryFailed(el.dataset.id); render(); },
  'offline-discard': (el) => {
    if (state.view.confirmDiscard !== el.dataset.id) { state.view.confirmDiscard = el.dataset.id; toast('اضغط مرة أخرى لحذف البيع المحفوظ نهائياً'); return; }
    discardFailed(el.dataset.id);
  },
  'pos-all-lines': () => openModal({ type: 'all-lines' }),
  'ticket-toggle': () => { state.pos.ticketHidden = !state.pos.ticketHidden; saveTicketHidden(state.pos.ticketHidden); render(); },
  'pos-discounts': () => openModal({ type: 'discounts' }),
  'ticket-discount': (el) => {
    const cart = state.pos.cart;
    cart.discountIds = cart.discountIds.includes(el.dataset.id) ? cart.discountIds.filter((d) => d !== el.dataset.id) : [...cart.discountIds, el.dataset.id];
    render();
  },
  'pos-dining': (el) => { state.pos.cart.diningOption = el.value; },
  'pos-clear': () => {
    if (!state.view.confirmClear) {
      state.view.confirmClear = true;
      toast('اضغط مرة أخرى لمسح الطلب');
      setTimeout(() => { state.view.confirmClear = false; }, 2500);
      return;
    }
    state.view.confirmClear = false;
    state.pos.cart = emptyCart();
    render();
  },

  // ---- العميل
  'pos-customer': () => openModal({ type: 'customer', search: '', results: [] }),
  'customer-search': (el) => {
    const m = state.modal;
    m.search = el.value;
    clearTimeout(m.timer);
    m.timer = setTimeout(async () => {
      try { m.results = await get('/api/customers', { search: m.search }); render(); } catch (e) { fail(e); }
    }, 220);
  },
  'customer-pick': (el) => busy(async () => {
    const c = state.modal.results.find((x) => x.id === el.dataset.id);
    setCustomer(c);
    state.pos.cart.pointsRedeemed = 0;
    state.pos.cart.stampRedeem = false;
    // الملف الكامل (طلبه المعتاد، رصيده): تبقى النافذة مفتوحة لعرضه إن كان فيه ما يفيد الكاشير
    try {
      const full = await get(`/api/customers/${c.id}`);
      setCustomer(full);
      if (!full.usual?.length && !full.allergy && !full.prefs && !full.wallet && !cartStamp()?.ready) state.modal = null;
    } catch { state.modal = null; }
  }),
  'customer-create': (_el, _e, data) => busy(async () => {
    const c = await post('/api/customers', { name: data.name, phone: data.phone || null });
    setCustomer(c);
    state.modal = null;
    toast(`أُضيف ${c.name}`, 'ok');
  }),
  'customer-remove': () => { state.pos.cart.customer = null; state.pos.cart.pointsRedeemed = 0; state.pos.cart.stampRedeem = false; render(); },
  'stamp-use': () => { const cart = state.pos.cart; cart.stampRedeem = !cart.stampRedeem; cart.pointsRedeemed = 0; render(); },
  'customer-usual': (el) => {
    const u = state.pos.cart.customer?.usual?.[Number(el.dataset.i)];
    const item = u && state.catalog.items.find((i) => i.variants.some((v) => v.id === u.variantId));
    const variant = item?.variants.find((v) => v.id === u.variantId);
    if (!variant) { toast('الصنف لم يعد متاحاً', 'bad'); return; }
    // الإضافات بأسمائها من قائمة الصنف الحالية
    const optionIds = (item.modifierIds ?? []).map(modifierById).filter(Boolean).flatMap((m) => m.options).filter((o) => u.modifiers.includes(o.name)).map((o) => o.id);
    if (!stockAllows(variant.id, 1)) { notAvailable(u.itemName, 0); return; }
    addToCart(cartLineFrom({ item, variant, optionIds, qty: 1 }));
    toast(`أُضيف ${u.itemName}`, 'ok');
    render();
  },
  'wallet-topup': (_el, _e, data) => busy(async () => {
    const c = state.pos.cart.customer;
    const amount = parseAmount(data.amount);
    if (!Number.isSafeInteger(amount) || amount < 250) throw new Error('اكتب مبلغ الشحن');
    const r = await post(`/api/customers/${c.id}/wallet`, { clientId: uid(), amount, method: data.method });
    setCustomer({ ...c, ...r, usual: c.usual });
    const input = document.getElementById('wallet-amount');
    if (input) input.value = ''; // الحقل لا يحتفظ بالمبلغ بعد الشحن (منعاً لشحن مكرر بالخطأ)
    toast(`شُحن ${money(amount)} · الرصيد ${money(r.wallet)}`, 'ok');
  }),
  'coupon-apply': (_el, _e, data) => busy(async () => {
    const cart = state.pos.cart;
    const code = String(data.code ?? '').trim();
    if (!code) throw new Error('اكتب رمز الكوبون');
    const c = await get('/api/pos/coupon', { code, ...(cart.customer ? { customerId: cart.customer.id } : {}) });
    if (c.minTotal && cartTotals({ ...cart, coupon: null, pointsRedeemed: 0 }).gross < c.minTotal) throw new Error(`الكوبون لفاتورة ${money(c.minTotal)} أو أكثر`);
    cart.coupon = c;
    cart.pointsRedeemed = 0;
    state.modal = null;
    toast(`طُبّق كوبون ${c.code}`, 'ok');
  }),
  'coupon-remove': () => { state.pos.cart.coupon = null; render(); },
  'customer-points': (_el, _e, data) => {
    const cart = state.pos.cart;
    const pts = parseAmount(data.points) ?? 0;
    const max = Math.min(cart.customer.points, cartTotals({ ...cart, pointsRedeemed: 0 }).net);
    if (!Number.isSafeInteger(pts) || pts < 0 || pts > max) { toast(`الحد الأقصى ${max} نقطة`, 'bad'); return; }
    cart.pointsRedeemed = pts;
    closeModal();
  },

  // ---- التذاكر المفتوحة
  'qr-inbox': () => { openModal({ type: 'qr-inbox' }); loadQr().catch(() => {}); },
  'qr-accept': (el) => busy(async () => {
    let o;
    try { o = await post(`/api/pos/qr/${el.dataset.id}/accept`, { rev: Number(el.dataset.rev) || 1 }); } catch (e) {
      // الزبون عدّله أو ألغاه بعد ما شافه الكاشير: نعرض الجديد ونبلّغ
      if (['QR_CHANGED', 'QR_CANCELLED'].includes(e.code)) { await loadQr(); }
      throw e;
    }
    toast(`قُبل طلب ${o.tableName} وأُرسل للتحضير`, 'ok');
    state.ticketsCount = (await get('/api/tickets')).length;
    await loadQr();
  }),
  'qr-reject': (el) => busy(async () => {
    const m = state.modal;
    if (m.confirmReject !== el.dataset.id) { m.confirmReject = el.dataset.id; toast('اضغط «رفض» مرة ثانية للتأكيد'); return; }
    await post(`/api/pos/qr/${el.dataset.id}/reject`, { reason: null });
    toast('رُفض الطلب');
    await loadQr();
  }),
  'qr-block': (el) => busy(async () => {
    const m = state.modal;
    if (m.confirmBlock !== el.dataset.id) { m.confirmBlock = el.dataset.id; toast('اضغط «حظر» مرة ثانية: يُرفض طلبه ولا يستطيع الطلب من جهازه مرة أخرى'); return; }
    await post(`/api/pos/qr/${el.dataset.id}/block`, {});
    toast('حُظر الزبون', 'ok');
    await loadQr();
  }),
  'pos-tickets': async () => {
    openModal({ type: 'tickets' });
    try { state.modal.list = await get('/api/tickets'); render(); } catch (e) { fail(e); }
  },
  'pos-save': () => {
    const tk = state.pos.cart.ticket;
    if (tk) return saveTicket({ name: tk.name, note: tk.note, tableId: tk.tableId ?? null });
    openModal({ type: 'save-ticket' });
    if (hasFloor()) get('/api/tickets').then((list) => { if (state.modal?.type === 'save-ticket') { state.modal.list = list; render(); } }).catch(fail);
  },
  'floor-pick': (el) => {
    const t = floorTables().find((x) => x.id === el.dataset.id);
    if (t) saveTicket({ name: t.name, tableId: t.id, note: document.getElementById('ticket-note')?.value || null });
  },
  // ---- نقل طاولة (الزبائن انتقلوا من طاولة لأخرى): التذكرة بأسطرها تنتقل للطاولة الفارغة
  'move-start': () => { state.modal.move = { fromId: null }; render(); },
  'move-cancel': () => { state.modal.move = null; render(); },
  'move-back': () => { state.modal.move = { fromId: null }; render(); },
  'move-from': (el) => { state.modal.move = { fromId: el.dataset.id }; render(); },
  'move-to': (el) => busy(async () => {
    const m = state.modal;
    const from = m.list.find((t) => t.id === m.move?.fromId);
    if (!from) return;
    const moved = await post(`/api/tickets/${from.id}/move`, { tableId: el.dataset.id });
    m.list = m.list.map((t) => (t.id === moved.id ? moved : t));
    m.move = null;
    // التذكرة مفتوحة على شاشة البيع: تأخذ الاسم والطاولة والنسخة الجديدة
    const ct = state.pos.cart.ticket;
    if (ct?.id === moved.id) Object.assign(ct, { name: moved.name, tableId: moved.tableId, version: moved.version });
    toast(`انتقلت ${from.name} إلى ${moved.name}`, 'ok');
  }),
  'ticket-name': (el) => { document.getElementById('ticket-name').value = el.dataset.name; },
  'ticket-save': (_el, _e, data) => {
    if (!String(data.name ?? '').trim()) { toast('اكتب اسماً للتذكرة أو اختر طاولة', 'bad'); return; }
    saveTicket(data);
  },
  'ticket-open': (el) => {
    const t = state.modal.list.find((x) => x.id === el.dataset.id);
    const lines = [];
    let missing = 0;
    for (const l of t.lines) {
      const item = state.catalog.items.find((i) => i.variants.some((v) => v.id === l.variantId));
      if (!item) { missing += 1; continue; }
      const variant = item.variants.find((v) => v.id === l.variantId);
      lines.push(cartLineFrom({ item, variant, optionIds: l.modifierOptionIds, qty: l.qty, note: l.note, discountIds: l.discountIds, sentQty: l.sentQty ?? 0 }));
    }
    state.pos.cart = { lines, discountIds: t.discountIds, customer: null, pointsRedeemed: 0, diningOption: t.diningOption ?? state.settings.diningOptions[0].id,
      ticket: { id: t.id, version: t.version, name: t.name, note: t.note, tableId: t.tableId ?? null } };
    if (t.customerId) get(`/api/customers/${t.customerId}`).then((c) => { setCustomer(c); render(); }).catch(() => {});
    if (missing) toast(`${missing} صنف لم يعد متوفراً وأُزيل من التذكرة`, 'bad');
    closeModal();
  },
  'ticket-delete': (el) => busy(async () => {
    if (state.modal.confirmDelete !== el.dataset.id) { state.modal.confirmDelete = el.dataset.id; toast('اضغط مرة أخرى لتأكيد حذف التذكرة'); return; }
    await del(`/api/tickets/${el.dataset.id}`);
    state.modal.list = state.modal.list.filter((t) => t.id !== el.dataset.id);
    state.ticketsCount = state.modal.list.length;
    if (state.pos.cart.ticket?.id === el.dataset.id) state.pos.cart = emptyCart();
  }),

  'low-dismiss': () => { state.pos.lowDismissed = lowKey(state.catalog.lowStock ?? []); render(); },

  // ---- الدفع
  'pos-charge': () => {
    let total;
    try { total = cartTotals().total; } catch (e) { fail(e); return; }
    const cash = state.settings.paymentTypes.find((p) => p.active && p.kind === 'cash');
    openModal({ type: 'pay', stage: 'pay', total, payments: [], typeId: cash?.id, amountText: String(total), clientId: uid() });
  },
  'pay-type': (el) => {
    const m = state.modal;
    m.typeId = el.dataset.id;
    // المحفظة: المبلغ المقترح = الأقل من الباقي والرصيد
    if (m.typeId === WALLET.id) {
      const remaining = m.total - m.payments.reduce((a, x) => a + x.amount, 0);
      const left = (state.pos.cart.customer?.wallet ?? 0) - m.payments.filter((p) => p.typeId === WALLET.id).reduce((a, p) => a + p.amount, 0);
      m.amountText = String(Math.max(0, Math.min(remaining, left)));
    }
    render();
  },
  'pay-amount': (el) => { state.modal.amountText = el.value; render(); },
  'pay-add': () => {
    const m = state.modal;
    const p = currentPayment(m);
    if (!p) return;
    m.payments.push(p);
    const remaining = m.total - m.payments.reduce((a, x) => a + x.amount, 0);
    m.amountText = String(remaining);
    render();
  },
  'pay-remove': (el) => {
    const m = state.modal;
    m.payments.splice(Number(el.dataset.i), 1);
    m.amountText = String(m.total - m.payments.reduce((a, x) => a + x.amount, 0));
    render();
  },
  'pay-confirm': () => busy(async () => {
    const m = state.modal;
    const payments = [...m.payments];
    const remaining = m.total - payments.reduce((a, x) => a + x.amount, 0);
    if (remaining > 0) {
      const p = currentPayment(m);
      if (!p || p.amount !== remaining) throw new Error('أكمل المبلغ المتبقي');
      payments.push(p);
    }
    const cart = state.pos.cart;
    const body = {
      clientId: m.clientId,
      lines: cart.lines.map((l) => ({ variantId: l.variantId, qty: l.qty, modifierOptionIds: l.modifiers.map((x) => x.id), note: l.note || null, discountIds: l.discountIds, ...(l.sentQty ? { sentQty: Math.min(l.sentQty, l.qty) } : {}) })),
      discountIds: cart.discountIds, customerId: cart.customer?.id ?? null, pointsRedeemed: cart.pointsRedeemed,
      ...(cart.coupon ? { couponCode: cart.coupon.code } : {}),
      ...(cartTier(cart) ? { tierId: cartTier(cart).id } : {}),
      ...(cartStamp(cart)?.use ? { stampRedeem: true } : {}),
      diningOption: cart.diningOption, ticketId: cart.ticket?.id ?? null, ticketName: cart.ticket?.name ?? null,
      clientTotal: m.total, payments: payments.map((p) => ({ typeId: p.typeId, amount: p.amount, tendered: p.tendered })),
    };
    let r;
    try {
      r = await post('/api/sales', body);
      state.online = true;
    } catch (e) {
      if (e.code !== 'NETWORK') throw e;
      // انقطع الإنترنت: يُحفظ البيع على الجهاز ويُرسل تلقائياً عند عودة الاتصال (نفس clientId → لا تكرار)
      state.online = false;
      const change = payments.reduce((a, p) => a + Math.max(0, (p.tendered ?? p.amount) - p.amount), 0);
      queueSale(body, { total: m.total, lines: cart.lines.reduce((a, l) => a + l.qty, 0), employee: state.employee?.name ?? '' });
      state.modal = { type: 'pay', stage: 'done', offline: true, receipt: { number: null, totals: { total: m.total }, payments: [{ change }], pointsEarned: 0 } };
      if (cart.ticket) state.ticketsCount = Math.max(0, state.ticketsCount - 1);
      state.pos.cart = emptyCart();
      return;
    }
    state.modal = { type: 'pay', stage: 'done', receipt: r.receipt };
    // طباعة تلقائية بعد الدفع (من الإعدادات)، ومعها تذكرة المطبخ إن طُلبت
    const rc = state.settings?.receipt ?? {};
    if (rc.autoPrint || rc.kitchenTicket) setTimeout(() => (rc.autoPrint ? printReceipt(r.receipt, { withKitchen: !!rc.kitchenTicket }) : printKitchen(r.receipt)), 50);
    // «البيجر»: طلب ينتظر التحضير → رمز يمسحه الزبون من الشاشة ويتابعه على تلفونه
    if (r.receipt.prep?.status === 'new') {
      const done = state.modal;
      post(`/api/pos/pager/${r.receipt.id}`, {}).then((x) => { if (state.modal === done) { done.pagerToken = x.token; render(); } }).catch(() => {});
    }
    if (cart.ticket) state.ticketsCount = Math.max(0, state.ticketsCount - 1);
    state.pos.cart = emptyCart();
    refreshAvailability();
  }),
  'pay-print': (el) => printReceipt(state.modal.receipt, { paper: el.dataset.k || undefined }),
  'pay-new': () => closeModal(),
});

const WALLET = { id: 'wallet', name: 'المحفظة', kind: 'wallet' };

/** الزبون على الطلب: ما يحتاجه البيع والعرض فقط */
function setCustomer(c) {
  const tz = state.settings?.tzOffsetMin ?? 180;
  const today = new Date(Date.now() + tz * 60000).toISOString().slice(0, 10);
  state.pos.cart.customer = { id: c.id, name: c.name, phone: c.phone ?? null, points: c.points ?? 0, wallet: c.wallet ?? 0, totalSpent: c.totalSpent ?? 0,
    stamps: c.stamps ?? 0, prefs: c.prefs ?? null, allergy: c.allergy ?? null, usual: c.usual ?? state.pos.cart.customer?.usual ?? [], birthdaySoon: nearBirthday(c.birthday, today) };
}

function currentPayment(m) {
  const type = m.typeId === WALLET.id ? WALLET : state.settings.paymentTypes.find((p) => p.id === m.typeId);
  const remaining = m.total - m.payments.reduce((a, x) => a + x.amount, 0);
  const amount = parseAmount(m.amountText) ?? remaining;
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > remaining) { toast('مبلغ غير صالح', 'bad'); return null; }
  if (type.id === WALLET.id) {
    const left = (state.pos.cart.customer?.wallet ?? 0) - m.payments.filter((p) => p.typeId === WALLET.id).reduce((a, p) => a + p.amount, 0);
    if (amount > left) { toast(`رصيد المحفظة ${money(left)} فقط`, 'bad'); return null; }
  }
  return { typeId: type.id, typeName: type.name, amount, tendered: amount };
}

async function saveTicket(data) {
  await busy(async () => {
    const cart = state.pos.cart;
    const body = {
      id: cart.ticket?.id, version: cart.ticket?.version, name: data.name, note: data.note || null, tableId: data.tableId || null,
      lines: cart.lines.map((l) => ({ variantId: l.variantId, qty: l.qty, modifierOptionIds: l.modifiers.map((x) => x.id), discountIds: l.discountIds, note: l.note || null, ...(l.sentQty ? { sentQty: Math.min(l.sentQty, l.qty) } : {}) })),
      discountIds: cart.discountIds, customerId: cart.customer?.id ?? null, diningOption: cart.diningOption, displayTotal: cartTotals().total,
    };
    await post('/api/tickets', body);
    if (!cart.ticket) state.ticketsCount += 1;
    state.pos.cart = emptyCart();
    state.modal = null;
    toast(`حُفظت التذكرة: ${data.name}`, 'ok');
  });
}

async function refreshAvailability() {
  try {
    const before = new Set((state.catalog?.lowStock ?? []).map((x) => `${x.variantId}:${x.out}`));
    state.catalog = (await get('/api/pos/bootstrap')).catalog;
    syncImages(state.catalog.items);
    // مادة نزلت تحت الحد (أو نفدت) بسبب هذا البيع: تنبيه فوري
    const fresh = state.catalog.lowStock.filter((x) => !before.has(`${x.variantId}:${x.out}`));
    if (fresh.length) toast(`${fresh[0].out ? 'نفد' : 'انخفض مخزون'}: ${fresh.map((x) => x.name).join('، ')}`, 'bad');
    render();
  } catch { /* غير حرج */ }
}

export async function enter() {
  if (!state.catalog) await loadBootstrap();
  else {
    const b = await get('/api/pos/bootstrap');
    Object.assign(state, { settings: b.settings, catalog: b.catalog, shift: b.shift, ticketsCount: b.ticketsCount });
  }
  startQrPolling();
}

// ---------------------------------------------------------------- طلبات الطاولات (QR): تصل للكاشير وينتظر قراره
let qrTimer = null;
const qrWaiting = (s) => (s.qrPending ?? []).filter((o) => o.status !== 'cancelled');
async function loadQr() {
  if (!state.settings?.features?.qr || !can('pos.sell') || state.online === false) { state.qrPending = []; return; }
  const first = state.qrPending == null;
  const before = new Map((state.qrPending ?? []).map((o) => [o.id, o]));
  state.qrPending = await get('/api/pos/qr');
  // تبليغ الكاشير: طلب جديد، أو زبون عدّل/ألغى طلبه
  const msgs = [];
  for (const o of state.qrPending) {
    const was = before.get(o.id);
    if (o.status === 'cancelled') { if (!first && was?.status === 'pending') msgs.push([`${o.tableName}: الزبون ألغى طلبه`, 'bad']); }
    else if (!was) { if (!first) msgs.push([`طلب جديد من ${o.tableName}`, 'ok']); }
    else if ((o.rev ?? 1) > (was.rev ?? 1)) msgs.push([`${o.tableName}: الزبون عدّل طلبه`, 'bad']);
  }
  if (first && qrWaiting(state).length) msgs.push([`طلب جديد من ${qrWaiting(state)[0].tableName}`, 'ok']);
  if (msgs.length) toast(msgs.map((m) => m[0]).join(' · '), msgs.some((m) => m[1] === 'bad') ? 'bad' : 'ok');
  render();
}
function startQrPolling() {
  clearInterval(qrTimer);
  if (!state.settings?.features?.qr) return;
  loadQr().catch(() => {});
  qrTimer = setInterval(() => { if (state.employee && state.settings?.features?.qr) loadQr().catch(() => {}); else clearInterval(qrTimer); }, 10_000);
}
