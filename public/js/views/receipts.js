// الإيصالات: البحث، التفاصيل، إعادة الطباعة، والاسترجاع (كلي أو جزئي).
import { dateTime, esc, localDate, money, time } from '../../../shared/format.js';
import { get, post, uid } from '../api.js';
import { icon } from '../icons.js';
import { busy, can, fail, field, modalFrame, on, openModal, render, state, toast } from '../ui.js';
import { openCancel } from './cancel.js';

const STATUS = { paid: ['مدفوع', 'ok'], partially_refunded: ['مسترجع جزئياً', 'warn'], refunded: ['مسترجع', 'bad'] };
const KIND = [['all', 'الكل'], ['cash', 'نقد'], ['card', 'كي وبطاقة'], ['other', 'محفظة وغيره'], ['back', 'المرتجع والملغى']];
const dayIso = (offsetDays, tz) => new Date(Date.now() + tz * 60000 - offsetDays * 86400000).toISOString().slice(0, 10);

/** فلترة القائمة المحمّلة حسب نوع الدفع/المرتجع (بلا طلب جديد للخادم) */
function filtered(v) {
  const k = v.kind ?? 'all';
  return (v.list ?? []).filter((r) => {
    if (k === 'all') return true;
    if (k === 'back') return r.type === 'refund' || r.status !== 'paid' || r.cancel;
    if (r.type !== 'sale') return false;
    const kinds = r.kinds ?? [];
    return k === 'other' ? kinds.some((x) => x !== 'cash' && x !== 'card') : kinds.includes(k);
  });
}

export const routes = {
  receipts(s) {
    const v = s.view.receipts ?? {};
    const tz = s.settings?.tzOffsetMin ?? 180;
    const today = dayIso(0, tz);
    const yesterday = dayIso(1, tz);
    const list = v.list === undefined ? undefined : filtered(v);
    const selected = v.detail;
    // الملخص: ما في القائمة الحالية (صافي = المبيعات − المرتجعات)
    const sales = (list ?? []).filter((r) => r.type === 'sale');
    const back = (list ?? []).filter((r) => r.type === 'refund');
    const net = sales.reduce((a, r) => a + r.total, 0) - back.reduce((a, r) => a + r.total, 0);
    let lastDay = '';
    const rows = (list ?? []).map((r) => {
      const day = localDate(r.createdAt, tz);
      const head = !v.date && day !== lastDay ? `<li class="rc-day">${day === localDate(Date.now(), tz) ? 'اليوم' : esc(day)}</li>` : '';
      lastDay = day;
      const refund = r.type === 'refund';
      const tag = refund ? `<span class="pill bad">${r.cancel ? 'إلغاء' : 'استرجاع'}${r.refundOfNumber ? ` لـ#${r.refundOfNumber}` : ''}</span>`
        : r.cancel && r.status === 'refunded' ? '<span class="pill bad">ملغى</span>' : r.status !== 'paid' ? `<span class="pill ${STATUS[r.status][1]}">${STATUS[r.status][0]}</span>` : '';
      return `${head}<li><button class="rc-row ${selected?.id === r.id ? 'sel' : ''} ${refund ? 'neg' : ''}" data-action="receipt-open" data-id="${r.id}">
        <span class="rc-no num">#${r.number}</span>
        <span class="rc-mid"><span class="rc-top">${time(r.createdAt, tz)} · ${r.itemsCount ?? ''} صنف ${tag}</span>
          <small>${esc(r.payments.join(' + '))}${r.customerName ? ` · ${esc(r.customerName)}` : ''} · ${esc(r.employeeName)}</small>
          ${r.cancel && r.reason ? `<small class="rc-reason">✎ ${esc(r.reason)}</small>` : ''}</span>
        <b class="rc-amt num">${refund ? '−' : ''}${money(r.total)}</b></button></li>`;
    }).join('');
    const dayBtn = (iso, label) => `<button class="${v.date === iso ? 'on' : ''}" data-action="receipts-day" data-d="${iso}">${label}</button>`;
    return `<div class="page rc-page ${selected ? 'has-detail' : ''}">
      <div class="page-head"><h1>الإيصالات</h1>
        ${list ? `<div class="rc-sum"><span><b class="num">${sales.length}</b> إيصال</span>${back.length ? `<span><b class="num">${back.length}</b> مرتجع</span>` : ''}<span>الصافي <b class="num">${money(net)}</b></span></div>` : ''}</div>
      <div class="rc-bar">
        <div class="search-box grow">${icon('search', 'sm')}<input type="search" id="rc-search" placeholder="رقم الإيصال أو اسم العميل" value="${esc(v.search ?? '')}" data-input="receipts-search" autocomplete="off" inputmode="search"></div>
        <div class="seg">${dayBtn('', 'الكل')}${dayBtn(today, 'اليوم')}${dayBtn(yesterday, 'أمس')}</div>
        <input type="date" id="rc-date" value="${esc(v.date && v.date !== today && v.date !== yesterday ? v.date : '')}" max="${today}" data-change="receipts-date" aria-label="يوم آخر">
      </div>
      <div class="rc-kinds">${KIND.map(([k, t]) => `<button class="chip ${(v.kind ?? 'all') === k ? 'on' : ''}" data-action="receipts-kind" data-k="${k}">${t}</button>`).join('')}</div>
      <div class="rc-split">
        <ul class="rc-list" data-keep-scroll="rc-list">
          ${list === undefined ? '<li class="muted" style="padding:16px">جارٍ التحميل…</li>' : rows || `<li class="empty">${icon('receipt')}<p>${v.search || v.date || (v.kind && v.kind !== 'all') ? 'لا إيصالات بهذا البحث' : 'لا إيصالات بعد'}</p></li>`}
          ${list && v.list.length >= 120 ? '<li class="muted small" style="padding:10px 14px">تظهر آخر 120 عملية. اختر يوماً أو ابحث برقم للوصول لغيرها.</li>' : ''}
        </ul>
        <div class="rc-detail">${selected ? receiptCard(selected, s) : `<div class="card empty">${icon('receipt')}<p>اختر إيصالاً لعرض تفاصيله وطباعته</p></div>`}</div>
      </div>
    </div>`;
  },
};

function receiptCard(r, s) {
  const tz = s.settings?.tzOffsetMin ?? 180;
  const refundable = r.type === 'sale' && r.lines.some((l) => l.refundedQty < l.qty);
  const canCancel = refundable && (can('pos.refund') || (can('pos.cancel') && r.shiftId && r.shiftId === s.shift?.id));
  return `<article class="receipt-paper">
    <div class="rc-actions">
      <button class="btn sm icon-only rc-back" data-action="receipt-close" aria-label="رجوع للقائمة">${icon('arrow', 'sm')}</button>
      <button class="btn sm primary" data-action="receipt-print">${icon('print', 'sm')} طباعة</button>
      <button class="btn sm" data-action="receipt-print" data-k="a4">${icon('receipt', 'sm')} فاتورة A4</button>
      <button class="btn sm" data-action="receipt-share">${icon('chat', 'sm')} مشاركة</button>
    </div>
    <div class="row"><div><h2 class="num">#${r.number}</h2><div class="muted small">${dateTime(r.createdAt, tz)} · ${esc(r.employeeName)} · ${esc(r.diningOption ?? '')}${r.ticketName ? ` · ${esc(r.ticketName)}` : ''}</div></div>
      <span class="spacer"></span>${r.type === 'refund' ? `<span class="pill bad">${r.cancel ? 'إلغاء' : 'استرجاع'} للإيصال #${r.refundOfNumber}</span>${r.wasteCost ? ' <span class="pill warn">هدر</span>' : ''}` : r.cancelled?.full ? '<span class="pill bad">ملغى</span>' : `<span class="pill ${STATUS[r.status][1]}">${STATUS[r.status][0]}</span>`}</div>
    ${r.customerName ? `<div class="row small">${icon('user', 'sm')} ${esc(r.customerName)}${r.pointsEarned ? ` · <span class="pill olive">+${r.pointsEarned} نقطة</span>` : ''}${r.pointsRedeemed ? ` · <span class="pill">استبدل ${r.pointsRedeemed}</span>` : ''}</div>` : ''}
    ${r.reason ? `<div class="small muted">السبب: ${esc(r.reason)}</div>` : ''}
    ${r.cancelled ? `<div class="small" style="color:var(--bad)">${icon('alert', 'sm')} أُلغي${r.cancelled.full ? '' : ' جزئياً'} بواسطة ${esc(r.cancelled.byName)} · ${dateTime(r.cancelled.at, tz)} — ${esc(r.cancelled.reason)}</div>` : ''}
    <div class="dash"></div>
    ${r.lines.map((l) => `<div class="r-line"><div><b>${l.qty}× ${esc(l.itemName)}</b> ${l.variantName ? `<span class="muted">${esc(l.variantName)}</span>` : ''}
        ${l.modifiers.length ? `<div class="muted small">${l.modifiers.map((m) => esc(m.name)).join('، ')}</div>` : ''}
        ${l.note ? `<div class="muted small">✎ ${esc(l.note)}</div>` : ''}
        ${l.refundedQty ? `<div class="small" style="color:var(--bad)">مسترجع ${l.refundedQty}</div>` : ''}</div>
      <div class="num" style="text-align:end">${money(l.gross)}${l.discount ? `<div class="muted small">−${money(l.discount)}</div>` : ''}</div></div>`).join('')}
    <div class="dash"></div>
    <div class="r-line"><span class="muted">المجموع</span><span class="num">${money(r.totals.gross)}</span></div>
    ${r.totals.discountTotal ? `<div class="r-line"><span class="muted">الخصومات${r.discounts?.length ? ` (${esc(r.discounts.map((d) => d.name).join('، '))})` : ''}</span><span class="num">−${money(r.totals.discountTotal)}</span></div>` : ''}
    ${r.totals.tax ? `<div class="r-line"><span class="muted">الضريبة${r.totals.taxMode === 'included' ? ' (مشمولة)' : ''}</span><span class="num">${money(r.totals.tax)}</span></div>` : ''}
    <div class="r-line rc-total"><h3>${r.type === 'refund' ? 'المبلغ المسترجع' : 'الإجمالي'}</h3><h3 class="num">${money(r.totals.total)}</h3></div>
    ${r.payments.map((p) => `<div class="r-line small"><span>${esc(p.typeName)}${p.tendered > p.amount ? ` · مستلم ${money(p.tendered)}` : ''}</span><span class="num">${money(p.amount)}${p.change ? ` · باقي ${money(p.change)}` : ''}</span></div>`).join('')}
    ${(canCancel || (refundable && can('pos.refund'))) ? `<div class="rc-foot">
      ${refundable && can('pos.refund') ? `<button class="btn sm" data-action="refund-start">${icon('refund', 'sm')} استرجاع</button>` : ''}
      ${canCancel ? `<button class="btn sm danger" data-action="receipt-cancel">${icon('x', 'sm')} إلغاء الطلب</button>` : ''}</div>` : ''}
    ${r.refunds?.length ? `<div class="dash"></div><div class="small"><b>الاسترجاعات:</b> ${r.refunds.map((x) => `<a href="#/receipts" data-action="receipt-open" data-id="${x.id}">#${x.number}</a> (${money(x.totals.total)})`).join(' · ')}</div>` : ''}
  </article>`;
}

export const modals = {
  refund(s) {
    const m = s.modal;
    const r = s.view.receipts.detail;
    const types = s.settings.paymentTypes.filter((p) => p.active);
    const lines = r.lines.map((l, i) => {
      const left = l.qty - l.refundedQty;
      if (!left) return '';
      const q = m.qty[i] ?? 0;
      return `<div class="row wrap card pad" style="padding:12px"><div style="flex:1;min-width:0"><b>${esc(l.itemName)}</b> ${esc(l.variantName ?? '')}<div class="muted small">متبقٍ ${left} · ${money(l.net)} بعد الخصم للكمية ${l.qty}</div></div>
        <div class="stepper"><button data-action="refund-qty" data-i="${i}" data-d="-1">−</button><span>${q}</span><button data-action="refund-qty" data-i="${i}" data-d="1" ${q >= left ? 'disabled' : ''}>+</button></div></div>`;
    }).join('');
    const any = Object.values(m.qty).some((q) => q > 0);
    return modalFrame({ title: `استرجاع من الإيصال #${r.number}`, cls: 'wide', body: `
      <div class="row"><button class="btn sm" data-action="refund-all">استرجاع الكل</button></div>
      ${lines}
      <form class="stack" data-form="refund-submit" id="refund-form">
        <div class="grid-2">
          ${field('طريقة إرجاع المبلغ', `<select name="paymentTypeId" id="refund-type"><option value="">كما دفع الزبون (${esc(r.payments.map((p) => p.typeName).join(' + '))})</option>${types.map((p) => `<option value="${p.id}">${esc(p.name)} فقط</option>`).join('')}${r.customerId ? `<option value="wallet">محفظة ${esc(r.customerName ?? 'الزبون')} (رصيد)</option>` : ''}</select>`)}
          ${field('السبب', '<input name="reason" id="refund-reason" required minlength="2" maxlength="120" placeholder="طلب خاطئ، جودة…">')}
        </div>
        <label class="check"><input type="checkbox" name="restock" id="refund-restock"> إعادة الأصناف الجاهزة إلى المخزون (المشروبات المحضّرة لا تعود)</label>
        <button class="btn danger solid lg" type="submit" ${any && !s.busy ? '' : 'disabled'}>${icon('refund', 'sm')} تنفيذ الاسترجاع</button>
      </form>` });
  },
  'receipt-preview'(s) {
    return modalFrame({ title: s.modal.title ?? 'معاينة الإيصال', cls: s.modal.size === 'a4' ? 'wide' : '', body: `<div style="background:#fff;border-radius:8px;padding:8px">${s.modal.html}</div>
      <p class="muted small">الطباعة متاحة في التطبيق المثبت على جهازك؛ هذه معاينة فقط.</p>` });
  },
};

export async function enter(params) {
  if (!state.view.receipts) state.view.receipts = { search: '', date: dayIso(0, state.settings?.tzOffsetMin ?? 180), kind: 'all' };
  await loadList();
  if (params.sub) await openReceipt(params.sub);
}

async function loadList() {
  const v = state.view.receipts;
  const q = { search: v.search, limit: 120 };
  if (v.date) Object.assign(q, { from: v.date, to: v.date });
  v.list = await get('/api/receipts', q);
  render();
}

async function openReceipt(id) {
  state.view.receipts.detail = await get(`/api/receipts/${id}`);
  render();
}

on({
  'receipts-search': (el) => {
    const v = state.view.receipts;
    v.search = el.value;
    clearTimeout(v.timer);
    v.timer = setTimeout(() => loadList().catch(fail), 250);
  },
  'receipts-date': (el) => { state.view.receipts.date = el.value; loadList().catch(fail); },
  'receipts-day': (el) => { state.view.receipts.date = el.dataset.d; loadList().catch(fail); },
  'receipts-kind': (el) => { state.view.receipts.kind = el.dataset.k; render(); },
  'receipt-close': () => { state.view.receipts.detail = null; render(); },
  'receipt-share': async () => {
    const r = state.view.receipts.detail;
    const text = receiptText(r);
    if (navigator.share) { try { await navigator.share({ title: `إيصال #${r.number}`, text }); } catch (e) { if (e?.name !== 'AbortError') toast('تعذرت المشاركة', 'bad'); } return; }
    try { await navigator.clipboard.writeText(text); toast('نُسخ الإيصال', 'ok'); } catch { toast('تعذر النسخ', 'bad'); }
  },
  'receipt-open': (el) => openReceipt(el.dataset.id).catch(fail),
  'receipt-print': (el) => printReceipt(state.view.receipts.detail, { paper: el.dataset.k || undefined }),
  'receipt-cancel': () => {
    const r = state.view.receipts.detail;
    openCancel({ id: r.id, number: r.number, prep: r.prep, paymentTypeId: r.payments[0]?.typeId ?? null,
      lines: r.lines.map((l) => ({ name: l.itemName, variant: l.variantName, qty: l.qty, refundedQty: l.refundedQty, total: l.total })) },
    { after: async () => { await openReceipt(r.id); await loadList(); } });
  },
  'refund-start': () => openModal({ type: 'refund', qty: {}, clientId: uid() }),
  'refund-qty': (el) => {
    const m = state.modal;
    const i = Number(el.dataset.i);
    const line = state.view.receipts.detail.lines[i];
    m.qty[i] = Math.max(0, Math.min(line.qty - line.refundedQty, (m.qty[i] ?? 0) + Number(el.dataset.d)));
    render();
  },
  'refund-all': () => {
    const m = state.modal;
    state.view.receipts.detail.lines.forEach((l, i) => { m.qty[i] = l.qty - l.refundedQty; });
    render();
  },
  'refund-submit': (_el, _e, data) => busy(async () => {
    const m = state.modal;
    const r = state.view.receipts.detail;
    const lines = Object.entries(m.qty).filter(([, q]) => q > 0).map(([i, q]) => ({ index: Number(i), qty: q }));
    const res = await post(`/api/receipts/${r.id}/refund`, { clientId: m.clientId, lines, reason: data.reason, paymentTypeId: data.paymentTypeId || undefined, restock: data.restock });
    state.modal = null;
    toast(`تم الاسترجاع: ${money(res.receipt.totals.total)} · إيصال #${res.receipt.number}`, 'ok');
    await openReceipt(r.id);
    await loadList();
  }),
});

// ---------------------------------------------------------------- الطباعة (80 مم)
/** إيصال حراري (80 أو 58 مم) */
export function receiptHtml(r, settings, { paper } = {}) {
  const s = settings ?? state.settings ?? {};
  const tz = s.tzOffsetMin ?? 180;
  const size = paper ?? s.receipt?.paper ?? '80';
  const m = (n) => money(n, { symbol: false });
  return `<div class="paper80 ${size === '58' ? 'p58' : ''}" dir="rtl">
    ${s.logo?.src ? `<div class="c"><img class="r-logo" src="${s.logo.src.replace(/"/g, '')}" alt=""></div>` : ''}
    <div class="c big">${esc(s.name ?? '')}</div>
    ${s.address ? `<div class="c">${esc(s.address)}</div>` : ''}${s.phone ? `<div class="c" dir="ltr">${esc(s.phone)}</div>` : ''}
    ${s.receipt?.taxId ? `<div class="c">الرقم الضريبي: ${esc(s.receipt.taxId)}</div>` : ''}
    ${s.receipt?.header ? `<div class="c">${esc(s.receipt.header)}</div>` : ''}
    <hr><div class="row80"><b>${r.type === 'refund' ? 'استرجاع' : 'إيصال'} #${r.number}</b><span>${esc(r.diningOption ?? '')}</span></div>
    <div>${dateTime(r.createdAt, tz)}</div><div>الكاشير: ${esc(r.employeeName)}</div>
    ${r.customerName && s.receipt?.showCustomer !== false ? `<div>العميل: ${esc(r.customerName)}</div>` : ''}
    ${r.ticketName ? `<div>${esc(r.ticketName)}</div>` : ''}<hr>
    ${r.lines.map((l) => `<div class="row80"><span>${l.qty}× ${esc(l.itemName)}${l.variantName ? ` ${esc(l.variantName)}` : ''}</span><span>${m(l.gross)}</span></div>
      ${l.modifiers.length ? `<div>&nbsp;&nbsp;+ ${l.modifiers.map((x) => esc(x.name)).join('، ')}</div>` : ''}`).join('')}
    <hr><div class="row80"><span>المجموع</span><span>${m(r.totals.gross)}</span></div>
    ${r.totals.discountTotal ? `<div class="row80"><span>الخصم</span><span>-${m(r.totals.discountTotal)}</span></div>` : ''}
    ${r.totals.tax ? `<div class="row80"><span>الضريبة${r.totals.taxMode === 'included' ? ' (مشمولة)' : ''}</span><span>${m(r.totals.tax)}</span></div>` : ''}
    <div class="row80 big"><span>الإجمالي د.ع</span><span>${m(r.totals.total)}</span></div>
    ${r.payments.map((p) => `<div class="row80"><span>${esc(p.typeName)}</span><span>${m(p.tendered ?? p.amount)}</span></div>${p.change ? `<div class="row80"><span>الباقي</span><span>${m(p.change)}</span></div>` : ''}`).join('')}
    ${r.pointsEarned ? `<div>نقاط مكتسبة: ${r.pointsEarned}</div>` : ''}
    <hr>${s.receipt?.footer ? `<div class="c">${esc(s.receipt.footer)}</div>` : ''}
  </div>`;
}

/** فاتورة A4: لمن يطلب فاتورة رسمية (شركة، حساب، مصاريف عمل) */
export function invoiceHtml(r, settings) {
  const s = settings ?? state.settings ?? {};
  const tz = s.tzOffsetMin ?? 180;
  const m = (n) => money(n, { symbol: false });
  const refund = r.type === 'refund';
  return `<div class="inv" dir="rtl">
    <header class="inv-head"><div>${s.logo?.src ? `<img class="inv-logo" src="${s.logo.src.replace(/"/g, '')}" alt="">` : ''}<h1>${esc(s.name ?? '')}</h1>
        ${s.address ? `<div>${esc(s.address)}</div>` : ''}${s.phone ? `<div dir="ltr" style="text-align:end">${esc(s.phone)}</div>` : ''}
        ${s.receipt?.taxId ? `<div>الرقم الضريبي: ${esc(s.receipt.taxId)}</div>` : ''}</div>
      <div class="inv-title"><h2>${refund ? 'إشعار استرجاع' : 'فاتورة'}</h2><div>رقم <b>${r.number}</b></div><div>${dateTime(r.createdAt, tz)}</div></div></header>
    <div class="inv-meta">
      ${r.customerName ? `<div><span>العميل</span><b>${esc(r.customerName)}</b></div>` : ''}
      <div><span>نوع الطلب</span><b>${esc(r.diningOption ?? '')}${r.ticketName ? ` · ${esc(r.ticketName)}` : ''}</b></div>
      <div><span>الكاشير</span><b>${esc(r.employeeName)}</b></div>
      ${refund && r.refundOfNumber ? `<div><span>للفاتورة</span><b>#${r.refundOfNumber}</b></div>` : ''}
    </div>
    <table class="inv-table"><thead><tr><th>#</th><th>الصنف</th><th>الكمية</th><th>سعر الوحدة</th><th>الخصم</th><th>المجموع</th></tr></thead><tbody>
      ${r.lines.map((l, i) => `<tr><td>${i + 1}</td><td><b>${esc(l.itemName)}</b>${l.variantName ? ` ${esc(l.variantName)}` : ''}${l.modifiers.length ? `<div class="inv-sub">${l.modifiers.map((x) => esc(x.name)).join('، ')}</div>` : ''}</td>
        <td>${l.qty}</td><td>${m(l.unitPrice ?? Math.round(l.gross / l.qty))}</td><td>${l.discount ? m(l.discount) : '—'}</td><td>${m(l.net ?? l.gross)}</td></tr>`).join('')}
    </tbody></table>
    <div class="inv-totals">
      <div><span>المجموع</span><b>${m(r.totals.gross)}</b></div>
      ${r.totals.discountTotal ? `<div><span>الخصومات</span><b>-${m(r.totals.discountTotal)}</b></div>` : ''}
      ${r.totals.tax ? `<div><span>${esc(s.tax?.name ?? 'الضريبة')}${r.totals.taxMode === 'included' ? ' (مشمولة)' : ''}</span><b>${m(r.totals.tax)}</b></div>` : ''}
      <div class="grand"><span>${refund ? 'المبلغ المسترجع' : 'الإجمالي'}</span><b>${m(r.totals.total)} د.ع</b></div>
      ${r.payments.map((p) => `<div class="pay"><span>${esc(p.typeName)}</span><b>${m(p.amount)}</b></div>`).join('')}
    </div>
    <footer class="inv-foot">${s.receipt?.footer ? esc(s.receipt.footer) : 'شكراً لزيارتكم'}</footer>
  </div>`;
}

/** تذكرة المطبخ: الأصناف والإضافات والملاحظات بخط كبير، بلا أسعار (لمن لا يستخدم شاشة التحضير) */
export function kitchenHtml(r, settings) {
  const s = settings ?? state.settings ?? {};
  const tz = s.tzOffsetMin ?? 180;
  const left = (l) => l.qty - (l.sentQty ?? 0);
  return `<div class="paper80 kitchen ${s.receipt?.paper === '58' ? 'p58' : ''}" dir="rtl">
    <div class="c big">طلب #${r.number}</div><div class="c">${esc(r.diningOption ?? '')}${r.ticketName ? ` · ${esc(r.ticketName)}` : ''} · ${time(r.createdAt, tz)}</div>
    ${r.customerPrefs ? `<div class="c">⚠ ${esc(r.customerPrefs)}</div>` : ''}<hr>
    ${r.lines.filter((l) => left(l) > 0).map((l) => `<div class="k-line"><b>${left(l)}×</b> ${esc(l.itemName)}${l.variantName ? ` ${esc(l.variantName)}` : ''}</div>
      ${l.modifiers.length ? `<div>&nbsp;&nbsp;+ ${l.modifiers.map((x) => esc(x.name)).join('، ')}</div>` : ''}${l.note ? `<div>&nbsp;&nbsp;✎ ${esc(l.note)}</div>` : ''}`).join('')}
    <hr><div class="c">${esc(r.employeeName)}</div></div>`;
}

/** طباعة الإيصال بحجم الورق المختار في الإعدادات، أو فاتورة A4 عند الطلب؛ مع تذكرة المطبخ إن طُلبت */
export function printReceipt(r, { paper, withKitchen = false } = {}) {
  const s = state.settings ?? {};
  const size = paper ?? s.receipt?.paper ?? '80';
  if (size === 'a4') { printHtml(invoiceHtml(r), 'معاينة الفاتورة', 'a4'); return; }
  const kitchen = withKitchen && r.lines.some((l) => l.qty > (l.sentQty ?? 0)) ? `<div class="page-break"></div>${kitchenHtml(r)}` : '';
  printHtml(receiptHtml(r, s, { paper: size }) + kitchen, 'معاينة الإيصال', size);
}

/** نص الإيصال للمشاركة (واتساب، رسالة) */
export function receiptText(r) {
  const s = state.settings ?? {};
  const tz = s.tzOffsetMin ?? 180;
  const m = (n) => money(n);
  return [`${s.name ?? ''} · ${r.type === 'refund' ? 'استرجاع' : 'إيصال'} #${r.number}`, dateTime(r.createdAt, tz), '',
    ...r.lines.map((l) => `${l.qty}× ${l.itemName}${l.variantName ? ` ${l.variantName}` : ''} — ${m(l.gross)}`), '',
    ...(r.totals.discountTotal ? [`الخصم: −${m(r.totals.discountTotal)}`] : []),
    `الإجمالي: ${m(r.totals.total)}`, ...r.payments.map((p) => `${p.typeName}: ${m(p.amount)}`), ...(s.receipt?.footer ? ['', s.receipt.footer] : [])].join('\n');
}

/** طباعة ورقة (إيصال 80/58 مم، فاتورة A4، أو التقرير اليومي). النسخة التجريبية تعرض معاينة بدل نافذة الطباعة */
export function printHtml(html, title = 'معاينة الإيصال', size = '80') {
  if (globalThis.MORECASH_BACKEND) { openModal({ type: 'receipt-preview', html, title, size }); return; }
  let area = document.getElementById('print-area');
  if (!area) { area = document.createElement('div'); area.id = 'print-area'; document.body.appendChild(area); }
  // حجم الصفحة للطابعة: الحراري بعرض الورق وطول مفتوح، والفاتورة A4 بهوامش
  let page = document.getElementById('print-page');
  if (!page) { page = document.createElement('style'); page.id = 'print-page'; document.head.appendChild(page); }
  page.textContent = `@media print { @page { ${size === 'a4' ? 'size: A4; margin: 12mm;' : `size: ${size === '58' ? '58mm' : '80mm'} auto; margin: 0;`} } }`;
  area.innerHTML = html;
  window.print();
}
