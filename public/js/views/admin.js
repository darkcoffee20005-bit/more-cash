// لوحة الإدارة (Back Office): المتابعة، التقارير، الأصناف، التصنيفات، الإضافات، الخصومات، المخزون، الموظفون، الورديات، الإعدادات.
import { formatMilli } from '../../../shared/calc.js';
import { qrSvg } from '../../../shared/qrcode.js';
import { dateTime, esc, localDate, money, parseAmount, pct, time } from '../../../shared/format.js';
import { ROLES } from '../../../shared/perms.js';
import { del, get, post, put, uid } from '../api.js';
import { icon } from '../icons.js';
import { accountCard, loadAccount } from './account.js';
import { printHtml, printReceipt } from './receipts.js';
import { rememberSession } from '../offline.js';
import { imageSrc, putImage, resizeImage, resizeLogo, syncImages } from '../images.js';
import { shopLogo } from '../brand.js';
import { EMOJIS, guessEmoji } from '../emoji.js';
import { itemArt } from '../item-art.js';
import { heroRing, topParts } from '../hero-ring.js';
import { FLOOR_H, FLOOR_W, floorMap, installFloorEditor } from '../floor.js';
import { hrPage, loadHr } from './hr.js';
import { advisorPage, loadAdvisor } from './advisor.js';
import { loadMessages, messagesPage } from './messages.js';
import { busy, can, fail, field, modalFrame, on, openModal, render, state, toast } from '../ui.js';
import { openMenuImport } from './menu-import.js';
import { hidden, hideBtn, isBasic, lockTag, lockedView, locked } from '../plan.js';

const COLORS = { olive: 'أخضر', petrol: 'أخضر داكن', sage: 'مريمية', teal: 'نعناعي', sand: 'ذهبي', clay: 'طيني', mocha: 'موكا', slate: 'رمادي' };
const MAT_UNITS = ['غ', 'كغم', 'مل', 'لتر', 'قطعة', 'كوب', 'علبة'];
const SECTIONS = [
  ['dashboard', 'المتابعة', 'chart', 'admin.reports'],
  ['daily', 'تقرير اليوم', 'receipt', 'admin.reports'],
  ['messages', 'رسائل الزبائن', 'bell', 'admin.catalog'],
  ['advisor', 'المستشار الذكي', 'spark', 'admin.settings'],
  ['reports', 'التقارير', 'list', 'admin.reports'],
  ['shifts', 'الورديات', 'clock', 'admin.reports'],
  ['expenses', 'المصروفات والربح', 'cash', 'admin.reports'],
  ['items', 'الأصناف', 'cup', 'admin.catalog'],
  ['categories', 'التصنيفات', 'layers', 'admin.catalog'],
  ['modifiers', 'الإضافات', 'plus', 'admin.catalog'],
  ['discounts', 'الخصومات والكوبونات', 'tag', 'admin.catalog'],
  ['floor', 'خريطة الطاولات', 'layers', 'admin.catalog'],
  ['inventory', 'المخزون', 'box', 'admin.inventory'],
  ['employees', 'الموظفون', 'users', 'admin.employees'],
  ['hr', 'الحضور والرواتب', 'clock', 'hr.manage'],
  ['settings', 'الإعدادات', 'gear', 'admin.settings'],
  ['branches', 'الفروع', 'layers', 'admin.settings'],
  ['audit', 'سجل العمليات', 'list', 'admin.settings'],
];
// ترتيب الإدارة (طلب المالك 2026-12-06): 18 قسماً في 7 مجاميع بالقائمة؛ مجموعة «بلس» (2026-12-07) = رسائل الزبائن + المستشار الذكي، وأقسام المجموعة تبويبات أعلى الصفحة.
// الروابط #/admin/<قسم> كما هي، فلا يتغير أي رابط قديم.
const GROUPS = [
  ['overview', 'نظرة عامة', 'chart', ['dashboard', 'daily']],
  ['plus', 'بلس', 'spark', ['messages', 'advisor']],
  ['numbers', 'الأرقام', 'list', ['reports', 'shifts', 'expenses']],
  ['menu', 'المنيو', 'cup', ['items', 'categories', 'modifiers', 'discounts', 'floor']],
  ['stock', 'المخزون', 'box', ['inventory']],
  ['team', 'الفريق', 'users', ['employees', 'hr']],
  ['shop', 'المقهى', 'gear', ['settings', 'branches', 'audit']],
];
const SECTION = Object.fromEntries(SECTIONS.map((x) => [x[0], x]));
const allowed = (k) => SECTION[k] && can(SECTION[k][3]);
const groupOf = (k) => GROUPS.find(([, , , subs]) => subs.includes(k));
/** أول قسم مسموح ومفتوح في المجموعة (وإلا أول مسموح، فتظهر صفحة القفل) */
const groupFirst = (subs) => subs.find((k) => allowed(k) && !locked(SECTION_FEATURE[k])) ?? subs.find(allowed);

// أقسام ضمن الاشتراك الكامل (مقفلة في النسخة المجانية)
const SECTION_FEATURE = { expenses: 'expenses', branches: 'branches', inventory: 'inventory', hr: 'hr', messages: 'messages' };
const firstSection = () => SECTIONS.find(([k, , , p]) => can(p) && !locked(SECTION_FEATURE[k]))?.[0] ?? SECTIONS.find(([, , , p]) => can(p))?.[0];

const tz = () => state.settings?.tzOffsetMin ?? 180;
const A = () => state.view.admin ?? (state.view.admin = {});

export const routes = {
  admin(s) {
    const sub = s.params.sub || firstSection();
    const group = groupOf(sub);
    const lowBadge = (k) => (k === 'inventory' || k === 'stock') && A().lowCount && !isBasic() ? `<span class="count pill warn">${A().lowCount}</span>` : '';
    const nav = `<nav class="admin-nav" aria-label="أقسام الإدارة"><span class="label">الإدارة</span>
      ${GROUPS.filter(([, , , subs]) => subs.some(allowed)).map(([g, label, ic, subs]) => {
        const lockAll = subs.filter(allowed).every((k) => locked(SECTION_FEATURE[k]));
        return `<a href="#/admin/${groupFirst(subs)}" class="${group?.[0] === g ? 'on' : ''}" ${group?.[0] === g ? 'aria-current="page"' : ''}>${icon(ic, 'sm')} ${label}${lowBadge(g)}${lockAll ? lockTag(SECTION_FEATURE[subs.find(allowed)]) : ''}</a>`;
      }).join('')}</nav>`;
    const tabs = group ? group[3].filter(allowed) : [];
    const tabBar = tabs.length > 1 ? `<nav class="admin-tabs" aria-label="${esc(group[1])}">${tabs.map((k) => `<a href="#/admin/${k}" class="${sub === k ? 'on' : ''}" ${sub === k ? 'aria-current="page"' : ''}>${SECTION[k][1]}${lowBadge(k)}${lockTag(SECTION_FEATURE[k])}</a>`).join('')}</nav>` : '';
    const body = locked(SECTION_FEATURE[sub]) ? lockedView(SECTION_FEATURE[sub], { inline: true }) : (PAGES[sub] ?? (() => ''))(s, A());
    return `<div class="admin">${nav}<div class="page">${tabBar}${body}</div></div>`;
  },
};

// ---------------------------------------------------------------- الرسوم البيانية التفاعلية (SVG بمقياس واحد ومحور واحد)
// أيام الأسبوع بترتيب العراق (السبت أولاً)
const WEEKDAY_ORDER = [6, 0, 1, 2, 3, 4, 5];
const WEEKDAY_NAMES = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
// ملاحظة: النصوص عربية (من اليمين لليسار)، فـ text-anchor="start" يضع حافتها اليمنى عند x
const compact = (v) => (Math.abs(v) >= 1e6 ? `${+(v / 1e6).toFixed(1)} مليون` : Math.abs(v) >= 1000 ? `${Math.round(v / 1000)} ألف` : String(v));
const pctChange = (cur, prev) => (prev ? Math.round(((cur - prev) / Math.abs(prev)) * 100) : null);
function changePill(cur, prev, what) {
  const d = pctChange(cur, prev);
  if (d === null) return cur ? '<span class="delta up">جديد</span>' : '';
  return `<span class="delta ${d >= 0 ? 'up' : 'down'}">${d >= 0 ? '▲' : '▼'} ${Math.abs(d)}%${what ? ` ${what}` : ''}</span>`;
}

/**
 * رسم أعمدة تفاعلي. points: [{label, long, value, compare?, rows?: [[عنوان, نص]]}].
 * id يميّز الرسم في الصفحة (لمس/تمرير/أسهم → A().hover = {id, i} وبطاقة تفاصيل)،
 * compareLabel يرسم أعمدة شبحية خلف الأعمدة للمقارنة (أمس، الأسبوع الماضي)، now = عمود «هسه» بلون مميّز.
 */
function chartBox({ id, points, isMoney = true, unit = 'إيصال', now = -1, compareLabel = null, labelEvery = 16, showAvg = true }) {
  const fmt = (v) => (isMoney ? money(v) : `${v} ${unit}`);
  const short = (v) => (isMoney ? compact(Math.round(v)) : String(Math.round(v)));
  const vals = points.map((p) => p.value ?? 0);
  const cmp = compareLabel ? points.map((p) => p.compare ?? 0) : [];
  // الهاتف: لوحة أضيق وأطول حتى تبقى الأعمدة والنصوص مقروءة
  const narrow = (globalThis.innerWidth ?? 1024) < 600;
  const W = narrow ? 520 : 960; const H = narrow ? 320 : 280; const pad = { t: 34, b: 34, l: narrow ? 58 : 64, r: 8 };
  const top = niceMax(Math.max(1, ...vals, ...cmp));
  const min = Math.min(0, ...vals);
  const span = top - min;
  const y = (v) => pad.t + (H - pad.t - pad.b) * (1 - (v - min) / span);
  const bw = (W - pad.l - pad.r) / Math.max(1, points.length);
  const gap = Math.min(6, Math.max(2, bw * 0.22));
  const h = A().hover;
  const hover = h?.id === id && Number.isInteger(h.i) && h.i < points.length ? h.i : null;
  const maxI = vals.indexOf(Math.max(...vals));
  const avg = Math.round(vals.reduce((x, v) => x + v, 0) / Math.max(1, vals.length));
  const grid = [0, 0.5, 1].map((f) => { const v = min + span * f; return `<line class="tc-grid" x1="${pad.l}" x2="${W - pad.r}" y1="${y(v)}" y2="${y(v)}"/><text class="tc-ax" x="${pad.l - 8}" y="${y(v) + 5}" text-anchor="start">${short(v)}</text>`; }).join('');
  // عمود بأطراف مدوّرة من جهة القيمة فقط (القاعدة مستقيمة على خط الصفر)
  const barPath = (x, w, v) => {
    const y0 = y(0); const y1 = y(v); const hh = Math.abs(y0 - y1);
    if (hh < 0.5) return '';
    const rr = Math.min(4, w / 2, hh);
    return v >= 0
      ? `M${x} ${y0} V${y1 + rr} Q${x} ${y1} ${x + rr} ${y1} H${x + w - rr} Q${x + w} ${y1} ${x + w} ${y1 + rr} V${y0} Z`
      : `M${x} ${y0} V${y1 - rr} Q${x} ${y1} ${x + rr} ${y1} H${x + w - rr} Q${x + w} ${y1} ${x + w} ${y1 - rr} V${y0} Z`;
  };
  const ghosts = cmp.map((v, i) => { const d = barPath(pad.l + i * bw + gap / 2, Math.max(1, bw - gap), v); return d ? `<path class="tc-ghost" d="${d}"/>` : ''; }).join('');
  const inset = compareLabel ? Math.max(gap / 2, bw * 0.2) : gap / 2;
  const bars = vals.map((v, i) => {
    const d = barPath(pad.l + i * bw + inset, Math.max(1, bw - inset * 2), v);
    return d ? `<path class="tc-bar ${i === hover ? 'on' : ''} ${i === now ? 'now' : ''} ${v < 0 ? 'neg' : ''}" d="${d}"/>` : '';
  }).join('');
  const step = Math.ceil(points.length / (narrow ? Math.ceil(labelEvery / 2) : labelEvery));
  const xl = points.map((p, i) => (i % step === 0 || i === points.length - 1 ? `<text class="tc-ax ${i === now ? 'now' : ''}" x="${pad.l + i * bw + bw / 2}" y="${H - 10}" text-anchor="middle">${esc(p.label)}</text>` : '')).join('');
  const any = vals.some((v) => v);
  const avgLine = showAvg && any ? `<line class="tc-avg" x1="${pad.l}" x2="${W - pad.r}" y1="${y(avg)}" y2="${y(avg)}"/><text class="tc-avg-l" x="${pad.l + 6}" y="${y(avg) - 7}" text-anchor="end">المتوسط ${short(avg)}</text>` : '';
  const best = vals[maxI] > 0 ? `<text class="tc-best" x="${pad.l + maxI * bw + bw / 2}" y="${y(Math.max(vals[maxI], cmp[maxI] ?? 0)) - 8}" text-anchor="middle">${short(vals[maxI])}</text>` : '';
  const cx = hover !== null ? pad.l + hover * bw + bw / 2 : 0;
  const cross = hover !== null ? `<line class="tc-cross" x1="${cx}" x2="${cx}" y1="${pad.t - 10}" y2="${H - pad.b}"/>` : '';
  const p = hover !== null ? points[hover] : null;
  const leftPct = (cx / W) * 100;
  const tip = p ? `<div class="tc-tip" style="left:${leftPct}%;--shift:${leftPct > 75 ? '-100%' : leftPct < 25 ? '0%' : '-50%'}" role="status">
      <b>${esc(p.long)}</b><span class="tc-tip-v">${fmt(p.value ?? 0)}</span>
      ${compareLabel ? `<span>${esc(compareLabel)} <b class="num">${fmt(p.compare ?? 0)}</b> ${changePill(p.value ?? 0, p.compare ?? 0)}</span>` : ''}
      ${(p.rows ?? []).map(([l, v]) => `<span>${esc(l)} <b class="num">${v}</b></span>`).join('')}</div>` : '';
  const legend = compareLabel ? `<div class="tc-legend small muted"><span><i class="sw"></i>الحالي</span><span><i class="sw ghost"></i>${esc(compareLabel)}</span>${now >= 0 ? '<span><i class="sw now"></i>هسه</span>' : ''}</div>` : '';
  return `<div class="tc" tabindex="0" data-id="${id}" aria-label="رسم تفاعلي: المس عموداً أو استخدم الأسهم للتفاصيل" data-n="${points.length}" data-l="${pad.l / W}" data-r="${pad.r / W}">
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="المجموع ${fmt(vals.reduce((x, v) => x + v, 0))}، الأعلى ${esc(points[maxI]?.long ?? '')}">${grid}${ghosts}${cross}${bars}${avgLine}${best}${xl}</svg>${tip}</div>${legend}`;
}

// ---------------------------------------------------------------- رسم التقارير: يوم بيوم للفترات (ساعة بساعة ليوم واحد)
const TREND_METRICS = { net: 'صافي المبيعات', profit: 'الربح الإجمالي', salesCount: 'الإيصالات' };
function trendPoints(r, from, to) {
  if (!from || !to || from === to) {
    return { hourly: true, points: r.byHour.map((h) => ({ label: String(h.hour), long: `الساعة ${h.hour}:00 – ${h.hour}:59`, net: h.net, salesCount: h.salesCount, profit: null })) };
  }
  const have = new Map(r.byDay.map((d) => [d.key, d]));
  const points = [];
  for (let t = Date.parse(`${from}T00:00:00Z`), end = Date.parse(`${to}T00:00:00Z`); t <= end && points.length < 400; t += 86400_000) {
    const key = new Date(t).toISOString().slice(0, 10);
    const d = have.get(key);
    const long = new Date(t).toLocaleDateString('ar-IQ-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
    points.push({ label: String(Number(key.slice(8))), long, net: d?.net ?? 0, salesCount: d?.salesCount ?? 0, profit: d?.profit ?? 0 });
  }
  return { hourly: false, points };
}
const detailRows = (p) => [['صافي المبيعات', money(p.net)], ['الإيصالات', p.salesCount], ...(p.profit !== null && p.profit !== undefined ? [['الربح', money(p.profit)]] : [])];
function trendChart(r, a) {
  const { hourly, points } = trendPoints(r, a.from, a.to);
  const metric = hourly && a.trendMetric === 'profit' ? 'net' : (a.trendMetric ?? 'net');
  const isMoney = metric !== 'salesCount';
  const fmt = (v) => (isMoney ? money(v) : `${v} إيصال`);
  const vals = points.map((p) => p[metric] ?? 0);
  const maxI = vals.indexOf(Math.max(...vals));
  const total = vals.reduce((x, v) => x + v, 0);
  const avg = Math.round(total / Math.max(1, vals.length));
  const metrics = Object.entries(TREND_METRICS).filter(([k]) => !(hourly && k === 'profit'));
  return `<section class="card pad stack trend">
    <div class="row wrap"><h2 style="margin-inline-end:auto">${hourly ? 'المبيعات ساعة بساعة' : 'المبيعات يوم بيوم'}</h2>
      <div class="seg">${metrics.map(([k, l]) => `<button class="${metric === k ? 'on' : ''}" data-action="trend-metric" data-k="${k}">${l}</button>`).join('')}</div></div>
    <p class="muted small" style="margin:0">${TREND_METRICS[metric]}: <b>${fmt(total)}</b> · أعلى ${hourly ? 'ساعة' : 'يوم'}: <b>${esc(points[maxI]?.long ?? '—')}</b> · المتوسط ${fmt(avg)}${hourly ? '' : ' باليوم'}. المس أي عمود للتفاصيل.</p>
    ${chartBox({ id: 'trend', isMoney, labelEvery: hourly ? 12 : 16, points: points.map((p) => ({ label: p.label, long: p.long, value: p[metric] ?? 0, rows: detailRows(p) })) })}
  </section>`;
}

// ---------------------------------------------------------------- رسم المتابعة: اليوم مقابل أمس، الأسبوع مقابل الماضي، وأفضل أيام العمل
const DASH_VIEWS = { today: 'اليوم', week: 'آخر 7 أيام', weekdays: 'أيام الأسبوع' };
function dashChart(d, a) {
  const view = DASH_VIEWS[a.dashView] && (a.dashView !== 'weekdays' || d.weekdays) ? a.dashView : 'today';
  const metric = a.dashMetric === 'salesCount' ? 'salesCount' : 'net';
  const isMoney = metric === 'net';
  const fmt = (v) => (isMoney ? money(v) : `${v} إيصال`);
  const sum = (arr, k = metric) => arr.reduce((x, v) => x + (v[k] ?? 0), 0);
  let points; let compareLabel = null; let now = -1; let note = ''; let extra = ''; let labelEvery = 16;
  if (view === 'today') {
    const hourNow = new Date(Date.now() + tz() * 60000).getUTCHours();
    const yh = d.yesterdayByHour ?? [];
    // من 6 الصبح، أو أبكر إن كانت هناك مبيعات (اليوم أو أمس) قبلها
    const first = Math.min(6, ...d.byHour.filter((h) => h.salesCount || yh[h.hour]?.salesCount).map((h) => h.hour));
    points = d.byHour.slice(first).map((h) => ({ label: String(h.hour), long: `الساعة ${h.hour}:00 – ${h.hour}:59`, value: h[metric], compare: yh[h.hour]?.[metric] ?? 0, rows: [['صافي المبيعات', money(h.net)], ['الإيصالات', h.salesCount]] }));
    compareLabel = 'أمس'; now = hourNow - first; labelEvery = 12;
    const soFar = sum(d.byHour.slice(0, hourNow + 1)); const ySoFar = sum(yh.slice(0, hourNow + 1));
    const peak = points.reduce((b, p, i) => (p.value > points[b].value ? i : b), 0);
    note = `لحد الساعة ${hourNow}:59: <b>${fmt(soFar)}</b> مقابل ${fmt(ySoFar)} أمس بنفس الوقت ${changePill(soFar, ySoFar)}${points[peak]?.value ? ` · أنشط ساعة: <b>${points[peak].label}:00</b>` : ''}`;
  } else if (view === 'week') {
    const prev = d.prevWeek ?? [];
    points = d.week.map((x, i) => {
      const t = Date.parse(`${x.key}T00:00:00Z`);
      const long = new Date(t).toLocaleDateString('ar-IQ-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
      return { label: i === d.week.length - 1 ? 'اليوم' : WEEKDAY_NAMES[new Date(t).getUTCDay()], long, value: x[metric], compare: prev[i]?.[metric] ?? 0, rows: detailRows(x) };
    });
    compareLabel = 'الأسبوع الماضي'; now = points.length - 1;
    const cur = sum(d.week); const before = sum(prev);
    const best = points.reduce((b, p, i) => (p.value > points[b].value ? i : b), 0);
    note = `هالأسبوع: <b>${fmt(cur)}</b> مقابل ${fmt(before)} الأسبوع الماضي ${changePill(cur, before)}${points[best]?.value ? ` · أفضل يوم: <b>${esc(points[best].long)}</b>` : ''}`;
  } else {
    const w = d.weekdays;
    const days = WEEKDAY_ORDER.map((i) => w.days[i]);
    const key = isMoney ? 'avgNet' : 'avgSales';
    points = days.map((x) => ({ label: WEEKDAY_NAMES[x.weekday], long: `${WEEKDAY_NAMES[x.weekday]} (متوسط)`, value: x[key], rows: [['متوسط المبيعات', money(x.avgNet)], ['متوسط الإيصالات', x.avgSales]] }));
    const bi = days.reduce((b, x, i) => (x[key] > days[b][key] ? i : b), 0);
    const wi = days.reduce((b, x, i) => (x[key] < days[b][key] ? i : b), 0);
    now = bi;
    note = `متوسط كل يوم على آخر ${w.weeks} أسابيع.`;
    extra = days.some((x) => x.avgNet > 0) ? `<div class="row wrap small"><span class="pill ok">الأفضل: ${WEEKDAY_NAMES[days[bi].weekday]} · ${money(days[bi].avgNet)} · ${days[bi].avgSales} إيصال</span>
      <span class="pill">الأضعف: ${WEEKDAY_NAMES[days[wi].weekday]} · ${money(days[wi].avgNet)}</span><span class="muted">جرّب عرضاً في ${WEEKDAY_NAMES[days[wi].weekday]} حتى ترفعه.</span></div>` : '<p class="muted">لا مبيعات كافية بعد لمقارنة الأيام</p>';
  }
  return `<section class="card pad stack trend dash-chart">
    <div class="row wrap"><div class="seg">${Object.entries(DASH_VIEWS).filter(([k]) => k !== 'weekdays' || d.weekdays).map(([k, l]) => `<button class="${view === k ? 'on' : ''}" data-action="dash-view" data-k="${k}">${l}</button>`).join('')}</div>
      <span class="spacer"></span><div class="seg sm">${[['net', 'المبيعات'], ['salesCount', 'الإيصالات']].map(([k, l]) => `<button class="${metric === k ? 'on' : ''}" data-action="dash-metric" data-k="${k}">${l}</button>`).join('')}</div></div>
    <p class="small" style="margin:0">${note}</p>
    ${chartBox({ id: `dash-${view}`, isMoney, points, compareLabel, now, labelEvery, showAvg: view !== 'weekdays' })}
    ${extra}
  </section>`;
}

/** لمس أو تمرير فوق الرسم: يحدد العمود من موقع الإصبع/المؤشر (أكبر من العمود نفسه)، والأسهم من لوحة المفاتيح */
function trendPick(box, clientX) {
  const rect = box.querySelector('svg').getBoundingClientRect();
  const n = Number(box.dataset.n); const l = Number(box.dataset.l); const r = Number(box.dataset.r);
  const i = Math.floor((((clientX - rect.left) / rect.width) - l) / (1 - l - r) * n);
  const idx = i >= 0 && i < n ? i : null;
  const h = A().hover;
  if (h?.id !== box.dataset.id || h.i !== idx) { A().hover = idx === null ? null : { id: box.dataset.id, i: idx }; render(); }
}
if (globalThis.document) {
  for (const t of ['pointermove', 'pointerdown']) {
    document.addEventListener(t, (e) => { const box = e.target.closest?.('.tc'); if (box) trendPick(box, e.clientX); });
  }
  document.addEventListener('pointerout', (e) => {
    const box = e.target.closest?.('.tc');
    if (box && !box.contains(e.relatedTarget) && e.pointerType === 'mouse' && A().hover) { A().hover = null; render(); }
  });
  document.addEventListener('keydown', (e) => {
    const box = e.target.closest?.('.tc');
    if (!box || !['ArrowLeft', 'ArrowRight', 'Escape'].includes(e.key)) return;
    e.preventDefault();
    const n = Number(box.dataset.n); const id = box.dataset.id;
    const cur = A().hover?.id === id ? A().hover.i : -1;
    A().hover = e.key === 'Escape' ? null : { id, i: Math.max(0, Math.min(n - 1, cur + (e.key === 'ArrowRight' ? 1 : -1))) };
    render();
    requestAnimationFrame(() => document.querySelector(`.tc[data-id="${id}"]`)?.focus());
  });
}

function niceMax(v) {
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= v);
}

function delta(now, before) {
  if (!before) return now ? '<span class="delta up">جديد اليوم</span>' : '<span class="delta muted">—</span>';
  const d = Math.round(((now - before) / Math.abs(before)) * 100);
  return `<span class="delta ${d >= 0 ? 'up' : 'down'}">${d >= 0 ? '▲' : '▼'} ${Math.abs(d)}% عن أمس</span>`;
}

// ---------------------------------------------------------------- الصفحات
const PAGES = {
  advisor: (s) => advisorPage(s),
  messages: () => messagesPage(),
  floor(s, a) {
    const ed = a.floor;
    const head = `<div class="page-head"><h1>خريطة الطاولات</h1><span class="spacer"></span>
      <button class="btn" data-action="floor-add" data-kind="table" data-shape="rect">${icon('plus', 'sm')} طاولة مربعة</button>
      <button class="btn" data-action="floor-add" data-kind="table" data-shape="round">${icon('plus', 'sm')} طاولة دائرية</button>
      <button class="btn" data-action="floor-add" data-kind="zone" data-shape="rect">${icon('plus', 'sm')} منطقة (بار، مدخل…)</button>
      ${s.settings?.features?.qr ? `<button class="btn" data-action="qr-links" ${ed?.dirty ? 'disabled title="احفظ الخريطة أولاً"' : ''}>${icon('table', 'sm')} رموز QR للطاولات</button>` : ''}
      <button class="btn primary" data-action="floor-save" ${ed?.dirty && !s.busy ? '' : 'disabled'}>${icon('check', 'sm')} حفظ الخريطة</button></div>`;
    if (!ed) return `${head}<p class="muted">جارٍ التحميل…</p>`;
    const t = ed.tables.find((x) => x.id === ed.selected);
    const panel = t ? `<section class="card pad stack floor-panel"><h2>${t.kind === 'table' ? 'الطاولة' : 'المنطقة'}</h2>
        ${field('الاسم', `<input id="fl-name" value="${esc(t.name)}" maxlength="20" data-change="floor-field" data-k="name">`)}
        ${t.kind === 'table' ? field('عدد المقاعد', `<input id="fl-seats" value="${t.seats}" inputmode="numeric" maxlength="2" data-change="floor-field" data-k="seats">`) : ''}
        <div class="seg"><button type="button" class="${t.shape === 'rect' ? 'on' : ''}" data-action="floor-shape" data-k="rect">مربعة</button><button type="button" class="${t.shape === 'round' ? 'on' : ''}" data-action="floor-shape" data-k="round">دائرية</button></div>
        <div class="row wrap"><button class="btn sm" data-action="floor-dup">نسخة</button><button class="btn sm ghost danger" data-action="floor-del">${icon('trash', 'sm')} حذف</button></div>
        <p class="muted small" style="margin:0">اسحب لتحريكها، واسحب الزاوية لتغيير حجمها. الأسهم تحرّكها خطوة.</p></section>`
      : `<section class="card pad stack floor-panel"><h2>كيف ترتّب المقهى</h2><p class="muted small" style="margin:0">أضف طاولاتك ثم اسحب كل طاولة لمكانها كما في المقهى. اضغط على طاولة لتعديل اسمها وعدد مقاعدها. المناطق (البار، المدخل، الكاونتر) للتوضيح فقط ولا تُختار للتذاكر.</p>
        <p class="small" style="margin:0">${ed.tables.filter((x) => x.kind === 'table').length} طاولة · ${ed.tables.reduce((n, x) => n + (x.seats || 0), 0)} مقعد</p></section>`;
    return `${head}<div class="floor-editor">${floorMap(ed.tables, { mode: 'edit', selected: ed.selected })}${panel}</div>
      ${ed.dirty ? '<p class="small" style="color:var(--warn)">تغييرات لم تُحفظ بعد.</p>' : ''}`;
  },
  hr: () => hrPage(),
  branches(s, a) {
    const list = a.branches;
    const rep = a.branchReport;
    const presets = [['today', 'اليوم'], ['yesterday', 'أمس'], ['week', '7 أيام'], ['month', 'هذا الشهر'], ['lastmonth', 'الشهر الماضي']];
    const head = `<div class="page-head"><h1>الفروع</h1><button class="btn primary" data-action="branch-new">${icon('plus', 'sm')} فرع جديد</button></div>
      <p class="muted small">كل فرع مقهى مستقل بموظفيه ومخزونه وإيصاله، تحت حسابك نفسه. هذا الجهاز يعمل الآن في: <b>${esc(s.shop?.name ?? '')}</b>.</p>`;
    if (!list) return `${head}<p class="muted">جارٍ التحميل…</p>`;
    const cols = (r) => `<td class="num">${money(r.net)}</td><td class="num">${r.salesCount}</td><td class="num">${money(r.profit)}</td><td class="num">${money(r.expenses)}</td><td class="num"><b>${money(r.netProfit)}</b></td>`;
    return `${head}
      <div class="toolbar"><div class="seg">${presets.map(([k, l]) => `<button class="${a.branchPreset === k ? 'on' : ''}" data-action="branch-preset" data-k="${k}">${l}</button>`).join('')}</div></div>
      <div class="${rep && rep.rows.length > 1 ? 'br-grid' : ''}">
      ${rep && rep.rows.length > 1 ? heroRing({ wide: true, title: 'كل الفروع', label: rep.totals.netProfit < 0 ? 'خسارة الفترة' : 'صافي ربح الفروع', value: money(rep.totals.netProfit), loss: rep.totals.netProfit < 0, caption: 'حصة كل فرع من المبيعات',
        parts: topParts(rep.rows.map((r) => ({ label: r.name, v: r.net })), 5), empty: 'ما أكو مبيعات بهالفترة.' }) : ''}
      <div class="table-wrap"><table><thead><tr><th>الفرع</th><th class="num">صافي المبيعات</th><th class="num">الإيصالات</th><th class="num">الربح الإجمالي</th><th class="num">المصروفات</th><th class="num">صافي الربح</th><th></th></tr></thead>
      <tbody>${(rep?.rows ?? list).map((r) => `<tr><td><b>${esc(r.name)}</b> ${r.current ? '<span class="pill ok">هذا الجهاز</span>' : ''}${list.find((x) => x.id === r.id)?.disabled ? ' <span class="pill bad">موقوف</span>' : ''}</td>
        ${rep ? cols(r) : '<td colspan="5" class="muted">…</td>'}
        <td>${r.current ? '' : `<button class="btn sm" data-action="branch-switch" data-id="${r.id}">التبديل لهذا الفرع</button>`}</td></tr>`).join('')}</tbody>
      ${rep && rep.rows.length > 1 ? `<tfoot><tr><td>المجموع</td>${cols(rep.totals)}<td></td></tr></tfoot>` : ''}</table></div></div>`;
  },

  expenses(s, a) {
    const e = a.expenses;
    const presets = [['today', 'اليوم'], ['week', '7 أيام'], ['month', 'هذا الشهر'], ['lastmonth', 'الشهر الماضي']];
    const head = `<div class="page-head"><div><h1>المصروفات والربح</h1><p class="muted small" style="margin:2px 0 0">شكد بعت، وين راحت الفلوس، وشكد بقى ربح</p></div><button class="btn primary" data-action="exp-new">${icon('plus', 'sm')} مصروف</button></div>
      <div class="toolbar"><div class="seg">${presets.map(([k, l]) => `<button class="${a.expPreset === k ? 'on' : ''}" data-action="exp-preset" data-k="${k}">${l}</button>`).join('')}</div></div>`;
    if (!e) return `${head}<p class="muted">جارٍ التحميل…</p>`;
    const cats = Object.entries(e.byCategory).sort((x, y) => y[1] - x[1]);
    return `${head}${spendingPanel(a.spending)}
      <section class="card pad stack">
        <div class="pf-head"><h2>سجل المصروفات</h2><span class="muted small">${e.rows.length} مصروف</span><b class="num pf-big">${money(e.total)}</b></div>
        ${cats.length ? `<div class="row wrap pf-cats">${cats.map(([k, v]) => `<span class="chip">${esc(EXPENSE_NAMES[k] ?? k)} <b class="num">${money(v)}</b></span>`).join('')}</div>` : ''}
        <div class="table-wrap"><table><thead><tr><th>اليوم</th><th>البند</th><th>ملاحظة</th><th>بواسطة</th><th class="num">المبلغ</th><th></th></tr></thead>
        <tbody>${e.rows.map((x) => `<tr><td class="small">${esc(x.day)}</td><td><b>${esc(x.categoryName)}</b>${x.fromDrawer ? ' <span class="pill">من الدرج</span>' : ''}</td>
          <td class="small">${esc(x.note ?? '')}</td><td class="small">${esc(x.byName ?? '')}</td><td class="num">${money(x.amount)}</td>
          <td>${x.ref ? `<a class="pill" href="#/admin/hr" title="يُلغى من الفريق ← الحضور والرواتب">${x.ref === 'payroll' ? 'راتب' : 'سحب من الراتب'}</a>` : `<button class="icon-btn" data-action="exp-delete" data-id="${x.id}" aria-label="حذف">${icon('trash', 'sm')}</button>`}</td></tr>`).join('')
          || `<tr><td colspan="6" class="muted">لا مصروفات في هذه الفترة. <button class="btn sm" data-action="exp-new">${icon('plus', 'sm')} سجّل مصروف</button></td></tr>`}</tbody></table></div>
        <p class="muted small" style="margin:0">المصروفات تنطرح من الربح الإجمالي بالتقارير حتى يطلع صافي الربح. المصروف المدفوع من الدرج ينسجل هم كسحب من الوردية.</p>
      </section>`;
  },

  audit(s, a) {
    const groups = [['', 'الكل'], ['receipt', 'الاسترجاع والإلغاء'], ['hr', 'الموارد البشرية'], ['discount', 'الخصومات'], ['inventory', 'المخزون'], ['item', 'الأصناف والأسعار'], ['shift', 'الورديات والنقد'], ['ticket', 'التذاكر'], ['employee', 'الموظفون'], ['settings', 'الإعدادات']];
    const presets = [['today', 'اليوم'], ['week', '7 أيام'], ['month', 'هذا الشهر']];
    const rows = a.audit;
    return `<div class="page-head"><h1>سجل العمليات</h1><span class="muted small">كل عملية حساسة مع الموظف ووقتها. لا يمكن تعديل السجل أو حذفه.</span></div>
      <div class="toolbar"><div class="seg">${presets.map(([k, l]) => `<button class="${a.auditPreset === k ? 'on' : ''}" data-action="audit-preset" data-k="${k}">${l}</button>`).join('')}</div></div>
      <div class="row wrap">${groups.map(([k, l]) => `<button class="chip ${(a.auditGroup ?? '') === k ? 'on' : ''}" data-action="audit-group" data-k="${k}">${l}</button>`).join('')}</div>
      <div class="table-wrap"><table><thead><tr><th>الوقت</th><th>الموظف</th><th>العملية</th><th>التفاصيل</th></tr></thead>
      <tbody>${rows === undefined || rows === null ? '<tr><td colspan="4" class="muted">جارٍ التحميل…</td></tr>'
        : rows.length ? rows.map((x) => `<tr class="${AUDIT_WARN.has(x.action) ? 'audit-warn' : ''}"><td class="small">${dateTime(x.at, tz())}</td><td>${esc(x.byName ?? '—')}</td>
          <td><b>${esc(AUDIT_LABELS[x.action] ?? x.action)}</b></td><td class="small">${auditDetails(x)}</td></tr>`).join('')
        : '<tr><td colspan="4" class="muted">لا عمليات في هذه الفترة</td></tr>'}</tbody></table></div>`;
  },

  daily(s, a) {
    const d = a.daily;
    const head = `<div class="page-head"><h1>التقرير اليومي</h1>
      <div class="row wrap"><input type="date" id="daily-date" value="${esc(a.dailyDate ?? '')}" data-change="daily-date" aria-label="اليوم" style="width:auto">
        <button class="btn" data-action="daily-share" ${d ? '' : 'disabled'}>${icon('arrow', 'sm')} مشاركة</button>
        <button class="btn primary" data-action="daily-print" ${d ? '' : 'disabled'}>${icon('print', 'sm')} طباعة</button></div></div>`;
    if (!d) return `${head}<p class="muted">جارٍ التحميل…</p>`;
    const sm = d.summary;
    const kpi = (label, value, sub = '') => `<div class="kpi"><span class="muted small">${label}</span><b>${value}</b>${sub ? `<span class="muted small">${sub}</span>` : ''}</div>`;
    return `${head}
      <div class="kpis">
        ${kpi('صافي المبيعات', money(sm.net), `${sm.salesCount} إيصال · متوسط ${money(sm.avgSale)}`)}
        ${kpi('الربح الإجمالي', money(sm.profit), `بعد كلفة المبيعات ${money(sm.cogs)}`)}
        ${kpi('المصروفات', money(sm.expenses), d.expenses.length ? d.expenses.map((x) => esc(EXPENSE_NAMES[x.category] ?? x.category)).join('، ') : 'لا مصروفات')}
        ${kpi('صافي الربح', `<span style="color:${sm.netProfit < 0 ? 'var(--bad)' : 'inherit'}">${money(sm.netProfit)}</span>`, sm.stockLoss ? `بعد المصروفات ونقص المخزون ${money(sm.stockLoss)}` : 'بعد المصروفات')}
      </div>
      ${costIssueNote(sm.costIssues)}${noCostNote(sm.noCost)}
      <div class="grid-2" style="align-items:start">
        <section class="card pad stack"><h2>طرق الدفع</h2>
          ${d.byPayment.length ? d.byPayment.map((p) => `<div class="r-line"><span>${esc(p.label)} <span class="muted small">${p.count} عملية</span></span><span class="num">${money(p.net)}</span></div>`).join('') : '<p class="muted">لا مدفوعات</p>'}
          ${sm.refundsCount ? `<div class="r-line"><span>المرتجعات <span class="muted small">${sm.refundsCount}</span></span><span class="num">${neg(sm.refunds)}</span></div>` : ''}
          ${sm.discounts ? `<div class="r-line"><span>الخصومات</span><span class="num">${neg(sm.discounts)}</span></div>` : ''}</section>
        <section class="card pad stack"><h2>الأصناف المباعة</h2>
          ${d.byItem.length ? `<div class="table-wrap"><table><thead><tr><th>الصنف</th><th class="num">الكمية</th><th class="num">الصافي</th></tr></thead><tbody>
            ${d.byItem.map((i) => `<tr><td>${esc(i.label)}</td><td class="num">${i.qty - i.refundedQty}</td><td class="num">${money(i.net)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">لا مبيعات</p>'}</section>
      </div>
      ${(d.cancelled ?? []).length ? `<section class="card pad stack"><h2>${icon('alert', 'sm')} الإيصالات الملغاة (${d.cancelled.length})${sm.wasteCost ? ` <span class="pill warn">هدر ${money(sm.wasteCost)}</span>` : ''}</h2>
        <div class="table-wrap"><table><thead><tr><th>الإيصال</th><th>الأصناف</th><th>السبب</th><th>بواسطة</th><th class="num">المُرجع</th><th class="num">الهدر</th></tr></thead><tbody>
          ${d.cancelled.map((c) => `<tr><td><b class="num">#${c.saleNumber}</b><div class="muted small">${time(c.at, tz())}</div></td><td class="small">${esc(c.items)}</td><td class="small">${esc(c.reason)}</td><td class="small">${esc(c.by)}</td>
            <td class="num">${money(c.total)}</td><td class="num">${c.wasteCost ? money(c.wasteCost) : '—'}</td></tr>`).join('')}</tbody></table></div>
        <p class="muted small">الهدر = تكلفة مشروبات حُضّرت ثم أُلغيت؛ تبقى ضمن تكلفة البضاعة وتُخصم من الربح.</p></section>` : ''}
      <section class="card pad stack"><h2>الموارد المصروفة اليوم</h2>
        <p class="muted small">محسوبة من الكميات التقريبية في وصفة كل صنف، ومطروحة من المخزون تلقائياً مع كل بيع.</p>
        ${d.consumption.length ? `<div class="table-wrap"><table><thead><tr><th>المادة</th><th class="num">المصروف</th><th class="num">الهدر</th><th class="num">المتبقي</th><th class="num">التكلفة</th></tr></thead><tbody>
          ${d.consumption.map((c) => `<tr><td>${esc(c.name)} ${c.ingredient ? '<span class="pill olive">مكون</span>' : ''}</td><td class="num">${qty(c.used, c.unit)}</td><td class="num">${c.loss ? qty(c.loss, c.unit) : '—'}</td>
            <td class="num"><span class="${c.low ? 'pill warn' : ''}">${qty(c.stock, c.unit)}</span></td><td class="num">${money(c.cost)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">لم يُصرف شيء من المخزون في هذا اليوم</p>'}
      </section>
      ${d.lowStock.length ? `<section class="card pad stack"><h2>${icon('alert', 'sm')} مواد تحت حد التنبيه</h2>
        <div class="row wrap">${d.lowStock.map((c) => `<span class="pill warn">${esc(c.name)}: ${qty(c.stock, c.unit)}</span>`).join('')}</div></section>` : ''}`;
  },

  dashboard(s, a) {
    const d = a.dashboard;
    if (!d) return '<p class="muted">جارٍ التحميل…</p>';
    const t = d.todaySummary;
    const y = d.yesterdaySummary;
    const topMax = Math.max(1, ...d.topItems.map((i) => i.net));
    return `<div class="page-head"><h1>اليوم في ${esc(s.settings?.name ?? '')}</h1><span class="muted">${d.today}</span></div>
      <div class="dash-top">
        ${heroRing({ title: 'اليوم', label: t.netProfit < 0 ? 'خسارة لحد هسه' : 'صافي الربح', value: money(t.netProfit ?? t.profit), loss: t.netProfit < 0, note: `بعد كلفة المبيعات ${money(t.cogs)}${t.expenses ? ' والمصروفات' : ''}`,
          parts: topParts((d.byCategory ?? []).map((c) => ({ label: c.label, v: c.net })), 4), caption: 'المبيعات حسب القسم', empty: 'أول بيعة اليوم تطلع هنا: شنو أكثر قسم انباع.' })}
        <div class="stack dash-side">
      <div class="kpis dash-kpis">
        <div class="kpi"><span class="label">صافي المبيعات</span><b>${money(t.net)}</b>${delta(t.net, y.net)}</div>
        <div class="kpi"><span class="label">الإيصالات</span><b class="num">${t.salesCount}</b>${delta(t.salesCount, y.salesCount)}</div>
        <div class="kpi"><span class="label">متوسط الفاتورة</span><b>${money(t.avgSale)}</b>${delta(t.avgSale, y.avgSale)}</div>
      </div>
      <div class="row wrap">
        ${d.openShift ? `<span class="pill ok">${icon('clock', 'sm')} وردية #${d.openShift.number} مفتوحة · ${esc(d.openShift.openedByName)}</span>` : '<span class="pill">لا وردية مفتوحة</span>'}
        ${d.openTickets ? `<span class="pill petrol">${d.openTickets} تذكرة مفتوحة</span>` : ''}
        ${d.lowStock ? `<a class="pill warn" href="#/admin/inventory">${icon('alert', 'sm')} ${d.lowStock} مادة تحت حد المخزون</a>` : ''}
        ${t.refundsCount ? `<span class="pill bad">${t.refundsCount} استرجاع · ${money(t.refunds)}</span>` : ''}
        ${t.costIssues?.length ? `<a class="pill bad" href="#/admin/expenses">${icon('alert', 'sm')} ${t.costIssues.length} صنف كلفته أكبر من سعره — شوف السبب</a>` : ''}
      </div>
      ${dashChart(d, a)}
        </div></div>
      <div class="split-view">
        <section class="card pad stack"><h2>الأكثر مبيعاً اليوم</h2>
          ${d.topItems.length ? d.topItems.map((i) => `<div class="stack" style="gap:4px"><div class="r-line"><span>${esc(i.label)} <span class="muted small">× ${i.qty - i.refundedQty}</span></span><span class="num">${money(i.net)}</span></div>
            <div class="meter"><i style="width:${Math.round((i.net / topMax) * 100)}%"></i></div></div>`).join('') : '<p class="muted">لا مبيعات بعد</p>'}</section>
        <section class="card pad stack"><h2>طرق الدفع</h2>
          ${d.byPayment.length ? d.byPayment.map((p) => `<div class="r-line"><span>${esc(p.label)} <span class="muted small">${p.count} عملية</span></span><span class="num">${money(p.net)}</span></div>`).join('') : '<p class="muted">لا مدفوعات بعد</p>'}</section>
      </div>`;
  },

  reports(s, a) {
    const r = a.report;
    const tab = a.reportTab ?? 'items';
    const presets = [['today', 'اليوم'], ['yesterday', 'أمس'], ['week', '7 أيام'], ['month', 'هذا الشهر'], ['lastmonth', 'الشهر الماضي']];
    const TABS = { items: 'الأصناف', categories: 'التصنيفات', employees: 'الموظفون', payments: 'طرق الدفع', modifiers: 'الإضافات', discounts: 'الخصومات', dining: 'نوع الطلب', days: 'الأيام' };
    const sm = r?.summary;
    const head = `<div class="page-head"><h1>التقارير</h1>
      ${globalThis.MORECASH_BACKEND ? '' : `<button class="btn sm" data-action="report-csv" ${r ? '' : 'disabled'}>`}${globalThis.MORECASH_BACKEND ? '' : `${icon('download', 'sm')} تصدير CSV</button>`}</div>
      <div class="toolbar"><div class="seg">${presets.map(([k, l]) => `<button class="${a.preset === k ? 'on' : ''}" data-action="report-preset" data-k="${k}">${l}</button>`).join('')}</div>
        <input type="date" id="rp-from" value="${esc(a.from ?? '')}" data-change="report-from" aria-label="من"><input type="date" id="rp-to" value="${esc(a.to ?? '')}" data-change="report-to" aria-label="إلى"></div>
      ${isBasic() && !hidden('reports-note') ? `<div class="plan-note"><span class="bn-ic">${icon('lock', 'sm')}</span><span>النسخة المجانية تعرض آخر 30 يوم${r?.limitedFrom ? ` (من ${esc(r.limitedFrom)})` : ''}. الأقدم محفوظ ويظهر بالاشتراك.</span><button class="btn sm" data-action="sub-open">اشترك</button>${hideBtn('reports-note')}</div>` : ''}`;
    if (!r) return `${head}<p class="muted">جارٍ التحميل…</p>`;
    const summary = `<div class="table-wrap"><table><tbody>
      <tr><td>إجمالي المبيعات</td><td class="num">${money(sm.gross)}</td><td>الإيصالات</td><td class="num">${sm.salesCount}</td></tr>
      <tr><td>المرتجعات</td><td class="num">${neg(sm.refunds)}</td><td>عمليات الاسترجاع</td><td class="num">${sm.refundsCount}</td></tr>
      <tr><td>الخصومات</td><td class="num">${neg(sm.discounts)}</td><td>متوسط الفاتورة</td><td class="num">${money(sm.avgSale)}</td></tr>
      <tr><td><b>صافي المبيعات</b></td><td class="num"><b>${money(sm.net)}</b></td><td>صافي النقد</td><td class="num">${money(sm.cashNet)}</td></tr>
      <tr><td>كلفة المبيعات</td><td class="num">${neg(sm.cogs)}</td><td>الضريبة</td><td class="num">${money(sm.tax)}</td></tr>
      <tr><td><b>الربح الإجمالي</b></td><td class="num"><b>${money(sm.profit)}</b></td><td>هامش الربح</td><td class="num">${sm.net ? `${Math.round((sm.profit / sm.net) * 100)}%` : '—'}</td></tr>
      <tr><td>المصروفات</td><td class="num">${neg(sm.expenses ?? 0)}</td><td>نقص المخزون (هدر وجرد)</td><td class="num">${neg(sm.stockLoss ?? 0)}</td></tr>
      <tr><td><b>صافي الربح</b></td><td class="num"><b style="color:${sm.netProfit < 0 ? 'var(--bad)' : 'inherit'}">${money(sm.netProfit ?? sm.profit)}</b></td><td></td><td></td></tr>
    </tbody></table></div>${costIssueNote(sm.costIssues)}${noCostNote(sm.noCost)}`;
    const table = reportTable(tab, r);
    return `${head}${trendChart(r, a)}${summary}
      <div class="seg" style="overflow-x:auto;max-width:100%">${Object.entries(TABS).map(([k, l]) => `<button class="${tab === k ? 'on' : ''}" data-action="report-tab" data-k="${k}">${l}</button>`).join('')}</div>
      <div class="table-wrap">${table}</div>`;
  },

  shifts(s, a) {
    const list = a.shifts;
    return `<div class="page-head"><h1>الورديات</h1></div>
      <div class="table-wrap"><table><thead><tr><th>#</th><th>الفتح</th><th>الإغلاق</th><th class="num">المتوقع</th><th class="num">الفعلي</th><th class="num">الفرق</th><th class="num">صافي المبيعات</th><th>ملاحظة</th></tr></thead>
      <tbody>${(list ?? []).map((x) => `<tr><td class="num">${x.number}</td><td class="small">${dateTime(x.openedAt, tz())}<div class="muted">${esc(x.openedByName)}</div></td>
        <td class="small">${x.closedAt ? `${dateTime(x.closedAt, tz())}<div class="muted">${esc(x.closedByName)}</div>` : '<span class="pill ok">مفتوحة</span>'}</td>
        <td class="num">${x.summary ? money(x.summary.expectedCash) : '—'}</td><td class="num">${x.actualCash !== undefined ? money(x.actualCash) : '—'}</td>
        <td class="num">${x.difference !== undefined ? `<span class="pill ${x.difference === 0 ? 'ok' : x.difference < 0 ? 'bad' : 'warn'}">${money(x.difference, { sign: true })}</span>` : '—'}</td>
        <td class="num">${x.summary ? money(x.summary.net) : '—'}</td><td class="small">${esc(x.note ?? '')}</td></tr>`).join('') || `<tr><td colspan="8" class="muted">${list ? 'لا ورديات' : 'جارٍ التحميل…'}</td></tr>`}</tbody></table></div>`;
  },

  items(s, a) {
    const items = a.items;
    const cats = new Map((a.categories ?? []).map((c) => [c.id, c]));
    const f = a.itemFilter ?? 'sale';
    const q = (a.itemSearch ?? '').trim();
    const list = (items ?? []).filter((i) => (f === 'sale' ? i.forSale : !i.forSale) && (!q || i.name.includes(q)));
    if (f === 'ing' && isBasic()) {
      return `<div class="page-head"><h1>الأصناف</h1></div><div class="toolbar"><div class="seg"><button data-action="items-filter" data-f="sale">للبيع</button><button class="on" data-action="items-filter" data-f="ing">المكونات ${lockTag('inventory')}</button></div></div>${lockedView('inventory', { inline: true })}`;
    }
    return `<div class="page-head"><h1>الأصناف</h1><span class="row"><button class="btn" data-action="menu-import-open">${icon('download', 'sm')} استيراد المنيو</button><button class="btn primary" data-action="item-new">${icon('plus', 'sm')} صنف جديد</button></span></div>
      <div class="toolbar"><div class="seg"><button class="${f === 'sale' ? 'on' : ''}" data-action="items-filter" data-f="sale">للبيع</button><button class="${f === 'ing' ? 'on' : ''}" data-action="items-filter" data-f="ing">المكونات</button></div>
        <input type="search" id="it-search" placeholder="بحث" value="${esc(q)}" data-input="items-search"></div>
      <div class="table-wrap"><table><thead><tr><th>الصنف</th><th>${f === 'sale' ? 'التصنيف' : 'الوحدة'}</th><th>الأحجام</th><th class="num">${f === 'sale' ? 'السعر' : 'التكلفة/وحدة'}</th><th class="num">المخزون</th></tr></thead>
      <tbody>${list.map((i) => `<tr class="click" data-action="item-edit" data-id="${i.id}">
        <td><span class="row">${imageSrc(i) ? `<img class="thumb" src="${imageSrc(i)}" alt="">` : `<span class="swatch-dot c-${i.color}" style="width:14px;height:14px;border-radius:4px;background:var(--c);display:inline-block"></span>`}<b>${esc(i.name)}</b></span></td>
        <td>${f === 'sale' ? esc(cats.get(i.categoryId)?.name ?? '—') : esc(i.unit ?? '')}</td>
        <td class="small">${i.variants.map((v) => esc(v.name || '—')).join('، ')}</td>
        <td class="num">${f === 'sale' ? i.variants.map((v) => money(v.price, { symbol: false })).join(' / ') : `${formatMilli(i.variants[0]?.costMilli ?? 0)} د.ع`}</td>
        <td class="num">${i.variants.map((v) => (v.recipe?.length ? '<span class="pill">وصفة</span>' : v.trackStock ? `<span class="pill ${v.stock <= v.lowStock ? 'warn' : ''}">${v.stock}</span>` : '—')).join(' ')}</td></tr>`).join('')
        || `<tr><td colspan="5"><div class="empty">${icon('cup')}<p>${items ? 'لا أصناف' : 'جارٍ التحميل…'}</p>${items && f === 'sale' && !q ? `<button class="btn primary" data-action="menu-import-open">${icon('download', 'sm')} استورد منيو مقهاك دفعة واحدة</button>` : ''}</div></td></tr>`}</tbody></table></div>`;
  },

  categories(s, a) {
    return simpleList('التصنيفات', 'category', a.categories, ['الاسم', 'اللون', 'الترتيب'],
      (c) => [`<b>${esc(c.name)}</b>${c.active === false ? ' <span class="pill">مؤرشف</span>' : ''}`, `<span class="pill c-${c.color}" style="background:var(--c);color:#fff">${COLORS[c.color]}</span>`, `<span class="num">${c.sort}</span>`]);
  },
  modifiers(s, a) {
    return simpleList('الإضافات', 'modifier', (a.modifiers ?? []).filter((m) => m.active !== false), ['المجموعة', 'النوع', 'الخيارات'],
      (m) => [`<b>${esc(m.name)}</b>${m.required ? ' <span class="pill petrol">إلزامي</span>' : ''}`, m.selection === 'single' ? 'خيار واحد' : 'متعدد',
        `<span class="small">${m.options.map((o) => `${esc(o.name)}${o.price ? ` (+${money(o.price, { symbol: false })})` : ''}`).join('، ')}</span>`]);
  },
  discounts(s, a) {
    const list = simpleList('الخصومات', 'discount', (a.discounts ?? []).filter((d) => d.active !== false), ['الخصم', 'القيمة', 'القيود'],
      (d) => [`<b>${esc(d.name)}</b>`, `<span class="num">${d.type === 'percent' ? pct(d.value) : money(d.value)}</span>`, d.restricted ? '<span class="pill warn">يتطلب مديراً</span>' : '<span class="muted">—</span>']);
    // الكوبونات: رمز يكتبه الكاشير أو يُرسل للزبون بواتساب (ضمن الاشتراك)
    const day = (d) => (d ? String(d).slice(0, 10) : '');
    const coupons = isBasic() ? `<section class="card pad stack" style="margin-top:18px"><h2>الكوبونات ${lockTag('loyalty')}</h2><p class="muted" style="margin:0">رموز خصم ترسلها لزبائنك (مثل HALA10) بحدود وتاريخ انتهاء. ضمن الاشتراك الكامل.</p><button class="btn sm" data-action="sub-open">اشترك</button></section>`
      : `<div class="page-head" style="margin-top:22px"><h2>الكوبونات</h2><button class="btn primary" data-action="coupon-new">${icon('plus', 'sm')} كوبون</button></div>
      <p class="muted small" style="margin:0 0 8px">الكاشير يكتب الرمز من «خصم» في شاشة البيع. ابعث الرمز للزبائن الغائبين من صفحة العملاء.</p>
      <div class="table-wrap"><table><thead><tr><th>الرمز</th><th>الخصم</th><th>الشروط</th><th class="num">الاستخدام</th><th>الحالة</th></tr></thead><tbody>
      ${(a.coupons ?? []).map((c) => {
        const expired = c.expiresAt && new Date(c.expiresAt) < new Date();
        const status = !c.active ? '<span class="pill">موقوف</span>' : expired ? '<span class="pill bad">منتهي</span>' : c.maxUses !== null && c.uses >= c.maxUses ? '<span class="pill warn">نفد</span>' : '<span class="pill ok">فعّال</span>';
        return `<tr class="click" data-action="coupon-edit" data-id="${c.id}"><td><b dir="ltr">${esc(c.code)}</b>${c.name && c.name !== c.code ? `<div class="muted small">${esc(c.name)}</div>` : ''}</td>
          <td class="num">${c.type === 'percent' ? pct(c.value) : money(c.value)}</td>
          <td class="small">${[c.showToCustomers ? 'ظاهر للزبائن' : '', c.minTotal ? `من ${money(c.minTotal)}` : '', c.oncePerCustomer ? 'مرة لكل زبون' : '', c.expiresAt ? `حتى ${day(c.expiresAt)}` : ''].filter(Boolean).join(' · ') || '<span class="muted">—</span>'}</td>
          <td class="num">${c.uses}${c.maxUses !== null ? ` / ${c.maxUses}` : ''}</td><td>${status}</td></tr>`;
      }).join('') || `<tr><td colspan="5" class="muted">${a.coupons ? 'لا كوبونات بعد' : 'جارٍ التحميل…'}</td></tr>`}</tbody></table></div>`;
    return list + coupons;
  },

  inventory(s, a) {
    const inv = a.inventory;
    if (!inv) return '<p class="muted">جارٍ التحميل…</p>';
    const f = a.invFilter ?? 'all';
    const rows = inv.rows.filter((r) => f === 'all' || (f === 'low' ? r.low : f === 'ing' ? r.ingredient : !r.ingredient));
    return `<div class="page-head"><h1>المخزون</h1><span class="muted">قيمة المخزون ${money(inv.totalValue)}</span>
        <div class="row wrap">
          ${can('admin.catalog') ? `<button class="btn" data-action="mat-new">${icon('plus', 'sm')} مادة جديدة</button>` : ''}
          <button class="btn primary" data-action="rcv-open">${icon('plus', 'sm')} استلام مشتريات</button>
          <label class="btn"><input type="file" accept="image/*" capture="environment" hidden data-change="rcv-scan" id="rcv-file">${icon('camera', 'sm')} تصوير فاتورة</label>
          <button class="btn" data-action="rcv-review">${icon('list', 'sm')} مراجعة الاستلام</button>
          <button class="btn sm ghost" data-action="inv-reconcile">${icon('check', 'sm')} مطابقة مع الدفتر</button></div></div>
      ${inv.lowCount ? `<div class="alert-low" role="alert">${icon('alert')}<div><b>${inv.lowCount} ${inv.lowCount === 1 ? 'مادة' : 'مواد'} تحت حد التنبيه</b>
        <div class="small">${inv.rows.filter((r) => r.low).map((r) => `${esc(r.name)}: ${r.stock.toLocaleString('en-US')} ${esc(r.unit)}`).join(' · ')}</div></div></div>` : ''}
      ${costWarn(inv.rows.filter((r) => r.issue))}
      <div class="toolbar"><div class="seg">${[['all', 'الكل'], ['low', `تحت الحد (${inv.lowCount})`], ['ing', 'المكونات'], ['goods', 'أصناف جاهزة']].map(([k, l]) => `<button class="${f === k ? 'on' : ''}" data-action="inv-filter" data-f="${k}">${l}</button>`).join('')}</div></div>
      <div class="table-wrap"><table><thead><tr><th>المادة</th><th class="num">الرصيد</th><th class="num">حد التنبيه</th><th class="num">التكلفة/وحدة</th><th class="num">القيمة</th><th></th></tr></thead>
      <tbody>${rows.map((r) => `<tr><td><b>${esc(r.name)}</b> ${r.ingredient ? '<span class="pill olive">مكون</span>' : ''}</td>
        <td class="num"><span class="pill ${r.stock <= 0 ? 'bad' : r.low ? 'warn' : 'ok'}">${r.stock.toLocaleString('en-US')} ${esc(r.unit)}</span></td>
        <td class="num"><button class="link-num" data-action="inv-low" data-id="${r.variantId}" title="تعديل حد التنبيه">${r.lowStock.toLocaleString('en-US')} ${icon('edit', 'sm')}</button></td><td class="num"><button class="link-num ${r.issue ? 'is-bad' : ''}" data-action="cost-open" data-id="${r.variantId}" title="${r.issue ? 'الكلفة عالية: شوف السبب وصحّحها' : 'تصحيح الكلفة'}">${r.issue ? icon('alert', 'sm') : ''}${formatMilli(r.costMilli)} ${icon('edit', 'sm')}</button></td><td class="num">${money(r.value)}</td>
        <td><div class="row" style="justify-content:flex-end"><button class="btn sm" data-action="inv-adjust" data-id="${r.variantId}">تعديل</button>
          <button class="icon-btn" data-action="inv-history" data-id="${r.variantId}" aria-label="السجل">${icon('list', 'sm')}</button>
          ${r.ingredient && can('admin.catalog') ? `<button class="icon-btn" data-action="mat-del" data-id="${r.itemId}" aria-label="حذف المادة" title="حذف المادة نهائياً">${icon('trash', 'sm')}</button>` : ''}</div></td></tr>`).join('')
        || '<tr><td colspan="6" class="muted">لا مواد</td></tr>'}</tbody></table></div>
      <p class="muted small">كل حركة (بيع، استلام، هدر، جرد) تُسجَّل في دفتر لا يُعدَّل. المشروبات تخصم مكوناتها حسب الوصفة لحظة البيع.</p>`;
  },

  employees(s, a) {
    return simpleList('الموظفون', 'employee', a.employees, ['الاسم', 'الدور', 'الحالة'],
      (e) => [`<span class="row"><span class="avatar" style="width:32px;height:32px;font-size:.8rem">${esc(e.name.slice(0, 1))}</span><b>${esc(e.name)}</b></span>`,
        `<span class="pill ${e.role === 'owner' ? 'petrol' : e.role === 'manager' ? 'olive' : ''}">${ROLES[e.role]}</span>`, e.active ? '<span class="pill ok">فعال</span>' : '<span class="pill">معطّل</span>']);
  },

  settings(s, a) {
    const st = a.settings;
    if (!st) return '<p class="muted">جارٍ التحميل…</p>';
    const sub = s.shop?.subscription;
    const tierName = sub?.tier === 'plus' ? '«بلس»' : '«الكاملة»';
    const SUBL = { active: `مشترك بـ${tierName}`, trial: sub?.auto ? 'التجربة (أول 30 يوم): كل ميزات «بلس» بحدود صغيرة' : `تجريبي مجاني بـ${tierName}`, basic: 'النسخة المجانية', expired: 'منتهي', pending: 'بانتظار الموافقة' };
    const subCard = sub && !sub.unlimited && s.employee?.role === 'owner' ? `<section class="card pad row wrap" id="st-sub"><div style="flex:1;min-width:200px"><h2 style="margin:0">الاشتراك</h2>
        <p class="muted" style="margin:4px 0 0">${SUBL[sub.status] ?? sub.status}${sub.until && sub.status !== 'basic' ? ` · حتى ${localDate(sub.until, tz())}` : ''}${sub.daysLeft ? ` · باقي ${sub.daysLeft} يوم` : ''}</p></div>
        <button type="button" class="btn ${sub.status === 'active' ? '' : 'primary'}" data-action="sub-open">${sub.status === 'active' ? 'تفاصيل الاشتراك' : 'اشترك الآن'}</button></section>` : '';
    return `<div class="page-head"><h1>الإعدادات</h1></div>
      ${subCard}
      <form class="stack" data-form="settings-save">
        <section class="card pad stack"><h2>المقهى والإيصال</h2>
          <div class="logo-row"><div class="logo-box">${shopLogo(s.settings?.logo?.src, 'shop-logo', `<span class="muted small">بلا شعار</span>`)}</div>
            <div class="stack" style="gap:6px"><b>شعار المقهى</b><span class="muted small">يظهر بشاشة فتح الكاشير، والشريط العلوي، ومنيو الزبون، والبيجر، وعلى الإيصال. PNG بخلفية شفافة يطلع أحلى.</span>
              <div class="row wrap"><label class="btn sm"><input type="file" accept="image/png,image/jpeg,image/webp" hidden data-change="st-logo" id="st-logo">${icon('camera', 'sm')} ${s.settings?.logo ? 'تغيير الشعار' : 'رفع الشعار'}</label>
              ${s.settings?.logo ? `<button type="button" class="btn sm ghost danger" data-action="st-logo-remove">${icon('trash', 'sm')} حذف</button>` : ''}</div></div></div>
          <div class="grid-3">${field('الاسم', `<input name="name" id="st-name" required value="${esc(st.name)}">`)}${field('العنوان', `<input name="address" id="st-address" value="${esc(st.address)}">`)}${field('الهاتف', `<input name="phone" id="st-phone" dir="ltr" value="${esc(st.phone)}">`)}</div>
          ${field('واتساب لاستلام تقرير الوردية', `<input name="reportPhone" id="st-report-phone" dir="ltr" inputmode="tel" value="${esc(st.reportPhone ?? '')}" placeholder="07701234567">`, 'عند إغلاق كل وردية يظهر زر يرسل التقرير لهذا الرقم على واتساب')}
          <div class="grid-2">${field('ترويسة الإيصال', `<input name="header" id="st-header" value="${esc(st.receipt.header)}">`)}${field('تذييل الإيصال', `<input name="footer" id="st-footer" value="${esc(st.receipt.footer)}">`)}</div>
          <label class="check"><input type="checkbox" name="showCustomer" ${st.receipt.showCustomer ? 'checked' : ''}> إظهار اسم العميل على الإيصال</label>
          <h3 style="margin-top:6px">الطباعة</h3>
          <div class="grid-2">${field('ورق الطابعة', `<select name="paper" id="st-paper"><option value="80" ${(st.receipt.paper ?? '80') === '80' ? 'selected' : ''}>إيصال حراري 80 مم</option><option value="58" ${st.receipt.paper === '58' ? 'selected' : ''}>إيصال حراري 58 مم (الطابعات الصغيرة)</option><option value="a4" ${st.receipt.paper === 'a4' ? 'selected' : ''}>فاتورة A4 (طابعة عادية)</option></select>`, 'الفاتورة A4 متاحة دائماً من زر «فاتورة» مهما كان اختيارك')}
            ${field('الرقم الضريبي (اختياري)', `<input name="taxId" id="st-taxid" maxlength="40" value="${esc(st.receipt.taxId ?? '')}">`, 'يظهر على الإيصال والفاتورة')}</div>
          <label class="check"><input type="checkbox" name="autoPrint" ${st.receipt.autoPrint ? 'checked' : ''}> طباعة الإيصال تلقائياً بعد كل دفع</label>
          <label class="check"><input type="checkbox" name="kitchenTicket" ${st.receipt.kitchenTicket ? 'checked' : ''}> طباعة تذكرة للمطبخ بلا أسعار بعد كل طلب (لمن لا يستخدم شاشة التحضير)</label>
          <button type="button" class="btn sm" data-action="print-test" style="align-self:flex-start">${icon('print', 'sm')} اطبع إيصال تجربة</button></section>
        <section class="card pad stack"><h2>الضريبة والنقد</h2>
          <div class="grid-3">
            ${field('الضريبة', `<select name="taxMode" id="st-tax-mode"><option value="none" ${st.tax.mode === 'none' ? 'selected' : ''}>بلا ضريبة</option><option value="added" ${st.tax.mode === 'added' ? 'selected' : ''}>مضافة على السعر</option><option value="included" ${st.tax.mode === 'included' ? 'selected' : ''}>مشمولة في السعر</option></select>`)}
            ${field('نسبة الضريبة %', `<input name="taxRate" id="st-tax-rate" inputmode="decimal" value="${st.tax.rateBp / 100}">`)}
            ${field('اسم الضريبة', `<input name="taxName" id="st-tax-name" value="${esc(st.tax.name)}">`)}
          </div>
          <div class="grid-3">
            ${field('تنبيه فرق الصندوق (د.ع)', `<input name="cashVarianceAlert" id="st-var" inputmode="numeric" value="${st.cashVarianceAlert}">`, 'فوقه تُطلب ملاحظة عند الإغلاق')}
          </div>
          <p class="muted small" style="margin:0">برنامج النقاط ومستويات الولاء صارت في <a href="#/customers">صفحة العملاء</a>.</p></section>
        <section class="card pad stack"><h2>طرق الدفع</h2>
          ${st.paymentTypes.map((p, i) => `<div class="row wrap"><input name="pt_name_${i}" id="pt-name-${i}" value="${esc(p.name)}" style="flex:1;min-width:140px" aria-label="اسم طريقة الدفع">
            <select name="pt_kind_${i}" id="pt-kind-${i}" style="width:auto" aria-label="النوع"><option value="cash" ${p.kind === 'cash' ? 'selected' : ''}>نقد (يدخل الدرج)</option><option value="card" ${p.kind === 'card' ? 'selected' : ''}>بطاقة</option><option value="other" ${p.kind === 'other' ? 'selected' : ''}>محفظة/أخرى</option></select>
            <label class="check"><input type="checkbox" name="pt_active_${i}" ${p.active ? 'checked' : ''}> فعالة</label></div>`).join('')}
          <button type="button" class="btn sm" data-action="settings-add-pt">${icon('plus', 'sm')} طريقة دفع</button></section>
        <section class="card pad stack"><h2>أنواع الطلب والميزات</h2>
          ${field('أنواع الطلب (مفصولة بفاصلة)', `<input name="dining" id="st-dining" value="${esc(st.diningOptions.map((d) => d.name).join('، '))}">`)}
          <label class="check"><input type="checkbox" name="kds" ${st.features.kds ? 'checked' : ''}> شاشة التحضير للباريستا</label>
          <label class="check"><input type="checkbox" name="openTickets" ${st.features.openTickets ? 'checked' : ''}> التذاكر المفتوحة (حفظ الطلبات للطاولات)</label>
          <label class="check"><input type="checkbox" name="qr" ${st.features.qr ? 'checked' : ''} ${isBasic() ? 'disabled' : ''}> ${lockTag('qr')}الطلب من الطاولة (QR): الزبون يشوف المنيو وبطاقة ولائه من موبايله، ويطلب، والكاشير يقبل أو يرفض</label>
          ${field('منين يگدر الزبون يرسل طلب؟', `<select name="qrOrderFrom" id="st-qr-from"><option value="network" ${st.qrOrderFrom !== 'anywhere' ? 'selected' : ''}>بس من واي فاي المقهى (أنصح بيه)</option><option value="anywhere" ${st.qrOrderFrom === 'anywhere' ? 'selected' : ''}>من أي مكان (عام)</option></select>`, 'المنيو و«بطاقتي» تنفتح من أي مكان دائماً. «عام» = أي أحد عنده الرمز يرسل طلب حتى من بيته؛ الكاشير يشوفه معلّم «من برا المقهى» ويقبل أو يرفض أو يحظر.')}
          ${field('اسم شبكة الواي فاي للزبائن', `<input name="qrWifi" id="st-qr-wifi" maxlength="40" dir="auto" value="${esc(st.qrWifi ?? '')}" placeholder="مثلاً: Zaytoon-Guests">`, 'يظهر للزبون إذا مسح الرمز وهو مو على شبكة المقهى، ويُطبع تحت الرمز')}
          ${field('لما الزبون مو على الشبكة، شنو يطلعله؟', `<select name="qrWifiShowPass" id="st-qr-showpass"><option value="no" ${st.qrWifiShowPass ? '' : 'selected'}>بس «اتصل بواي فاي المقهى» (كلمة السر من الكاشير)</option><option value="yes" ${st.qrWifiShowPass ? 'selected' : ''}>اسم الشبكة وكلمة السر</option></select>`)}
          ${field('كلمة سر الواي فاي', `<input name="qrWifiPass" id="st-qr-pass" maxlength="63" dir="ltr" autocomplete="off" value="${esc(st.qrWifiPass ?? '')}" placeholder="اختياري">`, 'تطلع للزبون (مع زر نسخ) وتنطبع تحت الرمز بس إذا اخترت «اسم الشبكة وكلمة السر». أي أحد يمسح رمز الطاولة يشوفها.')}</section>
        <div><button class="btn primary lg" type="submit" ${s.busy ? 'disabled' : ''}>حفظ الإعدادات</button></div>
      </form>
      ${accountCard(s, a.account)}`;
  },
};

const neg = (v) => (v ? `−${money(v)}` : money(0));
const latin = (v) => String(v ?? '').trim().replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x06f0));
const EXPENSE_CATS = { rent: 'إيجار', salaries: 'رواتب', utilities: 'كهرباء وماء', supplies: 'مشتريات', maintenance: 'صيانة', other: 'أخرى' };
const EXPENSE_NAMES = { ...EXPENSE_CATS, advances: 'سحوبات من الرواتب' }; // بند قديم: السحوبات الآن ضمن «رواتب»

// ---------------------------------------------------------------- سجل العمليات
const AUDIT_LABELS = {
  'receipt.refund': 'استرجاع', 'receipt.cancel': 'إلغاء طلب', 'inventory.receive_fix': 'تصحيح استلام', 'inventory.threshold': 'تعديل حد التنبيه', 'inventory.shortfall': 'بيع بنقص مخزون',
  'hr.bonus': 'حافز', 'hr.fine': 'غرامة', 'hr.adjustment_delete': 'حذف حافز/غرامة', 'hr.attendance_fix': 'تصحيح حضور', 'hr.leave_approved': 'موافقة إجازة', 'hr.leave_rejected': 'رفض إجازة', 'hr.award': 'موظف الشهر', 'hr.policy': 'إعدادات الموارد البشرية', 'hr.profile': 'ملف موظف', 'hr.advance': 'سحب من الراتب', 'hr.advance_cancel': 'إلغاء سحب من الراتب', 'hr.payroll_pay': 'صرف راتب', 'hr.payroll_cancel': 'إلغاء صرف راتب', 'discount.restricted': 'خصم مقيد على بيع', 'discount.update': 'تعديل خصم', 'coupon.create': 'كوبون جديد', 'coupon.update': 'تعديل كوبون', 'wallet.topup': 'شحن محفظة زبون', 'discounts.archive': 'أرشفة خصم',
  'inventory.receive': 'استلام مخزون', 'inventory.loss': 'هدر/تالف', 'inventory.count': 'جرد', 'inventory.adjust': 'تعديل مخزون', 'inventory.reconcile': 'مطابقة المخزون', 'inventory.delete': 'حذف مادة نهائياً', 'inventory.cost': 'تغيير كلفة يدوي',
  'item.create': 'صنف جديد', 'item.update': 'تعديل صنف/سعر', 'items.archive': 'أرشفة صنف', 'categories.archive': 'أرشفة تصنيف', 'modifiers.archive': 'أرشفة إضافة',
  'shift.open': 'فتح وردية', 'shift.close': 'إغلاق وردية', 'shift.pay_in': 'إدخال نقد للدرج', 'shift.pay_out': 'سحب نقد من الدرج',
  'ticket.delete': 'حذف تذكرة محفوظة', 'ticket.move': 'نقل طاولة', 'employee.create': 'موظف جديد', 'employee.update': 'تعديل موظف', 'settings.update': 'تعديل الإعدادات',
  'expense.create': 'مصروف', 'expense.delete': 'حذف مصروف',
};
const AUDIT_WARN = new Set(['inventory.delete', 'inventory.cost', 'receipt.refund', 'receipt.cancel', 'inventory.receive_fix', 'hr.adjustment_delete', 'hr.attendance_fix', 'discount.restricted', 'inventory.loss', 'inventory.adjust', 'shift.pay_out', 'ticket.delete', 'item.update', 'expense.delete']);

function auditDetails(x) {
  const d = x.data ?? {};
  const parts = [];
  if (d.sale) parts.push(`إيصال #${d.sale}${d.refund ? ` ← استرجاع #${d.refund}` : ''}`);
  if (d.receipt) parts.push(`إيصال #${d.receipt}`);
  if (Number.isSafeInteger(d.total)) parts.push(money(d.total));
  if (d.discount) parts.push(esc(d.discount));
  if (d.reason) parts.push(`السبب: ${esc(d.reason)}`);
  if (d.source === 'kds') parts.push('من شاشة التحضير');
  if (Number.isSafeInteger(d.wasteCost)) parts.push(`هدر ${money(d.wasteCost)}`);
  if (d.name) parts.push(esc(d.name));
  for (const c of d.priceChanges ?? []) parts.push(`${esc(c.variant || 'السعر')}: ${money(c.from)} ← ${money(c.to)}`);
  if (d.removedSizes) parts.push(`حُذف ${d.removedSizes} حجم`);
  for (const c of d.costChanges ?? []) parts.push(`${esc(c.variant || 'الكلفة')}: ${formatMilli(c.from)} ← ${formatMilli(c.to)} د.ع للوحدة`);
  if (d.unitTo !== undefined && d.unitTo !== d.unitFrom) parts.push(`سعر الوحدة: ${d.unitFrom === null ? 'بلا سعر' : formatMilli(d.unitFrom)} ← ${formatMilli(d.unitTo)} د.ع`);
  if (d.salesFixed) parts.push(`تصححت كلفة ${d.salesFixed.toLocaleString('en-US')} إيصال`);
  if (Number.isSafeInteger(d.delta)) parts.push(`الكمية ${d.delta > 0 ? '+' : ''}${d.delta.toLocaleString('en-US')}`);
  if (Number.isSafeInteger(d.amount)) parts.push(money(d.amount));
  if (Number.isSafeInteger(d.difference)) parts.push(`الفرق ${money(d.difference, { sign: true })}`);
  if (Number.isSafeInteger(d.startingCash)) parts.push(`بداية ${money(d.startingCash)}`);
  if (d.role) parts.push(esc(ROLES[d.role] ?? d.role));
  if (d.pinChanged) parts.push('تغيير الرمز');
  if (d.active === false) parts.push('تعطيل');
  if (d.category) parts.push(esc(d.category));
  if (d.note) parts.push(esc(d.note));
  if (Array.isArray(d.keys) && d.keys.length) parts.push(esc(d.keys.join('، ')));
  return parts.join(' · ') || '—';
}

const qty = (n, unit) => `${Number(n).toLocaleString('en-US')} ${esc(unit ?? '')}`;

// ---------------------------------------------------------------- إلى أين ذهبت الفلوس: ملخص مرتبط بمصادره (بلا قيود مكررة)
// الترتيب (2026-12-04، طلب المالك): أرقام سريعة ← السلسلة بأشرطة بألوان الحلقة + الحلقة ← خرج من المقهى ← سجل المصروفات
const share = (v, base) => (base > 0 ? Math.round((v / base) * 100) : 0);
function profitKpis(p) {
  const loss = p.netProfit < 0;
  const costs = p.operating + p.salaries + p.stockLoss;
  return `<div class="kpis pf-kpis">
    <div class="kpi"><span class="label">صافي المبيعات</span><b>${money(p.net)}</b><span class="muted small">بعد الخصومات والمرتجعات</span></div>
    <div class="kpi"><span class="label">الربح الإجمالي</span><b>${money(p.profit)}</b><span class="muted small">${p.net > 0 ? `هامش ${share(p.profit, p.net)}% بعد كلفة المبيعات` : 'بعد كلفة المبيعات'}</span></div>
    <div class="kpi"><span class="label">المصاريف والرواتب والنقص</span><b>${money(costs)}</b><span class="muted small">${p.net > 0 ? `${share(costs, p.net)}% من المبيعات` : '—'}</span></div>
    <div class="kpi lead ${loss ? 'pf-loss' : ''}"><span class="label">${loss ? 'خسارة الفترة' : 'صافي الربح'}</span><b>${money(p.netProfit)}</b><span class="small" style="opacity:.8">${p.net > 0 ? (loss ? 'التكاليف أكثر من المبيعات' : `${share(p.netProfit, p.net)}% من كل مبيعات`) : 'ما أكو مبيعات بهالفترة'}</span></div>
  </div>`;
}
/** خطوة بالسلسلة: الشريط = شكد باقي من صافي المبيعات بعدها، والجزء المقصوص منها بلون الطين (مثل القمع) */
function chainStep(label, value, { base, left = value, cut = 0, href = null, note = '', kind = '', n = null } = {}) {
  const w = (v) => (base > 0 ? Math.min(100, Math.max(0, (v / base) * 100)) : 0);
  const keep = w(left); const gone = cut > 0 ? Math.min(100 - keep, Math.max(1, w(left + cut) - keep)) : 0;
  return `<li class="pf-step ${kind}">
    ${n ? `<span class="pf-n num">${n}</span>` : ''}
    <span class="pf-label">${href ? `<a href="${href}">${label}</a>` : label}${note ? `<small>${note}</small>` : ''}</span>
    <b class="num ${(cut && value) || (kind === 'total' && value < 0) ? 'pf-minus' : ''}">${cut && value ? '− ' : ''}${money(value)}</b>
    <span class="pf-bar"><span class="pf-left" style="width:${keep.toFixed(1)}%"></span>${gone ? `<span class="pf-cut" style="width:${gone.toFixed(1)}%"></span>` : ''}</span>
  </li>`;
}
function spendingPanel(sp) {
  if (!sp) return '';
  const p = sp.profit;
  const c = sp.cash;
  const base = p.net;
  // الباقي من المبيعات بعد كل خطوة
  let left = p.net; let n = 0;
  const step = (label, v, o = {}) => { if (!v && !o.always) return ''; left -= v; n += 1; return chainStep(label, v, { base, left, cut: v, n, ...o }); };
  const cashRows = [
    ['مصروفات التشغيل', c.operating, null, Object.entries(c.byCategory).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${EXPENSE_NAMES[k] ?? k} ${money(v)}`).join('، ')],
    ['الرواتب', c.salaries, '#/admin/hr', `تشمل الحوافز ناقص الغرامات${c.advances ? `، ومنها سحوبات خلال الشهر ${money(c.advances)}` : ''}`],
    ['مشتريات المخزون', c.purchases, '#/admin/inventory', [c.purchasesFromDrawer ? `منها ${money(c.purchasesFromDrawer)} من الدرج` : 'من الاستلام وتصحيحاته', c.purchasesNoCost ? `و${c.purchasesNoCost} استلام بلا سعر` : ''].filter(Boolean).join(' · ')],
  ];
  return `${profitKpis(p)}
    ${costIssueNote(sp.costs.issues)}${noCostNote(sp.costs.noCost)}
    <div class="pf-grid">
      <section class="card pad stack pf-chain-card">
        <div class="pf-head"><h2>من المبيعات للربح الصافي</h2><span class="pf-key"><i class="pf-left"></i>الباقي <i class="pf-cut"></i>راح بهالخطوة</span></div>
        <ol class="pf-chain">
          ${chainStep('صافي المبيعات', p.net, { base, href: '#/admin/reports', note: 'بعد الخصومات والمرتجعات', kind: 'start' })}
          ${step('كلفة المبيعات', p.cogs, { note: 'المكونات والأصناف اللي انباعت فعلاً', always: true })}
          ${step('الضريبة المشمولة بالأسعار', p.taxIncluded)}
          ${chainStep('الربح الإجمالي', p.profit, { base, kind: 'sub' })}
          ${step('مصروفات التشغيل', p.operating)}
          ${step('الرواتب', p.salaries, { href: '#/admin/hr' })}
          ${step('نقص المخزون', p.stockLoss, { href: '#/admin/inventory', note: 'هدر وفروقات جرد بتكلفتها' })}
          ${chainStep('صافي الربح', p.netProfit, { base, kind: 'total' })}
        </ol>
        ${!p.operating && !p.salaries && !p.stockLoss ? '<p class="muted small" style="margin:0">ما انسجلت مصروفات ولا رواتب ولا نقص مخزون بهالفترة.</p>' : ''}
        <details class="pf-how"><summary>شلون انحسبت؟</summary>
          <p>من غير نقد: خصومات للزبائن ${money(sp.costs.discounts)} (مطروحة من المبيعات)، هدر الطلبات الملغاة ${money(sp.costs.waste)} (ضمن الكلفة)، حوافز مسجّلة ${money(sp.hr.bonuses)} وغرامات ${money(sp.hr.fines)} (تدخل الرواتب عند الصرف).</p>
          <p>المشتريات ما تنطرح من الربح مرة ثانية: الربح يحسب كلفة المكونات اللي انباعت فعلاً، والمشتريات تبين بـ«خرج من المقهى».</p></details>
      </section>
      ${profitRing(p)}
    </div>
    <section class="card pad stack">
      <div class="pf-head"><h2>خرج من المقهى</h2><b class="num pf-big">${money(c.total)}</b></div>
      <p class="muted small" style="margin:0">النقد اللي طلع فعلاً بهالفترة، حتى المشتريات اللي بعدها بالمخزون.</p>
      ${c.total ? `<div class="pf-stack" role="img" aria-label="توزيع النقد الخارج">${cashRows.filter(([, v]) => v > 0).map(([l, v], i) => `<span style="width:${((v / c.total) * 100).toFixed(1)}%;background:var(--ring-${[2, 3, 1][cashRows.findIndex((r) => r[0] === l)]})" title="${l}: ${money(v)}"></span>`).join('')}</div>` : ''}
      <ul class="pf-cash">${cashRows.map(([l, v, href, note], i) => (!v && c.total ? '' : `<li><i style="background:var(--ring-${[2, 3, 1][i]})"></i><span>${href ? `<a href="${href}">${l}</a>` : l}${note && v ? `<small>${note}</small>` : ''}</span><b class="num">${money(v)}</b><span class="muted small num">${c.total ? `${share(v, c.total)}%` : ''}</span></li>`)).join('')}</ul>
    </section>`;
}

/**
 * «وين راحت فلوس المبيعات»: كل دينار من صافي المبيعات راح لكلفة المبيعات أو المصروفات أو الرواتب أو النقص أو الضريبة،
 * والباقي صافي الربح (ليموني). بالخسارة: الحلقة = التكاليف. لون كل بند ثابت مهما اختفى غيره.
 */
const RING = [['keep', 'صافي الربح', 1], ['cogs', 'كلفة المبيعات', 2], ['operating', 'المصروفات', 3], ['salaries', 'الرواتب', 4], ['taxIncluded', 'الضريبة', 5], ['stockLoss', 'نقص المخزون', 6]];
function profitRing(p) {
  const vals = { ...p, keep: Math.max(0, p.netProfit) };
  const loss = p.netProfit < 0;
  const parts = p.net > 0 ? RING.map(([k, label, c]) => ({ label, c, v: Math.max(0, vals[k] ?? 0) })).filter((x) => x.v > 0) : [];
  return heroRing({ title: 'وين راحت فلوس المبيعات؟', label: loss ? 'التكاليف أكثر من المبيعات بـ' : 'بقى إلك من كل 100 دينار', value: loss ? money(-p.netProfit) : p.net > 0 ? String(share(p.netProfit, p.net)) : '—', loss,
    parts, base: loss ? null : p.net, empty: 'الحلقة تطلع أول ما تصير مبيعات بهالفترة.' });
}
/** سعر الوحدة من المبلغ والكمية، يتحدث وانت تكتب */
function cfLive(m) {
  const [q, t] = [parseAmount(m.draft.qty), parseAmount(m.draft.total)];
  if (!(q > 0) || t === null || !Number.isSafeInteger(q) || !Number.isSafeInteger(t)) return 'اكتب المبلغ حتى يطلع سعر الوحدة.';
  return `يطلع: <b>${perUnit(Math.round((t * 1000) / q), m.row.unit)}</b>`;
}
const milli = (x) => Number(x).toLocaleString('en-US', { maximumFractionDigits: 3 });
const parseIssue = (d) => { try { return JSON.parse(d); } catch { return { item: d ?? '', price: 0, cost: 0, ingredient: '', unit: '', unitCost: '0', recipeQty: 1 }; } };
/** تنبيه الاستلام: بهالسعر كلفة صنف تصير أكبر من سعر بيعه */
function costIssueBox(x) {
  if (!x) return '';
  return `<div class="cost-alert" role="alert"><b>${icon('alert', 'sm')} انتبه: بهالسعر «${esc(x.item)}» يصير كلفته ${money(x.cost)} وهو ينباع بـ ${money(x.price)}</b>
    <span>${x.ingredient ? `السبب: ${esc(x.ingredient)} صار ${milli(x.unitCost)} د.ع لكل ${esc(x.unit)}${x.recipeQty > 1 ? ` (والوصفة تاخذ ${x.recipeQty.toLocaleString('en-US')} ${esc(x.unit)})` : ''}. ` : ''}غالباً الكمية انكتبت بالكيلو أو الكرتونة ووحدة المادة <b>${esc(x.unit || 'غرام')}</b>: اكتب الكمية بالـ${esc(x.unit || 'غرام')} (كيلو = 1000) أو صحّح المبلغ.</span>
    <span class="muted small">إذا الأرقام صحيحة فعلاً اضغط التأكيد مرة ثانية.</span></div>`;
}
/** سعر الوحدة الصغيرة ومعه سعر الكيلو/اللتر: الغلط ينشاف بالكيلو أسرع */
const BIG_UNIT = { غ: 'الكيلو', غرام: 'الكيلو', مل: 'اللتر' };
const perBig = (m, unit) => (BIG_UNIT[unit] ? `${money(m)} ${BIG_UNIT[unit].replace(/^ال/, 'لل')}` : '');
const perUnit = (m, unit) => (m === null ? 'بلا سعر' : `${formatMilli(m)} د.ع لكل ${esc(unit)}${BIG_UNIT[unit] ? ` (${perBig(m, unit)})` : ''}`);
/** شنو الغلط على الأغلب؟ من نسبة السعر إلى سعر باقي الاستلامات */
function costGuess(x, unit) {
  const k = x.ratio;
  if (!k) return '';
  const big = BIG_UNIT[unit];
  if (k >= 500 && k <= 2000 && big) return `أغلى من المعتاد ${milli(Math.round(k))} مرة: غالباً الكمية انكتبت ب${big} بدل ${unit === 'مل' ? 'المل' : 'الغرام'}`;
  if (k >= 8 && k <= 12.5) return 'أغلى من المعتاد 10 مرات تقريباً: غالباً صفر زايد بالمبلغ أو ناقص بالكمية';
  if (k >= 80 && k <= 125) return 'أغلى من المعتاد 100 مرة تقريباً: غالباً صفرين زايدين بالمبلغ';
  if (k >= 3) return `أغلى من المعتاد ${milli(Math.round(k))} مرة`;
  if (k <= 0.34) return `أرخص من المعتاد ${milli(Math.round(1 / k))} مرة: غالباً المبلغ ناقص أو الكمية زايدة`;
  return '';
}
/** أعلى صفحة المخزون: مواد كلفتها تخلّي أصناف بخسارة */
function costWarn(rows) {
  if (!rows.length) return '';
  return `<div class="cost-alert" role="alert"><b>${icon('alert', 'sm')} ${rows.length === 1 ? 'مادة كلفتها أعلى من المعقول' : `${rows.length} مواد كلفتها أعلى من المعقول`}</b>
    <ul>${rows.map((r) => `<li><b>${esc(r.name)}</b>: ${perUnit(r.costMilli, r.unit)}. «${esc(r.issue.item)}» ينباع بـ ${money(r.issue.price)} وكلفته صارت ${money(r.issue.cost)}. <button class="btn sm" data-action="cost-open" data-id="${r.variantId}">شوف السبب وصحّح</button></li>`).join('')}</ul></div>`;
}
/** ليش الربح الإجمالي بالسالب: أصناف كلفتها أكبر من سعرها، مع المادة المسببة */
function costIssueNote(list = []) {
  if (!list?.length) return '';
  return `<div class="cost-alert" role="alert"><b>${icon('alert', 'sm')} الربح بالسالب لأن كلفة ${list.length === 1 ? 'صنف' : `${list.length} أصناف`} أكبر من سعر بيعه:</b>
    <ul>${list.map((x) => `<li><b>${esc(x.label)}</b>: ينباع بـ ${money(x.unitPrice)} وانحسبت كلفته ${money(x.unitCost)}${x.cause ? ` — السبب: <b>${esc(x.cause.name)}</b> بسعر ${milli(x.cause.unitCostMilli / 1000)} د.ع لكل ${esc(x.cause.unit)}${x.cause.qty > 1 ? ` × ${x.cause.qty.toLocaleString('en-US')} ${esc(x.cause.unit)} بالوصفة` : ''}` : ''}${x.nowCost <= x.unitPrice ? ' <span class="pill ok">انصلحت كلفته هسه</span>' : ''}</li>`).join('')}</ul>
    <span>الأشيع: استلام بالكيلو والمادة وحدتها غرام، فيصير سعر الغرام أغلى 1000 مرة. صحّحه من «مراجعة الاستلام» بالمخزون (تنصلح وياه كلفة المبيعات اللي صارت بالسعر الغلط).</span>
    <a class="btn sm" href="#/admin/inventory">${icon('box', 'sm')} المخزون ومراجعة الاستلام</a></div>`;
}
/** أصناف انباعت بلا كلفة: ربحها محسوب كامل سعرها، فصافي الربح يطلع أكبر من الحقيقي */
function noCostNote(list = []) {
  if (!list.length) return '';
  return `<div class="plan-note" style="margin:0"><span class="bn-ic">${icon('alert', 'sm')}</span><span>صافي الربح أكبر من الحقيقي: ${list.length} صنف انباع بلا كلفة (${list.slice(0, 4).map((x) => esc(x.label)).join('، ')}${list.length > 4 ? '…' : ''}). حدد كلفته أو وصفته من «الأصناف» حتى تنحسب كلفة المبيعات صح.</span><a class="btn sm" href="#/admin/items">الأصناف</a></div>`;
}

// ---------------------------------------------------------------- التقرير اليومي: نص للمشاركة وورقة للطباعة
function dailyText(d) {
  const sm = d.summary;
  const lines = [
    `📊 التقرير اليومي — ${d.shopName}`, `📅 ${d.date}`, '',
    `صافي المبيعات: ${money(sm.net)}`, `عدد الإيصالات: ${sm.salesCount}`, `متوسط الفاتورة: ${money(sm.avgSale)}`, `كلفة المبيعات: ${money(sm.cogs)}`, `الربح الإجمالي: ${money(sm.profit)}`,
    ...(sm.expenses ? [`المصروفات: ${money(sm.expenses)}`] : []), ...(sm.stockLoss ? [`نقص المخزون (هدر وجرد): ${money(sm.stockLoss)}`] : []), `💰 صافي الربح: ${money(sm.netProfit)}`,
    ...(sm.refundsCount ? [`المرتجعات: ${money(sm.refunds)} (${sm.refundsCount})`] : []),
    ...(sm.discounts ? [`الخصومات: ${money(sm.discounts)}`] : []),
    ...((d.cancelled ?? []).length ? ['', `❌ الإيصالات الملغاة (${d.cancelled.length})${sm.wasteCost ? ` — هدر ${money(sm.wasteCost)}` : ''}:`, ...d.cancelled.map((c) => `• #${c.saleNumber} ${c.items}: ${money(c.total)} — ${c.reason} (${c.by})`)] : []),
    '', '💳 طرق الدفع:', ...d.byPayment.map((p) => `• ${p.label}: ${money(p.net)} (${p.count})`),
    '', '☕ الأصناف المباعة:', ...d.byItem.map((i) => `• ${i.label}: ${i.qty - i.refundedQty} — ${money(i.net)}`),
  ];
  if (d.consumption.length) {
    lines.push('', '📦 الموارد المصروفة:', ...d.consumption.map((c) => `• ${c.name}: ${Number(c.used).toLocaleString('en-US')} ${c.unit}${c.loss ? ` (+هدر ${c.loss})` : ''} — المتبقي ${Number(c.stock).toLocaleString('en-US')}`));
    lines.push(`قيمة الموارد المصروفة (بسعرها الحالي): ${money(d.consumptionCost)}`);
  }
  if (d.lowStock.length) lines.push('', '⚠️ تحت حد التنبيه:', ...d.lowStock.map((c) => `• ${c.name}: ${Number(c.stock).toLocaleString('en-US')} ${c.unit}`));
  return lines.join('\n');
}

function dailyHtml(d) {
  const sm = d.summary;
  const m = (v) => money(v, { symbol: false });
  const row = (a, b) => `<div class="row80"><span>${a}</span><span>${b}</span></div>`;
  return `<div class="paper80">
    <div class="c big">${esc(d.shopName)}</div><div class="c">التقرير اليومي · ${esc(d.date)}</div><hr>
    ${row('<b>صافي المبيعات د.ع</b>', `<b>${m(sm.net)}</b>`)}${row('الإيصالات', sm.salesCount)}${row('متوسط الفاتورة', m(sm.avgSale))}${row('كلفة المبيعات', `-${m(sm.cogs)}`)}${row('الربح الإجمالي', m(sm.profit))}
    ${sm.expenses ? row('المصروفات', `-${m(sm.expenses)}`) : ''}${sm.stockLoss ? row('نقص المخزون', `-${m(sm.stockLoss)}`) : ''}${row('<b>صافي الربح</b>', `<b>${m(sm.netProfit)}</b>`)}
    ${sm.refundsCount ? row(`المرتجعات (${sm.refundsCount})`, `-${m(sm.refunds)}`) : ''}${sm.discounts ? row('الخصومات', `-${m(sm.discounts)}`) : ''}
    ${(d.cancelled ?? []).length ? `<hr><b>الإيصالات الملغاة</b>${d.cancelled.map((c) => row(`#${c.saleNumber} ${esc(c.reason)}`, `-${m(c.total)}`)).join('')}${sm.wasteCost ? row('الهدر', m(sm.wasteCost)) : ''}` : ''}
    <hr><b>طرق الدفع</b>${d.byPayment.map((p) => row(`${esc(p.label)} (${p.count})`, m(p.net))).join('')}
    <hr><b>الأصناف المباعة</b>${d.byItem.map((i) => row(`${i.qty - i.refundedQty}× ${esc(i.label)}`, m(i.net))).join('')}
    ${d.consumption.length ? `<hr><b>الموارد المصروفة</b>${d.consumption.map((c) => row(esc(c.name), `${Number(c.used + c.loss).toLocaleString('en-US')} ${esc(c.unit)}`)).join('')}${row('التكلفة', m(d.consumptionCost))}` : ''}
    ${d.lowStock.length ? `<hr><b>تحت حد التنبيه</b>${d.lowStock.map((c) => row(esc(c.name), `${Number(c.stock).toLocaleString('en-US')} ${esc(c.unit)}`)).join('')}` : ''}
    <hr><div class="c">طُبع ${esc(dateTime(Date.now(), tz()))}</div>
  </div>`;
}

function simpleList(title, kind, list, headers, cells) {
  return `<div class="page-head"><h1>${title}</h1><button class="btn primary" data-action="${kind}-new">${icon('plus', 'sm')} إضافة</button></div>
    <div class="table-wrap"><table><thead><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr></thead>
    <tbody>${(list ?? []).map((x) => `<tr class="click" data-action="${kind}-edit" data-id="${x.id}">${cells(x).map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')
      || `<tr><td colspan="${headers.length}" class="muted">${list ? 'لا عناصر' : 'جارٍ التحميل…'}</td></tr>`}</tbody></table></div>`;
}

function reportRows(tab, r) {
  switch (tab) {
    case 'items': return { head: ['الصنف', 'المباع', 'المسترجع', 'صافي المبيعات', 'التكلفة', 'الربح'], rows: r.byItem.map((x) => [x.label, x.qty, x.refundedQty, x.net, x.cogs, x.profit]), money: [3, 4, 5] };
    case 'categories': return { head: ['التصنيف', 'المباع', 'صافي المبيعات', 'التكلفة', 'الربح'], rows: r.byCategory.map((x) => [x.label, x.qty - x.refundedQty, x.net, x.cogs, x.profit]), money: [2, 3, 4] };
    case 'employees': return { head: ['الموظف', 'الإيصالات', 'المرتجعات', 'الخصومات', 'صافي المبيعات', 'متوسط الفاتورة'], rows: r.byEmployee.map((x) => [x.label, x.salesCount, x.refunds, x.discounts, x.net, x.avgSale]), money: [2, 3, 4, 5] };
    case 'payments': return { head: ['طريقة الدفع', 'العمليات', 'المدفوع', 'المسترجع', 'الصافي'], rows: r.byPayment.map((x) => [x.label, x.count, x.paid, x.refunded, x.net]), money: [2, 3, 4] };
    case 'modifiers': return { head: ['الإضافة', 'العدد', 'المبلغ'], rows: r.byModifier.map((x) => [x.label, x.count, x.amount]), money: [2] };
    case 'discounts': return { head: ['الخصم', 'مرات الاستخدام', 'المبلغ'], rows: r.byDiscount.map((x) => [x.label, x.count, x.amount]), money: [2] };
    case 'dining': return { head: ['نوع الطلب', 'الإيصالات', 'صافي المبيعات'], rows: r.byDining.map((x) => [x.label, x.salesCount, x.net]), money: [2] };
    default: return { head: ['اليوم', 'الإيصالات', 'المرتجعات', 'صافي المبيعات', 'الربح'], rows: r.byDay.map((x) => [x.label, x.salesCount, x.refunds, x.net, x.profit]), money: [2, 3, 4] };
  }
}

function reportTable(tab, r) {
  const { head, rows, money: mcols } = reportRows(tab, r);
  if (!rows.length) return '<div class="empty"><p>لا بيانات في هذه الفترة</p></div>';
  const totals = head.map((_, i) => (i === 0 ? 'المجموع' : rows.reduce((a, row) => a + (Number(row[i]) || 0), 0)));
  const cell = (v, i) => (i === 0 ? `<td>${esc(v)}</td>` : `<td class="num">${mcols.includes(i) ? money(v) : Number(v).toLocaleString('en-US')}</td>`);
  return `<table><thead><tr>${head.map((h, i) => `<th class="${i ? 'num' : ''}">${h}</th>`).join('')}</tr></thead>
    <tbody>${rows.map((row) => `<tr>${row.map(cell).join('')}</tr>`).join('')}</tbody>
    ${['days', 'items', 'categories', 'payments', 'employees'].includes(tab) ? `<tfoot><tr>${totals.map((v, i) => (i === 0 ? `<td>${v}</td>` : tab === 'employees' && i === 5 ? '<td></td>' : cell(v, i))).join('')}</tr></tfoot>` : ''}</table>`;
}

// ---------------------------------------------------------------- النوافذ
const qrUrl = (token) => `${location.origin}/#/q/${token}`;
export const modals = {
  'qr-links'(s) {
    const m = s.modal;
    if (!m.list) return modalFrame({ title: 'رموز QR للطاولات', body: '<p class="muted">جارٍ التحميل…</p>' });
    return modalFrame({ title: 'رموز QR للطاولات', sub: 'اطبع رمز كل طاولة وألصقه عليها. الطلب يشتغل بس من موبايل متصل بواي فاي المقهى.', cls: 'wide', body: `
      <div class="row wrap"><button class="btn primary" data-action="qr-print">${icon('print', 'sm')} طباعة كل الرموز</button>
        <span class="muted small">إذا انتشرت صورة رمز طاولة، اضغط «رمز جديد» فيتوقف القديم فوراً.</span></div>
      <div class="qr-grid">${m.list.map((l) => `<figure class="qr-tile ${l.takeaway ? 'takeaway' : ''}">${qrSvg(qrUrl(l.token), { px: 160 })}<figcaption><b>${l.takeaway ? `${icon('sale', 'sm')} سفري` : esc(l.tableName)}</b>
        <button class="btn sm" data-action="qr-rotate" data-id="${esc(l.tableId)}">رمز جديد</button></figcaption></figure>`).join('') || '<p class="muted">أضف طاولات للخريطة واحفظها أولاً.</p>'}</div>
      ${m.blocks?.length ? `<h3>زبائن محظورون</h3><div class="table-wrap"><table><tbody>${m.blocks.map((b) => `<tr><td>${esc(b.guestName ?? 'زبون')}</td><td class="small">${esc(b.tableName ?? '')}</td><td class="small">${dateTime(b.at, s.settings?.tzOffsetMin)} · ${esc(b.by ?? '')}</td>
        <td><button class="btn sm" data-action="qr-unblock" data-id="${b.id}">إلغاء الحظر</button></td></tr>`).join('')}</tbody></table></div>` : ''}` });
  },
  'item-form'(s) {
    const m = s.modal;
    const it = m.item;
    const cats = A().categories ?? [];
    const mods = (A().modifiers ?? []).filter((x) => x.active !== false);
    const ingredients = (A().items ?? []).filter((i) => !i.forSale).flatMap((i) => i.variants.map((v) => ({ id: v.id, name: v.name ? `${i.name} — ${v.name}` : i.name, unit: i.unit })));
    const variantRows = it.variants.map((v, i) => `<div class="card pad stack" style="padding:14px">
      <div class="row wrap">
        ${it.forSale ? `<input id="v-name-${i}" data-input="v-field" data-i="${i}" data-k="name" value="${esc(v.name)}" placeholder="${it.variants.length > 1 ? 'اسم الحجم (وسط، كبير)' : 'اسم الحجم (اختياري)'}" style="flex:2;min-width:120px" aria-label="اسم الحجم">
          <input id="v-price-${i}" data-input="v-field" data-i="${i}" data-k="price" value="${esc(v.price)}" inputmode="numeric" placeholder="السعر" style="flex:1;min-width:90px" aria-label="السعر">` : ''}
        ${!v.recipe?.length ? `<input id="v-cost-${i}" data-input="v-field" data-i="${i}" data-k="cost" value="${esc(v.cost)}" inputmode="decimal" placeholder="${it.forSale ? 'التكلفة' : `التكلفة لكل ${esc(it.unit || 'وحدة')}`}" style="flex:1;min-width:90px" aria-label="التكلفة">` : ''}
        ${it.forSale ? `<input id="v-sku-${i}" data-input="v-field" data-i="${i}" data-k="sku" value="${esc(v.sku ?? '')}" placeholder="SKU" dir="ltr" style="flex:1;min-width:80px" aria-label="SKU">` : ''}
        ${it.variants.length > 1 ? `<button type="button" class="icon-btn" data-action="v-remove" data-i="${i}" aria-label="حذف الحجم">${icon('trash', 'sm')}</button>` : ''}
      </div>
      ${it.forSale && isBasic() ? '<p class="muted small" style="margin:0">الوصفات وتتبع المخزون ضمن الاشتراك الكامل.</p>' : ''}
      ${it.forSale && !isBasic() && !v.recipe?.length ? `<label class="check"><input type="checkbox" data-change="v-track" data-i="${i}" ${v.trackStock ? 'checked' : ''}> تتبع مخزون هذا الصنف (مخبوزات، ماء)</label>` : ''}
      ${v.trackStock || !it.forSale ? `<div class="row wrap"><input id="v-low-${i}" data-input="v-field" data-i="${i}" data-k="lowStock" value="${esc(v.lowStock)}" inputmode="numeric" placeholder="حد التنبيه" style="max-width:160px" aria-label="حد التنبيه">
        ${!v.id ? `<input id="v-init-${i}" data-input="v-field" data-i="${i}" data-k="initialStock" value="${esc(v.initialStock ?? '')}" inputmode="numeric" placeholder="الرصيد الافتتاحي" style="max-width:180px" aria-label="الرصيد الافتتاحي">` : '<span class="muted small">عدّل الرصيد من شاشة المخزون</span>'}</div>` : ''}
      ${it.forSale && !v.trackStock && !isBasic() ? `<div class="stack" style="gap:8px"><span class="label">الكميات التقريبية لكل وحدة مباعة — تُطرح من المخزون تلقائياً مع كل بيع، وتظهر في التقرير اليومي</span>
        ${(v.recipe ?? []).map((r, j) => `<div class="row"><select data-change="r-field" data-i="${i}" data-j="${j}" data-k="variantId" id="r-v-${i}-${j}" style="flex:2" aria-label="المكون">
          ${ingredients.map((g) => `<option value="${g.id}" ${g.id === r.variantId ? 'selected' : ''}>${esc(g.name)} (${esc(g.unit)})</option>`).join('')}</select>
          <input data-input="r-field" data-i="${i}" data-j="${j}" data-k="qty" id="r-q-${i}-${j}" value="${esc(r.qty)}" inputmode="numeric" style="flex:1" aria-label="الكمية">
          <span class="muted small" style="min-width:36px">${esc(ingredients.find((g) => g.id === r.variantId)?.unit ?? '')}</span>
          <button type="button" class="icon-btn" data-action="r-remove" data-i="${i}" data-j="${j}" aria-label="حذف المكون">${icon('x', 'sm')}</button></div>`).join('')}
        ${ingredients.length ? `<button type="button" class="btn sm" data-action="r-add" data-i="${i}">${icon('plus', 'sm')} مكون</button>` : '<span class="muted small">أضف مكونات من تبويب "المكونات" أولاً</span>'}</div>` : ''}
    </div>`).join('');
    const body = `
      <div class="seg"><button type="button" class="${it.forSale ? 'on' : ''}" data-action="item-kind" data-v="sale">صنف للبيع</button><button type="button" class="${!it.forSale ? 'on' : ''}" data-action="item-kind" data-v="ing">مكوّن (بن، حليب، أكواب)</button></div>
      <div class="grid-2">${field('الاسم', `<input id="it-name" data-input="it-field" data-k="name" value="${esc(it.name)}" required maxlength="50">`)}
        ${it.forSale ? field('التصنيف', `<select id="it-cat" data-change="it-field" data-k="categoryId"><option value="">بلا تصنيف</option>${cats.filter((c) => c.active !== false).map((c) => `<option value="${c.id}" ${c.id === it.categoryId ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>`)
          : field('وحدة القياس', `<input id="it-unit" data-input="it-field" data-k="unit" value="${esc(it.unit ?? '')}" placeholder="غ، مل، قطعة" maxlength="10">`)}</div>
      ${it.forSale ? `<div class="stack" style="gap:8px"><span class="label">اللون على شاشة البيع</span><div class="row wrap">${Object.entries(COLORS).map(([k, l]) => `<button type="button" class="chip c-${k} ${it.color === k ? 'on' : ''}" style="${it.color === k ? 'background:var(--c);border-color:var(--c);color:#fff' : ''}" data-action="it-color" data-v="${k}"><span style="width:12px;height:12px;border-radius:3px;background:var(--c)"></span>${l}</button>`).join('')}</div></div>
        ${itemMediaPicker(it, cats)}
        <div class="stack" style="gap:8px"><span class="label">مجموعات الإضافات</span><div class="row wrap">${mods.map((g) => `<button type="button" class="chip ${it.modifierIds.includes(g.id) ? 'on' : ''}" data-action="it-mod" data-v="${g.id}">${esc(g.name)}</button>`).join('') || '<span class="muted small">لا إضافات بعد</span>'}</div></div>` : ''}
      <div class="row"><h3 style="margin-inline-end:auto">${it.forSale ? 'الأحجام والأسعار' : 'التكلفة والمخزون'}</h3>${it.forSale && it.variants.length < 8 ? `<button type="button" class="btn sm" data-action="v-add">${icon('plus', 'sm')} حجم</button>` : ''}</div>
      ${variantRows}`;
    return modalFrame({ title: it.id ? it.name : 'صنف جديد', cls: 'wide', body,
      foot: `${it.id ? `<button class="btn danger" data-action="item-archive">${icon('trash', 'sm')} أرشفة</button>` : ''}<button class="btn primary" data-action="item-submit" ${s.busy ? 'disabled' : ''}>حفظ</button>` });
  },

  'category-form'(s) {
    const c = s.modal.doc ?? { name: '', color: 'olive', sort: 0 };
    return modalFrame({ title: c.id ? c.name : 'تصنيف جديد', body: `<form class="stack" data-form="category-save">
      ${field('الاسم', `<input name="name" id="cat-name" required maxlength="40" value="${esc(c.name)}" autofocus>`)}
      ${field('اللون', `<select name="color" id="cat-color">${Object.entries(COLORS).map(([k, l]) => `<option value="${k}" ${c.color === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
      ${field('الترتيب', `<input name="sort" id="cat-sort" inputmode="numeric" value="${c.sort ?? 0}">`)}
      <div class="row">${c.id ? '<button type="button" class="btn danger" data-action="category-archive">أرشفة</button>' : ''}<span class="spacer"></span><button class="btn primary" type="submit">حفظ</button></div></form>` });
  },

  'modifier-form'(s) {
    const m = s.modal.doc;
    return modalFrame({ title: m.id ? m.name : 'مجموعة إضافات', cls: 'wide', body: `
      <div class="grid-2">${field('اسم المجموعة', `<input id="mod-name" data-input="mod-field" data-k="name" value="${esc(m.name)}" maxlength="40" placeholder="نوع الحليب">`)}
        ${field('طريقة الاختيار', `<select id="mod-sel" data-change="mod-field" data-k="selection"><option value="single" ${m.selection === 'single' ? 'selected' : ''}>خيار واحد</option><option value="multi" ${m.selection === 'multi' ? 'selected' : ''}>أكثر من خيار</option></select>`)}</div>
      <label class="check"><input type="checkbox" data-change="mod-required" ${m.required ? 'checked' : ''}> إلزامية (لا يُضاف الصنف دون اختيار)</label>
      <h3>الخيارات</h3>
      ${m.options.map((o, i) => `<div class="row"><input id="mo-n-${i}" data-input="mo-field" data-i="${i}" data-k="name" value="${esc(o.name)}" placeholder="الخيار" style="flex:2" aria-label="الخيار">
        <input id="mo-p-${i}" data-input="mo-field" data-i="${i}" data-k="price" value="${esc(o.price)}" inputmode="numeric" placeholder="السعر الإضافي" style="flex:1" aria-label="السعر الإضافي">
        <button class="icon-btn" data-action="mo-remove" data-i="${i}" aria-label="حذف">${icon('x', 'sm')}</button></div>`).join('')}
      <button class="btn sm" data-action="mo-add">${icon('plus', 'sm')} خيار</button>`,
    foot: `${m.id ? '<button class="btn danger" data-action="modifier-archive">أرشفة</button>' : ''}<button class="btn primary" data-action="modifier-submit">حفظ</button>` });
  },

  'coupon-form'(s) {
    const c = s.modal.doc ?? { code: '', name: '', type: 'percent', value: 1000, minTotal: 0, maxUses: null, oncePerCustomer: true, expiresAt: null, active: true };
    return modalFrame({ title: c.id ? `كوبون ${c.code}` : 'كوبون جديد', body: `<form class="stack" data-form="coupon-save">
      <div class="grid-2">${field('الرمز', `<input name="code" id="cp-code" required maxlength="20" dir="ltr" autocapitalize="characters" autocomplete="off" value="${esc(c.code)}" placeholder="HALA10">`, 'حروف أو أرقام بلا مسافات')}
        ${field('اسم داخلي (اختياري)', `<input name="name" id="cp-name" maxlength="40" value="${esc(c.name && c.name !== c.code ? c.name : '')}" placeholder="رجعة الغائبين">`)}</div>
      <div class="grid-2">${field('النوع', `<select name="type" id="cp-type"><option value="percent" ${c.type === 'percent' ? 'selected' : ''}>نسبة %</option><option value="amount" ${c.type === 'amount' ? 'selected' : ''}>مبلغ ثابت (د.ع)</option></select>`)}
        ${field('القيمة', `<input name="value" id="cp-value" inputmode="decimal" required value="${c.type === 'percent' ? c.value / 100 : c.value}">`)}</div>
      <div class="grid-3">${field('حد أدنى للفاتورة', `<input name="minTotal" id="cp-min" inputmode="numeric" value="${c.minTotal || ''}" placeholder="0">`)}
        ${field('عدد الاستخدامات', `<input name="maxUses" id="cp-max" inputmode="numeric" value="${c.maxUses ?? ''}" placeholder="بلا حد">`)}
        ${field('ينتهي في', `<input type="date" name="expiresAt" id="cp-exp" value="${c.expiresAt ? String(c.expiresAt).slice(0, 10) : ''}">`)}</div>
      <label class="check"><input type="checkbox" name="oncePerCustomer" ${c.oncePerCustomer ? 'checked' : ''}> مرة واحدة لكل زبون (يلزم ربط الزبون بالطلب)</label>
      <label class="check"><input type="checkbox" name="showToCustomers" ${c.showToCustomers ? 'checked' : ''}> يظهر للزبائن في «بطاقتي» (عرض عام). بدونه الرمز خاص ترسله لمن تريد</label>
      ${c.id ? `<label class="check"><input type="checkbox" name="active" ${c.active ? 'checked' : ''}> فعّال</label>` : ''}
      <button class="btn primary lg" type="submit" ${s.busy ? 'disabled' : ''}>حفظ</button></form>` });
  },

  'discount-form'(s) {
    const d = s.modal.doc ?? { name: '', type: 'percent', value: 1000, restricted: false };
    return modalFrame({ title: d.id ? d.name : 'خصم جديد', body: `<form class="stack" data-form="discount-save">
      ${field('الاسم', `<input name="name" id="dc-name" required maxlength="40" value="${esc(d.name)}" autofocus>`)}
      <div class="grid-2">${field('النوع', `<select name="type" id="dc-type"><option value="percent" ${d.type === 'percent' ? 'selected' : ''}>نسبة %</option><option value="amount" ${d.type === 'amount' ? 'selected' : ''}>مبلغ ثابت (د.ع)</option></select>`)}
        ${field('القيمة', `<input name="value" id="dc-value" inputmode="decimal" required value="${d.type === 'percent' ? d.value / 100 : d.value}">`)}</div>
      <label class="check"><input type="checkbox" name="restricted" ${d.restricted ? 'checked' : ''}> مقيد: يطبقه المدير أو المالك فقط</label>
      <div class="row">${d.id ? '<button type="button" class="btn danger" data-action="discount-archive">أرشفة</button>' : ''}<span class="spacer"></span><button class="btn primary" type="submit">حفظ</button></div></form>` });
  },

  'employee-form'(s) {
    const e = s.modal.doc ?? { name: '', role: 'cashier', active: true };
    return modalFrame({ title: e.id ? e.name : 'موظف جديد', body: `<form class="stack" data-form="employee-save">
      ${field('الاسم', `<input name="name" id="em-name" required maxlength="40" value="${esc(e.name)}" autofocus>`)}
      <div class="grid-2">${field('الدور', `<select name="role" id="em-role">${Object.entries(ROLES).map(([k, l]) => `<option value="${k}" ${e.role === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
        ${field('الهاتف', `<input name="phone" id="em-phone" dir="ltr" value="${esc(e.phone ?? '')}">`)}</div>
      <div class="grid-2">${field('الراتب الشهري (د.ع)', `<input name="salary" id="em-salary" inputmode="numeric" value="${esc(e.salary ?? '')}" placeholder="اختياري">`, 'يظهر للمالك وللموظف نفسه فقط')}
        ${field('الإجازة السنوية المدفوعة (أيام)', `<input name="annualLeave" id="em-leave" inputmode="numeric" value="${esc(e.annualLeave ?? 14)}">`)}</div>
      ${field(e.id ? 'رمز جديد (اتركه فارغاً للإبقاء)' : 'رمز الدخول', `<input name="pin" id="em-pin" inputmode="numeric" pattern="[0-9٠-٩۰-۹]{4,6}" maxlength="6" type="password" ${e.id ? '' : 'required'} autocomplete="new-password">`, '4–6 أرقام، فريد لكل موظف')}
      <label class="check"><input type="checkbox" name="selfPage" ${e.selfPage ? 'checked' : ''}> يشوف صفحة «سجلي» (حضوره، حوافزه وغراماته، إجازاته، راتبه)</label>
      ${e.id ? `<label class="check"><input type="checkbox" name="active" ${e.active ? 'checked' : ''}> فعال</label>` : ''}
      <p class="muted small">المالك: كل شيء · المدير: كل شيء عدا الموظفين والإعدادات والإيصالات · الكاشير: البيع والوردية والعملاء والإيصالات · الباريستا: شاشة التحضير فقط (بلا مبالغ). «سجلي» مفتوح دائماً للمالك والمدير.</p>
      <button class="btn primary" type="submit">حفظ</button></form>` });
  },

  'inv-adjust'(s) {
    const m = s.modal;
    const r = A().inventory.rows.find((x) => x.variantId === m.variantId);
    const type = m.adjType ?? 'receive';
    return modalFrame({ title: r.name, sub: `الرصيد الحالي ${r.stock.toLocaleString('en-US')} ${esc(r.unit)} · التكلفة ${formatMilli(r.costMilli)} د.ع/${esc(r.unit)}`, body: `
      <div class="seg">${[['receive', 'استلام'], ['loss', 'هدر/تالف'], ['count', 'جرد'], ['low', 'حد التنبيه']].map(([k, l]) => `<button class="${type === k ? 'on' : ''}" data-action="adj-type" data-k="${k}">${l}</button>`).join('')}<button data-action="cost-open" data-id="${r.variantId}">تصحيح الكلفة</button></div>
      ${type === 'low' ? `<form class="stack" data-form="inv-low-submit">
        ${field(`حد التنبيه (${esc(r.unit)})`, `<input class="amount-input" name="lowStock" id="adj-low" inputmode="numeric" required autofocus autocomplete="off" value="${r.lowStock}">`, 'عند وصول الرصيد لهذا الحد أو أقل يظهر تنبيه على شاشة البيع والمخزون. 0 = بلا تنبيه')}
        <button class="btn primary" type="submit" ${s.busy ? 'disabled' : ''}>حفظ الحد</button></form>` : `
      <form class="stack" data-form="inv-adjust-submit">
        ${field(type === 'count' ? `الكمية المعدودة فعلياً (${esc(r.unit)})` : `الكمية (${esc(r.unit)})`, `<input class="amount-input" name="qty" id="adj-qty" inputmode="numeric" required autofocus autocomplete="off" value="${esc(m.draft?.qty ?? '')}">`)}
        ${type === 'receive' ? field(`تكلفة الوحدة (د.ع لكل ${esc(r.unit)})`, `<input name="cost" id="adj-cost" inputmode="decimal" placeholder="اتركه فارغاً للإبقاء على التكلفة" value="${esc(m.draft?.cost ?? '')}">`, `سعر ${esc(r.unit)} واحد، مو سعر الكيس أو الكرتونة. تُحدَّث التكلفة بالمتوسط المرجح`) : ''}
        ${type === 'receive' ? costIssueBox(m.costIssue) : ''}
        ${field('ملاحظة', `<input name="note" id="adj-note" maxlength="120" ${type === 'loss' ? 'required' : ''} placeholder="${type === 'loss' ? 'منتهي الصلاحية، انسكب…' : 'المورد، رقم الفاتورة…'}">`)}
        <button class="btn primary" type="submit" ${s.busy ? 'disabled' : ''}>${m.costIssue ? 'متأكد، سجّل بهالسعر' : 'تسجيل'}</button></form>`}` });
  },

  'mat-delete'(s) {
    const m = s.modal;
    const x = m.info;
    if (!x) return modalFrame({ title: 'حذف مادة', body: '<p class="muted">جارٍ التحميل…</p>' });
    if (x.usedBy.length) {
      return modalFrame({ title: `ما تنحذف: ${esc(x.name)}`, body: `<div class="stack">
        <div class="alert-low" role="alert">${icon('alert')}<div><b>المادة داخلة بوصفة ${x.usedBy.length} ${x.usedBy.length === 1 ? 'صنف' : 'أصناف'}</b>
          <div class="small">${x.usedBy.map(esc).join(' · ')}</div></div></div>
        <p class="small">شيلها من وصفة كل صنف (الأصناف ← الصنف ← الوصفة) أو بدّلها بمادة ثانية، وبعدها احذفها. هيچ ما ينكسر حساب كلفة الأصناف.</p>
        <a class="btn" href="#/admin/items" data-action="close-modal">${icon('list', 'sm')} روح للأصناف</a></div>` });
    }
    return modalFrame({ title: `حذف ${esc(x.name)} نهائياً`, sub: 'تختفي من المخزون والاستلام والوصفات. سجل حركاتها القديم يبقى بالتقارير وسجل العمليات.', body: `<form class="stack" data-form="mat-del-submit">
      ${x.stock > 0 ? `<div class="alert-low" role="alert">${icon('alert')}<div><b>باقي منها ${x.stock.toLocaleString('en-US')} ${esc(x.unit)}${x.value ? ` بقيمة ${money(x.value)}` : ''}</b>
        <div class="small">تنسجل هدراً بتكلفتها (تنطرح من صافي الربح مثل أي نقص بالمخزون). إذا بعدها موجودة بالمقهى، سجّلها بمادة ثانية قبل الحذف.</div></div></div>` : ''}
      ${field(`للتأكيد اكتب اسم المادة: <b>${esc(x.name)}</b>`, `<input name="confirmName" id="mat-del-name" required maxlength="80" autocomplete="off" autocapitalize="off" spellcheck="false">`)}
      <button class="btn danger lg" type="submit" ${s.busy ? 'disabled' : ''}>${icon('trash', 'sm')} احذف نهائياً</button></form>` });
  },

  'mat-new'(s) {
    return modalFrame({ title: 'مادة جديدة', sub: 'مكوّن يُشترى ويُصرف من المخزون: بن، حليب، أكواب، سكر…', body: `<form class="stack" data-form="mat-save" id="mat-form">
      ${field('اسم المادة', '<input name="name" id="mat-name" required maxlength="50" placeholder="مثلاً: حليب كامل الدسم" autocomplete="off">')}
      ${field('وحدة القياس', '<input name="unit" id="mat-unit" required maxlength="10" placeholder="غ، مل، قطعة" autocomplete="off">', 'الوصفات والاستلام والتقارير تستخدم هذه الوحدة')}
      <div class="row wrap" style="gap:6px;margin-top:-6px">${MAT_UNITS.map((u) => `<button type="button" class="chip" data-action="mat-unit" data-u="${u}">${u}</button>`).join('')}</div>
      <div class="grid-3">${field('الرصيد الحالي', '<input name="initialStock" id="mat-stock" inputmode="numeric" placeholder="0" autocomplete="off">')}
        ${field('تكلفة الوحدة (د.ع)', '<input name="cost" id="mat-cost" inputmode="decimal" placeholder="مثلاً: 2.5" autocomplete="off">')}
        ${field('حد التنبيه', '<input name="lowStock" id="mat-low" inputmode="numeric" placeholder="0" autocomplete="off">', 'تنبيه عند الوصول له')}</div>
      <button class="btn primary lg" type="submit" ${s.busy ? 'disabled' : ''}>إضافة المادة</button></form>` });
  },

  'rcv-review'(s) {
    const rows = s.modal.rows;
    return modalFrame({ title: 'مراجعة الاستلام', sub: 'آخر 45 يوماً · صحّح أي سطر دخل خطأً دون حذفه من المخزون', cls: 'wide', body: rows === null ? '<p class="muted">جارٍ التحميل…</p>'
      : `<div class="table-wrap"><table><thead><tr><th>المادة</th><th class="num">الكمية</th><th class="num">سعر الوحدة</th><th>التاريخ</th><th></th></tr></thead><tbody>
        ${rows.map((r) => `<tr><td><b>${esc(r.name)}</b><div class="muted small">${esc(r.note ?? '')}${r.byName ? ` · ${esc(r.byName)}` : ''}</div>
          ${r.fixes.length ? `<div class="small" style="color:var(--warn)">صُحّح ${r.fixes.length === 1 ? 'مرة' : `${r.fixes.length} مرات`}: كان ${r.originalQty.toLocaleString('en-US')} ${esc(r.unit)}${r.originalUnitCostMilli !== null ? ` بسعر ${formatMilli(r.originalUnitCostMilli)}` : ''} — ${esc(r.fixes.at(-1).note)}</div>` : ''}</td>
          <td class="num">${r.qty.toLocaleString('en-US')} ${esc(r.unit)}</td><td class="num">${r.unitCostMilli !== null ? `${formatMilli(r.unitCostMilli)} د.ع` : '—'}</td>
          <td class="small">${dateTime(r.at, tz())}</td><td><button class="btn sm" data-action="rcv-fix" data-id="${r.id}">تصحيح</button></td></tr>`).join('') || '<tr><td colspan="5" class="muted">لا استلام في آخر 45 يوماً</td></tr>'}
      </tbody></table></div>` });
  },
  /** منين جاية الكلفة؟ كل استلام بسعره، والشاذ معلّم */
  'cost-sources'(s) {
    const x = s.modal.info;
    if (!x) return modalFrame({ title: 'كلفة المادة', body: '<p class="muted">جارٍ التحميل…</p>' });
    return modalFrame({ title: `كلفة ${x.name}`, sub: `هسه ${perUnit(x.costMilli, x.unit)}`, cls: 'wide', body: `<div class="stack">
      ${x.issue ? `<div class="cost-alert" role="alert"><b>${icon('alert', 'sm')} بهالكلفة «${esc(x.issue.item)}» يكلفك ${money(x.issue.cost)} وهو ينباع بـ ${money(x.issue.price)}</b><span>دوّر بالقائمة على الاستلام اللي سعره غلط وصحّحه.</span></div>` : ''}
      <p class="muted small" style="margin:0">الكلفة = متوسط كل اللي استلمته. إذا استلام واحد دخل غلط، المتوسط كله يرتفع. صحّح السطر الغلط والباقي ينحسب وحده.</p>
      ${x.sources.length ? `<div class="cf-list">${x.sources.map((r) => { const g = costGuess(r, x.unit); return `<div class="cf-row ${g ? 'is-bad' : ''}"><div class="cf-main"><b>${r.kind === 'initial' ? 'الرصيد الافتتاحي' : 'استلام'} · ${r.qty.toLocaleString('en-US')} ${esc(x.unit)}</b>
          <span>${perUnit(r.unitCostMilli, x.unit)}${r.fixed ? ' · <span class="pill ok">مصحّح</span>' : ''}</span>
          ${g ? `<span class="cf-why">${icon('alert', 'sm')} ${g} <small>(المعتاد ${formatMilli(r.usualMilli)})</small></span>` : ''}
          <small class="muted">${dateTime(r.at, tz())}${r.byName ? ` · ${esc(r.byName)}` : ''}${r.note ? ` · ${esc(r.note)}` : ''}</small></div>
          <button class="btn sm ${g ? 'primary' : ''}" data-action="cost-pick" data-id="${r.id}">صحّح</button></div>`; }).join('')}</div>`
    : `<p>ما إلها استلام مسجّل. كلفتها انكتبت بنفسها: عدّلها من «الأصناف».</p><a class="btn" href="#/admin/items" data-action="close-modal">${icon('list', 'sm')} روح للأصناف</a>`}</div>` });
  },
  'rcv-fix'(s) {
    const m = s.modal;
    const r = m.row;
    const d = m.draft;
    const initial = r.kind === 'initial';
    const p = m.preview;
    const line = (label, a, b, bad = false) => `<tr class="${a === b ? 'muted' : ''}"><td>${label}</td><td class="num">${a}</td><td class="num"><b${bad ? ' style="color:var(--bad)"' : ''}>${b}</b></td></tr>`;
    return modalFrame({ title: `تصحيح ${initial ? 'سعر' : 'استلام'}: ${r.name}`, sub: `المسجّل ${r.qty.toLocaleString('en-US')} ${esc(r.unit)} · ${perUnit(r.unitCostMilli, r.unit)}`, body: `<form class="stack" data-form="rcv-fix-save" id="rcv-fix-form">
      <div class="grid-2">${initial ? field('الكمية', `<input value="${r.qty.toLocaleString('en-US')} ${esc(r.unit)}" disabled>`, 'الكمية تتعدل من «جرد»') : field(`الكمية الصحيحة (${esc(r.unit)})`, `<input class="amount-input" data-input="cf-field" data-k="qty" name="qty" id="rf-qty" inputmode="numeric" required value="${esc(d.qty)}" autocomplete="off">`, BIG_UNIT[r.unit] ? `${BIG_UNIT[r.unit]} = 1000 ${esc(r.unit)}` : '')}
        ${field('شكد دفعت عليها كلها؟ (د.ع)', `<input class="amount-input" data-input="cf-field" data-k="total" name="total" id="rf-total" inputmode="numeric" value="${esc(d.total)}" placeholder="المبلغ الكلي" autocomplete="off">`, 'مبلغ الفاتورة لهاي الكمية، مو سعر الغرام')}</div>
      <p class="cf-live" id="cf-live">${cfLive(m)}</p>
      ${field('شنو كان الغلط؟', `<input data-input="cf-field" data-k="note" name="note" id="rf-note" required minlength="2" maxlength="120" value="${esc(d.note)}" placeholder="مثلاً: انكتب صفر زايد بالمبلغ" autocomplete="off">`)}
      ${p ? `<div class="cf-prev"><table><thead><tr><th>شنو يتغير</th><th class="num">هسه</th><th class="num">بعد التصحيح</th></tr></thead><tbody>
        ${line(`كلفة ${BIG_UNIT[r.unit] ?? `كل ${esc(r.unit)}`}`, BIG_UNIT[r.unit] ? money(p.cost.before) : `${formatMilli(p.cost.before)} د.ع`, BIG_UNIT[r.unit] ? money(p.cost.after) : `${formatMilli(p.cost.after)} د.ع`)}
        ${line('الرصيد', `${p.stock.before.toLocaleString('en-US')} ${esc(r.unit)}`, `${p.stock.after.toLocaleString('en-US')} ${esc(r.unit)}`)}
        ${line('قيمة المخزون منها', money(p.value.before), money(p.value.after))}
        ${p.sales.count ? line(`كلفة المبيعات اللي صارت بالسعر الغلط (${p.sales.count.toLocaleString('en-US')})`, money(p.sales.cogsBefore), money(p.sales.cogsAfter)) : ''}</tbody></table>
        ${p.sales.cogsBefore !== p.sales.cogsAfter || p.loss ? `<p class="cf-gain">${icon('check', 'sm')} صافي ربح الأيام اللي فاتت ${p.sales.cogsBefore - p.sales.cogsAfter + p.loss >= 0 ? 'يزيد' : 'ينقص'} ${money(Math.abs(p.sales.cogsBefore - p.sales.cogsAfter + p.loss))} لأن كلفتها تنحسب صح. مبالغ الفواتير والصندوق ما تتغير.</p>` : ''}
        ${p.issue ? costIssueBox(p.issue) : ''}</div>` : ''}
      <div class="row wrap"><button class="btn primary lg" style="flex:1" type="submit" ${s.busy ? 'disabled' : ''}>${p ? 'احفظ التصحيح' : 'شوف شنو يتغير'}</button>
        <button class="btn lg" type="button" data-action="cost-back">رجوع</button></div>
      <p class="muted small" style="margin:0">${p ? 'الاستلام الأصلي يبقى بالسجل ومعه التصحيح واسمك.' : 'ما ينحفظ شي لحد ما تشوف الفرق وتوافق.'}</p></form>` });
  },

  'branch-new'(s) {
    return modalFrame({ title: 'فرع جديد', body: `<form class="stack" data-form="branch-create" id="branch-form">
      ${field('اسم الفرع', '<input name="name" id="br-name" required minlength="2" maxlength="60" placeholder="مثلاً: الزيتون — المنصور">')}
      <div class="grid-2">${field('رمزك في الفرع الجديد', '<input name="pin" id="br-pin" required inputmode="numeric" maxlength="6" type="password" autocomplete="off">', '4–6 أرقام')}
        ${field('تأكيد الرمز', '<input name="pin2" id="br-pin2" required inputmode="numeric" maxlength="6" type="password" autocomplete="off">')}</div>
      <label class="check"><input type="checkbox" data-change="branch-copy" ${s.modal.copyMenu ? 'checked' : ''}> انسخ القائمة والأسعار والوصفات والإعدادات من هذا الفرع (المخزون يبدأ من صفر)</label>
      <button class="btn primary lg" type="submit" ${s.busy ? 'disabled' : ''}>إنشاء الفرع</button></form>` });
  },

  expense(s) {
    const m = s.modal;
    const today = localDate(Date.now(), tz());
    return modalFrame({ title: 'مصروف جديد', body: `<form class="stack" data-form="exp-save" id="exp-form">
      <div class="opt-group"><h3>البند</h3><div class="opts">${Object.entries(EXPENSE_CATS).map(([k, l]) => `<button type="button" class="opt ${m.category === k ? 'on' : ''}" data-action="exp-cat" data-k="${k}"><span>${l}</span></button>`).join('')}</div></div>
      <div class="grid-2">${field('المبلغ (د.ع)', '<input class="amount-input" name="amount" id="exp-amount" inputmode="numeric" required autocomplete="off">')}
        ${field('اليوم', `<input type="date" name="date" id="exp-date" value="${today}" max="${today}">`)}</div>
      ${field('ملاحظة', '<input name="note" id="exp-note" maxlength="120" placeholder="مثلاً: راتب حيدر لشهر 10، فاتورة كهرباء">')}
      ${s.shift && can('shift.cash') ? `<label class="check"><input type="checkbox" data-change="exp-drawer" ${m.fromDrawer ? 'checked' : ''}> دُفع نقداً من درج الوردية الحالية (يُسجَّل سحباً من الدرج)</label>` : ''}
      <button class="btn primary lg" type="submit" ${s.busy ? 'disabled' : ''}>حفظ المصروف</button></form>` });
  },

  receive(s) {
    const m = s.modal;
    const items = A().stockItems ?? [];
    const byId = new Map(items.map((x) => [x.id, x]));
    if (m.scanning) {
      return modalFrame({ title: 'قراءة الفاتورة', body: `<div class="empty" style="padding:28px">${icon('receipt')}<h3>جارٍ قراءة الفاتورة…</h3>
        <p class="muted">يستخرج البرنامج المواد والكميات والأسعار. قد يستغرق ذلك حتى نصف دقيقة.</p></div>` });
    }
    const qtyOf = (l) => parseAmount(String(l.qty ?? '')) ?? 0;
    const ready = m.lines.filter((l) => l.variantId && qtyOf(l) > 0);
    const invalid = m.lines.length - ready.length;
    const sum = m.lines.reduce((a, l) => a + (parseAmount(String(l.total ?? '')) ?? 0), 0);
    const rows = m.lines.map((l, i) => {
      const it = byId.get(l.variantId);
      const qty = qtyOf(l);
      const total = parseAmount(String(l.total ?? ''));
      const unitCost = it && qty > 0 && total ? formatMilli(Math.round((total * 1000) / qty)) : null;
      return `<div class="rcv-row ${l.variantId && qty > 0 ? '' : 'warn'}">
        ${l.description ? `<div class="small muted rcv-src">في الفاتورة: ${esc([l.invoiceQty, l.invoiceUnit, l.description].filter((x) => x !== null && x !== undefined && x !== '').join(' '))}</div>` : ''}
        <select data-change="rcv-field" data-i="${i}" data-k="variantId" id="rcv-v-${i}" aria-label="المادة">
          <option value="">— اختر المادة —</option>${items.map((x) => `<option value="${x.id}" ${x.id === l.variantId ? 'selected' : ''}>${esc(x.name)} (${esc(x.unit)})</option>`).join('')}</select>
        <label class="rcv-num"><input data-input="rcv-field" data-i="${i}" data-k="qty" id="rcv-q-${i}" value="${esc(l.qty ?? '')}" inputmode="numeric" placeholder="الكمية" aria-label="الكمية"><span class="muted small">${esc(it?.unit ?? '')}</span></label>
        <label class="rcv-num"><input data-input="rcv-field" data-i="${i}" data-k="total" id="rcv-t-${i}" value="${esc(l.total ?? '')}" inputmode="numeric" placeholder="المبلغ" aria-label="مبلغ السطر"><span class="muted small">د.ع</span></label>
        <button type="button" class="icon-btn" data-action="rcv-remove" data-i="${i}" aria-label="حذف السطر">${icon('x', 'sm')}</button>
        ${unitCost ? `<div class="small muted rcv-cost">التكلفة: ${unitCost} د.ع لكل ${esc(it.unit)}</div>` : ''}
      </div>`;
    }).join('');
    const body = `
      ${m.scanned ? `<div class="card pad small" style="background:var(--surface-2)">${icon('check', 'sm')} قُرئت الفاتورة${m.supplier ? ` من <b>${esc(m.supplier)}</b>` : ''}${m.invoiceTotal ? ` · إجمالي الفاتورة ${money(m.invoiceTotal)}` : ''}.
        <b>راجع كل سطر قبل التأكيد</b> — الأسطر المظللة تحتاج اختيار مادة أو كمية.</div>` : ''}
      ${field('المورد (اختياري)', `<input id="rcv-supplier" data-input="rcv-supplier" value="${esc(m.supplier ?? '')}" maxlength="60" placeholder="اسم المورد أو رقم الفاتورة">`)}
      ${s.shift && can('shift.cash') ? `<label class="check"><input type="checkbox" id="rcv-drawer" data-change="rcv-drawer" ${m.fromDrawer ? 'checked' : ''}> دُفعت نقداً من درج الوردية الحالية (يُسجَّل سحباً من الدرج بمجموع الأسطر)</label>` : ''}
      <div class="stack" style="gap:10px">${rows || '<p class="muted">لا أسطر بعد. أضف سطراً لكل مادة مستلمة.</p>'}</div>
      <button type="button" class="btn sm" data-action="rcv-add">${icon('plus', 'sm')} سطر</button>
      ${costIssueBox(m.costIssue)}
      ${items.length ? '' : '<p class="muted small">لا توجد مواد مخزون بعد. أضفها من الأصناف بنوع «مكوّن» أولاً.</p>'}`;
    const foot = `<div class="muted small" style="align-self:center;flex:none">${m.lines.length ? `المجموع ${money(sum)}${m.invoiceTotal && sum !== m.invoiceTotal ? ` <span class="pill warn">يختلف عن الفاتورة</span>` : ''}` : ''}</div>
      <button class="btn primary" data-action="rcv-submit" ${ready.length && !invalid && !s.busy ? '' : 'disabled'}>${invalid ? `أكمل ${invalid} ${invalid === 1 ? 'سطر' : 'أسطر'}` : m.costIssue ? 'متأكد، استلم بهالسعر' : `${icon('check', 'sm')} تأكيد وإضافة للمخزون (${ready.length})${m.fromDrawer ? ' ودفع من الدرج' : ''}`}</button>`;
    return modalFrame({ title: 'استلام مشتريات', cls: 'wide', body, foot });
  },

  'inv-history'(s) {
    const h = s.modal.rows;
    return modalFrame({ title: 'سجل الحركات', cls: 'wide', body: h ? `<div class="table-wrap"><table><thead><tr><th>الوقت</th><th>الحركة</th><th class="num">الكمية</th><th>بواسطة</th><th>ملاحظة</th></tr></thead>
      <tbody>${h.map((x) => `<tr><td class="small">${dateTime(x.at, tz())}</td><td>${esc(x.reasonName)}</td><td class="num" style="color:${x.delta < 0 ? 'var(--bad)' : 'var(--ok)'}">${x.delta > 0 ? '+' : ''}${x.delta.toLocaleString('en-US')}</td><td class="small">${esc(x.byName ?? '')}</td><td class="small">${esc(x.note ?? '')}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">لا حركات</td></tr>'}</tbody></table></div>` : '<p class="muted">جارٍ التحميل…</p>' });
  },
};

// ---------------------------------------------------------------- استلام المشتريات
const blankLine = () => ({ id: uid(), variantId: '', qty: '', total: '' });

async function ensureStockItems() {
  if (!A().stockItems) A().stockItems = await get('/api/admin/inventory/stock-items');
}

/** تصغير صورة الفاتورة قبل الإرسال (أطول ضلع 1600 بكسل، JPEG) — يكفي للقراءة ويبقى تحت حد الطلب */
async function compressImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => reject(Object.assign(new Error('img'), { code: 'INVALID_IMAGE' })); i.src = url; });
    const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return { data: canvas.toDataURL('image/jpeg', 0.8).split(',')[1], mediaType: 'image/jpeg' };
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ---------------------------------------------------------------- التحميل
function presetRange(k) {
  const today = localDate(Date.now(), tz());
  const d = (n) => localDate(Date.now() - n * 86400000, tz());
  const first = `${today.slice(0, 7)}-01`;
  const lastMonthEnd = localDate(new Date(`${first}T00:00:00Z`).getTime() - 86400000, 0);
  const lastMonthStart = `${lastMonthEnd.slice(0, 7)}-01`;
  return { today: [today, today], yesterday: [d(1), d(1)], week: [d(6), today], month: [first, today], lastmonth: [lastMonthStart, lastMonthEnd] }[k];
}

installFloorEditor(() => (state.route === 'admin' && state.params?.sub === 'floor' ? A().floor : null));

async function loadSection(sub) {
  if (locked(SECTION_FEATURE[sub])) return render();
  const a = A();
  const loaders = {
    dashboard: async () => { a.dashboard = await get('/api/admin/dashboard'); },
    hr: () => loadHr(),
    floor: async () => {
      if (a.floor?.dirty) return; // لا تُفقد تعديلات لم تُحفظ عند الرجوع للقسم
      const st = await get('/api/admin/settings').catch(() => state.settings);
      a.floor = { tables: structuredClone(st?.floor?.tables ?? []), selected: null, dirty: false };
    },
    branches: async () => {
      if (!a.branchPreset) a.branchPreset = 'today';
      const [from, to] = presetRange(a.branchPreset);
      a.branches = await get('/api/account/branches');
      a.branchReport = null; render();
      a.branchReport = await get('/api/account/branches/report', { from, to });
    },
    expenses: async () => {
      if (!a.expPreset) a.expPreset = 'month';
      const [from, to] = presetRange(a.expPreset);
      a.expenses = null; a.spending = null; render();
      [a.expenses, a.spending] = await Promise.all([get('/api/admin/expenses', { from, to }), get('/api/admin/expenses/summary', { from, to })]);
    },
    audit: async () => {
      if (!a.auditPreset) a.auditPreset = 'today';
      const [from, to] = presetRange(a.auditPreset);
      a.audit = null; render();
      a.audit = await get('/api/admin/audit', { from, to, group: a.auditGroup || undefined });
    },
    daily: async () => {
      if (!a.dailyDate) a.dailyDate = presetRange('today')[0];
      a.daily = null; render();
      a.daily = await get('/api/admin/reports/daily', { date: a.dailyDate });
    },
    reports: async () => {
      if (!a.from) { a.preset = 'today'; [a.from, a.to] = presetRange('today'); }
      a.report = null; render();
      a.report = await get('/api/admin/reports', { from: a.from, to: a.to });
    },
    shifts: async () => { a.shifts = await get('/api/shifts'); },
    items: async () => { [a.items, a.categories, a.modifiers] = await Promise.all([get('/api/admin/items'), get('/api/admin/categories'), get('/api/admin/modifiers')]); syncImages(a.items); },
    categories: async () => { a.categories = await get('/api/admin/categories'); },
    modifiers: async () => { a.modifiers = await get('/api/admin/modifiers'); },
    discounts: async () => { [a.discounts, a.coupons] = await Promise.all([get('/api/admin/discounts'), isBasic() ? Promise.resolve([]) : get('/api/admin/coupons')]); },
    inventory: async () => { a.inventory = await get('/api/admin/inventory'); a.lowCount = a.inventory.lowCount; a.stockItems = null; },
    employees: async () => { a.employees = await get('/api/admin/employees'); },
    advisor: loadAdvisor,
    messages: loadMessages,
    settings: async () => { [a.settings, a.account] = await Promise.all([get('/api/admin/settings'), loadAccount()]); },
  };
  await loaders[sub]?.();
  render();
}

export async function enter(params) {
  const sub = params.sub || firstSection();
  await loadSection(sub);
}

const sub = () => state.params.sub || firstSection();
const blankVariant = (forSale) => ({ name: '', price: '', cost: '', sku: '', trackStock: !forSale, lowStock: '', initialStock: '', recipe: [] });
function openFix(row, back) {
  const total = row.unitCostMilli === null ? '' : Math.round((row.unitCostMilli * row.qty) / 1000).toLocaleString('en-US');
  openModal({ type: 'rcv-fix', row, back, clientId: uid(), origTotal: total, preview: null, draft: { qty: String(row.qty), total, note: '' } });
}
const num = (v, field) => { const n = parseAmount(v); if (n === null) return 0; if (!Number.isSafeInteger(n)) throw new Error(`رقم غير صالح: ${field}`); return n; };
const percentToBp = (v) => { const s = String(v ?? '').trim(); if (!/^\d+(\.\d{1,2})?$/.test(s)) throw new Error('نسبة غير صالحة'); const [w, f = ''] = s.split('.'); return Number(w) * 100 + Number(f.padEnd(2, '0')); };

on({
  // التقارير
  'branch-preset': (el) => { A().branchPreset = el.dataset.k; loadSection('branches').catch(fail); },
  'branch-new': () => openModal({ type: 'branch-new', copyMenu: true }),
  'branch-copy': (el) => { state.modal.copyMenu = el.checked; },
  'branch-create': (_el, _e, d) => busy(async () => {
    if (latin(d.pin) !== latin(d.pin2)) throw new Error('الرمزان غير متطابقين');
    const r = await post('/api/account/branches', { name: d.name, pin: d.pin, copyMenu: state.modal.copyMenu });
    state.modal = null;
    toast(`أُنشئ فرع ${r.name}`, 'ok');
    await loadSection('branches');
  }),
  'branch-switch': (el) => busy(async () => {
    const a = A();
    if (a.switchConfirm !== el.dataset.id) { a.switchConfirm = el.dataset.id; toast('اضغط مرة أخرى: سيعمل هذا الجهاز في الفرع الآخر ويُطلب رمز الدخول'); return; }
    const r = await post('/api/account/branches/switch', { tenantId: el.dataset.id });
    // الجهاز صار في فرع آخر: قائمته ووردياته وموظفوه مختلفون
    Object.assign(state, { shop: r.shop, employee: null, modal: null, view: { pin: '' }, pos: null, catalog: null, shift: null, settings: null });
    rememberSession(r.shop, null);
    history.replaceState(null, '', '#/');
    toast(`هذا الجهاز الآن في ${r.shop.name}. أدخل رمزك`, 'ok');
    render();
  }),
  'floor-add': (el) => {
    const ed = A().floor;
    if (!ed) return;
    const kind = el.dataset.kind;
    const shape = el.dataset.shape;
    const [w, h] = kind === 'zone' ? [300, 80] : shape === 'round' ? [100, 100] : [120, 90];
    const n = ed.tables.filter((x) => x.kind === 'table').length + 1;
    let name = kind === 'zone' ? 'البار' : `طاولة ${n}`;
    for (let k = n; kind === 'table' && ed.tables.some((x) => x.name === name); k++) name = `طاولة ${k + 1}`;
    // أول مكان فارغ على شبكة اللوحة
    const free = (x, y) => !ed.tables.some((o) => x < o.x + o.w + 10 && o.x < x + w + 10 && y < o.y + o.h + 10 && o.y < y + h + 10);
    let spot = [20, 20];
    search: for (let y = 20; y + h <= FLOOR_H; y += 20) for (let x = 20; x + w <= FLOOR_W; x += 20) if (free(x, y)) { spot = [x, y]; break search; }
    const t = { id: `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, kind, shape, name, x: spot[0], y: spot[1], w, h, seats: kind === 'table' ? 4 : 0 };
    ed.tables.push(t);
    Object.assign(ed, { selected: t.id, dirty: true });
    render();
  },
  'floor-field': (el) => {
    const ed = A().floor;
    const t = ed?.tables.find((x) => x.id === ed.selected);
    if (!t) return;
    if (el.dataset.k === 'seats') t.seats = Math.max(0, Math.min(40, parseAmount(el.value) ?? 0));
    else t.name = el.value.trim().slice(0, 20) || t.name;
    ed.dirty = true;
    render();
  },
  'floor-shape': (el) => {
    const ed = A().floor;
    const t = ed?.tables.find((x) => x.id === ed.selected);
    if (!t) return;
    t.shape = el.dataset.k;
    if (t.shape === 'round') t.h = t.w = Math.min(Math.max(t.w, t.h), FLOOR_H - t.y, FLOOR_W - t.x);
    ed.dirty = true;
    render();
  },
  'floor-dup': () => {
    const ed = A().floor;
    const t = ed?.tables.find((x) => x.id === ed.selected);
    if (!t) return;
    let k = ed.tables.length + 1;
    let name = t.kind === 'table' ? `طاولة ${k}` : t.name;
    while (t.kind === 'table' && ed.tables.some((x) => x.name === name)) name = `طاولة ${++k}`;
    const c = { ...t, id: `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name, x: Math.min(t.x + 30, FLOOR_W - t.w), y: Math.min(t.y + 30, FLOOR_H - t.h) };
    ed.tables.push(c);
    Object.assign(ed, { selected: c.id, dirty: true });
    render();
  },
  'floor-del': () => {
    const ed = A().floor;
    if (!ed?.selected) return;
    ed.tables = ed.tables.filter((x) => x.id !== ed.selected);
    Object.assign(ed, { selected: null, dirty: true });
    render();
  },
  'qr-links': () => busy(async () => {
    openModal({ type: 'qr-links' });
    const [list, blocks] = await Promise.all([get('/api/admin/qr-links'), get('/api/pos/qr-blocks').catch(() => [])]);
    if (state.modal?.type === 'qr-links') Object.assign(state.modal, { list, blocks });
  }),
  'qr-rotate': (el) => busy(async () => {
    const m = state.modal;
    if (m.confirmRotate !== el.dataset.id) { m.confirmRotate = el.dataset.id; toast('اضغط مرة ثانية: الرمز المطبوع القديم يتوقف وتحتاج تطبع الجديد'); return; }
    const r = await post('/api/admin/qr-links/rotate', { tableId: el.dataset.id });
    m.list = m.list.map((l) => (l.tableId === r.tableId ? { ...l, token: r.token } : l));
    m.confirmRotate = null;
    toast('صار للطاولة رمز جديد، اطبعه', 'ok');
  }),
  'qr-unblock': (el) => busy(async () => {
    await del(`/api/pos/qr-blocks/${el.dataset.id}`);
    state.modal.blocks = state.modal.blocks.filter((b) => b.id !== el.dataset.id);
    toast('أُلغي الحظر', 'ok');
  }),
  'qr-print': () => {
    const m = state.modal;
    const shop = esc(state.settings?.name ?? '');
    const st0 = state.settings ?? {};
    const pass = st0.qrWifiShowPass && st0.qrWifiPass ? ` · الرمز: <b dir="ltr">${esc(st0.qrWifiPass)}</b>` : '';
    const wifi = st0.qrOrderFrom === 'anywhere' ? '' : st0.qrWifi ? `واي فاي: <b dir="auto">${esc(st0.qrWifi)}</b>${pass}` : 'على واي فاي المقهى';
    printHtml(m.list.map((l) => `<div class="qr-print"><div class="qr-shop">${shop}</div><div class="qr-table">${l.takeaway ? 'اطلب سفري' : esc(l.tableName)}</div>
      ${qrSvg(qrUrl(l.token), { px: 220 })}<div class="qr-hint">${l.takeaway ? 'امسح الرمز، اطلب، واستلم طلبك من الكاشير' : 'امسح الرمز واطلب من طاولتك'}<br>${wifi}</div></div>`).join(''), 'رموز الطاولات والسفري');
  },
  'floor-save': () => busy(async () => {
    const ed = A().floor;
    const floor = await put('/api/admin/floor', { tables: ed.tables });
    if (state.settings) state.settings.floor = floor;
    Object.assign(ed, { dirty: false });
    toast('حُفظت خريطة الطاولات', 'ok');
  }),
  'exp-preset': (el) => { A().expPreset = el.dataset.k; loadSection('expenses').catch(fail); },
  'exp-new': () => openModal({ type: 'expense', clientId: uid(), category: 'supplies', fromDrawer: false }),
  'exp-cat': (el) => { state.modal.category = el.dataset.k; render(); },
  'exp-drawer': (el) => { state.modal.fromDrawer = el.checked; },
  'exp-save': (_el, _e, d) => busy(async () => {
    const m = state.modal;
    await post('/api/admin/expenses', { clientId: m.clientId, amount: num(d.amount, 'المبلغ'), category: m.category, note: d.note || null, date: d.date || undefined, fromDrawer: m.fromDrawer });
    state.modal = null;
    toast('سُجّل المصروف', 'ok');
    await loadSection('expenses');
  }),
  'exp-delete': (el) => busy(async () => {
    if (A().expConfirm !== el.dataset.id) { A().expConfirm = el.dataset.id; toast('اضغط مرة أخرى لتأكيد الحذف'); return; }
    await del(`/api/admin/expenses/${el.dataset.id}`);
    A().expConfirm = null;
    await loadSection('expenses');
  }),
  'audit-preset': (el) => { A().auditPreset = el.dataset.k; loadSection('audit').catch(fail); },
  'audit-group': (el) => { A().auditGroup = el.dataset.k; loadSection('audit').catch(fail); },
  'daily-date': (el) => { if (!el.value) return; A().dailyDate = el.value; loadSection('daily').catch(fail); },
  'daily-print': () => { const d = A().daily; if (d) printHtml(dailyHtml(d), 'معاينة التقرير اليومي'); },
  'daily-share': async () => {
    const d = A().daily;
    if (!d) return;
    const text = dailyText(d);
    if (navigator.share) {
      try { await navigator.share({ title: `التقرير اليومي ${d.date}`, text }); } catch (e) { if (e?.name !== 'AbortError') toast('تعذرت المشاركة', 'bad'); }
      return;
    }
    try { await navigator.clipboard.writeText(text); toast('نُسخ التقرير — الصقه في واتساب أو أي تطبيق'); } catch { toast('تعذر النسخ', 'bad'); }
  },
  'report-preset': (el) => { const a = A(); a.preset = el.dataset.k; [a.from, a.to] = presetRange(el.dataset.k); loadSection('reports').catch(fail); },
  'report-from': (el) => { const a = A(); a.from = el.value; a.preset = null; if (a.to && a.from <= a.to) loadSection('reports').catch(fail); },
  'report-to': (el) => { const a = A(); a.to = el.value; a.preset = null; if (a.from && a.from <= a.to) loadSection('reports').catch(fail); },
  'report-tab': (el) => { A().reportTab = el.dataset.k; render(); },
  'report-csv': () => {
    const a = A();
    const { head, rows } = reportRows(a.reportTab ?? 'items', a.report);
    const csv = [head, ...rows].map((r) => r.map((c) => `"${String(c).replaceAll('"', '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    const link = Object.assign(document.createElement('a'), { href: url, download: `morecash-${a.reportTab ?? 'items'}-${a.from}_${a.to}.csv` });
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  },

  // الأصناف
  'trend-metric': (el) => { A().trendMetric = el.dataset.k; A().hover = null; render(); },
  'dash-view': (el) => { A().dashView = el.dataset.k; A().hover = null; render(); },
  'dash-metric': (el) => { A().dashMetric = el.dataset.k; A().hover = null; render(); },
  'items-filter': (el) => { A().itemFilter = el.dataset.f; render(); },
  'items-search': (el) => { A().itemSearch = el.value; render(); },
  'menu-import-open': () => openMenuImport({ kind: 'shop' }),
  'item-new': () => {
    const forSale = (A().itemFilter ?? 'sale') === 'sale';
    openModal({ type: 'item-form', item: { name: '', categoryId: A().categories?.find((c) => c.active !== false)?.id ?? '', color: 'olive', forSale, unit: forSale ? null : 'غ', modifierIds: [], variants: [blankVariant(forSale)] } });
  },
  'item-edit': (el) => {
    const i = A().items.find((x) => x.id === el.dataset.id);
    openModal({ type: 'item-form', item: { ...structuredClone(i), variants: i.variants.map((v) => ({ ...v, price: String(v.price), cost: formatMilli(v.costMilli), costOrig: formatMilli(v.costMilli), lowStock: String(v.lowStock ?? ''), sku: v.sku ?? '', recipe: v.recipe ?? [] })) } });
  },
  'item-kind': (el) => { const it = state.modal.item; it.forSale = el.dataset.v === 'sale'; it.unit = it.forSale ? null : it.unit || 'غ'; it.variants = it.variants.slice(0, it.forSale ? 8 : 1); render(); },
  'it-field': (el) => { state.modal.item[el.dataset.k] = el.value; if (el.tagName === 'SELECT') render(); },
  'it-color': (el) => { state.modal.item.color = el.dataset.v; render(); },
  'it-image': async (el) => {
    const file = el.files?.[0];
    if (!file) return;
    try {
      const img = await resizeImage(file);
      if (state.modal?.type !== 'item-form') return;
      Object.assign(state.modal.item, { newImage: img, removeImage: false });
      render();
    } catch { toast('تعذّرت قراءة الصورة', 'bad'); }
  },
  'st-logo': async (el) => {
    const file = el.files?.[0];
    if (!file) return;
    await busy(async () => {
      let src;
      try { src = await resizeLogo(file); } catch { throw new Error('تعذّرت قراءة الصورة أو حجمها كبير'); }
      state.settings = await put('/api/admin/settings', { logo: { src } });
      if (state.shop) state.shop.logo = src;
      toast('حُفظ الشعار', 'ok');
    });
  },
  'st-logo-remove': () => busy(async () => {
    state.settings = await put('/api/admin/settings', { logo: null });
    if (state.shop) state.shop.logo = null;
    toast('حُذف الشعار', 'ok');
  }),
  'it-image-remove': () => { Object.assign(state.modal.item, { newImage: null, removeImage: true }); render(); },
  'it-media': (el) => {
    const it = state.modal.item;
    const mode = el.dataset.v;
    const cat = (A().categories ?? []).find((c) => c.id === it.categoryId)?.name ?? '';
    // الإيموجي والتلقائي يلغيان الصورة عند الحفظ؛ العودة للصورة تُبقي الصورة المحفوظة
    if (mode === 'image') Object.assign(it, { mediaMode: mode, removeImage: false });
    else Object.assign(it, { mediaMode: mode, newImage: null, removeImage: Boolean(it.imageV), emoji: mode === 'emoji' ? (it.emoji || guessEmoji(it.name, cat)) : null });
    render();
  },
  'it-emoji': (el) => { Object.assign(state.modal.item, { emoji: el.dataset.v, mediaMode: 'emoji' }); render(); },
  'it-mod': (el) => { const it = state.modal.item; it.modifierIds = it.modifierIds.includes(el.dataset.v) ? it.modifierIds.filter((x) => x !== el.dataset.v) : [...it.modifierIds, el.dataset.v]; render(); },
  'v-field': (el) => { state.modal.item.variants[Number(el.dataset.i)][el.dataset.k] = el.value; },
  'v-track': (el) => { state.modal.item.variants[Number(el.dataset.i)].trackStock = el.checked; render(); },
  'v-add': () => { state.modal.item.variants.push(blankVariant(true)); render(); },
  'v-remove': (el) => { state.modal.item.variants.splice(Number(el.dataset.i), 1); render(); },
  'r-add': (el) => {
    const first = (A().items ?? []).find((i) => !i.forSale)?.variants[0];
    if (first) state.modal.item.variants[Number(el.dataset.i)].recipe.push({ variantId: first.id, qty: 1 });
    render();
  },
  'r-field': (el) => { const r = state.modal.item.variants[Number(el.dataset.i)].recipe[Number(el.dataset.j)]; r[el.dataset.k] = el.dataset.k === 'qty' ? el.value : el.value; },
  'r-remove': (el) => { state.modal.item.variants[Number(el.dataset.i)].recipe.splice(Number(el.dataset.j), 1); render(); },
  'item-submit': () => busy(async () => {
    const it = state.modal.item;
    const body = {
      id: it.id, name: it.name, categoryId: it.forSale ? it.categoryId || null : null, color: it.color, emoji: it.forSale && mediaMode(it) === 'emoji' ? it.emoji : null, forSale: it.forSale, unit: it.forSale ? null : it.unit,
      modifierIds: it.modifierIds,
      variants: it.variants.map((v) => ({
        id: v.id, name: v.name ?? '', price: it.forSale ? num(v.price, 'السعر') : 0, // كلفة الحجم الموجود تُرسل بس إذا انغيّرت (وإلا الخادم يبقي متوسط الاستلام، حتى لو النموذج قديم)
        ...(v.recipe?.length ? { cost: '0' } : v.id && String(v.cost ?? '') === v.costOrig ? {} : { cost: String(v.cost || '0') }),
        sku: v.sku || null, trackStock: !it.forSale || (v.trackStock && !v.recipe?.length), lowStock: num(v.lowStock, 'حد التنبيه'),
        initialStock: v.id ? undefined : num(v.initialStock, 'الرصيد'),
        recipe: it.forSale && !v.trackStock ? (v.recipe ?? []).map((r) => ({ variantId: r.variantId, qty: num(r.qty, 'كمية المكون') })) : [],
      })),
    };
    const saved = await post('/api/admin/items', body);
    if (it.newImage) {
      const r = await post(`/api/admin/items/${saved.id}/image`, { image: it.newImage.data, mediaType: it.newImage.mediaType });
      putImage(saved.id, r.imageV, it.newImage.src);
    } else if (it.removeImage && it.imageV) {
      await del(`/api/admin/items/${saved.id}/image`);
      putImage(saved.id, null);
    }
    state.modal = null;
    toast('حُفظ الصنف', 'ok');
    await loadSection('items');
    state.catalog = null;
  }),
  'item-archive': () => busy(async () => {
    if (!state.modal.confirm) { state.modal.confirm = true; toast('اضغط مرة أخرى لأرشفة الصنف (يختفي من البيع وتبقى تقاريره)'); return; }
    await del(`/api/admin/items/${state.modal.item.id}`);
    state.modal = null;
    await loadSection('items');
    state.catalog = null;
  }),

  // التصنيفات والخصومات والإضافات
  'category-new': () => openModal({ type: 'category-form', doc: null }),
  'category-edit': (el) => openModal({ type: 'category-form', doc: A().categories.find((c) => c.id === el.dataset.id) }),
  'category-save': (_el, _e, d) => busy(async () => {
    await post('/api/admin/categories', { id: state.modal.doc?.id, name: d.name, color: d.color, sort: num(d.sort, 'الترتيب') });
    state.modal = null; state.catalog = null; await loadSection('categories');
  }),
  'category-archive': () => busy(async () => { await del(`/api/admin/categories/${state.modal.doc.id}`); state.modal = null; state.catalog = null; await loadSection('categories'); }),
  'discount-new': () => openModal({ type: 'discount-form', doc: null }),
  'discount-edit': (el) => openModal({ type: 'discount-form', doc: A().discounts.find((x) => x.id === el.dataset.id) }),
  'discount-save': (_el, _e, d) => busy(async () => {
    const value = d.type === 'percent' ? percentToBp(d.value) : num(d.value, 'القيمة');
    await post('/api/admin/discounts', { id: state.modal.doc?.id, name: d.name, type: d.type, value, restricted: d.restricted });
    state.modal = null; state.catalog = null; await loadSection('discounts');
  }),
  'coupon-new': () => openModal({ type: 'coupon-form', doc: null }),
  'coupon-edit': (el) => openModal({ type: 'coupon-form', doc: (A().coupons ?? []).find((x) => x.id === el.dataset.id) }),
  'coupon-save': (_el, _e, d) => busy(async () => {
    const value = d.type === 'percent' ? percentToBp(d.value) : num(d.value, 'القيمة');
    // تاريخ الانتهاء: نهاية ذلك اليوم بتوقيت بغداد
    const expiresAt = d.expiresAt ? new Date(`${d.expiresAt}T23:59:59+03:00`).toISOString() : null;
    await post('/api/admin/coupons', { id: state.modal.doc?.id, code: d.code, name: d.name || null, type: d.type, value,
      minTotal: d.minTotal ? num(d.minTotal, 'الحد الأدنى') : 0, maxUses: d.maxUses ? num(d.maxUses, 'عدد الاستخدامات') : null,
      oncePerCustomer: d.oncePerCustomer, showToCustomers: d.showToCustomers, expiresAt, active: state.modal.doc ? d.active : true });
    state.modal = null; toast('حُفظ الكوبون', 'ok'); await loadSection('discounts');
  }),
  'discount-archive': () => busy(async () => { await del(`/api/admin/discounts/${state.modal.doc.id}`); state.modal = null; state.catalog = null; await loadSection('discounts'); }),
  'modifier-new': () => openModal({ type: 'modifier-form', doc: { name: '', selection: 'single', required: false, options: [{ name: '', price: '0' }] } }),
  'modifier-edit': (el) => openModal({ type: 'modifier-form', doc: structuredClone(A().modifiers.find((x) => x.id === el.dataset.id)) }),
  'mod-field': (el) => { state.modal.doc[el.dataset.k] = el.value; },
  'mod-required': (el) => { state.modal.doc.required = el.checked; },
  'mo-field': (el) => { state.modal.doc.options[Number(el.dataset.i)][el.dataset.k] = el.value; },
  'mo-add': () => { state.modal.doc.options.push({ name: '', price: '0' }); render(); },
  'mo-remove': (el) => { state.modal.doc.options.splice(Number(el.dataset.i), 1); render(); },
  'modifier-submit': () => busy(async () => {
    const m = state.modal.doc;
    await post('/api/admin/modifiers', { id: m.id, name: m.name, selection: m.selection, required: m.required,
      options: m.options.filter((o) => String(o.name).trim()).map((o) => ({ id: o.id, name: o.name, price: num(o.price, 'سعر الخيار') })) });
    state.modal = null; state.catalog = null; await loadSection('modifiers');
  }),
  'modifier-archive': () => busy(async () => { await del(`/api/admin/modifiers/${state.modal.doc.id}`); state.modal = null; state.catalog = null; await loadSection('modifiers'); }),

  // المخزون
  'mat-new': () => openModal({ type: 'mat-new' }),
  'mat-del': async (el) => {
    openModal({ type: 'mat-delete', id: el.dataset.id, info: null });
    try { state.modal.info = await get(`/api/admin/materials/${el.dataset.id}`); render(); } catch (e) { state.modal = null; fail(e); }
  },
  'mat-del-submit': (_el, _e, d) => busy(async () => {
    const r = await post(`/api/admin/materials/${state.modal.id}/delete`, { confirmName: d.confirmName });
    state.modal = null;
    toast(`انحذفت المادة: ${r.name}${r.writtenOff ? ` · سُجّل ${money(r.writtenOff)} هدراً` : ''}`, 'ok');
    A().items = null; A().stockItems = null;
    await loadSection('inventory');
  }),
  'mat-unit': (el) => { const input = document.getElementById('mat-unit'); if (input) input.value = el.dataset.u; },
  'mat-save': (_el, _e, d) => busy(async () => {
    const cost = String(d.cost ?? '').trim();
    await post('/api/admin/items', {
      forSale: false, name: d.name, unit: String(d.unit ?? '').trim(),
      variants: [{ name: '', initialStock: num(d.initialStock, 'الرصيد'), lowStock: num(d.lowStock, 'حد التنبيه'), ...(cost ? { cost } : {}) }],
    });
    state.modal = null;
    toast(`أُضيفت المادة: ${d.name}`, 'ok');
    A().items = null;
    await loadSection('inventory');
  }),
  'rcv-review': async () => {
    openModal({ type: 'rcv-review', rows: null });
    try { state.modal.rows = await get('/api/admin/inventory/receipts'); } catch (e) { state.modal = null; fail(e); }
    render();
  },
  'rcv-fix': (el) => openFix(state.modal.rows.find((x) => x.id === el.dataset.id), { type: 'rcv-review', rows: state.modal.rows }),
  'cost-open': async (el) => {
    openModal({ type: 'cost-sources', info: null });
    try { state.modal.info = await get(`/api/admin/inventory/${el.dataset.id}/cost`); } catch (e) { state.modal = null; fail(e); }
    render();
  },
  'cost-pick': (el) => {
    const { info } = state.modal;
    openFix({ ...info.sources.find((x) => x.id === el.dataset.id), name: info.name, unit: info.unit }, { type: 'cost-sources', info });
  },
  'cost-back': () => openModal(state.modal.back),
  // أي تغيير بالأرقام يلغي المعاينة: ما ينحفظ إلا الفرق اللي انشاف
  'cf-field': (el) => {
    const m = state.modal;
    m.draft[el.dataset.k] = el.value;
    if (el.dataset.k === 'note') return;
    if (m.preview) { m.preview = null; m.clientId = uid(); render(); return; }
    const live = document.getElementById('cf-live');
    if (live) live.innerHTML = cfLive(m);
  },
  'rcv-fix-save': () => busy(async () => {
    const m = state.modal;
    const total = String(m.draft.total).trim();
    const body = { qty: num(m.draft.qty, 'الكمية'), ...(total && total !== m.origTotal ? { total: num(total, 'المبلغ') } : {}) };
    // نفس المبلغ بكمية ثانية = سعر وحدة جديد؛ بلا أي تغيير ما نرسل مبلغاً مقرّباً
    if (total && body.qty !== m.row.qty) body.total = num(total, 'المبلغ');
    const url = `/api/admin/inventory/receipts/${m.row.id}/fix`;
    if (!m.preview) { m.preview = await post(url, { ...body, preview: true }); return; }
    const r = await post(url, { ...body, clientId: m.clientId, note: m.draft.note });
    toast(!r.applied ? 'سبق تسجيل هذا التصحيح' : r.sales?.count ? `صُحّح الاستلام وكلفة المبيعات القديمة (${r.sales.count.toLocaleString('en-US')})` : 'صُحّح الاستلام', 'ok');
    openModal(m.back.type === 'rcv-review' ? { type: 'rcv-review', rows: await get('/api/admin/inventory/receipts') } : { type: 'cost-sources', info: await get(`/api/admin/inventory/${m.back.info.variantId}/cost`) });
    for (const k of ['dashboard', 'reports', 'daily', 'spending']) delete A()[k];
    await loadSection('inventory');
  }),
  'inv-filter': (el) => { A().invFilter = el.dataset.f; render(); },
  'rcv-open': async () => {
    await ensureStockItems();
    openModal({ type: 'receive', clientId: uid(), lines: [blankLine()], supplier: '' });
  },
  'rcv-scan': async (el) => {
    const file = el.files?.[0];
    el.value = '';
    if (!file) return;
    await ensureStockItems();
    const scanId = uid();
    openModal({ type: 'receive', clientId: scanId, lines: [], supplier: '', scanning: true });
    const same = () => state.modal?.type === 'receive' && state.modal.clientId === scanId;
    try {
      const { data, mediaType } = await compressImage(file);
      const r = await post('/api/admin/inventory/scan', { image: data, mediaType });
      if (!same()) return;
      Object.assign(state.modal, {
        scanning: false, scanned: true, supplier: r.supplier ?? '', invoiceTotal: r.total ? Math.round(r.total) : null,
        lines: r.lines.length ? r.lines.map((l) => ({ ...l, id: uid(), qty: l.qty ?? '', total: l.lineTotal ?? '' })) : [blankLine()],
      });
      if (!r.lines.length) toast('لم يُعثر على أسطر في الصورة — أدخلها يدوياً', 'bad');
    } catch (e) {
      if (same()) Object.assign(state.modal, { scanning: false, lines: [blankLine()] });
      fail(e);
    }
    render();
  },
  'rcv-supplier': (el) => { state.modal.supplier = el.value; },
  'rcv-drawer': (el) => { state.modal.fromDrawer = el.checked; render(); },
  // سطر عُدّل = عملية جديدة (مفتاح جديد)؛ إعادة إرسال سطر لم يتغير لا تكرره
  'rcv-field': (el) => { const l = state.modal.lines[Number(el.dataset.i)]; l[el.dataset.k] = el.value; l.id = uid(); state.modal.costIssue = null; render(); },
  'rcv-add': () => { state.modal.lines.push(blankLine()); render(); },
  'rcv-remove': (el) => { state.modal.lines.splice(Number(el.dataset.i), 1); state.modal.costIssue = null; render(); },
  'rcv-submit': () => busy(async () => {
    const m = state.modal;
    const lines = m.lines.map((l) => ({ id: l.id, variantId: l.variantId, qty: num(String(l.qty), 'الكمية'), total: l.total === '' || l.total === null ? null : num(String(l.total), 'المبلغ') }));
    if (m.fromDrawer && lines.some((l) => l.total === null)) throw new Error('للدفع من الدرج أدخل مبلغ كل سطر');
    let r;
    try { r = await post('/api/admin/inventory/receive', { supplier: m.supplier || null, lines, fromDrawer: m.fromDrawer === true, ...(m.costIssue ? { confirmCost: true } : {}) }); } catch (e) {
      // السعر يخلّي كلفة صنف أكبر من سعر بيعه: نوضّح ونطلب تأكيد (أو تصحيح الكمية/الوحدة)
      if (e.code === 'COST_ABOVE_PRICE') { m.costIssue = parseIssue(e.detail); render(); return; }
      throw e;
    }
    state.modal = null;
    toast(`أُضيفت ${r.received} ${r.received === 1 ? 'مادة' : 'مواد'} إلى المخزون${r.paidFromDrawer ? ` · سُحب ${money(r.paidFromDrawer)} من الدرج` : ''}`, 'ok');
    state.catalog = null;
    await loadSection('inventory');
  }),
  'inv-adjust': (el) => openModal({ type: 'inv-adjust', variantId: el.dataset.id, adjType: 'receive', clientId: uid() }),
  'inv-low': (el) => openModal({ type: 'inv-adjust', variantId: el.dataset.id, adjType: 'low', clientId: uid() }),
  'inv-low-submit': (_el, _e, d) => busy(async () => {
    const r = await post('/api/admin/inventory/low-stock', { variantId: state.modal.variantId, lowStock: num(d.lowStock, 'حد التنبيه') });
    state.modal = null;
    toast(`حُفظ حد التنبيه: ${r.lowStock.toLocaleString('en-US')}`, 'ok');
    await loadSection('inventory');
    // تنبيه شاشة البيع وشارة الإدارة يتبعان الحد الجديد فوراً
    if (state.catalog) get('/api/pos/bootstrap').then((b) => { state.catalog = b.catalog; render(); }).catch(() => {});
  }),
  'adj-type': (el) => { state.modal.adjType = el.dataset.k; state.modal.clientId = uid(); render(); },
  'inv-adjust-submit': (_el, _e, d) => busy(async () => {
    const m = state.modal;
    // التأكيد يخص نفس الأرقام اللي انعرض عليها التنبيه؛ تغييرها = فحص جديد
    const same = m.costIssue && m.draft && m.draft.qty === d.qty && m.draft.cost === d.cost;
    let r;
    try { r = await post('/api/admin/inventory/adjust', { clientId: m.clientId, variantId: m.variantId, type: m.adjType, qty: num(d.qty, 'الكمية'), cost: d.cost ?? undefined, note: d.note || null, ...(same ? { confirmCost: true } : {}) }); } catch (e) {
      if (e.code === 'COST_ABOVE_PRICE') { m.costIssue = parseIssue(e.detail); m.draft = { qty: d.qty, cost: d.cost }; render(); return; }
      throw e;
    }
    state.modal = null;
    toast(`الرصيد الآن ${r.stock.toLocaleString('en-US')}`, 'ok');
    state.catalog = null;
    await loadSection('inventory');
  }),
  'inv-history': async (el) => { openModal({ type: 'inv-history', rows: null }); state.modal.rows = await get(`/api/admin/inventory/${el.dataset.id}/history`); render(); },
  'inv-reconcile': () => busy(async () => {
    const r = await post('/api/admin/inventory/reconcile', {});
    toast(r.fixed.length ? `صُحّح ${r.fixed.length} رصيد ليطابق الدفتر` : 'كل الأرصدة مطابقة للدفتر', 'ok');
    await loadSection('inventory');
  }),

  // الموظفون
  'employee-new': () => openModal({ type: 'employee-form', doc: null }),
  'employee-edit': (el) => openModal({ type: 'employee-form', doc: A().employees.find((x) => x.id === el.dataset.id) }),
  'employee-save': (_el, _e, d) => busy(async () => {
    const doc = state.modal.doc;
    await post('/api/admin/employees', { id: doc?.id, name: d.name, role: d.role, phone: d.phone || null, pin: d.pin || undefined, active: doc ? d.active : true, selfPage: !!d.selfPage,
      salary: d.salary === '' ? undefined : num(d.salary, 'الراتب'), annualLeave: d.annualLeave === '' ? undefined : num(d.annualLeave, 'الإجازة') });
    state.modal = null; toast('حُفظ الموظف', 'ok'); await loadSection('employees');
  }),

  // الإعدادات
  'print-test': () => {
    const form = document.querySelector('form[data-form="settings-save"]');
    const paper = form?.querySelector('[name="paper"]')?.value ?? '80';
    const now = new Date().toISOString();
    printReceipt({ type: 'sale', number: 1000, createdAt: now, employeeName: state.employee?.name ?? '', diningOption: 'تجربة طباعة', ticketName: null, customerName: null,
      lines: [{ qty: 2, itemName: 'لاتيه', variantName: 'وسط', unitPrice: 5000, gross: 10000, discount: 0, net: 10000, modifiers: [{ name: 'حليب شوفان' }] }, { qty: 1, itemName: 'كرواسون', variantName: '', unitPrice: 2500, gross: 2500, discount: 0, net: 2500, modifiers: [] }],
      totals: { gross: 12500, discountTotal: 0, tax: 0, total: 12500 }, payments: [{ typeName: 'نقد', amount: 12500, tendered: 15000, change: 2500 }] }, { paper });
  },
  'settings-add-pt': () => { const st = A().settings; st.paymentTypes.push({ id: `pt${Date.now().toString(36)}`, name: 'طريقة جديدة', kind: 'other', active: true }); render(); },
  'settings-save': (_el, _e, d) => busy(async () => {
    const st = A().settings;
    const names = String(d.dining).split(/[،,]/).map((x) => x.trim()).filter(Boolean);
    const body = {
      name: d.name, address: d.address, phone: d.phone, reportPhone: d.reportPhone ?? '',
      receipt: { header: d.header, footer: d.footer, showCustomer: d.showCustomer, paper: d.paper || '80', autoPrint: d.autoPrint, kitchenTicket: d.kitchenTicket, taxId: d.taxId || null },
      tax: { mode: d.taxMode, rateBp: d.taxMode === 'none' ? 0 : percentToBp(d.taxRate), name: d.taxName || 'ضريبة' },
      cashVarianceAlert: num(d.cashVarianceAlert, 'تنبيه الفرق'),
      paymentTypes: st.paymentTypes.map((p, i) => ({ id: p.id, name: d[`pt_name_${i}`], kind: d[`pt_kind_${i}`], active: d[`pt_active_${i}`] })),
      diningOptions: names.map((n, i) => ({ id: st.diningOptions.find((x) => x.name === n)?.id ?? `d${i}${Date.now().toString(36)}`, name: n })),
      features: { kds: d.kds, openTickets: d.openTickets, qr: d.qr }, qrWifi: d.qrWifi || null, qrOrderFrom: d.qrOrderFrom === 'anywhere' ? 'anywhere' : 'network',
      ...('qrWifiShowPass' in d ? { qrWifiShowPass: d.qrWifiShowPass === 'yes' } : {}), ...('qrWifiPass' in d ? { qrWifiPass: d.qrWifiPass || null } : {}),
    };
    A().settings = await put('/api/admin/settings', body);
    state.settings = A().settings;
    if (state.shop) state.shop.name = A().settings.name;
    toast('حُفظت الإعدادات', 'ok');
  }),
});

export { sub as currentAdminSection };

// صورة الصنف أو إيموجي له (اختياري) مع معاينة البطاقة كما تظهر في شاشة البيع
function mediaMode(it) {
  // «صورة» بلا صورة مرفوعة = إيموجي تلقائي حسب الاسم والتصنيف
  return it.mediaMode ?? (!it.newImage && !(it.imageV && !it.removeImage) && it.emoji ? 'emoji' : 'image');
}
function itemMediaPicker(it, cats) {
  const mode = mediaMode(it);
  const catName = cats.find((c) => c.id === it.categoryId)?.name ?? '';
  const own = mode === 'image' ? (it.newImage?.src ?? (it.removeImage ? null : imageSrc(it))) : null;
  // بلا صورة مرفوعة: الصورة الافتراضية حسب الاسم (إن وُجدت) وإلا إيموجي
  const img = own ?? (mode === 'image' ? itemArt({ name: it.name }) : null);
  const emoji = mode === 'emoji' && it.emoji ? it.emoji : guessEmoji(it.name, catName);
  const preview = `<div class="tile c-${it.color} item-preview">${img ? `<img class="t-media" src="${img}" alt="">` : `<span class="t-media t-emoji" aria-hidden="true">${esc(emoji)}</span>`}
    <span class="t-info"><span class="t-name">${esc(it.name || 'اسم الصنف')}</span><span class="t-price num">${money(parseAmount(String(it.variants[0]?.price ?? '')) ?? 0)}</span></span></div>`;
  const tab = (k, l) => `<button type="button" class="${mode === k ? 'on' : ''}" data-action="it-media" data-v="${k}">${l}</button>`;
  let body = '';
  if (mode === 'image') {
    body = `<div class="row wrap"><label class="btn sm"><input type="file" accept="image/*" hidden data-change="it-image" id="it-image">${icon('camera', 'sm')} ${own ? 'تغيير الصورة' : 'رفع صورة'}</label>
      ${own ? `<button type="button" class="btn sm ghost danger" data-action="it-image-remove">${icon('trash', 'sm')} حذف</button>` : ''}</div>
      <span class="muted small">${own ? 'تُقصّ مربعاً وتُصغّر تلقائياً' : img ? 'صورة جاهزة حسب اسم الصنف — ارفع صورتك لتغييرها' : 'بلا صورة يظهر إيموجي يُختار تلقائياً حسب اسم الصنف'}</span>`;
  } else {
    body = `<div class="emoji-pick">${EMOJIS.map((e) => `<button type="button" class="${e === emoji ? 'on' : ''}" data-action="it-emoji" data-v="${e}" aria-label="${e}">${e}</button>`).join('')}</div>`;
  }
  return `<div class="item-photo">${preview}<div class="stack" style="gap:8px;min-width:0"><span class="label">شكل الصنف على شاشة البيع</span>
    <div class="seg">${tab('image', 'صورة')}${tab('emoji', 'إيموجي')}</div>${body}</div></div>`;
}
