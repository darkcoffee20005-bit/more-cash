// «البيجر»: صفحة الزبون بعد ما يمسح رمز طلبه من شاشة الكاشير (#/p/<رمز>). بلا تطبيق ولا حساب، من أي شبكة.
// تتابع مرحلة التحضير كل 5 ثوانٍ، ولما يصير الطلب «جاهز»: بطاقة كبيرة + صوت + اهتزاز + إشعار الهاتف (public/js/notify.js).
import { esc } from '../../../shared/format.js';
import { get } from '../api.js';
import { icon } from '../icons.js';
import { mark, shopLogo } from '../brand.js';
import { on, render, state } from '../ui.js';
import { alertReady, askNotify, canNotify, restoreTitle, unlockAudio } from '../notify.js';
import { loyaltyCard } from '../card.js';

const P = () => state.pager ?? (state.pager = { token: null, data: undefined, error: null, ready: false, armed: false });
let timer = null;

export async function enterPager(token) {
  const p = P();
  if (p.token !== token) Object.assign(p, { token, data: undefined, error: null, ready: false });
  clearInterval(timer);
  await load();
  timer = setInterval(() => { if (location.hash.startsWith('#/p/')) load().catch(() => {}); else clearInterval(timer); }, 5_000);
}

async function load() {
  const p = P();
  const before = p.data?.status;
  try {
    p.data = await get('/api/pager', { t: p.token });
    p.error = null;
  } catch (e) {
    p.error = e.code === 'PAGER_EXPIRED' ? 'PAGER_EXPIRED' : p.data ? null : 'NETWORK';
  }
  // صار جاهزاً منذ آخر تحديث (لا عند فتح الصفحة على طلب جاهز من قبل)
  if (before && before !== 'ready' && p.data?.status === 'ready') {
    p.ready = true;
    alertReady({ title: `طلبك جاهز ☕ رقم ${p.data.number}`, body: `من ${p.data.shop} — تفضل استلمه من الكاشير.`, tag: `pager-${p.token}`, tabTitle: `☕ طلبك جاهز! #${p.data.number}` });
  }
  render();
}

const STEPS = [['new', 'وصل'], ['preparing', 'يتحضّر'], ['ready', 'جاهز']];
const TEXT = {
  new: ['طلبك وصل وبالدور', 'نبلّشه بأقرب وقت'],
  preparing: ['يتحضّر هسه', 'دقايق ويكون جاهز'],
  ready: ['طلبك جاهز!', 'تفضل استلمه من الكاشير'],
  served: ['استلمته · بالعافية', 'نشوفك مرة ثانية'],
  cancelled: ['انلغى الطلب', 'اسأل الكاشير إذا عندك سؤال'],
};

export function pagerView() {
  const p = P();
  if (p.data === undefined && !p.error) return `<div class="pg"><div class="pg-card"><p class="pg-sub">جارٍ التحميل…</p></div></div>`;
  if (p.error) {
    const [t, sub] = p.error === 'PAGER_EXPIRED' ? ['انتهى رابط الطلب', 'هذا الرابط لطلب قديم. اسأل الكاشير إذا تحتاج شي.'] : ['ما كدرنا نوصل', 'تأكد من الإنترنت، والصفحة تحاول وحدها.'];
    return `<div class="pg"><div class="pg-card">${mark()}<h1>${t}</h1><p class="pg-sub">${sub}</p></div></div>`;
  }
  const d = p.data;
  const [title, sub] = TEXT[d.status] ?? TEXT.new;
  const idx = STEPS.findIndex(([k]) => k === d.status);
  const done = d.status === 'served' || d.status === 'ready';
  const waiting = d.status === 'new' || d.status === 'preparing';
  // التنبيه: إشعار الهاتف إن أمكن، وإلا «شغّل الصوت» (آيفون من المتصفح لا يسمح بالإشعارات)
  const arm = waiting ? (canNotify() && Notification.permission === 'default'
    ? `<button class="pg-arm" data-action="pg-arm">${icon('alert', 'sm')} نبهني على التلفون لما يجهز</button>`
    : canNotify() && Notification.permission === 'granted' ? `<p class="pg-note">${icon('check', 'sm')} راح يوصلك إشعار لما يجهز</p>`
      : p.armed ? `<p class="pg-note">${icon('check', 'sm')} التنبيه بالصوت شغّال · خلي الصفحة مفتوحة</p>`
        : `<button class="pg-arm" data-action="pg-sound">${icon('alert', 'sm')} شغّل التنبيه بالصوت</button>`) : '';
  return `<div class="pg ${d.status}"><div class="pg-card">
    <div class="pg-shop">${shopLogo(d.logo, 'shop-logo pg-logo', mark())}<b>${esc(d.shop)}</b></div>
    <p class="pg-label">رقم طلبك</p>
    <p class="pg-no">#${d.number}</p>
    <div class="pg-state ${d.status}"><span class="pg-ic">${icon(d.status === 'ready' ? 'cup' : d.status === 'cancelled' ? 'x' : done ? 'check' : 'clock')}</span><div><h1>${title}</h1><p class="pg-sub">${sub}</p></div></div>
    ${d.status !== 'cancelled' ? `<ol class="pg-steps">${STEPS.map(([k, t], i) => `<li class="${i < idx || done ? 'past' : i === idx ? 'on' : ''}"><span></span>${t}</li>`).join('')}</ol>` : ''}
    ${arm}
    <p class="pg-foot">${mark()} البيجر من مور كاش · بلا تطبيق</p>
  </div>
  ${d.card ? `<div class="cp-wrap">${loyaltyCard(d.card, { compact: true })}</div>` : ''}
  ${p.ready ? `<div class="qg-ready" role="alertdialog" aria-live="assertive" data-stop><div class="qg-ready-card"><span class="qg-ready-ic">${icon('cup')}</span>
    <h2>طلبك جاهز!</h2><p class="qg-ready-no">#${d.number}</p><p>تفضل استلمه من الكاشير</p>
    <button class="qg-btn" data-action="pg-ok">تمام</button></div></div>` : ''}</div>`;
}

on({
  'pg-arm': () => askNotify(),
  'pg-sound': () => { unlockAudio(); P().armed = true; render(); },
  'pg-ok': () => { P().ready = false; restoreTitle(); render(); },
});
