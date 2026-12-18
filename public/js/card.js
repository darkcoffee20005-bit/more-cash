// «بطاقتي»: بطاقة ولاء الزبون كما يراها على هاتفه (صفحة طلب الطاولة، البيجر، ورابط البطاقة #/c/<رمز>).
// المستوى وما بقي للتالي، النقاط وقيمتها، «مشروب مجاني» من نقاطه، رصيد المحفظة، هدية عيد الميلاد، وعروض المقهى.
import { esc, money } from '../../shared/format.js';
import { icon } from './icons.js';
import { shopLogo } from './brand.js';
import { qrSvg } from '../../shared/qrcode.js';
import { on } from './ui.js';

const pct = (bp) => `${bp / 100}%`;
const offerText = (o) => `${o.type === 'percent' ? `خصم ${pct(o.value)}` : `خصم ${money(o.value)}`}${o.minTotal ? ` على فاتورة ${money(o.minTotal)} أو أكثر` : ''}`;

const TIER_CLS = { bronze: 't-bronze', silver: 't-silver', gold: 't-gold', diamond: 't-diamond' };

/** أنماط الكارت نفسه: مشتركة بين صفحات الزبون (تنضاف مرة للصفحة) وموقع مور كاش (داخل Shadow DOM) */
export const CARD_CSS = `
.lcf{position:relative;display:block;width:100%;border:0;padding:0;background:none;color:inherit;font:inherit;text-align:start;cursor:pointer;perspective:1300px;container-type:inline-size;-webkit-tap-highlight-color:transparent}
.lcf:focus-visible{outline:3px solid #a9b83b;outline-offset:5px;border-radius:24px}
.lcf-in{display:grid;transform-style:preserve-3d;transition:transform .8s cubic-bezier(.25,.8,.25,1)}.lcf.flip .lcf-in{transform:rotateY(180deg)}
.lcf-face{--c1:#0a4a4a;--c2:#062c30;--tint:#d5e08a;grid-area:1/1;aspect-ratio:1.586;box-sizing:border-box;min-width:0;position:relative;isolation:isolate;display:flex;flex-direction:column;border-radius:1.5em;padding:1.45em 1.55em;font-size:clamp(13px,4.15cqi,19px);line-height:1.35;color:#fbf6ea;backface-visibility:hidden;-webkit-backface-visibility:hidden;box-shadow:0 1.5em 2.6em -1.3em rgb(20 30 30/.6)}
.lcf-face *{box-sizing:border-box}
.lcf-front{background:linear-gradient(112deg,transparent 30%,rgb(255 255 255/.11) 52%,transparent 74%),linear-gradient(140deg,var(--c1),var(--c2))}
.lcf-face.t-bronze{--c1:#5c3020;--c2:#3b1c12;--tint:#ecc3a3}.lcf-face.t-silver{--c1:#48565e;--c2:#29343a;--tint:#dbe5ea}.lcf-face.t-gold{--c1:#6d5015;--c2:#432f09;--tint:#f2d58c}.lcf-face.t-diamond{--c1:#174564;--c2:#0c283e;--tint:#bfe1f3}
.lcf-art{position:absolute;inset-block:0;inset-inline-end:0;height:100%;width:auto;z-index:-1;fill:none;stroke:var(--tint);stroke-width:1.1;stroke-linecap:round;stroke-linejoin:round;opacity:.2}
.lcf-row{display:flex;justify-content:space-between;align-items:flex-start;gap:1em}.lcf-row>div{min-width:0}.lcf-row.end{align-items:flex-end;margin-top:auto}
.lcf-k{display:block;font-size:.76em;font-weight:400;color:var(--tint);opacity:.82}
.lcf-shop,.lcf-name{display:block;font-family:"Reem Kufi","Readex Pro",sans-serif;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;word-spacing:.16em}
.lcf-shop{font-size:1.62em;line-height:1.45}.lcf-name{font-size:1.22em;line-height:1.5}
.lcf-no{display:block;font-size:.78em;letter-spacing:.1em;color:var(--tint);opacity:.8;text-align:right;font-variant-numeric:tabular-nums}
.lcf-sum{flex:none;text-align:end}.lcf-sum b{display:block;text-align:left;font:500 1.95em/1.15 "Readex Pro","IBM Plex Sans Arabic",sans-serif;font-variant-numeric:tabular-nums}
.lcf-logo{width:2.9em;height:2.9em;flex:none;object-fit:contain;border-radius:.75em;background:#fbf6ea;padding:.2em}.lcf-mark{flex:none;color:#fbf6ea;display:block}.lcf-mark svg{display:block;width:2.6em;height:2.6em}
.lcf-dots{display:grid;grid-template-columns:repeat(var(--n),minmax(0,1fr));gap:.42em;margin-top:.85em}.lcf-dots.few{grid-template-columns:repeat(var(--n),minmax(0,2.75em));justify-content:space-between}
.lcf-dots i{aspect-ratio:1;border-radius:50%;border:1.5px solid color-mix(in srgb,var(--tint) 48%,transparent);display:grid;place-items:center}.lcf-dots i.on{background:var(--tint);border-color:var(--tint);color:var(--c2)}.lcf-dots i svg{width:50%;height:50%;min-width:0}
.lcf-back{transform:rotateY(180deg);flex-direction:row;align-items:center;gap:1.4em;background:#ece4d3;color:#2f3a35;box-shadow:0 1.5em 2.6em -1.3em rgb(20 30 30/.5),inset 0 0 0 .18em color-mix(in srgb,var(--c1) 45%,transparent)}
.lcf-say{flex:1;min-width:0}.lcf-say b{display:block;word-spacing:.2em;font:600 1.3em/1.5 "Reem Kufi","Readex Pro",sans-serif}.lcf-say span{font-size:.88em;color:#5f665c}
.lcf-qr{flex:none;background:#fbf8f0;border-radius:.9em;padding:.35em .35em .6em;text-align:center}.lcf-qr svg{display:block;width:9.4em;height:9.4em}.lcf-qr b{display:block;font:600 .95em/1.2 ui-monospace,Menlo,Consolas,monospace;letter-spacing:.06em;color:var(--c2)}
@media (prefers-reduced-motion:reduce){.lcf-in{transition:none}}
`;
if (typeof document !== 'undefined' && document.head && !document.getElementById('lcf-css')) {
  const el = document.createElement('style'); el.id = 'lcf-css'; el.textContent = CARD_CSS; document.head.append(el);
}

// غصن بن مرسوم بخط رفيع (رسمة مور كاش)
const LEAF = (x, y, r, k = 1) => `<g transform="translate(${x} ${y}) rotate(${r}) scale(${k})"><path d="M0 0C14-20 44-25 70-4C46 14 16 15 0 0ZM0 0C22-5 46-7 70-4M18-4l9-9M34-6l9-8M22-3l10 8M38-5l10 7"/></g>`;
const ART = `<svg class="lcf-art" viewBox="0 0 190 200" aria-hidden="true"><path d="M118 204C112 160 84 128 76 84C72 62 78 44 90 26"/>${LEAF(88, 122, -24, 1.15)}${LEAF(79, 96, 212, 0.95)}${LEAF(78, 66, -38, 0.95)}${LEAF(103, 154, 196, 1.05)}${LEAF(90, 27, -72, 0.62)}${[[96, 108, 9], [112, 116, 8], [66, 78, 8], [62, 94, 7]].map(([x, y, q]) => `<circle cx="${x}" cy="${y}" r="${q}"/><path d="M${x - 2} ${y - q + 2}q4 ${q - 2} 0 ${2 * q - 4}"/>`).join('')}</svg>`;

const cardNo = (n, sep) => `MC${sep}${n.slice(0, 4)}${sep}${n.slice(4)}`;

/** وجها الكارت: قدام (المقهى، الاسم، الرقم، النقاط، الأختام) وورا (رمز ورقم يوريهم للكاشير). mark = شعار بديل SVG */
export function cardFaces(c, { mark = null } = {}) {
  const cls = c.tier ? TIER_CLS[c.tier.id] ?? 't-gold' : '';
  const st = c.stamps;
  const have = st ? Math.min(st.have, st.need) : 0;
  const sum = c.loyalty ? ['نقاطك', c.points.toLocaleString('en-US')] : st ? ['أختام', `${have}/${st.need}`] : ['رصيد محفظتك', money(c.wallet ?? 0, { symbol: false })];
  const cols = st ? (st.need <= 10 ? st.need : Math.ceil(st.need / 2)) : 0;
  return `<div class="lcf-face lcf-front ${cls}">${ART}
      <div class="lcf-row"><div><span class="lcf-k">${c.tier ? `بطاقة عضوية · ${esc(c.tier.name)}` : 'بطاقة عضوية'}</span><b class="lcf-shop">${esc(c.shop)}</b></div>${shopLogo(c.logo, 'lcf-logo', `<span class="lcf-mark">${mark ?? icon('bean')}</span>`)}</div>
      <div class="lcf-row end"><div><b class="lcf-name">${esc(c.name)}</b>${c.cardNo ? `<span class="lcf-no" dir="ltr">${cardNo(c.cardNo, ' · ')}</span>` : ''}</div>
        <div class="lcf-sum"><span class="lcf-k">${sum[0]}</span><b dir="ltr">${sum[1]}</b></div></div>
      ${st ? `<div class="lcf-dots ${cols < 8 ? 'few' : ''}" style="--n:${cols}" role="img" aria-label="${have} من ${st.need} أختام">${Array.from({ length: st.need }, (_, i) => (i < have ? `<i class="on">${icon('cup', 'sm')}</i>` : '<i></i>')).join('')}</div>` : ''}
    </div>${c.cardNo ? `<div class="lcf-face lcf-back ${cls}" aria-hidden="true"><div class="lcf-say"><b>ورّيها للكاشير</b><span>يمسح الرمز، أو گله الرقم اللي تحته.</span></div>
      <div class="lcf-qr">${qrSvg(c.cardNo, { px: 160, dark: '#1d2a27', light: '#fbf8f0' })}<b dir="ltr">${cardNo(c.cardNo, '-')}</b></div></div>` : ''}`;
}

// الصفحات ترسم نفسها كل كم ثانية: نتذكر إن الكارت مقلوب
let flipped = false;
on({ 'lc-flip': (el) => { flipped = !flipped; el.classList.toggle('flip', flipped); el.setAttribute('aria-pressed', flipped); el.querySelector('.lcf-front').toggleAttribute('aria-hidden', flipped); el.querySelector('.lcf-back')?.setAttribute('aria-hidden', !flipped); } });

/** الواجهة: بطاقة عضوية بشكل كارت حقيقي (شعار المقهى، المستوى بلون معدني، النقاط كبيرة، اسم الزبون)، ثم كارت الأختام الورقي، ثم البقية */
export function loyaltyCard(c, { compact = false } = {}) {
  if (!c) return '';
  const hasAnything = c.loyalty || c.stamps || c.wallet > 0 || c.offers?.length;
  if (!hasAnything) return '';
  const st = c.stamps;
  const face = cardFaces(c);
  const hero = c.cardNo ? `<button type="button" class="lcf ${flipped ? 'flip' : ''}" data-action="lc-flip" aria-pressed="${flipped}" aria-label="بطاقة الولاء، دوس حتى تقلبها وتطلع الرمز"><div class="lcf-in">${face}</div></button><p class="lc-tip">${icon('refund', 'sm')} دوس البطاقة حتى تنقلب ويطلع الرمز</p>`
    : `<div class="lcf" style="cursor:default"><div class="lcf-in">${face}</div></div>`;
  const rows = [];
  if (st?.free) rows.push(`<div class="lc-reward free">${icon('cup', 'sm')}<div><b>${esc(st.label)}ك المجاني جاهز!</b><span>كول للكاشير «أريد ${esc(st.label)}ي المجاني».</span></div></div>`);
  else if (st) rows.push(`<p class="lc-line">باقي <b>${st.need - st.have}</b> ${st.need - st.have === 1 || st.need - st.have > 10 ? 'ختم' : 'أختام'} وتاخذ ${esc(st.label)} مجاناً</p>`);
  const perk = c.tier?.discountBp ? `خصم ${pct(c.tier.discountBp)} على كل فاتورة` : c.tier?.bonusBp ? `نقاطك +${pct(c.tier.bonusBp)} بكل طلب` : '';
  if (c.loyalty && c.points > 0) rows.push(`<p class="lc-line">نقاطك = خصم <b>${money(c.points)}</b>${perk ? ` · ${perk}` : ''}</p>`);
  if (c.next) {
    const perks = [c.next.discountBp ? `خصم ${pct(c.next.discountBp)}` : '', c.next.bonusBp ? `نقاط +${pct(c.next.bonusBp)}` : ''].filter(Boolean).join(' و');
    rows.push(`<div class="lc-next"><div class="lc-next-row"><span>المستوى الجاي: <b>${esc(c.next.name)}</b>${perks ? ` · ${perks}` : ''}</span>${c.next.pointsLeft ? `<small>باقي ${Number(c.next.pointsLeft).toLocaleString('en-US')} نقطة</small>` : ''}</div>
      <i class="lc-bar ${TIER_CLS[c.next.id] ?? ''}"><i style="width:${Math.max(4, Math.round((c.next.progressBp ?? 0) / 100))}%"></i></i></div>`);
  }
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
