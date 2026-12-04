// علامة مور كاش (2026-12): حرف الميم بالخط الكوفي المربع + نقطة بيضاء كعملة.
// مربع بترولي #0b4a4a، ميم ليموني #b4c83d، والنقطة بيضاء. على الخلفيات البترولية تُقلب الألوان (--mark-tile/--mark-letter في app.css).
import { blobUrl } from './blob-url.js';

const MEEM = 'M120 80H280V240H160V320H40V280H120Z M160 120H240V200H160Z';

export function mark(cls = 'mark') {
  return `<svg class="${cls}" viewBox="0 0 400 400" aria-hidden="true" focusable="false"><rect width="400" height="400" rx="112" style="fill:var(--mark-tile,#0b4a4a)"/><path style="fill:var(--mark-letter,#b4c83d)" fill-rule="evenodd" d="${MEEM}"/><rect x="320" y="280" width="40" height="40" fill="#fff"/></svg>`;
}

export const wordmark = (href = '#/') => `<a class="wordmark" href="${href}" aria-label="مور كاش — الرئيسية">${mark()}<span>مور كاش</span></a>`;

/** شعار المقهى (إن رفعه المالك من الإعدادات): صورة data: موثّقة من الخادم، وإلا fallback (شعار مور كاش مثلاً أو لا شيء) */
export function shopLogo(src, cls = 'shop-logo', fallback = '') {
  if (typeof src !== 'string' || !src.startsWith('data:image/')) return fallback;
  return `<img class="${cls}" src="${blobUrl('logo', `${src.length}:${src.slice(-48)}`, src).replace(/"/g, '')}" alt="">`;
}
