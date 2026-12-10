import { expect, test, type Page } from '@playwright/test';
import { cell, goTo, record, recorded, selectOperation, waitForApp } from './helpers.ts';
import { snapshotOf } from './conflict-helpers.ts';

async function finished(page: Page, nextProcess: boolean): Promise<void> {
  await page.goto('/'); await waitForApp(page);
  await recorded(page, 'masterActor', { name: '架空担当' });
  await recorded(page, 'masterLocation', { code: 'T', name: '架空作業台', inScope: 'true' });
  await recorded(page, 'masterLocation', { code: 'NX', name: '架空次工程棚', inScope: 'true' });
  await recorded(page, 'masterItem', { code: 'R', name: '架空端子台ユニット', units: '台' });
  await recorded(page, 'masterProcess', { name: '予備組立', criterion: 'workEnd' }, '08:00');
  if (nextProcess) await recorded(page, 'masterNextProcess', { location: 'NX', reason: '次工程の棚' }, '08:00');
  await recorded(page, 'start', { process: '予備組立', newId: 'P1', item: 'R', project: 'common', location: 'T', basis: 'counted', value: '2' }, '09:00');
  await recorded(page, 'finish', { lot: 'P1', childId: 'P2', basis: 'counted', value: '2' }, '10:00');
}

test('同じ棚での引渡し1.1・2.1・2.2・3.1: この場所で渡すと場所は変わらず、引渡済みに数え、そのまま使える', async ({ page }) => {
  await finished(page, true);
  const form = page.getByRole('form', { name: '操作の入力' });
  await selectOperation(form.locator('[name=op]'), 'toNext');
  await expect(form.locator('[name=handoverWay]')).toHaveValue('next');
  await expect(page.locator('[data-code-final]')).toContainText('渡した先');
  await form.locator('[name=handoverWay]').selectOption('here');
  await expect(form.locator('[name=location]')).toBeHidden();
  await expect(page.locator('[data-code-final]')).not.toContainText('渡した先');
  await recorded(page, 'toNext', { lot: 'P2', childId: 'P3', basis: 'counted', value: '1', handoverWay: 'here' }, '11:00');
  await expect(cell(page, 'P3', '場所')).toHaveText('架空作業台（T）');
  await expect(cell(page, 'P3', '作業の状態')).toHaveText('作業なし');
  await expect(page.getByRole('list', { name: '工程ごとの数' })).toContainText('引渡済み累計 1台');
  await recorded(page, 'use', { lot: 'P3', basis: 'counted', value: '1', usedFor: '本体組立' }, '12:00');
  await goTo(page, 'issues');
  await expect(page.locator('#history')).toContainText('この場所で渡した（架空作業台（T））');
});

test('同じ棚での引渡し1.3: 次工程への置き場がなければ渡し方を選ばせ、「この場所で渡した」なら記録する', async ({ page }) => {
  await finished(page, false);
  const form = page.getByRole('form', { name: '操作の入力' });
  await selectOperation(form.locator('[name=op]'), 'toNext');
  await expect(form).toContainText('次工程への置き場が指定されていません。');
  await expect(form.locator('[name=handoverWay] option')).toHaveText(['選ぶ', 'この場所で渡した']);
  const before = await snapshotOf(page);
  await expect(await record(page, 'toNext', { lot: 'P2', childId: 'P3', basis: 'counted', value: '1' }, '11:00')).not.toContainText('記録した');
  expect((await snapshotOf(page)).ledger).toEqual(before.ledger);
  await form.locator('[name=handoverWay]').selectOption('here');
  await expect(form.getByText('次工程への置き場が指定されていません。')).toBeHidden();
  await form.locator('[name=handoverWay]').selectOption('');
  await expect(form.getByText('次工程への置き場が指定されていません。')).toBeVisible();
  await recorded(page, 'toNext', { lot: 'P2', childId: 'P3', basis: 'counted', value: '1', handoverWay: 'here' }, '11:00');
  await expect(cell(page, 'P3', '場所')).toHaveText('架空作業台（T）');
});
