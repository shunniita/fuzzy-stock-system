import { expect, test, type Page } from '@playwright/test';
import { goTo, recorded, startEmpty } from './helpers.ts';
import { snapshotOf } from './conflict-helpers.ts';

// 業務適合性試験EX-05：組み付けた後に不良と分かって外した部品で、不足が隠れない。
const group = (page: Page) => page.locator('#supply article[data-group="B-001/P/個"]');
const form = (page: Page) => page.getByRole('form', { name: '操作の入力' });
const lot = (id: string, value: string) => ({ newId: id, item: 'P', location: 'S1', project: 'B-001', basis: 'counted', value });

test('p3-defect-removal 3.2・3.3・4.1: 4個使って1個外すと不足1個、交換品を使うと不足0個。延べ・取り外し・正常に組み付いている数を分けて示す', async ({ page }) => {
  await startEmpty(page);
  await recorded(page, 'needRegister', { project: 'B-001', item: 'P', unit: '個', basis: 'counted', value: '4', dueDate: '', source: '架空の部品表', revision: '初版' }, '07:00');
  await recorded(page, 'register', lot('L1', '4'), '08:00');
  await recorded(page, 'use', { lot: 'L1', basis: 'counted', value: '4', usedFor: 'B-001 組付け' }, '09:00');
  await recorded(page, 'removeDefect', { lot: 'L1', removed: '1', reason: '組付け後の不良' }, '10:00');
  await goTo(page, 'supply');
  await expect(group(page)).toContainText('使用（延べ） 4個／取り外した不良 1個／正常に組み付いている 3個');
  await expect(group(page)).toContainText('不足 1個（帳簿上の不足）');
  await goTo(page, 'stock');
  await recorded(page, 'register', lot('L2', '1'), '11:00');
  await recorded(page, 'use', { lot: 'L2', basis: 'counted', value: '1', usedFor: '不良交換' }, '12:00');
  await goTo(page, 'supply');
  await expect(group(page)).toContainText('使用（延べ） 5個／取り外した不良 1個／正常に組み付いている 4個');
  await expect(group(page)).toContainText('不足 0個（帳簿上の不足）');
});

test('p3-defect-removal 2.1・6.1: 簡単操作モードでも、使った保管単位の詳細から外した不良を手元に置ける', async ({ page }) => {
  await startEmpty(page);
  await recorded(page, 'register', lot('L1', '4'), '08:00');
  await recorded(page, 'use', { lot: 'L1', basis: 'counted', value: '4', usedFor: 'B-001 組付け' }, '09:00');
  await goTo(page, 'management');
  await page.getByLabel('操作モード').selectOption('simple');
  await goTo(page, 'stock');
  // 使い切った保管単位は簡単操作モードの一覧で畳まれる（ADR-082）。
  await page.locator('#list').getByLabel('数が0の保管単位も表示（1件）').check();
  await page.locator('#list tr[data-lot="L1"]').getByRole('button', { name: 'L1', exact: true }).click();
  const detail = page.locator('#detail');
  await detail.getByText('その他の操作', { exact: true }).click();
  await detail.locator('[data-op=removeDefect]').click();
  await form(page).locator('[name=removed]').fill('1');
  await form(page).locator('[name=reason]').fill('組付け後の不良');
  await form(page).locator('[name=kept]').selectOption('kept');
  await form(page).locator('select[name=location]').selectOption('S2');
  await expect(form(page).locator('[name=newId]')).toHaveValue('L-0001');
  await form(page).getByRole('button', { name: '記録する', exact: true }).click();
  await expect(page.locator('#input > [role=status]')).toContainText('記録した');
  const saved = (await snapshotOf(page)).ledger;
  expect(saved.lots['L-0001']).toMatchObject({ item: 'P', project: { kind: 'case', id: 'B-001' }, location: 'S2', holds: ['defective'], quantity: { numeric: { value: 1 } } });
  expect(saved.history.at(-1)).toMatchObject({ kind: 'removeDefect', value: 1, keptLotId: 'L-0001' });
});
