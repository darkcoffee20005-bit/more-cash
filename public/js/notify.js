// تنبيه «طلبك جاهز» على هاتف الزبون (طلب الطاولة QR، و«البيجر» لكل طلب):
// «رنّة» مثل مكالمة (طلب المالك 2026-12-06): نغمة متكررة + اهتزاز + شاشة تومض + عنوان التبويب يرمش،
// تستمر حتى يضغط الزبون «وصلني» (أو دقيقتين كحد أقصى)، وإشعار النظام إن سمح الزبون.
// أثناء الانتظار نطلب إبقاء الشاشة مضاءة (Wake Lock) حتى لا ينام التلفون وتفوته الرنة.
// إشعار النظام عبر عامل الخدمة (أندرويد يمنع new Notification من الصفحة)، واللمس يرجع للصفحة (sw.js notificationclick).
import { esc } from '../../shared/format.js';
import { get, post } from './api.js';
import { icon } from './icons.js';
import { render, toast } from './ui.js';

let audio = null;
let savedTitle = null;

export const canNotify = () => typeof Notification !== 'undefined' && typeof window !== 'undefined' && window.isSecureContext;

/** يُستدعى داخل لمسة من الزبون (إرسال الطلب، «نبهني»، فتح البيجر) حتى يُسمح بالصوت لاحقاً */
export function unlockAudio() {
  try {
    audio ??= new (globalThis.AudioContext || globalThis.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
    // آيفون: صوت صامت داخل اللمسة نفسها يفتح الصوت لبقية الصفحة
    const b = audio.createBuffer(1, 1, 22050); const src = audio.createBufferSource(); src.buffer = b; src.connect(audio.destination); src.start(0);
  } catch { audio = null; }
}
export const audioReady = () => Boolean(audio);

const RING_MS = 120_000;   // أقصى مدة للرنة إن لم يوقفها الزبون
const RING_EVERY = 2_600;  // دورة الرنة: نغمتان ثم سكتة
let ringTimer = null;
let blinkTimer = null;
let ringStop = 0;

/** رنّة واحدة: «تررررن… تررررن» مثل التلفون (نغمتان متناوبتان بسرعة) */
function ringOnce() {
  if (!audio) return;
  try {
    if (audio.state === 'suspended') audio.resume();
    const t0 = audio.currentTime;
    const v = audio.createGain();
    v.gain.value = 0.0001;
    v.connect(audio.destination);
    for (const start of [0, 0.75]) {
      for (let k = 0; k < 14; k++) {
        const o = audio.createOscillator();
        o.type = 'triangle';
        o.frequency.value = k % 2 ? 1320 : 1660;
        const at = t0 + start + k * 0.042;
        o.connect(v); o.start(at); o.stop(at + 0.042);
      }
      v.gain.setValueAtTime(0.0001, t0 + start);
      v.gain.exponentialRampToValueAtTime(0.5, t0 + start + 0.02);
      v.gain.setValueAtTime(0.5, t0 + start + 0.56);
      v.gain.exponentialRampToValueAtTime(0.0001, t0 + start + 0.6);
    }
  } catch { /* بلا صوت */ }
}

const vibrate = (pattern) => { try { navigator.vibrate?.(pattern); } catch { /* لا اهتزاز (آيفون لا يدعمه من المتصفح) */ } };

export const ringing = () => ringTimer !== null;

/** يبدأ الرنة: تتكرر حتى stopRing() أو انتهاء المدة */
export function startRing(tabTitle) {
  stopRing();
  ringStop = Date.now() + RING_MS;
  const tick = () => {
    if (Date.now() > ringStop) { stopRing(); render(); return; }
    ringOnce();
    vibrate([500, 150, 500, 150, 500]);
  };
  tick();
  ringTimer = setInterval(tick, RING_EVERY);
  // عنوان التبويب يرمش (يبين حتى لو الزبون على تبويب ثاني)
  let on = false;
  blinkTimer = setInterval(() => { on = !on; document.title = on ? '🔔🔔 طلبك جاهز!' : (tabTitle ?? '☕ طلبك جاهز'); }, 1000);
  document.documentElement.classList.add('ringing');
}

export function stopRing() {
  clearInterval(ringTimer); clearInterval(blinkTimer);
  ringTimer = null; blinkTimer = null;
  vibrate(0);
  if (typeof document !== 'undefined') document.documentElement.classList.remove('ringing');
}

// ---------------------------------------------------------------- إبقاء الشاشة مضاءة أثناء انتظار الطلب
let wake = null;
export async function keepAwake(onOff) {
  try {
    if (onOff && !wake && navigator.wakeLock && document.visibilityState === 'visible') {
      wake = await navigator.wakeLock.request('screen');
      wake.addEventListener?.('release', () => { wake = null; });
    } else if (!onOff && wake) { await wake.release(); wake = null; }
  } catch { wake = null; /* غير مدعوم أو رفض */ }
}

export function alertReady({ title, body, tag, tabTitle }) {
  if (savedTitle === null) savedTitle = document.title;
  document.title = tabTitle ?? title;
  startRing(tabTitle ?? title);
  if (canNotify() && Notification.permission === 'granted') {
    const opts = { body, tag, icon: '/icon.svg', badge: '/icon.svg', vibrate: [500, 150, 500, 150, 500], requireInteraction: true, renotify: true, data: { url: location.href } };
    (navigator.serviceWorker?.getRegistration?.() ?? Promise.resolve(null))
      .then((reg) => (reg ? reg.showNotification(title, opts) : new Notification(title, opts)))
      .catch(() => { try { new Notification(title, opts); } catch { /* المتصفح لا يدعم */ } });
  }
}

export function restoreTitle() {
  stopRing();
  if (savedTitle !== null) { document.title = savedTitle; savedTitle = null; }
}

/**
 * زر «نبهني على التلفون»: طلب الإذن من لمسة الزبون نفسها، ثم الاشتراك بإشعارات المقهى (Web Push، 2026-12-07)
 * حتى يوصله «طلبك جاهز» وعروض المقهى والمتصفح مسكّر. where = { kind: 'qr'|'pager'|'card', t, g? }
 */
export async function askNotify(where = null, { okText = 'تمام، راح يوصلك إشعار لما يجهز' } = {}) {
  unlockAudio();
  try { await Notification.requestPermission(); } catch { /* رفض أو غير مدعوم */ }
  const ok = Notification.permission === 'granted';
  if (ok && where) await subscribePush(where).catch(() => false);
  toast(ok ? okText : 'ما انسمح بالإشعارات — خلي الصفحة مفتوحة وننبهك بصوت', ok ? 'ok' : 'bad');
  render();
}

// ---------------------------------------------------------------- Web Push: إشعار حقيقي والمتصفح مسكّر
/** المتصفح يدعم الإشعارات من الخادم؟ (آيفون: بس بعد «أضف للشاشة الرئيسية») */
export const pushSupported = () => canNotify() && typeof navigator !== 'undefined' && 'serviceWorker' in navigator && typeof window !== 'undefined' && 'PushManager' in window;
/** آيفون/آيباد من Safari (مو من الشاشة الرئيسية): الإشعارات تحتاج «أضف للشاشة الرئيسية» */
export const iosNeedsInstall = () => {
  try {
    const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    return ios && !navigator.standalone && !matchMedia('(display-mode: standalone)').matches;
  } catch { return false; }
};
const b64ToBytes = (s) => {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
};
async function swReg() {
  let reg = await navigator.serviceWorker.getRegistration();
  if (!reg) reg = await navigator.serviceWorker.register('/sw.js'); // صفحات الزبون: عامل الخدمة لازم للإشعارات حتى بلا تخزين
  const wait = new Promise((r) => setTimeout(r, 5000, null));
  return (await Promise.race([navigator.serviceWorker.ready, wait])) ?? reg;
}
const PUSH_KEY = (w) => `mc_push_${w.kind}_${w.t}`;
export function pushOn(where) { try { return !!where && localStorage.getItem(PUSH_KEY(where)) === '1' && Notification.permission === 'granted'; } catch { return false; } }

/** يشترك بإشعارات هذا المقهى (يُستدعى بعد إذن الإشعارات). يرجع true إن نجح */
export async function subscribePush(where) {
  if (!pushSupported() || Notification.permission !== 'granted') return false;
  const { key } = await get('/api/push/key');
  if (!key) return false;
  const reg = await swReg();
  const appKey = b64ToBytes(key);
  let sub = await reg.pushManager.getSubscription();
  if (sub) {
    // مفتاح الخادم تغيّر؟ اشتراك جديد
    const cur = sub.options?.applicationServerKey ? new Uint8Array(sub.options.applicationServerKey) : null;
    if (cur && (cur.length !== appKey.length || cur.some((b, i) => b !== appKey[i]))) { await sub.unsubscribe().catch(() => {}); sub = null; }
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appKey });
  await post('/api/push/subscribe', { ...where, subscription: sub.toJSON() });
  try { localStorage.setItem(PUSH_KEY(where), '1'); } catch { /* لا شيء */ }
  return true;
}

/** «أوقف الإشعارات»: يمسح الاشتراك من كل المقاهي ومن المتصفح */
export async function unsubscribePush(where) {
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager?.getSubscription();
    if (sub) { await post('/api/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe().catch(() => {}); }
  } finally {
    try { if (where) localStorage.removeItem(PUSH_KEY(where)); } catch { /* لا شيء */ }
  }
}

/** سطر «آيفون: أضف للشاشة الرئيسية» حتى توصله الإشعارات والمتصفح مسكّر */
export const iosInstallHint = () => (iosNeedsInstall()
  ? `<p class="push-ios">${icon('alert', 'sm')} على الآيفون: اضغط زر المشاركة <b>⎋</b> ثم «إضافة إلى الشاشة الرئيسية»، وافتحها من هناك وفعّل الإشعارات — حتى توصلك والمتصفح مسكّر.</p>` : '');

/** شاشة «طلبك جاهز»: ترن وتومض حتى يضغط الزبون «وصلني» */
export function readyOverlay(number, sub, action) {
  const ring = ringing();
  return `<div class="qg-ready ${ring ? 'is-ringing' : ''}" role="alertdialog" aria-live="assertive" aria-label="طلبك جاهز" data-stop><div class="qg-ready-card">
    <span class="qg-ready-ic">${icon(ring ? 'bell' : 'cup')}</span>
    <h2>طلبك جاهز!</h2><p class="qg-ready-no">${esc(number)}</p><p>${esc(sub)}</p>
    <button class="qg-btn ${ring ? 'is-ringing' : ''}" data-action="${action}">${ring ? '✋ وصلني · أوقف الرنة' : 'تمام'}</button></div></div>`;
}
