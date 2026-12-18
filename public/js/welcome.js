// ترحيب المنيو (طلب المالك 2026-12-18): أول فتحة تطلع شاشة البيانات والإشعارات، وإذا الزبون أجّلها ترجع بشكل ثاني وبوقت ثاني.
// القرار هنا بلا واجهة حتى ينفحص لوحده (tests/welcome.test.mjs).
const MIN = 60_000;
const DAY = 86_400_000;

/**
 * شنو يطلع هسه؟ rec = {n عدد المرات, at آخر مرة}، need = {data, push} الناقص.
 * «sheet» أول فتحة ← «float» بطاقة صغيرة من ينتظر طلبه أو بعد 10 دقايق ← «gift» بطاقة العضوية ثاني يوم ← كل أسبوع بالتناوب.
 */
export function nextWelcome(rec, { now, need, waiting = false, busy = false }) {
  if (busy || (!need.data && !need.push)) return null;
  const n = rec?.n ?? 0;
  if (n === 0) return 'sheet';
  const since = now - (rec.at ?? 0);
  if (n === 1) return (waiting && since > 15_000) || since >= 10 * MIN ? 'float' : null;
  if (n === 2) return since >= DAY ? 'gift' : null;
  return since >= 7 * DAY ? (n % 2 ? 'float' : 'gift') : null;
}

const key = (shop) => `mc_wl_${shop}`;
const mem = {};
export function readWelcome(shop) { try { return JSON.parse(localStorage.getItem(key(shop)) ?? 'null') ?? mem[shop] ?? null; } catch { return mem[shop] ?? null; } }
/** تُحسب لحظة ظهورها: تحديث الصفحة ما يرجّع نفس الشاشة */
export function markWelcome(shop, now) {
  const rec = { n: (readWelcome(shop)?.n ?? 0) + 1, at: now };
  mem[shop] = rec;
  try { localStorage.setItem(key(shop), JSON.stringify(rec)); } catch { /* التخزين ممنوع: يبقى لهاي الجلسة */ }
}

/** رقم الموبايل كما يقبله الخادم (أرقام عربية ومسافات مسموحة)، أو null */
export function cleanPhone(v) {
  const s = String(v ?? '').replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).replace(/[\s-]/g, '');
  return /^\+?[0-9]{7,15}$/.test(s) ? s : null;
}
