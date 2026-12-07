// «اطلب من الطاولة» بجانب المقهى: قائمة الزبون، استلام طلبه، وقرار الكاشير (قبول/رفض/حظر).
// الزبون بلا حساب ولا جلسة: تتحقق طبقة المنصة من رمز الطاولة ومن أن جهازه على شبكة المقهى قبل الوصول هنا.
// الطلب المقبول يدخل تذكرة الطاولة (أسطره معلّمة «بالمطبخ» sentQty) ويظهر في شاشة التحضير فوراً،
// فإذا دفع الزبون لاحقاً لا يتكرر على شاشة التحضير.
import { unitPrice } from '../../shared/calc.js';
import { latinDigits as latin } from '../../shared/menu-import.js';
import { AppError, audit, bad, conflict, getSettings, id as checkId, int, isDup, nextSeq, notFound, out, requirePerm, str } from './core.js';

const MAX_LINES = 30;
const MAX_PENDING_PER_GUEST = 3;
const MAX_PENDING_PER_TABLE = 8;
// طلب لم يقرر فيه الكاشير خلال 3 ساعات ينتهي: يخرج من صندوق الكاشير ومن حدود الطاولة والزبون
const PENDING_TTL_MS = 3 * 3600_000;
export const QR_STATUS = ['pending', 'accepted', 'rejected', 'cancelled'];
// الزبون يعدّل أو يلغي طلبه خلال أول دقيقة (ما دام الكاشير ما قرر بعد)، مع سماح بسيط لتأخر الشبكة
export const EDIT_WINDOW_MS = 60_000;
const EDIT_GRACE_MS = 5_000;

export const orderFromOf = (st) => (st?.qrOrderFrom === 'anywhere' ? 'anywhere' : 'network');

export function createQr(ctx) {
  const { db, now, newId, catalog, sales } = ctx;
  const C = (name) => db.collection(name);

  async function context(tableId) {
    const settings = await getSettings(db);
    if (!settings.features?.qr) throw new AppError(403, 'QR_DISABLED');
    if (tableId === 'takeaway') return { settings, table: { id: 'takeaway', name: 'سفري', takeaway: true } };
    const table = (settings.floor?.tables ?? []).find((t) => t.id === tableId && t.kind === 'table');
    if (!table) throw new AppError(404, 'QR_UNKNOWN_TABLE');
    return { settings, table };
  }

  /**
   * ما تعرضه صفحة الزبون قبل القائمة: اسم المقهى والطاولة واسم الواي فاي، وهل هو على شبكة المقهى،
   * ومن وين ينطلب (2026-12-07، يحدده صاحب المقهى): network = بس من واي فاي المقهى (الافتراضي)، anywhere = من أي مكان.
   * المنيو و«بطاقتي» وحالة الطلبات تنفتح من أي شبكة؛ الإرسال والتعديل فقط يتقيدان (canOrder).
   */
  async function info(tableId, onNetwork) {
    const settings = await getSettings(db);
    const takeaway = tableId === 'takeaway';
    const table = takeaway ? { name: 'سفري' } : (settings.floor?.tables ?? []).find((t) => t.id === tableId && t.kind === 'table');
    const orderFrom = orderFromOf(settings);
    // كلمة السر تطلع للزبون بس إذا صاحب المقهى اختار «اسم الشبكة وكلمة السر»، وبس وهو مو على الشبكة (ما يحتاجها إذا متصل)
    const wifiPass = settings.qrWifiShowPass && settings.qrWifiPass && !onNetwork ? settings.qrWifiPass : null;
    return { shop: { name: settings.name, logo: settings.logo?.src ?? null }, table: { name: table?.name ?? '', takeaway }, wifi: settings.qrWifi ?? null, ...(wifiPass ? { wifiPass } : {}), enabled: !!settings.features?.qr && !!table,
      onNetwork: !!onNetwork, orderFrom, canOrder: !!onNetwork || orderFrom === 'anywhere' };
  }
  /** الإرسال والتعديل: من شبكة المقهى، إلا إذا صاحب المقهى فتح الطلب من أي مكان */
  async function requireOrderNetwork(onNetwork) {
    if (onNetwork) return;
    if (orderFromOf(await getSettings(db)) !== 'anywhere') throw new AppError(403, 'QR_NOT_ON_NETWORK');
  }

  /** قائمة الزبون: الأصناف المعروضة للبيع بأسعارها وإضافاتها، والمتوفر فقط قابل للطلب */
  async function menu(tableId) {
    const { settings, table } = await context(tableId);
    const cat = await catalog.posCatalog();
    const usedMods = new Set(cat.items.flatMap((i) => i.modifierIds ?? []));
    return {
      shop: { name: settings.name, logo: settings.logo?.src ?? null }, table: { name: table.name, takeaway: !!table.takeaway },
      // الولاء فعّال: صفحة الزبون تشرح أن رقمه يجمع له نقاطاً
      loyalty: ctx.plan !== 'basic' && !!settings.loyalty?.enabled,
      categories: cat.categories.map((c) => ({ id: c.id, name: c.name, color: c.color })),
      items: cat.items.map((i) => ({
        id: i.id, name: i.name, categoryId: i.categoryId, emoji: i.emoji ?? null, color: i.color ?? null, imageV: i.imageV ?? null, description: i.description ?? null,
        modifierIds: i.modifierIds ?? [],
        variants: i.variants.map((v) => ({ id: v.id, name: v.name, price: v.price, soldOut: v.available !== null && v.available <= 0 })),
      })),
      modifiers: cat.modifiers.filter((m) => usedMods.has(m.id)).map((m) => ({ id: m.id, name: m.name, selection: m.selection, required: !!m.required, options: m.options.map((o) => ({ id: o.id, name: o.name, price: o.price })) })),
    };
  }

  /**
   * حساب الطاولة لهذا الجهاز (2026-12-07، طلب المالك): own = تذكرته هو (طلب منه انقبل عليها، أو حسابه المنفصل لهذي الطاولة)،
   * busy = على الطاولة تذكرة مفتوحة لغيره (من الكاشير أو زبون ثاني) → نسأله قبل الإرسال: حساب منفصل أو ويّاهم.
   */
  async function tableBill(tableId, guestId) {
    if (tableId === 'takeaway' || !guestId) return { busy: false };
    const sep = await C('tickets').findOne({ qrGuest: guestId, forTableId: tableId }, { projection: { _id: 1 } });
    if (sep) return { busy: false, separate: true };
    const t = await C('tickets').findOne({ tableId }, { projection: { _id: 1 } });
    if (!t) return { busy: false };
    const mine = await C('qr_orders').findOne({ guestId, ticketId: t._id }, { projection: { _id: 1 } });
    return { busy: !mine };
  }
  async function busyTables(guestId) {
    const ids = (await C('tickets').find({ tableId: { $ne: null } }).project({ tableId: 1 }).toArray()).map((t) => t.tableId).filter(Boolean);
    const out = new Set();
    for (const id of ids) if ((await tableBill(id, guestId)).busy) out.add(id);
    return out;
  }

  /** طلب الزبون: يُسعَّر من القائمة على الخادم (لا يُوثق بسعر الجهاز) ويبقى معلّقاً حتى يقرر الكاشير */
  async function submit(tableId, body = {}, { ipKey, offNetwork = false } = {}) {
    const { table } = await context(tableId);
    const clientId = checkId(body.clientId, 'clientId');
    const guestId = checkId(body.guestId, 'guestId');
    const existing = await C('qr_orders').findOne({ clientId });
    if (existing) return view(existing);
    if (await C('qr_blocks').findOne({ guestId })) throw new AppError(403, 'QR_BLOCKED');
    if (await C('qr_orders').countDocuments({ guestId, status: 'pending', createdAt: { $gte: freshSince() } }) >= MAX_PENDING_PER_GUEST) throw new AppError(429, 'QR_TOO_MANY');
    if (await C('qr_orders').countDocuments({ tableId, status: 'pending', createdAt: { $gte: freshSince() } }) >= MAX_PENDING_PER_TABLE) throw new AppError(429, 'QR_TOO_MANY');
    // الطاولة عليها حساب مفتوح لغيره: لازم الزبون يأكد (حساب منفصل، أو ويّاهم على نفس الحساب)
    const bill = await tableBill(tableId, guestId);
    const billMode = bill.separate ? 'separate' : bill.busy ? (body.bill === 'separate' || body.bill === 'join' ? body.bill : null) : null;
    if (bill.busy && !billMode) throw new AppError(409, 'QR_TABLE_BUSY', table.name);
    const lines = await priceLines(body.lines);
    // السفري: الاسم مطلوب حتى ينادي الكاشير صاحب الطلب
    const guestName = str(body.name, { field: 'name', min: table.takeaway ? 2 : 0, max: 30, optional: !table.takeaway });
    // رقم الزبون (اختياري): يربط طلباته بعميل واحد ويجمع نقاطه
    let guestPhone = str(body.phone, { field: 'phone', max: 20, optional: true });
    if (guestPhone) {
      guestPhone = latin(guestPhone).replace(/[\s-]/g, '');
      if (!/^\+?[0-9]{7,15}$/.test(guestPhone)) throw bad('INVALID_PHONE');
    }
    // ميلاد الزبون (اختياري، شهر-يوم بلا سنة): ينحفظ بملفه عند القبول إن ما عنده ميلاد
    const guestBirthday = str(body.birthday, { field: 'birthday', max: 5, optional: true }) || null;
    if (guestBirthday && !/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(guestBirthday)) throw bad('INVALID_DATE', 'birthday');
    const doc = {
      _id: newId(), clientId, tableId, tableName: table.name, guestId, ...(table.takeaway ? { takeaway: true } : {}),
      guestName, guestPhone: guestPhone || null, ...(guestBirthday ? { guestBirthday } : {}), note: str(body.note, { field: 'note', max: 200, optional: true }),
      lines, total: lines.reduce((a, l) => a + l.total, 0), status: 'pending', rev: 1, createdAt: now(), ipKey: ipKey ?? null, ...(offNetwork ? { offNetwork: true } : {}),
      ...(billMode === 'separate' ? { separate: true } : {}),
    };
    try { await C('qr_orders').insertOne(doc); } catch (e) {
      if (isDup(e)) return view(await C('qr_orders').findOne({ clientId }));
      throw e;
    }
    return view(doc);
  }

  async function priceLines(input) {
    if (!Array.isArray(input) || !input.length || input.length > MAX_LINES) throw bad('INVALID_LIST', 'lines');
    const cat = await catalog.posCatalog();
    const variants = new Map(cat.items.flatMap((i) => i.variants.map((v) => [v.id, { v, item: i }])));
    const mods = new Map(cat.modifiers.map((m) => [m.id, m]));
    return input.map((l, i) => {
      const no = String(i + 1);
      const found = variants.get(checkId(l.variantId, 'variantId'));
      if (!found) throw bad('UNKNOWN_ITEM', no);
      const { v, item } = found;
      if (v.available !== null && v.available <= 0) throw new AppError(409, 'OUT_OF_STOCK', item.name);
      const qty = int(l.qty, { field: 'qty', min: 1, max: 20 });
      const optionIds = Array.isArray(l.modifierOptionIds) ? l.modifierOptionIds.map((o) => checkId(o, 'modifierOptionId')) : [];
      const chosen = [];
      for (const mid of item.modifierIds ?? []) {
        const m = mods.get(mid);
        if (!m) continue;
        const sel = m.options.filter((o) => optionIds.includes(o.id));
        if (m.selection === 'single' && sel.length > 1) throw bad('MODIFIER_SINGLE', `${no}:${m.name}`);
        if (m.required && sel.length === 0) throw bad('MODIFIER_REQUIRED', `${no}:${m.name}`);
        for (const o of sel) chosen.push({ id: o.id, name: o.name, price: o.price });
      }
      if (chosen.length !== new Set(optionIds).size) throw bad('INVALID_MODIFIERS', no);
      const price = unitPrice(v.price, chosen.map((c) => c.price));
      return { variantId: v.id, itemName: item.name, variantName: v.name, qty, modifierOptionIds: chosen.map((c) => c.id), modifiers: chosen.map((c) => c.name),
        note: str(l.note, { field: 'note', max: 120, optional: true }), unitPrice: price, total: price * qty };
    });
  }

  /** الزبون يعدّل طلبه (أو يلغيه بـ cancel) خلال أول دقيقة وقبل قرار الكاشير؛ الكاشير يُبلَّغ (rev يزيد) */
  async function edit(tableId, body = {}) {
    await context(tableId);
    const clientId = checkId(body.clientId, 'clientId');
    const o = await C('qr_orders').findOne({ _id: checkId(body.orderId, 'orderId'), guestId: checkId(body.guestId, 'guestId') }); // صاحب الطلب يعدّله حتى لو بدّل طاولته
    if (!o) throw new AppError(404, 'NOT_FOUND');
    if (o.lastEditId === clientId) return view(o);
    if (o.status !== 'pending') throw conflict('QR_ALREADY_DECIDED');
    if (isStale(o)) throw conflict('QR_EXPIRED');
    if (now().getTime() - new Date(o.createdAt).getTime() > EDIT_WINDOW_MS + EDIT_GRACE_MS) throw conflict('QR_EDIT_CLOSED');
    const rev = o.rev ?? 1;
    const set = body.cancel === true
      ? { status: 'cancelled', cancelledAt: now() }
      : await (async () => { const lines = await priceLines(body.lines); return { lines, total: lines.reduce((a, l) => a + l.total, 0), note: str(body.note, { field: 'note', max: 200, optional: true }) }; })();
    // الشرط على الحالة والنسخة: كاشير قبل بنفس اللحظة = الطلب ما يتغير بعد القبول
    const r = await C('qr_orders').updateOne({ _id: o._id, status: 'pending', rev: o.rev ?? null }, { $set: { ...set, rev: rev + 1, editedAt: now(), lastEditId: clientId } });
    if (!r.matchedCount) throw conflict('QR_ALREADY_DECIDED');
    return view(await C('qr_orders').findOne({ _id: o._id }));
  }


  const freshSince = () => new Date(now().getTime() - PENDING_TTL_MS);
  const isStale = (o) => o.status === 'pending' && new Date(o.createdAt).getTime() < freshSince().getTime();
  // editLeftMs: كم باقي للزبون يعدّل طلبه (بالملي ثانية حسب ساعة الخادم، لا ساعة التلفون)
  const editLeft = (o) => (o.status === 'pending' ? Math.max(0, new Date(o.createdAt).getTime() + EDIT_WINDOW_MS - now().getTime()) : 0);
  const view = ({ ipKey, guestId, lastEditId, ...o }) => out(isStale(o) ? { ...o, status: 'expired', editLeftMs: 0 } : { ...o, rev: o.rev ?? 1, editLeftMs: editLeft(o) });

  /** حالة طلبات الزبون على هذه الطاولة اليوم (ليعرف هل قُبل طلبه) */
  /** بطاقة ولاء الزبون على صفحة الطلب: إن كان جهازه مربوطاً بعميل (بعد أول طلب مقبول) */
  async function guestCard(tableId, guestId) {
    await context(tableId);
    const c = await C('customers').findOne({ guestKey: checkId(guestId, 'guestId') }, { projection: { _id: 1 } });
    return c ? sales.customerCard(c._id) : null;
  }

  async function guestOrders(tableId, guestId) {
    await context(tableId);
    const since = new Date(now().getTime() - 12 * 3600_000);
    // كل طلبات هذا الجهاز بالمقهى (2026-12-07): الزبون يگدر يبدّل طاولته أو سفري من نفس الصفحة، فطلباته على أي طاولة تبقى ظاهرة
    const rows = await C('qr_orders').find({ guestId: checkId(guestId, 'guestId'), createdAt: { $gte: since } }).sort({ createdAt: -1 }).limit(10).toArray();
    // تذكرة الطلب انسدّت (انباعت أو انحذفت): الزبون ما عاد على الطاولة، وهاتفه يعرف. نُقلت لطاولة ثانية: اسمها الجديد
    const ids = [...new Set(rows.map((o) => o.ticketId).filter(Boolean))];
    const open = new Map((ids.length ? await C('tickets').find({ _id: { $in: ids } }).project({ name: 1, tableId: 1 }).toArray() : []).map((t) => [t._id, t]));
    return rows.map((o) => {
      const { ticketId, ...v } = view(o);
      if (o.status !== 'accepted' || !ticketId) return v;
      const t = open.get(o.ticketId);
      return { ...v, closed: !t, ...(t && t.name !== o.tableName ? { tableName: t.name } : {}) };
    });
  }

  // ---------------------------------------------------------------- جهة الكاشير
  async function pending(actor) {
    requirePerm(actor, 'pos.sell');
    const rows = await C('qr_orders').find({ status: 'pending', createdAt: { $gte: freshSince() } }).sort({ createdAt: 1 }).limit(50).toArray();
    // طلبات ألغاها الزبون بآخر 10 دقائق: حتى يتبلّغ الكاشير (تظهر مشطوبة، لا تُقبل)
    const gone = await C('qr_orders').find({ status: 'cancelled', cancelledAt: { $gte: new Date(now().getTime() - 10 * 60_000) } }).sort({ cancelledAt: -1 }).limit(20).toArray();
    return [...rows, ...gone].map((o) => ({ ...view(o), guest: o.guestId.slice(0, 6) }));
  }

  async function decide(actor, orderId, accept, reason, rev) {
    requirePerm(actor, 'pos.sell');
    const id = checkId(orderId);
    const settings = await getSettings(db);
    const set = accept
      ? { status: 'accepted', number: await nextSeq(db, 'qr'), decidedAt: now(), decidedBy: actor.name,
        prep: { status: settings.features?.kds ? 'new' : 'served', updatedAt: now() } }
      : { status: 'rejected', decidedAt: now(), decidedBy: actor.name, reason: str(reason, { field: 'reason', max: 120, optional: true }) };
    // القرار مرة واحدة: كاشيران يضغطان معاً لا يقبلان الطلب مرتين
    // rev: نسخة الطلب اللي شافها الكاشير؛ الزبون عدّله بعدها = يراجعه أولاً (QR_CHANGED)
    const seen = rev == null ? {} : { $or: [{ rev: int(rev, { field: 'rev', min: 1 }) }, ...(Number(rev) === 1 ? [{ rev: null }] : [])] };
    const r = await C('qr_orders').updateOne({ _id: id, status: 'pending', createdAt: { $gte: freshSince() }, ...seen }, { $set: set });
    if (!r.matchedCount) {
      const cur = await C('qr_orders').findOne({ _id: id });
      if (cur?.status === 'cancelled') throw conflict('QR_CANCELLED');
      if (cur?.status === 'pending' && !isStale(cur) && rev != null) throw conflict('QR_CHANGED');
      throw conflict(cur && isStale(cur) ? 'QR_EXPIRED' : 'QR_ALREADY_DECIDED');
    }
    let o = await C('qr_orders').findOne({ _id: id });
    if (accept) {
      // كل من يطلب من تلفونه يصير عميلاً للمقهى (عند القبول فقط: الطلبات المرفوضة لا تملأ قائمة العملاء)
      const customerId = await guestCustomer(o).catch((e) => { ctx.log?.warn?.(`qr customer: ${e.message}`); return null; });
      if (customerId) { await C('qr_orders').updateOne({ _id: id }, { $set: { customerId } }); o = { ...o, customerId }; }
      const ticketId = await addToTicket(actor, o, settings);
      await C('qr_orders').updateOne({ _id: id }, { $set: { ticketId } });
    }
    await audit({ ...ctx, actor }, accept ? 'qr.accept' : 'qr.reject', { table: o.tableName, total: o.total, reason: set.reason ?? null });
    return view(o);
  }

  /**
   * عميل الطلب: بالرقم إن كتبه، وإلا بجهازه (guestKey = معرّف الجهاز على صفحة الطلب)، وإلا عميل جديد.
   * الجهاز نفسه يرجع لنفس العميل في كل زيارة، والرقم يوحّده مع العميل المسجّل عند الكاشير.
   */
  async function guestCustomer(o) {
    const byPhone = o.guestPhone ? await C('customers').findOne({ phone: o.guestPhone }) : null;
    const byGuest = await C('customers').findOne({ guestKey: o.guestId });
    const c = byPhone ?? byGuest;
    const placeholder = (n) => !n || /^زبون (طاولة|سفري|QR)/.test(n);
    if (c) {
      const set = {};
      if (!c.guestKey && !byGuest) set.guestKey = o.guestId;
      if (o.guestPhone && !c.phone) set.phone = o.guestPhone;
      if (o.guestName && placeholder(c.name)) set.name = o.guestName;
      // الميلاد يُضاف فقط إن كان فارغاً: الزبون ما يغيّر ميلاد مسجّل (حتى ما تتكرر هدية الميلاد)
      if (o.guestBirthday && !c.birthday) set.birthday = o.guestBirthday;
      if (Object.keys(set).length) await C('customers').updateOne({ _id: c._id }, { $set: { ...set, updatedAt: now() } }).catch(() => {});
      return c._id;
    }
    const created = await sales.createGuestCustomer({
      name: o.guestName || `زبون ${o.takeaway ? 'سفري' : 'طاولة'} ${o.guestId.slice(-4)}`, phone: o.guestPhone ?? null, guestKey: o.guestId,
      birthday: o.guestBirthday ?? null,
    });
    return created._id;
  }

  /** الطلب المقبول يُضاف لتذكرة الطاولة (تُنشأ إن لم تكن)، بأسطر معلّمة أنها وصلت المطبخ */
  async function addToTicket(actor, o, settings) {
    const lines = o.lines.map((l) => ({ variantId: l.variantId, qty: l.qty, modifierOptionIds: l.modifierOptionIds, discountIds: [], note: l.note ?? null, sentQty: l.qty }));
    // السفري: تذكرة جديدة لكل طلب (بلا طاولة) باسم صاحبه
    if (o.takeaway) {
      const dine = settings.diningOptions.find((d) => d.id === 'takeaway') ?? settings.diningOptions[0];
      const tid = newId();
      await C('tickets').insertOne({ _id: tid, name: `سفري · ${o.guestName ?? `Q${o.number}`}`.slice(0, 40), note: `QR سفري #Q${o.number}`, lines, discountIds: [], customerId: o.customerId ?? null,
        diningOption: dine.id, displayTotal: o.total, version: 1, createdAt: now(), updatedAt: now(), updatedBy: actor.name, employeeId: actor.id, employeeName: actor.name });
      return tid;
    }
    // حساب منفصل على طاولة عليها حساب غيره: تذكرة بلا tableId (ما تتصادم ويّا تذكرة الطاولة) باسم «طاولة 2 · الاسم»، وطلباته الجاية تنضاف لها
    if (o.separate) {
      const own = await C('tickets').findOne({ qrGuest: o.guestId, forTableId: o.tableId });
      if (own) {
        await C('tickets').updateOne({ _id: own._id }, { $push: { lines: { $each: lines } }, $inc: { version: 1, displayTotal: o.total }, $set: { updatedAt: now(), updatedBy: actor.name } });
        return own._id;
      }
      const dine = settings.diningOptions.find((d) => d.id === 'dine_in') ?? settings.diningOptions[0];
      const tid = newId();
      await C('tickets').insertOne({ _id: tid, name: `${o.tableName} · ${o.guestName ?? `Q${o.number}`}`.slice(0, 40), note: `QR حساب منفصل #Q${o.number}`, lines, discountIds: [], customerId: o.customerId ?? null,
        qrGuest: o.guestId, forTableId: o.tableId, diningOption: dine.id, displayTotal: o.total, version: 1, createdAt: now(), updatedAt: now(), updatedBy: actor.name, employeeId: actor.id, employeeName: actor.name });
      return tid;
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      const t = await C('tickets').findOne({ tableId: o.tableId });
      if (t) {
        // التذكرة بلا عميل: تأخذ عميل أول طلب QR عليها (نقاط الفاتورة له)
        const r = await C('tickets').updateOne({ _id: t._id, version: t.version }, {
          $push: { lines: { $each: lines } }, $inc: { version: 1, displayTotal: o.total },
          $set: { updatedAt: now(), updatedBy: actor.name, ...(!t.customerId && o.customerId ? { customerId: o.customerId } : {}) },
        });
        if (r.matchedCount) return t._id;
        continue;
      }
      const dine = settings.diningOptions.find((d) => d.id === 'dine_in') ?? settings.diningOptions[0];
      const tid = newId();
      try {
        await C('tickets').insertOne({ _id: tid, name: o.tableName, tableId: o.tableId, note: o.guestName ? `QR: ${o.guestName}` : 'QR', lines, discountIds: [], customerId: o.customerId ?? null,
          diningOption: dine.id, displayTotal: o.total, version: 1, createdAt: now(), updatedAt: now(), updatedBy: actor.name, employeeId: actor.id, employeeName: actor.name });
        return tid;
      } catch (e) { if (!isDup(e)) throw e; }
    }
    throw conflict('TICKET_CHANGED');
  }

  /** حظر الزبون (من جهازه): تُرفض طلباته المعلّقة ولا يستطيع الطلب مرة أخرى */
  async function block(actor, orderId) {
    requirePerm(actor, 'pos.sell');
    const o = await C('qr_orders').findOne({ _id: checkId(orderId) });
    if (!o) throw notFound();
    try { await C('qr_blocks').insertOne({ _id: newId(), guestId: o.guestId, tableName: o.tableName, guestName: o.guestName ?? null, at: now(), by: actor.name }); } catch (e) { if (!isDup(e)) throw e; }
    await C('qr_orders').updateMany({ guestId: o.guestId, status: 'pending' }, { $set: { status: 'rejected', reason: 'محظور', decidedAt: now(), decidedBy: actor.name } });
    await audit({ ...ctx, actor }, 'qr.block', { table: o.tableName, guest: o.guestName ?? null });
    return { ok: true };
  }

  async function blocks(actor) {
    requirePerm(actor, 'pos.sell');
    return (await C('qr_blocks').find({}).sort({ at: -1 }).limit(100).toArray()).map(({ guestId, ...b }) => out(b));
  }

  async function unblock(actor, blockId) {
    requirePerm(actor, 'admin.catalog');
    const r = await C('qr_blocks').deleteOne({ _id: checkId(blockId) });
    if (!r.deletedCount) throw notFound();
    await audit({ ...ctx, actor }, 'qr.unblock', {});
    return { ok: true };
  }

  // ---------------------------------------------------------------- شاشة التحضير
  async function kitchen() {
    const since = new Date(now().getTime() - 12 * 3600_000);
    const rows = await C('qr_orders').find({ status: 'accepted', 'prep.status': { $in: ['new', 'preparing', 'ready', 'served'] }, decidedAt: { $gte: since } }).sort({ decidedAt: 1 }).limit(60).toArray();
    return rows.map((o) => ({
      id: o._id, qr: true, number: `Q${o.number}`, createdAt: o.decidedAt, prep: o.prep,
      diningOption: o.takeaway ? 'سفري' : 'طاولة', diningOptionId: o.takeaway ? 'takeaway' : 'dine_in',
      customerName: o.guestName ?? null, ticketName: o.takeaway ? null : o.tableName, status: 'paid', lines: o.lines.map((l) => ({ name: l.itemName, variant: l.variantName, qty: l.qty, refundedQty: 0, sentQty: 0, modifiers: l.modifiers, note: l.note })),
    }));
  }

  return { info, requireOrderNetwork, busyTables, menu, submit, edit, guestOrders, guestCard, pending, decide, block, blocks, unblock, kitchen };
}
