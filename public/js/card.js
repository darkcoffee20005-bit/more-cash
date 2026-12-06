// «بطاقتي»: بطاقة ولاء الزبون كما يراها على هاتفه (صفحة طلب الطاولة، البيجر، ورابط البطاقة #/c/<رمز>).
// المستوى وما بقي للتالي، النقاط وقيمتها، «مشروب مجاني» من نقاطه، رصيد المحفظة، هدية عيد الميلاد، وعروض المقهى.
import { esc, money } from '../../shared/format.js';
import { icon } from './icons.js';
import { shopLogo } from './brand.js';

const pct = (bp) => `${bp / 100}%`;
const offerText = (o) => `${o.type === 'percent' ? `خصم ${pct(o.value)}` : `خصم ${money(o.value)}`}${o.minTotal ? ` على فاتورة ${money(o.minTotal)} أو أكثر` : ''}`;

export function loyaltyCard(c, { compact = false } = {}) {
  if (!c) return '';
  const hasAnything = c.loyalty || c.stamps || c.wallet > 0 || c.offers?.length;
  if (!hasAnything) return '';
  const rows = [];
  if (c.stamps) rows.push(stampCard(c.stamps));
  if (c.loyalty) {
    rows.push(`<div class="lc-points"><div><span class="lc-label">نقاطك</span><b class="lc-big num">${c.points.toLocaleString('en-US')}</b><small>تساوي خصم ${money(c.points)}</small></div>
      ${c.tier ? `<span class="lc-tier">${icon('star', 'sm')} ${esc(c.tier.name)}${c.tier.bonusBp ? ` · نقاط +${pct(c.tier.bonusBp)}` : ''}</span>` : ''}</div>`);
    if (c.tier?.discountBp) rows.push(`<div class="lc-reward free">${icon('tag', 'sm')}<div><b>خصم ${pct(c.tier.discountBp)} على كل فاتورة</b><span>لأنك ${esc(c.tier.name)} · ينحسب وحده عند الكاشير</span></div></div>`);
    if (c.reward) {
      rows.push(c.reward.free
        ? `<div class="lc-reward free">${icon('cup', 'sm')}<div><b>عندك ${esc(c.reward.name)} مجاناً!</b><span>نقاطك تغطي سعره. كول للكاشير «أريد أستبدل نقاطي».</span></div></div>`
        : `<div class="lc-reward">${icon('cup', 'sm')}<div><b>باقي ${c.reward.remaining.toLocaleString('en-US')} نقطة</b><span>وتاخذ ${esc(c.reward.name)} مجاناً</span></div>
            <i class="lc-bar"><i style="width:${Math.max(4, Math.min(100, Math.round(((c.reward.price - c.reward.remaining) / c.reward.price) * 100)))}%"></i></i></div>`);
    }
    if (c.next) {
      const perks = [c.next.discountBp ? `خصم ${pct(c.next.discountBp)}` : '', c.next.bonusBp ? `نقاط +${pct(c.next.bonusBp)}` : ''].filter(Boolean).join(' و');
      rows.push(`<p class="lc-next">${icon('arrow', 'sm')} باقي ${money(c.next.remaining)} مشتريات وتصير <b>${esc(c.next.name)}</b>${perks ? ` (${perks})` : ''}</p>`);
    }
    if (c.birthday) rows.push(`<div class="lc-reward bday">${icon('star', 'sm')}<div><b>كل عام وانت بخير!</b><span>${c.birthday.received ? `وصلتك هدية عيد ميلادك ${c.birthday.points.toLocaleString('en-US')} نقطة، ومحسوبة بنقاطك.` : `هدية عيد ميلادك ${c.birthday.points.toLocaleString('en-US')} نقطة تنضاف بزيارتك هالأيام.`}</span></div></div>`);
  }
  if (c.wallet > 0) rows.push(`<div class="lc-wallet">${icon('wallet', 'sm')}<span>رصيد محفظتك</span><b class="num">${money(c.wallet)}</b></div>`);
  if (c.offers?.length) {
    rows.push(`<div class="lc-offers"><span class="lc-label">عروض إلك</span>${c.offers.map((o) => `<div class="lc-offer"><div><b>${esc(o.name && o.name !== o.code ? o.name : offerText(o))}</b><small>${esc(offerText(o))}${o.expiresAt ? ` · لحد ${esc(String(o.expiresAt).slice(0, 10))}` : ''}</small></div>
      <span class="lc-code" dir="ltr">${esc(o.code)}</span></div>`).join('')}<small class="muted">كول الرمز للكاشير وقت الدفع.</small></div>`);
  }
  return `<section class="lc ${compact ? 'compact' : ''}" aria-label="بطاقة الولاء">
    <header>${shopLogo(c.logo, 'shop-logo lc-logo', `<span>${icon('star', 'sm')}</span>`)}<div><b>${esc(c.name)}</b><small>بطاقتك في ${esc(c.shop)}</small></div></header>${rows.join('')}</section>`;
}

/** بطاقة الأختام: دوائر بعدد المطلوب، المختومة ممتلئة، والأخيرة هدية */
export function stampCard(st) {
  const have = Math.min(st.have, st.need);
  const dots = Array.from({ length: st.need + 1 }, (_, i) => i < st.need
    ? `<i class="st-dot ${i < have ? 'on' : ''}">${i < have ? icon('cup', 'sm') : i + 1}</i>`
    : `<i class="st-dot gift ${st.free ? 'on' : ''}">${icon('star', 'sm')}</i>`).join('');
  const left = st.need - have;
  return `<div class="lc-stamps ${st.free ? 'free' : ''}"><div class="lc-stamps-head"><b>بطاقة الأختام</b><span>كل ${st.need} ${esc(st.label)}، الـ${st.need + 1} مجاناً</span></div>
    <div class="lc-dots" aria-label="${have} من ${st.need}">${dots}</div>
    <p>${st.free ? `<b>${esc(st.label)}ك المجاني جاهز!</b> كول للكاشير «أريد ${esc(st.label)}ي المجاني».` : `باقي <b>${left}</b> وتاخذ ${esc(st.label)} مجاناً`}</p></div>`;
}
