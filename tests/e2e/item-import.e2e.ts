import { expect, test, type Page } from '@playwright/test';
import * as XLSX from 'xlsx';
import { filePayload, goTo, openMasterKind, startEmpty, storageBytes, waitForPersistence } from './helpers.ts';
import { snapshotOf } from './conflict-helpers.ts';

const utf8 = (text: string) => new TextEncoder().encode(text);
const csv = (name: string, text: string) => filePayload(name, 'text/csv', utf8(text));
const good = '品番・コード,呼び名,単位,最小単位\n0012,架空取込部品1,個,\n,架空取込部品2,"m、個",0.1、1\n';

async function openImport(page: Page): Promise<void> {
  await startEmpty(page);
  await goTo(page, 'masters');
  await openMasterKind(page, '品目');
  await page.locator('#masters').getByRole('button', { name: '品目をファイルから取り込む', exact: true }).click();
  await expect(page.locator('#input [name=op]')).toHaveValue('masterItemImport');
}
const choose = (page: Page, file: ReturnType<typeof csv>) => page.locator('#input [name=itemImportFile]').setInputFiles(file);
const preview = (page: Page) => page.locator('#input [aria-live=polite]');

test('品目のひな形はExcelとCSVの見出しだけをコピーし、選択済みの一覧を保つ', async ({page}) => {
  await page.setViewportSize({width:390,height:800});
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {value:{
    writeText: async (text:string) => { document.body.dataset['copied'] = text; },
  }}));
  await openImport(page);
  const guide = page.getByRole('region',{name:'品目のひな形'});
  await expect(guide).toContainText('品番・コード',{timeout:1200});
  await expect(guide).toContainText('名称');
  await expect(guide).toContainText('単位');
  await guide.getByRole('button',{name:'Excel用の見出しをコピー'}).press('Enter');
  await expect(page.locator('body')).toHaveAttribute('data-copied','品番・コード\t呼び名\t単位');
  await choose(page,csv('items.csv',good));
  await expect(preview(page)).toContainText('登録できる2行');
  await guide.getByRole('button',{name:'CSV用の見出しをコピー'}).click();
  await expect(page.locator('body')).toHaveAttribute('data-copied','品番・コード,呼び名,単位');
  await expect(preview(page)).toContainText('登録できる2行');
  expect(await guide.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
});

test('品目のひな形はコピー禁止でも見出しを手動で選択できる', async ({page}) => {
  await page.addInitScript(() => Object.defineProperty(navigator,'clipboard',{value:undefined}));
  await openImport(page);
  const copy=page.getByRole('button',{name:'Excel用の見出しをコピー'});
  await expect(copy).toBeVisible({timeout:1200});
  await copy.click();
  const field=page.getByLabel('手動コピー用の見出し');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('品番・コード\t呼び名\t単位');
  expect(await field.evaluate((el:HTMLInputElement)=>el.selectionStart===0 && el.selectionEnd===el.value.length)).toBe(true);
});

test('別ファイルの取り込みには再選択後の担当者を記録する', async ({ page }) => {
  await openImport(page);
  const submit = page.getByRole('form', { name: '操作の入力' }).getByRole('button', { name: '記録する' });
  await choose(page, csv('bad.csv', '呼び名\n架空'));
  await expect(preview(page)).toContainText('見出しがない');
  await submit.click();
  await expect(page.getByRole('status')).toContainText('記録していない');
  await page.locator('#actor').selectOption('架空担当B');
  await choose(page, csv('good.csv', good));
  await expect(preview(page)).toContainText('登録できる2行');
  await submit.click();
  await waitForPersistence(page);
  expect((await snapshotOf(page)).ledger.history.at(-1)?.actor).toBe('架空担当B');
});

test('品目の取り込み: CSVを選ぶとxlsx bundleを読まずにプレビューが出て、記録すると台帳に入り、再読み込み後も残る', async ({ page }) => {
  const requested: string[] = [];
  page.on('request', (r) => requested.push(r.url()));
  await openImport(page);
  await choose(page, csv('items.csv', good));
  await expect(preview(page)).toContainText('登録できる2行・誤り0行');
  await expect(preview(page).getByRole('cell', { name: '0012', exact: true })).toBeVisible();
  expect(requested.some((u) => /xlsx\.js/.test(u))).toBe(false);
  await page.getByRole('form', { name: '操作の入力' }).getByRole('button', { name: '記録する' }).click();
  await waitForPersistence(page);
  await expect(page.getByRole('status')).toContainText('品目を2件登録した（items.csvから取り込み）');
  const items = (await snapshotOf(page)).ledger.masters.items;
  expect(items['0012']).toMatchObject({ code: '0012', name: '架空取込部品1', units: ['個'], unitSteps: { '個': 1 }, trial: true, source: null });
  expect(Object.values(items).find((m) => m.name === '架空取込部品2')).toMatchObject({ code: null, units: ['m', '個'], unitSteps: { m: 0.1, '個': 1 } });
  await page.reload();
  await goTo(page, 'masters');
  await openMasterKind(page, '品目');
  await expect(page.getByRole('table', { name: '品目の登録情報' })).toContainText('架空取込部品1');
  const history = (await snapshotOf(page)).ledger.history.filter((e) => e.kind === 'master');
  expect(history.map((e) => e.eventId).slice(-2)).toEqual([expect.stringMatching(/-i1$/), expect.stringMatching(/-i2$/)]);
  expect(history.at(-1)).toMatchObject({ reason: 'ファイルitems.csvの3行目から取り込み' });
});

test('品目の取り込み: 誤りのある行は理由つきで示され、記録しても台帳が変わらない', async ({ page }) => {
  await openImport(page);
  const before = await storageBytes(page);
  await choose(page, csv('bad.csv', '呼び名,単位\n,個\n架空取込部品3,個、個\n'));
  await expect(preview(page)).toContainText('登録できる0行・誤り2行');
  await expect(preview(page)).toContainText('呼び名を入力する');
  await page.getByRole('form', { name: '操作の入力' }).getByRole('button', { name: '記録する' }).click();
  await expect(page.getByRole('status')).toContainText('ファイルを直して選び直す');
  expect(await storageBytes(page)).toEqual(before);
});

test('品目の取り込み: Excelのエラーが1件あれば正常行も含めて記録しない', async ({ page }) => {
  await openImport(page);
  const before = await storageBytes(page);
  const sheet = XLSX.utils.aoa_to_sheet([['品番・コード', '呼び名', '単位'], ['0012', '架空A', '個'], ['0013', '架空B', '個']]);
  sheet['A3'] = { t: 'e', v: 0x2a };
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, '品目');
  const bytes = new Uint8Array(XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);
  await choose(page, filePayload('items.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bytes));
  await expect(preview(page)).toContainText('登録できる1行・誤り1行');
  await expect(preview(page)).toContainText('品番・コードのセルがExcelのエラー（#N/A）');
  await page.getByRole('form', { name: '操作の入力' }).getByRole('button', { name: '記録する' }).click();
  await expect(page.getByRole('status')).toContainText('誤り');
  expect(await storageBytes(page)).toEqual(before);
});

test('品目の取り込み: xlsxの書式つき数値は表示文字の先頭ゼロのまま登録される', async ({ page }) => {
  await openImport(page);
  const ws: XLSX.WorkSheet = {
    A1: { t: 's', v: '品番・コード' }, B1: { t: 's', v: '呼び名' }, C1: { t: 's', v: '単位' },
    A2: { t: 'n', v: 12, z: '0000' }, B2: { t: 's', v: '架空取込部品4' }, C2: { t: 's', v: '個' },
    '!ref': 'A1:C2',
  };
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, ws, '品目');
  const bytes = new Uint8Array(XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);
  await choose(page, filePayload('items.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bytes));
  await expect(preview(page)).toContainText('登録できる1行・誤り0行');
  await page.getByRole('form', { name: '操作の入力' }).getByRole('button', { name: '記録する' }).click();
  await waitForPersistence(page);
  expect((await snapshotOf(page)).ledger.masters.items['0012']).toMatchObject({ code: '0012', name: '架空取込部品4' });
});

test('品目の取り込み: 取りやめ・選び直し・別の操作・再読み込みの後はプレビューが残らず、台帳も変わらない', async ({ page }) => {
  await openImport(page);
  const before = await storageBytes(page);
  const form = page.getByRole('form', { name: '操作の入力' });
  const submit = form.getByRole('button', { name: '記録する' });
  await choose(page, csv('a.csv', good));
  await expect(preview(page)).toContainText('登録できる2行');
  await expect(submit).toHaveText('全2品目を記録する',{timeout:1200});
  await page.getByRole('button', { name: '取りやめる', exact: true }).click();
  await expect(preview(page)).toHaveText('');
  await expect(submit).toHaveText('記録する');
  expect(await storageBytes(page)).toEqual(before);
  await form.getByRole('button', { name: '記録する' }).click();
  await expect(page.getByRole('status')).toContainText('取り込むファイルを選ぶ');
  expect(await storageBytes(page)).toEqual(before);

  await choose(page, csv('a.csv', good));
  await expect(preview(page)).toContainText('登録できる2行');
  await choose(page, csv('b.csv', '呼び名,単位\n架空取込部品5,個\n架空取込部品6,\n'));
  await expect(preview(page)).toContainText('登録できる1行・誤り1行');
  await expect(submit).toHaveText('記録する');
  await choose(page, csv('b.csv', '呼び名,単位\n,\n架空取込部品5,個\n'));
  await expect(preview(page)).toContainText('飛ばした空の行1行');
  await expect(preview(page)).toContainText('登録できる1行');
  await expect(preview(page)).not.toContainText('架空取込部品1');
  await expect(submit).toHaveText('全1品目を記録する');
  // 行き先の移動は入力欄を変えないので、プレビューは残る。操作の切り替えで消える。
  await goTo(page, 'masters');
  await openMasterKind(page, '品目');
  page.once('dialog', (dialog) => void dialog.accept());
  await page.locator('#masters').getByRole('button', { name: '品目を登録', exact: true }).click();
  await expect(page.locator('#input [name=op]')).toHaveValue('masterItem');
  await expect(submit).toHaveText('記録する');
  await page.locator('#masters').getByRole('button', { name: '品目をファイルから取り込む', exact: true }).click();
  await expect(preview(page)).toHaveText('');

  await choose(page, csv('b.csv', '呼び名,単位\n架空取込部品5,個\n'));
  await expect(preview(page)).toContainText('登録できる1行');
  await page.reload();
  await goTo(page, 'masters');
  await openMasterKind(page, '品目');
  await expect(page.getByRole('table', { name: '品目の登録情報' })).not.toContainText('架空取込部品5');
  expect(Object.values((await snapshotOf(page)).ledger.masters.items).some((m) => m.name === '架空取込部品5')).toBe(false);
  await page.locator('#masters').getByRole('button', { name: '品目をファイルから取り込む', exact: true }).click();
  await expect(preview(page)).toHaveText('');
});

test('品目の取り込み: Shift_JISのCSVはUTF-8で保存し直すよう示し、プレビューを出さない', async ({ page }) => {
  await openImport(page);
  await choose(page, filePayload('sjis.csv', 'text/csv', new Uint8Array([0x8c, 0xc4, 0x82, 0xd1, 0x96, 0xbc, 0x2c, 0x92, 0x50, 0x88, 0xca])));
  await expect(preview(page)).toContainText('UTF-8');
  await expect(preview(page).getByRole('table')).toHaveCount(0);
});
