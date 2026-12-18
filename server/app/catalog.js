// الكتالوج: التصنيفات، الأصناف وأحجامها (variants)، الإضافات، الخصومات.
// الحذف منطقي (active:false) حتى تبقى الإيصالات القديمة والتقارير سليمة.
import { costOf, parseMilli } from '../../shared/calc.js';
import { MAX_MENU_ROWS, groupMenu } from '../../shared/menu-import.js';
import { AppError, COLORS, audit, bad, conflict, id as checkId, int, isDup, notFound, oneOf, out, requirePerm, str } from './core.js';

const MAX_VARIANTS = 8;

/** إيموجي الصنف (اختياري): رمز واحد قصير، وإلا null فتختار الواجهة تلقائياً حسب الاسم والتصنيف */
function emojiOf(value) {
  const e = str(value, { field: 'emoji', max: 16, optional: true });
  if (e === null) return null;
  if (!/\p{Extended_Pictographic}/u.test(e) || /[\p{L}\p{N}<>&"']/u.test(e.replace(/[\u{1F1E6}-\u{1F1FF}]/gu, ''))) throw bad('INVALID_TEXT', 'emoji');
  return e;
}

export function createCatalog(ctx) {
  const { db, now, newId } = ctx;
  const C = (n) => db.collection(n);

  async function guardDup(fn, code = 'NAME_IN_USE') {
    try { return await fn(); } catch (e) { if (isDup(e)) throw conflict(code); throw e; }
  }

  // ---------------------------------------------------------------- خريطة الطاولات
  // لوحة افتراضية 1000×600 وحدة؛ كل عنصر طاولة (تُختار للتذكرة) أو منطقة (بار، مدخل…) للتوضيح فقط
  async function saveFloor(actor, input = {}) {
    requirePerm(actor, 'admin.catalog');
    if (!Array.isArray(input.tables) || input.tables.length > 100) throw bad('INVALID_LIST', 'tables');
    const ids = new Set();
    const names = new Set();
    const tables = input.tables.map((t) => {
      if (!t || typeof t !== 'object') throw bad('INVALID_LIST', 'tables');
      const kind = oneOf(t.kind ?? 'table', ['table', 'zone'], 'kind');
      const w = int(t.w, { field: 'w', min: 30, max: 600 });
      const h = int(t.h, { field: 'h', min: 30, max: 600 });
      const el = {
        id: checkId(t.id, 'tables.id'), kind, name: str(t.name, { field: 'name', min: 1, max: 20 }),
        shape: oneOf(t.shape ?? 'rect', ['rect', 'round'], 'shape'),
        x: int(t.x, { field: 'x', min: 0, max: 1000 - w }), y: int(t.y, { field: 'y', min: 0, max: 600 - h }), w, h,
        seats: kind === 'table' ? int(t.seats ?? 0, { field: 'seats', min: 0, max: 40 }) : 0,
      };
      if (ids.has(el.id)) throw bad('DUPLICATE_ID', 'tables.id');
      ids.add(el.id);
      if (kind === 'table') { if (names.has(el.name)) throw conflict('NAME_IN_USE', el.name); names.add(el.name); }
      return el;
    });
    const floor = { tables, updatedAt: now() };
    await db.collection('settings').updateOne({ _id: 'store' }, { $set: { floor } });
    await audit({ ...ctx, actor }, 'settings.floor', { tables: tables.filter((t) => t.kind === 'table').length });
    return floor;
  }

  // ---------------------------------------------------------------- التصنيفات
  async function saveCategory(actor, input = {}) {
    requirePerm(actor, 'admin.catalog');
    const doc = {
      name: str(input.name, { field: 'name', min: 1, max: 40 }),
      color: oneOf(input.color ?? 'olive', COLORS, 'color'),
      sort: int(input.sort ?? 0, { field: 'sort', max: 9999 }),
      active: input.active !== false,
      updatedAt: now(),
    };
    return guardDup(async () => {
      if (input.id) {
        const r = await C('categories').updateOne({ _id: checkId(input.id) }, { $set: doc });
        if (!r.matchedCount) throw notFound();
        return out(await C('categories').findOne({ _id: input.id }));
      }
      const created = { _id: newId(), ...doc, createdAt: now() };
      await C('categories').insertOne(created);
      return out(created);
    });
  }

  async function listCategories() {
    return (await C('categories').find({}).sort({ sort: 1, name: 1 }).toArray()).map((c) => out(c));
  }

  // ---------------------------------------------------------------- الإضافات
  async function saveModifier(actor, input = {}) {
    requirePerm(actor, 'admin.catalog');
    if (!Array.isArray(input.options) || input.options.length === 0 || input.options.length > 20) throw bad('INVALID_LIST', 'options');
    const options = input.options.map((o) => ({
      id: o.id ? checkId(o.id, 'options.id') : newId(),
      name: str(o.name, { field: 'options.name', min: 1, max: 30 }),
      price: int(o.price ?? 0, { field: 'options.price', max: 1_000_000 }),
    }));
    const doc = {
      name: str(input.name, { field: 'name', min: 1, max: 40 }),
      selection: oneOf(input.selection ?? 'single', ['single', 'multi'], 'selection'),
      required: input.required === true,
      options,
      active: input.active !== false,
      updatedAt: now(),
    };
    return guardDup(async () => {
      if (input.id) {
        const r = await C('modifiers').updateOne({ _id: checkId(input.id) }, { $set: doc });
        if (!r.matchedCount) throw notFound();
        return out(await C('modifiers').findOne({ _id: input.id }));
      }
      const created = { _id: newId(), ...doc, createdAt: now() };
      await C('modifiers').insertOne(created);
      return out(created);
    });
  }

  async function listModifiers() {
    return (await C('modifiers').find({}).sort({ name: 1 }).toArray()).map((m) => out(m));
  }

  // ---------------------------------------------------------------- الخصومات
  async function saveDiscount(actor, input = {}) {
    requirePerm(actor, 'admin.catalog');
    const type = oneOf(input.type, ['percent', 'amount'], 'type');
    const value = type === 'percent' ? int(input.value, { field: 'value', min: 1, max: 10000 }) : int(input.value, { field: 'value', min: 1, max: 10_000_000 });
    const doc = { name: str(input.name, { field: 'name', min: 1, max: 40 }), type, value, restricted: input.restricted === true, active: input.active !== false, updatedAt: now() };
    return guardDup(async () => {
      if (input.id) {
        const r = await C('discounts').updateOne({ _id: checkId(input.id) }, { $set: doc });
        if (!r.matchedCount) throw notFound();
        await audit({ ...ctx, actor }, 'discount.update', { discountId: input.id, type, value });
        return out(await C('discounts').findOne({ _id: input.id }));
      }
      const created = { _id: newId(), ...doc, createdAt: now() };
      await C('discounts').insertOne(created);
      return out(created);
    });
  }

  async function listDiscounts() {
    return (await C('discounts').find({}).sort({ name: 1 }).toArray()).map((d) => out(d));
  }

  // ---------------------------------------------------------------- الأصناف والأحجام
  async function validateRecipe(recipe, selfIds) {
    if (!Array.isArray(recipe)) return [];
    if (recipe.length > 12) throw bad('INVALID_LIST', 'recipe');
    const outList = [];
    for (const r of recipe) {
      const vid = checkId(r.variantId, 'recipe.variantId');
      if (selfIds.includes(vid)) throw bad('RECIPE_SELF');
      const v = await C('variants').findOne({ _id: vid });
      if (!v || !v.trackStock) throw bad('RECIPE_COMPONENT_INVALID', vid);
      if (v.recipe?.length) throw bad('RECIPE_NESTED');
      outList.push({ variantId: vid, qty: int(r.qty, { field: 'recipe.qty', min: 1, max: 100000 }) });
    }
    return outList;
  }

  async function saveItem(actor, input = {}) {
    requirePerm(actor, 'admin.catalog');
    const forSale = input.forSale !== false;
    const categoryId = input.categoryId ? checkId(input.categoryId, 'categoryId') : null;
    if (categoryId && !(await C('categories').findOne({ _id: categoryId }))) throw bad('UNKNOWN_CATEGORY');
    const modifierIds = Array.isArray(input.modifierIds) ? [...new Set(input.modifierIds.map((m) => checkId(m, 'modifierIds')))] : [];
    if (modifierIds.length && (await C('modifiers').countDocuments({ _id: { $in: modifierIds } })) !== modifierIds.length) throw bad('UNKNOWN_MODIFIER');
    if (!Array.isArray(input.variants) || input.variants.length === 0 || input.variants.length > MAX_VARIANTS) throw bad('INVALID_LIST', 'variants');

    const item = {
      name: str(input.name, { field: 'name', min: 1, max: 50 }),
      categoryId,
      color: oneOf(input.color ?? 'olive', COLORS, 'color'),
      emoji: forSale ? emojiOf(input.emoji) : null,
      forSale,
      unit: forSale ? null : str(input.unit, { field: 'unit', min: 1, max: 10 }),
      modifierIds: forSale ? modifierIds : [],
      active: input.active !== false,
      sort: int(input.sort ?? 0, { field: 'sort', max: 9999 }),
      updatedAt: now(),
    };

    const itemId = input.id ? checkId(input.id) : newId();
    const existingVariants = input.id ? await C('variants').find({ itemId }).toArray() : [];
    const keepIds = input.variants.filter((v) => v.id).map((v) => checkId(v.id, 'variants.id'));
    if (keepIds.some((vid) => !existingVariants.some((e) => e._id === vid))) throw bad('UNKNOWN_VARIANT');

    const variants = [];
    for (const [i, v] of input.variants.entries()) {
      const recipe = forSale ? await validateRecipe(v.recipe, keepIds) : [];
      // حجم موجود بلا كلفة مرسلة = تبقى كلفته كما هي (متوسط الاستلام)؛ نموذج قديم مفتوح لا يرجّعها لقيمة سابقة
      const prev = v.id ? existingVariants.find((e) => e._id === v.id) : null;
      const costMilli = v.cost !== undefined ? parseMilli(v.cost) : v.costMilli !== undefined ? int(v.costMilli, { field: 'costMilli' }) : (prev?.costMilli ?? 0);
      variants.push({
        _id: v.id ?? newId(),
        itemId,
        name: input.variants.length === 1 ? str(v.name ?? '', { field: 'variants.name', max: 30 }) : str(v.name, { field: 'variants.name', min: 1, max: 30 }),
        price: forSale ? int(v.price, { field: 'variants.price', max: 100_000_000 }) : 0,
        sku: str(v.sku, { field: 'variants.sku', max: 30, optional: true }),
        costMilli: recipe.length ? 0 : costMilli,
        trackStock: !forSale || (recipe.length === 0 && v.trackStock === true),
        lowStock: int(v.lowStock ?? 0, { field: 'variants.lowStock' }),
        recipe,
        sort: i,
        active: true,
        initialStock: v.id ? undefined : int(v.initialStock ?? 0, { field: 'variants.initialStock' }),
      });
    }
    if (new Set(variants.map((v) => v.name)).size !== variants.length) throw bad('DUPLICATE_VARIANT_NAME');

    return guardDup(async () => {
      if (input.id) {
        const r = await C('items').updateOne({ _id: itemId }, { $set: item });
        if (!r.matchedCount) throw notFound();
      } else {
        await C('items').insertOne({ _id: itemId, ...item, createdAt: now() });
      }
      for (const v of variants) {
        const { initialStock, _id, ...fields } = v;
        if (existingVariants.some((e) => e._id === _id)) {
          await C('variants').updateOne({ _id }, { $set: fields });
        } else {
          await C('variants').insertOne({ _id, ...fields, stock: 0 });
          if (initialStock) {
            await ctx.inventory.applyMove({ key: `initial:${_id}`, variantId: _id, delta: initialStock, reason: 'initial', refId: itemId, by: actor, unitCostMilli: fields.costMilli ?? 0 });
          }
        }
      }
      // الأحجام المحذوفة تُعطَّل ولا تُحذف
      const removed = existingVariants.filter((e) => !variants.some((v) => v._id === e._id)).map((e) => e._id);
      if (removed.length) await C('variants').updateMany({ _id: { $in: removed } }, { $set: { active: false } });
      // رصيد يطلع من المخزون بلا رجعة (حجم محذوف، أو صنف انشال عنه تتبع المخزون): يُسجَّل هدراً بتكلفته حتى ما تختفي قيمته بلا أثر
      for (const e of existingVariants) {
        const now2 = variants.find((v) => v._id === e._id);
        const gone = !now2 ? 'حذف الحجم' : e.trackStock && !now2.trackStock ? 'إيقاف تتبع المخزون' : null;
        if (gone && e.trackStock && e.stock > 0) {
          await ctx.inventory.applyMove({ key: `untrack:${e._id}:${e.stock}:${now().getTime()}`, variantId: e._id, delta: -e.stock, reason: 'loss', by: actor, note: gone, value: -costOf(e.stock, e.costMilli ?? 0) });
        }
      }
      // تغيير كلفة مادة/صنف متتبع يدوياً يغيّر قيمة المخزون: يُسجَّل
      const costChanges = variants.map((v) => {
        const old = existingVariants.find((e) => e._id === v._id);
        return old && old.trackStock && (old.costMilli ?? 0) !== v.costMilli ? { variantId: v._id, variant: v.name, from: old.costMilli ?? 0, to: v.costMilli } : null;
      }).filter(Boolean);
      if (costChanges.length) await audit({ ...ctx, actor }, 'inventory.cost', { name: item.name, costChanges });
      // سجل العمليات: الأصناف الجديدة وتغييرات الأسعار (أكثر ما يهم المالك مراقبته)
      const priceChanges = variants.map((v) => {
        const old = existingVariants.find((e) => e._id === v._id);
        return old && old.price !== v.price ? { variant: v.name, from: old.price, to: v.price } : null;
      }).filter(Boolean);
      if (!input.id) await audit({ ...ctx, actor }, 'item.create', { name: item.name });
      else if (priceChanges.length || removed.length) await audit({ ...ctx, actor }, 'item.update', { name: item.name, priceChanges, removedSizes: removed.length });
      return getItem(itemId);
    }, 'NAME_OR_SKU_IN_USE');
  }

  // ---------------------------------------------------------------- استيراد منيو جاهز
  /**
   * أسطر {category, name, size, price, cost} (من لصق إكسل/نص أو قراءة صورة المنيو، بعد مراجعة المستخدم)
   * → تصنيفات وأصناف بأحجامها. الصنف الموجود بنفس الاسم يُترك كما هو (لا يُكرَّر ولا تتغير أسعاره).
   * clientId: إعادة الإرسال ترجع نفس النتيجة.
   */
  async function importMenu(actor, input = {}) {
    requirePerm(actor, 'admin.catalog');
    const clientId = checkId(input.clientId, 'clientId');
    const done = await C('menu_imports').findOne({ clientId });
    if (done) return done.result;
    if (!Array.isArray(input.rows) || !input.rows.length || input.rows.length > MAX_MENU_ROWS) throw bad('INVALID_LIST', 'rows');
    const rows = input.rows.map((r, i) => ({
      category: str(r?.category ?? null, { field: `rows.${i + 1}.category`, max: 40, optional: true }),
      name: str(r?.name, { field: `rows.${i + 1}.name`, min: 1, max: 50 }),
      size: str(r?.size ?? '', { field: `rows.${i + 1}.size`, max: 30 }),
      price: int(r?.price, { field: `rows.${i + 1}.price`, max: 100_000_000 }),
      cost: r?.cost === null || r?.cost === undefined || r?.cost === '' ? null : int(r.cost, { field: `rows.${i + 1}.cost`, max: 100_000_000 }),
    }));
    const items = groupMenu(rows);
    if (items.some((it) => it.variants.length > MAX_VARIANTS)) throw bad('TOO_MANY_SIZES', items.find((it) => it.variants.length > MAX_VARIANTS).name);

    const norm = (x) => String(x ?? '').trim().toLowerCase();
    const cats = await C('categories').find({}).toArray();
    const catByName = new Map(cats.filter((c) => c.active !== false).map((c) => [norm(c.name), c]));
    const existing = new Set((await C('items').find({ active: { $ne: false } }).project({ name: 1 }).toArray()).map((i) => norm(i.name)));
    let sort = cats.reduce((m, c) => Math.max(m, c.sort ?? 0), 0);
    const palette = COLORS.filter((c) => c !== 'gray');
    const result = { categoriesCreated: 0, itemsCreated: 0, skipped: [] };
    for (const it of items) {
      if (existing.has(norm(it.name))) { result.skipped.push(it.name); continue; }
      let cat = it.category ? catByName.get(norm(it.category)) : null;
      if (it.category && !cat) {
        cat = await saveCategory(actor, { name: it.category, color: palette[catByName.size % palette.length] ?? 'olive', sort: ++sort });
        cat = { _id: cat.id, ...cat };
        catByName.set(norm(it.category), cat);
        result.categoriesCreated += 1;
      }
      try {
        await saveItem(actor, { name: it.name, categoryId: cat?._id ?? null, color: cat?.color ?? 'olive',
          variants: it.variants.map((v) => ({ name: v.name, price: v.price, costMilli: v.cost ? v.cost * 1000 : 0 })) });
        existing.add(norm(it.name));
        result.itemsCreated += 1;
      } catch (e) {
        if (e instanceof AppError && e.code === 'NAME_OR_SKU_IN_USE') { result.skipped.push(it.name); continue; }
        throw e;
      }
    }
    await audit({ ...ctx, actor }, 'menu.import', { items: result.itemsCreated, categories: result.categoriesCreated, skipped: result.skipped.length });
    try { await C('menu_imports').insertOne({ _id: newId(), clientId, result, at: now(), by: actor.name }); } catch (e) { if (!isDup(e)) throw e; }
    return result;
  }

  /** قراءة صورة منيو مطبوع: تُعاد الأسطر للمراجعة فقط، لا يُكتب شيء هنا */
  async function scanMenu(actor, input = {}) {
    requirePerm(actor, 'admin.catalog');
    if (!ctx.readMenu) throw new AppError(503, 'SCAN_NOT_CONFIGURED');
    const mediaType = oneOf(input.mediaType, ['image/jpeg', 'image/png', 'image/webp'], 'mediaType');
    if (typeof input.image !== 'string' || input.image.length < 100 || input.image.length > 4_500_000 || !/^[A-Za-z0-9+/=]+$/.test(input.image)) throw bad('INVALID_IMAGE');
    let r;
    try { r = await ctx.readMenu({ image: input.image, mediaType }); } catch (e) {
      ctx.log?.error?.(e);
      throw new AppError(502, 'SCAN_FAILED');
    }
    const ok = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
    const rows = (Array.isArray(r?.rows) ? r.rows : []).slice(0, MAX_MENU_ROWS).filter((x) => x && typeof x.name === 'string' && x.name.trim() && ok(x.price))
      .map((x) => ({ category: x.category ? String(x.category).trim().slice(0, 40) : null, name: x.name.trim().slice(0, 50), size: x.size ? String(x.size).trim().slice(0, 30) : '', price: Math.round(x.price), cost: null }));
    return { rows };
  }

  async function getItem(itemId) {
    const item = await C('items').findOne({ _id: checkId(itemId) });
    if (!item) throw notFound();
    const variants = await C('variants').find({ itemId: item._id, active: true }).sort({ sort: 1 }).toArray();
    return { ...out(item), variants: variants.map((v) => out(v)) };
  }

  async function listItems({ includeInactive = false } = {}) {
    const items = await C('items').find(includeInactive ? {} : { active: true }).sort({ forSale: -1, sort: 1, name: 1 }).toArray();
    const variants = await C('variants').find({ active: true }).sort({ sort: 1 }).toArray();
    const byItem = new Map();
    for (const v of variants) {
      if (!byItem.has(v.itemId)) byItem.set(v.itemId, []);
      byItem.get(v.itemId).push(out(v));
    }
    return items.map((i) => ({ ...out(i), variants: byItem.get(i._id) ?? [] }));
  }

  async function archive(actor, collection, docId) {
    requirePerm(actor, 'admin.catalog');
    const r = await C(collection).updateOne({ _id: checkId(docId) }, { $set: { active: false, updatedAt: now() } });
    if (!r.matchedCount) throw notFound();
    await audit({ ...ctx, actor }, `${collection}.archive`, { id: docId });
    return { ok: true };
  }

  /** كل ما تحتاجه شاشة الكاشير في طلب واحد */
  async function posCatalog() {
    const [categories, items, modifiers, discounts] = await Promise.all([
      C('categories').find({ active: { $ne: false } }).sort({ sort: 1, name: 1 }).toArray(),
      listItems(),
      C('modifiers').find({ active: { $ne: false } }).toArray(),
      C('discounts').find({ active: true }).sort({ name: 1 }).toArray(),
    ]);
    const stockOf = new Map();
    for (const it of items) for (const v of it.variants) stockOf.set(v.id, v);
    const forSale = items.filter((i) => i.forSale && i.variants.length).map((i) => ({
      ...i,
      variants: i.variants.map((v) => {
        // متوفر = المخزون كافٍ لقطعة واحدة على الأقل (من الصنف نفسه أو من مكونات وصفته)
        let available = null;
        // النسخة الأساسية: المخزون مقفل (لا استلام)، فلا يتوقف البيع عليه؛ يُخصم المتوفر فقط
        if (ctx.plan === 'basic') return { id: v.id, name: v.name, price: v.price, sku: v.sku, available };
        if (v.trackStock) available = v.stock;
        else if (v.recipe.length) available = Math.min(...v.recipe.map((r) => Math.floor((stockOf.get(r.variantId)?.stock ?? 0) / r.qty)));
        return { id: v.id, name: v.name, price: v.price, sku: v.sku, available };
      }),
    }));
    // تنبيه المخزون المنخفض يظهر على شاشة البيع لكل الموظفين (أسماء وكميات فقط، بلا تكاليف)
    const lowStock = ctx.plan === 'basic' ? [] : items.flatMap((i) => i.variants.filter((v) => v.trackStock && v.stock <= v.lowStock).map((v) => ({
      variantId: v.id, name: v.name ? `${i.name} — ${v.name}` : i.name, stock: v.stock, unit: i.unit ?? 'قطعة', out: v.stock <= 0,
    }))).sort((a, b) => Number(b.out) - Number(a.out) || a.stock - b.stock);
    return {
      categories: categories.map((c) => out(c)),
      items: forSale,
      lowStock,
      modifiers: modifiers.map((m) => out(m)),
      discounts: discounts.map((d) => out(d)),
    };
  }

  // ---------------------------------------------------------------- صور الأصناف
  // صورة مصغّرة واحدة لكل صنف (يصغّرها المتصفح قبل الرفع) في مجموعة منفصلة، كي لا تثقل قائمة البيع
  // التي تُجلب بعد كل بيع. الصنف يحمل imageV فقط، والصور تُجلب مرة وتُحفظ على الجهاز حتى يتغير الإصدار.
  const MAX_IMAGE = 120_000; // base64 ≈ 90 كيلوبايت
  async function setImage(actor, itemId, input = {}) {
    requirePerm(actor, 'admin.catalog');
    const id = checkId(itemId);
    const item = await C('items').findOne({ _id: id });
    if (!item) throw notFound();
    const mediaType = oneOf(input.mediaType ?? 'image/jpeg', ['image/jpeg', 'image/png', 'image/webp'], 'mediaType');
    if (typeof input.image !== 'string' || input.image.length < 100 || input.image.length > MAX_IMAGE || !/^[A-Za-z0-9+/=]+$/.test(input.image)) throw bad('INVALID_IMAGE');
    const v = newId().slice(0, 8);
    await C('item_images').updateOne({ _id: id }, { $set: { data: input.image, mediaType, v, updatedAt: now() } }, { upsert: true });
    await C('items').updateOne({ _id: id }, { $set: { imageV: v } });
    return { id, imageV: v };
  }

  async function removeImage(actor, itemId) {
    requirePerm(actor, 'admin.catalog');
    const id = checkId(itemId);
    await C('item_images').deleteOne({ _id: id });
    await C('items').updateOne({ _id: id }, { $unset: { imageV: '' } });
    return { id, imageV: null };
  }

  /** كل صور الأصناف الفعالة: { itemId: { v, src } } */
  async function images() {
    const rows = await C('item_images').find({}).toArray();
    return Object.fromEntries(rows.map((r) => [r._id, { v: r.v, src: `data:${r.mediaType};base64,${r.data}` }]));
  }

  return { saveCategory, listCategories, saveModifier, listModifiers, saveDiscount, listDiscounts, saveItem, importMenu, scanMenu, getItem, listItems, archive, posCatalog, setImage, removeImage, images, saveFloor };
}
