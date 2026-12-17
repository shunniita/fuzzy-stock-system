import { expect, test, type Page } from '@playwright/test';
import { filePayload, goTo, openMasterKind, startEmpty, storageBytes, waitForPersistence } from './helpers.ts';

const csvOf = (rows: number) => filePayload('limit.csv', 'text/csv', new TextEncoder().encode(
  ['品番・コード,呼び名,単位,最小単位', ...Array.from({ length: rows }, (_, i) => `L${String(i + 1).padStart(4, '0')},架空上限品目${i + 1},"個、袋",1、1`)].join('\n') + '\n'));

const sizeOf = (bytes: Record<string, string | null>): number => Object.entries(bytes).reduce((n, [k, v]) => n + k.length + (v?.length ?? 0), 0);

async function openImport(page: Page): Promise<void> {
  await startEmpty(page);
  await goTo(page, 'masters');
  await openMasterKind(page, '品目');
  await page.locator('#masters').getByRole('button', { name: '品目をファイルから取り込む', exact: true }).click();
}
const input = (page: Page) => page.locator('#input [name=itemImportFile]');
const preview = (page: Page) => page.locator('#input [aria-live=polite]');

test('品目の取り込みの上限: 500行は受け付けて時間と保存の増分を測り、501行は断る', async ({ page }, info) => {
  await openImport(page);
  const before = sizeOf(await storageBytes(page));
  const t0 = Date.now();
  await input(page).setInputFiles(csvOf(500));
  await expect(preview(page)).toContainText('登録できる500行・誤り0行', { timeout: 30_000 });
  const previewMs = Date.now() - t0;
  const t1 = Date.now();
  await page.getByRole('form', { name: '操作の入力' }).getByRole('button', { name: '記録する' }).click();
  await expect(page.getByRole('status')).toContainText('品目を500件登録した', { timeout: 60_000 });
  await waitForPersistence(page);
  const saveMs = Date.now() - t1;
  const growth = sizeOf(await storageBytes(page)) - before;
  const line = `500行: プレビューまで${previewMs}ms、記録から保存完了まで${saveMs}ms、保存の増分${growth}文字（${(growth / 1024).toFixed(0)}KiB）`;
  console.log(line);
  info.annotations.push({ type: 'measure', description: line });

  await openImport(page);
  await input(page).setInputFiles(csvOf(501));
  await expect(preview(page)).toContainText('品目の行は500行まで');
  await expect(preview(page).getByRole('table')).toHaveCount(0);
});
