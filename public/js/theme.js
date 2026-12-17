// الوضع النهاري هو الافتراضي (قرار المالك 2026-12-17 مع اعتماد التصميم الجديد؛ كان الليلي من 2026-12-04)، والليلي من زر القمر ويُحفظ على الجهاز (localStorage).
// صفحات الزبون (طلب الطاولة #/q والبيجر #/p وبطاقتي #/c) فاتحة دائماً: تنفتح على تلفون الزبون وبهوية المقهى.
const KEY = 'mc_theme';
const PUBLIC = new Set(['q', 'p', 'c']);

export function userTheme() {
  try { return localStorage.getItem(KEY) === 'dark' ? 'dark' : 'light'; } catch { return 'light'; }
}

export function setUserTheme(t) {
  try { localStorage.setItem(KEY, t === 'light' ? 'light' : 'dark'); } catch { /* التخزين ممنوع: يبقى لهذه الجلسة فقط */ }
  memo = t;
}

let memo = null;
/** يُستدعى مع كل رسم: يطبّق الوضع حسب الصفحة (صفحات الزبون فاتحة) */
export function applyTheme(route) {
  if (typeof document === 'undefined') return;
  const want = PUBLIC.has(route) ? 'light' : memo ?? (memo = userTheme());
  const root = document.documentElement;
  if (want === 'dark') { if (root.dataset.theme !== 'dark') root.dataset.theme = 'dark'; } else if (root.dataset.theme) delete root.dataset.theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = want === 'dark' ? '#051c1c' : '#073c3c';
}

export const isDark = () => (memo ?? (memo = userTheme())) === 'dark';
