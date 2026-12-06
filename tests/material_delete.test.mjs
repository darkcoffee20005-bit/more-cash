// حذف مادة نهائياً من المخزون: ممنوع ما دامت بوصفة صنف للبيع، والرصيد المتبقي يُسجَّل هدراً، والدفتر يبقى.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryDb } from '../server/db/memory.js';
import { ensureIndexes } from '../server/db/indexes.js';
import { createPlatform } from '../server/app/platform.js';

async function shop() {
  const db = new MemoryDb({ newId: () => crypto.randomUUID() });
  await ensureIndexes(db);
  const p = createPlatform({ db, passwordIterations: 1000, log: { error: console.error, warn() {}, info() {} } });
  const c = {};
  const call = async (method, path, body, query) => {
    const r = await p.handle({ method, path, body, query, token: c.token ?? null, deviceToken: c.dev ?? null, ip: '203.0.113.9' });
    if (r.setToken !== undefined) c.token = r.setToken; if (r.setDevice !== undefined) c.dev = r.setDevice;
    return r;
  };
  const ok = async (...a) => { const r = await call(...a); assert.equal(r.status, 200, `${a[1]} → ${JSON.stringify(r.body)}`); return r.body; };
  await ok('POST', '/api/account/signup', { shopName: 'مقهى الحذف', ownerName: 'سارة', email: 'del@z.iq', password: 'qahwa-2026!', pin: '1357', seed: true });
  return { db, call, ok };
}

test('مادة بوصفة صنف للبيع ما تنحذف، وتذكر الأصناف', async () => {
  const { call, ok } = await shop();
  const inv = await ok('GET', '/api/admin/inventory');
  const beans = inv.rows.find((r) => r.ingredient && r.name.startsWith('بن'));
  const info = await ok('GET', `/api/admin/materials/${beans.itemId}`);
  assert.ok(info.usedBy.length > 0, 'البن داخل بوصفات');
  const r = await call('POST', `/api/admin/materials/${beans.itemId}/delete`, { confirmName: info.name });
  assert.equal(r.status, 409);
  assert.equal(r.body.error, 'MATERIAL_IN_USE');
  assert.ok(r.body.detail.includes(info.usedBy[0]));
  assert.ok((await ok('GET', '/api/admin/inventory')).rows.some((x) => x.itemId === beans.itemId), 'باقية');
});

test('مادة غير مستخدمة: تأكيد بالاسم، الرصيد يُسجَّل هدراً، وتختفي من كل مكان', async () => {
  const { db, call, ok } = await shop();
  const mat = await ok('POST', '/api/admin/items', { name: 'شراب كراميل', forSale: false, unit: 'مل', variants: [{ name: '', price: 0, cost: '2', initialStock: 500 }] });
  const inv = await ok('GET', '/api/admin/inventory');
  const row = inv.rows.find((r) => r.name === 'شراب كراميل');
  assert.ok(row, 'المادة بالمخزون');
  const wrong = await call('POST', `/api/admin/materials/${row.itemId}/delete`, { confirmName: 'كراميل' });
  assert.equal(wrong.body.error, 'NAME_MISMATCH');
  // صنف للبيع ليس مادة
  const sale = inv.rows.find((r) => !r.ingredient);
  if (sale) assert.equal((await call('POST', `/api/admin/materials/${sale.itemId}/delete`, { confirmName: 'x' })).body.error, 'MATERIAL_NOT_FOUND');
  const res = await ok('POST', `/api/admin/materials/${row.itemId}/delete`, { confirmName: ' شراب  كراميل ' });
  assert.equal(res.writtenOff, row.value, 'الرصيد انسجل هدراً بقيمته');
  const after = await ok('GET', '/api/admin/inventory');
  assert.ok(!after.rows.some((r) => r.itemId === row.itemId));
  assert.ok(!(await ok('GET', '/api/admin/inventory/stock-items')).some((x) => x.id === row.variantId), 'ما تظهر بالاستلام');
  assert.ok(!(await ok('GET', '/api/admin/items')).some((i) => i.id === row.itemId));
  // الدفتر باقٍ: حركة الهدر موجودة بقيمتها
  const moves = await db.collection('stock_moves').find({ variantId: row.variantId }).toArray();
  assert.ok(moves.some((m) => m.reason === 'loss' && m.value === -row.value && m.note === 'حذف المادة'));
  const audit = await ok('GET', '/api/admin/audit', null, { from: '2000-01-01', to: '2100-01-01' });
  assert.ok(audit.some((a) => a.action === 'inventory.delete' && a.data.name === 'شراب كراميل'));
  // مرة ثانية: غير موجودة
  assert.equal((await call('POST', `/api/admin/materials/${row.itemId}/delete`, { confirmName: 'شراب كراميل' })).body.error, 'MATERIAL_NOT_FOUND');
});
