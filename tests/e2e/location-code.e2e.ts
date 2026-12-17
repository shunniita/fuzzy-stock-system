import { expect, test } from '@playwright/test';
import { recorded, selectOperation, startEmpty } from './helpers.ts';
import { snapshotOf } from './conflict-helpers.ts';

// 場所のコードは必須のまま、家庭でも考えずに済むよう未使用の候補を入れる（書き換えてよい）。
test('場所の登録: コードに未使用の候補が入り、そのまま記録できる', async ({ page }) => {
  await startEmpty(page);
  const form = page.getByRole('form', { name: '操作の入力' });
  await selectOperation(form.locator('[name=op]'), 'masterLocation');
  await expect(form.locator('[name=code]')).toHaveValue('場所1');
  await recorded(page, 'masterLocation', { name: '架空の押し入れ', inScope: 'true' }, '08:00');
  expect(Object.values((await snapshotOf(page)).ledger.masters.locations).find(l => l.name === '架空の押し入れ')?.code).toBe('場所1');
  await selectOperation(form.locator('[name=op]'), 'masterLocation');
  await expect(form.locator('[name=code]')).toHaveValue('場所2');
});
