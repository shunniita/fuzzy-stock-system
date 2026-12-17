import { expect, test } from '@playwright/test';
import { lot, recorded, selectOperation, startEmpty } from './helpers.ts';

// 工程を進めるたびに新しいIDを考えさせない。分割と同じ規則（L-0001形式は連番、末尾の数字は進める）で候補を入れ、書き換えてよい。
test('IDの候補: 現物の登録・作業の開始・工程の各段階・やり直し・修理・付け替えで、新しいIDの候補が入る', async ({ page }) => {
  await startEmpty(page);
  const form = page.getByRole('form', { name: '操作の入力' });
  for (const op of ['register', 'start'] as const) {
    await selectOperation(form.locator('[name=op]'), op);
    await expect(form.locator('[name=newId]')).toHaveValue('L-0001');
  }
  await recorded(page, 'start', { process: 'R組立', newId: 'WIP-001', item: 'R', project: 'A-001', location: 'T', basis: 'counted', value: '4' }, '09:00');
  await selectOperation(form.locator('[name=op]'), 'finish');
  await form.locator('[name=lot]').selectOption('WIP-001');
  await expect(form.locator('[name=childId]')).toHaveValue('WIP-002');
  await recorded(page, 'finish', { lot: 'WIP-001', basis: 'counted', value: '4' }, '10:00');
  await selectOperation(form.locator('[name=op]'), 'inspect');
  await form.locator('[name=lot]').selectOption('WIP-002');
  await expect(form.locator('[name=childId]')).toHaveValue('WIP-003');
  await recorded(page, 'inspect', { lot: 'WIP-002', basis: 'counted', value: '4' }, '11:00');
  for (const op of ['reworkBegin', 'toNext', 'stageFix'] as const) {
    await selectOperation(form.locator('[name=op]'), op);
    await form.locator('[name=lot]').selectOption('WIP-003');
    await expect(form.locator('[name=childId]')).toHaveValue('WIP-004');
  }
  await recorded(page, 'register', lot('case-1', 'P', 'S1', 'counted', '5'), '08:00');
  await selectOperation(form.locator('[name=op]'), 'transfer');
  await form.locator('[name=lot]').selectOption('case-1');
  await expect(form.locator('[name=childId]')).toHaveValue('case-2');
});
