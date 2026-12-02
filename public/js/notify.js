// تنبيه «طلبك جاهز» على هاتف الزبون (طلب الطاولة QR، و«البيجر» لكل طلب):
// صوت (WebAudio، يُفتح بلمسة من الزبون)، اهتزاز، عنوان التبويب، وإشعار النظام إن سمح الزبون.
// إشعار النظام عبر عامل الخدمة (أندرويد يمنع new Notification من الصفحة)، واللمس يرجع للصفحة (sw.js notificationclick).
import { render, toast } from './ui.js';

let audio = null;
let savedTitle = null;

export const canNotify = () => typeof Notification !== 'undefined' && typeof window !== 'undefined' && window.isSecureContext;

/** يُستدعى داخل لمسة من الزبون (إرسال الطلب، «نبهني»، فتح البيجر) حتى يُسمح بالصوت لاحقاً */
export function unlockAudio() {
  try { audio ??= new (globalThis.AudioContext || globalThis.webkitAudioContext)(); if (audio.state === 'suspended') audio.resume(); } catch { audio = null; }
}

function chime() {
  if (!audio) return;
  try {
    const t0 = audio.currentTime;
    for (const [i, f] of [880, 1175, 1568].entries()) {
      const o = audio.createOscillator(); const v = audio.createGain();
      o.frequency.value = f; o.type = 'sine';
      v.gain.setValueAtTime(0.0001, t0 + i * 0.18); v.gain.exponentialRampToValueAtTime(0.35, t0 + i * 0.18 + 0.02); v.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.18 + 0.5);
      o.connect(v).connect(audio.destination); o.start(t0 + i * 0.18); o.stop(t0 + i * 0.18 + 0.55);
    }
  } catch { /* بلا صوت */ }
}

export function alertReady({ title, body, tag, tabTitle }) {
  chime();
  try { navigator.vibrate?.([300, 150, 300, 150, 500]); } catch { /* لا اهتزاز */ }
  if (savedTitle === null) savedTitle = document.title;
  document.title = tabTitle ?? title;
  if (canNotify() && Notification.permission === 'granted') {
    const opts = { body, tag, icon: '/icon.svg', badge: '/icon.svg', vibrate: [300, 150, 300], data: { url: location.href } };
    (navigator.serviceWorker?.getRegistration?.() ?? Promise.resolve(null))
      .then((reg) => (reg ? reg.showNotification(title, opts) : new Notification(title, opts)))
      .catch(() => { try { new Notification(title, opts); } catch { /* المتصفح لا يدعم */ } });
  }
}

export function restoreTitle() {
  if (savedTitle !== null) { document.title = savedTitle; savedTitle = null; }
}

/** زر «نبهني على التلفون»: طلب الإذن من لمسة الزبون نفسها */
export async function askNotify() {
  unlockAudio();
  try { await Notification.requestPermission(); } catch { /* رفض أو غير مدعوم */ }
  const ok = Notification.permission === 'granted';
  toast(ok ? 'تمام، راح يوصلك إشعار لما يجهز' : 'ما انسمح بالإشعارات — خلي الصفحة مفتوحة وننبهك بصوت', ok ? 'ok' : 'bad');
  render();
}
