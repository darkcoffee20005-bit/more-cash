// شاشة التحضير (KDS)، الوردية وإدارة النقد، والعملاء.
import { dateTime, esc, money, parseAmount, time } from '../../../shared/format.js';
import { get, post, put, uid } from '../api.js';
import { isBasic, lockTag } from '../plan.js';
import { icon } from '../icons.js';
import { busy, can, fail, field, modalFrame, on, openModal, render, state, toast } from '../ui.js';
import { printHtml } from './receipts.js';
import { openCancel } from './cancel.js';
import { STAMP_LIMITS, loyaltyOf, stampsOf, tierOf } from '../../../shared/loyalty.js';

const PREP = { new: ['جديد', 'بدء التحضير'], preparing: ['قيد التحضير', 'جاهز'], ready: ['جاهز للتسليم', 'تم التسليم'] };
const LATE_MIN = 8;
/** عدد البطاقات بالصفحة حسب عرض الشاشة (بلا تمرير على الآيباد) */
const kdsPerPage = () => { const w = globalThis.innerWidth ?? 1366; return w >= 1600 ? 5 : w >= 1180 ? 4 : w >= 860 ? 3 : w >= 600 ? 2 : 99; };
let kdsTimer = null;

export const routes = {
  kds(s) {
    const all = s.view.kds;
    const tz = s.settings?.tzOffsetMin ?? 180;
    const canCancel = can('pos.cancel') || can('pos.refund');
    if (all === undefined) return '<div class="page"><p class="muted">جارٍ التحميل…</p></div>';
    const nowMs = Date.now();
    // ما وصل المطبخ من قبل (طلب طاولة QR دُفع لاحقاً) لا يُعرض مرة ثانية
    const orders = all.map((o) => ({ ...o, lines: o.lines.map((l) => ({ ...l, show: l.qty - (l.sentQty ?? 0) })).filter((l) => l.show > 0) })).filter((o) => o.lines.length).map((o) => {
      const mins = Math.floor((nowMs - new Date(o.createdAt).getTime()) / 60000);
      const done = o.prep.status === 'served';
      const late = !done && o.prep.status !== 'ready' && mins >= LATE_MIN;
      return { ...o, mins, done, late, urgent: !done && !!o.prep.urgent };
    });
    const active = orders.filter((o) => !o.done);
    const counts = { all: active.length, urgent: active.filter((o) => o.urgent).length, late: active.filter((o) => o.late).length,
      new: active.filter((o) => o.prep.status === 'new').length, done: orders.filter((o) => o.done).length };
    const f = s.view.kdsFilter ?? 'all';
    const pick = { all: active, urgent: active.filter((o) => o.urgent), late: active.filter((o) => o.late), new: active.filter((o) => o.prep.status === 'new'), done: orders.filter((o) => o.done) }[f] ?? active;
    // العاجل أولاً، ثم المتأخر، ثم الأقدم
    const list = f === 'done' ? pick : [...pick].sort((a, b) => (b.urgent - a.urgent) || (b.late - a.late) || (new Date(a.createdAt) - new Date(b.createdAt)));
    const per = kdsPerPage();
    const pages = Math.max(1, Math.ceil(list.length / per));
    const page = Math.min(s.view.kdsPage ?? 0, pages - 1);
    const shown = list.slice(page * per, page * per + per);
    const CHIPS = [['all', 'جميع الطلبات'], ['urgent', 'عاجل'], ['late', 'متأخر'], ['new', 'جديد'], ['done', 'مكتمل']];
    const card = (o) => {
      const tone = o.done ? 'done' : o.late ? 'late' : o.urgent ? 'urgent' : o.prep.status;
      const where = o.ticketName ? ['table', o.ticketName] : [o.diningOptionId === 'takeaway' ? 'sale' : o.diningOptionId === 'delivery' ? 'arrow' : 'cup', o.diningOption ?? ''];
      const state = o.done ? 'سُلّم' : o.late ? 'متأخر' : PREP[o.prep.status][0];
      const action = o.done ? '' : o.prep.status === 'ready'
        ? `<button class="kd-go" data-action="kds-advance" data-id="${o.id}" data-from="ready" data-to="served">تم التسليم</button>`
        : `<button class="kd-go" data-action="kds-advance" data-id="${o.id}" data-from="${o.prep.status}" data-to="ready">جاهز</button>`;
      return `<article class="kd-card ${tone}">
        <header><b>رقم #${o.number}</b><span class="kd-time">${icon('clock', 'sm')} ${time(o.createdAt, tz)}${o.done ? '' : ` · ${o.mins} د`}</span></header>
        <div class="kd-sub"><span>${icon(where[0], 'sm')} ${esc(where[1])}</span>${o.qr ? '<span class="kd-flag qr">QR</span>' : ''}${o.urgent ? `<span class="kd-flag">${icon('bolt', 'sm')} عاجل</span>` : ''}<span class="kd-state">${state}</span></div>
        ${o.customerName ? `<div class="kd-who">${icon('user', 'sm')} ${esc(o.customerName)}</div>` : ''}
        ${o.customerPrefs ? `<div class="kd-prefs">${icon('alert', 'sm')} ${esc(o.customerPrefs)}</div>` : ''}
        <ul class="kd-lines">${o.lines.map((l) => `<li class="${l.refundedQty >= l.qty ? 'void' : ''}">
          <div class="kd-line"><b>${esc(l.name)}${l.variant ? ` <small>${esc(l.variant)}</small>` : ''}</b><span class="kd-qty">×${l.show}</span></div>
          ${l.modifiers.length ? `<div class="kd-box add"><span class="kd-tag">إضافة</span><ul>${l.modifiers.map((m) => `<li>${esc(m)}</li>`).join('')}</ul></div>` : ''}
          ${l.note ? `<div class="kd-box note"><span class="kd-tag">ملاحظة</span><ul><li>${esc(l.note)}</li></ul></div>` : ''}</li>`).join('')}</ul>
        <footer>${action}
          <div class="kd-tools">${o.done ? '' : `<button class="icon-btn ${o.urgent ? 'on' : ''}" data-action="kds-urgent" data-id="${o.id}" data-v="${o.urgent ? '0' : '1'}" aria-label="${o.urgent ? 'إلغاء العاجل' : 'تعليم كعاجل'}" title="عاجل">${icon('bolt', 'sm')}</button>`}
          ${o.prep.status === 'new' ? `<button class="btn sm" data-action="kds-advance" data-id="${o.id}" data-from="new" data-to="preparing">بدء التحضير</button>` : ''}
          ${canCancel && !o.qr && o.lines.some((l) => l.refundedQty < l.qty) ? `<button class="icon-btn danger" data-action="kds-cancel" data-id="${o.id}" aria-label="إلغاء الطلب #${o.number}" title="إلغاء">${icon('refund', 'sm')}</button>` : ''}</div></footer>
      </article>`;
    };
    return `<div class="kd">
      <div class="kd-head"><h1>شاشة التحضير</h1>
        <div class="kd-chips">${CHIPS.map(([k, t]) => `<button class="${f === k ? 'on' : ''} ${k}" data-action="kds-filter" data-k="${k}">${t} <b>${counts[k]}</b></button>`).join('')}</div>
        <button class="icon-btn" data-action="kds-refresh" aria-label="تحديث">${icon('clock', 'sm')}</button></div>
      ${shown.length ? `<div class="kd-grid" style="--per:${per}">${shown.map(card).join('')}</div>`
        : `<div class="card empty">${icon('cup')}<h2>${f === 'all' ? 'لا طلبات قيد التحضير' : 'لا طلبات هنا'}</h2><p>تظهر الطلبات هنا فور الدفع، وتتحدث كل 10 ثوانٍ.</p></div>`}
      ${pages > 1 ? `<nav class="kd-pager" aria-label="صفحات الطلبات"><button class="icon-btn" data-action="kds-page" data-d="-1" ${page === 0 ? 'disabled' : ''} aria-label="السابق">${icon('arrow', 'sm')}</button>
        <span>${page + 1} / ${pages}</span><button class="icon-btn" data-action="kds-page" data-d="1" ${page >= pages - 1 ? 'disabled' : ''} aria-label="التالي">${icon('back', 'sm')}</button></nav>` : ''}
    </div>`;
  },

  shift(s) {
    const sh = s.view.shift;
    if (sh === undefined) return '<div class="page"><p class="muted">جارٍ التحميل…</p></div>';
    if (!sh) {
      return `<div class="page" style="max-width:560px"><div class="card pad empty">${icon('clock')}<h2>لا توجد وردية مفتوحة</h2>
        <p>افتح وردية من شاشة البيع لبدء العمل.</p><a class="btn primary" href="#/pos">إلى شاشة البيع</a></div></div>`;
    }
    const L = sh.live;
    const tz = s.settings?.tzOffsetMin ?? 180;
    const row = (label, value, cls = '') => `<div class="r-line ${cls}"><span>${label}</span><span class="num">${value}</span></div>`;
    const counted = parseAmount(s.view.shiftCounted);
    const diff = Number.isSafeInteger(counted) ? counted - L.expectedCash : null;
    return `<div class="page">
      <div class="page-head"><h1>الوردية #${sh.number}</h1><span class="muted">فُتحت ${dateTime(sh.openedAt, tz)} بواسطة ${esc(sh.openedByName)}</span></div>
      <div class="kpis">
        <div class="kpi lead"><span class="label">النقد المتوقع في الدرج</span><b>${money(L.expectedCash)}</b></div>
        <div class="kpi"><span class="label">صافي المبيعات</span><b>${money(L.net)}</b><span class="muted small">${L.salesCount} إيصال</span></div>
        <div class="kpi"><span class="label">المرتجعات</span><b>${money(L.refunds)}</b><span class="muted small">${L.refundsCount} عملية</span></div>
        <div class="kpi"><span class="label">الخصومات</span><b>${money(L.discounts)}</b></div>
      </div>
      <div class="split-view">
        <section class="card pad stack"><h2>حركة النقد</h2>
          ${row('الرصيد الافتتاحي', money(sh.startingCash))}${row('مبيعات نقدية', `+${money(L.cashSales)}`)}${row('مرتجعات نقدية', `−${money(L.cashRefunds)}`)}
          ${row('إدخال نقد', `+${money(L.payIn)}`)}${row('سحب نقد', `−${money(L.payOut)}`)}<div class="dash"></div>${row('<b>المتوقع</b>', `<b>${money(L.expectedCash)}</b>`)}
          ${sh.movements.length ? `<div class="stack small" style="gap:6px">${sh.movements.map((mv) => `<div class="r-line"><span>${mv.type === 'pay_in' ? 'إدخال' : 'سحب'} · ${esc(mv.note)} <span class="muted">${time(mv.at, tz)} ${esc(mv.byName)}</span></span><span class="num">${mv.type === 'pay_in' ? '+' : '−'}${money(mv.amount)}</span></div>`).join('')}</div>` : ''}
          ${can('shift.cash') ? `<div class="row"><button class="btn" data-action="cash-move" data-type="pay_in">${icon('plus', 'sm')} إدخال نقد</button><button class="btn" data-action="cash-move" data-type="pay_out">${icon('minus', 'sm')} سحب نقد</button></div>` : ''}
          <h3>حسب طريقة الدفع</h3>
          ${L.byPayment.length ? L.byPayment.map((p) => row(esc(p.label), money(p.net))).join('') : '<p class="muted small">لا مدفوعات بعد</p>'}
        </section>
        <form class="card pad stack" data-form="shift-close"><h2>إغلاق الوردية</h2>
          <p class="muted">عدّ النقد في الدرج وأدخله. الفرق يُسجَّل ولا يمكن تعديل الوردية بعد إغلاقها.</p>
          ${field('النقد الفعلي في الدرج', `<input class="amount-input" name="actualCash" id="shift-counted" inputmode="numeric" required value="${esc(s.view.shiftCounted ?? '')}" data-input="shift-counted" autocomplete="off">`)}
          <div class="r-line"><span>الفرق</span><b class="num" style="color:${diff === null ? 'inherit' : diff < 0 ? 'var(--bad)' : diff > 0 ? 'var(--warn)' : 'var(--ok)'}">${diff === null ? '—' : money(diff, { sign: true })}</b></div>
          ${field('ملاحظة', '<input name="note" id="shift-note" maxlength="200">', `مطلوبة إن تجاوز الفرق ${money(s.settings?.cashVarianceAlert ?? 0)}`)}
          ${s.ticketsCount ? `<p class="pill warn">${s.ticketsCount} تذكرة مفتوحة غير مدفوعة</p>` : ''}
          <button class="btn primary lg" type="submit" ${s.busy ? 'disabled' : ''}>إغلاق الوردية</button>
        </form>
      </div>
    </div>`;
  },

  customers(s) {
    const v = s.view.customers ?? {};
    const L = loyaltyOf(s.settings);
    const loyalty = L.enabled;
    const SC = stampsOf(s.settings);
    const tz = s.settings?.tzOffsetMin ?? 180;
    const away = v.mode === 'away';
    const bday = v.mode === 'bday';
    const anyWallet = (v.list ?? []).some((c) => c.wallet > 0);
    const days = (d) => (d ? Math.floor((Date.now() - new Date(d).getTime()) / 86400_000) : null);
    // رسالة ترجّع الزبون الغائب: باسمه ونقاطه (رقم عراقي 07… يصير 9647…)
    const wa = (c) => {
      const n = String(c.phone ?? '').replace(/\D/g, '').replace(/^0/, '964');
      const shop = s.settings?.name ?? 'مقهانا';
      const msg = bday
        ? `هلا ${c.name}، كل عام وانت بخير من ${shop} ☕${loyalty && L.birthdayPoints ? ` هديتك ${L.birthdayPoints} نقطة تنضاف بزيارتك هالأسبوع.` : ''}${v.coupon ? ` واستخدم الكوبون ${v.coupon}.` : ''} ننتظرك!`
        : `هلا ${c.name}، اشتاقينالك بـ${shop} ☕${loyalty && c.points ? ` عندك ${c.points} نقطة تنتظرك، تگدر تستبدلها بزيارتك الجاية.` : ''}${v.coupon ? ` وهذا كوبون خصم إلك: ${v.coupon}.` : ''} نشوفك قريب!`;
      return n.length >= 10 ? `https://wa.me/${n}?text=${encodeURIComponent(msg)}` : null;
    };
    const tierPill = (c) => { const t = tierOf(c.totalSpent, L.tiers); return `<span class="pill tier-${esc(t.id)}">${esc(t.name)}</span>`; };
    return `<div class="page">
      <div class="page-head"><h1>العملاء</h1><button class="btn primary" data-action="customer-new">${icon('plus', 'sm')} عميل جديد</button></div>
      ${loyaltyCard(L)}
      ${stampsCardAdmin(s)}
      <div class="toolbar"><div class="seg"><button class="${away || bday ? '' : 'on'}" data-action="customers-away" data-v="all">الكل</button><button class="${away ? 'on' : ''}" data-action="customers-away" data-v="away">الغائبون (${L.awayDays} يوم+)</button><button class="${bday ? 'on' : ''}" data-action="customers-away" data-v="bday">أعياد الميلاد</button></div>
        ${away || bday ? `<input id="cu-coupon" dir="ltr" maxlength="20" placeholder="كوبون للرسالة (اختياري)" value="${esc(v.coupon ?? '')}" data-input="customers-coupon" autocomplete="off" style="max-width:220px">` : `<input type="search" id="cu-search" placeholder="ابحث بالاسم أو الهاتف أو رقم البطاقة" value="${esc(v.search ?? '')}" data-input="customers-search" autocomplete="off">`}</div>
      ${away ? `<p class="muted small" style="margin:0">زبائن زاروا من قبل وما رجعوا من ${L.awayDays} يوم أو أكثر. أرسل لهم رسالة واتساب ترجّعهم${loyalty ? ' وتذكّرهم بنقاطهم' : ''}.</p>` : ''}
      ${bday ? `<p class="muted small" style="margin:0">أعياد ميلاد الأيام السبعة القادمة. هنّئهم بواتساب${loyalty && L.birthdayPoints ? `، وهديتهم ${L.birthdayPoints} نقطة تنضاف تلقائياً إذا زاروا خلال 3 أيام من عيد ميلادهم` : ''}.</p>` : ''}
      <div class="table-wrap"><table>
        <thead><tr><th>العميل</th><th>الهاتف</th><th class="num">الزيارات</th><th class="num">إجمالي الإنفاق</th>${loyalty ? '<th>المستوى</th><th class="num">النقاط</th>' : ''}${SC.enabled ? '<th class="num">الأختام</th>' : ''}${anyWallet ? '<th class="num">المحفظة</th>' : ''}<th>${bday ? 'عيد الميلاد' : 'آخر زيارة'}</th>${away || bday ? '<th></th>' : ''}</tr></thead>
        <tbody>${(v.list ?? []).map((c) => `<tr class="click" data-action="customer-edit" data-id="${c.id}"><td><b>${esc(c.name)}</b>${c.source === 'qr' ? ' <span class="pill" title="سجّل من طلب بالتلفون">QR</span>' : ''}${c.note ? `<div class="muted small">${esc(c.note)}</div>` : ''}</td>
          <td dir="ltr" style="text-align:end">${esc(c.phone ?? '')}</td><td class="num">${c.visits}</td><td class="num">${money(c.totalSpent)}</td>
          ${loyalty ? `<td>${tierPill(c)}</td><td class="num"><span class="pill olive">${c.points}</span></td>` : ''}${SC.enabled ? `<td class="num"><span class="pill ${(c.stamps ?? 0) >= SC.need ? 'ok' : ''}" title="${(c.stamps ?? 0) >= SC.need ? 'الكوب المجاني جاهز' : ''}">${c.stamps ?? 0}/${SC.need}</span></td>` : ''}${anyWallet ? `<td class="num">${c.wallet ? money(c.wallet) : '<span class="muted">—</span>'}</td>` : ''}
          <td class="muted small">${bday ? esc(c.birthday ?? '') : c.lastVisitAt ? `${dateTime(c.lastVisitAt, tz)}${away ? `<div>قبل ${days(c.lastVisitAt)} يوم</div>` : ''}` : '—'}</td>
          ${away || bday ? `<td>${wa(c) ? `<a class="btn sm" href="${wa(c)}" target="_blank" rel="noopener" data-stop>${icon('chat', 'sm')} واتساب</a>` : ''}</td>` : ''}</tr>`).join('')
          || `<tr><td colspan="6"><div class="empty">${icon('users')}<p>${v.list ? 'لا عملاء مطابقين' : 'جارٍ التحميل…'}</p></div></td></tr>`}</tbody>
      </table></div>
    </div>`;
  },
};

// ---------------------------------------------------------------- تقرير الوردية (يُرسل لصاحب المقهى)
export function shiftReportText(x) {
  const sm = x.summary ?? {};
  const tz = state.settings?.tzOffsetMin ?? 180;
  const lines = [
    `🧾 تقرير الوردية #${x.number} — ${state.settings?.name ?? ''}`,
    `فتح: ${dateTime(x.openedAt, tz)} (${x.openedByName ?? ''})`,
    `إغلاق: ${dateTime(x.closedAt, tz)} (${x.closedByName ?? ''})`, '',
    `صافي المبيعات: ${money(sm.net)} — ${sm.salesCount} إيصال`,
    ...(sm.refundsCount ? [`المرتجعات: ${money(sm.refunds)} (${sm.refundsCount})`] : []),
    ...(sm.discounts ? [`الخصومات: ${money(sm.discounts)}`] : []),
    ...(sm.byPayment ?? []).map((p) => `• ${p.label}: ${money(p.net)}`), '',
    '💵 الدرج:', `بداية: ${money(sm.startingCash)}`, `مبيعات نقدية: ${money(sm.cashSales)}`,
    ...(sm.cashRefunds ? [`استرجاع نقدي: ${money(sm.cashRefunds)}`] : []),
    ...(sm.payIn ? [`إدخال: ${money(sm.payIn)}`] : []), ...(sm.payOut ? [`سحب/مصروف: ${money(sm.payOut)}`] : []),
    `المتوقع: ${money(sm.expectedCash)}`, `الفعلي: ${money(x.actualCash)}`,
    `${x.difference === 0 ? '✅' : '⚠️'} الفرق: ${money(x.difference, { sign: true })}`,
    ...(x.note ? [`ملاحظة: ${x.note}`] : []),
  ];
  return lines.join('\n');
}

function shiftReportHtml(x) {
  return `<div class="paper80"><div class="c big">${esc(state.settings?.name ?? '')}</div>${shiftReportText(x).split('\n').map((l) => (l ? `<div>${esc(l)}</div>` : '<hr>')).join('')}</div>`;
}

// السحب من الدرج: إما مصروف (يُخصم من الربح) أو نقل نقد لا يمس الربح
const OUT_KINDS = { supplies: 'مصروف: مشتريات (ثلج، حليب…)', maintenance: 'مصروف: صيانة', salaries: 'مصروف: رواتب وأجور', utilities: 'مصروف: كهرباء وماء', other: 'مصروف: أخرى', transfer: 'ليس مصروفاً: إيداع بالبنك أو تسليم للمالك' };

export const modals = {
  'shift-report'(s) {
    const x = s.modal.shift;
    const phone = s.settings?.reportPhone;
    const wa = phone ? `https://wa.me/${phone}?text=${encodeURIComponent(shiftReportText(x))}` : null;
    return modalFrame({ title: `أُغلقت الوردية #${x.number}`, body: `
      <div class="kpis" style="grid-template-columns:repeat(3,minmax(0,1fr))">
        <div class="kpi"><span class="label">صافي المبيعات</span><b>${money(x.summary?.net ?? 0)}</b></div>
        <div class="kpi"><span class="label">النقد الفعلي</span><b>${money(x.actualCash)}</b></div>
        <div class="kpi"><span class="label">الفرق</span><b style="color:${x.difference === 0 ? 'var(--ok)' : 'var(--bad)'}">${money(x.difference, { sign: true })}</b></div></div>
      ${wa ? `<a class="btn primary lg block" href="${wa}" target="_blank" rel="noopener">${icon('arrow', 'sm')} إرسال التقرير على واتساب</a>`
        : `<p class="muted small">${can('admin.settings') ? 'أضف رقم واتساب في الإعدادات ليُرسل التقرير بضغطة واحدة.' : 'لم يُضبط رقم واتساب للتقرير بعد (من الإعدادات).'}</p>`}
      <div class="row"><button class="btn" style="flex:1" data-action="shift-report-share">مشاركة</button><button class="btn" style="flex:1" data-action="shift-report-print">${icon('print', 'sm')} طباعة</button></div>`,
      foot: '<button class="btn" data-action="shift-report-close">تم</button>' });
  },

  'cash-move'(s) {
    const t = s.modal.moveType;
    return modalFrame({ title: t === 'pay_in' ? 'إدخال نقد للدرج' : 'سحب نقد من الدرج', body: `<form class="stack" data-form="cash-move-submit">
      ${field('المبلغ (د.ع)', '<input class="amount-input" name="amount" id="move-amount" inputmode="numeric" required autofocus autocomplete="off">')}
      ${field('السبب', `<input name="note" id="move-note" required maxlength="120" placeholder="${t === 'pay_in' ? 'فكة من المالك' : 'شراء ثلج، أجرة توصيل'}">`)}
      ${t === 'pay_out' ? field('نوع السحب', `<select name="kind" id="move-kind">${Object.entries(OUT_KINDS).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`,
        'المصروف يُخصم من صافي الربح ويظهر في المصروفات. الإيداع بالبنك أو التسليم للمالك لا يُعد مصروفاً.') : ''}
      <button class="btn primary lg" type="submit" ${s.busy ? 'disabled' : ''}>تسجيل</button></form>` });
  },
  'loyalty-form'(s) {
    const L = loyaltyOf(s.settings);
    const tiers = [...L.tiers, ...Array(Math.max(0, 3 - L.tiers.length)).fill(null)].slice(0, 3);
    return modalFrame({ title: 'الولاء والنقاط', sub: 'كل زبون مسجّل يجمع نقاطاً من مشترياته ويستبدلها بخصم', cls: 'wide', body: `<form class="stack" data-form="loyalty-save">
      <label class="check"><input type="checkbox" name="enabled" id="lo-enabled" ${L.enabled ? 'checked' : ''} ${isBasic() ? 'disabled' : ''}> تفعيل برنامج النقاط ${lockTag('loyalty')}</label>
      <div class="grid-3">
        ${field('نسبة النقاط %', `<input name="rate" id="lo-rate" inputmode="decimal" value="${L.rateBp / 100}">`, 'من المبلغ المدفوع. 1 نقطة = 1 د.ع عند الاستبدال')}
        ${field('نقاط الترحيب', `<input name="welcome" id="lo-welcome" inputmode="numeric" value="${L.welcomePoints}">`, 'تنضاف للزبون الجديد أول تسجيل')}
        ${field('الغياب بعد (يوم)', `<input name="away" id="lo-away" inputmode="numeric" value="${L.awayDays}">`, 'قائمة «الغائبون» تحت')}
      </div>
      ${field('هدية عيد الميلاد (نقاط)', `<input name="bdayPts" id="lo-bday" inputmode="numeric" value="${L.birthdayPoints || ''}" placeholder="0" style="max-width:200px">`, 'تنضاف مرة بالسنة إذا زار خلال 3 أيام من عيد ميلاده')}
      <h3 style="margin:4px 0 0">المستويات</h3>
      <p class="muted small" style="margin:0">الزبون يترقّى وحده حسب إجمالي صرفه، وأنت تختار ميزة كل مستوى: زيادة بالنقاط أو خصم على كل فاتورة (الخصم ينحسب وحده عند الكاشير). «برونزي» للجميع. اترك الاسم فارغاً لحذف المستوى.</p>
      ${tiers.map((t, i) => `<div class="grid-4">
        ${field(`المستوى ${i + 2}`, `<input name="tier_name_${i}" id="lo-tier-n-${i}" maxlength="20" value="${esc(t?.name ?? '')}" placeholder="${['فضي', 'ذهبي', 'ماسي'][i]}">`)}
        ${field('من صرف (د.ع)', `<input name="tier_min_${i}" id="lo-tier-m-${i}" inputmode="numeric" value="${t?.minSpent ?? ''}" placeholder="${[150000, 500000, 1500000][i]}">`)}
        ${field('الميزة', `<select name="tier_kind_${i}" id="lo-tier-k-${i}"><option value="points">زيادة بالنقاط</option><option value="discount" ${t?.discountBp > 0 ? 'selected' : ''}>خصم على الفاتورة</option></select>`)}
        ${field('النسبة %', `<input name="tier_val_${i}" id="lo-tier-v-${i}" inputmode="decimal" value="${t ? (t.discountBp > 0 ? t.discountBp : t.bonusBp) / 100 : ''}" placeholder="${[25, 50, 100][i]}">`)}</div>`).join('')}
      <h3 style="margin:4px 0 0">مشروب مجاني بالنقاط</h3>
      ${field('الصنف', `<select name="reward" id="lo-reward"><option value="">بلا (لا يظهر للزبون)</option>${(s.catalog?.items ?? []).filter((it) => it.forSale !== false).flatMap((it) => it.variants.filter((v) => v.price > 0).map((v) => `<option value="${v.id}" ${L.reward?.variantId === v.id ? 'selected' : ''}>${esc(it.name)}${v.name ? ` ${esc(v.name)}` : ''} · ${money(v.price, { symbol: false })} نقطة</option>`)).join('')}</select>`, 'إذا اخترته، الزبون يشوف ببطاقته «باقي X نقطة وتاخذه مجاناً». يُستبدل بسعره نقاطاً عند الكاشير.')}
      <button class="btn primary lg" type="submit" ${s.busy ? 'disabled' : ''}>حفظ</button></form>` });
  },
  'stamps-form'(s) {
    const SC = stampsOf(s.settings);
    const cats = s.catalog?.categories ?? [];
    return modalFrame({ title: 'بطاقة الأختام', sub: 'كل ما يشتري الزبون عدد معيّن، الجاي عليك مجاناً', cls: 'wide', body: `<form class="stack" data-form="stamps-save">
      <label class="check"><input type="checkbox" name="enabled" id="sc-enabled" ${SC.enabled ? 'checked' : ''} ${isBasic() ? 'disabled' : ''}> تفعيل بطاقة الأختام ${lockTag('loyalty')}</label>
      <div class="grid-2">
        ${field('كم يشتري؟', `<input name="need" id="sc-need" inputmode="numeric" value="${SC.need}" maxlength="2">`, `من ${STAMP_LIMITS.min} إلى ${STAMP_LIMITS.max}. مثلاً 6 = يشتري 6 والسابع مجاناً`)}
        ${field('شنو يجمع؟', `<input name="label" id="sc-label" maxlength="12" value="${esc(SC.label)}" placeholder="كوب">`, 'كوب، مشروب، قهوة… يظهر للزبون على بطاقته')}</div>
      <div class="stack" style="gap:6px"><span class="label">الأصناف اللي تنحسب (اترك الكل فارغ = كل الأصناف)</span>
        <div class="row wrap">${cats.map((c) => `<label class="check chip"><input type="checkbox" name="cat_${c.id}" ${SC.categoryIds.includes(c.id) ? 'checked' : ''}> ${esc(c.name)}</label>`).join('') || '<span class="muted small">لا تصنيفات</span>'}</div></div>
      <p class="muted small" style="margin:0">كل وحدة من صنف مؤهل = ختم واحد للزبون المسجّل بالفاتورة. لما يكمّل، الكاشير يضغط «احسبه مجاناً» بنافذة العميل فينخصم سعر أرخص ${esc(SC.label)} مؤهل بالطلب. الزبون يشوف بطاقته بصفحة الطلب من الطاولة، وبالبيجر، وبرابط «بطاقتي». الاسترجاع يرجّع الأختام.</p>
      <button class="btn primary lg" type="submit" ${s.busy ? 'disabled' : ''}>حفظ</button></form>` });
  },
  'customer-form'(s) {
    const c = s.modal.customer ?? {};
    return modalFrame({ title: c.id ? c.name : 'عميل جديد', cls: 'wide', body: `<form class="stack" data-form="customer-save">
      <div class="grid-2">${field('الاسم', `<input name="name" id="cf-name" required minlength="2" maxlength="50" value="${esc(c.name ?? '')}">`)}
        ${field('الهاتف', `<input name="phone" id="cf-phone" inputmode="tel" maxlength="20" dir="ltr" value="${esc(c.phone ?? '')}">`)}</div>
      <div class="grid-2">${field('تفضيلاته', `<input name="prefs" id="cf-prefs" maxlength="120" value="${esc(c.prefs ?? '')}" placeholder="حليب شوفان، بلا سكر">`, 'تظهر للكاشير وعلى تذكرة التحضير')}
        ${field('حساسية', `<input name="allergy" id="cf-allergy" maxlength="80" value="${esc(c.allergy ?? '')}" placeholder="مكسرات، لاكتوز">`)}</div>
      <div class="grid-2">${field('عيد الميلاد', `<div class="row" style="gap:6px"><select name="bmonth" id="cf-bmonth" aria-label="الشهر"><option value="">الشهر</option>${MONTHS.map((n, i) => `<option value="${String(i + 1).padStart(2, '0')}" ${c.birthday?.slice(0, 2) === String(i + 1).padStart(2, '0') ? 'selected' : ''}>${n}</option>`).join('')}</select>
          <select name="bday" id="cf-bday" aria-label="اليوم"><option value="">اليوم</option>${Array.from({ length: 31 }, (_, i) => String(i + 1).padStart(2, '0')).map((d) => `<option value="${d}" ${c.birthday?.slice(3) === d ? 'selected' : ''}>${Number(d)}</option>`).join('')}</select></div>`)}
        ${field('ملاحظة', `<input name="note" id="cf-note" maxlength="200" value="${esc(c.note ?? '')}">`)}</div>
      <button class="btn primary" type="submit">حفظ</button></form>
      ${c.id ? `<div class="wallet-box"><div><span class="label">رصيد المحفظة</span><div class="wallet-amt num">${money(c.wallet ?? 0)}</div></div>
        ${isBasic() ? `<span class="muted small">الشحن ضمن الاشتراك ${lockTag('loyalty')}</span>` : `<form class="row" data-form="cust-topup" style="align-items:flex-end;flex:1;justify-content:flex-end">
          ${field('شحن', '<input name="amount" id="cf-topup" inputmode="numeric" placeholder="10,000" style="width:120px">')}
          <select name="method" id="cf-topup-method" aria-label="طريقة الشحن" style="width:auto"><option value="cash">نقد (للدرج)</option><option value="other">تحويل</option></select>
          <button class="btn" type="submit" ${s.busy ? 'disabled' : ''}>${icon('plus', 'sm')} شحن</button></form>`}</div>` : ''}
      ${c.id ? `<div class="row wrap"><button class="btn sm" data-action="cust-card">${icon('star', 'sm')} أرسل بطاقته بواتساب</button><span class="muted small">رابط يشوف بيه نقاطه ومستواه ورصيده وعروضك</span></div>` : ''}
      ${c.usual?.length ? `<p class="small" style="margin:0"><b>طلبه المعتاد:</b> ${c.usual.map((u) => `${esc(u.itemName)}${u.variantName ? ` ${esc(u.variantName)}` : ''} ×${u.times}`).join('، ')}</p>` : ''}
      ${c.receipts ? `<h3>آخر الإيصالات</h3><div class="table-wrap"><table><tbody>${c.receipts.map((r) => `<tr><td class="num">#${r.number}</td><td class="muted small">${dateTime(r.createdAt, s.settings?.tzOffsetMin)}</td><td class="num">${r.type === 'refund' ? '−' : ''}${money(r.total)}</td></tr>`).join('') || '<tr><td class="muted">لا إيصالات</td></tr>'}</tbody></table></div>` : ''}` });
  },
};

const MONTHS = ['كانون الثاني', 'شباط', 'آذار', 'نيسان', 'أيار', 'حزيران', 'تموز', 'آب', 'أيلول', 'تشرين الأول', 'تشرين الثاني', 'كانون الأول'];
const percentBp = (v, label) => { const t = String(v ?? '').trim().replace('٫', '.'); if (!/^\d+(\.\d{1,2})?$/.test(t)) throw new Error(`${label}: نسبة غير صالحة`); const [w, f = ''] = t.split('.'); return Number(w) * 100 + Number(f.padEnd(2, '0')); };
const wholeNum = (v, label) => { const n = parseAmount(String(v ?? '')); if (n === null || n < 0) throw new Error(`${label}: رقم غير صالح`); return n; };

/** بطاقة الولاء أعلى صفحة العملاء: الحالة والمستويات بلمحة، والتعديل لمن يملك صلاحية الإعدادات */
function loyaltyCard(L) {
  const edit = can('admin.settings') ? `<button class="btn sm" data-action="loyalty-edit">${icon('gear', 'sm')} إعدادات الولاء</button>` : '';
  if (!L.enabled) return `<div class="loy-card off"><span class="loy-ic">${icon('star', 'sm')}</span><div class="loy-main"><b>برنامج النقاط متوقف ${lockTag('loyalty')}</b><span>فعّله وكل زبون مسجّل يجمع نقاطاً من مشترياته ويستبدلها بخصم، ويترقّى بمستويات حسب صرفه.</span></div>${edit}</div>`;
  const tiers = [{ name: 'برونزي', minSpent: 0, bonusBp: 0, discountBp: 0 }, ...L.tiers];
  return `<div class="loy-card"><span class="loy-ic">${icon('star', 'sm')}</span><div class="loy-main"><b>برنامج النقاط مفعّل</b>
    <span>${L.rateBp / 100}% من كل فاتورة نقاطاً${L.welcomePoints ? ` · ${money(L.welcomePoints, { symbol: false })} نقطة ترحيب` : ''} · الغائب بعد ${L.awayDays} يوم</span>
    <div class="loy-tiers">${tiers.map((t) => `<span class="pill">${esc(t.name)}${t.minSpent ? ` · من ${money(t.minSpent)}` : ''}${t.bonusBp ? ` · نقاط +${t.bonusBp / 100}%` : ''}${t.discountBp ? ` · خصم ${t.discountBp / 100}%` : ''}</span>`).join('')}</div></div>${edit}</div>`;
}

/** بطاقة الأختام أعلى صفحة العملاء (بجانب النقاط) */
function stampsCardAdmin(s) {
  const SC = stampsOf(s.settings);
  const edit = can('admin.settings') ? `<button class="btn sm" data-action="stamps-edit">${icon('gear', 'sm')} ${SC.enabled ? 'تعديل' : 'فعّلها'}</button>` : '';
  const cats = SC.categoryIds.map((id) => s.catalog?.categories?.find((c) => c.id === id)?.name).filter(Boolean);
  return `<div class="loy-card ${SC.enabled ? '' : 'off'}"><span class="loy-ic">${icon('cup', 'sm')}</span><div class="loy-main">
    <b>بطاقة الأختام ${SC.enabled ? 'مفعّلة' : 'متوقفة'} ${lockTag('loyalty')}</b>
    <span>${SC.enabled ? `كل ${SC.need} ${esc(SC.label)}، الـ${SC.need + 1} مجاناً · ${cats.length ? `من: ${esc(cats.join('، '))}` : 'كل الأصناف'}` : 'مثل كارت الكوفي الورقي بس على تلفون الزبون: يشتري 6 والسابع مجاناً.'}</span></div>${edit}</div>`;
}

// الخادم يرجع {ok:true} حين لا توجد وردية مفتوحة: لا تُعامل كوردية
const openShift = (r) => (r?.id ? r : null);

export async function enter() {
  clearInterval(kdsTimer);
  if (state.route === 'kds') {
    await loadKds();
    kdsTimer = setInterval(() => { if (state.route === 'kds' && !state.modal) loadKds().catch(() => {}); else if (state.route !== 'kds') clearInterval(kdsTimer); }, 10_000);
  } else if (state.route === 'shift') {
    state.view.shift = undefined;
    render();
    state.view.shift = openShift(await get('/api/shifts/current'));
    state.shift = state.view.shift;
  } else if (state.route === 'customers') {
    state.view.customers = state.view.customers ?? { search: '' };
    await loadCustomers();
  }
}

async function loadKds() { state.view.kds = await get('/api/kds'); render(); }
async function loadCustomers() {
  const v = state.view.customers;
  v.list = await get('/api/customers', v.mode === 'away' ? { away: '1' } : v.mode === 'bday' ? { birthdays: '1' } : { search: v.search });
  render();
}

on({
  'kds-refresh': () => loadKds().catch(fail),
  'kds-cancel': (el) => {
    const o = (state.view.kds ?? []).find((x) => x.id === el.dataset.id);
    if (o) openCancel(o, { source: 'kds', after: loadKds });
  },
  'kds-filter': (el) => { state.view.kdsFilter = el.dataset.k; state.view.kdsPage = 0; render(); },
  'kds-page': (el) => { state.view.kdsPage = Math.max(0, (state.view.kdsPage ?? 0) + Number(el.dataset.d)); render(); },
  'kds-urgent': (el) => busy(async () => { await post(`/api/kds/${el.dataset.id}/urgent`, { urgent: el.dataset.v === '1' }); await loadKds(); }),
  'kds-advance': (el) => busy(async () => {
    const r = await post(`/api/kds/${el.dataset.id}/advance`, { from: el.dataset.from, ...(el.dataset.to ? { to: el.dataset.to } : {}) });
    if (r.status === 'served') toast('سُلّم الطلب', 'ok');
    await loadKds();
  }),
  'cash-move': (el) => openModal({ type: 'cash-move', moveType: el.dataset.type, clientId: uid() }),
  'cash-move-submit': (_el, _e, data) => busy(async () => {
    const amount = parseAmount(data.amount);
    if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('أدخل مبلغاً صحيحاً');
    const m = state.modal;
    if (m.moveType === 'pay_out' && data.kind && data.kind !== 'transfer') {
      // مصروف من الدرج: يُسجَّل في المصروفات ويُسحب من الوردية بنفس العملية (لا يتكرر عند إعادة المحاولة)
      await post('/api/admin/expenses', { clientId: m.clientId, amount, category: data.kind, note: data.note, fromDrawer: true });
      state.view.shift = openShift(await get('/api/shifts/current'));
    } else {
      state.view.shift = await post('/api/shifts/move', { clientId: m.clientId, type: m.moveType, amount, note: data.note });
    }
    state.modal = null;
    toast('سُجّلت الحركة', 'ok');
  }),
  'shift-counted': (el) => { state.view.shiftCounted = el.value; render(); },
  'shift-close': (_el, _e, data) => busy(async () => {
    const actualCash = parseAmount(data.actualCash);
    if (!Number.isSafeInteger(actualCash)) throw new Error('أدخل النقد المعدود');
    const closed = await post('/api/shifts/close', { actualCash, note: data.note || null });
    state.shift = null;
    state.view.shift = null;
    state.view.shiftCounted = '';
    toast(`أُغلقت الوردية. الفرق ${money(closed.difference, { sign: true })}`, closed.difference === 0 ? 'ok' : '');
    // تقرير الوردية جاهز للإرسال لصاحب المقهى (واتساب/مشاركة/طباعة)
    openModal({ type: 'shift-report', shift: closed });
  }),
  'shift-report-share': async () => {
    const text = shiftReportText(state.modal.shift);
    if (navigator.share) {
      try { await navigator.share({ title: 'تقرير الوردية', text }); } catch (e) { if (e?.name !== 'AbortError') toast('تعذرت المشاركة', 'bad'); }
      return;
    }
    try { await navigator.clipboard.writeText(text); toast('نُسخ التقرير', 'ok'); } catch { toast('تعذر النسخ', 'bad'); }
  },
  'shift-report-print': () => printHtml(shiftReportHtml(state.modal.shift), 'معاينة تقرير الوردية'),
  'shift-report-close': () => {
    state.modal = null;
    render();
  },
  'customers-away': (el) => { const v = state.view.customers; v.mode = el.dataset.v; v.list = null; render(); loadCustomers().catch(fail); },
  'customers-coupon': (el) => { state.view.customers.coupon = el.value.trim().toUpperCase(); clearTimeout(state.view.customers.ctimer); state.view.customers.ctimer = setTimeout(render, 300); },
  'customers-search': (el) => {
    const v = state.view.customers;
    v.search = el.value;
    clearTimeout(v.timer);
    v.timer = setTimeout(() => loadCustomers().catch(fail), 250);
  },
  'customer-new': () => openModal({ type: 'customer-form', customer: null }),
  'cust-card': () => busy(async () => {
    const c = state.modal.customer;
    const { token } = await post(`/api/customers/${c.id}/card-link`, {});
    const url = `${location.origin}/#/c/${token}`;
    const msg = `هلا ${c.name}، هذي بطاقتك في ${state.settings?.name ?? 'مقهانا'} ☕ تشوف بيها نقاطك ومستواك ورصيدك والعروض: ${url}`;
    const n = String(c.phone ?? '').replace(/\D/g, '').replace(/^0/, '964');
    if (n.length >= 10) window.open(`https://wa.me/${n}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
    else { try { await navigator.clipboard.writeText(url); toast('نُسخ رابط البطاقة (ما عنده رقم)', 'ok'); } catch { toast(url); } }
  }),
  'cust-topup': (_el, _e, data) => busy(async () => {
    const c = state.modal.customer;
    const amount = parseAmount(data.amount);
    if (!Number.isSafeInteger(amount) || amount < 250) throw new Error('اكتب مبلغ الشحن');
    const r = await post(`/api/customers/${c.id}/wallet`, { clientId: uid(), amount, method: data.method });
    state.modal.customer = { ...c, wallet: r.wallet };
    const input = document.getElementById('cf-topup');
    if (input) input.value = '';
    toast(`شُحن ${money(amount)} · الرصيد ${money(r.wallet)}`, 'ok');
    loadCustomers().catch(() => {});
  }),
  'loyalty-edit': () => openModal({ type: 'loyalty-form' }),
  'stamps-edit': () => openModal({ type: 'stamps-form' }),
  'stamps-save': (_el, _e, d) => busy(async () => {
    const cur = loyaltyOf(state.settings);
    const need = wholeNum(d.need, 'العدد');
    if (need < STAMP_LIMITS.min || need > STAMP_LIMITS.max) throw new Error(`العدد من ${STAMP_LIMITS.min} إلى ${STAMP_LIMITS.max}`);
    const stamps = { enabled: isBasic() ? stampsOf(state.settings).enabled : !!d.enabled, need, label: String(d.label ?? '').trim() || 'كوب',
      categoryIds: (state.catalog?.categories ?? []).filter((c) => d[`cat_${c.id}`]).map((c) => c.id) };
    state.settings = await put('/api/admin/settings', { loyalty: { enabled: state.settings.loyalty?.enabled ?? false, rateBp: cur.rateBp, stamps } });
    state.modal = null;
    toast(stamps.enabled ? `فُعّلت بطاقة الأختام: كل ${need}، الـ${need + 1} مجاناً` : 'حُفظت بطاقة الأختام', 'ok');
  }),
  'loyalty-save': (_el, _e, d) => busy(async () => {
    const cur = loyaltyOf(state.settings);
    const loyalty = {
      enabled: isBasic() ? cur.enabled : !!d.enabled, rateBp: percentBp(d.rate, 'نسبة النقاط'),
      welcomePoints: wholeNum(d.welcome || '0', 'نقاط الترحيب'), awayDays: wholeNum(d.away || '30', 'أيام الغياب'), birthdayPoints: wholeNum(d.bdayPts || '0', 'هدية عيد الميلاد'),
      tiers: [0, 1, 2].filter((i) => String(d[`tier_name_${i}`] ?? '').trim()).map((i) => ({
        id: ['silver', 'gold', 'diamond'][i], name: d[`tier_name_${i}`].trim(),
        minSpent: wholeNum(d[`tier_min_${i}`], `حد المستوى ${i + 2}`),
        // ميزة واحدة يختارها صاحب المقهى: زيادة نقاط أو خصم فاتورة
        ...(d[`tier_kind_${i}`] === 'discount'
          ? { bonusBp: 0, discountBp: percentBp(d[`tier_val_${i}`] || '0', 'خصم المستوى') }
          : { bonusBp: percentBp(d[`tier_val_${i}`] || '0', 'زيادة النقاط'), discountBp: 0 }),
      })),
      reward: d.reward ? { variantId: d.reward } : null,
    };
    state.settings = await put('/api/admin/settings', { loyalty });
    state.modal = null;
    toast('حُفظت إعدادات الولاء', 'ok');
  }),
  'customer-edit': async (el) => { openModal({ type: 'customer-form', customer: await get(`/api/customers/${el.dataset.id}`) }); },
  'customer-save': (_el, _e, data) => busy(async () => {
    if (!!data.bmonth !== !!data.bday) throw new Error('اختر شهر ويوم عيد الميلاد');
    await post('/api/customers', { id: state.modal.customer?.id, name: data.name, phone: data.phone || null, note: data.note || null,
      prefs: data.prefs || null, allergy: data.allergy || null, birthday: data.bmonth ? `${data.bmonth}-${data.bday}` : null });
    state.modal = null;
    toast('حُفظ العميل', 'ok');
    await loadCustomers();
  }),
});
