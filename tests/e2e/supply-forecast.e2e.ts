import { expect, test, type Locator, type Page } from '@playwright/test';
import { browserZoomProfile } from './browser-zoom-profile.mjs';
import { register } from '../../src/domain/ledger.ts';
import { recordRequest } from '../../src/domain/supply.ts';
import { generateTemplateNeeds } from '../../src/domain/template-needs.ts';
import { initial, serialize } from '../../src/ui/storage.ts';
import { decodeSnapshot } from '../../src/ui/storageparse.ts';
import { forecastExample } from '../fixtures/supply-forecast.ts';
import { answer, backupButton, downloadVia, goTo, launchAdvanced, pickFile, record, recorded, selectOperation, waitForApp } from './helpers.ts';
import { draftOf, sharedKeys, snapshotOf } from './conflict-helpers.ts';

declare const process: { env: { FUZZY_TRY_130?: string } };

async function openExample(page: Page, query = '', perSet = 1) {
  const { ledger, supply } = forecastExample(false,perSet);
  await page.goto('http://127.0.0.1:4182/' + query);
  await waitForApp(page);
  await page.evaluate(raw => {
    localStorage.setItem('fuzzy-stock/slot-A', raw);
    localStorage.setItem('fuzzy-stock/head', 'A');
  }, serialize(initial(ledger, supply)));
  await page.reload();
  await goTo(page, 'supply');
  return page.locator('#supply-forecast');
}

test('1台3個の端数を分納で繰り越し、使用可能な分だけで通常出庫候補を判定する', async ({page}) => {
  const panel = await openExample(page,'',3);
  const select = async (...ids:string[]) => {
    await page.locator('#supply').getByRole('button',{name:'この品目を試算'}).first().click();
    for (const id of ids) await panel.getByRole('checkbox',{name:new RegExp(id)}).check();
  };
  const receive = async (newId:string,value:string) => {
    await goTo(page,'stock');
    await recorded(page,'receive',{newId,item:'P',unit:'個',project:'common',location:'S1',basis:'counted',value},null);
    await page.reload();
    await goTo(page,'supply');
  };
  const before = await sharedKeys(page);
  await select('BOX130');
  await expect(panel).toContainText('10001　1台3個　43台分　端数1個');
  await panel.getByText('次便を試す',{exact:true}).click();
  await panel.getByLabel('予定数量').fill('23');
  const usable = panel.getByLabel('使用可能と仮定する数');
  await usable.fill('23');
  await expect(panel).toContainText('10002 はあと147個不足');
  await expect(panel).toContainText('見込みの不足 447個');
  await expect(panel).toContainText('10002　1台3個　0台分　端数0個　次便後の見込み 1台分　端数0個');
  await usable.clear();
  await expect(panel).not.toContainText('次便後の見込み 1台分');
  await expect(panel).toContainText('10001　1台3個　43台分　端数1個');
  await usable.fill('19');
  await expect(panel).toContainText('43台分　端数1個　次便後の見込み 49台分　端数2個',{timeout:1500});
  await expect(panel).toContainText('10001 はあと1個不足');
  await expect(panel).toContainText('見込みの不足 451個');
  await expect(panel).not.toContainText('10002 はあと147個不足');
  await usable.fill('20');
  await expect(panel).toContainText('43台分　端数1個　次便後の見込み 50台分　端数0個');
  await expect(panel).not.toContainText('次便後の見込み 49台分');
  await expect(panel).toContainText('残る不足 470個');
  await expect(panel).toContainText('見込みの不足 450個');
  await expect(panel).toContainText('通常出庫の再開候補（見込み） 10002');
  await expect(panel).toContainText('10001　1台3個　43台分　端数1個');
  await expect(panel.locator('tbody tr').first().locator('th,td')).toHaveText(['10001','150','130','20','一部充足','0','20','0']);
  expect(await sharedKeys(page)).toEqual(before);
  await receive('PART19','19');
  await select('BOX130','PART19');
  await expect(panel).toContainText('10001　1台3個　49台分　端数2個');
  await expect(panel).toContainText('10001 はあと1個不足');
  await expect(panel).toContainText('残る不足 451個');
  await expect(panel).not.toContainText('見込みの不足');
  await receive('LAST1','1');
  await select('BOX130','PART19','LAST1');
  await expect(panel).toContainText('10001　1台3個　50台分　端数0個');
  await expect(panel).toContainText('通常出庫の再開候補 10002');
  await expect(panel).toContainText('残る不足 450個');
  await expect(panel.locator('tbody tr').nth(1).locator('th,td')).toHaveText(['10002','150','0','150','未充足','0']);
});

test('同じタブの棚卸しで共通在庫が100個から99個に減ると再開候補を取り下げ、次便1個の見込みと区別する', async ({page}) => {
  test.setTimeout(60000);
  const panel = await openExample(page);
  const group = page.locator('#supply article[data-group="10003/P/個"]');
  const box = panel.getByRole('checkbox',{name:/BOX130/});
  const recount = async (value:string) => {
    await goTo(page,'stock');
    await record(page,'recount',{lot:'BOX130',value,causeUnknown:true},null);
    await answer(page,'included');
    await goTo(page,'supply');
    await expect(panel.getByRole('button',{name:'供給を試算する'})).toBeEnabled();
    await expect(panel.locator('table')).toHaveCount(0);
    await expect(panel).not.toContainText('通常出庫の再開候補');
  };
  const trial = async (value:string) => {
    await expect(group).toContainText('手配対象数 50個');
    await expect(group).toContainText(new RegExp('案件未割当の共通在庫.*'+value+'個'));
    await group.getByRole('button',{name:'この品目を試算'}).click();
    await expect(box).not.toBeChecked();
    await box.check();
    await expect(panel.getByLabel('BOX130 の配分元数量')).toHaveValue(value);
    await panel.getByText('次便を試す',{exact:true}).click();
    await expect(panel.getByLabel('予定数量')).toHaveValue('');
    await expect(panel.getByLabel('使用可能と仮定する数')).toHaveValue('');
  };
  await trial('130');
  await expect(panel).toContainText('10003 はあと20個不足');
  await recount('100');
  await trial('100');
  await expect(panel).toContainText('通常出庫の再開候補 10003');
  await panel.getByLabel('予定数量').fill('50');
  await panel.getByLabel('使用可能と仮定する数').fill('50');
  await expect(panel).toContainText('通常出庫の再開候補（見込み） 10004');
  await recount('99');
  const corrected = await sharedKeys(page);
  await trial('99');
  await expect(panel.locator('tbody td:nth-child(3)')).toHaveText(['50','49','0','0']);
  await expect(panel).toContainText('残る不足 101個');
  await panel.getByLabel('予定数量').fill('1');
  await panel.getByLabel('使用可能と仮定する数').fill('1');
  await expect(panel).toContainText('通常出庫の再開候補は未決　10002 はあと1個不足');
  await expect(panel).toContainText('通常出庫の再開候補（見込み） 10003');
  await expect(panel).toContainText('見込みの不足 100個');
  await expect(panel).not.toContainText('通常出庫の再開候補 10003');
  expect(await sharedKeys(page)).toEqual(corrected);
  await page.reload();
  await goTo(page,'supply');
  await trial('99');
  await expect(panel).toContainText('10002 はあと1個不足');
  expect(await sharedKeys(page)).toEqual(corrected);
});

test('共通在庫を実数0個に訂正したら試算の配分元から外し、次便だけを試せる', async ({page}) => {
  const panel = await openExample(page);
  await goTo(page,'stock');
  await record(page,'recount',{lot:'BOX130',value:'0',causeUnknown:true},null);
  await answer(page,'included');
  await goTo(page,'supply');
  const saved = await sharedKeys(page);
  await expect(page.locator('#supply [data-forecast-open]')).toHaveCount(0);
  await panel.getByRole('button',{name:'供給を試算する'}).click();
  await panel.getByLabel('品目・単位').selectOption(JSON.stringify(['P','個']));
  await expect(panel.getByRole('checkbox',{name:/BOX130/})).toHaveCount(0,{timeout:1200});
  await expect(panel).toContainText('選択できる共通在庫はありません');
  await panel.getByText('配分対象外の現物',{exact:true}).click();
  await expect(panel.locator('li').filter({hasText:'BOX130'})).toContainText(/0個.*残数なし/);
  await expect(panel).toContainText('残る不足 200個');
  await panel.getByText('次便を試す',{exact:true}).click();
  await panel.getByLabel('予定数量').fill('50');
  await panel.getByLabel('使用可能と仮定する数').fill('50');
  await expect(panel).toContainText('見込みの不足 150個');
  await expect(panel).toContainText('通常出庫の再開候補（見込み） 10002');
  expect(await sharedKeys(page)).toEqual(saved);
});

test('別タブの受け取りで試算を失効させ、再読込後に再試算する', async ({ page, context }) => {
  const panel = await openExample(page);
  const entry = page.locator('#supply').getByRole('button', { name: 'この品目を試算' }).first();
  await entry.click();
  await panel.getByRole('checkbox', { name: /BOX130/ }).check();
  await expect(panel).toContainText('残る不足 70個');
  const other = await context.newPage();
  await other.goto('/');
  await waitForApp(other);
  await recorded(other, 'receive', { newId:'EXTRA', item:'P', unit:'個', project:'common', location:'S1', basis:'counted', value:'170' }, null);
  await expect(panel.locator('table')).toHaveCount(0);
  await expect(panel.getByRole('button', { name:'供給を試算する' })).toBeDisabled();
  await expect(entry).toBeDisabled();
  await page.reload();
  await goTo(page, 'supply');
  await entry.click();
  for (const box of ['BOX130','EXTRA']) await panel.getByRole('checkbox', { name:new RegExp(box) }).check();
  await expect(panel).toContainText('残る不足 0個　未配分残 100個');
});

for (const hasDraft of [false,true]) test('別タブの現物訂正で次便試算を破棄し、未送信の記録だけを退避する '+(hasDraft?'下書きあり':'下書きなし'),async ({page,context}) => {
  test.setTimeout(60000);
  const panel = await openExample(page);
  if (hasDraft) {
    await goTo(page,'stock');
    const form = page.getByRole('form',{name:'操作の入力'});
    await selectOperation(form.locator('[name=op]'),'register');
    await form.locator('[name=newId]').fill('DRAFT-ONLY');
    await goTo(page,'supply');
  }
  const entry = page.locator('#supply').getByRole('button',{name:'この品目を試算'}).first();
  await entry.click();
  const box = panel.getByRole('checkbox',{name:/BOX130/});
  await box.check();
  await panel.getByText('次便を試す',{exact:true}).click();
  await panel.getByLabel('次便の予定日').fill('2031-08-17');
  await panel.getByLabel('予定数量').fill('170');
  await panel.getByLabel('使用可能と仮定する数').fill('170');
  await expect(panel).toContainText('見込みの余り 100個');
  const other = await context.newPage();
  await other.goto('/');
  await waitForApp(other);
  await record(other,'recount',{lot:'BOX130',value:'47',causeUnknown:true},null);
  await expect(panel).toContainText('見込みの余り 100個');
  await answer(other,'included');
  const corrected = await sharedKeys(other);
  await expect(entry).toBeDisabled();
  await expect(panel.locator('table')).toHaveCount(0);
  await expect(panel).not.toContainText('見込みの余り');
  if (hasDraft) {
    await expect.poll(()=>draftOf(page)).toContain('DRAFT-ONLY');
    expect(await draftOf(page)).not.toContain('2031-08-17');
  } else expect(await draftOf(page)).toBeNull();
  await page.reload();
  await waitForApp(page);
  expect(await sharedKeys(page)).toEqual(corrected);
  if (hasDraft) {
    const conflict = page.locator('#conflict');
    await expect(conflict).toContainText('DRAFT-ONLY');
    await goTo(page,'supply');
    await expect(entry).toBeDisabled();
    await goTo(page,'stock');
    await conflict.getByLabel('元入力を控えた').check();
    await conflict.getByLabel('最新記録から入力し直す').check();
    await conflict.getByLabel('理由').fill('架空の訂正を確認し、登録は保留');
    await conflict.getByLabel('最新の記録を確認した').check();
    await conflict.getByRole('button',{name:'「最新記録から入力し直す」で保存する'}).click();
    await expect(conflict).toContainText('確定済み');
    expect(await draftOf(page)).toBeNull();
  }
  const beforeTrial = await sharedKeys(page);
  await goTo(page,'supply');
  await expect(entry).toBeEnabled();
  await entry.click();
  await expect(box).not.toBeChecked();
  await box.check();
  await expect(panel.getByLabel('BOX130 の配分元数量')).toHaveValue('47');
  await expect(panel).toContainText('残る不足 153個');
  await expect(panel.locator('tbody td:nth-child(3)')).toHaveText(['47','0','0','0']);
  await panel.getByText('次便を試す',{exact:true}).click();
  await expect(panel.getByLabel('予定数量')).toHaveValue('');
  await expect(panel.getByLabel('次便の予定日')).toHaveValue('');
  expect(await sharedKeys(page)).toEqual(beforeTrial);
});

test('試算中にバックアップ復元を取り消すと仮入力を維持し、復元すると旧在庫と次便を破棄する',async ({page}) => {
  test.setTimeout(60000);
  const panel = await openExample(page);
  const original = await snapshotOf(page);
  const backup = await downloadVia(page,backupButton);
  await goTo(page,'stock');
  await recorded(page,'receive',{newId:'SECOND',item:'P',unit:'個',location:'S1',project:'common',basis:'counted',value:'170'},null);
  await goTo(page,'supply');
  const entry = page.locator('#supply').getByRole('button',{name:'この品目を試算'}).first();
  await entry.click();
  const first = panel.getByRole('checkbox',{name:/BOX130/});
  const second = panel.getByRole('checkbox',{name:/SECOND/});
  await first.check();
  await second.check();
  await expect(panel).toContainText('未配分残 100個');
  const toggle = panel.getByText('次便を試す',{exact:true});
  await toggle.click();
  const incoming = panel.getByLabel('予定数量');
  await incoming.fill('25');
  await panel.getByLabel('使用可能と仮定する数').fill('25');
  await expect(panel).toContainText('見込みの余り 125個');
  const beforeCancel = await sharedKeys(page);
  const duringTrial = await downloadVia(page,backupButton);
  const envelope = JSON.parse(new TextDecoder().decode(duringTrial.bytes));
  expect(envelope.snapshot).toBe(beforeCancel['fuzzy-stock/slot-'+beforeCancel['fuzzy-stock/head']]);
  expect(await sharedKeys(page)).toEqual(beforeCancel);
  const confirm = page.getByRole('region',{name:'復元の確認'});
  await pickFile(page,backup.path);
  await confirm.getByRole('button',{name:'やめる',exact:true}).click();
  await goTo(page,'supply');
  expect(await sharedKeys(page)).toEqual(beforeCancel);
  await expect(second).toBeChecked();
  await expect(incoming).toHaveValue('25');
  await expect(panel).toContainText('見込みの余り 125個');
  await pickFile(page,backup.path);
  await confirm.getByRole('button',{name:'復元する',exact:true}).click();
  await expect(page.locator('#management-feedback .notice')).toContainText('復元した（');
  await goTo(page,'supply');
  const restored = await snapshotOf(page);
  expect(restored.ledger).toEqual(original.ledger);
  expect(restored.supply).toEqual(original.supply);
  const saved = await sharedKeys(page);
  await expect(panel.locator('table')).toHaveCount(0);
  await expect(panel).not.toContainText('見込みの余り');
  await entry.click();
  await expect(second).toHaveCount(0);
  await expect(first).not.toBeChecked();
  await first.check();
  await expect(panel).toContainText('残る不足 70個');
  await toggle.click();
  await expect(incoming).toHaveValue('');
  await expect(panel.getByLabel('使用可能と仮定する数')).toHaveValue('');
  expect(await sharedKeys(page)).toEqual(saved);

  await pickFile(page,duringTrial.path);
  await confirm.getByRole('button',{name:'復元する',exact:true}).click();
  await expect(page.locator('#management-feedback .notice')).toContainText('復元した（');
  await page.reload();
  await goTo(page,'supply');
  await entry.click();
  await expect(first).not.toBeChecked();
  await expect(second).not.toBeChecked();
  await first.check();
  await second.check();
  await expect(panel).toContainText('未配分残 100個');
  await toggle.click();
  await expect(incoming).toHaveValue('');
  await expect(panel.getByLabel('使用可能と仮定する数')).toHaveValue('');
});

test('共通在庫が全て対象外なら現物の件数と理由を示し、返却待ち解除後も不良分を除く', async ({page}) => {
  test.setTimeout(60000);
  await page.setViewportSize({width:320,height:640});
  const panel = await openExample(page);
  const choices = panel.getByRole('group',{name:'今回使える共通在庫'});
  const inspect = async () => {
    await goTo(page,'supply');
    const saved = await sharedKeys(page);
    await panel.getByRole('button',{name:'供給を試算する'}).click();
    await panel.getByLabel('品目・単位').selectOption(JSON.stringify(['P','個']));
    return saved;
  };
  await goTo(page,'stock');
  await record(page,'split',{lot:'BOX130',childId:'HOLD30',basis:'counted',value:'30'},null);
  await answer(page,'notIncluded');
  await recorded(page,'hold',{lot:'HOLD30',reason:'defective'},null);
  await recorded(page,'hold',{lot:'HOLD30',reason:'returnPending'},null);
  await recorded(page,'hold',{lot:'BOX130',reason:'returnPending'},null);
  const held = await inspect();
  await expect(choices).toContainText('対象外2件',{timeout:1200});
  await expect(choices).toContainText('不良');
  await expect(choices).toContainText('返却待ち');
  expect((await choices.innerText()).match(/返却待ち/g)).toHaveLength(1);
  await expect(choices.getByRole('checkbox')).toHaveCount(0);
  await expect(panel).toContainText('残る不足 200個');
  expect(await sharedKeys(page)).toEqual(held);
  await goTo(page,'stock');
  await recorded(page,'release',{lot:'HOLD30',reason:'returnPending'},null);
  await recorded(page,'release',{lot:'BOX130',reason:'returnPending'},null);
  const released = await inspect();
  await expect(choices).not.toContainText('対象外2件');
  await expect(choices.getByRole('checkbox')).toHaveCount(1);
  await choices.getByRole('checkbox',{name:/BOX130/}).check();
  await panel.getByText('配分対象外の現物',{exact:true}).click();
  const excluded = panel.locator('li').filter({hasText:'HOLD30'});
  await expect(excluded).toContainText(/30個.*不良/);
  await expect(excluded).not.toContainText('返却待ち');
  await expect(panel).toContainText('残る不足 100個');
  expect(await sharedKeys(page)).toEqual(released);
});

test('共通在庫の一部を不良・返却待ちにし、解除と合流を経ても二重に配分しない',async ({page}) => {
  test.setTimeout(60000);
  const panel = await openExample(page);
  const entry = page.locator('#supply').getByRole('button',{name:'この品目を試算'}).first();
  const box = panel.getByRole('checkbox',{name:/BOX130/});
  const child = panel.getByRole('checkbox',{name:/HOLD30/});
  const splitOff = async (reasons:string[]) => {
    await goTo(page,'supply');
    const saved = await sharedKeys(page);
    await expect(panel.locator('table')).toHaveCount(0);
    await entry.click();
    await box.check();
    await expect(child).toHaveCount(0);
    await panel.getByText('配分対象外の現物',{exact:true}).click();
    const detail = panel.locator('li').filter({hasText:'HOLD30'});
    await expect(detail).toContainText('30個');
    for (const reason of reasons) await expect(detail).toContainText(reason);
    if (!reasons.includes('返却待ち')) await expect(detail).not.toContainText('返却待ち');
    await expect(panel).toContainText('試算対象 100個');
    await expect(panel).toContainText('残る不足 100個');
    await expect(panel.locator('tbody td:nth-child(3)')).toHaveText(['50','50','0','0']);
    expect(await sharedKeys(page)).toEqual(saved);
    await goTo(page,'stock');
  };
  await entry.click();
  await box.check();
  await expect(panel).toContainText('残る不足 70個');
  await goTo(page,'stock');
  await record(page,'split',{lot:'BOX130',childId:'HOLD30',basis:'counted',value:'30'},null);
  await answer(page,'notIncluded');
  await recorded(page,'hold',{lot:'HOLD30',reason:'defective'},null);
  await recorded(page,'hold',{lot:'HOLD30',reason:'returnPending'},null);
  await splitOff(['不良','返却待ち']);
  await recorded(page,'release',{lot:'HOLD30',reason:'returnPending'},null);
  await splitOff(['不良']);
  await recorded(page,'release',{lot:'HOLD30',reason:'defective'},null);
  await goTo(page,'supply');
  await entry.click();
  await expect(child).not.toBeChecked();
  await box.check();
  await expect(panel).toContainText('試算対象外 30個');
  await child.check();
  await expect(panel).toContainText('残る不足 70個');
  await goTo(page,'stock');
  await recorded(page,'merge',{lot:'HOLD30',target:'BOX130'},null);
  await page.reload();
  await goTo(page,'supply');
  await entry.click();
  await expect(child).toHaveCount(0);
  await box.check();
  await expect(panel).toContainText('試算対象 130個');
  await expect(panel).toContainText('残る不足 70個');
  await expect(panel.locator('tbody td:nth-child(3)')).toHaveText(['50','50','30','0']);
});

test('共通在庫が全量予備なら案件別の配分候補を消し、試算で除外理由を確認できる',async ({page}) => {
  const panel = await openExample(page);
  const supply = page.locator('#supply');
  const entry = supply.getByRole('button',{name:'この品目を試算'}).first();
  await entry.click();
  await panel.getByRole('checkbox',{name:/BOX130/}).check();
  await expect(panel).toContainText('残る不足 70個');
  await goTo(page,'stock');
  await recorded(page,'hold',{lot:'BOX130',reason:'spare'},null);
  await goTo(page,'supply');
  const saved = await sharedKeys(page);
  await expect(supply).not.toContainText('案件未割当の共通在庫');
  await expect(entry).toHaveCount(0);
  await panel.getByRole('button',{name:'供給を試算する'}).click();
  await panel.getByLabel('品目・単位').selectOption(JSON.stringify(['P','個']));
  await expect(panel).toContainText('選択できる共通在庫はありません');
  await expect(panel.getByRole('checkbox')).toHaveCount(0);
  await panel.getByText('配分対象外の現物',{exact:true}).click();
  await expect(panel.locator('li').filter({hasText:'BOX130'})).toContainText(/130個.*予備/);
  await expect(panel).toContainText('残る不足 200個');
  await panel.getByText('次便を試す',{exact:true}).click();
  await panel.getByLabel('予定数量').fill('170');
  await panel.getByLabel('使用可能と仮定する数').fill('170');
  await expect(panel).toContainText('見込みの不足 30個');
  expect(await sharedKeys(page)).toEqual(saved);
  await goTo(page,'stock');
  await expect(await record(page,'release',{lot:'BOX130',reason:'spare'},null)).toContainText('交換の理由');
  expect(await sharedKeys(page)).toEqual(saved);
  await recorded(page,'release',{lot:'BOX130',reason:'spare',note:'架空の交換用予備を共通在庫に戻す'},null);
  await goTo(page,'supply');
  await expect(panel.locator('table')).toHaveCount(0);
  await entry.click();
  const box = panel.getByRole('checkbox',{name:/BOX130/});
  await expect(box).not.toBeChecked();
  await box.check();
  await expect(panel).toContainText('残る不足 70個');
});

async function prepareInterruptedRestore(page:Page) {
  const panel = await openExample(page);
  const original = await snapshotOf(page);
  const backup = await downloadVia(page,backupButton);
  await goTo(page,'stock');
  await recorded(page,'requestRecord',{project:'10001',item:'P',unit:'個',quantity:'50',
    vendor:'架空材料管理',requestedOn:'2026-10-31',replyKind:'none'},null);
  await recorded(page,'receive',{newId:'SECOND',item:'P',unit:'個',location:'S1',project:'common',basis:'counted',value:'170'},null);
  const expanded = await snapshotOf(page);
  expect(Object.keys(expanded.supply.requests)).toHaveLength(1);
  await goTo(page,'supply');
  const entry = page.locator('#supply').getByRole('button',{name:'この品目を試算'}).first();
  const first = panel.getByRole('checkbox',{name:/BOX130/});
  const second = panel.getByRole('checkbox',{name:/SECOND/});
  await entry.click();
  await first.check();
  await second.check();
  await expect(panel).toContainText('未配分残 100個');
  await expect(panel).toContainText('重複の可能性');
  await pickFile(page,backup.path);
  const restore = page.getByRole('region',{name:'復元の確認'}).getByRole('button',{name:'復元する',exact:true});
  await expect(restore).toBeEnabled();
  return {restore,original,expanded,panel,entry};
}

for (const switched of [false,true]) test('復元の応答喪失から台帳・依頼・試算を同じ時点に戻す '+(switched?'切替後':'切替前'),async ({page}) => {
  test.setTimeout(60000);
  const {restore,original,expanded,panel,entry} = await prepareInterruptedRestore(page);
  // このページだけで切替直前または直後の書込応答と読戻しを失わせる。
  await page.evaluate(after => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key,value) {
      if (this !== localStorage || key !== 'fuzzy-stock/head') return write.call(this,key,value);
      if (after) write.call(this,key,value);
      Storage.prototype.getItem = () => { throw Error('架空の読戻し失敗'); };
      throw Error('架空の復元応答喪失');
    };
  },switched);
  await restore.click();
  const notice = page.locator('#save');
  await expect(notice).toContainText('架空の復元応答喪失');
  await goTo(page,'supply');
  await expect(panel.locator('table')).toHaveCount(0);
  await expect(entry).toBeDisabled();
  await expect(panel.getByRole('button',{name:'供給を試算する'})).toBeDisabled();
  await Promise.all([page.waitForEvent('load'),notice.getByRole('button',{name:'再読込する',exact:true}).click()]);
  await verifyInterruptedRestore(page,switched,switched ? original : expanded);
});

async function closeAtHeadSwitch(page:Page,restore:Locator,switched:boolean,loseReadback=false) {
  const context = page.context();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Debugger.enable');
  await page.evaluate(({after,loseReadback}) => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key,value) {
      if (this !== localStorage || key !== 'fuzzy-stock/head') return write.call(this,key,value);
      if (loseReadback) Storage.prototype.getItem = () => { throw Error('架空の読戻し失敗'); };
      if (!after) debugger;
      write.call(this,key,value);
      if (after) debugger;
    };
  },{after:switched,loseReadback});
  const paused = new Promise<void>(resolve => cdp.once('Debugger.paused',()=>resolve()));
  const click = restore.click().then(()=>null,(error:Error)=>error);
  await paused;
  const terminate = cdp.send('Runtime.terminateExecution');
  await cdp.send('Debugger.resume');
  await terminate;
  await page.close();
  const clickError = await click;
  if (clickError) expect(clickError.message).toMatch(/closed|terminated/i);
  const reopened = await context.newPage();
  // アプリが復旧処理を始める前に、同じ保存先の切替状況を読み取る。
  await reopened.route('**/restore-probe',route=>route.fulfill({contentType:'text/html',body:'<!doctype html>'}));
  await reopened.goto('/restore-probe');
  return reopened;
}

for (const switched of [false,true]) test('復元途中のタブを閉じて別タブで再起動 '+(switched?'切替後':'切替前'),async ({page}) => {
  test.setTimeout(60000);
  const {restore,original,expanded} = await prepareInterruptedRestore(page);
  const before = await sharedKeys(page);
  const previous = before['fuzzy-stock/head']!;
  const next = previous==='A'?'B':'A';
  const reopened = await closeAtHeadSwitch(page,restore,switched);
  const interrupted = await sharedKeys(reopened);
  expect(interrupted['fuzzy-stock/head']).toBe(switched ? next : previous);
  expect(interrupted['fuzzy-stock/slot-'+previous]).toBe(before['fuzzy-stock/slot-'+previous]);
  const replacement = decodeSnapshot(JSON.parse(interrupted['fuzzy-stock/slot-'+next]!));
  expect(replacement.revision).toBe(expanded.revision+1);
  expect(replacement.ledger).toEqual(original.ledger);
  expect(replacement.supply).toEqual(original.supply);
  expect(replacement.ops).toEqual(original.ops);
  await reopened.goto('/');
  await verifyInterruptedRestore(reopened,switched,switched ? original : expanded);
});

for (const switched of [false,true]) test('読込不能な台帳の明示復元をタブ終了で中断し読戻しも失敗 '+(switched?'切替後':'切替前'),async ({page}) => {
  test.setTimeout(60000);
  await openExample(page);
  const original = await snapshotOf(page);
  const backup = await downloadVia(page,backupButton);
  await goTo(page,'stock');
  await recorded(page,'receive',{newId:'SECOND',item:'P',unit:'個',location:'S1',project:'common',basis:'counted',value:'170'},null);
  await recorded(page,'requestRecord',{project:'10001',item:'P',unit:'個',quantity:'50',
    vendor:'架空材料管理',requestedOn:'2026-10-31',replyKind:'none'},null);
  await page.evaluate(()=>{
    localStorage.setItem('fuzzy-stock/head','C');
    localStorage.setItem('fuzzy-stock/pending','架空の破損した未確定操作');
  });
  const broken = await sharedKeys(page);
  await page.reload();
  const choose = async (tab:Page) => {
    await expect(tab.locator('#save')).toContainText('保存された記録を読み込めない');
    await pickFile(tab,backup.path,'バックアップから復元する');
    const confirmation = tab.getByRole('region',{name:'復元の確認'});
    await expect(confirmation).toContainText('読み込めない記録は消え');
    return confirmation.getByRole('button',{name:'復元する',exact:true});
  };
  const restore = await choose(page);
  const reopened = await closeAtHeadSwitch(page,restore,switched,true);
  const interrupted = await sharedKeys(reopened);
  expect({keys:Object.keys(interrupted),head:interrupted['fuzzy-stock/head']}).toMatchObject({
    keys:expect.arrayContaining(['fuzzy-stock/reset-recovery']),head:switched?'A':'C'
  });
  const recovery = JSON.parse(interrupted['fuzzy-stock/reset-recovery']!);
  expect(recovery.previousHead).toBe('C');
  expect(recovery.savedPending).toBe(broken['fuzzy-stock/pending']);
  expect(recovery.previousSlot).toBe(broken['fuzzy-stock/slot-'+recovery.slot]);
  expect(recovery.previousSlot).not.toBe(recovery.nextText);
  expect(interrupted['fuzzy-stock/slot-'+recovery.slot]).toBe(recovery.nextText);
  expect(interrupted['fuzzy-stock/head']).toBe(switched ? recovery.slot : 'C');
  expect(interrupted['fuzzy-stock/pending']).toBeUndefined();
  await reopened.goto('/');
  if (!switched) {
    const retry = await choose(reopened);
    expect(await sharedKeys(reopened)).toEqual(broken);
    await retry.click();
    await expect(reopened.getByRole('status').filter({hasText:'復元した'})).toBeVisible();
  }
  await verifyInterruptedRestore(reopened,true,original);
  expect((await sharedKeys(reopened))['fuzzy-stock/pending']).toBeUndefined();
});

async function verifyInterruptedRestore(page:Page,switched:boolean,expected:Awaited<ReturnType<typeof snapshotOf>>) {
  await waitForApp(page);
  const panel = page.locator('#supply-forecast');
  const entry = page.locator('#supply').getByRole('button',{name:'この品目を試算'}).first();
  const first = panel.getByRole('checkbox',{name:/BOX130/});
  const second = panel.getByRole('checkbox',{name:/SECOND/});
  const actual = await snapshotOf(page);
  expect(actual.ledger).toEqual(expected.ledger);
  expect(actual.supply).toEqual(expected.supply);
  expect(actual.ops).toEqual(expected.ops);
  const saved = await sharedKeys(page);
  expect(saved['fuzzy-stock/reset-recovery']).toBeUndefined();
  await goTo(page,'supply');
  await entry.click();
  await expect(first).not.toBeChecked();
  await first.check();
  if (switched) {
    await expect(second).toHaveCount(0);
    await expect(panel).not.toContainText('重複の可能性');
    await expect(panel).toContainText('残る不足 70個');
  } else {
    await second.check();
    await expect(panel).toContainText('重複の可能性');
    await expect(panel).toContainText('未配分残 100個');
  }
  expect(await sharedKeys(page)).toEqual(saved);
}

test('保存結果不明では元の試算を表示せず、保存の案内を優先する', async ({ page }) => {
  const panel = await openExample(page, '?test');
  await page.locator('#supply').getByRole('button', { name: 'この品目を試算' }).first().click();
  await panel.getByRole('checkbox', { name: /BOX130/ }).check();
  await expect(panel).toContainText('残る不足 70個');
  await page.evaluate(() => window.fuzzyStockTest!.loseResponseAt(1));
  await record(page, 'receive', { newId:'EXTRA', item:'P', unit:'個', project:'common', location:'S1', basis:'counted', value:'170' }, null);
  await expect(page.locator('#save')).toContainText('保存結果不明');
  await expect(panel.locator('table')).toHaveCount(0);
  await expect(panel.getByRole('button', { name:'供給を試算する' })).toBeDisabled();
  await expect(panel.getByRole('status')).toContainText('画面上部の保存の状態');
});

async function keyboardTrial(page: Page) {
  const panel = await openExample(page);
  const open = panel.getByRole('button', { name:'供給を試算する' });
  await open.press('Enter');
  await expect(panel.getByLabel('品目・単位')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Space');
  await page.keyboard.press('Tab');
  await expect(panel.getByLabel('BOX130 の配分元数量')).toBeFocused();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('300');
  await expect(panel).toContainText('上限は 130');
  await page.keyboard.press('Control+a');
  await page.keyboard.type('115');
  await expect(panel).toContainText('試算対象外 15個');
  await expect(panel).toContainText('残る不足 85個');
  const scroll = panel.locator('.table-scroll');
  if (await scroll.evaluate(el => el.scrollWidth > el.clientWidth)) {
    await page.keyboard.press('Tab');
    await expect(scroll).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => scroll.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
    await scroll.evaluate(el => { el.scrollLeft = el.scrollWidth; });
    await expect.poll(() => scroll.evaluate(el => {
      const left = el.getBoundingClientRect().left + el.clientLeft;
      return [...el.querySelectorAll('th:first-child')].every(th => Math.abs(th.getBoundingClientRect().left-left)<2);
    }),{timeout:1200}).toBe(true);
    await expect(scroll).toBeFocused();
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(open).toBeFocused();
  await expect(panel.locator('table')).toHaveCount(0);
}

for (const width of [390,1366]) test('試算をキーボードで操作する 幅' + width, async ({ page }) => {
  await page.setViewportSize({ width, height:768 });
  await keyboardTrial(page);
});

test('試算をキーボードで操作する 実Edge 200%', async ({}, info) => {
  const profile = await browserZoomProfile(info.outputPath('browser'), 2);
  const context = await launchAdvanced(profile, { channel:'msedge', headless:true, viewport:null, args:['--window-size=1366,768'] });
  try {
    const page = context.pages()[0]!;
    await keyboardTrial(page);
    expect(await page.evaluate(() => devicePixelRatio)).toBe(2);
  } finally { await context.close(); }
});

test('共通在庫300個を3か所から試算し、帳簿上の不足と区別する', async ({ page }) => {
  const at = '2026-10-31T09:00:00+09:00';
  const meta = { actor: '架空担当A', recordedAt: at, occurredAt: at };
  const state = generateTemplateNeeds(forecastExample(), { ...meta, eventId: 'gen5' },
    { templateId: 'kit', caseCode: '10005', count: 50, dueDate: null });
  let ledger = register(state.ledger, { ...meta, eventId: 'more' },
    { id: 'BOX170', item: 'P', unit: '個', project: { kind: 'common' }, location: 'S1' }, 'counted', 170);
  const q = { item: 'Q', unit: '個', location: 'S1' };
  ledger = register(ledger, { ...meta, eventId: 'caseQ' },
    { ...q, id: 'dedicatedQ', project: { kind: 'case', id: '10005' } }, 'counted', 1);
  ledger = register(ledger, { ...meta, eventId: 'commonQ' },
    { ...q, id: 'sharedQ', project: { kind: 'common' } }, 'label', 12);
  await page.goto('/');
  await waitForApp(page);
  await page.evaluate(raw => {
    localStorage.setItem('fuzzy-stock/slot-A', raw);
    localStorage.setItem('fuzzy-stock/head', 'A');
  }, serialize(initial(ledger, state.supply)));
  await page.reload();
  await goTo(page, 'supply');
  await page.locator('[name=case-project]').selectOption('10005');
  const before = await sharedKeys(page);
  const supply = page.locator('#supply article[data-group="10005/P/個"]');
  await expect(supply).toContainText('不足 50個');
  await expect(supply).toContainText('手配対象数 50個');
  const panel = page.locator('#supply-forecast');
  for (const area of [supply, page.locator('#case article[data-item=P]'), page.locator('#followup tr[data-item=P]').filter({ hasText: '10005' })]) {
    await expect(area).toContainText(/案件未割当の共通在庫.*300個/);
    const open = area.getByRole('button', { name: 'この品目を試算' });
    await open.click();
    await expect(panel.getByLabel('品目・単位')).not.toHaveValue('');
    await expect(panel.getByRole('checkbox', { name: /BOX130/ })).not.toBeChecked();
    await panel.getByRole('button', { name: '試算を閉じる' }).click();
    await expect(open).toBeFocused();
  }
  await page.locator('#case article[data-item=Q]').getByRole('button', { name: 'この品目を試算' }).click();
  await expect(panel.getByLabel('品目・単位')).toHaveValue(JSON.stringify(['Q','個']));
  await expect(panel).toContainText('必要明細がありません');
  await panel.getByRole('button', { name: '試算を閉じる' }).click();
  expect(await sharedKeys(page)).toEqual(before);
  await page.locator('#supply').getByRole('button', { name: '受け取り', exact: true }).click();
  await expect(page.locator('#input [name=newId]')).toBeVisible();
  await expect(page.locator('#input [name=r1request]')).toBeHidden();
  await recorded(page, 'receive', { newId: 'extra', item: 'P', unit: '個', location: 'S1',
    project: 'common', basis: 'counted', value: '10' }, null);
  await goTo(page, 'supply');
  await expect(supply).toContainText(/案件未割当の共通在庫.*310個/);
});

test('供給試算 1.5 既存画面で未送信の記録と保存内容を保つ', async ({ page }) => {
  const { ledger, supply: base } = forecastExample();
  const at = '2026-10-31T09:00:00+09:00';
  const supply = recordRequest(base, ledger.masters, { actor:'架空担当A', eventId:'order', occurredAt:at, recordedAt:at },
    { project:{ kind:'case', id:'10001' }, item:'P', unit:'個', quantity:50, vendor:'架空手配先',
      requestedOn:'2026-10-31', reply:{ kind:'none' } });
  await page.goto('/');
  await waitForApp(page);
  await page.evaluate(raw => {
    localStorage.setItem('fuzzy-stock/slot-A', raw);
    localStorage.setItem('fuzzy-stock/head', 'A');
  }, serialize(initial(ledger, supply)));
  await page.reload();
  await goTo(page, 'stock');
  const form = page.getByRole('form', { name: '操作の入力' });
  await selectOperation(form.locator('[name=op]'), 'register');
  const draft = form.locator('[name=newId]');
  await draft.fill('架空の下書き');
  await goTo(page, 'supply');
  const before = await sharedKeys(page);
  const history = (await snapshotOf(page)).ledger.history;
  const group = page.locator('#supply article[data-group="10001/P/個"]');
  await expect(group).toContainText('依頼の未着 50個');
  const panel = page.locator('#supply-forecast');
  await panel.getByRole('button', { name: '供給を試算する' }).click({ timeout: 4000 });
  await panel.getByLabel('品目・単位').selectOption({ index: 1 });
  await expect(panel).not.toContainText('重複の可能性');
  await panel.getByRole('checkbox', { name: /BOX130/ }).check();
  await expect(panel).toContainText('残る不足 70個');
  await expect(panel).toContainText('10001　依頼 order　未着 50個　重複の可能性');
  await panel.getByLabel('BOX130 の配分元数量').fill('115');
  await group.getByRole('button', { name: 'この品目を試算' }).click();
  await expect(panel.getByLabel('BOX130 の配分元数量')).toHaveValue('115');
  await expect(panel).toContainText('残る不足 85個');
  await panel.getByRole('button', { name: '試算を閉じる' }).click();
  expect(await sharedKeys(page)).toEqual(before);
  expect((await snapshotOf(page)).ledger.history).toEqual(history);
  await expect(group).toContainText('依頼の未着 50個');
  await goTo(page, 'stock');
  await expect(draft).toHaveValue('架空の下書き');
});

test('供給試算 1.6 架空の4案件に130個を配分する', async ({ page }) => {
  const { ledger, supply } = forecastExample();
  const raw = serialize(initial(ledger, supply));
  await page.goto('/');
  await waitForApp(page);
  await page.evaluate(value => {
    localStorage.setItem('fuzzy-stock/slot-A', value);
    localStorage.setItem('fuzzy-stock/head', 'A');
  }, raw);
  await page.reload();
  await goTo(page, 'supply');
  const before = await sharedKeys(page);
  expect(before['fuzzy-stock/slot-A']).toBe(raw);
  const panel = page.getByRole('region', { name: '供給試算' });
  await panel.getByRole('button', { name: '供給を試算する' }).click();
  await panel.getByLabel('品目・単位').selectOption({ index: 1 });
  const box = panel.getByRole('checkbox', { name: /BOX130/ });
  await expect(box).not.toBeChecked();
  await box.check();
  const rows = panel.locator('tbody tr');
  await expect(rows).toHaveCount(4);
  for (const [index, amount] of [50,50,30,0].entries()) {
    await expect(rows.nth(index).locator('th, td')).toHaveText([String(10001+index), '50', String(amount), String(50-amount),
      amount === 50 ? '充足' : amount ? '一部充足' : '未充足', '0']);
  }
  await expect(panel).toContainText('残る不足 70個　未配分残 0個');
  expect(await sharedKeys(page)).toEqual(before);
  const snapshot = await snapshotOf(page);
  expect(snapshot.ledger.history).toEqual(ledger.history);
  expect(snapshot.supply.log).toEqual(supply.log);
  // 手動確認時だけ、この独立したEdgeの画面を閉じるまで残す。
  if (process.env.FUZZY_TRY_130 === '1') {
    test.setTimeout(0);
    await page.waitForEvent('close', { timeout: 0 });
  }
});
