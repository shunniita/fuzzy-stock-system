import { expect, test } from '@playwright/test';
import { cell, lot, recorded, row, startEmpty } from './helpers.ts';
import { snapshotOf } from './conflict-helpers.ts';

// 品番・コードのない品目は、呼び名と「品番・コードなし（仮）」だけで分かるので、同じ呼び名を「（仮）呼び名」として重ねない。
test('品目の表示: 品番・コードのない品目を一覧と詳細で一度だけ示す', async ({ page }) => {
  await startEmpty(page);
  await recorded(page, 'masterItem', { codeNone: true, name: '架空洗剤', units: '本' }, '08:00');
  const item = Object.values((await snapshotOf(page)).ledger.masters.items).find(i => i.name === '架空洗剤')!.id;
  await recorded(page, 'register', lot('D1', item, 'S1', 'counted', '2', { unit: '本' }), '09:00');
  await expect(cell(page, 'D1', '品目')).toHaveText('架空洗剤（品番・コードなし（仮））');
  await row(page, 'D1').getByRole('button', { name: 'D1', exact: true }).click();
  await expect(page.locator('#detail')).toContainText('架空洗剤（品番・コードなし（仮））・本');
  await expect(page.locator('#detail')).not.toContainText('（（仮）架空洗剤）');
});
