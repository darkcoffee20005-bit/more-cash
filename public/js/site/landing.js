// الموقع التعريفي (2026-12-17): صفحة واحدة بمشاهد ثلاثية الأبعاد. تُبنى مرة واحدة داخل Shadow DOM وتبقى حيّة
// (site.js يعيد ربطها بعد كل رسم)، والـ3D (scene.js + vendor/three) يُحمَّل ديناميكياً لزائر الموقع فقط.
import { esc } from '../../../shared/format.js';
import { FREE_LIST, PLUS_LIMITS, TRIAL_DAYS } from '../../../shared/plans.js';
import { icon } from '../icons.js';
import { siteCss } from './css.js';
import { AUDIENCE, FAQ, KINDS, MODULES, PAINS, PLAN_FEATURES, SHOTS, WHY } from './data.js';

const SCENE = () => '/js/site/scene.js';
const WA_HELLO = 'مرحباً، أريد أعرف أكثر عن مور كاش لمقهاي.';
const num = (n) => n.toLocaleString('en-US');
const still = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

const FACTS = [['بلمستين', 'من الصنف للطلب', 'أصناف بصورها، والحجم والإضافات بلمسة.', 1], ['0', 'فروقات بالحساب', 'الدرج والمخزون والتقارير تطابق بعضها.', 1], ['بلا إنترنت', 'البيع ما يوقف', 'تنحفظ على الجهاز وتنرسل وحدها لما يرجع الاتصال.', 1], [`${TRIAL_DAYS} يوم`, 'بكل الميزات', 'وبعدها البيع والإيصالات تبقى مجانية دائماً.', 1]];
const GROUPS = [['البيع والصالة', ['sale', 'table', 'list', 'bolt', 'cup', 'wifi']], ['المخزون والفلوس', ['box', 'cash', 'chart', 'print', 'layers', 'branch']], ['الفريق والزبائن', ['clock', 'wallet', 'shield', 'star', 'card', 'spark']]];
const PLUS = ['كل ما في «مور كاش الكامل»', 'رسائل أبو الكوفي: عرضك يوصل إشعار لتلفون الزبون بكوبون، هسه أو بوقت تحدده', 'المستشار الذكي: تسأله بالعراقي عن مبيعاتك وربحك ومخزونك، ويقترح خطة', `حتى ${PLUS_LIMITS.messages} رسالة و${PLUS_LIMITS.advisor} سؤال بالشهر`];
const plan = (c, n, f, amt, per, list, btn, link) => `<article class="plan ${c}"><h3>${n}</h3><p class="for">${f}</p><p class="amt">${amt}</p><p class="per">${per}</p><ul>${list.map((l) => `<li>${l}</li>`).join('')}</ul><a class="btn ${c ? '' : 'line'}" href="${link}">${btn}</a></article>`;
const KK = Object.keys(KINDS);
function plansHtml({ prices, href }, kind, bill) {
  const PRICE = prices(), y = bill === 'year', per = y ? 'د.ع سنوياً، بلا عقود' : 'د.ع شهرياً، بلا عقود';
  return plan('', 'مور كاش المجاني', 'لمقهى يبدأ', '0', 'د.ع، دائماً', FREE_LIST, 'جرّب مجاناً', href('signup'))
      + plan('hot', 'مور كاش الكامل', `${KINDS[kind]}، لكل فرع`, num(y ? PRICE.year : PRICE.month), per, PLAN_FEATURES[kind], 'احجز عرضك المجاني', href('book'))
      + plan('', 'مور كاش بلس', 'للي يريد يرجّع زبائنه', num(y ? PRICE.plusYear : PRICE.plusMonth), per, PLUS, 'احجز عرضك المجاني', href('book'));
}

/** الصفحة كنص HTML (تُرسم أيضاً بلا متصفح في tests/ui.test.mjs) */
export const page = ({ img, demo, href, prices }) => `<header class="nav" id="top"><div class="wrap">
  <a class="logo" href="#top" aria-label="مور كاش، الرئيسية"><svg viewBox="0 0 400 400" aria-hidden="true"><rect width="400" height="400" rx="112" fill="#b4c83d"/><path fill="#0b4a4a" fill-rule="evenodd" d="M120 80H280V240H160V320H40V280H120Z M160 120H240V200H160Z"/><rect x="320" y="280" width="40" height="40" fill="#fff"/></svg><span>مور كاش</span></a>
  <nav id="menu" aria-label="أقسام الموقع"><a href="#cup">حساب الكوب</a><a href="#platform">المنصة</a><a href="#screens">الشاشات</a><a href="#pricing">الأسعار</a><a href="#faq">الأسئلة</a><a class="only-menu" href="${href('login')}">تسجيل الدخول</a></nav>
  <a class="enter" href="${href('login')}">تسجيل الدخول</a>
  <a class="btn" href="${href('signup')}">ابدأ مجاناً</a>
  <button class="burger" id="burger" type="button" aria-label="القائمة" aria-expanded="false" aria-controls="menu"><i></i><i></i></button>
</div></header>

<main id="main">
<section class="hero"><div class="wrap">
  <div class="say">
    <p class="what">نظام كاشير وإدارة للمقاهي والمطاعم في العراق</p>
    <h1><span>تبيع كل يوم،</span> <b>وربحك الصافي</b> <span>يبين كل ليلة.</span></h1>
    <p class="lead">مو بس مبيعاتك: شكد بقى إلك بعد الكلفة والمصاريف والرواتب. يبيع حتى لو انقطع النت، بالعربي وبالدينار.</p>
    <form class="namer" id="namer">
      <label for="shop">اكتب اسم مقهاك وشوفه على الكوب</label>
      <div><input id="shop" name="shop" maxlength="18" autocomplete="off" placeholder="مثلاً: قهوة الدواسة"><button type="submit" aria-label="لفّ الكوب"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.4-5.7M20 3v4.5h-4.5"/></svg></button></div>
    </form>
    <div class="row"><a class="btn big" href="${href('signup')}">ابدأ مجاناً</a>${demo ? '<button class="btn line big" type="button" id="demo">ادخل المقهى التجريبي</button>' : `<a class="btn line big" href="${href('book')}">احجز عرضك المجاني</a>`}</div>
    <p class="fine">البيع والإيصالات مجانية دائماً. أول ${TRIAL_DAYS} يوم بكل الميزات، <strong>بلا بطاقة.</strong></p>
  </div>
  <div class="show">
    <div class="chips" id="chips" role="group" aria-label="اختار شاشة الآيباد"></div>
    <canvas id="c-hero" role="img" aria-label="مجسم ثلاثي الأبعاد: آيباد عليه شاشة مور كاش، وقدامه كوب لاتيه"></canvas>
    <p class="hint">اسحب المجسم ولفّه</p>
  </div>
</div></section>



<section class="facts"><div class="wrap" id="facts">${FACTS.map(([n, h, p, v]) => `<div class="fact"><div>${n}</div><h3>${h}</h3><p>${p}</p></div>`).join('')}</div>
  <p class="wrap trust" id="trust" hidden></p>
</section>
<section class="cost" id="cup"><div class="pin"><div class="wrap">
  <div class="bill">
    <h2>كوب لاتيه واحد، مفكّك</h2>
    <p class="lead" id="cost-say" aria-live="polite"></p>
    <div class="receipt" id="receipt"></div>
    <p class="fine">مثال: أسعار المواد والبيع من المقهى التجريبي، وكميات الوصفة تقريبية.</p>
  </div>
  <div class="cupbox"><canvas id="c-cost" role="img" aria-label="مجسم ثلاثي الأبعاد لكوب لاتيه ينفك إلى كوب وبن وحليب"></canvas></div>
</div></div></section>
<section class="pains"><div class="wrap two">
  <div><h2>دفتر وذاكرة، والفلوس تضيع بالنص</h2>
    <p class="lead">المقهى يشتغل كل يوم، بس الحسابات مبعثرة بين الدرج والدفتر وراس صاحب المحل.</p>
    <h3>الحل نظام واحد يربط كل شي</h3>
    <p>البيع يخصم المخزون، والرواتب تدخل المصروفات، والزبون يرجع بنقاطه وكوبونه ورصيده، وكل دينار يطلع بصافي الربح. بلا إدخال مرتين.</p></div>
  <div class="book"><ul id="pains">${PAINS.map((p) => `<li><span>${p}</span></li>`).join('')}</ul></div>
</div></section>

<section class="anat"><div class="wrap">
  <div class="top2"><div><h2>شاشة البيع، قطعة قطعة</h2><p class="sub"><b>ثمان</b> محطات من أول صنف لحد الدفع</p></div>
  <p class="lead">دوس على أي رقم وشوف شنو يسوي. اللقطة من البرنامج نفسه على الآيباد.</p></div>
  <div class="anat-grid"><div class="tilt"><div class="pad" id="anat-pad"><img src="${img('pos')}" width="1600" height="1199" alt="شاشة البيع في مور كاش" loading="lazy"></div></div>
  <div class="stop"><div class="bars" id="bars"></div><div class="zoom" id="zoom" aria-hidden="true"></div><h3 id="stop-t"></h3><p id="stop-d"></p><button class="btn line" id="tour" type="button">وقّف الجولة</button></div></div>
</div></section>

<section class="plat" id="platform"><div class="wrap">
  <div class="top2"><div><h2>كل شي متصل بنظام واحد</h2><p class="sub"><b>${MODULES.length}</b> وحدة تشتغل سوا</p></div>
  <p class="lead">من أول طلب لحد صرف الرواتب. البيع مجاني دائماً، والباقي بالاشتراك. افتح أي وحدة وشوف تفاصيلها.</p></div>
  <div class="cats" id="cats" role="group" aria-label="أقسام المنصة">${GROUPS.map(([t], i) => `<button type="button" aria-pressed="${!i}">${t}</button>`).join('')}</div>
  <div id="mods">${GROUPS.map(([t, ks], i) => `<div class="mods" aria-label="${t}"${i ? ' hidden' : ''}>${ks.map((k) => { const [ic, n, d, more] = MODULES.find((m) => m[0] === k); return `<details><summary>${icon(ic)}<span><b>${n}</b><small>${d}</small></span><i></i></summary><ul>${more.map((m) => `<li>${m}</li>`).join('')}</ul></details>`; }).join('')}</div>`).join('')}</div>
</div></section>

<section class="screens" id="screens"><div class="wrap top2"><div><h2>شاشات حقيقية، مو تصاميم</h2><p class="sub"><b>${SHOTS.length}</b> لقطة من مور كاش نفسه</p></div>
  <p class="lead">اسحب الشريط واختار الشاشة، تنفتح لك على الآيباد.</p></div>
  <div class="film" id="film" tabindex="0" role="group" aria-label="شريط الشاشات"></div>
  <div class="wrap viewer"><div class="tilt"><div class="pad" id="view-pad"><img id="view-img" src="${img('pos')}" width="1600" height="1199" alt="" loading="lazy"></div></div>
  <div class="view-say"><h3 id="view-t"></h3><p id="view-d"></p><div class="row"><button class="step" id="prev" type="button" aria-label="الشاشة السابقة"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg></button><button class="step" id="next" type="button" aria-label="الشاشة التالية"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg></button></div></div></div>
</section>

<section class="loyal" id="loyalty"><div class="wrap two">
  <div class="cardstage"><div class="cardbox" id="card" tabindex="0" role="button" aria-label="كارت الزبون، دوس حتى تقلبه"></div>
    <div class="tiers" id="tiers" role="group" aria-label="مستوى الكارت"></div><p class="hint">دوس الكارت حتى تنقلب وتشوف الأختام</p></div>
  <div><h2>منو گال لازم تختار بين النقاط والخصم والرصيد؟</h2><p class="lead">ويا مور كاش كلها تنجمع بفاتورة وحدة، بس اكتب رقم موبايل الزبون.</p><dl class="perks" id="perks"></dl></div>
</div></section>

<section class="aud"><div class="wrap"><h2>مصمم لكل أنواع المحلات</h2><div class="auds" id="auds"></div>
  <h2 class="why-h">ليش مور كاش؟</h2><dl class="why" id="why"></dl></div></section>

<section class="quotes" id="quotes" hidden><div class="wrap"><h2>اللي يشتغلون بمور كاش</h2><div></div></div></section>

<section class="price" id="pricing"><div class="wrap">
  <div class="top2"><div><h2>ابدأ مجاناً، واشترك لما تحتاج أكثر</h2><p class="sub"><b>${TRIAL_DAYS}</b> يوم أولى بكل الميزات</p></div>
  <div class="switches"><div class="seg" id="kind" role="group" aria-label="نوع المحل">${KK.map((k) => `<button type="button">${KINDS[k]}</button>`).join('')}</div><div class="seg" id="bill" role="group" aria-label="مدة الاشتراك"><button type="button">شهري</button><button type="button">سنوي</button></div></div></div>
  <div class="plans" id="plans">${plansHtml({ prices, href }, 'cafe', 'month')}</div>
  <p class="chain">عندك أكثر من 3 فروع؟ سعر خاص حسب عدد الفروع، مع تقرير مجمّع ومساعدة بالإعداد ونقل القائمة. <a data-wa="مرحباً، عندي أكثر من فرع وأريد سعر مور كاش للسلسلة.">تواصل واتساب</a></p>
</div></section>

<section class="faq" id="faq"><div class="wrap">
  <div class="top2"><div><h2>كل اللي تحتاج تعرفه قبل ما تبدي</h2><p class="sub"><b>${FAQ.length}</b> سؤال بجواب واضح</p></div>
  <div class="ask"><label for="q">دوّر على سؤالك</label><input id="q" type="search" placeholder="مثلاً: إنترنت، فروع، طابعة"></div></div>
  <div class="qa"><ul id="qs">${FAQ.map(([q]) => `<li><button type="button" aria-expanded="false">${q}</button></li>`).join('')}</ul><div class="ans" id="ans" aria-live="polite"></div></div>
</div></section>

<section class="final" id="start"><canvas id="c-beans" aria-hidden="true"></canvas><div class="wrap two">
  <h2>هسا تكدر تعرف شكد ربحت.</h2>
  <div><p class="lead">ابدأ مجاناً اليوم، أو احجز عرضك ونوريك مور كاش على مقهاك.</p><div class="row"><a class="btn big" href="${href('signup')}">ابدأ مجاناً</a><a class="btn line big" href="${href('book')}">احجز عرضك المجاني</a></div></div>
</div></section>
</main>

<footer class="foot"><div class="wrap"><span class="fname">مور كاش</span><span>كاشير وإدارة للمقاهي والمطاعم</span><a href="${href('login')}">تسجيل الدخول</a><a href="${href('signup')}">إنشاء حساب</a><a href="${href('book')}">احجز عرضك</a><a data-wa="مرحباً، أريد أعرف أكثر عن مور كاش لمقهاي.">واتساب</a><span>© ${new Date().getFullYear()} مور كاش</span></div></footer>
<a class="wa" data-wa="${WA_HELLO}" aria-label="تواصل واتساب">${icon('chat')}</a>`;

/** يبني الصفحة داخل host. ctx: {img, art, href, wa, prices, demo?} */
export function mountLanding(host, ctx) {
  const { img, art, wa, demo } = ctx;
  const app = document.getElementById('app');
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>${siteCss(img)}</style>${page(ctx)}`;
  const $ = (s) => root.querySelector(s), $$ = (s) => [...root.querySelectorAll(s)];
  const press = (box, i) => [...box.querySelectorAll('button')].forEach((b, j) => b.setAttribute('aria-pressed', i === j));
  const seen = (el, f, o = {}) => new IntersectionObserver((es, ob) => es.forEach((e) => { if (e.isIntersecting) { f(e.target); ob.disconnect(); } }), { root: app, threshold: 0.35, ...o }).observe(el);

  const links = () => {
    $$('[data-wa]').forEach((a) => { const l = wa(a.dataset.wa); a.hidden = !l; if (l) { a.href = l; a.target = '_blank'; a.rel = 'noopener'; } });
  };

  // ---- القائمة
  const nav = $('.nav'), burger = $('#burger');
  const menu = (v) => { nav.classList.toggle('open', v); burger.setAttribute('aria-expanded', v); };
  burger.onclick = () => menu(!nav.classList.contains('open'));
  $('#menu').onclick = () => menu(false);

  // ---- بطاقات المشهد الأول
  const CHIPS = [['pos', 'sale', 'البيع', 'الطلب بلمستين'], ['pager', 'bolt', 'البيجر', 'تلفون الزبون يرن'], ['profit', 'chart', 'الربح الصافي', 'بعد الكلفة والمصاريف'], ['inventory', 'box', 'المخزون', 'ينبهك قبل النفاد']];
  $('#chips').innerHTML = CHIPS.map(([, ic, t, d], i) => `<button type="button" aria-pressed="${!i}"><b>${icon(ic)}${t}</b><small>${d}</small></button>`).join('');

  // ---- الأرقام
  seen($('.book'), (e) => e.classList.add('seen'));

  // ---- حساب الكوب: الأرقام تنحسب هنا من سعر المادة × الكمية
  const SELL = 5000, BEAN = Math.round(18 * 29.626), MILK = Math.round(240 * 2.591), CUP = 200, LEFT = SELL - BEAN - MILK - CUP;
  const ROWS = [['سعر اللاتيه', '', SELL], ['الكوب والغطاء', '', -CUP], ['البن', '18 غ', -BEAN], ['الحليب', '240 مل', -MILK], ['بقى من الكوب', '', LEFT]];
  const SAY = ['هذا الكوب انباع. الكاشير سجّل السعر، بس شكد منه ربح؟ انزل وشوف.', 'أول شي الكوب نفسه. ينخصم من المخزون مع كل بيعة، وحده.', 'البن محسوب بالغرام من وصفة الصنف، وبسعر شرائك الحقيقي.', 'والحليب بالمليلتر. إذا غلى سعره عليك، كلفة الكوب تتغير وياه.', 'هذا ربح الكوب. وآخر اليوم تنطرح المصاريف والرواتب والنقص، ويطلع ربحك الصافي.'];
  $('#receipt').innerHTML = ROWS.map(([t, q, v], i) => `<div class="${i === 4 ? 'left' : ''}"><span>${t}${q ? ` <small>${q}</small>` : ''}</span><b dir="ltr">${v < 0 ? '−' : ''}${num(Math.abs(v))}</b></div>`).join('');
  const cost = $('.cost'); let stepNow = -1;
  const costP = () => { const r = cost.getBoundingClientRect(); return Math.min(1, Math.max(0, (72 - r.top) / (r.height - innerHeight + 72))); };
  const onScroll = () => {
    const p = costP(), s = p < 0.14 ? 0 : p < 0.36 ? 1 : p < 0.57 ? 2 : p < 0.8 ? 3 : 4;
    if (s === stepNow) return; stepNow = s; $('#cost-say').textContent = SAY[s];
    [...$('#receipt').children].forEach((d, i) => { d.classList.toggle('on', i <= s); d.classList.toggle('now', i === s && i < 4); });
  };
  app.addEventListener('scroll', () => { if (root.host.isConnected) onScroll(); }, { passive: true });

  // ---- تشريح شاشة البيع (الإحداثيات نسبة من اللقطة)
  const STOPS = [[38.8, 27.3, 'الأصناف بصورها', 'أشهر الأصناف تطلع بصور جاهزة حسب الاسم، أو ترفع صورك. لمسة وحدة تختار الصنف.'], [31, 15.6, 'الأقسام والبحث', 'قهوة ساخنة، باردة، شاي، حلويات. أو اكتب أول حرفين من الاسم.'], [4.9, 72.6, 'تنبيه «قليل»', 'الصنف يحذرك قبل ما يخلص، والخلصان يطلع «نفد» وما ينباع.'], [64, 31.4, 'أسطر الطلب', 'زيد ونقّص بلمسة، والحجم ونوع الحليب يبينون تحت كل صنف.'], [71.3, 16.1, 'الزبون على الطلب', 'اكتب رقم موبايله: نقاطه ورصيده وطلبه المعتاد قدامك.'], [55.1, 88, 'حفظ على طاولة', 'الطلب ينحفظ على طاولته، وتبقى التذكرة مفتوحة لحد الدفع.'], [64, 93.8, 'الدفع', 'نقد أو كي أو الاثنين بنفس الطلب، والباقي محسوب.'], [34, 3.5, 'حالة الاتصال', 'انقطع النت؟ البيع يستمر، وكل شي يتزامن وحده لما يرجع.']];
  const pad = $('#anat-pad'); let stop = 0, timer = 0, touring = !still;
  pad.insertAdjacentHTML('beforeend', STOPS.map(([x, y, t], i) => `<button type="button" class="pin-n" style="left:${x}%;top:${y}%" aria-label="${t}">${i + 1}</button>`).join(''));
  $('#bars').innerHTML = STOPS.map(() => '<i></i>').join('');
  const goStop = (i) => {
    stop = (i + STOPS.length) % STOPS.length; const [x, y, t, d] = STOPS[stop];
    press(pad, stop); $('#stop-t').textContent = t; $('#stop-d').textContent = d;
    const k = (v, z) => Math.min(100, Math.max(0, ((v * z - 50) / (z * 100 - 100)) * 100)), el = $('#zoom'), z = 3.3, vz = (el.clientWidth * z * 0.75) / (el.clientHeight || 190);
    el.style.backgroundPosition = `${k(x, z)}% ${k(y, vz)}%`;
    [...$('#bars').children].forEach((b, j) => { b.className = j < stop || (j === stop && !touring) ? 'done' : ''; if (j === stop && touring) { void b.offsetWidth; b.className = 'run'; } });
    clearTimeout(timer); if (touring) timer = setTimeout(() => { if (root.host.isConnected) goStop(stop + 1); }, 5000);
  };
  const tour = (v) => { touring = v; $('#tour').textContent = v ? 'وقّف الجولة' : 'شغّل الجولة'; goStop(stop); };
  pad.onclick = (e) => { const b = e.target.closest('.pin-n'); if (b) { stop = [...pad.querySelectorAll('.pin-n')].indexOf(b); tour(false); } };
  $('#tour').onclick = () => tour(!touring);
  goStop(0); if (still) tour(false); seen(pad, () => goStop(0));

  // ---- ميلان الأجهزة والكارت ويا الماوس
  const tilt = (el, ry, rx, k) => {
    const host = el.parentElement;
    host.addEventListener('pointermove', (e) => { if (e.pointerType !== 'mouse' || still) return; const r = host.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5; el.style.setProperty('--ry', `${ry * 0.3 + x * k}deg`); el.style.setProperty('--rx', `${rx * 0.3 - y * k}deg`); el.style.setProperty('--gx', `${50 + x * 90}%`); });
    host.addEventListener('pointerleave', () => { for (const p of ['--ry', '--rx', '--gx']) el.style.removeProperty(p); });
  };
  tilt(pad, -9, 5, 14); tilt($('#view-pad'), 9, 5, 14); tilt($('#card'), -16, 8, 34);

  // ---- المنصة: 18 وحدة بثلاث مجاميع
  $('#cats').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; const i = [...$('#cats').children].indexOf(b); press($('#cats'), i); [...$('#mods').children].forEach((g, j) => { g.hidden = j !== i; }); };


  // ---- شريط الشاشات
  const film = $('#film'), vp = $('#view-pad'); let shot = 0;
  film.innerHTML = SHOTS.map(([k, t], i) => `<button type="button" aria-pressed="${!i}"><img src="${img(k)}" width="1600" height="1199" alt="" loading="lazy"><span>${t}</span></button>`).join('');
  const view = (i, move = true) => {
    shot = (i + SHOTS.length) % SHOTS.length; const [k, , t, d] = SHOTS[shot]; press(film, shot);
    $('#view-t').textContent = t; $('#view-d').textContent = d;
    const im = $('#view-img'), set = () => { im.src = img(k); im.alt = t; };
    if (move && !still) { vp.classList.remove('turn'); void vp.offsetWidth; vp.classList.add('turn'); setTimeout(set, 340); } else set();
    if (move) { const b = film.children[shot], r = b.getBoundingClientRect(); film.scrollBy({ left: r.left + r.width / 2 - innerWidth / 2, behavior: still ? 'auto' : 'smooth' }); }
  };
  film.onclick = (e) => { const b = e.target.closest('button'); if (b) view([...film.children].indexOf(b)); };
  film.onkeydown = (e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); view(shot + (e.key === 'ArrowLeft' ? 1 : -1)); } };
  $('#prev').onclick = () => view(shot - 1); $('#next').onclick = () => view(shot + 1); view(0, false);

  // ---- كارت الزبون
  const TIERS = [['برونزي', '#7d4a28', '#c98a5b', '1,150'], ['فضي', '#5a6874', '#b3c0ca', '3,250'], ['ذهبي', '#7d5a10', '#d9ae45', '18,400'], ['ماسي', '#12506a', '#7cc4da', '42,000']];
  const cardEl = $('#card'); let flip = 0;
  const LOGO = '<svg viewBox="0 0 400 400" aria-hidden="true"><path fill="#fff" fill-rule="evenodd" d="M120 80H280V240H160V320H40V280H120Z M160 120H240V200H160Z"/><rect x="320" y="280" width="40" height="40" fill="#fff"/></svg>';
  cardEl.innerHTML = `<div class="face front"><div class="r"><span>مقهى مور</span>${LOGO}</div><div class="pts"><span id="pts"></span><small>نقطة</small></div><div class="r"><span>زينب حسن</span><span id="tname"></span></div></div>
  <div class="face rear"><p>كارت الأختام: كل 6 أكواب السابع مجاناً</p><div class="stamps">${[1, 2, 3, 4, 5, 6].map((i) => `<i class="${i < 5 ? 'in' : ''}" style="--t:${[-12, 8, -5, 14][i - 1] ?? 0}deg">${i < 5 ? icon('cup') : i}</i>`).join('')}<i class="free">مجاناً</i></div></div>`;
  $('#tiers').innerHTML = TIERS.map(([t]) => `<button type="button">${t}</button>`).join('');
  const tier = (i) => { const [t, a, b, p] = TIERS[i]; press($('#tiers'), i); cardEl.style.setProperty('--m1', a); cardEl.style.setProperty('--m2', b); $('#pts').textContent = p; $('#tname').textContent = t; };
  $('#tiers').onclick = (e) => { const b = e.target.closest('button'); if (b) { if (flip % 360) turn(); tier([...$('#tiers').children].indexOf(b)); } };
  const turn = () => { flip += 180; cardEl.style.setProperty('--flip', `${flip}deg`); };
  cardEl.onclick = turn; cardEl.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); turn(); } }; tier(2);
  const PERKS = [['نقاط ومستويات', 'الزبون يترقى وحده، وكل مستوى يزيد نقاطه أو ياخذ خصم'], ['بطاقة أختام', 'كل 6 أكواب السابع مجاناً، أو العدد اللي تختاره'], ['كوبونات برمز', 'بحدود وتاريخ انتهاء، ترسلها للغائبين بواتساب'], ['محفظة مدفوعة مسبقاً', 'يشحن نقداً ويدفع منها، والاسترجاع يرجع لها'], ['ملف يعرف ذوقه', 'طلبه المعتاد بلمسة، وحساسيته توصل للتحضير']];
  const dl = (a) => a.map(([t, d]) => `<div><dt>${t}</dt><dd>${d}</dd></div>`).join('');
  $('#perks').innerHTML = dl(PERKS); $('#why').innerHTML = dl(WHY.map(([, t, d]) => [t, d]));
  $('#auds').innerHTML = AUDIENCE.map(([, t, ps], i) => `<article><img src="${art(['latte', 'tea', 'icedlatte', 'croissant'][i])}" width="320" height="320" alt="" loading="lazy"><h3>${t}</h3><ul>${ps.map((p) => `<li>${p}</li>`).join('')}</ul></article>`).join('');

  // ---- الأسعار
  let kind = 'cafe', bill = 'month';
  const plans = () => {
    const y = bill === 'year'; press($('#kind'), KK.indexOf(kind)); press($('#bill'), y ? 1 : 0);
    $('#plans').innerHTML = plansHtml(ctx, kind, bill); links();
  };
  $('#kind').onclick = (e) => { const b = e.target.closest('button'); if (b) { kind = KK[[...$('#kind').children].indexOf(b)]; plans(); } };
  $('#bill').onclick = (e) => { const b = e.target.closest('button'); if (b) { bill = b === $('#bill').children[1] ? 'year' : 'month'; plans(); } }; plans();

  // ---- الأسئلة
  const qs = $('#qs'), ans = $('#ans'), narrow = matchMedia('(max-width:760px)'); let qi = 0;
  const ask = (i) => { qi = i; [...qs.children].forEach((li, j) => li.firstChild.setAttribute('aria-expanded', i === j)); ans.innerHTML = `<h3>${FAQ[i][0]}</h3><p>${FAQ[i][1]}</p>`; (narrow.matches ? qs.children[i] : $('.qa')).append(ans); };
  qs.onclick = (e) => { const b = e.target.closest('button'); if (b) ask([...qs.children].indexOf(b.parentElement)); }; narrow.onchange = () => ask(qi); ask(0);
  const norm = (s) => s.replace(/[إأآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[ً-ْ]/g, '');
  $('#q').oninput = (e) => {
    const t = norm(e.target.value.trim()), hit = FAQ.map((f, i) => (norm(f.join(' ')).includes(t) ? i : -1)).filter((i) => i >= 0);
    [...qs.children].forEach((li, i) => { li.hidden = hit.length > 0 && !hit.includes(i); });
    if (hit.length) ask(hit[0]); else { ans.innerHTML = '<h3>ما لقينا هالسؤال</h3><p>اسألنا بواتساب ونجاوبك: <a data-wa="مرحباً، عندي سؤال عن مور كاش.">افتح واتساب</a></p>'; links(); }
  };

  // ---- الـ3D: كل مشهد ينبني لما تقرب منه. إذا الجهاز ما يدعمه تظهر صورة
  const S = {}; let shop = '';
  const build = (sel, f) => seen($(sel), async (c) => {
    try { const m = await import(SCENE()); f(m, c); } catch (err) {
      console.error(err); if (sel !== '#c-beans') { const i = new Image(); i.src = img(sel === '#c-hero' ? 'hero3d' : 'pos'); i.alt = 'مور كاش'; c.replaceWith(i); }
    }
  }, { threshold: 0, rootMargin: '500px' });
  build('#c-hero', (m, c) => { S.hero = m.heroScene(c, 'pos', img); if (shop) S.hero.name(shop); });
  build('#c-cost', (m, c) => { S.cost = m.costScene(c, costP, num(LEFT)); if (shop) S.cost.name(shop); if (still) app.addEventListener('scroll', S.cost.kick, { passive: true }); });
  build('#c-beans', (m, c) => m.beansScene(c));
  $('#chips').onclick = (e) => { const b = e.target.closest('button'); if (b) { const i = [...$('#chips').children].indexOf(b); press($('#chips'), i); S.hero?.show(CHIPS[i][0]); } };
  $('#shop').oninput = (e) => { shop = e.target.value; S.hero?.name(shop); S.cost?.name(shop); };
  $('#namer').onsubmit = (e) => { e.preventDefault(); S.hero?.twirl(); };

  // روابط الأقسام: التمرير داخل #app (الهاش محجوز لصفحات البرنامج)
  const go = (id) => { const el = root.getElementById(id); if (id === 'top') app.scrollTo({ top: 0, behavior: still ? 'auto' : 'smooth' }); else el?.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' }); };
  root.addEventListener('click', (e) => { const a = e.target.closest('a[href^="#"]'); if (a && !a.getAttribute('href').startsWith('#/')) { e.preventDefault(); go(a.getAttribute('href').slice(1)); } });
  if (demo) $('#demo').onclick = demo;

  // ما يحرره المزوّد من لوحته (GET /api/site): الأسعار، واتساب، «يثقون بمور كاش»، والآراء. بلا بيانات لا يظهر القسم
  const sync = (info) => {
    const t = info?.trusted ?? [], v = info?.testimonials ?? [];
    $('#trust').hidden = !t.length; $('#trust').innerHTML = `يثقون بمور كاش ${t.map((x) => `<b>${esc(x.name)}</b> ${esc(x.city ?? '')}`).join(' ')}`;
    $('#quotes').hidden = !v.length; $('#quotes .wrap > div').innerHTML = v.map((x) => `<figure><blockquote>${esc(x.quote)}</blockquote><figcaption>${esc(x.name)}${x.shop ? `، ${esc(x.shop)}` : ''}</figcaption></figure>`).join('');
    plans(); links();
  };
  onScroll(); sync(null);
  return { sync, go };
}
