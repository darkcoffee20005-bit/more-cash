// «رسائل أبو الكوفي» في الإدارة (باقة بلس، 2026-12-07): صاحب المقهى يكتب رسالة لتلفونات زبائنه،
// يختار لمن (الكل / الغايبين / ميلادهم قريب) وكوبون اختياري، ويرسلها هسه أو بوقت يحدده. الخادم: server/app/messages.js.
import { esc } from '../../../shared/format.js';
import { get, post, uid } from '../api.js';
import { icon } from '../icons.js';
import { busy, fail, on, render, state, toast } from '../ui.js';

const A = () => state.view.admin ?? (state.view.admin = {});
const M = () => A().msg ?? (A().msg = { audience: 'all', when: 'now' });

const AUD = [['all', 'كل المشتركين'], ['away', 'الغايبين'], ['birthday', 'ميلادهم هالأسبوع']];
const AUD_NAME = Object.fromEntries(AUD);
const IDEAS = [
  ['all', 'الجو بارد اليوم ☕ لاتيهك الحار ينتظرك، تعال!'],
  ['all', 'العصر رايق؟ جرّب الآيس لاتيه الجديد عدنا 🧊'],
  ['away', 'اشتقنالك! صار فترة ما شفناك، تعال اليوم ونضيّفك 😊'],
  ['birthday', 'عيد ميلادك قرّب 🎂 هديتك عدنا، مرّ علينا هالأسبوع'],
];
const STATUS = { sent: ['انرسلت', 'ok'], scheduled: ['مجدولة', 'olive'], sending: ['تنرسل…', 'olive'], cancelled: ['ملغية', ''] };

export async function loadMessages() { A().messages = await get('/api/admin/messages'); }

const fmtTime = (d) => new Date(d).toLocaleString('ar-IQ', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
/** أقل وقت للجدولة: بعد 5 دقائق، بصيغة datetime-local بتوقيت الجهاز */
function localInput(d) {
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return z.toISOString().slice(0, 16);
}

export function messagesPage() {
  const x = A().messages;
  const m = M();
  if (!x) return '<p class="muted">جارٍ التحميل…</p>';
  const left = Math.max(0, x.usage.max - x.usage.used);
  const counts = x.audiences ?? {};
  const shop = state.settings?.name ?? state.shop?.name ?? 'مقهاك';
  const coupon = x.coupons.find((c) => c.id === m.couponId);
  const minAt = localInput(new Date(Date.now() + 5 * 60000));
  const head = `<div class="page-head"><h1>${icon('bell')} رسائل أبو الكوفي</h1>
    <span class="pill ${left ? 'olive' : 'warn'}">${left} رسالة باقية ${x.usage.trial ? 'بالتجربة' : 'هذا الشهر'} من ${x.usage.max}</span></div>`;
  if (!x.ready) return `${head}<section class="card"><p class="muted">${icon('alert', 'sm')} إشعارات التلفون مو متاحة بهذي النسخة (التجريبية). بالنسخة الحقيقية توصل رسائلك لتلفونات زبائنك.</p></section>`;

  const compose = `<form class="card msg-compose" data-form="msg-send">
      <h2>رسالة جديدة</h2>
      <label class="field"><span>لمن؟</span>
        <div class="seg msg-aud">${AUD.map(([k, t]) => `<button type="button" class="${m.audience === k ? 'on' : ''}" data-action="msg-aud" data-k="${k}">${t} <b class="num">${counts[k] ?? 0}</b></button>`).join('')}</div></label>
      <label class="field"><span>الرسالة <small class="muted">(حتى 180 حرف)</small></span>
        <textarea id="msg-text" name="text" rows="3" maxlength="180" required placeholder="مثلاً: اشتقنالك! تعال اليوم ونضيّفك 😊">${esc(m.text ?? '')}</textarea></label>
      <div class="msg-ideas">${IDEAS.filter(([a]) => a === 'all' || a === m.audience).map(([, t], i) => `<button type="button" class="chip" data-action="msg-idea" data-i="${IDEAS.findIndex(([, x2]) => x2 === t)}">${esc(t)}</button>`).join('')}</div>
      <div class="msg-two">
        <label class="field"><span>العنوان <small class="muted">(اختياري)</small></span><input id="msg-title" name="title" maxlength="40" placeholder="${esc(shop)}"></label>
        <label class="field"><span>كوبون خصم <small class="muted">(اختياري)</small></span>
          <select name="couponId" id="msg-coupon" data-change="msg-coupon"><option value="">بلا كوبون</option>${x.coupons.map((c) => `<option value="${c.id}" ${m.couponId === c.id ? 'selected' : ''}>${esc(c.code)}${c.name && c.name !== c.code ? ` · ${esc(c.name)}` : ''}</option>`).join('')}</select>
          ${x.coupons.length ? '' : '<small class="muted">سوّ كوبون من «الخصومات والكوبونات» حتى ترفقه.</small>'}</label>
      </div>
      <label class="field"><span>متى؟</span>
        <div class="seg"><button type="button" class="${m.when === 'now' ? 'on' : ''}" data-action="msg-when" data-k="now">هسه</button><button type="button" class="${m.when === 'later' ? 'on' : ''}" data-action="msg-when" data-k="later">بوقت أحدده</button></div>
        ${m.when === 'later' ? `<input type="datetime-local" id="msg-at" name="at" min="${minAt}" required style="margin-top:8px">` : ''}</label>
      <div class="msg-preview" aria-label="شكل الإشعار على التلفون">
        <div class="msg-notif"><span class="msg-app">${icon('bean', 'sm')}</span><div><b>${esc(m.title || shop)}</b><p>${esc(m.text || 'نص رسالتك يطلع هنا')}${coupon ? `<br>كود الخصم: ${esc(coupon.code)}` : ''}</p></div></div>
        <small class="muted">الضغط على الإشعار يفتح «بطاقتي» للزبون (نقاطه وعروضه)</small>
      </div>
      <button class="btn primary lg" type="submit" ${left ? '' : 'disabled'}>${icon('bell', 'sm')} ${m.when === 'later' ? 'جدول الرسالة' : `أرسل لـ ${counts[m.audience] ?? 0} تلفون`}</button>
    </form>`;

  const how = `<section class="card msg-how">
      <h3>شلون يشترك الزبون؟</h3>
      <ol><li>من صفحة <b>الطلب من الطاولة</b> أو <b>البيجر</b> يضغط «نبهني على التلفون».</li>
        <li>أو تدزله <b>«بطاقتي»</b> بواتساب من صفحة العملاء، ويضغط «وصلني عروض المقهى».</li>
        <li>الأندرويد يشتغل مباشرة؛ الآيفون يحتاج «إضافة إلى الشاشة الرئيسية» أول مرة (الصفحة تشرحله).</li></ol>
      <p class="muted small">ما نعرف موقع الزبون، فالرسالة توصل بالوقت اللي تختاره. والزبون يقدر يوقفها بأي وقت.</p></section>`;

  const list = x.campaigns.length ? `<section class="card"><h3>الرسائل</h3><ul class="msg-list">${x.campaigns.map((c) => {
    const [st, cls] = STATUS[c.status] ?? [c.status, ''];
    return `<li><div class="msg-row"><span class="pill ${cls}">${st}</span><span class="muted small">${AUD_NAME[c.audience] ?? ''}</span>
        <span class="muted small">${c.status === 'scheduled' ? fmtTime(c.sendAt) : fmtTime(c.sentAt ?? c.createdAt)}</span>
        ${c.stats ? `<span class="small">وصلت <b class="num">${c.stats.sent}</b> من <b class="num">${c.stats.targets}</b></span>` : ''}
        ${c.status === 'scheduled' ? `<button class="btn ghost sm" data-action="msg-cancel" data-id="${c.id}">إلغاء</button>` : ''}</div>
      <p>${c.title ? `<b>${esc(c.title)}</b> · ` : ''}${esc(c.text)}${c.coupon ? ` <span class="pill">${esc(c.coupon)}</span>` : ''}</p></li>`;
  }).join('')}</ul></section>` : '';
  return `${head}<div class="msg-grid">${compose}<div class="msg-side">${how}${list}</div></div>`;
}

on({
  'msg-aud': (el) => { keepText(); M().audience = el.dataset.k; render(); },
  'msg-when': (el) => { keepText(); M().when = el.dataset.k; render(); },
  'msg-coupon': (el) => { keepText(); M().couponId = el.value || null; render(); },
  'msg-idea': (el) => { M().text = IDEAS[Number(el.dataset.i)]?.[1] ?? ''; const t = document.getElementById('msg-text'); if (t) t.value = M().text; render(); },
  'msg-send': (form, e, d) => busy(async () => {
    const m = M();
    const at = m.when === 'later' ? new Date(d.at) : null;
    if (m.when === 'later' && (!d.at || Number.isNaN(at.getTime()) || at.getTime() < Date.now() + 60_000)) { toast('اختار وقت بالمستقبل', 'bad'); return; }
    m.clientId ??= uid();
    try {
      const r = await post('/api/admin/messages', { clientId: m.clientId, text: d.text, title: d.title || null, audience: m.audience, couponId: d.couponId || null, sendAt: at ? at.toISOString() : null });
      A().msg = { audience: m.audience, when: 'now' };
      for (const id of ['msg-text', 'msg-title']) { const el = document.getElementById(id); if (el) el.value = ''; }
      toast(r.status === 'scheduled' ? `انجدولت: ${fmtTime(r.sendAt)}` : `انرسلت لـ ${r.stats?.sent ?? 0} تلفون`, 'ok');
      await loadMessages();
      render();
    } catch (err) { m.clientId = null; fail(err); }
  }),
  'msg-cancel': (el) => busy(async () => {
    try { await post(`/api/admin/messages/${el.dataset.id}/cancel`, {}); toast('انلغت الرسالة', 'ok'); await loadMessages(); render(); } catch (err) { fail(err); }
  }),
});

/** النص والعنوان يُحفظان بالحالة قبل أي إعادة رسم (المعاينة تقرأ منها) */
function keepText() {
  const t = document.getElementById('msg-text'); if (t) M().text = t.value;
  const h = document.getElementById('msg-title'); if (h) M().title = h.value;
}
// المعاينة تتحدث مع الكتابة بلا إعادة رسم
if (typeof document !== 'undefined') {
  document.addEventListener('input', (e) => {
    if (e.target?.id !== 'msg-text' && e.target?.id !== 'msg-title') return;
    keepText();
    const p = document.querySelector('.msg-notif');
    if (!p) return;
    const shop = state.settings?.name ?? state.shop?.name ?? 'مقهاك';
    p.querySelector('b').textContent = M().title || shop;
    const first = p.querySelector('p').firstChild;
    if (first) first.textContent = M().text || 'نص رسالتك يطلع هنا';
  });
}
