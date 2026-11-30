// ربط منيو المقهى بمور كاش: لصق المنيو (من إكسل/جوجل شيت أو نصاً)، أو ملف CSV، أو تصوير المنيو المطبوع،
// ثم معاينة وتأكيد. نفس النافذة يستخدمها صاحب المقهى (الإدارة ← الأصناف) والدعم من لوحة المزوّد لمقهى عميل.
// النص هو المصدر الوحيد: الصورة المقروءة تتحول نصاً قابلاً للتعديل قبل الاستيراد.
import { esc, money } from '../../../shared/format.js';
import { groupMenu, parseMenuText } from '../../../shared/menu-import.js';
import { get, post, uid } from '../api.js';
import { icon } from '../icons.js';
import { busy, fail, modalFrame, on, openModal, render, state, toast } from '../ui.js';

const EXAMPLE = `القهوة الساخنة
اسبريسو 3000
لاتيه 3500 / 4500
كابتشينو - كبير 5000
الحلويات
تشيز كيك 4000`;

/** يفتح نافذة الاستيراد. target: {kind:'shop'} لمقهى الجهاز، أو {kind:'platform', tenantId, shopName} للدعم */
export async function openMenuImport(target = { kind: 'shop' }) {
  openModal({ type: 'menu-import', target, text: '', clientId: uid(), scanning: false, support: null });
  if (target.kind === 'shop') {
    try { const s = await get('/api/support'); if (state.modal?.type === 'menu-import') { state.modal.support = s.whatsapp || null; render(); } } catch { /* بلا رقم دعم */ }
  }
}

const urls = (t) => (t.kind === 'platform'
  ? { scan: `/api/platform/shops/${encodeURIComponent(t.tenantId)}/menu-scan`, imp: `/api/platform/shops/${encodeURIComponent(t.tenantId)}/menu-import` }
  : { scan: '/api/admin/menu/scan', imp: '/api/admin/menu/import' });

/** أسطر مقروءة من صورة → نص بنفس صيغة اللصق (يعدّله المستخدم ثم يستورد) */
function rowsToText(rows) {
  let cat = null; const out = [];
  for (const r of rows) {
    if ((r.category ?? null) !== cat) { cat = r.category ?? null; if (cat) out.push(cat.replace(/\d/g, '')); }
    out.push(`${r.name}${r.size ? ` - ${r.size}` : ''} ${r.price}`);
  }
  return out.join('\n');
}

function preview(m) {
  const parsed = parseMenuText(m.text);
  const items = groupMenu(parsed.rows);
  return { parsed, items };
}

export const modals = {
  'menu-import'(s) {
    const m = s.modal;
    const { parsed, items } = preview(m);
    const cats = [...new Set(items.map((i) => i.category ?? 'بلا تصنيف'))];
    const plat = m.target.kind === 'platform';
    const list = cats.map((c) => `<div class="mi-cat"><b>${esc(c)}</b>${items.filter((i) => (i.category ?? 'بلا تصنيف') === c).map((i) => `<div class="mi-item"><span>${esc(i.name)}</span><span class="num">${i.variants.map((v) => `${v.name ? `${esc(v.name)} ` : ''}${money(v.price, { symbol: false })}`).join(' · ')}</span></div>`).join('')}</div>`).join('');
    const wa = m.support ? `https://wa.me/${m.support}?text=${encodeURIComponent(`مرحباً، أريد ربط منيو مقهى «${s.shop?.name ?? ''}» بمور كاش. أرفقت صور المنيو.`)}` : null;
    return modalFrame({
      title: plat ? `ربط منيو ${m.target.shopName}` : 'استيراد المنيو',
      sub: plat ? 'تُضاف الأصناف لمقهى العميل باسم «الدعم الفني»' : 'أضف كل أصناف مقهاك وأسعارها مرة واحدة',
      cls: 'wide',
      body: `<div class="mi">
        <div class="mi-src">
          <label class="btn ${m.scanning ? 'disabled' : ''}"><input type="file" accept="image/*" hidden data-change="mi-scan" id="mi-photo" ${m.scanning ? 'disabled' : ''}>${icon('camera', 'sm')} ${m.scanning ? 'جارٍ قراءة الصورة…' : 'صورة المنيو'}</label>
          <label class="btn"><input type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" hidden data-change="mi-file" id="mi-file">${icon('download', 'sm')} ملف CSV</label>
          ${m.text ? '<button class="btn ghost" data-action="mi-clear">مسح</button>' : ''}
        </div>
        <textarea id="mi-text" data-input="mi-text" data-keep-scroll="mi-text" rows="9" dir="rtl" placeholder="الصق المنيو هنا (من إكسل أو جوجل شيت أو مكتوب)، مثلاً:\n${esc(EXAMPLE)}">${esc(m.text)}</textarea>
        <p class="muted small" style="margin:0">سطر بلا سعر = اسم قسم. «لاتيه 3500 / 4500» = حجمان (صغير وكبير). من إكسل: الأعمدة التصنيف، الصنف، الحجم، السعر.</p>
        ${parsed.thousands ? '<p class="pill warn" style="margin:0">الأسعار مكتوبة بالآلاف، فحُوّلت إلى دنانير (4 ← 4,000). راجعها.</p>' : ''}
        ${parsed.skipped.length ? `<p class="pill bad" style="margin:0">لم تُفهم الأسطر: ${parsed.skipped.slice(0, 12).join('، ')}${parsed.skipped.length > 12 ? '…' : ''} — أضف السعر أو صحّحها</p>` : ''}
        ${items.length ? `<div class="mi-prev" data-keep-scroll="mi-prev"><div class="muted small">${items.length} صنف في ${cats.length} قسم · الموجود مسبقاً بنفس الاسم لا يتكرر</div>${list}</div>` : ''}
        ${!plat && wa ? `<div class="mi-help">${icon('chat', 'sm')}<span>ما عندك وقت؟ أرسل صور المنيو للدعم ونربطه لك.</span><a class="btn sm" href="${wa}" target="_blank" rel="noopener">أرسل للدعم</a></div>` : ''}
      </div>`,
      foot: `<button class="btn primary lg" data-action="mi-import" ${!items.length || s.busy || m.scanning ? 'disabled' : ''}>${icon('check', 'sm')} استيراد ${items.length || ''} صنف</button>`,
    });
  },
};

let typing = null;
on({
  'mi-text': (el) => {
    state.modal.text = el.value;
    clearTimeout(typing);
    typing = setTimeout(() => { if (state.modal?.type === 'menu-import') render(); }, 350);
  },
  'mi-clear': () => { state.modal.text = ''; render(); },
  'mi-file': async (el) => {
    const file = el.files?.[0];
    el.value = '';
    if (!file) return;
    if (file.size > 1_000_000) return toast('الملف كبير جداً', 'bad');
    const text = await file.text();
    state.modal.text = [state.modal.text, text].filter(Boolean).join('\n');
    state.modal.clientId = uid();
    render();
  },
  'mi-scan': async (el) => {
    const file = el.files?.[0];
    el.value = '';
    if (!file) return;
    const m = state.modal;
    m.scanning = true; render();
    try {
      const { data, mediaType } = await compress(file);
      const r = await post(urls(m.target).scan, { image: data, mediaType });
      if (state.modal !== m) return;
      if (!r.rows.length) toast('ما لقينا أصناف بالصورة — جرّب صورة أوضح أو الصق المنيو', 'bad');
      // صفحات المنيو المتعددة: كل صورة تُضاف لما قبلها
      m.text = [m.text, rowsToText(r.rows)].filter(Boolean).join('\n');
      m.clientId = uid();
    } catch (e) {
      fail(e);
    } finally {
      m.scanning = false; render();
    }
  },
  'mi-import': () => busy(async () => {
    const m = state.modal;
    const { parsed } = preview(m);
    if (!parsed.rows.length) throw new Error('لا أصناف للاستيراد');
    const r = await post(urls(m.target).imp, { clientId: m.clientId, rows: parsed.rows });
    state.modal = null;
    toast(`أُضيف ${r.itemsCreated} صنف${r.categoriesCreated ? ` و${r.categoriesCreated} قسم` : ''}${r.skipped.length ? ` · ${r.skipped.length} موجود مسبقاً` : ''}`, 'ok');
    // تحديث الصفحة الحالية (قائمة الأصناف) بالبيانات الجديدة
    if (m.target.kind === 'shop') window.dispatchEvent(new HashChangeEvent('hashchange'));
  }),
});

/** صورة المنيو: أطول ضلع 2000 بكسل (نص صغير كثير) JPEG */
async function compress(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => reject(Object.assign(new Error('img'), { code: 'INVALID_IMAGE' })); i.src = url; });
    const scale = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return { data: canvas.toDataURL('image/jpeg', 0.82).split(',')[1], mediaType: 'image/jpeg' };
  } finally {
    URL.revokeObjectURL(url);
  }
}
