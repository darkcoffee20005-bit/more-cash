// رابط «بطاقتي» (#/c/<رمز>): يرسله المقهى للزبون بواتساب، يفتح بطاقة ولائه في أي وقت ومن أي شبكة.
import { esc } from '../../../shared/format.js';
import { get } from '../api.js';
import { mark } from '../brand.js';
import { render, state } from '../ui.js';
import { loyaltyCard } from '../card.js';

const C = () => state.cardPage ?? (state.cardPage = { token: null, card: undefined, error: null });

export async function enterCard(token) {
  const c = C();
  if (c.token !== token) Object.assign(c, { token, card: undefined, error: null });
  try { c.card = await get('/api/card', { t: token }); c.error = null; } catch (e) { c.error = e.code ?? 'NETWORK'; }
  render();
}

export function cardView() {
  const c = C();
  if (c.error) return `<div class="pg"><div class="pg-card">${mark()}<h1>${c.error === 'CARD_NOT_FOUND' ? 'الرابط غير صحيح' : 'ما كدرنا نوصل'}</h1><p class="pg-sub">${c.error === 'CARD_NOT_FOUND' ? 'اطلب رابطاً جديداً من المقهى.' : 'تأكد من الإنترنت وحاول مرة ثانية.'}</p></div></div>`;
  if (c.card === undefined) return '<div class="pg"><div class="pg-card"><p class="pg-sub">جارٍ التحميل…</p></div></div>';
  const body = loyaltyCard(c.card) || `<div class="pg-card"><h1>${esc(c.card.name ?? '')}</h1><p class="pg-sub">ما عندك نقاط أو رصيد بعد. اطلب من المقهى وتبدي تجمع.</p></div>`;
  return `<div class="pg"><div class="cp-wrap">${body}<p class="pg-foot">${mark()} مور كاش</p></div></div>`;
}
