// قراءة منيو مقهى من نص ملصوق (من إكسل/جوجل شيت، CSV، أو منيو مكتوب سطراً سطراً) إلى أسطر موحّدة،
// ثم تجميعها أصنافاً بأحجامها. يعمل في المتصفح (معاينة قبل الاستيراد) وفي الخادم (التحقق والاستيراد).
//
// الصيغ المقبولة:
//   أعمدة (Tab أو فاصلة أو ;): [التصنيف] الصنف [الحجم] السعر [التكلفة] — مع سطر عناوين اختياري يحدد الترتيب
//   نص حر:  سطر بلا رقم = اسم تصنيف، و«لاتيه 4000» أو «لاتيه - كبير 4,500» أو «لاتيه 3000 / 4000 / 5000» (صغير/وسط/كبير)
// الأسعار المكتوبة بالآلاف («4» أو «3.5» أو «4 الف») تُحوَّل إلى دنانير.

export const MAX_MENU_ROWS = 400;
const SIZES3 = ['صغير', 'وسط', 'كبير'];
const SIZES2 = ['صغير', 'كبير'];

const HEAD = {
  category: /^(التصنيف|تصنيف|القسم|قسم|الفئة|category|section|group)$/i,
  name: /^(الصنف|صنف|الاسم|اسم|المنتج|item|name|product)$/i,
  size: /^(الحجم|حجم|size|variant)$/i,
  price: /^(السعر|سعر|price|سعر البيع)$/i,
  cost: /^(التكلفة|تكلفة|الكلفة|cost)$/i,
};

/** أرقام عربية/فارسية → لاتينية، وفواصل عربية → لاتينية */
export function latinDigits(s) {
  return String(s ?? '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
    .replace(/٬/g, ',').replace(/٫/g, '.');
}

/** «3,500» → 3500، «3.500» → 3500، «3.5» → 3.5 (بالآلاف لاحقاً)، «4 الف» → 4000 */
export function parsePrice(raw) {
  let s = latinDigits(raw).trim();
  const k = /(الف|ألف|آلاف|k)\s*$/i.test(s);
  s = s.replace(/(د\.?\s*ع\.?|دينار|iqd|الف|ألف|آلاف|k)/gi, '').trim();
  if (!/^\d[\d,.\s]*$/.test(s)) return null;
  s = s.replace(/\s/g, '');
  if (/^\d{1,3}([.,]\d{3})+$/.test(s)) s = s.replace(/[.,]/g, ''); // فاصل آلاف
  else s = s.replace(/,/g, '.');
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) return null;
  return k ? n * 1000 : n;
}

const clean = (s) => String(s ?? '').replace(/[‎‏‪-‮]/g, '').replace(/\s+/g, ' ').trim();
const cut = (s, n) => clean(s).slice(0, n);

function splitCells(line) {
  if (line.includes('\t')) return line.split('\t');
  if (line.includes(';')) return line.split(';');
  // CSV بسيط مع علامات اقتباس
  const out = []; let cur = ''; let q = false;
  for (const ch of line) {
    if (ch === '"') q = !q;
    else if (ch === ',' && !q) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out;
}

/**
 * @returns {{ rows: {category:string|null,name:string,size:string,price:number,cost:number|null}[], skipped: number[], thousands: boolean }}
 * skipped = أرقام الأسطر التي لم تُفهم (تبدأ من 1)
 */
export function parseMenuText(text) {
  const lines = latinDigits(text).replace(/\r/g, '').split('\n');
  const rows = []; const skipped = [];
  let category = null;
  let cols = null; // ترتيب الأعمدة من سطر العناوين
  lines.forEach((rawLine, idx) => {
    const line = rawLine.replace(/^﻿/, '');
    if (!clean(line)) return;
    // فاصلة بين أرقام («3,500») فاصل آلاف وليست عموداً
    const csv = line.includes(',') && !/\d,\d{3}\b/.test(line.replace(/"[^"]*"/g, ''));
    const tabular = line.includes('\t') || line.includes(';') || csv;
    if (tabular) {
      const cells = splitCells(line).map(clean);
      if (!cols && cells.some((c) => HEAD.price.test(c)) && cells.some((c) => HEAD.name.test(c))) {
        cols = {};
        cells.forEach((c, i) => { for (const [k, re] of Object.entries(HEAD)) if (re.test(c)) cols[k] = i; });
        return;
      }
      const filled = cells.filter(Boolean);
      const map = cols ?? (() => {
        // بلا عناوين: السعر أول خانة رقمية من اليمين في ترتيب الكتابة، وما قبلها تصنيف/صنف/حجم حسب العدد
        const n = filled.length;
        return n <= 2 ? { name: 0, price: 1 } : n === 3 ? { category: 0, name: 1, price: 2 } : n === 4 ? { category: 0, name: 1, size: 2, price: 3 } : { category: 0, name: 1, size: 2, price: 3, cost: 4 };
      })();
      const src = cols ? cells : filled;
      const price = parsePrice(src[map.price]);
      const name = cut(src[map.name], 50);
      if (!name || price === null) {
        // سطر فيه اسم فقط = عنوان تصنيف
        if (filled.length === 1 && parsePrice(filled[0]) === null) { category = cut(filled[0], 40); return; }
        skipped.push(idx + 1); return;
      }
      const cat = map.category !== undefined ? cut(src[map.category], 40) : '';
      if (cat) category = cat;
      const cost = map.cost !== undefined ? parsePrice(src[map.cost]) : null;
      rows.push({ category: cat || category, name, size: map.size !== undefined ? cut(src[map.size], 30) : '', price, cost });
      return;
    }
    // نص حر
    const s = clean(line).replace(/^[-•*·▪●◦]+\s*/, '');
    const m = /^(.*?[^\d\s.,/:\-–—…])\s*[:.\-–—…]*\s*((?:\d[\d,.]*\s*(?:الف|ألف|k)?\s*(?:د\.?\s*ع\.?|دينار|iqd)?\s*[/|\\-]?\s*){1,3})$/i.exec(s);
    if (!m) {
      if (!/\d/.test(s) && s.length <= 40) { category = s.replace(/[:：]\s*$/, ''); return; }
      skipped.push(idx + 1); return;
    }
    const prices = m[2].split(/[/|\\]|\s+-\s+|\s{1,}(?=\d)/).map(parsePrice).filter((p) => p !== null);
    if (!prices.length) { skipped.push(idx + 1); return; }
    let [name, size = ''] = m[1].split(/\s+[-–—/|]\s+/);
    name = cut(name, 50); size = cut(size, 30);
    if (!name) { skipped.push(idx + 1); return; }
    if (prices.length === 1) rows.push({ category, name, size, price: prices[0], cost: null });
    else {
      const names = prices.length === 2 ? SIZES2 : SIZES3;
      prices.forEach((p, i) => rows.push({ category, name, size: names[i], price: p, cost: null }));
    }
  });
  // كل الأسعار أقل من 1000 = مكتوبة بالآلاف (منيو «4» تعني 4,000)
  const thousands = rows.length > 0 && rows.every((r) => r.price < 1000);
  for (const r of rows) {
    if (thousands) { r.price *= 1000; if (r.cost !== null) r.cost *= 1000; }
    r.price = Math.round(r.price);
    if (r.cost !== null) r.cost = Math.round(r.cost);
  }
  return { rows: rows.slice(0, MAX_MENU_ROWS), skipped, thousands };
}

/** تجميع الأسطر أصنافاً: نفس الاسم (ونفس التصنيف) = صنف واحد بأحجامه */
export function groupMenu(rows) {
  const items = new Map();
  for (const r of rows) {
    const key = `${(r.category ?? '').toLowerCase()}|${r.name.toLowerCase()}`;
    let it = items.get(key);
    if (!it) { it = { category: r.category || null, name: r.name, variants: [] }; items.set(key, it); }
    const size = r.size || '';
    if (it.variants.some((v) => v.name === size)) continue; // حجم مكرر: الأول يبقى
    it.variants.push({ name: size, price: r.price, cost: r.cost ?? null });
  }
  for (const it of items.values()) {
    // صنف بأكثر من حجم: الحجم بلا اسم يُسمّى «عادي»
    if (it.variants.length > 1) it.variants.forEach((v) => { if (!v.name) v.name = 'عادي'; });
  }
  return [...items.values()];
}
