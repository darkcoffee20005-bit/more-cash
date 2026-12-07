// «بطاقتي»: بطاقة ولاء الزبون كما يراها على هاتفه (صفحة طلب الطاولة، البيجر، ورابط البطاقة #/c/<رمز>).
// المستوى وما بقي للتالي، النقاط وقيمتها، «مشروب مجاني» من نقاطه، رصيد المحفظة، هدية عيد الميلاد، وعروض المقهى.
import { esc, money } from '../../shared/format.js';
import { icon } from './icons.js';
import { shopLogo } from './brand.js';

const pct = (bp) => `${bp / 100}%`;
const offerText = (o) => `${o.type === 'percent' ? `خصم ${pct(o.value)}` : `خصم ${money(o.value)}`}${o.minTotal ? ` على فاتورة ${money(o.minTotal)} أو أكثر` : ''}`;

const TIER_CLS = { bronze: 't-bronze', silver: 't-silver', gold: 't-gold', diamond: 't-diamond' };

/** الواجهة: بطاقة عضوية بشكل كارت حقيقي (شعار المقهى، المستوى بلون معدني، النقاط كبيرة، اسم الزبون)، ثم كارت الأختام الورقي، ثم البقية */
export function loyaltyCard(c, { compact = false } = {}) {
  if (!c) return '';
  const hasAnything = c.loyalty || c.stamps || c.wallet > 0 || c.offers?.length;
  if (!hasAnything) return '';
  const tierCls = c.tier ? TIER_CLS[c.tier.id] ?? 't-gold' : 't-plain';
  const st = c.stamps;
  const big = c.loyalty
    ? `<span class="lc-k">نقاطك</span><b class="lc-pts num" dir="ltr">${c.points.toLocaleString('en-US')}</b><span class="lc-sub">= خصم ${money(c.points)}</span>`
    : st ? `<span class="lc-k">أختامك</span><b class="lc-pts num" dir="ltr">${Math.min(st.have, st.need)}<small>/${st.need}</small></b><span class="lc-sub">${st.free ? `${esc(st.label)}ك المجاني جاهز` : `باقي ${st.need - Math.min(st.have, st.need)} وتاخذ ${esc(st.label)} مجاناً`}</span>`
      : `<span class="lc-k">رصيد محفظتك</span><b class="lc-pts num" dir="ltr">${money(c.wallet ?? 0, { symbol: false })}</b><span class="lc-sub">دينار</span>`;
  const hero = `<div class="lc-hero ${tierCls}">
    <div class="lc-hero-top">${shopLogo(c.logo, 'shop-logo lc-logo', `<span class="lc-mark">${icon('bean', 'sm')}</span>`)}<b class="lc-shop">${esc(c.shop)}</b>
      ${c.tier ? `<span class="lc-chip">${icon('star', 'sm')} ${esc(c.tier.name)}</span>` : ''}</div>
    <div class="lc-hero-mid">${big}</div>
    <div class="lc-hero-bot"><span class="lc-holder">${esc(c.name)}</span>
      ${c.tier?.bonusBp || c.tier?.discountBp ? `<span class="lc-perk">${c.tier.discountBp ? `خصم ${pct(c.tier.discountBp)} على كل فاتورة` : `نقاطك +${pct(c.tier.bonusBp)} بكل طلب`}</span>` : '<span class="lc-brand">بطاقة ولاء</span>'}</div>
  </div>`;
  const rows = [];
  if (c.next) {
    const perks = [c.next.discountBp ? `خصم ${pct(c.next.discountBp)}` : '', c.next.bonusBp ? `نقاط +${pct(c.next.bonusBp)}` : ''].filter(Boolean).join(' و');
    rows.push(`<div class="lc-next"><div class="lc-next-row"><span>المستوى الجاي: <b>${esc(c.next.name)}</b>${perks ? ` · ${perks}` : ''}</span>${c.next.pointsLeft ? `<small>باقي ${Number(c.next.pointsLeft).toLocaleString('en-US')} نقطة</small>` : ''}</div>
      <i class="lc-bar ${TIER_CLS[c.next.id] ?? ''}"><i style="width:${Math.max(4, Math.round((c.next.progressBp ?? 0) / 100))}%"></i></i></div>`);
  }
  if (st && c.loyalty) rows.push(stampCard(st));
  else if (st) rows.push(stampCard(st, { bare: true }));
  if (c.loyalty && c.reward) {
    rows.push(c.reward.free
      ? `<div class="lc-reward free">${icon('cup', 'sm')}<div><b>عندك ${esc(c.reward.name)} مجاناً!</b><span>نقاطك تغطي سعره. كول للكاشير «أريد أستبدل نقاطي».</span></div></div>`
      : `<div class="lc-reward">${icon('cup', 'sm')}<div><b>باقي ${c.reward.remaining.toLocaleString('en-US')} نقطة وتاخذ ${esc(c.reward.name)} مجاناً</b></div>
          <i class="lc-bar"><i style="width:${Math.max(4, Math.min(100, Math.round(((c.reward.price - c.reward.remaining) / c.reward.price) * 100)))}%"></i></i></div>`);
  }
  if (c.loyalty && c.birthday) rows.push(`<div class="lc-reward bday">${icon('star', 'sm')}<div><b>كل عام وانت بخير!</b><span>${c.birthday.received ? `وصلتك هدية عيد ميلادك ${c.birthday.points.toLocaleString('en-US')} نقطة، ومحسوبة بنقاطك.` : `هدية عيد ميلادك ${c.birthday.points.toLocaleString('en-US')} نقطة تنضاف بزيارتك هالأيام.`}</span></div></div>`);
  if (c.wallet > 0 && (c.loyalty || st)) rows.push(`<div class="lc-wallet">${icon('wallet', 'sm')}<span>رصيد محفظتك</span><b class="num">${money(c.wallet)}</b></div>`);
  if (c.offers?.length) {
    rows.push(`<div class="lc-offers"><span class="lc-label">عروض إلك</span>${c.offers.map((o) => `<div class="lc-offer"><div><b>${esc(o.name && o.name !== o.code ? o.name : offerText(o))}</b><small>${esc(offerText(o))}${o.expiresAt ? ` · لحد ${esc(String(o.expiresAt).slice(0, 10))}` : ''}</small></div>
      <span class="lc-code" dir="ltr">${esc(o.code)}</span></div>`).join('')}<small class="muted">كول الرمز للكاشير وقت الدفع.</small></div>`);
  }
  return `<section class="lc ${compact ? 'compact' : ''}" aria-label="بطاقة الولاء">${hero}${rows.join('')}</section>`;
}

/** كارت الأختام: مثل الكارت الورقي بالمقهى — دوائر ختم بعدد المطلوب والأخيرة هدية، بصفين متساويين إن كثرت */
export function stampCard(st, { bare = false } = {}) {
  const have = Math.min(st.have, st.need);
  const total = st.need + 1;
  const cols = total <= 7 ? total : Math.ceil(total / 2);
  const dots = Array.from({ length: total }, (_, i) => i < st.need
    ? `<i class="st-dot ${i < have ? 'on' : ''}" style="--r:${((i * 37) % 21) - 10}deg">${i < have ? icon('cup', 'sm') : `<span>${i + 1}</span>`}</i>`
    : `<i class="st-dot gift ${st.free ? 'on' : ''}">${icon('star', 'sm')}<small>مجاناً</small></i>`).join('');
  const left = st.need - have;
  return `<div class="lc-stamps ${st.free ? 'free' : ''} ${bare ? 'bare' : ''}">
    <div class="lc-stamps-head"><b>${icon('cup', 'sm')} كارت الأختام</b><span>كل ${st.need} ${esc(st.label)} · الـ${st.need + 1} مجاناً</span></div>
    <div class="lc-dots" style="--cols:${cols}" role="img" aria-label="${have} من ${st.need}">${dots}</div>
    <p>${st.free ? `<b>${esc(st.label)}ك المجاني جاهز!</b> كول للكاشير «أريد ${esc(st.label)}ي المجاني».` : `باقي <b>${left}</b> وتاخذ ${esc(st.label)} مجاناً`}</p></div>`;
}
