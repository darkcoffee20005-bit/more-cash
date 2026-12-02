// النسخة المجانية (الأساسية) والاشتراك الكامل (قرار المالك 2026-11-30).
//
// كل مقهى جديد: أول 30 يوماً بكل الميزات، ثم يبقى مجانياً بالنسخة الأساسية إن لم يشترك:
// البيع والإيصالات والوردية والتحضير والتذاكر على أي عدد من الأجهزة، حتى 30 صنفاً للبيع، والتقرير اليومي وسجل آخر 30 يوماً.
// الاشتراك يفتح: المخزون والوصفات والمشتريات، المصروفات وصافي الربح، الموارد البشرية، الولاء، الطلب من الطاولة،
// الفروع، التقارير المتقدمة، وقراءة الصور. لا يُحذف شيء عند النزول للأساسي: البيانات تبقى وتنفتح بالاشتراك.
import { AppError } from './core.js';
import { groupMenu } from '../../shared/menu-import.js';
import { BASIC, PAID, TRIAL_DAYS } from '../../shared/plans.js';

export { BASIC, PAID, TRIAL_DAYS };

const upgrade = (feature) => new AppError(402, 'PLAN_UPGRADE', feature);

const BLOCKED = [
  [/^\/api\/admin\/inventory(\/|$)/, 'inventory'],
  [/^\/api\/admin\/expenses(\/|$)/, 'expenses'],
  [/^\/api\/hr(\/|$)/, 'hr'],
  [/^\/api\/admin\/qr-links(\/|$)/, 'qr'],
  [/^\/api\/pos\/qr(\/|-blocks|$)/, 'qr'],
  [/^\/api\/admin\/menu\/scan$/, 'scan'],
  [/^\/api\/account\/branches\/report$/, 'branches'],
  [/^\/api\/admin\/coupons(\/|$)/, 'loyalty'],
  [/^\/api\/pos\/coupon$/, 'loyalty'],
];

/** فحص طلب مقهى على النسخة الأساسية (قبل وصوله لخدمات المقهى). قد يعدّل body (الإعدادات) */
export async function basicGate({ db, tenantId, req }) {
  const { method, path } = req;
  for (const [re, feature] of BLOCKED) if (re.test(path)) throw upgrade(feature);
  if (method === 'POST' && path === '/api/account/branches') throw upgrade('branches');
  // شحن المحفظة ضمن الاشتراك؛ الصرف من رصيد موجود يبقى متاحاً (فلوس الزبون)
  if (method === 'POST' && /^\/api\/customers\/[^/]+\/wallet$/.test(path)) throw upgrade('loyalty');

  const body = req.body ?? {};
  if (method === 'POST' && path === '/api/admin/items') {
    if (body.forSale === false) throw upgrade('inventory'); // المكونات جزء من المخزون
    const vs = Array.isArray(body.variants) ? body.variants : [];
    // صنف عليه وصفة أو تتبع مخزون من أيام الاشتراك يبقى قابلاً للتعديل (السعر، الاسم) ما دامت الوصفة كما هي
    const stored = body.id && typeof body.id === 'string' ? new Map((await db.collection('variants').find({ tenantId, itemId: body.id }).toArray()).map((v) => [v._id, v])) : new Map();
    const same = (v) => {
      const old = v?.id ? stored.get(v.id) : null;
      return old && JSON.stringify((v.recipe ?? []).map((r) => [r.variantId, Number(r.qty)])) === JSON.stringify((old.recipe ?? []).map((r) => [r.variantId, Number(r.qty)])) && !!v.trackStock === !!old.trackStock;
    };
    if (vs.some((v) => !same(v) && ((Array.isArray(v?.recipe) && v.recipe.length) || v?.trackStock === true || Number(v?.initialStock) > 0))) throw upgrade('inventory');
    if (!body.id && (await saleItems(db, tenantId)) >= BASIC.items) throw new AppError(402, 'PLAN_LIMIT_ITEMS', String(BASIC.items));
  }
  if (method === 'POST' && path === '/api/admin/menu/import' && Array.isArray(body.rows)) {
    const names = new Set((await db.collection('items').find({ tenantId }).project({ name: 1 }).toArray()).map((i) => String(i.name).trim().toLowerCase()));
    const fresh = groupMenu(body.rows.filter((r) => r && typeof r.name === 'string')).filter((i) => !names.has(i.name.trim().toLowerCase())).length;
    if (fresh && (await saleItems(db, tenantId)) + fresh > BASIC.items) throw new AppError(402, 'PLAN_LIMIT_ITEMS', String(BASIC.items));
  }
  // الإعدادات: الولاء والطلب من الطاولة يبقيان كما هما محفوظين (لا يُفعَّلان ولا يُطفآن من الأساسي)
  if (method === 'PUT' && path === '/api/admin/settings' && (body.loyalty || body.features)) {
    const cur = await db.collection('settings').findOne({ _id: `${tenantId}:store` }, { projection: { loyalty: 1, features: 1 } });
    if (body.loyalty && typeof body.loyalty === 'object') body.loyalty = { ...body.loyalty, enabled: !!cur?.loyalty?.enabled };
    if (body.features && typeof body.features === 'object') body.features = { ...body.features, qr: !!cur?.features?.qr };
  }
}

async function saleItems(db, tenantId) {
  return db.collection('items').countDocuments({ tenantId, forSale: { $ne: false }, active: { $ne: false } });
}
