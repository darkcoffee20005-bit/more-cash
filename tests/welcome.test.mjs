// ترحيب المنيو (2026-12-18): متى يطلع وبأي شكل.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanPhone, nextWelcome } from '../public/js/welcome.js';

const MIN = 60_000, DAY = 86_400_000, now = 1e12;
const all = { data: true, push: true };
const next = (n, ago, extra = {}) => nextWelcome(n ? { n, at: now - ago } : null, { now, need: all, ...extra });

test('أول فتحة كاملة، وبعدها شكل ثاني بوقت ثاني، وما يلحّ', () => {
  assert.equal(next(0, 0), 'sheet');
  assert.equal(next(1, MIN), null);
  assert.equal(next(1, MIN, { waiting: true }), 'float', 'من ينتظر طلبه');
  assert.equal(next(1, 2000, { waiting: true }), null);
  assert.equal(next(1, 11 * MIN), 'float');
  assert.equal(next(2, 5 * 3600e3), null);
  assert.equal(next(2, DAY), 'gift');
  assert.equal(next(3, 2 * DAY), null);
  assert.equal(next(3, 7 * DAY), 'float');
  assert.equal(next(4, 7 * DAY), 'gift');
});
test('ما يطلع إذا كلشي مكمّل أو الزبون مشغول', () => {
  assert.equal(next(0, 0, { need: { data: false, push: false } }), null);
  assert.equal(next(0, 0, { busy: true }), null);
  assert.equal(next(0, 0, { need: { data: false, push: true } }), 'sheet');
});
test('رقم الموبايل: عربي ومسافات', () => {
  assert.equal(cleanPhone('٠٧٧٠ ١٢٣ ٤٥٦٧'), '07701234567');
  assert.equal(cleanPhone('123'), null);
});
