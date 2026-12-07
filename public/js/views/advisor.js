// «المستشار الذكي» في الإدارة (للمالك): محادثة تحلل أرقام المقهى وتقترح خطة، مع ذاكرة دائمة وتصوير فاتورة.
// ضمن باقة «بلس» (2026-12-07، والتجربة بحد صغير)؛ بدونها تعرض الصفحة شرحه وسعر بلس والترقية.
import { esc, money } from '../../../shared/format.js';
import { del, get, post, uid } from '../api.js';
import { icon } from '../icons.js';
import { busy, fail, on, render, state, toast } from '../ui.js';

const A = () => state.view.admin ?? (state.view.admin = {});

export const ADVISOR_CHIPS = [
  'شلون كان أداء هذا الأسبوع مقارنة بالأسبوع الماضي؟',
  'شنو الأصناف اللي لازم أركز عليها؟ وشنو اللي أشيله أو أراجع سعره؟',
  'وين تروح فلوسي؟ حلّل المصاريف وگلّي شنو أنقص.',
  'سوّ لي خطة لزيادة المبيعات هذا الشهر.',
  'شنو المواد اللي لازم أشتريها هالأسبوع؟',
  'شنو أضعف وقت وأضعف يوم؟ وشنو أسوي بيهم؟',
  'هل أسعاري مناسبة لكلفة الوصفات؟',
];

/** تنسيق مختصر وآمن لجواب المستشار: كل النص يمر بـ esc ثم عناوين ### ونقاط وأرقام و**غامق** */
export function advisorHtml(text) {
  const lines = esc(String(text ?? '')).split('\n');
  let out = ''; let list = null;
  const close = () => { if (list) { out += `</${list}>`; list = null; } };
  const inline = (t) => t.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  for (const raw of lines) {
    const l = raw.trim();
    let m;
    if (!l) { close(); continue; }
    if ((m = /^#{1,4}\s+(.*)$/.exec(l))) { close(); out += `<h4>${inline(m[1])}</h4>`; continue; }
    if ((m = /^[-•*]\s+(.*)$/.exec(l))) { if (list !== 'ul') { close(); out += '<ul>'; list = 'ul'; } out += `<li>${inline(m[1])}</li>`; continue; }
    if ((m = /^\d+[.)]\s+(.*)$/.exec(l))) { if (list !== 'ol') { close(); out += '<ol>'; list = 'ol'; } out += `<li>${inline(m[1])}</li>`; continue; }
    close();
    out += `<p>${inline(l)}</p>`;
  }
  close();
  return out;
}

const REASONS = {
  plan: ['ضمن باقة بلس', 'المستشار ضمن باقة «بلس»: كل ميزات الكاملة + رسائل أبو الكوفي + المستشار الذكي.'],
  plus: ['ضمن باقة بلس', 'رقّي اشتراكك لـ«بلس» وينفتح المستشار ورسائل أبو الكوفي، وكل ميزات الكاملة باقية.'],
  unavailable: ['قريباً', 'الخدمة مو مفعّلة على الخادم بعد. تواصل ويا الدعم.'],
};

function offer(x) {
  const [tag, why] = REASONS[x.reason] ?? REASONS.plus;
  const wa = x.whatsapp ? `https://wa.me/${x.whatsapp}?text=${encodeURIComponent('هلو، أريد أرقّي اشتراكي لباقة «بلس» بمور كاش')}` : null;
  return `<div class="page-head"><h1>${icon('spark')} المستشار الذكي</h1><span class="pill olive">${tag}</span></div>
    <section class="card adv-offer">
      <h2>مستشار أعمال لمقهاك، يقرأ أرقامك الحقيقية ويحچي وياك</h2>
      <p class="muted">${why}</p>
      <ul class="adv-feats">
        <li>${icon('chart', 'sm')} <b>يحلل المبيعات والربح:</b> شنو صار هالأسبوع وليش، وأي صنف يربح وأي صنف يخسر.</li>
        <li>${icon('cash', 'sm')} <b>يحلل المصاريف:</b> وين تروح فلوسك، والهدر ونقص المخزون.</li>
        <li>${icon('box', 'sm')} <b>يتابع المخزون:</b> شنو قرب يخلص وشنو تشتري، ويقرأ صورة الفاتورة ويحضّرها للإدخال بعد مراجعتك.</li>
        <li>${icon('star', 'sm')} <b>يقترح ويخطط:</b> أصناف تركز عليها، أوقات ضعيفة تحتاج عرض، وخطة شهرية بأهداف رقمية.</li>
        <li>${icon('bean', 'sm')} <b>يتذكر:</b> أهدافك وقراراتك، فكل مرة يكمل من وين وقفتوا.</li>
        <li>${icon('shield', 'sm')} <b>آمن:</b> يقرأ بيانات مقهاك فقط، ما يغيّر شي بالبرنامج، وما يشوف هواتف الزبائن ولا رموز الدخول.</li>
      </ul>
      ${x.price && x.reason !== 'unavailable' ? `<p class="adv-price"><b>${money(x.price)}</b> <span class="muted">شهرياً لباقة بلس كاملة</span></p>` : ''}
      ${x.reason !== 'unavailable' ? `<button class="btn primary lg" data-action="sub-open" data-tier="plus">${icon('star', 'sm')} رقّي لـ«بلس»</button>` : ''}
      ${wa && x.reason !== 'unavailable' ? `<a class="btn" href="${wa}" target="_blank" rel="noopener">${icon('chat', 'sm')} اسأل بواتساب</a>` : ''}
    </section>`;
}

export function advisorPage(s) {
  const a = A();
  const x = a.advisor;
  if (!x) return '<p class="muted">جارٍ التحميل…</p>';
  if (!x.enabled) return offer(x);
  const pending = a.advPending;
  const thread = [...x.thread, ...(pending ? [{ id: 'p', role: 'user', text: pending }] : [])];
  const left = Math.max(0, x.usage.limit - x.usage.questions);
  const bubbles = thread.map((m) => `<div class="adv-msg ${m.role === 'user' ? 'me' : 'ai'}">${m.role === 'user' ? `<p>${esc(m.text)}</p>` : advisorHtml(m.text)}</div>`).join('');
  return `<div class="page-head"><h1>${icon('spark')} المستشار الذكي</h1><span class="muted small">${left} سؤال باقي ${x.trial ? 'بالتجربة' : 'هذا الشهر'} من ${x.usage.limit}</span>
      <span class="spacer"></span>
      <label class="btn"><input type="file" accept="image/*" capture="environment" hidden data-change="rcv-scan" id="adv-file">${icon('camera', 'sm')} صوّر فاتورة</label>
      ${x.thread.length ? `<button class="btn ghost sm" data-action="adv-clear">${icon('trash', 'sm')} محادثة جديدة</button>` : ''}</div>
    <div class="adv">
      <section class="adv-chat">
        ${thread.length ? `<div class="adv-thread">${bubbles}${pending ? `<div class="adv-msg ai wait" role="status">${icon('spark', 'sm')} دا أحلل أرقام مقهاك… <span class="muted small">(تاخذ 10–40 ثانية)</span></div>` : ''}</div>`
    : `<div class="adv-empty"><p><b>هلا ${esc(s.employee?.name ?? '')}</b>، اسألني أي شي عن مقهاك: المبيعات، الربح، المصاريف، المخزون، الأسعار، أو اطلب خطة.</p></div>`}
        <div class="adv-chips">${ADVISOR_CHIPS.map((q) => `<button class="chip" data-action="adv-chip" data-q="${esc(q)}" ${pending || !left ? 'disabled' : ''}>${esc(q)}</button>`).join('')}</div>
        <form class="adv-compose" data-form="adv-ask">
          <textarea name="q" id="adv-q" rows="2" maxlength="1500" placeholder="${left ? 'اكتب سؤالك…' : 'خلصت أسئلة هذا الشهر'}" ${pending || !left ? 'disabled' : ''}></textarea>
          <button class="btn primary" type="submit" ${pending || !left ? 'disabled' : ''}>${icon('arrow', 'sm')} اسأل</button>
        </form>
        <p class="muted small">المستشار يقرأ أرقام مقهاك فقط ويقترح؛ ما يغيّر شي بالبرنامج. راجع أي رقم مهم بالتقارير.</p>
      </section>
      <aside class="adv-side card">
        <h3>${icon('bean', 'sm')} ذاكرة المستشار</h3>
        <p class="muted small">يتذكرها بكل محادثة: أهدافك، قراراتك، وظروف مقهاك. يضيف لها بنفسه لما تتفقون على شي.</p>
        <ul class="adv-notes">${x.notes.map((n) => `<li><span>${esc(n.text)}${n.by === 'advisor' ? ' <span class="pill olive">المستشار</span>' : ''}</span>
          <button class="icon-btn" data-action="adv-note-del" data-id="${n.id}" aria-label="احذف">${icon('x', 'sm')}</button></li>`).join('') || '<li class="muted small">فارغة</li>'}</ul>
        <form class="row" data-form="adv-note" style="gap:6px"><input name="text" id="adv-note" maxlength="200" placeholder="مثلاً: هدفي 3 مليون باليوم" autocomplete="off" style="flex:1">
          <button class="btn sm" type="submit">${icon('plus', 'sm')}</button></form>
      </aside>
    </div>`;
}

export async function loadAdvisor() { A().advisor = await get('/api/advisor'); }

const toBottom = () => requestAnimationFrame(() => document.querySelector('.adv-thread .adv-msg:last-child')?.scrollIntoView({ block: 'end', behavior: 'smooth' }));

async function askQ(q) {
  const a = A();
  const text = String(q ?? '').trim();
  if (!text || a.advPending) return;
  a.advPending = text;
  render(); toBottom();
  try {
    const r = await post('/api/advisor/ask', { clientId: uid(), question: text });
    a.advisor.usage = r.usage;
    await loadAdvisor();
  } catch (e) { fail(e); } finally {
    a.advPending = null;
    render(); toBottom();
  }
}

on({
  'adv-chip': (el) => askQ(el.dataset.q),
  'adv-ask': (el, _e, d) => { const q = d.q; el.querySelector('textarea').value = ''; askQ(q); },
  'adv-note': (el, _e, d) => busy(async () => { await post('/api/advisor/notes', { text: d.text }); el.reset(); await loadAdvisor(); toast('انحفظت بالذاكرة', 'ok'); }),
  'adv-note-del': (el) => busy(async () => { await del(`/api/advisor/notes/${el.dataset.id}`); await loadAdvisor(); }),
  'adv-clear': () => busy(async () => {
    const a = A();
    if (!a.advClear) { a.advClear = true; toast('اضغط مرة ثانية: تنمسح المحادثة (الذاكرة تبقى)'); setTimeout(() => { a.advClear = false; }, 5000); return; }
    a.advClear = false;
    await del('/api/advisor/thread'); await loadAdvisor();
  }),
});
