import { expect, test } from '@playwright/test';
import { recorded, selectOperation, startEmpty } from './helpers.ts';
import { snapshotOf } from './conflict-helpers.ts';

// 業務適合性試験SCN-06：20個のうち傷のある1個だけを隔離するのに、分割と取り分けの2操作を要しない。
test('一部だけ取り分ける: 数を入れると、その数を新しいIDに分けて取り分け、元は使用可能のまま残る', async ({ page }) => {
  await startEmpty(page);
  await recorded(page, 'register', { newId: 'C1', item: 'P', location: 'S1', project: 'B-001', basis: 'counted', value: '20' }, '08:00');
  await recorded(page, 'hold', { lot: 'C1', reason: 'defective', value: '1', childId: 'C1-bad' }, '09:00');
  const saved = (await snapshotOf(page)).ledger;
  expect(saved.lots['C1']).toMatchObject({ holds: [], quantity: { numeric: { value: 19 } } });
  expect(saved.lots['C1-bad']).toMatchObject({ holds: ['defective'], splitFrom: 'C1', quantity: { numeric: { value: 1 } } });
});

test('一部だけ取り分ける: 数が空なら今までどおり保管単位の全体を取り分ける', async ({ page }) => {
  await startEmpty(page);
  await recorded(page, 'register', { newId: 'C1', item: 'P', location: 'S1', project: 'B-001', basis: 'counted', value: '20' }, '08:00');
  await recorded(page, 'hold', { lot: 'C1', reason: 'defective' }, '09:00');
  const saved = (await snapshotOf(page)).ledger;
  expect(saved.lots['C1']).toMatchObject({ holds: ['defective'], quantity: { numeric: { value: 20 } } });
  expect(Object.keys(saved.lots)).toEqual(['C1']);
});

test('一部だけ取り分ける: 数の欄に最小単位を示し、記録上の数を超えると入力中に注意する', async ({ page }) => {
  await startEmpty(page);
  await recorded(page, 'register', { newId: 'C1', item: 'P', location: 'S1', project: 'B-001', basis: 'counted', value: '20' }, '08:00');
  const form = page.getByRole('form', { name: '操作の入力' });
  await selectOperation(form.locator('[name=op]'), 'hold');
  await form.locator('[name=lot]').selectOption('C1');
  await expect(form.locator('#hint-value')).toHaveText('個の最小単位1（整数）');
  await form.locator('[name=occurredAt]').fill('2026-09-29T09:00');
  await form.locator('[name=value]').fill('21');
  await expect(form.locator('#quantity-warning-value')).toContainText('記録上の数20個を超える');
});
