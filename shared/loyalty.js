// برنامج الولاء: مستويات ترقّي تلقائياً حسب إجمالي صرف الزبون، وكل مستوى يزيد النقاط المكتسبة بنسبة ويعطي خصماً على فاتورته.
// يعمل في الخادم (حساب النقاط عند البيع) وفي المتصفح (عرض مستوى الزبون وما يبقى له للترقية).
import { percentOf } from './money.js';
import { pointsEarned } from './calc.js';

export const BASE_TIER = { id: 'bronze', name: 'برونزي', minSpent: 0, bonusBp: 0, discountBp: 0 };
export const DEFAULT_TIERS = [
  // الميزة يختارها صاحب المقهى لكل مستوى: زيادة نقاط (bonusBp) أو خصم على الفاتورة (discountBp). الافتراضي زيادة نقاط فقط
  { id: 'silver', name: 'فضي', minSpent: 150_000, bonusBp: 2500, discountBp: 0 },
  { id: 'gold', name: 'ذهبي', minSpent: 500_000, bonusBp: 5000, discountBp: 0 },
];
export const DEFAULT_AWAY_DAYS = 30;

/** إعدادات الولاء مكتملة بالقيم الافتراضية (الإعدادات القديمة بلا مستويات تعمل كما هي) */
export function loyaltyOf(settings) {
  const l = settings?.loyalty ?? {};
  return {
    enabled: !!l.enabled, rateBp: l.rateBp ?? 0, welcomePoints: l.welcomePoints ?? 0,
    tiers: Array.isArray(l.tiers) ? l.tiers : DEFAULT_TIERS, awayDays: l.awayDays ?? DEFAULT_AWAY_DAYS,
    birthdayPoints: l.birthdayPoints ?? 0,
    // «مشروب مجاني بالنقاط»: لا يظهر للزبون إلا إذا حدد المقهى الصنف (حجم معيّن، يُستبدل بسعره نقاطاً)
    reward: l.reward?.variantId ? { variantId: l.reward.variantId } : null,
  };
}

/** مستوى الزبون: أعلى مستوى وصل حدّه */
export function tierOf(totalSpent, tiers = DEFAULT_TIERS) {
  let best = BASE_TIER;
  for (const t of tiers) if ((totalSpent ?? 0) >= t.minSpent && t.minSpent >= best.minSpent) best = t;
  return best;
}

/**
 * خصم المستوى على الفاتورة (نسبة من المستوى، بعد خصومات الكاشير وقبل الكوبون). tierId = المستوى الذي طبّقه الجهاز:
 * يُقبل إن كان الزبون وصله فعلاً (لا أعلى من مستواه)، فلا يختلف الإجمالي إن تغيّر صرف الزبون على جهاز آخر.
 */
export function tierDiscountOf(tier) {
  return tier?.discountBp > 0 ? { id: `tier:${tier.id}`, name: `خصم ${tier.name}`, type: 'percent', value: tier.discountBp } : null;
}

/** المستوى التالي وكم باقٍ عليه (null في أعلى مستوى) */
export function nextTier(totalSpent, tiers = DEFAULT_TIERS) {
  const next = [...tiers].sort((a, b) => a.minSpent - b.minSpent).find((t) => t.minSpent > (totalSpent ?? 0));
  return next ? { tier: next, remaining: next.minSpent - (totalSpent ?? 0) } : null;
}

/** نقاط فاتورة: النسبة الأساسية من الصافي، وزيادة المستوى على النقاط (أعداد صحيحة دائماً) */
export function earnPoints(net, loyalty, totalSpent) {
  if (!loyalty?.enabled) return 0;
  const base = pointsEarned(net, loyalty.rateBp);
  const bonus = tierOf(totalSpent, loyalty.tiers).bonusBp;
  return base + (bonus > 0 ? percentOf(base, bonus) : 0);
}

/** عيد ميلاد الزبون (MM-DD) يقع خلال 3 أيام قبل التاريخ أو بعده؟ (date بتوقيت المقهى YYYY-MM-DD) */
export function nearBirthday(birthday, date, days = 3) {
  if (!/^\d{2}-\d{2}$/.test(birthday ?? '') || !/^\d{4}-\d{2}-\d{2}/.test(date ?? '')) return false;
  const y = Number(date.slice(0, 4));
  const day = Date.UTC(y, Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));
  for (const yy of [y - 1, y, y + 1]) {
    const b = Date.UTC(yy, Number(birthday.slice(0, 2)) - 1, Number(birthday.slice(3, 5)));
    if (Math.abs(b - day) <= days * 86400000) return true;
  }
  return false;
}

// ---------------------------------------------------------------- بطاقة الأختام («كل 6 أكواب، السابع مجاناً»)
// كل وحدة من صنف مؤهل (تصنيفات يختارها المقهى، أو كل الأصناف) = ختم. لما يكمل الزبون `need` ختم، الكاشير يطبّق
// «الكوب المجاني» = خصم سعر وحدة واحدة من أرخص سطر مؤهل بالفاتورة (نفس الاختيار بالجهاز والخادم)، والوحدة المجانية لا تُختم.
export const STAMP_LIMITS = { min: 2, max: 20, def: 6 };

export function stampsOf(settings) {
  const s = settings?.loyalty?.stamps ?? {};
  const need = Number.isSafeInteger(s.need) && s.need >= STAMP_LIMITS.min && s.need <= STAMP_LIMITS.max ? s.need : STAMP_LIMITS.def;
  return { enabled: !!s.enabled, need, categoryIds: Array.isArray(s.categoryIds) ? s.categoryIds : [], label: s.label || 'كوب' };
}

export const stampEligible = (cfg, categoryId) => !cfg.categoryIds.length || cfg.categoryIds.includes(categoryId);

/** سطر الكوب المجاني: أرخص سطر مؤهل بسعر > 0 (الأول عند التساوي)، أو -1. lines = [{categoryId, unitPrice, qty}] */
export function stampFreeLine(lines, cfg) {
  let best = -1;
  lines.forEach((l, i) => {
    if (l.unitPrice > 0 && stampEligible(cfg, l.categoryId) && (best < 0 || l.unitPrice < lines[best].unitPrice)) best = i;
  });
  return best;
}

/** الأختام المكتسبة من فاتورة: الوحدات المؤهلة ناقص الوحدة المجانية إن استُبدلت */
export function stampsEarned(lines, cfg, redeemed = false) {
  const units = lines.reduce((a, l) => a + (stampEligible(cfg, l.categoryId) ? l.qty : 0), 0);
  return Math.max(0, units - (redeemed ? 1 : 0));
}

export const stampDiscount = (unitPrice, cfg) => ({ id: 'stamp', name: `${cfg?.label ?? 'كوب'} مجاني · بطاقة الأختام`, type: 'amount', value: unitPrice });
