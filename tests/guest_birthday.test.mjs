// تحويل يوم وشهر الميلاد في صفحة الزبون إلى «MM-DD»
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('ميلاد الزبون: يوم وشهر → MM-DD، وأي ناقص أو مستحيل = null', async () => {
  globalThis.localStorage ??= { getItem: () => null, setItem() {} };
  const { birthdayOf } = await import('../public/js/views/qr-guest.js');
  assert.equal(birthdayOf('14', '3'), '03-14');
  assert.equal(birthdayOf(29, 2), '02-29');
  assert.equal(birthdayOf('', '3'), null);
  assert.equal(birthdayOf('31', '4'), null, 'نيسان 30 يوم');
  assert.equal(birthdayOf('30', '2'), null);
});
