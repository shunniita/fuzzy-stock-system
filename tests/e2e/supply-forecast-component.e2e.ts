import { expect, test } from '@playwright/test';
import { build } from 'esbuild';

test.use({ storageState: { cookies: [], origins: [] } });

test('1.4 独立した試算欄で全量・一部を試し、記録用の入力に触れず閉じる', async ({ page }) => {
  const bundle = await build({ stdin: { resolveDir: test.info().config.rootDir + '/../..', contents: `
    import { forecastExample } from './tests/fixtures/supply-forecast.ts';
    import { mountForecast } from './src/ui/supply-forecast.ts';
    const { ledger, supply } = forecastExample();
    mountForecast(document.querySelector('section')).update(ledger, supply);
  ` }, write: false, bundle: true });
  // 保存領域を使える同一オリジンで、本体の初期保存を起動せずに試算欄だけを載せる。
  await page.route('/forecast-fixture', route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: '<form><input value="未送信"></form><section></section>',
  }));
  await page.goto('/forecast-fixture');
  const storage = () => page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
  const before = await storage();
  expect(before).toBe('[{},{}]');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const open = page.getByRole('button', { name: '供給を試算する' });
  await open.click();
  await page.getByLabel('品目・単位').selectOption({ index: 1 });
  const box = page.getByRole('checkbox', { name: /BOX130/ });
  await expect(box).not.toBeChecked();
  await box.check();
  const table = page.getByRole('table', { name: /案件別/ });
  await expect(table.locator('tbody td:nth-child(3)')).toHaveText(['50','50','30','0']);
  const amount = page.getByLabel('BOX130 の配分元数量');
  await expect(amount).toHaveValue('130');
  await amount.fill('131');
  await expect(table).toHaveCount(0);
  await expect(page.locator('section')).toContainText('上限');
  await amount.fill('120');
  await expect(amount).toBeFocused();
  await expect(table.locator('tbody td:nth-child(3)')).toHaveText(['50','50','20','0']);
  await amount.fill('100');
  await expect(page.locator('section')).toContainText('試算対象外 30個');
  await expect(page.locator('section')).toContainText('未配分残 0個');
  await page.getByRole('button', { name: '試算を閉じる' }).click();
  await expect(open).toBeFocused();
  await expect(page.locator('form input')).toHaveValue('未送信');
  expect(await storage()).toBe(before);
});

test('選ばなかった概算在庫の根拠を試算対象外にも残す', async ({ page }) => {
  const bundle = await build({ stdin: { resolveDir: test.info().config.rootDir + '/../..', contents: `
    import { forecastExample } from './tests/fixtures/supply-forecast.ts';
    import { register } from './src/domain/ledger.ts';
    import { mountForecast } from './src/ui/supply-forecast.ts';
    const { ledger, supply } = forecastExample();
    const at = '2026-10-31T09:00:00+09:00';
    const more = register(ledger, { eventId:'extra', actor:'架空担当A', recordedAt:at, occurredAt:at },
      { id:'extra', item:'P', unit:'個', location:'S1', project:{kind:'common'} }, 'approximate', 20);
    const mixed = register(more, { eventId:'unknown', actor:'架空担当A', recordedAt:at, occurredAt:at },
      { id:'unsure', item:'P', unit:'個', location:'S1', project:{kind:'common'} }, 'unknown', null);
    mountForecast(document.querySelector('section')).update(mixed, supply);
  ` }, write: false, bundle: true });
  await page.setContent('<section></section>');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  await page.getByRole('button', { name: '供給を試算する' }).click();
  await page.getByLabel('品目・単位').selectOption({ index: 1 });
  await page.getByRole('checkbox', { name: /BOX130/ }).check();
  await expect(page.locator('section')).toContainText('試算対象外 約20個');
  await page.getByRole('checkbox', { name: /extra/ }).check();
  await expect(page.locator('section')).toContainText('参考値');
  await expect(page.locator('section')).toContainText('残る不足 50個');
  await page.getByRole('checkbox', { name: /unsure/ }).check();
  await expect(page.locator('section')).toContainText('判断保留');
  await expect(page.locator('section')).toContainText('既知分だけの不足 50個');
  await expect(page.locator('section')).not.toContainText('未配分残 0個');
  await page.getByRole('checkbox', { name: /BOX130/ }).uncheck();
  await page.getByRole('checkbox', { name: /extra/ }).uncheck();
  await expect(page.locator('table')).toHaveCount(0);
  await expect(page.locator('section')).not.toContainText('試算対象 0個');
});
