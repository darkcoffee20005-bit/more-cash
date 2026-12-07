// صفحة الاشتراك للعميل: تفاصيل الاشتراك وبيانات التحويل (يتحكم بها المزوّد)، وطلب اشتراك بالتحويل (رقم ووصل) أو نقداً.
// تظهر بدل البرنامج للحساب الذي ينتظر الموافقة، ومن شريط التنبيه عند قرب الانتهاء أو بعده.
import { dateTime, esc, localDate } from '../../../shared/format.js';
import { get, post } from '../api.js';
import { icon } from '../icons.js';
import { mark } from '../brand.js';
import { busy, fail, field, on, render, state, toast } from '../ui.js';
import { FREE_LIST, PAID, PLUS, PLUS_LIMITS, TRIAL_DAYS } from '../../../shared/plans.js';
import { hidden, hideBtn } from '../plan.js';

const S = () => state.sub ?? (state.sub = { info: null, method: 'transfer', image: null, period: 'month', tier: null });
const day = (d) => (d ? localDate(d, 180) : '');
const STATUS = {
  pending: ['بانتظار الموافقة', 'warn', 'حسابك جاهز، وينفتح البرنامج كامل بعد ما نستلم الاشتراك ونوافق عليه.'],
  active: ['مشترك', 'ok', ''], trial: ['تجريبي مجاني', 'olive', ''],
  basic: ['النسخة المجانية', 'olive', 'البيع والإيصالات والوردية مجانية دائماً. اشترك وتنفتح كل الميزات، وبياناتك السابقة ترجع كما هي.'],
  expired: ['انتهى الاشتراك', 'bad', 'بياناتك وتقاريرك محفوظة وتقدر تقرأها، والبيع موقوف حتى التجديد.'],
};
const REQ = { pending: ['وصل طلبك وينتظر الموافقة', 'warn'], approved: ['تمت الموافقة', 'ok'], rejected: ['رُفض', 'bad'] };

export async function loadSubscription() {
  try { S().info = await get('/api/subscription'); } catch (e) { fail(e); }
  render();
}

const banner = (cls, ic, title, sub, cta, key, days) => `<div class="sub-banner ${cls}" role="status"><span class="bn-ic">${icon(ic, 'sm')}</span>
  <div class="bn-text"><b>${title}</b><span>${sub}</span></div><button class="btn sm ${cls ? '' : 'primary'}" data-action="sub-open">${cta}</button>${hideBtn(key, days)}</div>`;

/** شريط في أعلى البرنامج: قرب الانتهاء (للمالك)، أو بعده للجميع */
export function subscriptionBanner(s) {
  const st = s.shop?.subscription;
  if (!st || st.unlimited) return '';
  if (st.status === 'expired') return `<div class="sub-banner bad">${icon('alert', 'sm')} انتهى الاشتراك في ${day(st.until)}: التقارير متاحة والبيع موقوف. <button class="btn sm" data-action="sub-open">تجديد الاشتراك</button></div>`;
  if (st.status === 'basic') return s.employee?.role === 'owner' && s.route !== 'pos' && !hidden('basic-banner') ? banner('', 'lock', 'أنت على النسخة المجانية', 'البيع والإيصالات مجانية دائماً. اشترك وتنفتح كل الميزات.', 'اشترك الآن', 'basic-banner') : '';
  if (st.auto && st.daysLeft !== null && st.daysLeft <= 7 && s.employee?.role === 'owner' && !hidden('trial-banner')) return banner('warn', 'clock', `تجربتك الكاملة تنتهي خلال ${st.daysLeft} ${st.daysLeft === 1 ? 'يوم' : 'أيام'}`, 'بعدها تبقى النسخة المجانية، وبياناتك محفوظة.', 'اشترك', 'trial-banner', 1);
  if (st.daysLeft !== null && st.daysLeft <= 5 && s.employee?.role === 'owner') return `<div class="sub-banner warn">${icon('clock', 'sm')} ${st.status === 'trial' ? 'التجربة المجانية' : 'الاشتراك'} ينتهي خلال ${st.daysLeft} ${st.daysLeft === 1 ? 'يوم' : 'أيام'} (${day(st.until)}). <button class="btn sm" data-action="sub-open">تجديد</button></div>`;
  return '';
}

const num = (n) => Number(n).toLocaleString('en-US');

export function subscriptionView(s) {
  const sub = S();
  const info = sub.info;
  const st = info ?? s.shop?.subscription ?? { status: 'pending' };
  const [label, cls, hint] = STATUS[st.status] ?? STATUS.pending;
  const cfg = info?.config;
  const pendingReq = info?.requests?.find((r) => r.status === 'pending');
  const lastRejected = info?.requests?.[0]?.status === 'rejected' ? info.requests[0] : null;
  const canClose = st.status !== 'pending';
  if (!info && !sub.loading) { sub.loading = true; queueMicrotask(() => loadSubscription().finally(() => { sub.loading = false; })); }
  const methods = cfg?.methods ?? [];
  const plans = cfg?.plans;
  const year = sub.period === 'year';
  const paid = st.status === 'active' || (st.status === 'trial' && !st.auto);
  const curTier = paid ? (st.tier ?? 'full') : null;
  // الباقة المختارة للدفع: اختيار العميل، وإلا باقته الحالية، وإلا الكاملة
  const tier = sub.tier ?? pendingReq?.tier ?? curTier ?? 'full';
  const upgrading = curTier === 'full' && tier === 'plus';
  const showPay = upgrading || !!sub.tier || !(st.status === 'active' && (st.daysLeft ?? 99) > 5 && !pendingReq);
  const priceOf = (t, y = year) => (t === 'plus' ? (y ? plans?.plusYear : plans?.plusMonth) : (y ? plans?.year : plans?.month));

  // العنوان الرئيسي حسب الحالة
  const headline = st.status === 'basic' ? 'أنت على النسخة المجانية'
    : st.auto ? `تجربتك الكاملة: باقي ${st.daysLeft ?? 0} ${st.daysLeft === 1 ? 'يوم' : 'أيام'}`
    : st.status === 'active' ? (st.unlimited ? 'اشتراكك مفعّل' : `مشترك حتى ${day(st.until)}`)
    : st.status === 'trial' ? `تجربة مجانية حتى ${day(st.until)}`
    : st.status === 'expired' ? `انتهى الاشتراك في ${day(st.until)}` : 'حسابك بانتظار الاشتراك';
  const sublines = [st.auto ? `أول ${TRIAL_DAYS} يوم بكل الميزات. بعدها يبقى البيع مجانياً، والميزات المتقدمة تنقفل حتى تشترك، بلا حذف لأي بيانات.` : hint,
    st.status === 'active' && st.daysLeft && !st.unlimited ? `باقي ${st.daysLeft} يوم` : ''].filter(Boolean);
  const progress = st.auto && st.daysLeft !== null ? Math.max(4, Math.min(100, Math.round((st.daysLeft / TRIAL_DAYS) * 100))) : null;

  const priceBlock = (t) => (plans ? `<div class="sp-price"><b>${num(priceOf(t))}</b><span>د.ع / ${year ? 'سنة' : 'شهر'}</span></div>
      <p class="sp-note">${year ? 'تدفع مرة وحدة وترتاح سنة كاملة' : `أو ${num(priceOf(t, true))} د.ع سنوياً`}</p>`
    : cfg?.price ? `<div class="sp-price"><b style="font-size:1.6rem">${esc(cfg.price)}</b></div>` : '<div class="sp-price skeleton"></div>');
  const cta = (t, name) => (curTier === t ? `<span class="sp-current">${icon('check', 'sm')} باقتك الحالية</span>`
    : `<button class="btn ${t === tier ? 'primary' : ''} lg sp-cta" data-action="sub-go" data-tier="${t}">${pendingReq?.tier === t ? 'متابعة طلبك' : curTier === 'full' && t === 'plus' ? 'رقّي لـ«بلس»' : `اشترك بـ«${name}»`}</button>`);
  const tierName = (t) => (t === 'plus' ? 'بلس' : 'الكاملة');

  return `<div class="sub-page">
    <header class="sub-hero"><div class="sub-hero-in">
      <div class="sub-top">${mark()}<div class="sub-who"><b>اشتراك مور كاش</b><span>${esc(s.shop?.name ?? '')}</span></div>
        ${canClose ? `<button class="btn on-dark" data-action="sub-close">${icon('back', 'sm')} رجوع للبرنامج</button>` : `<button class="btn ghost on-dark" data-action="leave-ask">تسجيل خروج هذا الجهاز</button>`}</div>
      <div class="sub-state"><span class="pill ${cls}">${label}</span><h1>${headline}</h1>
        ${sublines.map((x) => `<p>${x}</p>`).join('')}
        ${progress !== null ? `<div class="sub-meter" role="meter" aria-valuemin="0" aria-valuemax="${TRIAL_DAYS}" aria-valuenow="${st.daysLeft}" aria-label="أيام التجربة الباقية"><i style="width:${progress}%"></i></div>` : ''}</div>
    </div></header>
    <div class="sub-wrap">
      ${pendingReq ? `<div class="sub-alert ok">${icon('check')}<div><b>وصل طلبك («${tierName(pendingReq.tier)}» · ${pendingReq.method === 'cash' ? 'دفع نقدي' : 'تحويل'}${pendingReq.period ? ` · ${pendingReq.period === 'year' ? 'سنوي' : 'شهري'}` : ''})</b>
        <span>أُرسل ${dateTime(pendingReq.createdAt, 180)}. نتأكد من الدفع ونفعّل حسابك، وتقدر تعدّل الطلب من الأسفل.</span></div>
        <button class="btn sm" data-action="sub-refresh">تحديث الحالة</button></div>` : ''}
      ${lastRejected && !pendingReq ? `<div class="sub-alert bad">${icon('alert')}<div><b>لم يُقبل الطلب السابق</b><span>${esc(lastRejected.decisionNote ?? '')}</span></div></div>` : ''}

      <section class="sub-sec"><div class="sub-sec-head"><h2>الباقات</h2>
        ${plans ? `<div class="seg sub-period" role="group" aria-label="مدة الاشتراك"><button type="button" class="${year ? '' : 'on'}" data-action="sub-period" data-k="month">شهري</button>
          <button type="button" class="${year ? 'on' : ''}" data-action="sub-period" data-k="year">سنوي</button></div>` : ''}</div>
        <div class="sub-plans ${info?.freeTier ? 'three' : 'two'}">
          ${info?.freeTier ? `<article class="sp-card"><h3>المجانية</h3><div class="sp-price"><b>0</b><span>د.ع · دائماً</span></div><p class="sp-note">للبيع اليومي بلا اشتراك</p>
            <ul>${FREE_LIST.map((x) => `<li>${icon('check', 'sm')}${x}</li>`).join('')}</ul>
            ${st.status === 'basic' ? `<span class="sp-current muted-cur">${icon('check', 'sm')} باقتك الحالية</span>` : ''}</article>` : ''}
          <article class="sp-card full${tier === 'full' ? ' picked' : ''}"><span class="sp-tag">الأنسب لمقهاك</span><h3>الكاملة</h3>${priceBlock('full')}
            <ul>${info?.freeTier ? `<li class="all">${icon('check', 'sm')}كل ما في المجانية، وفوقها:</li>` : ''}${Object.values(PAID).map((x) => `<li>${icon('check', 'sm')}${x}</li>`).join('')}</ul>
            ${cfg?.details && !(plans && year) ? `<p class="sp-details">${esc(cfg.details)}</p>` : ''}
            ${cta('full', 'الكاملة')}</article>
          <article class="sp-card plus${tier === 'plus' ? ' picked' : ''}"><span class="sp-tag">${icon('spark', 'sm')} بلس</span><h3>بلس</h3>${priceBlock('plus')}
            <ul><li class="all">${icon('check', 'sm')}كل ما في الكاملة، وفوقها:</li>${Object.values(PLUS).map((x) => `<li>${icon('check', 'sm')}${x}</li>`).join('')}
              <li class="muted-li">حتى ${PLUS_LIMITS.messages} رسالة و${PLUS_LIMITS.advisor} سؤال للمستشار بالشهر</li></ul>
            ${cta('plus', 'بلس')}</article>
        </div></section>

      ${showPay ? `<section class="sub-sec" id="sub-pay"><div class="sub-sec-head"><h2>${st.status === 'active' ? 'التجديد' : 'خطوتان وتشتغل'}</h2></div>
        <div class="sub-steps">
          <div class="sub-step"><div class="step-h"><span class="step-n">1</span><div><h3>ادفع ${plans ? `<span class="sp-amt">${num(priceOf(tier))} د.ع</span>` : ''}</h3><p>باقة «${tierName(tier)}» ${year ? 'سنوي' : 'شهري'}. حوّل على أحد الأرقام، أو اختر الدفع نقداً ونتواصل معك.</p>
              <div class="seg sub-tier" role="group" aria-label="الباقة"><button type="button" class="${tier === 'full' ? 'on' : ''}" data-action="sub-tier" data-k="full">الكاملة</button><button type="button" class="${tier === 'plus' ? 'on' : ''}" data-action="sub-tier" data-k="plus">بلس</button></div></div></div>
            ${methods.length ? methods.map((m, i) => `<div class="sub-method"><div style="flex:1;min-width:0"><b>${esc(m.label)}</b>${m.holder ? `<div class="muted small">باسم ${esc(m.holder)}</div>` : ''}
              <div class="sub-number" dir="ltr">${esc(m.value)}</div></div><button class="btn sm" data-action="sub-copy" data-i="${i}">نسخ</button></div>`).join('') : `<p class="muted small" style="margin:0">${info ? 'راسلنا واتساب ونرسل لك طريقة الدفع.' : 'جارٍ التحميل…'}</p>`}
            ${cfg?.whatsapp ? `<a class="btn sub-wa" href="https://wa.me/${esc(cfg.whatsapp)}" target="_blank" rel="noopener">${icon('chat', 'sm')} عندك سؤال؟ راسلنا واتساب</a>` : ''}</div>
          <div class="sub-step"><div class="step-h"><span class="step-n">2</span><div><h3>أرسل الطلب</h3><p>نتأكد من الدفع ونفعّل كل الميزات على حسابك.</p></div></div>
            <div class="seg sub-how"><button type="button" class="${sub.method === 'transfer' ? 'on' : ''}" data-action="sub-method" data-k="transfer">دفعت بالتحويل</button>
              <button type="button" class="${sub.method === 'cash' ? 'on' : ''}" data-action="sub-method" data-k="cash">أدفع نقداً</button></div>
            <form class="stack" data-form="sub-submit" id="sub-form">
              ${field('رقم هاتفك للتواصل', `<input name="phone" id="sub-phone" required inputmode="tel" dir="ltr" maxlength="20" placeholder="07xxxxxxxxx" value="${esc(pendingReq?.phone ?? '')}">`)}
              ${sub.method === 'transfer' ? `${field('رقم الحوالة أو العملية', '<input name="reference" id="sub-ref" maxlength="60" dir="ltr">', 'أو أرفق صورة الوصل بدلاً منه')}
                <label class="sub-drop${sub.image ? ' has' : ''}"><input type="file" accept="image/*" hidden data-change="sub-image" id="sub-image">
                  ${sub.image ? `<img src="${sub.image.src}" alt="صورة الوصل"><span>${icon('check', 'sm')} أُرفقت صورة الوصل · <u>تغيير</u></span>` : `${icon('camera')}<span><b>صورة الوصل</b> صوّر الوصل أو اختره من الصور</span>`}</label>`
                : '<p class="muted small" style="margin:0">نتصل بك على رقمك لاستلام المبلغ، وبعدها نفعّل الحساب.</p>'}
              ${field('ملاحظة (اختياري)', '<input name="note" id="sub-note" maxlength="300">')}
              <button class="btn primary lg" type="submit" ${s.busy ? 'disabled' : ''}>${pendingReq ? 'تحديث الطلب' : `إرسال طلب «${tierName(tier)}» ${plans ? (year ? 'السنوي' : 'الشهري') : ''}`}</button></form></div>
        </div></section>` : ''}

      ${info?.referral?.code ? `<section class="sub-ref"><span class="ref-ic">${icon('users', 'sm')}</span>
        <div class="ref-main"><b>مقهى يجيب مقهى: شهر مجاني إلك</b><span>ادعُ صاحب مقهى تعرفه. إذا سجّل برمزك واشترك، ينضاف شهر كامل لاشتراكك.${info.referral.invited ? ` دعوت ${info.referral.invited}${info.referral.rewarded ? ` · اشترك ${info.referral.rewarded}` : ''}.` : ''}</span></div>
        <div class="ref-code" dir="ltr">${esc(info.referral.code)}</div>
        <div class="row" style="gap:6px"><button class="btn sm" data-action="sub-ref-copy">نسخ</button>
          <a class="btn sm olive" href="https://wa.me/?text=${encodeURIComponent(`جرّب مور كاش لمقهاك: كاشير وإدارة بالعربي، يشتغل حتى لو انقطع النت، والبيع مجاني. سجّل واكتب رمز الدعوة ${info.referral.code} بخانة «رمز دعوة».`)}" target="_blank" rel="noopener">${icon('chat', 'sm')} واتساب</a></div></section>` : ''}
      <ul class="sub-assure">
        <li>${icon('check', 'sm')} بياناتك محفوظة دائماً، حتى لو ما اشتركت</li>
        <li>${icon('check', 'sm')} البيع والإيصالات مجانية بلا حد زمني</li>
        <li>${icon('check', 'sm')} الاشتراك يفتح كل شيء فوراً بعد التفعيل</li>
      </ul>
    </div></div>`;
}

/** صورة الوصل: تُصغَّر لعرض 1400 بكسل كحد أقصى (JPEG) فتبقى مقروءة وصغيرة */
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const scale = Math.min(1, 1400 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    for (const q of [0.75, 0.6, 0.45]) {
      const src = c.toDataURL('image/jpeg', q);
      const data = src.split(',')[1];
      if (data.length <= 580_000) return { src, data, mediaType: 'image/jpeg' };
    }
    throw new Error('الصورة كبيرة جداً');
  } finally { URL.revokeObjectURL(url); }
}

on({
  'sub-open': (el) => { if (el?.dataset?.tier) S().tier = el.dataset.tier === 'plus' ? 'plus' : 'full'; state.subPage = true; state.modal = null; render(); loadSubscription(); },
  'sub-tier': (el) => { S().tier = el.dataset.k === 'plus' ? 'plus' : 'full'; render(); },
  'sub-close': () => { state.subPage = false; render(); },
  'sub-refresh': () => busy(async () => {
    const st = await get('/api/state');
    state.shop = st.shop;
    await loadSubscription();
    if (['active', 'trial'].includes(st.shop?.subscription?.status)) { state.subPage = false; toast('تم تفعيل حسابك — أهلاً بك', 'ok'); }
    else toast('ما زال الطلب بانتظار الموافقة');
    render();
  }),
  'sub-method': (el) => { S().method = el.dataset.k; render(); },
  'sub-ref-copy': async () => {
    try { await navigator.clipboard.writeText(S().info?.referral?.code ?? ''); toast('نُسخ رمز الدعوة', 'ok'); } catch { toast('انسخه يدوياً', 'bad'); }
  },
  'sub-period': (el) => { S().period = el.dataset.k === 'year' ? 'year' : 'month'; render(); },
  'sub-go': (el) => {
    if (el?.dataset?.tier) { S().tier = el.dataset.tier === 'plus' ? 'plus' : 'full'; render(); }
    requestAnimationFrame(() => document.getElementById('sub-pay')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  },
  'sub-copy': async (el) => {
    const m = S().info?.config?.methods?.[Number(el.dataset.i)];
    if (!m) return;
    try { await navigator.clipboard.writeText(m.value); toast('نُسخ الرقم', 'ok'); } catch { toast('انسخه يدوياً', 'bad'); }
  },
  'sub-image': async (el) => {
    const file = el.files?.[0];
    if (!file) return;
    try { S().image = await shrink(file); render(); } catch (e) { toast(e.message || 'تعذّرت قراءة الصورة', 'bad'); }
  },
  'sub-submit': (_el, _e, d) => busy(async () => {
    const sub = S();
    const st = sub.info ?? {};
    const curTier = st.status === 'active' || (st.status === 'trial' && !st.auto) ? (st.tier ?? 'full') : null;
    const pendingTier = sub.info?.requests?.find((r) => r.status === 'pending')?.tier;
    const body = { method: sub.method, period: sub.period, tier: sub.tier ?? pendingTier ?? curTier ?? 'full', phone: d.phone, note: d.note || null };
    if (sub.method === 'transfer') {
      if (!d.reference && !sub.image) throw new Error('اكتب رقم الحوالة أو أرفق صورة الوصل');
      Object.assign(body, { reference: d.reference || null, ...(sub.image ? { image: sub.image.data, mediaType: sub.image.mediaType } : {}) });
    }
    sub.info = await post('/api/subscription/request', body);
    sub.image = null;
    toast('وصل طلبك — نراجعه ونفعّل حسابك', 'ok');
  }),
});
