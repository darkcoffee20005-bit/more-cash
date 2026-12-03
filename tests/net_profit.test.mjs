// صافي الربح وكلفة المبيعات: السلسلة من صافي المبيعات للربح الصافي، والأصناف المباعة بلا كلفة تُنبَّه.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReport, noCostItems, withNetProfit } from '../shared/reports.js';

const line = (itemName, qty, net, cost, tax = 0) => ({ itemId: itemName, itemName, variantName: '', categoryId: 'c', categoryName: 'ق', qty, gross: net, discount: 0, net, tax, cost, modifiers: [] });
const receipt = (lines, taxMode = 'none') => ({ type: 'sale', createdAt: new Date('2026-12-01T10:00:00Z'), employeeId: 'e', employeeName: 'أحمد', diningOption: 'd',
  totals: { taxMode, total: lines.reduce((a, l) => a + l.net, 0) }, lines, payments: [{ typeId: 'cash', kind: 'cash', name: 'نقد', amount: lines.reduce((a, l) => a + l.net, 0) }], discounts: [] });

test('صافي الربح = صافي المبيعات − كلفة المبيعات − الضريبة المشمولة − المصروفات − نقص المخزون', () => {
  const rep = buildReport([receipt([line('لاتيه', 2, 8000, 3000, 800), line('ماء', 1, 1000, 0, 100)], 'included')]);
  withNetProfit(rep, { expenses: 2000, stockLoss: 500 });
  const sm = rep.summary;
  assert.equal(sm.cogs, 3000, 'كلفة المبيعات = كلفة ما انباع');
  assert.equal(sm.taxIncluded, 900);
  assert.equal(sm.profit, 9000 - 3000 - 900);
  assert.equal(sm.netProfit, 5100 - 2000 - 500);
  assert.deepEqual(sm.noCost.map((x) => x.label), ['ماء'], 'الماء انباع بلا كلفة: ينبَّه');
});

test('الأصناف المسترجعة كلها أو بلا مبيعات لا تُنبَّه', () => {
  assert.deepEqual(noCostItems([{ label: 'أ', qty: 2, refundedQty: 2, net: 0, cogs: 0 }, { label: 'ب', qty: 1, refundedQty: 0, net: 500, cogs: 200 }]), []);
});
