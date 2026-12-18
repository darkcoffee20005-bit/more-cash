// لوحة الحلقة (2026-12-18، طلب المالك): حلقة على لوحة بترولية وكوب بالنص، بالمتابعة والربح والفروع.
// الألوان --hr-1..6 مفحوصة على خلفية اللوحة (#053233) للتجاور بهذا الترتيب؛ وكل جزء باسمه ونسبته بالقائمة، فاللون مو المعلومة الوحيدة.
import { esc, money } from '../../shared/format.js';
import { artUrl } from './item-art.js';

const CX = 170, CY = 132, R = 92;
const point = (turn, r) => { const t = (turn - 0.25) * 2 * Math.PI; return [CX + r * Math.cos(t), CY + r * Math.sin(t)]; };

/** أكبر `max` أجزاء، والباقي «غيرها» بلون محايد */
export function topParts(list, max = 5) {
  const rows = list.filter((x) => x.v > 0).sort((a, b) => b.v - a.v);
  if (rows.length <= max + 1) return rows.map((x, i) => ({ ...x, c: i + 1 }));
  return [...rows.slice(0, max).map((x, i) => ({ ...x, c: i + 1 })), { label: 'غيرها', v: rows.slice(max).reduce((a, x) => a + x.v, 0), c: 0 }];
}

/**
 * parts: [{label, v, c}] واللون c من 1 لـ6 (0 = محايد). base: المجموع اللي تنحسب منه النسب (الافتراضي مجموع الأجزاء).
 * label/value/note: الرقم الكبير فوق. caption: شنو تقيس الحلقة إذا غير الرقم الكبير. loss: الرقم خسارة.
 */
export function heroRing({ title, label, value, note = '', loss = false, parts, base = null, caption = '', art = 'latte', wide = false, empty = '' }) {
  const sum = parts.reduce((a, x) => a + x.v, 0);
  const pct = (v) => { const p = (v / (base || sum)) * 100; return p > 0 && p < 1 ? 'أقل من 1%' : `${Math.round(p)}%`; };
  const gap = parts.length > 1 ? 0.006 : 0;
  let at = 0;
  const arcs = []; const tags = [];
  for (const x of parts) {
    const share = x.v / sum; const from = at + gap / 2; const to = at + Math.max(share - gap / 2, gap / 2 + 0.002);
    const tip = `<title>${esc(x.label)}: ${money(x.v)} (${pct(x.v)})</title>`;
    if (share > 0.995) arcs.push(`<circle cx="${CX}" cy="${CY}" r="${R}" class="hr-arc" style="stroke:var(--hr-${x.c})">${tip}</circle>`);
    else { const [x1, y1] = point(from, R), [x2, y2] = point(to, R); arcs.push(`<path d="M${x1.toFixed(2)} ${y1.toFixed(2)}A${R} ${R} 0 ${to - from > 0.5 ? 1 : 0} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}" class="hr-arc" style="stroke:var(--hr-${x.c})">${tip}</path>`); }
    // النسبة يم الجزء نفسه للأجزاء الكبيرة؛ الصغيرة بالقائمة حتى ما تتراكب
    if (share >= 0.06 && parts.length > 1) { const [tx, ty] = point(at + share / 2, R + 29); tags.push(`<text x="${tx.toFixed(1)}" y="${(ty + 5).toFixed(1)}" text-anchor="middle" class="hr-tag">${pct(x.v)}</text>`); }
    at += share;
  }
  const src = artUrl(art);
  return `<section class="hero-ring${wide ? ' wide' : ''}" aria-label="${esc(title)}">
    <div class="hr-head"><span class="hr-pill">${esc(title)}</span>
      <div><span class="hr-label">${esc(label)}</span><b class="hr-value num ${loss ? 'is-loss' : ''}">${value}</b>${note ? `<span class="hr-note">${note}</span>` : ''}</div></div>
    ${sum > 0 ? `${caption ? `<p class="hr-cap">${esc(caption)}</p>` : ''}<div class="hr-plot">${src ? `<img src="${esc(src)}" alt="" width="320" height="320">` : ''}<svg viewBox="0 0 340 264" role="img" aria-label="${esc(parts.map((x) => `${x.label} ${pct(x.v)}`).join('، '))}">
      <circle cx="${CX}" cy="${CY}" r="${R}" class="hr-track"/>${arcs.join('')}${tags.join('')}</svg></div>
    <ul class="hr-list">${parts.map((x) => `<li><i style="background:var(--hr-${x.c})"></i><span>${esc(x.label)}</span><b class="num">${money(x.v)}</b><small class="num">${pct(x.v)}</small></li>`).join('')}</ul>`
    : `<p class="hr-empty">${esc(empty)}</p>`}
  </section>`;
}
