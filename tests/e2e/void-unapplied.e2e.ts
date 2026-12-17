import { expect, test } from '@playwright/test';
import { goTo, lot, record, recorded, startEmpty } from './helpers.ts';
import { snapshotOf } from './conflict-helpers.ts';

test('ADR-081: 二重に記録した使用は、確認・履歴の取消だけで片付き、確認事項も閉じる', async ({ page }) => {
  await startEmpty(page);
  await recorded(page, 'register', lot('W1', 'P', 'S1', 'counted', '1'), '08:00');
  await recorded(page, 'use', { lot: 'W1', basis: 'counted', value: '1', usedFor: '架空の作業' }, '09:00');
  await expect(await record(page, 'use', { lot: 'W1', basis: 'counted', value: '1', usedFor: '架空の作業' }, '10:00')).toContainText('確認事項が1件開いた');
  const twice = (await snapshotOf(page)).ledger.history.at(-1)!.eventId;
  await expect(page.locator('#issue-count')).toHaveText('1件');
  const banner = page.locator('#save [data-tone]');
  await expect(banner).toHaveAttribute('data-tone', 'warning');
  await expect(banner).toContainText('保存した');
  await expect(banner).toContainText('負数になるため未反映');
  await expect(banner).toContainText('確認・履歴');
  await recorded(page, 'void', { target: twice, reason: '二重に記録した' }, '11:00');
  await expect(banner).toHaveAttribute('data-tone', 'success');
  await expect(page.locator('#issue-count')).toHaveText('0件');
  const saved = (await snapshotOf(page)).ledger;
  expect(saved.issues[twice]?.resolution).toMatchObject({ outcome: 'close' });
  expect(saved.lots['W1']?.quantity).toMatchObject({ numeric: { value: 0 } });
  await goTo(page, 'issues');
});
