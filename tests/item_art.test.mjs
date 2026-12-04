import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { ART_KEYS, artKey, itemArt } from '../public/js/item-art.js';

test('كل صورة افتراضية موجودة كملف', () => {
  for (const k of ART_KEYS) assert.ok(existsSync(new URL(`../public/img/items/${k}.webp`, import.meta.url)), k);
});

test('الاسم يختار الصورة الأخص أولاً', () => {
  const cases = {
    'إسبريسو': 'espresso', 'أمريكانو': 'americano', 'لاتيه': 'latte', 'كابتشينو': 'cappuccino', 'فلات وايت': 'flatwhite',
    'موكا': 'mocha', 'قهوة تركية': 'turkish', 'آيس لاتيه': 'icedlatte', 'آيس موكا': 'icedlatte', 'آيس أمريكانو': 'icedamericano',
    'كولد برو': 'coldbrew', 'فرابتشينو كراميل': 'frappe', 'شاي عراقي': 'tea', 'ماتشا لاتيه': 'matcha', 'هوت شوكليت': 'hotchoc',
    'كرواسون': 'croissant', 'تشيز كيك': 'cheesecake', 'كيكة شوكولاتة': 'choccake', 'كوكيز': 'cookie', 'ماء': 'water',
    'ساندويش': null, 'عصير برتقال': null, 'آيس كريم': null,
  };
  for (const [name, key] of Object.entries(cases)) assert.equal(artKey(name), key, name);
});

test('الإيموجي الذي اختاره المالك يتقدّم على الصورة الافتراضية', () => {
  assert.equal(itemArt({ name: 'لاتيه', emoji: '🧋' }), null);
  assert.equal(itemArt({ name: 'لاتيه' }), 'img/items/latte.webp');
});
