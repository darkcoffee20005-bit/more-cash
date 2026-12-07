// الحالة العامة، الرسم، تفويض الأحداث، الرسائل، والنوافذ.
import { esc } from '../../shared/format.js';
import { PAID, PLUS } from '../../shared/plans.js';
import { icon } from './icons.js';

export const state = {
  ready: false, shop: null, authPage: '', employee: null, route: 'pos', params: {},
  settings: null, catalog: null, shift: null, ticketsCount: 0,
  modal: null, busy: false, toasts: [],
  pos: null, view: {},
};

let views = null;
let scheduled = false;
const actions = Object.create(null);

export function setViews(v) { views = v; }
export function on(map) { Object.assign(actions, map); }
export const can = (perm) => !!state.employee?.permissions?.includes(perm);

const renderedHooks = [];
/** يُستدعى بعد كل رسم (لقياسات تعتمد على DOM الفعلي) */
export function onRendered(fn) { renderedHooks.push(fn); }

let lastPage = null;
export function render() {
  if (scheduled || typeof document === 'undefined' || !views) return;
  scheduled = true;
  queueMicrotask(() => {
    scheduled = false;
    const root = document.getElementById('app');
    const active = document.activeElement;
    const focusId = active?.id && root.contains(active) ? active.id : null;
    const sel = focusId && 'selectionStart' in active ? [active.selectionStart, active.selectionEnd] : null;
    const scrolls = [...root.querySelectorAll('[data-keep-scroll]')].map((el) => [el.dataset.keepScroll, el.scrollTop]);
    // الصفحات الطويلة (الموقع، منيو الزبون) تتمرر داخل #app: إعادة الرسم أثناء التمرير (وصول بيانات الموقع مثلاً)
    // كانت ترجع Safari لأعلى الصفحة، فنثبّت موضعه ونعيده بعد الرسم وبعد أول إطار
    const page = location.hash.split('?')[0];
    const samePage = page === lastPage;
    const rootTop = samePage ? root.scrollTop : 0;
    lastPage = page;
    // حقول النماذج غير المرتبطة بالحالة (عميل جديد، فتح وردية، الدخول…): لا يضيع ما كُتب عند إعادة الرسم
    // (اختفاء إشعار مثلاً يعيد الرسم). الحقول ذات data-input تُرسم من الحالة فلا تُستعاد
    const kept = [...root.querySelectorAll('form [id]:not([data-input])')].filter((el) => 'value' in el && el.type !== 'file' && el.type !== 'submit' && el.type !== 'button')
      .map((el) => [el.id, el.type === 'checkbox' ? el.checked : el.value, el.type]);
    root.innerHTML = views.app(state) + modalHtml() + toastsHtml();
    for (const [id, v, type] of kept) {
      const el = document.getElementById(id);
      if (!el) continue;
      if (type === 'checkbox') el.checked = v; else el.value = v;
    }
    // الحركة عند الظهور الأول فقط؛ إعادة الرسم لا تعيد تشغيلها (لا وميض أثناء اختيار الإضافات)
    if (state.modal) state.modal.__shown = true;
    for (const t of state.toasts) t.shown = true;
    for (const [key, top] of scrolls) { const el = root.querySelector(`[data-keep-scroll="${key}"]`); if (el) el.scrollTop = top; }
    if (!samePage) root.scrollTop = 0; // صفحة جديدة تبدأ من فوق
    else if (rootTop && root.scrollTop !== rootTop) root.scrollTop = rootTop;
    if (rootTop) requestAnimationFrame(() => { if (Math.abs(root.scrollTop - rootTop) > 2 && root.scrollTop < 8) root.scrollTop = rootTop; });
    if (focusId) {
      const el = document.getElementById(focusId);
      if (el) { el.focus({ preventScroll: true }); if (sel && el.setSelectionRange) try { el.setSelectionRange(...sel); } catch { /* */ } }
    } else {
      root.querySelector('.modal [autofocus]')?.focus();
    }
    for (const fn of renderedHooks) { try { fn(); } catch (e) { console.error(e); } }
  });
}

export function set(patch) { Object.assign(state, patch); render(); }

function modalHtml() {
  if (!state.modal) return '';
  const html = views.modal(state);
  return html ? `<div class="modal-back ${state.modal.__shown ? '' : 'anim'}" data-action="modal-back" role="presentation">${html}</div>` : '';
}

export function modalFrame({ title, body, foot = '', cls = '', sub = '' }) {
  return `<div class="modal ${cls}" role="dialog" aria-modal="true" aria-label="${esc(title)}" data-stop>
    <div class="modal-head"><div><h2>${esc(title)}</h2>${sub ? `<div class="muted small">${sub}</div>` : ''}</div><span class="spacer"></span>
      <button class="icon-btn" data-action="close-modal" aria-label="إغلاق">${icon('x')}</button></div>
    <div class="modal-body">${body}</div>
    ${foot ? `<div class="modal-foot">${foot}</div>` : ''}
  </div>`;
}

export function openModal(modal) { state.modal = modal; render(); }
export function closeModal() { state.modal = null; render(); }

// ---------------------------------------------------------------- رسائل
function toastsHtml() {
  if (!state.toasts.length) return '';
  return `<div class="toast-zone" role="status" aria-live="polite">${state.toasts.map((t) => `<div class="toast ${t.kind} ${t.shown ? '' : 'anim'}">${esc(t.text)}</div>`).join('')}</div>`;
}

export function toast(text, kind = '') {
  const t = { text, kind, id: Math.random() };
  state.toasts = [...state.toasts.slice(-2), t];
  render();
  setTimeout(() => { state.toasts = state.toasts.filter((x) => x !== t); render(); }, kind === 'bad' ? 5000 : 2600);
}

const ERRORS = {
  // أخطاء التحقق من المدخلات وغيرها (كي لا يظهر رمز إنجليزي للمستخدم)
  AMOUNT_OVERFLOW: 'المبلغ كبير جداً.',
  INVALID_AMOUNT: 'المبلغ غير صحيح.',
  NEGATIVE_AMOUNT: 'المبلغ لا يكون سالباً.',
  NEGATIVE_BASE: 'المبلغ لا يكون سالباً.',
  INVALID_PRICE: 'السعر غير صحيح.',
  INVALID_QUANTITY: 'الكمية غير صحيحة.',
  INVALID_BASIS_POINTS: 'النسبة غير صحيحة.',
  INVALID_POINTS: 'عدد النقاط غير صحيح.',
  INVALID_PAYMENT: 'بيانات الدفع غير صحيحة.',
  PAYMENT_REQUIRED: 'اختر طريقة الدفع.',
  UNKNOWN_PAYMENT_TYPE: 'طريقة الدفع لم تعد موجودة. حدّث الصفحة.',
  INVALID_DISCOUNT_TYPE: 'نوع الخصم غير صحيح.',
  UNKNOWN_DISCOUNT: 'الخصم لم يعد موجوداً. حدّث الصفحة.',
  INVALID_TAX_MODE: 'طريقة الضريبة غير صحيحة.',
  INVALID_TEXT: 'نص غير صالح في أحد الحقول.',
  TOO_LONG: 'نص أطول من المسموح في أحد الحقول.',
  INVALID_ID: 'معرّف غير صالح. حدّث الصفحة وحاول مجدداً.',
  INVALID_LIST: 'القائمة فارغة أو غير صحيحة.',
  INVALID_CHOICE: 'اختيار غير صالح.',
  INVALID_DATE: 'التاريخ غير صحيح.',
  RANGE_TOO_LONG: 'الفترة طويلة جداً. اختر فترة أقصر.',
  INVALID_MODIFIERS: 'الإضافات المختارة غير صحيحة لهذا الصنف.',
  MODIFIER_SINGLE: 'يُسمح باختيار واحد فقط في هذه الإضافة.',
  UNKNOWN_MODIFIER: 'إضافة لم تعد موجودة. حدّث الصفحة.',
  UNKNOWN_CATEGORY: 'التصنيف لم يعد موجوداً.',
  UNKNOWN_CUSTOMER: 'الزبون غير موجود.',
  UNKNOWN_DINING_OPTION: 'نوع الطلب غير موجود.',
  DUPLICATE_ID: 'عنصر مكرر في القائمة.',
  DUPLICATE_VARIANT_NAME: 'اسم الحجم مكرر في نفس الصنف.',
  EMPTY_REFUND: 'اختر سطراً واحداً على الأقل للاسترجاع.',
  EMPTY_TICKET: 'التذكرة فارغة.',
  TOO_MANY_LINES: 'أسطر كثيرة في طلب واحد.',
  NOT_FOUND: 'غير موجود (ربما حُذف). حدّث الصفحة.',
  RECEIPT_NOT_FOUND: 'الإيصال غير موجود.',
  NOT_SET_UP: 'المقهى غير مُعدّ بعد.',
  SHIFT_ALREADY_CLOSED: 'أُغلقت هذه الوردية مسبقاً.',
  DRAWER_ONLY_TODAY: 'حركات الدرج لوردية اليوم المفتوحة فقط.',
  POINTS_NOT_AVAILABLE: 'الدفع بالنقاط يحتاج تفعيل الولاء واختيار زبون.',
  RECIPE_SELF: 'لا يمكن أن يكون الصنف مكوّناً في وصفته نفسها.',
  RECIPE_NESTED: 'المكوّن لا يكون صنفاً له وصفة.',
  ADDON_REQUIRED: 'هذي إضافة مدفوعة («المستشار الذكي»). اطلب تفعيلها من الدعم.',
  QR_TABLE_BUSY: 'الطاولة عليها حساب مفتوح لزبون ثاني. أكّد إنك عليها.',
  PUSH_UNAVAILABLE: 'إشعارات التلفون مو متاحة هسه. حاول بعدين.',
  INVALID_SUBSCRIPTION: 'ما كدرنا نفعّل الإشعارات على هذا المتصفح.',
  MESSAGES_LIMIT: 'خلصت رسائلك لهذي الفترة.',
  MESSAGE_NOT_SCHEDULED: 'هذي الرسالة مو مجدولة (انرسلت أو انلغت).',
  ADVISOR_UNAVAILABLE: 'المستشار الذكي مو مفعّل على الخادم بعد.',
  ADVISOR_LIMIT: 'خلصت أسئلة المستشار لهذا الشهر. تتجدد أول الشهر، أو اطلب زيادة الحد من الدعم.',
  ADVISOR_BUSY: 'المستشار دا يجاوب سؤال ثاني لمقهاك. انتظر ثواني وارجع اسأل.',
  ADVISOR_FAILED: 'المستشار ما گدر يجاوب هسه (الاتصال أو الخدمة). جرّب بعد شوية.',
  NOTES_FULL: 'ذاكرة المستشار مليانة (40 ملاحظة). احذف ملاحظة قديمة.',
  UNKNOWN_TOOL: 'طلب غير معروف.',
  MATERIAL_IN_USE: 'المادة داخلة بوصفة أصناف للبيع. شيلها من وصفاتها أولاً.',
  MATERIAL_NOT_FOUND: 'المادة غير موجودة (يمكن انحذفت).',
  NAME_MISMATCH: 'الاسم المكتوب ما يطابق اسم المادة.',
  VARIANT_NOT_TRACKED: 'هذا الصنف لا يتتبع المخزون.',
  TOO_MANY_BRANCHES: 'وصلت للحد الأقصى من الفروع.',
  IDEMPOTENCY_KEY_REUSED: 'تعارض في إرسال العملية. حدّث الصفحة وحاول مجدداً.',
  TOO_MANY_SIZES: 'صنف فيه أكثر من 8 أحجام.',
  DISABLE_FIRST: 'احظر المقهى أولاً، ثم احذفه.',
  CONFIRM_MISMATCH: 'الاسم المكتوب لا يطابق اسم المقهى.',
  PROTECTED_ACCOUNT: 'هذا حساب المزوّد ولا يُحذف.',
  QR_ALREADY_DECIDED: 'قرّر كاشير آخر في هذا الطلب مسبقاً.',
  QR_EXPIRED: 'انتهت مهلة هذا الطلب (أكثر من 3 ساعات).',
  QR_EDIT_CLOSED: 'خلصت دقيقة التعديل. إذا تريد تغيّر شي كلّم الكاشير.',
  QR_CHANGED: 'الزبون عدّل هذا الطلب هسه — راجعه وبعدين اقبله.',
  QR_CANCELLED: 'الزبون ألغى هذا الطلب.',
  QR_TOO_MANY: 'طلبات معلّقة كثيرة. انتظر موافقة الكاشير.',
  NETWORK: 'تعذر الاتصال بالخادم. تحقق من الشبكة.',
  SCAN_NOT_CONFIGURED: 'قراءة صور الفواتير غير مفعّلة بعد (يلزم ANTHROPIC_API_KEY في إعدادات الخادم). يمكنك إدخال المشتريات يدوياً.',
  SCAN_FAILED: 'تعذرت قراءة الفاتورة. جرّب صورة أوضح بإضاءة جيدة، أو أدخل الأسطر يدوياً.',
  INVALID_IMAGE: 'الصورة غير صالحة.',
  TOO_LARGE: 'الصورة كبيرة جداً.',
  NOT_AUTHENTICATED: 'انتهت الجلسة. أدخل رمزك مجدداً.',
  FORBIDDEN: 'لا تملك صلاحية هذه العملية.',
  WRONG_PIN: 'الرمز غير صحيح.',
  TOO_MANY_ATTEMPTS: 'محاولات كثيرة. انتظر قليلاً ثم حاول.',
  WEAK_PIN: 'الرمز من 4 إلى 6 أرقام، ولا يكون رقماً مكرراً مثل 1111.',
  PIN_IN_USE: 'هذا الرمز مستخدم لموظف آخر.',
  NO_OPEN_SHIFT: 'لا توجد وردية مفتوحة. افتح وردية أولاً.',
  SHIFT_ALREADY_OPEN: 'توجد وردية مفتوحة بالفعل.',
  TOTAL_MISMATCH: 'تغيّرت الأسعار على الخادم. حدّث القائمة ثم أعد المحاولة.',
  MODIFIER_REQUIRED: 'اختر الإضافة الإلزامية للصنف.',
  UNKNOWN_ITEM: 'صنف غير متوفر. حدّث القائمة.',
  ALREADY_CLOCKED_IN: 'أنت مسجّل حضور بالفعل.',
  NOT_CLOCKED_IN: 'لا يوجد حضور مفتوح لتسجيل الانصراف.',
  LEAVE_OVERLAP: 'يوجد طلب إجازة آخر في نفس الأيام.',
  LEAVE_BALANCE: 'رصيد الإجازة السنوية لا يكفي لهذه المدة.',
  LEAVE_ALREADY_DECIDED: 'سبق البت في هذا الطلب.',
  NO_HOURS: 'لا ساعات عمل مسجّلة في هذا الشهر لتوزيع الحوافز عليها.',
  SUBSCRIPTION_PENDING: 'حسابك بانتظار تفعيل الاشتراك.',
  SUBSCRIPTION_EXPIRED: 'انتهى الاشتراك: التقارير متاحة والبيع موقوف حتى التجديد.',
  ALREADY_DECIDED: 'سبق البت في هذا الطلب.',
  IMAGE_TOO_LARGE: 'الصورة كبيرة. جرّب صورة أصغر.',
  TABLE_TAKEN: 'هذه الطاولة عليها تذكرة مفتوحة. افتح تذكرتها أو اختر طاولة أخرى.',
  UNKNOWN_TABLE: 'الطاولة لم تعد موجودة في الخريطة.',
  WRONG_PIN_KIOSK: 'الرمز غير صحيح.',
  PRICE_REQUIRED: 'للدفع من الدرج أدخل مبلغ كل سطر.',
  PAYROLL_LOCKED: 'صُرف راتب هذا الشهر لهذا الموظف، فالقسيمة مقفلة. ألغِ الصرف أولاً إن أردت التعديل.',
  ADVANCE_LIMIT: 'مجموع السحوبات أكبر من راتب الموظف.',
  ADVANCE_IN_USE: 'خُصم هذا السحب من راتب مصروف، فلا يمكن إلغاؤه.',
  EXPENSE_LINKED: 'هذا المصروف مرتبط براتب أو سحب من الراتب. ألغِه من الفريق ← الحضور والرواتب.',
  INVALID_TIME: 'وقت غير صحيح في جدول الدوام.',
  NO_CHANGE: 'لم يتغير شيء: الكمية والسعر كما هما.',
  OUT_OF_STOCK: 'هذا الصنف غير متوفر حالياً — نفد من المخزون.',
  INSUFFICIENT_STOCK: 'الكمية أكبر من الرصيد الموجود في المخزون.',
  INSUFFICIENT_POINTS: 'رصيد النقاط غير كافٍ.',
  CARD_NOT_FOUND: 'رابط البطاقة غير صحيح. اطلب رابطاً جديداً من المقهى.',
  PAGER_EXPIRED: 'انتهى رابط متابعة الطلب. اسأل الكاشير.',
  COUPON_INVALID: 'رمز الكوبون غير صحيح أو موقوف.',
  COUPON_EXPIRED: 'انتهت صلاحية الكوبون.',
  COUPON_USED_UP: 'استُخدم الكوبون بعدد مراته كاملاً.',
  COST_ABOVE_PRICE: 'بهالسعر كلفة صنف تصير أكبر من سعر بيعه — تأكد من الكمية ووحدة المادة (كيلو = 1000 غرام).',
  TIER_NOT_REACHED: 'مستوى الزبون تغيّر — أعد اختيار العميل وحاول مرة ثانية.',
  STAMP_NOT_AVAILABLE: 'أختام الزبون ما تكفي للكوب المجاني (يمكن استخدمه بجهاز ثاني) — أعد اختيار العميل.',
  STAMP_NO_ITEM: 'ماكو صنف مؤهل للكوب المجاني بهالطلب.',
  COUPON_MIN_TOTAL: 'الكوبون لفاتورة أكبر.',
  COUPON_NEEDS_CUSTOMER: 'هذا الكوبون مرة لكل زبون: اربط الزبون بالطلب أولاً.',
  COUPON_ALREADY_USED: 'هذا الزبون استخدم الكوبون من قبل.',
  COUPON_CODE_TAKEN: 'يوجد كوبون بنفس الرمز.',
  INVALID_CODE: 'الرمز من 3 إلى 20 حرفاً أو رقماً بلا مسافات.',
  WALLET_INSUFFICIENT: 'رصيد محفظة الزبون غير كافٍ.',
  WALLET_NEEDS_CUSTOMER: 'الدفع من المحفظة يحتاج زبوناً مربوطاً بالطلب.',
  DRAWER_INSUFFICIENT: 'لا يوجد نقد كافٍ في الدرج لهذه العملية. أدخل نقداً أولاً، أو أرجع المبلغ بطريقة أخرى.',
  POINTS_EXCEED_TOTAL: 'النقاط أكبر من قيمة الفاتورة.',
  OVERPAYMENT: 'المبلغ المدفوع أكبر من المستحق.',
  UNDERPAYMENT: 'المبلغ المدفوع أقل من المستحق.',
  TENDERED_LESS_THAN_DUE: 'المبلغ المستلم أقل من المستحق.',
  REFUND_QTY_EXCEEDS: 'الكمية أكبر من المتبقي للاسترجاع.',
  VARIANCE_NOTE_REQUIRED: 'فرق النقد كبير. اكتب ملاحظة توضح السبب.',
  TICKET_CHANGED: 'عُدّلت هذه التذكرة من جهاز آخر. أعد فتحها.',
  NAME_IN_USE: 'الاسم مستخدم مسبقاً.',
  NAME_OR_SKU_IN_USE: 'الاسم أو رمز SKU مستخدم مسبقاً.',
  PHONE_IN_USE: 'رقم الهاتف مسجل لعميل آخر.',
  LAST_OWNER: 'لا يمكن تعطيل أو تغيير دور المالك الوحيد.',
  CASH_REQUIRED: 'يجب أن تبقى طريقة دفع نقدية فعالة.',
  REQUIRED: 'أكمل الحقول المطلوبة.',
  INVALID_NUMBER: 'رقم غير صالح.',
  INVALID_COST: 'التكلفة رقم بثلاث منازل عشرية كحد أقصى.',
  RECIPE_COMPONENT_INVALID: 'مكون الوصفة يجب أن يكون صنفاً بمخزون متتبَّع.',
  INVALID_RANGE: 'فترة غير صالحة.',
  ALREADY_SET_UP: 'النظام مُعدّ مسبقاً.',
  INVALID_EMAIL: 'اكتب بريداً إلكترونياً صحيحاً.',
  PLATFORM_AUTH: 'انتهت جلسة لوحة المزوّد. ادخل مجدداً.',
  INVALID_PHONE: 'رقم الهاتف غير صحيح. مثال: 07701234567',
  WEAK_PASSWORD: 'كلمة المرور 8 أحرف على الأقل، ولا تكون أرقاماً فقط.',
  EMAIL_IN_USE: 'هذا البريد مسجّل لمقهى آخر. سجّل الدخول به بدلاً من ذلك.',
  BAD_CREDENTIALS: 'البريد أو كلمة المرور غير صحيحة.',
  ACCOUNT_LOCKED: 'محاولات خاطئة كثيرة. أُوقف الدخول لهذا الحساب 5 دقائق.',
  WRONG_PASSWORD: 'كلمة المرور الحالية غير صحيحة.',
  NO_SHOP: 'انتهى ربط هذا الجهاز بالمقهى. سجّل الدخول مجدداً.',
  ALLOCATION_EXCEEDS_BASE: 'الخصم أكبر من قيمة الفاتورة.',
  INTERNAL: 'خطأ غير متوقع في الخادم.',
  DB_NOT_CONFIGURED: 'قاعدة البيانات غير مهيأة: أضف MONGODB_URI في إعدادات الخادم (Vercel → Environment Variables).',
  DB_UNAVAILABLE: 'تعذر الاتصال بقاعدة البيانات. حاول بعد قليل.',
};

export function errorText(e) {
  if (!e) return '';
  if (e.code === 'PLAN_UPGRADE' && PLUS[e.detail]) return `«${PLUS[e.detail]}» ضمن باقة «بلس». رقّي اشتراكك لفتحها.`;
  if (e.code === 'PLAN_UPGRADE') return `«${PAID[e.detail] ?? 'هذه الميزة'}» ضمن الاشتراك الكامل. اشترك لفتحها.`;
  if (e.code === 'MESSAGES_LIMIT') return `خلصت رسائلك (${e.detail ?? ''}) لهذي الفترة. الرسائل ترجع أول الشهر.`;
  if (e.code === 'PLAN_LIMIT_ITEMS') return `النسخة المجانية حتى ${e.detail ?? 30} صنفاً للبيع. اشترك لإضافة المزيد.`;
  if (e.code === 'PLAN_HISTORY') return `النسخة المجانية تعرض آخر ${e.detail ?? 30} يوماً. اشترك لعرض السجل كاملاً (بياناتك محفوظة).`;
  if (e.code === 'OUT_OF_STOCK' && e.detail) return `«${e.detail}» غير متوفر حالياً — نفد من المخزون.`;
  if (e.code === 'ADVANCE_LIMIT' && e.detail) return `مجموع السحوبات أكبر من راتب الموظف. المتاح للسحب الآن ${Number(e.detail).toLocaleString('en-US')} د.ع.`;
  if (e.code === 'LEAVE_BALANCE' && e.detail) return `رصيد الإجازة السنوية لا يكفي: المتبقي ${e.detail} يوم.`;
  return ERRORS[e.code] ?? e.message ?? 'حدث خطأ';
}

export function fail(e) {
  if (!e?.code) console.error(e);
  // بلا إنترنت: شريط الحالة على شاشة البيع يكفي، لا إشعار خطأ مع كل طلب
  if (e?.code === 'NETWORK' && state.online === false) return;
  if (e?.code === 'NETWORK' && state.pos) { state.online = false; render(); }
  // حساب بانتظار الموافقة: صفحة الاشتراك تشرح الحالة، فلا إشعارات خطأ من طلبات الخلفية
  if (e?.code === 'SUBSCRIPTION_PENDING') {
    if (state.shop) { state.shop.subscription = { ...(state.shop.subscription ?? {}), status: 'pending' }; render(); }
    return;
  }
  // انتهى الاشتراك أثناء العمل: يظهر الشريط فوراً بدل انتظار إعادة التحميل
  if (e?.code === 'SUBSCRIPTION_EXPIRED' && state.shop && state.shop.subscription?.status !== 'expired') {
    state.shop.subscription = { ...(state.shop.subscription ?? {}), status: 'expired', daysLeft: 0 };
  }
  if (e?.code === 'SHOP_DISABLED') {
    // أوقف المزوّد هذا المقهى: شاشة توضيح بدل أخطاء متكررة
    Object.assign(state, { shop: { ...(state.shop ?? {}), disabled: true }, employee: null, modal: null });
    render();
    return;
  }
  if (e?.code === 'NO_SHOP') {
    // انتهى ربط الجهاز بالمقهى (أو سُجّل خروجه من جهاز آخر): العودة لتسجيل الدخول
    Object.assign(state, { shop: null, employee: null, modal: null, view: {}, authPage: 'login' });
    if (typeof history !== 'undefined') history.replaceState(null, '', '#/login');
  }
  toast(errorText(e), 'bad');
}

/** يمنع النقر المزدوج على عمليات الكتابة */
export async function busy(fn) {
  if (state.busy) return undefined;
  state.busy = true;
  render();
  try { return await fn(); } catch (e) { fail(e); return undefined; } finally { state.busy = false; render(); }
}

// ---------------------------------------------------------------- تفويض الأحداث
export function bindEvents(root) {
  root.addEventListener('click', (e) => {
    // اختيار ملف (صورة صنف، وصل، فاتورة): العنصر داخل #app يُستبدل مع أي إعادة رسم (تحديث الطلبات كل 10 ثوانٍ)،
    // فيضيع الاختيار إن طال فتح المعرض. نفتح بدله عنصراً ثابتاً خارج الشاشة المرسومة
    const fileIn = e.target.closest('label')?.querySelector('input[type=file][data-change]') ?? (e.target.matches?.('input[type=file][data-change]') ? e.target : null);
    if (fileIn) { e.preventDefault(); pickFile(fileIn, e); return; }
    const el = e.target.closest('[data-action]');
    if (!el || el.disabled) return;
    if (el.dataset.action === 'modal-back' && e.target !== el) return;
    // رابط داخل عنصر قابل للنقر (مثل واتساب داخل صف): يفتح الرابط ولا يشغّل إجراء الصف
    const link = e.target.closest('a[href]');
    if (link && link !== el && el.contains(link)) return;
    e.preventDefault();
    run(el.dataset.action, el, e);
  });
  root.addEventListener('submit', (e) => {
    const form = e.target.closest('form[data-form]');
    if (!form) return;
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    for (const cb of form.querySelectorAll('input[type=checkbox][name]')) data[cb.name] = cb.checked;
    run(form.dataset.form, form, e, data);
  });
  root.addEventListener('input', (e) => { const el = e.target.closest('[data-input]'); if (el) run(el.dataset.input, el, e); });
  root.addEventListener('change', (e) => { const el = e.target.closest('[data-change]'); if (el) run(el.dataset.change, el, e); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.modal) { state.modal = null; render(); }
    if (actions.keydown) actions.keydown(null, e);
  });
}

function pickFile(src, e) {
  document.getElementById('mc-file-pick')?.remove();
  const inp = document.createElement('input');
  inp.type = 'file'; inp.id = 'mc-file-pick'; inp.hidden = true;
  for (const a of ['accept', 'capture', 'multiple']) if (src.hasAttribute(a)) inp.setAttribute(a, src.getAttribute(a));
  const name = src.dataset.change; const dataset = { ...src.dataset };
  inp.addEventListener('change', () => { run(name, { files: inp.files, dataset, value: '' }, e); inp.remove(); }, { once: true });
  document.body.append(inp);
  inp.click();
}

/** تشغيل إجراء مباشرة (للاختبارات) */
export const runAction = (name, el = { dataset: {} }, e = {}, data = undefined) => run(name, el, e, data, true);

async function run(name, el, e, data, rethrow = false) {
  const fn = actions[name];
  if (!fn) { console.warn('no action', name); return; }
  try { await fn(el, e, data); } catch (err) { if (rethrow) throw err; fail(err); }
}

export const field = (label, input, hint = '') => `<label class="field"><span>${label}</span>${input}${hint ? `<small class="hint">${hint}</small>` : ''}</label>`;
export const initials = (name = '') => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('');
