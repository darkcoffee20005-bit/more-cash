// رابط «بطاقتي» (#/c/<رمز>): يرسله المقهى للزبون بواتساب، يفتح بطاقة ولائه في أي وقت ومن أي شبكة.
import { esc } from '../../../shared/format.js';
import { get } from '../api.js';
import { customerApp, mark } from '../brand.js';
import { icon } from '../icons.js';
import { on, render, state, toast } from '../ui.js';
import { loyaltyCard } from '../card.js';
import { askNotify, iosInstallHint, iosNeedsInstall, pushOn, pushSupported, unsubscribePush } from '../notify.js';

const C = () => state.cardPage ?? (state.cardPage = { token: null, card: undefined, error: null });

export async function enterCard(token) {
  const c = C();
  if (c.token !== token) Object.assign(c, { token, card: undefined, error: null });
  try { c.card = await get('/api/card', { t: token }); c.error = null; customerApp('c', token, c.card?.shop, !!c.card?.logo); } catch (e) { c.error = e.code ?? 'NETWORK'; }
  render();
}

export function cardView() {
  const c = C();
  if (c.error) return `<div class="pg"><div class="pg-card">${mark()}<h1>${c.error === 'CARD_NOT_FOUND' ? 'الرابط غير صحيح' : 'ما كدرنا نوصل'}</h1><p class="pg-sub">${c.error === 'CARD_NOT_FOUND' ? 'اطلب رابطاً جديداً من المقهى.' : 'تأكد من الإنترنت وحاول مرة ثانية.'}</p></div></div>`;
  if (c.card === undefined) return '<div class="pg"><div class="pg-card"><p class="pg-sub">جارٍ التحميل…</p></div></div>';
  const body = loyaltyCard(c.card) || `<div class="pg-card"><h1>${esc(c.card.name ?? '')}</h1><p class="pg-sub">ما عندك نقاط أو رصيد بعد. اطلب من المقهى وتبدي تجمع.</p></div>`;
  return `<div class="pg"><div class="cp-wrap">${body}${pushBlock(c)}<p class="pg-foot">${mark()} مور كاش</p></div></div>`;
}

/** «وصلني عروض المقهى»: إشعارات من المقهى على التلفون (رسائل أبو الكوفي)، يوقفها الزبون بلمسة */
function pushBlock(c) {
  const where = { kind: 'card', t: c.token };
  const shop = esc(c.card?.shop ?? 'المقهى');
  if (pushOn(where)) return `<div class="push-box on">${icon('check', 'sm')}<p>الإشعارات شغّالة: توصلك عروض ${shop} على تلفونك.</p><button class="btn sm ghost" data-action="cp-push-off">أوقفها</button></div>`;
  if (iosNeedsInstall()) return `<div class="push-box">${iosInstallHint()}</div>`;
  if (!pushSupported()) return '';
  if (Notification.permission === 'denied') return `<div class="push-box"><p>${icon('alert', 'sm')} الإشعارات مسكّرة من إعدادات المتصفح لهذا الموقع.</p></div>`;
  return `<div class="push-box"><button class="qg-btn" data-action="cp-push-on">${icon('bell', 'sm')} وصلني عروض ${shop} على تلفوني</button><p class="push-small">تقدر توقفها بأي وقت من هنا.</p></div>`;
}

on({
  'cp-push-on': () => askNotify({ kind: 'card', t: C().token }, { okText: 'تمام، راح توصلك عروض المقهى' }),
  'cp-push-off': async () => { await unsubscribePush({ kind: 'card', t: C().token }); toast('وقفنا الإشعارات', 'ok'); render(); },
});
