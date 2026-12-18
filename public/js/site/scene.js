// مشاهد الـ3D: (1) الآيباد والكوب بأول الصفحة، (2) كوب اللاتيه اللي ينفك لكلفته، (3) حبات البن بالختام.
// كل المجسمات مبنية بالكود (بلا ملفات موديل)، وما ينرسم إلا المشهد الظاهر على الشاشة.
import * as T from '../vendor/three.module.min.js';

const MEEM = new Path2D('M120 80H280V240H160V320H40V280H120Z M160 120H240V200H160Z');
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));

// ------------------------------------------------------------ أدوات
function stage(canvas, fov = 30) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(fov, 1, 0.1, 100);
  // استوديو إضاءة بسيط: صناديق مضيئة تنعكس على السيراميك والمعدن
  const room = new T.Scene();
  room.background = new T.Color('#0a1917');
  const lamp = (c, i, x, y, z, w, h) => {
    const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ color: new T.Color(c).multiplyScalar(i), side: T.DoubleSide }));
    m.position.set(x, y, z); m.lookAt(0, 0, 0); room.add(m);
  };
  lamp('#fff3df', 9, -5, 6, 5, 5, 4);
  lamp('#d8e86a', 4, 7, 2, 2, 2, 7);
  lamp('#5fd0c4', 3, -7, 0, -3, 3, 6);
  lamp('#ffffff', 5, 1, 8, -4, 8, 2);
  const pm = new T.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(room, 0.03).texture;
  pm.dispose();
  const key = new T.DirectionalLight('#fff0dc', 2.2); key.position.set(-4, 7, 6); scene.add(key);
  const rim = new T.DirectionalLight('#c9dd55', 1.6); rim.position.set(6, 3, -4); scene.add(rim);
  return { renderer, scene, camera };
}

/** حلقة رسم تشتغل فقط والمشهد ظاهر */
function loop(canvas, resize, draw, renderer) {
  const least = Math.min(devicePixelRatio || 1, 1.5); // أقل دقة: تحتها يصير المجسم مغوّش
  let on = false, raf = 0, last = 0, slow = 0, n = 0, warm = 0, half = false, odd = false, skipped = 0;
  const tick = (now) => {
    raf = 0; if (!on) return;
    const gap = (now - last) / 1000 || 0.016, dt = Math.min(0.05, gap + skipped); skipped = 0; last = now;
    // جهاز ضعيف فعلاً (أقل من ~22 رسمة بالثانية): ننزل الدقة لحد `least` وبعدها نرسم رسمة وننطي رسمة. وضع توفير الطاقة (30 رسمة) مو بطء، وأول ثواني التحميل ما تنحسب
    if (warm < 60) warm += 1;
    else {
      n += 1; if (gap > 0.045) slow += 1;
      if (n === 60) {
        const pr = renderer.getPixelRatio();
        if (slow > 40) { if (pr > least) { renderer.setPixelRatio(Math.max(least, pr * 0.85)); resize(canvas.clientWidth, canvas.clientHeight); } else half = true; }
        n = slow = 0;
      }
    }
    if (half && (odd = !odd)) { skipped = dt; raf = requestAnimationFrame(tick); return; }
    draw(dt, now / 1000);
    if (!still) raf = requestAnimationFrame(tick);
  };
  const kick = () => { if (on && !raf) raf = requestAnimationFrame(tick); };
  new ResizeObserver(() => { resize(canvas.clientWidth || 1, canvas.clientHeight || 1); kick(); }).observe(canvas);
  new IntersectionObserver(([e]) => { on = e.isIntersecting; last = performance.now(); kick(); }, { root: document.getElementById('app'), rootMargin: '80px' }).observe(canvas);
  return kick;
}

const phys = (color, o = {}) => new T.MeshPhysicalMaterial({ color, roughness: 0.35, ...o });
const lathe = (pts, mat, seg = 72) => new T.Mesh(new T.LatheGeometry(pts.map(([x, y]) => new T.Vector2(x, y)), seg), mat);

function rounded(w, h, r) {
  const s = new T.Shape(), x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.absarc(x + w - r, y + r, r, -Math.PI / 2, 0);
  s.lineTo(x + w, y + h - r); s.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2);
  s.lineTo(x + r, y + h); s.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
  s.lineTo(x, y + r); s.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5);
  return s;
}
function canvasTex(w, h, paint) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8;
  t.paint = (...a) => { const g = c.getContext('2d'); g.clearRect(0, 0, w, h); paint(g, w, h, ...a); t.needsUpdate = true; };
  return t;
}
function meem(g, x, y, size, color, dot) {
  g.save(); g.translate(x - size / 2, y - size / 2); g.scale(size / 400, size / 400);
  g.fillStyle = color; g.fill(MEEM, 'evenodd');
  if (dot) { g.fillStyle = dot; g.fillRect(320, 280, 40, 40); }
  g.restore();
}

/** ملصق الكوب: الميم الكوفية واسم المقهى اللي يكتبه الزائر */
const label = (ink, dot) => canvasTex(1024, 512, (g, w, h, name) => {
  const text = (name || 'مور كاش').trim().slice(0, 18);
  meem(g, w / 2, 175, 290, ink, dot);
  g.fillStyle = ink; g.textAlign = 'center'; g.textBaseline = 'middle'; g.direction = 'rtl';
  let size = 118; do { g.font = `700 ${size}px "Reem Kufi", "Readex Pro", sans-serif`; size -= 6; } while (g.measureText(text).width > 760 && size > 40);
  g.fillText(text, w / 2, 415);
});

function latteTop() {
  const t = canvasTex(512, 512, (g, w) => {
    const r = g.createRadialGradient(w / 2, w / 2, 40, w / 2, w / 2, w / 2);
    r.addColorStop(0, '#c98a4d'); r.addColorStop(0.72, '#a9662f'); r.addColorStop(0.93, '#6b3716'); r.addColorStop(1, '#4a240d');
    g.fillStyle = r; g.fillRect(0, 0, w, w);
    g.strokeStyle = 'rgba(247,228,198,.5)'; g.lineWidth = 10;
    for (const q of [205, 183]) { g.beginPath(); g.arc(w / 2, w / 2, q, 0.5, 5.6); g.stroke(); }
    g.shadowColor = '#f7e4c6'; g.shadowBlur = 14;
    meem(g, w / 2 + 12, w / 2 + 4, 300, '#f9ead2', '#f9ead2');
  });
  t.paint(); return t;
}

function beanGeometry(seg = 28) {
  const g = new T.SphereGeometry(1, seg, Math.round(seg * 0.75)), p = g.attributes.position, col = [];
  const a = new T.Color('#6d3c1c'), b = new T.Color('#1d0d06'), c = new T.Color();
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const cut = y > 0 ? Math.exp(-(((z - 0.09 * Math.sin(x * 3.1)) / 0.1) ** 2)) * ease(1, 0.8, Math.abs(x)) : 0;
    y = y > 0 ? y * 0.42 - cut * 0.2 : y * 0.62;
    p.setXYZ(i, x, y, z * 0.7); c.copy(a).lerp(b, cut); col.push(c.r, c.g, c.b);
  }
  g.setAttribute('color', new T.Float32BufferAttribute(col, 3)); g.computeVertexNormals(); return g;
}
const beanMat = () => phys('#ffffff', { vertexColors: true, roughness: 0.38, clearcoat: 0.5, clearcoatRoughness: 0.35 });

/** سحب بالماوس أو الإصبع مع قصور ذاتي */
function dragger(el, onMove) {
  const s = { vel: 0, rot: 0, px: 0, py: 0, held: false };
  let x0 = 0;
  el.addEventListener('pointerdown', (e) => { s.held = true; x0 = e.clientX; el.setPointerCapture(e.pointerId); });
  el.addEventListener('pointermove', (e) => { if (!s.held) return; const d = (e.clientX - x0) * 0.009; x0 = e.clientX; s.rot += d; s.vel = d * 55; onMove?.(); });
  for (const t of ['pointerup', 'pointercancel']) el.addEventListener(t, () => { s.held = false; });
  addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') { s.px = (e.clientX / innerWidth) * 2 - 1; s.py = (e.clientY / innerHeight) * 2 - 1; } }, { passive: true });
  return s;
}

// ------------------------------------------------------------ 1) المشهد الأول
export function heroScene(canvas, first, img) {
  const { renderer, scene, camera } = stage(canvas, 28);
  const world = new T.Group(); scene.add(world);

  // المنضدة
  const table = lathe([[0, 0], [2.95, 0], [3.05, -0.05], [3.08, -0.14], [3, -0.24], [2.6, -0.3], [0, -0.3]], phys('#0c3f41', { roughness: 0.28, clearcoat: 0.8, clearcoatRoughness: 0.2 }), 96);
  const ring = new T.Mesh(new T.TorusGeometry(3.075, 0.022, 10, 120), new T.MeshBasicMaterial({ color: '#b4c83d' }));
  ring.rotation.x = Math.PI / 2; ring.position.y = -0.1;
  const shade = (w, d, x, z, o = 0.6) => {
    const t = canvasTex(128, 128, (g) => { const r = g.createRadialGradient(64, 64, 6, 64, 64, 64); r.addColorStop(0, `rgba(0,10,10,${o})`); r.addColorStop(1, 'rgba(0,10,10,0)'); g.fillStyle = r; g.fillRect(0, 0, 128, 128); });
    t.paint(); const m = new T.Mesh(new T.PlaneGeometry(w, d), new T.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false }));
    m.rotation.x = -Math.PI / 2; m.position.set(x, 0.006, z); world.add(m);
  };
  world.add(table, ring); shade(5, 2, 0.1, -0.35, 0.75); shade(2.6, 2.4, 1.55, 1.25);

  // الآيباد
  const pad = new T.Group(), W = 4.1, H = 3.07;
  const body = new T.Mesh(new T.ExtrudeGeometry(rounded(W + 0.2, H + 0.2, 0.2), { depth: 0.07, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 4, curveSegments: 18 }), phys('#1a2423', { metalness: 0.9, roughness: 0.28 }));
  body.position.z = -0.1;
  const sg = new T.ShapeGeometry(rounded(W, H, 0.11), 18), uv = sg.attributes.uv, ps = sg.attributes.position;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, ps.getX(i) / W + 0.5, ps.getY(i) / H + 0.5);
  const screenMat = new T.MeshBasicMaterial({ color: '#ffffff', toneMapped: false });
  // كتابة الشاشة أوضح: نختار نسخة أدق من الصورة المصغّرة
  screenMat.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', '#ifdef USE_MAP\n  diffuseColor *= texture2D(map, vMapUv, -0.8);\n#endif'); };
  const screen = new T.Mesh(sg, screenMat); screen.position.z = 0.008;
  const backTex = canvasTex(512, 512, (g) => meem(g, 256, 256, 400, '#b4c83d', '#ffffff')); backTex.paint();
  const back = new T.Mesh(new T.PlaneGeometry(1.1, 1.1), new T.MeshBasicMaterial({ map: backTex, transparent: true }));
  back.rotation.y = Math.PI; back.position.z = -0.135;
  pad.add(body, screen, back); pad.position.set(-0.25, 1.75, -0.35); pad.rotation.x = -0.13; world.add(pad);
  const stand = new T.Mesh(new T.BoxGeometry(1.5, 0.08, 0.95), phys('#a8b83a', { metalness: 0.5, roughness: 0.3 }));
  stand.position.set(-0.25, 0.05, -0.4); world.add(stand);

  const cache = new Map(), loader = new T.TextureLoader();
  const tex = (n) => { if (!cache.has(n)) cache.set(n, loader.loadAsync(img(n)).then((t) => { t.colorSpace = T.SRGBColorSpace; t.anisotropy = renderer.capabilities.getMaxAnisotropy(); return t; })); return cache.get(n); };

  // الكوب والصحن
  const china = phys('#f4f1e8', { roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.08 });
  const cup = new T.Group();
  cup.add(lathe([[0, 0.06], [0.36, 0.06], [0.4, 0], [0.45, 0.02], [0.47, 0.1], [0.62, 0.28], [0.75, 0.58], [0.82, 0.98], [0.84, 1.06], [0.815, 1.09], [0.785, 1.06], [0.76, 0.95], [0.69, 0.6], [0.55, 0.3], [0, 0.16]], china));
  const handle = new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3([[0.76, 0.9, 0], [1.02, 0.94, 0], [1.2, 0.76, 0], [1.12, 0.48, 0], [0.9, 0.36, 0], [0.66, 0.36, 0]].map((p) => new T.Vector3(...p))), 48, 0.066, 14), china);
  const coffee = new T.Mesh(new T.CircleGeometry(0.772, 64), phys('#ffffff', { map: latteTop(), roughness: 0.3 }));
  coffee.rotation.x = -Math.PI / 2; coffee.position.y = 0.985;
  const tag = label('#0b4a4a', '#b4c83d'); let shop = ''; tag.paint(shop);
  const decal = new T.Mesh(new T.CylinderGeometry(0.832, 0.705, 0.56, 48, 1, true, -0.72, 1.44), phys('#ffffff', { map: tag, transparent: true, roughness: 0.25, polygonOffset: true, polygonOffsetFactor: -2 }));
  decal.position.y = 0.7;
  const saucer = lathe([[0, 0], [0.55, 0], [0.62, 0.03], [1.12, 0.13], [1.2, 0.17], [1.17, 0.2], [0.62, 0.09], [0, 0.07]], china);
  handle.rotation.y = -0.5; cup.add(handle, coffee, decal);
  const set = new T.Group(); cup.position.y = 0.07; set.add(saucer, cup); set.position.set(1.5, 0, 1.3); world.add(set);

  // البخار
  const steam = new T.Mesh(new T.PlaneGeometry(1.25, 2.1), new T.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { t: { value: 0 } },
    vertexShader: 'varying vec2 u;void main(){u=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `varying vec2 u;uniform float t;
      float h(vec2 p){return fract(sin(dot(p,vec2(27.1,61.7)))*4375.5);}
      float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
      void main(){vec2 p=u;p.x+=(n(vec2(u.y*2.4-t*.5,t*.14))-.5)*.5*u.y;
      float w=n(vec2(p.x*7.,p.y*2.2-t*.75))*n(vec2(p.x*4.+3.,p.y*1.6-t*.5));
      float m=smoothstep(.0,.36,p.x)*smoothstep(1.,.64,p.x)*smoothstep(0.,.14,u.y)*smoothstep(1.,.3,u.y);
      gl_FragColor=vec4(.96,.97,.93,w*m*.75);}`,
  }));
  steam.position.set(1.5, 2.1, 1.3); world.add(steam);

  // حبات بن: على المنضدة وطايفة
  const bg = beanGeometry(), bm = beanMat(), floaters = [];
  [[-1.5, 0.1, 1.75, 0.15], [-1.15, 0.09, 2.05, 0.13], [-1.75, 0.09, 1.35, 0.13], [0.25, 0.09, 2.35, 0.14], [-0.2, 0.09, 1.9, 0.12], [2.55, 0.09, 0.2, 0.13]].forEach(([x, y, z, s], i) => {
    const b = new T.Mesh(bg, bm); b.position.set(x, y, z); b.scale.setScalar(s); b.rotation.set(0.15 * i, i * 1.7, 0.1 * i); world.add(b);
  });
  [[-2.75, 2.6, 0.6, 0.2], [2.65, 2.75, -0.3, 0.17], [-2.4, 0.95, 1.4, 0.15], [2.75, 1.5, 0.3, 0.14], [0.6, 3.75, -0.2, 0.15]].forEach(([x, y, z, s], i) => {
    const b = new T.Mesh(bg, bm); b.position.set(x, y, z); b.scale.setScalar(s); b.userData = { y, i }; world.add(b); floaters.push(b);
  });

  world.rotation.y = 0.2;
  const drag = dragger(canvas, () => kick());
  let spin = 0, flip = null, cupSpin = 0, cupNow = 0;

  const kick = loop(canvas, (w, h) => {
    renderer.setSize(w, h, false); camera.aspect = w / h;
    const d = Math.max(11.7, 13.4 / camera.aspect);
    camera.position.set(0, 3.5, d); camera.lookAt(0, 1.6, 0); camera.updateProjectionMatrix();
  }, (dt, t) => {
    if (!drag.held) { drag.rot += drag.vel * dt; drag.vel = damp(drag.vel, 0, 3.5, dt); drag.rot = damp(drag.rot, Math.round(drag.rot / (Math.PI * 2)) * Math.PI * 2, Math.abs(drag.vel) < 0.4 ? 1.3 : 0, dt); }
    world.rotation.y = damp(world.rotation.y, 0.2 + drag.rot + (still ? 0 : drag.px * 0.16 + Math.sin(t * 0.45) * 0.05), drag.held ? 30 : 7, dt || 1);
    world.rotation.x = damp(world.rotation.x, still ? 0 : drag.py * 0.05, 5, dt);
    if (still) { world.rotation.y = 0.2 + drag.rot; }
    if (flip) {
      spin = Math.min(1, spin + (still ? 1 : dt / 0.85));
      const q = ease(0, 1, spin); pad.rotation.y = q * Math.PI * 2;
      if (q > 0.5 && flip.t) { screenMat.map = flip.t; screenMat.needsUpdate = true; flip.t = null; }
      if (spin >= 1) { pad.rotation.y = 0; flip = null; }
    }
    pad.position.y = 1.75 + (still ? 0 : Math.sin(t * 1.1) * 0.025);
    cupNow = still ? cupSpin : damp(cupNow, cupSpin, 4, dt); cup.rotation.y = -0.24 + cupNow;
    steam.material.uniforms.t.value = t; steam.rotation.y = -world.rotation.y;
    if (!screenMat.map) return; // لحد ما توصل الشاشة تبقى الصورة الثابتة
    if (!canvas.dataset.ready) canvas.dataset.ready = '1';
    for (const b of floaters) { const { y, i } = b.userData; b.position.y = y + Math.sin(t * 0.8 + i * 2) * 0.12; b.rotation.set(t * 0.3 + i, t * 0.23 + i * 2, i); }
    renderer.render(scene, camera);
  }, renderer);

  tex(first).then((t) => { screenMat.map = t; screenMat.needsUpdate = true; kick(); });
  document.fonts?.load('700 90px "Reem Kufi"', 'مور كاش').then(() => { tag.paint(shop); kick(); });
  return {
    show: (n) => tex(n).then((t) => { flip = { t }; spin = 0; kick(); }),
    name: (n) => { shop = n; tag.paint(n); kick(); },
    twirl: () => { cupSpin += Math.PI * 2; kick(); },
  };
}

// ------------------------------------------------------------ 2) الكوب المفكك
export function costScene(canvas, getP, left) {
  const { renderer, scene, camera } = stage(canvas, 26);
  const world = new T.Group(); scene.add(world);
  const R = (y) => 0.72 + (y / 2.5) * 0.3; // نصف قطر الكوب حسب الارتفاع
  const part = {};
  const add = (k, ...m) => { const g = new T.Group(); g.add(...m); part[k] = g; world.add(g); return g; };
  const slab = (y0, y1, mat, top) => {
    const o = 0.045, m = [lathe([[0, y0], [R(y0) - o - 0.03, y0], [R(y0) - o, y0 + 0.03], [R(y1) - o, y1 - 0.03], [R(y1) - o - 0.03, y1], [0, y1]], mat)];
    if (top) { const c = new T.Mesh(new T.CircleGeometry(R(y1) - o - 0.03, 64), top); c.rotation.x = -Math.PI / 2; c.position.y = y1 + 0.004; m.push(c); }
    return m;
  };
  const paper = phys('#0d5557', { roughness: 0.5, clearcoat: 0.25, side: T.DoubleSide });
  const tag = label('#d3e45c', '#ffffff'); let shop = ''; tag.paint(shop);
  const decal = new T.Mesh(new T.CylinderGeometry(R(1.95) + 0.008, R(0.65) + 0.008, 1.3, 64, 1, true, -1.15, 2.3), phys('#ffffff', { map: tag, transparent: true, roughness: 0.5 }));
  decal.position.y = 1.3;
  const lip = new T.Mesh(new T.TorusGeometry(R(2.5), 0.035, 12, 80), paper); lip.rotation.x = Math.PI / 2; lip.position.y = 2.5;
  add('cup', lathe([[0, 0.1], [0.66, 0.1], [0.7, 0], [0.73, 0], [R(2.5), 2.5]], paper), decal, lip);
  add('shot', ...slab(0.16, 0.62, phys('#3b1a0b', { roughness: 0.18, clearcoat: 1 }), phys('#a5622c', { roughness: 0.35 })));
  add('milk', ...slab(0.62, 1.95, phys('#fff0dc', { roughness: 0.24, clearcoat: 0.7 })));
  add('foam', ...slab(1.95, 2.3, phys('#fbf3e6', { roughness: 0.6 }), phys('#ffffff', { map: latteTop(), roughness: 0.4 })));
  const lidM = phys('#b4c83d', { roughness: 0.32, clearcoat: 0.6 });
  const hole = new T.Mesh(new T.CapsuleGeometry(0.045, 0.14, 4, 12), phys('#23300a')); hole.rotation.z = Math.PI / 2; hole.scale.z = 0.8; hole.position.set(0, 2.775, 0.66);
  add('lid', lathe([[1.09, 2.43], [1.1, 2.5], [1.07, 2.57], [0.97, 2.6], [0.9, 2.79], [0.84, 2.8], [0.8, 2.71], [0, 2.7]], lidM), hole);
  const N = 26, beans = new T.InstancedMesh(beanGeometry(22), beanMat(), N); beans.frustumCulled = false; world.add(beans);
  // اللي يبقى من الكوب: قطعة ذهبية عليها المبلغ
  const face = canvasTex(512, 512, (g) => {
    g.fillStyle = '#e9bd55'; g.fillRect(0, 0, 512, 512); g.strokeStyle = '#a97a1d'; g.lineWidth = 12; g.beginPath(); g.arc(256, 256, 214, 0, 7); g.stroke();
    g.fillStyle = '#4a3205'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '700 132px "Readex Pro", sans-serif'; g.fillText(left, 256, 240); g.font = '600 64px "Readex Pro", sans-serif'; g.fillText('د.ع', 256, 345);
  }); face.paint();
  const gold = phys('#d9a63c', { metalness: 0.85, roughness: 0.25 }), side = phys('#ffffff', { map: face, metalness: 0.25, roughness: 0.35 });
  const disc = new T.Mesh(new T.CylinderGeometry(0.62, 0.62, 0.11, 72), [gold, side, side]); disc.rotation.set(Math.PI / 2, Math.PI / 2, 0);
  const coin = new T.Group(); coin.add(disc);
  world.add(coin);

  const Y = { cup: -3.1, shot: -0.48, milk: -0.2, foam: 0.12, lid: 0.36 }; // إزاحة كل قطعة والكوب مفتوح
  const own = { cup: ['cup', 'lid'], shot: ['shot'], milk: ['milk', 'foam'] };
  const M = new T.Matrix4(), Q = new T.Quaternion(), E = new T.Euler(), P = new T.Vector3(), SC = new T.Vector3();
  const drag = dragger(canvas, () => kick());
  let p = 0, yaw = 0;
  const glow = {};
  for (const [k, g] of Object.entries(part)) glow[k] = [...new Set(g.children.map((m) => m.material))].map((m) => ({ m, base: m.color.clone(), v: 1 }));

  const kick = loop(canvas, (w, h) => {
    renderer.setSize(w, h, false); camera.aspect = w / h;
    camera.position.set(0, 4, Math.max(17.6, 11.5 / camera.aspect)); camera.lookAt(0, 0, 0); camera.updateProjectionMatrix();
  }, (dt, t) => {
    const goal = getP(); p = still ? goal : damp(p, goal, 8, dt);
    const open = ease(0.08, 0.27, p) * (1 - ease(0.76, 0.92, p));
    const act = p < 0.14 ? '' : p < 0.36 ? 'cup' : p < 0.57 ? 'shot' : p < 0.76 ? 'milk' : '';
    if (!drag.held) { drag.rot += drag.vel * dt; drag.vel = damp(drag.vel, 0, 3, dt); }
    yaw = p * Math.PI * 2 + drag.rot + (still ? 0 : drag.px * 0.15);
    world.rotation.y = yaw; world.rotation.x = 0.04;
    world.scale.setScalar(1 + (1 - open) * 0.42);
    world.position.y = -1.95 * (1 - open) - 0.05 * open;
    for (const [k, g] of Object.entries(part)) {
      const hot = act && own[act].includes(k);
      g.position.y = Y[k] * open; const s = hot ? 1.09 : 1; g.scale.x = g.scale.z = still ? s : damp(g.scale.x, s, 8, dt);
      if (k === 'foam' || k === 'lid') g.rotation.y = -open * 0.4;
      for (const o of glow[k]) { const v = act && !hot ? 0.4 : 1; o.v = still ? v : damp(o.v, v, 6, dt); o.m.color.copy(o.base).multiplyScalar(o.v); }
    }
    part.lid.rotation.z = open * 0.16;
    const burst = ease(0.3, 0.42, p) * (1 - ease(0.74, 0.86, p));
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2 + t * (still ? 0 : 0.35) - yaw, r = (1.55 + ((i * 7) % 5) * 0.16) * burst;
      P.set(Math.cos(a) * r, -0.1 + Math.sin(i * 2.4) * 0.28 * burst, Math.sin(a) * r);
      E.set(i + t * 0.4, i * 2.1, t * 0.3 + i); SC.setScalar(0.001 + 0.135 * burst); beans.setMatrixAt(i, M.compose(P, Q.setFromEuler(E), SC));
    }
    beans.instanceMatrix.needsUpdate = true;
    const win = ease(0.84, 0.96, p);
    world.position.y -= win * 0.5; world.scale.multiplyScalar(1 - win * 0.14);
    coin.visible = win > 0.01; coin.scale.setScalar(0.001 + win); coin.position.set(0, 2.9 + win * 0.75 + (still ? 0 : Math.sin(t * 1.6) * 0.06), 0); coin.rotation.y = (still ? -0.2 : Math.sin(t * 1.2) * 0.5) - yaw;
    renderer.render(scene, camera);
  }, renderer);
  document.fonts?.load('700 90px "Reem Kufi"', 'مور كاش').then(() => { tag.paint(shop); kick(); });
  document.fonts?.load('700 90px "Readex Pro"', '3').then(() => { face.paint(); kick(); });
  return { name: (n) => { shop = n; tag.paint(n); kick(); }, kick };
}

// ------------------------------------------------------------ 3) حبات البن تنزل بالختام
export function beansScene(canvas) {
  const { renderer, scene } = stage(canvas);
  const cam = new T.OrthographicCamera(-1, 1, 1, -1, -20, 20); cam.position.z = 5;
  const small = innerWidth < 700, N = small ? 26 : 54, list = [];
  const mesh = new T.InstancedMesh(beanGeometry(22), beanMat(), N); mesh.frustumCulled = false; scene.add(mesh);
  let W = 10, H = 5, ptr = null;
  const M = new T.Matrix4(), Q = new T.Quaternion(), E = new T.Euler(), P = new T.Vector3(), SC = new T.Vector3();
  const reset = () => { for (let i = 0; i < N; i++) list[i] = { x: (Math.random() - 0.5) * W, y: H / 2 + 0.5 + Math.random() * H * 1.6, vx: 0, vy: 0, r: 0.24 + Math.random() * 0.14, a: Math.random() * 6, w: (Math.random() - 0.5) * 3, tilt: 0.9 + Math.random() * 0.7 }; };
  const host = canvas.parentElement;
  host.addEventListener('pointermove', (e) => { const b = canvas.getBoundingClientRect(); ptr = { x: ((e.clientX - b.left) / b.width - 0.5) * W, y: (0.5 - (e.clientY - b.top) / b.height) * H }; });
  host.addEventListener('pointerleave', () => { ptr = null; });
  const step = (dt) => {
    for (const b of list) {
      b.vy -= 9 * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.a += b.w * dt; b.vx *= 0.995; b.w *= 0.985;
      if (ptr) { const dx = b.x - ptr.x, dy = b.y - ptr.y, d = Math.hypot(dx, dy) || 1; if (d < 1.1) { b.vx += (dx / d) * 22 * dt; b.vy += (dy / d) * 26 * dt; b.w += dx * 3 * dt; } }
    }
    for (let k = 0; k < 4; k++) {
      for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) {
        const a = list[i], b = list[j], dx = b.x - a.x, dy = b.y - a.y, m = (a.r + b.r) * 0.86, q = dx * dx + dy * dy;
        if (q < m * m && q > 1e-6) {
          const d = Math.sqrt(q), o = (m - d) / 2, nx = dx / d, ny = dy / d;
          a.x -= nx * o; a.y -= ny * o; b.x += nx * o; b.y += ny * o;
          const v = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny; if (v < 0) { a.vx += nx * v * 0.6; a.vy += ny * v * 0.6; b.vx -= nx * v * 0.6; b.vy -= ny * v * 0.6; }
        }
      }
      for (const b of list) {
        const fl = -H / 2 + b.r * 0.8; if (b.y < fl) { b.y = fl; if (b.vy < 0) b.vy *= -0.22; b.vx *= 0.94; b.w = -b.vx / b.r; }
        const e = W / 2 - b.r; if (Math.abs(b.x) > e) { b.x = Math.sign(b.x) * e; b.vx *= -0.3; }
      }
    }
  };
  loop(canvas, (w, h) => {
    renderer.setSize(w, h, false); H = small ? 8 : 6.4; W = (H * w) / h; cam.left = -W / 2; cam.right = W / 2; cam.top = H / 2; cam.bottom = -H / 2; cam.updateProjectionMatrix();
    if (!list.length) { reset(); if (still) for (let i = 0; i < 400; i++) step(0.016); }
  }, (dt) => {
    if (!still) { step(dt / 2); step(dt / 2); }
    list.forEach((b, i) => { P.set(b.x, b.y, 0); E.set(b.tilt, 0, b.a, 'ZXY'); SC.setScalar(b.r); mesh.setMatrixAt(i, M.compose(P, Q.setFromEuler(E), SC)); });
    mesh.instanceMatrix.needsUpdate = true; renderer.render(scene, cam);
  }, renderer);
}
