// النسخة المجانية في الواجهة: ما المقفل، وصفحة «ضمن الاشتراك الكامل» بدل الأخطاء. القفل الحقيقي في الخادم (server/app/plans.js).
import { PAID, PLUS } from '../../shared/plans.js';
import { icon } from './icons.js';
import { on, render, state } from './ui.js';

export const isBasic = () => state.shop?.subscription?.plan === 'basic';
export const isPlus = () => (state.shop?.subscription?.plan ?? 'plus') === 'plus';
/** ميزات «بلس» مقفلة لغير بلس؛ ميزات الكاملة مقفلة بالمجانية */
export const locked = (feature) => !!feature && (PLUS[feature] ? !isPlus() : isBasic());
const lockLabel = (feature) => (PLUS[feature] ? 'ضمن باقة بلس' : 'ضمن الاشتراك الكامل');
export const lockTag = (feature) => (locked(feature) ? `<span class="plan-tag" title="${lockLabel(feature)}" aria-label="${lockLabel(feature)}">${icon('lock', 'sm')}</span>` : '');

// إخفاء شريط/ملاحظة النسخة المجانية بزر ✕: يُحفظ على هذا الجهاز ويرجع بعد أسبوع
const HIDE_DAYS = 7;
const hideKey = (k) => `mc_hide_${k}`;
export function hidden(k) {
  if (state.hiddenNotes?.[k]) return true;
  try { return Number(localStorage.getItem(hideKey(k)) || 0) > Date.now(); } catch { return false; }
}
on({
  'plan-hide': (el) => {
    const k = el.dataset.k;
    state.hiddenNotes = { ...(state.hiddenNotes ?? {}), [k]: true };
    try { localStorage.setItem(hideKey(k), String(Date.now() + Number(el.dataset.days || HIDE_DAYS) * 86400_000)); } catch { /* المتصفح يمنع التخزين: يُخفى لهذه الجلسة فقط */ }
    render();
  },
});
/** زر ✕ لإخفاء شريط أو ملاحظة */
export const hideBtn = (k, days) => `<button class="note-x" data-action="plan-hide" data-k="${k}" ${days ? `data-days="${days}"` : ''} aria-label="إخفاء" title="إخفاء">${icon('x', 'sm')}</button>`;

export function lockedView(feature, { inline = false } = {}) {
  if (PLUS[feature]) {
    const card = `<div class="plan-lock">
    <span class="pl-ic">${icon('spark')}</span>
    <span class="pl-eyebrow">ضمن باقة بلس</span>
    <h2>${PLUS[feature]}</h2>
    <p>«بلس» = كل ميزات الكاملة + رسائل أبو الكوفي لتلفونات زبائنك + المستشار الذكي.</p>
    <ul class="pl-points"><li>${icon('check', 'sm')} ${PLUS.messages}</li><li>${icon('check', 'sm')} ${PLUS.advisor}</li></ul>
    <button class="btn primary lg" data-action="sub-open" data-tier="plus">رقّي لـ«بلس»</button></div>`;
    return inline ? card : `<div class="page">${card}</div>`;
  }
  const name = PAID[feature] ?? 'هذه الميزة';
  const card = `<div class="plan-lock">
    <span class="pl-ic">${icon('lock')}</span>
    <span class="pl-eyebrow">ضمن الاشتراك الكامل</span>
    <h2>${name}</h2>
    <p>أنت على النسخة المجانية: البيع والإيصالات والوردية مجانية دائماً. اشترك وتنفتح ${name} وكل الميزات.</p>
    <ul class="pl-points"><li>${icon('check', 'sm')} بياناتك السابقة محفوظة وترجع كما هي</li><li>${icon('check', 'sm')} كل الميزات بنفس الاشتراك</li></ul>
    <button class="btn primary lg" data-action="sub-open">اشترك الآن</button></div>`;
  return inline ? card : `<div class="page">${card}</div>`;
}
