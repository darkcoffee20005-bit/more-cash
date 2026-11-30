// النسخة المجانية في الواجهة: ما المقفل، وصفحة «ضمن الاشتراك الكامل» بدل الأخطاء. القفل الحقيقي في الخادم (server/app/plans.js).
import { PAID } from '../../shared/plans.js';
import { icon } from './icons.js';
import { state } from './ui.js';

export const isBasic = () => state.shop?.subscription?.plan === 'basic';
export const locked = (feature) => !!feature && isBasic();
export const lockTag = (feature) => (locked(feature) ? `<span class="plan-tag" title="ضمن الاشتراك الكامل">${icon('lock', 'sm')}</span>` : '');

export function lockedView(feature, { inline = false } = {}) {
  const name = PAID[feature] ?? 'هذه الميزة';
  const card = `<div class="card pad plan-lock">${icon('lock')}<h2>${name}: ضمن الاشتراك الكامل</h2>
    <p>أنت على النسخة المجانية: البيع والإيصالات والوردية مجانية دائماً. اشترك وتنفتح ${name} وكل الميزات، وبياناتك السابقة ترجع كما هي.</p>
    <button class="btn primary lg" data-action="sub-open">${icon('check', 'sm')} اشترك الآن</button></div>`;
  return inline ? card : `<div class="page">${card}</div>`;
}
