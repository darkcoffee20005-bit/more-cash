// لوحة مزوّد الخدمة (#/platform): طلبات الاشتراك (موافقة/رفض)، العملاء واشتراكاتهم ونشاطهم، السجل، بيانات التحويل والتفاصيل،
// وأخطاء الخادم. التفعيل والتمديد والإيقاف وكلمة المرور المؤقتة والنسخة الاحتياطية من صف كل عميل.
import { dateTime, esc, localDate } from '../../../shared/format.js';
import { get, post, put } from '../api.js';
import { icon } from '../icons.js';
import { busy, fail, field, modalFrame, on, openModal, render, state, toast } from '../ui.js';
import { openMenuImport } from './menu-import.js';
import { DEFAULT_PRICES } from '../../../shared/plans.js';

const TZ = 180;
const P = () => state.platform ?? (state.platform = { me: undefined, list: null, search: '', tab: 'overview', filter: 'all' });
const ago = (d) => {
  if (!d) return '—';
  const days = Math.floor((Date.now() - new Date(d).getTime()) / 86400_000);
  return days <= 0 ? 'اليوم' : days === 1 ? 'أمس' : `قبل ${days} يوم`;
};
const day = (d) => (d ? localDate(d, TZ) : '—');
const METHOD = { transfer: 'تحويل', cash: 'نقداً', free: 'مجاني' };
const SUB = {
  pending: ['بانتظار الموافقة', 'warn'], active: ['مشترك', 'ok'], trial: ['تجريبي مجاني', 'olive'], expired: ['منتهي', 'bad'], basic: ['مجاني (أساسي)', ''],
};
const subPill = (s) => {
  if (!s) return '';
  if (s.unlimited) return '<span class="pill">حساب المزوّد</span>';
  const [label, cls] = s.auto ? ['تجربة أول 30 يوم', 'olive'] : SUB[s.status] ?? [s.status, ''];
  const tierTag = !s.auto && ['active', 'trial'].includes(s.status) ? ` <span class="pill ${s.tier === 'plus' ? 'ok' : ''}">${s.tier === 'plus' ? 'بلس' : 'الكاملة'}</span>` : '';
  return `<span class="pill ${cls}">${label}</span>${tierTag}${s.until ? `<div class="muted small">${s.status === 'expired' ? 'انتهى' : 'حتى'} ${day(s.until)}${s.daysLeft && s.daysLeft <= 7 ? ` · باقي ${s.daysLeft} يوم` : ''}</div>` : ''}`;
};
const ACTIONS = {
  'request.approve': 'موافقة على طلب', 'request.reject': 'رفض طلب', 'subscription.extend': 'تفعيل/تمديد', 'subscription.stop': 'إيقاف الاشتراك', 'addon.advisor_on': 'تفعيل المستشار الذكي', 'addon.advisor_off': 'إيقاف المستشار الذكي',
  'config.update': 'تعديل الأسعار وبيانات التحويل', 'lead.update': 'متابعة طلب عرض', 'site.update': 'تعديل محتوى الموقع', 'shop.disable': 'إيقاف المقهى', 'shop.enable': 'تفعيل المقهى', 'account.reset_password': 'كلمة مرور مؤقتة', 'backup.download': 'نسخة احتياطية',
};

export async function enterPlatform() {
  const p = P();
  try {
    const me = await get('/api/platform/me');
    p.me = me;
    if (me.email) {
      [p.list, p.errors, p.requests, p.config, p.audit] = await Promise.all([
        get('/api/platform/shops', { search: p.search || undefined }), get('/api/platform/errors'),
        get('/api/platform/requests', { status: 'all' }).catch(() => []), get('/api/platform/config').catch(() => null), get('/api/platform/audit').catch(() => []),
      ]);
      [p.leads, p.site] = await Promise.all([get('/api/platform/leads').catch(() => null), get('/api/platform/site').catch(() => null)]);
    }
  } catch (e) { p.me = { email: null, enabled: false }; fail(e); }
  render();
}

function requestCard(r) {
  return `<div class="card pad stack" style="gap:8px">
    <div class="row wrap"><b style="font-size:1.05rem">${esc(r.shopName ?? '')}</b><span class="muted small">${esc(r.ownerName ?? '')} · <span dir="ltr">${esc(r.email ?? '')}</span></span>
      <span class="spacer"></span><span class="muted small">${dateTime(r.createdAt, TZ)}</span></div>
    <div class="row wrap small" style="gap:14px"><span class="pill ${r.method === 'cash' ? 'warn' : 'olive'}">${METHOD[r.method] ?? r.method}</span><span class="pill ${r.tier === 'plus' ? 'ok' : ''}">${r.tier === 'plus' ? 'بلس' : 'الكاملة'}</span>${r.period ? `<span class="pill">${r.period === 'year' ? 'سنوي' : 'شهري'}</span>` : ''}
      ${r.phone ? `<a href="https://wa.me/${esc(r.phone.replace(/^0/, '964'))}" target="_blank" rel="noopener" dir="ltr">${esc(r.phone)}</a>` : ''}
      ${r.reference ? `<span>رقم الحوالة: <b dir="ltr">${esc(r.reference)}</b></span>` : ''}
      ${r.hasImage ? `<button class="btn sm" data-action="pf-req-image" data-id="${r.id}">${icon('camera', 'sm')} صورة الوصل</button>` : ''}</div>
    ${r.note ? `<p class="small" style="margin:0">«${esc(r.note)}»</p>` : ''}
    <div class="row wrap"><button class="btn primary" data-action="pf-approve" data-id="${r.id}">${icon('check', 'sm')} موافقة وتفعيل</button>
      <button class="btn danger" data-action="pf-reject" data-id="${r.id}">رفض</button></div></div>`;
}

export function platformView() {
  const p = P();
  if (p.me === undefined) return '<div class="auth-panel" style="height:100%"><p class="muted">جارٍ التحميل…</p></div>';
  if (!p.me.email) {
    return `<div class="auth-panel" style="height:100%"><form class="card pad stack" style="width:min(420px,100%)" data-form="platform-login">
      <div class="row">${icon('gear')}<h1 style="font-size:1.3rem">لوحة مزوّد الخدمة</h1></div>
      ${p.me.enabled === false ? '<p class="muted">اللوحة غير مفعّلة على هذا الخادم (PLATFORM_ADMINS).</p>' : '<p class="muted small">للمزوّد فقط. ادخل ببريد وكلمة مرور حسابك المسجّل كمزوّد.</p>'}
      ${field('البريد', '<input name="email" id="pf-email" type="email" dir="ltr" required autocomplete="username">')}
      ${field('كلمة المرور', '<input name="password" id="pf-pass" type="password" required autocomplete="current-password">')}
      <button class="btn primary lg" type="submit" ${state.busy ? 'disabled' : ''}>دخول</button>
      <a class="btn ghost" href="#/">العودة للبرنامج</a></form></div>`;
  }
  const l = p.list;
  const T = l?.totals ?? {};
  const pendingReqs = (p.requests ?? []).filter((r) => r.status === 'pending');
  const newLeads = p.leads?.counts?.new ?? 0;
  const TABS = [['overview', 'نظرة عامة'], ['requests', `طلبات الاشتراك${pendingReqs.length ? ` (${pendingReqs.length})` : ''}`], ['leads', `طلبات العرض${newLeads ? ` (${newLeads})` : ''}`], ['clients', 'العملاء'], ['advisor', `المستشار الذكي${T.advisorOn ? ` (${T.advisorOn})` : ''}`], ['log', 'السجل'], ['site', 'محتوى الموقع'], ['config', 'الأسعار والتحويل'], ['errors', `أخطاء الخادم${p.errors?.count24h ? ` (${p.errors.count24h})` : ''}`]];
  const head = `<div class="page-head"><h1>لوحة المزوّد</h1><span class="muted small" dir="ltr">${esc(p.me.email)}</span>
      <span class="spacer"></span><a class="btn sm" href="/#/site" target="_blank" rel="noopener">${icon('expand', 'sm')} عرض الموقع</a><button class="btn sm" data-action="platform-refresh">${icon('check', 'sm')} تحديث</button>
      <button class="btn sm ghost" data-action="platform-logout">${icon('lock', 'sm')} خروج</button></div>
    ${l ? `<div class="kpis">
      <div class="kpi lead"><span class="label">طلبات تنتظرك</span><b>${T.requests ?? 0}</b><span class="small">${T.freeTier ? 'طلبات اشتراك' : `${T.pending ?? 0} حساب بانتظار الموافقة`}</span></div>
      <div class="kpi"><span class="label">مشتركون</span><b>${T.paying ?? 0}</b><span class="muted small">${T.trial ?? 0} بالتجربة الكاملة</span></div>
      ${T.freeTier ? `<div class="kpi"><span class="label">على النسخة المجانية</span><b>${T.basic ?? 0}</b><span class="muted small">فرصتك: كلّمهم عن الاشتراك</span></div>`
        : `<div class="kpi"><span class="label">منتهية</span><b style="color:${T.expired ? 'var(--bad)' : 'inherit'}">${T.expired ?? 0}</b></div>`}
      <div class="kpi"><span class="label">نشطة آخر 7 أيام</span><b>${T.active7 ?? 0}</b><span class="muted small">من ${T.shops ?? 0} مقهى</span></div></div>
      ${T.approval === false ? '<p class="small" style="color:var(--warn)">الاشتراكات معطّلة على هذا الخادم (REQUIRE_APPROVAL=false): كل حساب يعمل بكل الميزات.</p>' : ''}` : ''}
    <div class="toolbar"><div class="seg wrap-seg">${TABS.map(([k, label]) => `<button class="${p.tab === k ? 'on' : ''}" data-action="pf-tab" data-k="${k}">${label}</button>`).join('')}</div></div>`;
  const body = {
    overview: () => overviewView(p, pendingReqs),
    requests: () => `${pendingReqs.length ? pendingReqs.map(requestCard).join('') : '<div class="empty">لا طلبات اشتراك تنتظر موافقتك</div>'}
      ${(p.requests ?? []).filter((r) => r.status !== 'pending').length ? `<h2 style="margin-top:8px">آخر القرارات</h2><div class="table-wrap"><table><thead><tr><th>المقهى</th><th>الطريقة</th><th>القرار</th><th>المدة</th><th>التاريخ</th><th>ملاحظة</th></tr></thead><tbody>
        ${(p.requests ?? []).filter((r) => r.status !== 'pending').slice(0, 40).map((r) => `<tr><td><b>${esc(r.shopName ?? '')}</b>${r.manual ? ' <span class="pill">من اللوحة</span>' : ''}</td><td>${METHOD[r.method] ?? r.method}</td>
          <td>${r.status === 'approved' ? '<span class="pill ok">موافقة</span>' : '<span class="pill bad">رفض</span>'}</td><td class="small">${r.months ? `${r.months} شهر` : ''}${r.days ? ` ${r.days} يوم` : ''}</td>
          <td class="small">${dateTime(r.decidedAt ?? r.createdAt, TZ)}</td><td class="small">${esc(r.decisionNote ?? r.note ?? '')}</td></tr>`).join('')}</tbody></table></div>` : ''}`,
    clients: () => {
      const rows = (l?.rows ?? []).filter((r) => p.filter === 'all' || (p.filter === 'branch' ? r.branchOf : !r.branchOf && r.subscription?.status === p.filter));
      const F = T.freeTier ? [['all', 'الكل'], ['active', 'مشتركون'], ['trial', 'تجريبي'], ['basic', 'مجاني']] : [['all', 'الكل'], ['pending', 'بانتظار الموافقة'], ['active', 'مشتركون'], ['trial', 'تجريبي'], ['expired', 'منتهية']];
      return `<div class="row wrap"><div class="search-box" style="flex:1">${icon('search', 'sm')}<input type="search" id="pf-search" placeholder="ابحث باسم المقهى أو البريد" value="${esc(p.search)}" data-input="platform-search" autocomplete="off"></div>
        <div class="seg">${F.map(([k, label]) => `<button class="${p.filter === k ? 'on' : ''}" data-action="pf-filter" data-k="${k}">${label}</button>`).join('')}</div></div>
      <div class="table-wrap"><table><thead><tr><th>المقهى</th><th>المالك</th><th>الاشتراك</th><th>التسجيل</th><th>آخر دخول</th><th>آخر بيع</th><th class="num">مبيعات 30 يوم</th><th class="num">أجهزة</th><th></th></tr></thead>
      <tbody>${!l ? '<tr><td colspan="9" class="muted">جارٍ التحميل…</td></tr>' : rows.length ? rows.map((r) => `<tr>
        <td><b>${esc(r.name)}</b>${r.branchOf ? ' <span class="pill">فرع</span>' : ''}${r.pendingRequest ? ' <span class="pill warn">طلب جديد</span>' : ''}${r.disabled ? ` <span class="pill bad" title="${esc(r.disabledReason ?? '')}">موقوف</span>` : ''}</td>
        <td><div>${esc(r.ownerName ?? '')}</div><div class="muted small" dir="ltr">${esc(r.email ?? '')}</div></td>
        <td>${r.branchOf ? '<span class="muted small">يتبع حساب المالك</span>' : subPill(r.subscription)}${r.advisor?.enabled && !r.branchOf ? ` <span class="pill olive" title="${r.advisor.questions} سؤال هذا الشهر">${icon('spark', 'sm')} مستشار</span>` : ''}</td>
        <td class="small">${day(r.createdAt)}</td><td class="small">${ago(r.lastLoginAt)}</td><td class="small">${ago(r.lastSaleAt)}</td>
        <td class="num">${r.sales30}</td><td class="num">${r.devices}</td>
        <td><div class="row wrap" style="justify-content:flex-end;gap:6px">
          ${r.branchOf || r.subscription?.unlimited ? '' : `<button class="btn sm primary" data-action="pf-extend" data-id="${r.id}">تفعيل / تمديد</button>`}
          ${r.branchOf ? '' : advQuick(r)}
          <button class="btn sm" data-action="pf-more" data-id="${r.id}">المزيد</button></div></td></tr>`).join('')
        : '<tr><td colspan="9" class="muted">لا نتائج</td></tr>'}</tbody></table></div>`;
    },
    advisor: () => advisorView(p),
    leads: () => leadsView(p),
    site: () => siteForm(p),
    log: () => `<div class="table-wrap"><table><thead><tr><th>الوقت</th><th>العملية</th><th>المقهى</th><th>التفاصيل</th></tr></thead><tbody>
      ${(p.audit ?? []).map((x) => `<tr><td class="small">${dateTime(x.at, TZ)}</td><td>${ACTIONS[x.action] ?? esc(x.action)}</td>
        <td>${esc(x.shopName ?? l?.rows.find((r) => r.id === x.tenantId)?.name ?? '')}</td>
        <td class="small">${[x.method ? METHOD[x.method] : '', x.months ? `${x.months} شهر` : '', x.days ? `${x.days} يوم` : '', x.until ? `حتى ${day(x.until)}` : '', x.note ? `«${esc(x.note)}»` : ''].filter(Boolean).join(' · ')}</td></tr>`).join('')
        || '<tr><td colspan="4" class="muted">لا عمليات بعد</td></tr>'}</tbody></table></div>`,
    config: () => configForm(p),
    errors: () => `${p.errors ? `<div class="card pad stack"><b>${p.errors.count24h ? `${icon('alert', 'sm')} ${p.errors.count24h} خطأ في الخادم خلال 24 ساعة` : `${icon('check', 'sm')} لا أخطاء في الخادم خلال 24 ساعة`}</b>
      ${p.errors.recent.length ? `<div class="table-wrap"><table><tbody>${p.errors.recent.map((x) => `<tr><td class="small">${dateTime(x.at, TZ)}</td><td class="small" dir="ltr">${esc(x.method ?? '')} ${esc(x.path ?? '')}</td><td class="small" dir="ltr">${esc(x.name)}: ${esc(x.message)}</td><td class="small">${esc(l?.rows.find((r) => r.id === x.tenantId)?.name ?? '')}</td></tr>`).join('')}</tbody></table></div>` : ''}</div>` : ''}`,
  };
  return `<div class="page" style="max-width:1280px;height:100%;overflow:auto">${head}${(body[p.tab] ?? body.requests)()}</div>`;
}

// ---------------------------------------------------------------- نظرة عامة: ما يحتاجك اليوم، ومسار العميل من الموقع للاشتراك
function overviewView(p, pendingReqs) {
  const rows = p.list?.rows ?? [];
  const leads = p.leads?.leads ?? [];
  const c = p.leads?.counts ?? {};
  const since = Date.now() - 30 * 86400_000;
  const recent = leads.filter((l) => new Date(l.createdAt).getTime() >= since);
  const reached = recent.filter((l) => l.status !== 'new').length;
  const won = recent.filter((l) => l.status === 'won').length;
  const expiring = rows.filter((r) => !r.branchOf && r.subscription && !r.subscription.unlimited && ['active', 'trial'].includes(r.subscription.status) && (r.subscription.daysLeft ?? 99) <= 7);
  const waiting = rows.filter((r) => !r.branchOf && r.subscription?.status === 'pending' && !r.pendingRequest);
  // «جاهزون للاشتراك»: مجاني يبيع فعلاً ويحاول ميزات مقفلة أو قرب حد الأصناف، أو تجربته تنتهي — اتصل بهم اليوم
  const ready = rows.filter((r) => r.lead).sort((a, b) => b.lead.score - a.lead.score);
  const todo = [
    [c.new, `${c.new} طلب عرض جديد من الموقع`, 'تواصل معهم على واتساب', 'leads'],
    [pendingReqs.length, `${pendingReqs.length} طلب اشتراك ينتظر موافقتك`, 'راجع الدفع وفعّل الحساب', 'requests'],
    [expiring.length, `${expiring.length} اشتراك أو تجربة تنتهي خلال 7 أيام`, expiring.slice(0, 3).map((r) => r.name).join('، '), 'clients'],
    [waiting.length, `${waiting.length} حساب جديد لم يرسل طلب اشتراك`, 'ذكّرهم بإرسال الطلب أو فعّلهم تجريبياً', 'clients'],
    [p.errors?.count24h, `${p.errors?.count24h} خطأ في الخادم خلال 24 ساعة`, 'افحص التفاصيل', 'errors'],
  ].filter(([n]) => n);
  const funnel = [['طلبات عرض (30 يوم)', recent.length], ['تم التواصل', reached], ['اشتركوا', won]];
  const max = Math.max(1, recent.length);
  return `<div class="grid-2" style="align-items:start">
    <section class="card pad stack"><h2>يحتاج انتباهك</h2>
      ${todo.length ? todo.map(([, t, sub, tab]) => `<button class="pf-todo" data-action="pf-tab" data-k="${tab}">${icon('alert', 'sm')}<span><b>${esc(t)}</b><small>${esc(sub)}</small></span>${icon('arrow', 'sm')}</button>`).join('')
        : `<div class="empty">${icon('check')} كل شي مرتب، ما في شي ينتظرك</div>`}
    </section>
    <section class="card pad stack"><div class="row"><h2 style="margin-inline-end:auto">جاهزون للاشتراك</h2>${ready.length ? `<span class="pill warn">${ready.length}</span>` : ''}</div>
      ${ready.length ? ready.slice(0, 8).map((r) => `<div class="pf-ready"><div><b>${esc(r.name)}</b>${r.referredBy ? ` <span class="pill">دعوة ${esc(r.referredBy)}</span>` : ''}<small>${r.lead.reasons.map(esc).join(' · ')}</small></div>
        <span class="muted small">${esc(r.ownerName ?? '')}</span></div>`).join('')
        : '<p class="muted small" style="margin:0">لا أحد بعد. يظهر هنا المقهى المجاني اللي يبيع بانتظام ويحاول ميزات مدفوعة، أو تجربته تنتهي خلال أسبوع.</p>'}
      <p class="muted small" style="margin:0">اتصل بهم وكلّمهم عن الاشتراك. التفعيل من «العملاء».</p>
    </section>
    <section class="card pad stack"><div class="row"><h2 style="margin-inline-end:auto">من الموقع للاشتراك</h2><span class="pill olive">${recent.length ? Math.round((won / recent.length) * 100) : 0}% تحويل</span></div>
      ${funnel.map(([t, n]) => `<div class="pf-funnel"><span>${t}</span><div class="bar"><i style="width:${Math.round((n / max) * 100)}%"></i></div><b>${n}</b></div>`).join('')}
      <p class="muted small" style="margin:0">كل الطلبات: ${c.new ?? 0} جديد · ${c.contacted ?? 0} تم التواصل · ${c.won ?? 0} اشترك · ${c.lost ?? 0} لم يكمل</p>
      <div class="row wrap"><button class="btn sm" data-action="pf-tab" data-k="leads">طلبات العرض</button><button class="btn sm" data-action="pf-tab" data-k="site">محتوى الموقع</button>
        <button class="btn sm" data-action="pf-tab" data-k="config">الأسعار</button><a class="btn sm" href="/#/site" target="_blank" rel="noopener">${icon('expand', 'sm')} عرض الموقع</a></div>
    </section>
    <section class="card pad stack"><h2>الموقع الآن</h2>
      <p style="margin:0">الأسعار: <b>${(p.config?.plans?.month ?? 50000).toLocaleString('en-US')}</b> د.ع شهرياً · <b>${(p.config?.plans?.year ?? 600000).toLocaleString('en-US')}</b> د.ع سنوياً</p>
      <p style="margin:0">«يثقون بمور كاش»: <b>${p.site?.trusted?.length ?? 0}</b> مقهى · آراء العملاء: <b>${p.site?.testimonials?.length ?? 0}</b>${!(p.site?.trusted?.length) ? ' <span class="pill warn">تظهر مستطيلات فارغة</span>' : ''}</p>
      <p style="margin:0">واتساب الموقع: ${p.config?.whatsapp ? `<span dir="ltr">${esc(p.config.whatsapp)}</span>` : '<span class="muted">رقم الدعم الافتراضي للخادم</span> <button class="link-btn" data-action="pf-tab" data-k="config">غيّره</button>'}</p>
    </section>
  </div>`;
}

// ---------------------------------------------------------------- طلبات «احجز عرضك المجاني» من الموقع
const LEAD = { new: ['جديد', 'warn'], contacted: ['تم التواصل', 'olive'], won: ['اشترك', 'ok'], lost: ['لم يكمل', ''] };
function leadsView(p) {
  const d = p.leads;
  if (!d) return '<p class="muted">جارٍ التحميل…</p>';
  const f = p.leadFilter ?? 'new';
  const q = (p.leadQ ?? '').trim();
  const rows = d.leads.filter((l) => (f === 'all' || l.status === f) && (!q || [l.name, l.shop, l.phone, l.city, l.shopName].some((v) => String(v ?? '').includes(q))));
  const waText = (l) => encodeURIComponent(`مرحباً ${l.name}، معك فريق مور كاش بخصوص طلب العرض المجاني لـ${l.shop}.`);
  return `<div class="toolbar"><input type="search" id="pf-lead-q" class="grow" placeholder="ابحث بالاسم أو المحل أو الرقم أو المدينة" value="${esc(p.leadQ ?? '')}" data-input="pf-lead-q" autocomplete="off" style="max-width:340px">
    <button class="btn sm" data-action="pf-lead-csv">${icon('download', 'sm')} تصدير CSV</button></div>
  <div class="toolbar"><div class="seg">${[['new', 'جديد'], ['contacted', 'تم التواصل'], ['won', 'اشترك'], ['lost', 'لم يكمل'], ['all', 'الكل']].map(([k, t]) =>
      `<button class="${f === k ? 'on' : ''}" data-action="pf-lead-filter" data-k="${k}">${t}${k !== 'all' && d.counts[k] ? ` (${d.counts[k]})` : ''}</button>`).join('')}</div></div>
    ${rows.length ? `<div class="table-wrap"><table><thead><tr><th>التاريخ</th><th>الاسم</th><th>المحل</th><th>النوع</th><th class="num">فروع</th><th>المدينة</th><th>الهاتف</th><th>ملاحظة</th><th>الحالة</th><th></th></tr></thead><tbody>
      ${rows.map((l) => `<tr><td class="small">${dateTime(l.createdAt, TZ)}</td><td><b>${esc(l.name)}</b></td><td>${esc(l.shop)}</td><td class="small">${esc(l.typeName)}</td>
        <td class="num">${l.branches}</td><td class="small">${esc(l.city ?? '')}${l.when ? `<div class="muted">${esc(l.when)}</div>` : ''}</td>
        <td><a href="https://wa.me/${esc(l.phone.replace(/^0/, '964'))}?text=${waText(l)}" target="_blank" rel="noopener" dir="ltr">${esc(l.phone)}</a></td>
        <td class="small" style="max-width:220px">${esc(l.note ?? '')}${l.adminNote ? `<div class="muted">ملاحظتك: ${esc(l.adminNote)}</div>` : ''}</td>
        <td><select data-change="pf-lead-status" data-id="${esc(l.id)}" aria-label="حالة الطلب">${Object.entries(LEAD).map(([k, [t]]) => `<option value="${k}" ${l.status === k ? 'selected' : ''}>${t}</option>`).join('')}</select>
          ${l.shopName ? `<div class="small" style="margin-top:4px">${icon('check', 'sm')} ${esc(l.shopName)}</div>` : ''}</td>
        <td><button class="btn sm" data-action="pf-lead-open" data-id="${esc(l.id)}">متابعة</button></td></tr>`).join('')}
      </tbody></table></div>` : '<p class="muted">لا طلبات هنا. الطلبات تصل من صفحة «احجز عرضك المجاني» في الموقع.</p>'}`;
}

// ---------------------------------------------------------------- «يثقون بمور كاش» وآراء العملاء في الموقع
function siteForm(p) {
  const c = p.siteDraft ?? (p.siteDraft = structuredClone(p.site ?? { trusted: [], testimonials: [] }));
  return `<div class="grid-2" style="align-items:start">
    <section class="card pad stack"><div class="row"><h2 style="margin-inline-end:auto">يثقون بمور كاش</h2>
      <button type="button" class="btn sm" data-action="pf-site-add" data-k="trusted">${icon('plus', 'sm')} مقهى</button></div>
      <p class="muted small" style="margin:0">أسماء المقاهي التي تستخدم البرنامج (بموافقتها). بدونها تظهر مستطيلات «مقهاك هنا».</p>
      ${c.trusted.map((t, i) => `<div class="row">${field('الاسم', `<input id="st-t-${i}" value="${esc(t.name ?? '')}" maxlength="40" data-input="pf-site" data-k="trusted" data-i="${i}" data-f="name">`)}
        ${field('المدينة', `<input id="st-c-${i}" value="${esc(t.city ?? '')}" maxlength="30" data-input="pf-site" data-k="trusted" data-i="${i}" data-f="city">`)}
        <button type="button" class="icon-btn" data-action="pf-site-del" data-k="trusted" data-i="${i}" aria-label="حذف">${icon('trash', 'sm')}</button></div>`).join('')}
    </section>
    <section class="card pad stack"><div class="row"><h2 style="margin-inline-end:auto">آراء العملاء</h2>
      <button type="button" class="btn sm" data-action="pf-site-add" data-k="testimonials">${icon('plus', 'sm')} رأي</button></div>
      <p class="muted small" style="margin:0">آراء حقيقية فقط، بإذن أصحابها.</p>
      ${c.testimonials.map((t, i) => `<div class="card pad stack" style="gap:8px;box-shadow:none"><div class="grid-2">
        ${field('الاسم', `<input id="st-n-${i}" value="${esc(t.name ?? '')}" maxlength="40" data-input="pf-site" data-k="testimonials" data-i="${i}" data-f="name">`)}
        ${field('المقهى والمدينة', `<input id="st-s-${i}" value="${esc(t.shop ?? '')}" maxlength="60" data-input="pf-site" data-k="testimonials" data-i="${i}" data-f="shop">`)}</div>
        <div class="row">${field('الرأي', `<textarea id="st-q-${i}" rows="2" maxlength="300" data-input="pf-site" data-k="testimonials" data-i="${i}" data-f="quote">${esc(t.quote ?? '')}</textarea>`)}
        <button type="button" class="icon-btn" data-action="pf-site-del" data-k="testimonials" data-i="${i}" aria-label="حذف">${icon('trash', 'sm')}</button></div></div>`).join('')}
    </section>
    <button class="btn primary lg" data-action="pf-site-save" ${state.busy ? 'disabled' : ''}>حفظ ونشر على الموقع</button></div>`;
}

// قراءة السعر كما يكتبه المزوّد: أرقام عربية أو لاتينية، مع فواصل أو بدونها
const priceNum = (v) => Number(String(v ?? '').replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 0x0660).replace(/[۰-۹]/g, (d) => d.charCodeAt(0) - 0x06f0).replace(/\D/g, ''));
function planHint(plans, [mk, yk, name] = ['month', 'year', 'الكاملة']) {
  const m = priceNum(plans?.[mk] ?? DEFAULT_PRICES[mk]);
  const y = priceNum(plans?.[yk] ?? DEFAULT_PRICES[yk]);
  if (!m || !y) return '<span style="color:var(--bad)">اكتب السعرين بالدينار</span>';
  // قرار المالك 2026-12-06: بلا خصم — السنوي = 12 شهر، والموقع ما يعرض أي «توفير»
  return `«${name}»: ${m.toLocaleString('en-US')} د.ع شهرياً · ${y.toLocaleString('en-US')} د.ع سنوياً · ${y === m * 12
    ? 'بلا خصم (السنوي = 12 شهر)'
    : `<span style="color:var(--warn)">السنوي لازم يكون ${(m * 12).toLocaleString('en-US')} حتى يكون بلا خصم</span>`}`;
}
const PLUS_KEYS = ['plusMonth', 'plusYear', 'بلس'];

function configForm(p) {
  const c = p.cfgDraft ?? (p.cfgDraft = structuredClone(p.config ?? { price: '', details: '', methods: [], whatsapp: '' }));
  if (!c.methods.length) c.methods.push({ label: '', value: '', holder: '' });
  return `<div class="grid-2" style="align-items:start"><section class="card pad stack">
      <h2>الأسعار وما يراه العميل</h2>
      <div class="grid-2">
        ${field('السعر الشهري (د.ع)', `<input id="cf-pm" value="${c.plans?.month ?? 50000}" inputmode="numeric" dir="ltr" maxlength="9" data-input="pf-cfg-plan" data-k="month">`)}
        ${field('السعر السنوي (د.ع)', `<input id="cf-py" value="${c.plans?.year ?? 600000}" inputmode="numeric" dir="ltr" maxlength="10" data-input="pf-cfg-plan" data-k="year">`)}</div>
      <p class="small" style="margin:0" id="cf-plan-hint">${planHint(c.plans)}</p>
      <div class="grid-2">
        ${field('«بلس» شهرياً (د.ع)', `<input id="cf-ppm" value="${c.plans?.plusMonth ?? DEFAULT_PRICES.plusMonth}" inputmode="numeric" dir="ltr" maxlength="9" data-input="pf-cfg-plan" data-k="plusMonth">`)}
        ${field('«بلس» سنوياً (د.ع)', `<input id="cf-ppy" value="${c.plans?.plusYear ?? DEFAULT_PRICES.plusYear}" inputmode="numeric" dir="ltr" maxlength="10" data-input="pf-cfg-plan" data-k="plusYear">`)}</div>
      <p class="small" style="margin:0" id="cf-plus-hint">${planHint(c.plans, PLUS_KEYS)}</p>
      <p class="muted small" style="margin:0">نفس السعر يظهر في الموقع (قسم الأسعار) وفي صفحة الاشتراك داخل البرنامج.</p>
      ${field('التفاصيل', `<textarea id="cf-details" rows="5" maxlength="1200" data-input="pf-cfg" data-k="details">${esc(c.details ?? '')}</textarea>`, 'ما يشمله الاشتراك، والمدة، وأي شرط')}
      ${field('واتساب للتواصل (الموقع وصفحة الاشتراك)', `<input id="cf-wa" value="${esc(c.whatsapp ?? '')}" inputmode="tel" dir="ltr" maxlength="20" placeholder="9647…" data-input="pf-cfg" data-k="whatsapp">`)}
    </section><section class="card pad stack"><div class="row"><h2 style="margin-inline-end:auto">طرق الدفع وبيانات التحويل</h2>
      <button type="button" class="btn sm" data-action="pf-cfg-add">${icon('plus', 'sm')} طريقة</button></div>
      ${c.methods.map((m, i) => `<div class="card pad stack" style="gap:8px;box-shadow:none"><div class="grid-2">
        ${field('الطريقة', `<input id="cf-l-${i}" value="${esc(m.label)}" maxlength="40" placeholder="زين كاش، كي كارد، حساب مصرفي" data-input="pf-cfg-m" data-i="${i}" data-k="label">`)}
        ${field('الرقم', `<input id="cf-v-${i}" value="${esc(m.value)}" maxlength="80" dir="ltr" data-input="pf-cfg-m" data-i="${i}" data-k="value">`)}</div>
        <div class="row">${field('باسم (اختياري)', `<input id="cf-h-${i}" value="${esc(m.holder ?? '')}" maxlength="60" data-input="pf-cfg-m" data-i="${i}" data-k="holder">`)}
          <button type="button" class="icon-btn" data-action="pf-cfg-del" data-i="${i}" aria-label="حذف الطريقة">${icon('trash', 'sm')}</button></div></div>`).join('')}
      <p class="muted small" style="margin:0">لا تُكتب هذه البيانات في الكود: تحفظها هنا وتغيّرها متى شئت، وتظهر فوراً لكل عميل في صفحة الاشتراك.</p>
      <button class="btn primary lg" data-action="pf-cfg-save" ${state.busy ? 'disabled' : ''}>حفظ الأسعار وبيانات التحويل</button></section></div>`;
}

const durationFields = (preset = 1) => `<div class="grid-2">
    ${field('أشهر', `<select name="months" id="pf-months">${[0, 1, 2, 3, 6, 12].map((n) => `<option value="${n}" ${n === preset ? 'selected' : ''}>${n ? `${n} ${n === 1 ? 'شهر' : n === 2 ? 'شهران' : 'أشهر'}` : 'بلا أشهر'}</option>`).join('')}</select>`)}
    ${field('أيام إضافية', '<input name="days" id="pf-days" inputmode="numeric" value="0" maxlength="3">', 'مثلاً 14 للتجربة')}</div>`;

/** اختيار الباقة عند التفعيل: الكاملة أو بلس (2026-12-07) */
const tierSeg = (cur) => `<div class="field"><span class="label">الباقة</span><div class="seg">${[['full', 'الكاملة'], ['plus', 'بلس']].map(([k, t]) => `<button type="button" class="${cur === k ? 'on' : ''}" data-action="pf-tier" data-k="${k}">${t}</button>`).join('')}</div></div>`;

export const modals = {
  'pf-lead'(s) {
    const l = (P().leads?.leads ?? []).find((x) => x.id === s.modal.id);
    if (!l) return '';
    const shops = (P().list?.rows ?? []).filter((r) => !r.branchOf);
    return modalFrame({ title: `متابعة ${esc(l.name)}`, sub: `${esc(l.shop)} · ${esc(l.typeName)}${l.city ? ` · ${esc(l.city)}` : ''}`, body: `<form class="stack" data-form="pf-lead-save">
      <div class="grid-2">${field('الحالة', `<select name="status" id="pl-status">${Object.entries(LEAD).map(([k, [t]]) => `<option value="${k}" ${l.status === k ? 'selected' : ''}>${t}</option>`).join('')}</select>`)}
        ${field('حساب المقهى (إن اشترك)', `<select name="tenantId" id="pl-shop"><option value="">— غير مرتبط —</option>${shops.map((r) => `<option value="${esc(r.id)}" ${l.tenantId === r.id ? 'selected' : ''}>${esc(r.name)} · ${esc(r.email ?? '')}</option>`).join('')}</select>`)}</div>
      ${field('ملاحظتك', `<textarea name="adminNote" id="pl-note" rows="3" maxlength="500" placeholder="مثلاً: موعد العرض الأحد 4 العصر">${esc(l.adminNote ?? '')}</textarea>`)}
      ${l.note ? `<p class="small muted" style="margin:0">ملاحظة الزبون: ${esc(l.note)}</p>` : ''}
      <button class="btn primary lg" type="submit" ${s.busy ? 'disabled' : ''}>حفظ</button></form>` });
  },
  'pf-approve'(s) {
    const r = (P().requests ?? []).find((x) => x.id === s.modal.id);
    return modalFrame({ title: `تفعيل ${r?.shopName ?? ''}`, sub: `${METHOD[r?.method] ?? ''}${r?.period ? ` · ${r.period === 'year' ? 'سنوي' : 'شهري'}` : ''}${r?.reference ? ` · ${esc(r.reference)}` : ''}`, body: `<form class="stack" data-form="pf-approve-submit">
      <p class="small" style="margin:0">يبدأ من نهاية الاشتراك الحالي إن لم ينتهِ، وإلا من اليوم.</p>
      ${tierSeg(s.modal.tier ?? r?.tier ?? 'full')}
      ${durationFields(r?.period === 'year' ? 12 : 1)}
      <label class="check"><input type="checkbox" name="free" id="pf-free"> مجاني (تجريبي) بلا دفع</label>
      ${field('ملاحظة (اختياري)', '<input name="note" id="pf-note" maxlength="200" placeholder="مثلاً: وصل سليم">')}
      <button class="btn primary lg" type="submit" ${s.busy ? 'disabled' : ''}>${icon('check', 'sm')} موافقة وتفعيل</button></form>` });
  },
  'pf-reject'(s) {
    return modalFrame({ title: 'رفض الطلب', body: `<form class="stack" data-form="pf-reject-submit">
      ${field('السبب (يظهر للعميل)', '<input name="note" id="pf-rnote" required maxlength="200" placeholder="مثلاً: لم يصل التحويل، أرسل الوصل مرة ثانية">')}
      <button class="btn danger solid lg" type="submit" ${s.busy ? 'disabled' : ''}>رفض</button></form>` });
  },
  'pf-extend'(s) {
    const r = P().list?.rows.find((x) => x.id === s.modal.id);
    return modalFrame({ title: `تفعيل / تمديد ${r?.name ?? ''}`, sub: r?.subscription?.until ? `الاشتراك الحالي حتى ${day(r.subscription.until)}` : 'لا اشتراك بعد', body: `<form class="stack" data-form="pf-extend-submit">
      <div class="seg">${Object.entries(METHOD).map(([k, label]) => `<button type="button" class="${(s.modal.method ?? 'cash') === k ? 'on' : ''}" data-action="pf-extend-method" data-k="${k}">${label}</button>`).join('')}</div>
      ${tierSeg(s.modal.tier ?? r?.subscription?.tier ?? 'full')}
      ${durationFields(s.modal.method === 'free' ? 0 : 1)}
      ${field('ملاحظة', '<input name="note" id="pf-enote" maxlength="200" placeholder="مثلاً: استلمت 25,000 نقداً">')}
      <button class="btn primary lg" type="submit" ${s.busy ? 'disabled' : ''}>${icon('check', 'sm')} تفعيل</button></form>` });
  },
  'pf-more'(s) {
    const r = P().list?.rows.find((x) => x.id === s.modal.id);
    if (!r) return '';
    return modalFrame({ title: r.name, sub: `${esc(r.ownerName ?? '')} · <span dir="ltr">${esc(r.email ?? '')}</span>`, body: `<div class="stack">
      <div class="r-line"><span>الاشتراك</span><span>${r.branchOf ? 'فرع يتبع حساب المالك' : subPill(r.subscription)}</span></div>
      <div class="r-line"><span>التسجيل</span><span>${dateTime(r.createdAt, TZ)}</span></div>
      <div class="r-line"><span>آخر دخول بالحساب</span><span>${r.lastLoginAt ? dateTime(r.lastLoginAt, TZ) : '—'}</span></div>
      <div class="r-line"><span>آخر بيع</span><span>${r.lastSaleAt ? dateTime(r.lastSaleAt, TZ) : '—'}</span></div>
      <div class="r-line"><span>مبيعات 30 يوم · أجهزة</span><span>${r.sales30} · ${r.devices}</span></div>
      ${r.branchOf ? '' : advisorBox(r)}
      <div class="row wrap" style="margin-top:8px">
        <button class="btn" data-action="pf-backup" data-id="${r.id}">${icon('download', 'sm')} نسخة احتياطية</button>
        <button class="btn" data-action="platform-reset" data-id="${r.id}">كلمة مرور مؤقتة</button>
        <button class="btn" data-action="pf-menu" data-id="${r.id}">${icon('cup', 'sm')} ربط المنيو</button>
        ${!r.branchOf && !r.subscription?.unlimited && ['active', 'trial'].includes(r.subscription?.status) ? `<button class="btn danger" data-action="pf-stop" data-id="${r.id}">إيقاف الاشتراك الآن</button>` : ''}
        ${r.disabled ? `<button class="btn" data-action="platform-enable" data-id="${r.id}">إلغاء حظر المقهى</button><button class="btn danger solid" data-action="pf-delete" data-id="${r.id}">${icon('trash', 'sm')} حذف نهائياً</button>` : `<button class="btn ghost danger" data-action="platform-disable" data-id="${r.id}">حظر المقهى كلياً</button>`}</div>
      <p class="muted small" style="margin:0">إيقاف الاشتراك: يقرأ تقاريره ولا يبيع حتى التجديد. الحظر: لا دخول إطلاقاً. الحذف النهائي (للحسابات التجريبية): متاح بعد الحظر فقط.</p></div>` });
  },
  'pf-delete'(s) {
    const r = P().list?.rows.find((x) => x.id === s.modal.id);
    if (!r) return '';
    const branches = (P().list?.rows ?? []).filter((x) => x.branchOf === r.id);
    return modalFrame({ title: `حذف ${r.name} نهائياً`, body: `<form class="stack" data-form="pf-delete-submit">
      <p style="margin:0">يُحذف المقهى وكل بياناته${r.branchOf ? '' : ` وحساب <b dir="ltr">${esc(r.email ?? '')}</b>${branches.length ? ` و${branches.length} فرع` : ''}`}: المبيعات، الأصناف، الموظفون، الأجهزة. <b>لا يمكن التراجع.</b></p>
      <p class="muted small" style="margin:0">نزّل نسخة احتياطية أولاً إن احتجت البيانات.</p>
      ${field(`اكتب اسم المقهى للتأكيد: «${esc(r.name)}»`, '<input name="confirm" id="pf-del-confirm" required autocomplete="off">')}
      <button class="btn danger solid lg" type="submit" ${s.busy ? 'disabled' : ''}>${icon('trash', 'sm')} حذف نهائياً</button></form>` });
  },
  'pf-image'(s) {
    return modalFrame({ title: 'صورة الوصل', cls: 'wide', body: s.modal.src ? `<img src="${s.modal.src}" alt="وصل التحويل" style="max-width:100%;border-radius:12px">` : '<p class="muted">جارٍ التحميل…</p>' });
  },
  'platform-disable'(s) {
    const r = P().list?.rows.find((x) => x.id === s.modal.id);
    return modalFrame({ title: `حظر ${r?.name ?? ''}`, body: `<form class="stack" data-form="platform-disable-submit">
      <p>لن يستطيع المقهى البيع أو الدخول حتى تلغي الحظر. البيانات تبقى محفوظة.</p>
      ${field('السبب (يظهر لك فقط)', '<input name="reason" id="pf-reason" required maxlength="120" placeholder="مثلاً: إساءة استخدام">')}
      <button class="btn danger solid lg" type="submit" ${s.busy ? 'disabled' : ''}>حظر المقهى</button></form>` });
  },
  'platform-temp'(s) {
    const m = s.modal;
    return modalFrame({ title: 'كلمة مرور مؤقتة', body: `
      <p>أعطِ صاحب المقهى (<b dir="ltr">${esc(m.email)}</b>) هذه الكلمة. ستُطلب منه تغييرها، وقد سُجّل خروج كل أجهزته.</p>
      <div class="card pad" style="text-align:center;font-family:var(--font-display);font-size:1.8rem;letter-spacing:.08em" dir="ltr">${esc(m.temp)}</div>
      <p class="muted small">لن تظهر مرة أخرى. انسخها الآن.</p>`,
    foot: '<button class="btn primary" data-action="platform-copy">نسخ</button><button class="btn" data-action="close-modal">تم</button>' });
  },
};

const duration = (d) => {
  const months = Number(d.months) || 0;
  const days = Number(String(d.days ?? '0').replace(/[^\d]/g, '')) || 0;
  if (!months && !days) throw new Error('اختر مدة: أشهر أو أيام');
  return { months, days };
};

on({
  'platform-login': (_el, _e, d) => busy(async () => {
    await post('/api/platform/login', { email: d.email, password: d.password });
    await enterPlatform();
  }),
  'platform-logout': () => busy(async () => { await post('/api/platform/logout', {}); state.platform = null; await enterPlatform(); }),
  'platform-refresh': () => enterPlatform(),
  'pf-tab': (el) => { P().tab = el.dataset.k; render(); },
  'pf-filter': (el) => { P().filter = el.dataset.k; render(); },
  'platform-search': (el) => {
    const p = P();
    p.search = el.value;
    clearTimeout(p.timer);
    p.timer = setTimeout(() => enterPlatform(), 300);
  },
  'pf-approve': (el) => openModal({ type: 'pf-approve', id: el.dataset.id }),
  'pf-approve-submit': (_el, _e, d) => busy(async () => {
    const req = (P().requests ?? []).find((x) => x.id === state.modal.id);
    await post(`/api/platform/requests/${state.modal.id}/approve`, { ...duration(d), free: d.free === 'on', note: d.note || null, tier: state.modal.tier ?? req?.tier ?? 'full' });
    state.modal = null;
    toast('فُعّل الاشتراك', 'ok');
    await enterPlatform();
  }),
  'pf-reject': (el) => openModal({ type: 'pf-reject', id: el.dataset.id }),
  'pf-reject-submit': (_el, _e, d) => busy(async () => {
    await post(`/api/platform/requests/${state.modal.id}/reject`, { note: d.note });
    state.modal = null;
    toast('رُفض الطلب', 'ok');
    await enterPlatform();
  }),
  'pf-req-image': (el) => busy(async () => {
    openModal({ type: 'pf-image', src: null });
    const r = await get(`/api/platform/requests/${el.dataset.id}/image`);
    if (state.modal?.type === 'pf-image') { state.modal.src = `data:${r.mediaType};base64,${r.image}`; render(); }
  }),
  'pf-extend': (el) => openModal({ type: 'pf-extend', id: el.dataset.id, method: 'cash' }),
  'pf-extend-method': (el) => { state.modal.method = el.dataset.k; render(); },
  'pf-tier': (el) => { state.modal.tier = el.dataset.k === 'plus' ? 'plus' : 'full'; render(); },
  'pf-extend-submit': (_el, _e, d) => busy(async () => {
    const row = P().list?.rows.find((x) => x.id === state.modal.id);
    const r = await post(`/api/platform/shops/${state.modal.id}/subscription`, { ...duration(d), method: state.modal.method ?? 'cash', note: d.note || null, tier: state.modal.tier ?? row?.subscription?.tier ?? 'full' });
    state.modal = null;
    toast(`فُعّل حتى ${day(r.until)}`, 'ok');
    await enterPlatform();
  }),
  'pf-more': (el) => openModal({ type: 'pf-more', id: el.dataset.id }),
  // تشغيل/إيقاف المستشار بلمسة من الجدول: التشغيل شهر واحد بحد المقهى السابق، والإيقاف بتأكيد
  'pf-adv-quick': (el) => {
    const r = P().list?.rows.find((x) => x.id === el.dataset.id);
    if (!r) return;
    const enabled = el.dataset.on === '1';
    if (!enabled && !window.confirm(`إيقاف المستشار الذكي لـ«${r.name}»؟`)) return;
    return busy(async () => {
      await post(`/api/platform/shops/${encodeURIComponent(r.id)}/advisor`, { enabled, months: 1, limit: r.advisor?.limit ?? null });
      toast(enabled ? `شُغّل المستشار لـ«${r.name}» لمدة شهر` : `أُوقف المستشار لـ«${r.name}»`, 'ok');
      await enterPlatform();
    });
  },
  'pf-adv-filter': (el) => { P().advFilter = el.dataset.k; render(); },
  'pf-advisor': (_el, _e, d) => busy(async () => {
    const id = state.modal.id;
    const enabled = d.enabled === 'on';
    await post(`/api/platform/shops/${encodeURIComponent(id)}/advisor`, { enabled, months: Number(d.months || 0), limit: d.limit ? Number(d.limit) : null });
    toast(enabled ? 'فُعّل المستشار الذكي' : 'أُوقف المستشار الذكي', 'ok');
    await enterPlatform();
    openModal({ type: 'pf-more', id });
  }),
  'pf-menu': (el) => {
    const r = P().list?.rows.find((x) => x.id === el.dataset.id);
    if (r) openMenuImport({ kind: 'platform', tenantId: r.id, shopName: r.name });
  },
  'pf-delete': (el) => openModal({ type: 'pf-delete', id: el.dataset.id }),
  'pf-delete-submit': (_el, _e, d) => busy(async () => {
    const id = state.modal.id;
    const r = await post(`/api/platform/shops/${encodeURIComponent(id)}/delete`, { confirm: d.confirm });
    state.modal = null;
    toast(`حُذف ${r.shops.join('، ')}`, 'ok');
    await enterPlatform();
  }),
  'pf-stop': (el) => busy(async () => {
    const p = P();
    if (p.confirmStop !== el.dataset.id) { p.confirmStop = el.dataset.id; toast('اضغط مرة أخرى لإيقاف الاشتراك الآن'); return; }
    p.confirmStop = null;
    await post(`/api/platform/shops/${el.dataset.id}/subscription`, { action: 'stop' });
    state.modal = null;
    toast('أُوقف الاشتراك', 'ok');
    await enterPlatform();
  }),
  'pf-backup': (el) => busy(async () => {
    const data = await get(`/api/platform/shops/${el.dataset.id}/backup`);
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `morecash-${(data.tenant?.name ?? 'shop').replace(/[^\p{L}\p{N}]+/gu, '-')}-${localDate(Date.now(), TZ)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast('نُزّلت النسخة الاحتياطية', 'ok');
  }),
  'pf-lead-filter': (el) => { P().leadFilter = el.dataset.k; render(); },
  'pf-lead-q': (el) => { P().leadQ = el.value; clearTimeout(P().lqTimer); P().lqTimer = setTimeout(render, 200); },
  'pf-lead-open': (el) => openModal({ type: 'pf-lead', id: el.dataset.id }),
  'pf-lead-save': (_el, _e, d) => busy(async () => {
    // ربط الطلب بمقهى يعني أنه اشترك، إلا إن اختار المزوّد «لم يكمل» صراحة
    const status = d.tenantId && ['new', 'contacted'].includes(d.status) ? 'won' : d.status;
    await post(`/api/platform/leads/${state.modal.id}`, { status, adminNote: d.adminNote || null, tenantId: d.tenantId || null });
    state.modal = null;
    P().leads = await get('/api/platform/leads');
    toast('حُفظت المتابعة', 'ok');
  }),
  'pf-lead-csv': () => {
    const rows = P().leads?.leads ?? [];
    const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const head = ['التاريخ', 'الاسم', 'المحل', 'النوع', 'الفروع', 'المدينة', 'الوقت المناسب', 'الهاتف', 'ملاحظة الزبون', 'الحالة', 'ملاحظتك', 'حساب المقهى'];
    const lines = rows.map((l) => [dateTime(l.createdAt, TZ), l.name, l.shop, l.typeName, l.branches, l.city, l.when, l.phone, l.note, LEAD[l.status]?.[0] ?? l.status, l.adminNote, l.shopName].map(cell).join(','));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([`\ufeff${[head.map(cell).join(','), ...lines].join('\n')}`], { type: 'text/csv;charset=utf-8' }));
    a.download = `morecash-leads-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast(`صُدّر ${rows.length} طلب`, 'ok');
  },
  'pf-lead-status': (el) => busy(async () => {
    await post(`/api/platform/leads/${el.dataset.id}`, { status: el.value });
    P().leads = await get('/api/platform/leads');
    toast('حُدّثت حالة الطلب', 'ok');
    render();
  }),
  'pf-site': (el) => { P().siteDraft[el.dataset.k][Number(el.dataset.i)][el.dataset.f] = el.value; },
  'pf-site-add': (el) => { P().siteDraft[el.dataset.k].push({}); render(); },
  'pf-site-del': (el) => { P().siteDraft[el.dataset.k].splice(Number(el.dataset.i), 1); render(); },
  'pf-site-save': () => busy(async () => {
    const c = P().siteDraft;
    const trusted = c.trusted.filter((t) => t.name?.trim());
    const testimonials = c.testimonials.filter((t) => t.name?.trim() || t.quote?.trim());
    P().site = await put('/api/platform/site', { trusted, testimonials });
    P().siteDraft = null;
    toast('حُفظ محتوى الموقع', 'ok');
    render();
  }),
  'pf-cfg': (el) => { P().cfgDraft[el.dataset.k] = el.value; },
  'pf-cfg-plan': (el) => {
    const c = P().cfgDraft;
    c.plans = { ...(c.plans ?? {}), [el.dataset.k]: el.value };
    const h = document.getElementById('cf-plan-hint');
    if (h) h.innerHTML = planHint(c.plans);
    const hp = document.getElementById('cf-plus-hint');
    if (hp) hp.innerHTML = planHint(c.plans, PLUS_KEYS);
  },
  'pf-cfg-m': (el) => { P().cfgDraft.methods[Number(el.dataset.i)][el.dataset.k] = el.value; },
  'pf-cfg-add': () => { P().cfgDraft.methods.push({ label: '', value: '', holder: '' }); render(); },
  'pf-cfg-del': (el) => { P().cfgDraft.methods.splice(Number(el.dataset.i), 1); render(); },
  'pf-cfg-save': () => busy(async () => {
    const c = P().cfgDraft;
    const methods = c.methods.filter((m) => m.label.trim() || m.value.trim());
    if (methods.some((m) => !m.label.trim() || !m.value.trim())) throw new Error('أكمل اسم الطريقة ورقمها، أو احذف السطر');
    const pick = (k) => priceNum(c.plans?.[k] ?? DEFAULT_PRICES[k]);
    const plans = { month: pick('month'), year: pick('year'), plusMonth: pick('plusMonth'), plusYear: pick('plusYear') };
    if ([plans.month, plans.year, plans.plusMonth, plans.plusYear].some((v) => v < 1000)) throw new Error('اكتب الأسعار الشهرية والسنوية بالدينار (1,000 على الأقل)');
    if (plans.month > 100_000_000 || plans.plusMonth > 100_000_000 || plans.year > 1_000_000_000 || plans.plusYear > 1_000_000_000) throw new Error('السعر كبير جداً: الشهري حتى 100 مليون، والسنوي حتى مليار دينار');
    P().config = await put('/api/platform/config', { price: c.price, details: c.details, whatsapp: c.whatsapp || null, methods, plans });
    P().site = await get('/api/platform/site').catch(() => P().site);
    P().cfgDraft = null;
    toast('حُفظت الأسعار وبيانات التحويل', 'ok');
    render();
  }),
  'platform-enable': (el) => busy(async () => { await post(`/api/platform/shops/${el.dataset.id}/enable`, {}); state.modal = null; toast('أُلغي الحظر', 'ok'); await enterPlatform(); }),
  'platform-disable': (el) => openModal({ type: 'platform-disable', id: el.dataset.id }),
  'platform-disable-submit': (_el, _e, d) => busy(async () => {
    await post(`/api/platform/shops/${state.modal.id}/disable`, { reason: d.reason });
    state.modal = null;
    toast('حُظر المقهى', 'ok');
    await enterPlatform();
  }),
  'platform-reset': (el) => busy(async () => {
    const p = P();
    if (p.confirmReset !== el.dataset.id) { p.confirmReset = el.dataset.id; toast('اضغط مرة أخرى: ستُستبدل كلمة المرور الحالية ويُسجَّل خروج أجهزة المقهى'); return; }
    p.confirmReset = null;
    const r = await post(`/api/platform/shops/${el.dataset.id}/reset-password`, {});
    openModal({ type: 'platform-temp', email: r.email, temp: r.tempPassword });
  }),
  'platform-copy': async () => {
    try { await navigator.clipboard.writeText(state.modal.temp); toast('نُسخت', 'ok'); } catch { toast('انسخها يدوياً', 'bad'); }
  },
});

/** «المستشار الذكي» لحساب المقهى: تفعيل لأشهر وحد أسئلة شهري، والاستهلاك والكلفة التقريبية هذا الشهر */
function advisorBox(r) {
  const a = r.advisor ?? { enabled: false, questions: 0, costUsd: 0 };
  return `<form class="card pad stack" data-form="pf-advisor" style="gap:8px">
    <div class="row" style="justify-content:space-between"><b>${icon('spark', 'sm')} المستشار الذكي</b>
      <span class="pill ${a.enabled ? 'ok' : ''}">${a.enabled ? `مفعّل${a.until ? ` حتى ${day(a.until)}` : ''}` : 'غير مفعّل'}</span></div>
    <span class="muted small">هذا الشهر: ${a.questions} سؤال · كلفة تقريبية ${a.costUsd} دولار · الحد ${a.limit ?? 150}</span>
    <div class="grid-3">
      <label class="check"><input type="checkbox" name="enabled" ${a.enabled ? 'checked' : ''}> مفعّل</label>
      ${field('المدة (أشهر، 0 = مفتوح)', '<input name="months" id="pf-adv-m" inputmode="numeric" value="1" maxlength="2" dir="ltr">')}
      ${field('حد الأسئلة بالشهر', `<input name="limit" id="pf-adv-l" inputmode="numeric" value="${a.limit ?? ''}" placeholder="150" maxlength="4" dir="ltr">`)}</div>
    <button class="btn sm primary" type="submit">${icon('check', 'sm')} حفظ</button></form>`;
}

/** زر سريع بجدول العملاء: المستشار ضمن «بلس» (لا زر)، أو الإضافة القديمة على «الكاملة» */
function advQuick(r) {
  const a = r.advisor ?? {};
  if (a.viaPlan || r.subscription?.unlimited || r.subscription?.plan === 'basic') return '';
  if (a.enabled) return `<button class="btn sm" data-action="pf-more" data-id="${r.id}" title="${a.questions} سؤال هذا الشهر">${icon('spark', 'sm')} المستشار مفعّل</button>`;
  return `<button class="btn sm" data-action="pf-adv-quick" data-on="1" data-id="${r.id}">${icon('spark', 'sm')} شغّل المستشار</button>`;
}

// ---------------------------------------------------------------- المستشار الذكي: تشغيله للعملاء ومتابعة استهلاكه وكلفته
function advisorView(p) {
  const l = p.list;
  if (!l) return '<p class="muted">جارٍ التحميل…</p>';
  const all = l.rows.filter((r) => !r.branchOf);
  const f = p.advFilter ?? 'all';
  const q = (p.search ?? '').trim().toLowerCase();
  const rows = all.filter((r) => (f === 'all' || (f === 'on') === !!r.advisor?.enabled) && (!q || `${r.name} ${r.email ?? ''} ${r.ownerName ?? ''}`.toLowerCase().includes(q)))
    .sort((a, b) => (b.advisor?.enabled - a.advisor?.enabled) || (b.advisor?.questions - a.advisor?.questions) || (b.sales30 - a.sales30));
  const on = all.filter((r) => r.advisor?.enabled);
  const qs = all.reduce((a, r) => a + (r.advisor?.questions ?? 0), 0);
  const cost = Math.round(all.reduce((a, r) => a + (r.advisor?.costUsd ?? 0), 0) * 100) / 100;
  const price = p.config?.plans?.plusMonth ?? DEFAULT_PRICES.plusMonth;
  const plusN = all.filter((r) => r.advisor?.viaPlan).length;
  const F = [['all', 'الكل'], ['on', 'مفعّل'], ['off', 'غير مفعّل']];
  return `${l.totals.advisorReady ? '' : `<div class="card pad" style="border-inline-start:4px solid var(--warn)"><b>${icon('alert', 'sm')} المستشار يحتاج مفتاح Claude على الخادم</b>
      <p class="muted small" style="margin:4px 0 0">أضف ANTHROPIC_API_KEY بمتغيرات Vercel ثم أعد النشر. تقدر تشغّله للعملاء الآن، بس يظهر لهم «قريباً» حتى يُضاف المفتاح.</p></div>`}
    <div class="kpis">
      <div class="kpi lead"><span class="label">مقاهٍ مفعّل لها</span><b>${on.length}</b><span class="small">من ${all.length} مقهى</span></div>
      <div class="kpi"><span class="label">أسئلة هذا الشهر</span><b>${qs}</b></div>
      <div class="kpi"><span class="label">كلفة Claude التقريبية</span><b dir="ltr">$${cost}</b><span class="muted small">هذا الشهر</span></div>
      <div class="kpi"><span class="label">مقاهٍ على «بلس»</span><b>${plusN}</b><span class="muted small">بسعر ${price.toLocaleString('en-US')} د.ع شهرياً</span></div></div>
    <div class="row wrap"><div class="search-box" style="flex:1">${icon('search', 'sm')}<input type="search" id="pf-adv-search" placeholder="ابحث باسم المقهى أو البريد" value="${esc(p.search)}" data-input="platform-search" autocomplete="off"></div>
      <div class="seg">${F.map(([k, label]) => `<button class="${f === k ? 'on' : ''}" data-action="pf-adv-filter" data-k="${k}">${label}</button>`).join('')}</div></div>
    <p class="muted small" style="margin:0">المستشار صار ضمن باقة «بلس» (والتجربة بـ10 أسئلة). «شغّل شهر» هنا = الإضافة القديمة على «الكاملة»، للمقاهي اللي اتفقت وياهم قبل بلس.</p>
    <div class="table-wrap"><table><thead><tr><th>المقهى</th><th>الاشتراك</th><th>المستشار</th><th class="num">أسئلة الشهر</th><th class="num">الكلفة</th><th></th></tr></thead><tbody>
      ${rows.length ? rows.map((r) => {
        const a = r.advisor ?? {};
        const basic = r.subscription?.plan === 'basic';
        return `<tr><td><b>${esc(r.name)}</b><div class="muted small" dir="ltr">${esc(r.email ?? '')}</div></td>
          <td>${subPill(r.subscription)}</td>
          <td>${a.viaPlan ? `<span class="pill ok">${icon('spark', 'sm')} ${a.trial ? 'بالتجربة' : 'ضمن بلس'}</span>` : a.addon ? `<span class="pill ok">${icon('spark', 'sm')} إضافة${a.until ? ` حتى ${day(a.until)}` : ''}</span>` : '<span class="pill">غير مفعّل</span>'}${a.addon && basic ? ' <span class="pill warn" title="المستشار يحتاج اشتراكاً مدفوعاً">النسخة المجانية</span>' : ''}</td>
          <td class="num">${a.questions ?? 0} / ${a.limit ?? 150}</td><td class="num" dir="ltr">$${a.costUsd ?? 0}</td>
          <td><div class="row wrap" style="justify-content:flex-end;gap:6px">
            ${a.viaPlan ? '' : a.addon ? `<button class="btn sm" data-action="pf-adv-quick" data-on="0" data-id="${r.id}">إيقاف</button>`
              : `<button class="btn sm" data-action="pf-adv-quick" data-on="1" data-id="${r.id}">${icon('spark', 'sm')} شغّل شهر</button>`}
            <button class="btn sm" data-action="pf-more" data-id="${r.id}">إعدادات</button></div></td></tr>`;
      }).join('') : '<tr><td colspan="6" class="muted">لا نتائج</td></tr>'}</tbody></table></div>`;
}
