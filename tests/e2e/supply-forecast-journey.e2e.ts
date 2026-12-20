import { expect, test, type Page } from '@playwright/test';
import { answer, goTo, record, recorded, selectOperation, waitForApp, waitForPersistence } from './helpers.ts';
import { sharedKeys, snapshotOf } from './conflict-helpers.ts';

const form = (page: Page) => page.getByRole('form',{name:'操作の入力'});

async function save(page: Page) {
  await form(page).getByRole('button',{name:'記録する',exact:true}).click();
  await waitForPersistence(page);
  await expect(page.locator('#input > [role=status]')).toContainText('記録した');
}

async function setup(page: Page, name = '架空部品表') {
  await setupMasters(page,'個');
  return createTemplate(page,name);
}

async function setupMasters(page: Page, units: string) {
  await page.goto('/');
  await waitForApp(page);
  const blank = await snapshotOf(page);
  expect(blank.ledger.lots).toEqual({});
  expect(blank.ledger.masters.items).toEqual({});
  expect(blank.supply.needs).toEqual({});
  expect(blank.supply.requests).toEqual({});
  await recorded(page,'masterActor',{name:'架空担当'});
  await recorded(page,'masterLocation',{code:'S1',name:'架空棚',inScope:'true'});
  await recorded(page,'masterItem',{code:'P',name:'架空部品',units});
  await recorded(page,'masterItem',{code:'R',name:'架空製品',units:'台'});
}

async function createTemplate(page: Page, name: string, perSet = '1', second?: {item:string; unit:string; quantity:string}) {
  const before = (await snapshotOf(page)).supply.receiptTemplates;
  const input = form(page);
  await selectOperation(input.locator('[name=op]'),'templateSave');
  await input.locator('[name=templateName]').fill(name);
  await input.locator('[name=templateProduct]').selectOption('R');
  await input.locator('[name=templateProductUnit]').selectOption('台');
  await input.locator('[name=t0item]').selectOption('P');
  await input.locator('[name=t0unit]').selectOption('個');
  await input.locator('[name=t0perSet]').fill(perSet);
  await input.locator('[name=t0location]').selectOption('S1');
  if (second) {
    await input.getByRole('button',{name:'明細を追加',exact:true}).click();
    await input.locator('[name=t1item]').selectOption(second.item);
    await input.locator('[name=t1unit]').selectOption(second.unit);
    await input.locator('[name=t1perSet]').fill(second.quantity);
    await input.locator('[name=t1location]').selectOption('S1');
  }
  await save(page);
  const added = Object.values((await snapshotOf(page)).supply.receiptTemplates).filter(t=>!Object.hasOwn(before,t.id));
  expect(added).toHaveLength(1);
  return added[0]!.id;
}

async function generate(page: Page, template: string, code: string, count = 50, required = count) {
  await goTo(page,'stock');
  const input = form(page);
  await selectOperation(input.locator('[name=op]'),'templateNeedGenerate');
  await input.locator('[name=needTemplate]').selectOption(template);
  await input.locator('[name=needCase]').fill(code);
  await input.locator('[name=needCount]').fill(String(count));
  await input.getByRole('button',{name:'必要明細をプレビュー'}).click();
  await expect(input.getByRole('table',{name:'生成する必要明細'}).getByRole('cell',{name:required+'個',exact:true})).toBeVisible();
  await input.locator('[name=needConfirmed]').check();
  await save(page);
}

async function compare(page: Page, amounts: number[], gap: number, left: number) {
  await goTo(page,'supply');
  const saved = await sharedKeys(page);
  const panel = page.locator('#supply-forecast');
  await page.locator('#supply').getByRole('button',{name:'この品目を試算'}).first().click();
  const boxes = panel.getByRole('checkbox');
  await expect(boxes).toHaveCount(amounts.reduce((sum,n) => sum+n,0) === 130 ? 1 : 2);
  for (const box of await boxes.all()) {
    await expect(box).not.toBeChecked();
    await box.check();
  }
  await expect(panel.locator('tbody td:nth-child(3)')).toHaveText(amounts.map(String));
  await expect(panel).toContainText('残る不足 '+gap+'個　未配分残 '+left+'個');
  await expect(panel.locator('p').filter({hasText:'未着 50個'})).toHaveCount(4);
  return {panel,finish:async () => {
    await panel.getByRole('button',{name:'試算を閉じる'}).click();
    expect(await sharedKeys(page)).toEqual(saved);
  }};
}

test('検査案件を20台から19台・21台へ変更すると古い再開候補と次便を消し、端数を再計算する', async ({page}) => {
  test.setTimeout(60000);
  const template = await setup(page,'架空検査');
  await generate(page,template,'740200',20);
  await generate(page,template,'740201',20);
  await generate(page,template,'740202',10);
  await recorded(page,'receive',{item:'P',unit:'個',location:'S1',basis:'counted',
    newId:'Shared40',project:'common',value:'40'},'08:00');
  const panel = page.locator('#supply-forecast');
  const trial = async (middle:number, amounts:string[]) => {
    await goTo(page,'supply');
    const saved = await sharedKeys(page);
    await expect(panel.getByRole('table')).toHaveCount(0);
    await expect(panel).not.toContainText('通常出庫の再開候補');
    await panel.getByRole('button',{name:'供給を試算する'}).click();
    await panel.getByLabel('品目・単位').selectOption(JSON.stringify(['P','個']));
    const box = panel.getByRole('checkbox',{name:/Shared40/});
    await expect(box).not.toBeChecked();
    await box.check();
    await expect(panel.locator('tbody th')).toHaveText(['740200','740201','740202']);
    await expect(panel.locator('tbody td:nth-child(2)')).toHaveText(['20',String(middle),'10']);
    await expect(panel.locator('tbody td:nth-child(3)')).toHaveText(amounts);
    await panel.getByText('次便を試す',{exact:true}).click();
    await expect(panel.getByLabel('予定数量')).toHaveValue('');
    await expect(panel.getByLabel('使用可能と仮定する数')).toHaveValue('');
    await panel.getByLabel('予定数量').fill('1');
    await panel.getByLabel('使用可能と仮定する数').fill('1');
    expect(await sharedKeys(page)).toEqual(saved);
  };
  const revise = async (count:string) => {
    await goTo(page,'stock');
    const input = form(page);
    await selectOperation(input.locator('[name=op]'),'templateNeedEdit');
    await input.locator('[name=needProject]').selectOption('740201');
    await input.locator('[name=needAction]').selectOption('recalculate');
    await input.locator('[name=needCount]').fill(count);
    await input.locator('[name=needReason]').fill('架空の検査対象台数の変更');
    await input.getByRole('button',{name:'変更をプレビュー'}).click();
    await input.locator('[name=needConfirmed]').check();
    await save(page);
  };
  await trial(20,['20','20','0']);
  await expect(panel).toContainText('通常出庫の再開候補 740202');
  await expect(panel).toContainText('通常出庫の再開候補（見込み）は未決　740202 はあと9個不足');
  await revise('19');
  await trial(19,['20','19','1']);
  await expect(panel).toContainText('通常出庫の再開候補は未決　740202 はあと9個不足');
  await expect(panel).toContainText('通常出庫の再開候補（見込み）は未決　740202 はあと8個不足');
  await revise('21');
  await trial(21,['20','20','0']);
  await expect(panel).toContainText('通常出庫の再開候補は未決　740201 はあと1個不足');
  await expect(panel).toContainText('通常出庫の再開候補（見込み） 740202');
  await page.reload();
  await waitForApp(page);
  await trial(21,['20','20','0']);
  await expect(panel).toContainText('通常出庫の再開候補は未決　740201 はあと1個不足');
  await expect(panel).toContainText('通常出庫の再開候補（見込み） 740202');
  await revise('20');
  await trial(20,['20','20','0']);
  await expect(panel).toContainText('通常出庫の再開候補 740202');
  await expect(panel).toContainText('残る不足 10個');
});

test('桁違いと安全整数を超える連続案件を逆順に登録しても、実在する案件だけを再開候補にする', async ({page}) => {
  test.setTimeout(60000);
  const template = await setup(page);
  const codes = ['98','100','9007199254740992','9007199254740993'];
  for (const code of [...codes].reverse()) await generate(page,template,code);
  const part = {item:'P',unit:'個',location:'S1',basis:'counted',project:'common'};
  await recorded(page,'receive',{...part,newId:'Common100',value:'100'},'08:00');
  const panel = page.locator('#supply-forecast');
  const open = async () => {
    await goTo(page,'supply');
    const saved = await sharedKeys(page);
    await panel.getByRole('button',{name:'供給を試算する'}).click();
    await panel.getByLabel('品目・単位').selectOption(JSON.stringify(['P','個']));
    await panel.getByRole('checkbox',{name:/Common100/}).check();
    await expect(panel.locator('tbody th')).toHaveText(codes);
    return saved;
  };
  const saved = await open();
  await expect(panel.locator('tbody td:nth-child(3)')).toHaveText(['50','50','0','0']);
  await expect(panel).toContainText('通常出庫の再開候補 9007199254740992');
  await panel.getByText('次便を試す',{exact:true}).click();
  await panel.getByLabel('予定数量').fill('100');
  const usable = panel.getByLabel('使用可能と仮定する数');
  await usable.fill('49');
  await expect(panel).toContainText('通常出庫の再開候補（見込み）は未決　9007199254740992 はあと1個不足');
  await usable.fill('50');
  await expect(panel).toContainText('通常出庫の再開候補（見込み） 9007199254740993');
  await usable.fill('100');
  await expect(panel).toContainText('次の案件が未登録');
  await expect(panel).not.toContainText('9007199254740994');
  await expect(panel).not.toContainText('通常出庫の再開候補（見込み） 9007199254740993');
  await expect(panel).toContainText('通常出庫の再開候補 9007199254740992');
  await usable.fill('50');
  await panel.getByRole('button',{name:'試算を閉じる'}).click();
  expect(await sharedKeys(page)).toEqual(saved);
  await goTo(page,'stock');
  await recorded(page,'receive',{...part,newId:'Arrival50',value:'50'},'08:10');
  await page.reload();
  await waitForApp(page);
  const received = await open();
  await panel.getByRole('checkbox',{name:/Arrival50/}).check();
  await expect(panel.locator('tbody td:nth-child(3)')).toHaveText(['50','50','50','0']);
  await expect(panel).toContainText('通常出庫の再開候補 9007199254740993');
  await expect(panel).toContainText('残る不足 50個');
  await expect(panel).not.toContainText('通常出庫の再開候補（見込み）');
  expect(await sharedKeys(page)).toEqual(received);
});

test('案件IDの訂正後は専用分を元の案件に残し、利用停止中の案件を飛ばして再開候補を出さない', async ({page}) => {
  test.setTimeout(60000);
  const template = await setup(page);
  for (const code of ['10001','10002','10003']) await generate(page,template,code);
  const part = {item:'P',unit:'個',location:'S1',basis:'counted'};
  await recorded(page,'receive',{...part,newId:'Dedicated15',project:'10001',value:'15'},'08:00');
  await recorded(page,'requestRecord',{project:'10001',item:'P',unit:'個',quantity:'35',
    vendor:'架空材料管理',requestedOn:'2026-10-31',replyKind:'none'},'08:02');
  await recorded(page,'receive',{...part,newId:'Common50',project:'common',value:'50'},'08:05');
  const panel = page.locator('#supply-forecast');
  const pending = panel.locator('p').filter({hasText:'依頼先「架空材料管理」'});
  const inspect = async () => {
    await goTo(page,'supply');
    const saved = await sharedKeys(page);
    await panel.getByRole('button',{name:'供給を試算する'}).click();
    await panel.getByLabel('品目・単位').selectOption(JSON.stringify(['P','個']));
    await panel.getByRole('checkbox',{name:/Common50/}).check();
    return async () => {
      await panel.getByRole('button',{name:'試算を閉じる'}).click();
      expect(await sharedKeys(page)).toEqual(saved);
      await goTo(page,'stock');
    };
  };
  const initial = await inspect();
  await expect(panel.locator('tbody th')).toHaveText(['10001','10002','10003']);
  await expect(panel.locator('tbody td:nth-child(3)')).toHaveText(['35','15','0']);
  await expect(panel).toContainText('10002 はあと35個不足');
  await expect(pending).toContainText(/^10001\s+依頼 .*未着 35個\s+重複の可能性/);
  await initial();
  await recorded(page,'masterCode',{target:'case:10001',code:'010004',reason:'架空の案件ID訂正'},'08:10');
  const checkOrder = async () => {
    const close = await inspect();
    await expect(panel.locator('tbody th')).toHaveText(['10002','10003','010004']);
    await expect(panel.locator('tbody td:nth-child(3)')).toHaveText(['50','0','0']);
    await expect(panel.locator('tbody td:nth-child(4)')).toHaveText(['0','50','35']);
    await expect(panel).toContainText('通常出庫の再開候補 10003');
    await expect(pending).toContainText(/^010004\s+依頼 .*未着 35個/);
    await expect(pending).not.toContainText('重複の可能性');
    await panel.getByText('次便を試す',{exact:true}).click();
    await panel.getByLabel('予定数量').fill('50');
    await panel.getByLabel('使用可能と仮定する数').fill('50');
    await expect(panel).toContainText('通常出庫の再開候補（見込み）は未決　010004 はあと35個不足');
    await expect(pending).toContainText('未着 35個');
    await close();
  };
  await checkOrder();
  await recorded(page,'masterDeactivate',{target:'case:10003',reason:'架空の保留'},'08:15');
  const stopped = await inspect();
  await expect(panel).toContainText('10003 は利用停止中です');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel).not.toContainText('通常出庫の再開候補');
  await stopped();
  await recorded(page,'masterReactivate',{target:'case:10003',reason:'架空の保留解除'},'08:20');
  await page.reload();
  await waitForApp(page);
  await checkOrder();
});

test('0.1kg刻みの分納で端数を保ち、0.9kgに届いた時点で次の案件を再開候補にする', async ({page}) => {
  test.setTimeout(60000);
  await setupMasters(page,'個');
  await recorded(page,'masterItem',{code:'D',name:'架空材料',units:'kg','unitStep-kg':'0.1'});
  const kit = await createTemplate(page,'架空小数セット','1',{item:'D',unit:'kg',quantity:'0.3'});
  await generate(page,kit,'10001',3);
  await generate(page,kit,'10002',3);
  for (const quantity of ['0.1','0.2']) {
    await recorded(page,'requestRecord',{project:'10001',item:'D',unit:'kg',quantity,
      vendor:'架空材料管理',requestedOn:'2026-10-31',replyKind:'none'},null);
  }
  const receive = async (newId:string,value:string) => {
    await recorded(page,'receive',{newId,item:'D',unit:'kg',project:'common',location:'S1',basis:'counted',value},null);
    await page.reload();
    await waitForApp(page);
    await goTo(page,'supply');
  };
  const panel = page.locator('#supply-forecast');
  const open = page.locator('#supply article[data-group="10001/D/kg"]').getByRole('button',{name:'この品目を試算'});
  const first = panel.getByRole('checkbox',{name:/BULK/});
  await receive('BULK','0.8');
  const before = await sharedKeys(page);
  await open.click({timeout:3000});
  await first.check();
  const picked = panel.getByLabel('BULK の配分元数量');
  await expect(picked).toHaveAccessibleName('BULK の配分元数量（kg）',{timeout:1000});
  await expect(picked).toHaveAttribute('inputmode','decimal');
  await picked.fill('0.3');
  await expect(panel).toContainText('10001　1台0.3kg　1台分　端数0kg');
  await expect(panel).toContainText('10001 はあと0.6kg不足');
  await expect(panel).toContainText('残る不足 1.5kg');
  const summary = panel.locator('p').filter({hasText:'未着合計'});
  await picked.fill('0.7');
  await expect(summary).toHaveText('10001　未着合計 0.3kg　配分後の不足 0.2kg　重複の可能性　未着が不足を0.1kg上回ります');
  await picked.fill('0.6');
  await expect(summary).toHaveText('10001　未着合計 0.3kg　配分後の不足 0.3kg');
  await expect(panel).not.toContainText('重複の可能性');
  await picked.fill('0.9');
  await expect(panel.getByRole('alert')).toContainText('BULK の上限は 0.8kg');
  await expect(summary).toHaveCount(0);
  await expect(panel.getByRole('table')).toHaveCount(0);
  await picked.fill('0.8');
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(panel).toContainText('10001　1台0.3kg　2台分　端数0.2kg');
  await expect(panel).toContainText('10001 はあと0.1kg不足');
  await expect(panel).toContainText('残る不足 1kg');
  await panel.getByText('次便を試す',{exact:true}).click();
  const amount = panel.getByLabel('予定数量（kg）');
  const usable = panel.getByLabel('使用可能と仮定する数（kg）');
  await expect(amount).toHaveAttribute('inputmode','decimal');
  await amount.fill('0.1');
  await usable.fill('0.05');
  await expect(panel.getByRole('alert')).toContainText('最小単位0.1');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await usable.fill('0.1');
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(panel).toContainText('通常出庫の再開候補（見込み） 10002');
  await expect(panel).toContainText('見込みの不足 0.9kg');
  await expect(panel).toContainText('2台分　端数0.2kg　次便後の見込み 3台分　端数0kg',{timeout:1500});
  await expect(panel).toContainText('10001 はあと0.1kg不足');
  await expect(summary).toHaveText('10001　未着合計 0.3kg　配分後の不足 0.1kg　重複の可能性　未着が不足を0.2kg上回ります');
  await expect(panel.locator('p').filter({hasText:'次便分の照合'})).toHaveText([
    '10001　次便分の照合　次便から0.1kgを配分する見込み　未着0.3kgと同じ手配か確認してください。',
  ],{timeout:1200});
  expect(await sharedKeys(page)).toEqual(before);
  await goTo(page,'stock');
  await receive('TOPUP','0.1');
  await open.click();
  await first.check();
  await panel.getByRole('checkbox',{name:/TOPUP/}).check();
  await expect(panel).toContainText('10001　1台0.3kg　3台分　端数0kg');
  await expect(panel).toContainText('通常出庫の再開候補 10002');
  await expect(panel).toContainText('残る不足 0.9kg');
  await expect(panel.locator('tbody td:nth-child(3)')).toHaveText(['0.9','0']);
  await expect(summary).toHaveText('10001　未着合計 0.3kg　配分後の不足 0kg　重複の可能性　未着が不足を0.3kg上回ります');
});

test('3箱の小数配分で2件目の端数を保ち、次便と手元の再開候補を区別する', async ({page}) => {
  test.setTimeout(60000);
  await setupMasters(page,'個');
  await recorded(page,'masterItem',{code:'D',name:'架空材料',units:'kg','unitStep-kg':'0.1'});
  const kit = await createTemplate(page,'架空材料セット','1',{item:'D',unit:'kg',quantity:'0.3'});
  for (const id of ['10003','10001','10002']) await generate(page,kit,id,3);
  for (const [newId,value] of [['LOT7','0.7'],['LOT8','0.8'],['LOT3','0.3']] as const) {
    await goTo(page,'stock');
    await recorded(page,'receive',{newId,item:'D',unit:'kg',project:'common',location:'S1',basis:'counted',value},null);
  }
  const saved = await sharedKeys(page);
  await goTo(page,'supply');
  const panel = page.locator('#supply-forecast');
  const open = page.locator('#supply article[data-group="10001/D/kg"]').getByRole('button',{name:'この品目を試算'});
  await open.click();
  for (const id of ['LOT3','LOT8','LOT7']) await panel.getByRole('checkbox',{name:new RegExp(id)}).check();
  const picked = panel.getByLabel('LOT3 の配分元数量');
  await picked.fill('0.2');
  await expect(panel.locator('tbody th')).toHaveText(['10001','10002','10003']);
  await expect(panel.locator('tbody td:nth-child(3)')).toHaveText(['0.9','0.8','0']);
  await expect(panel).toContainText('10002　1台0.3kg　2台分　端数0.2kg');
  await expect(panel).toContainText('10002 はあと0.1kg不足');
  await expect(panel).toContainText('残る不足 1kg');
  await panel.getByText('次便を試す',{exact:true}).click();
  await panel.getByLabel('予定数量（kg）').fill('0.3');
  await panel.getByLabel('使用可能と仮定する数（kg）').fill('0.1');
  await expect(panel).toContainText('通常出庫の再開候補（見込み） 10003');
  await expect(panel.locator('tbody td:last-child')).toHaveText(['0','0','0.9']);
  await expect(panel).toContainText('10002 はあと0.1kg不足');
  await picked.fill('0.25');
  await expect(panel.getByRole('alert')).toContainText('最小単位0.1');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel).not.toContainText('通常出庫の再開候補');
  await picked.fill('0.3');
  await expect(panel).toContainText('通常出庫の再開候補 10003');
  await expect(panel).toContainText('10002　1台0.3kg　3台分　端数0kg');
  await expect(panel).toContainText('10003 はあと0.8kg不足');
  await expect(panel.locator('tbody td:nth-child(3)')).toHaveText(['0.9','0.9','0']);
  await expect(panel.locator('tbody td:last-child')).toHaveText(['0','0','0.8']);
  expect(await sharedKeys(page)).toEqual(saved);
  await page.reload();
  await waitForApp(page);
  await goTo(page,'supply');
  await open.click();
  await expect(panel.getByRole('checkbox',{checked:true})).toHaveCount(0);
  await expect(panel).toContainText('残る不足 2.7kg');
  expect(await sharedKeys(page)).toEqual(saved);
});

test('同じ品目の個と袋で共通在庫・依頼・次便を別々に試算する', async ({page}) => {
  test.setTimeout(60000);
  await page.setViewportSize({width:390,height:844});
  await setupMasters(page,'個、袋');
  const kit = await createTemplate(page,'架空2単位','1',{item:'P',unit:'袋',quantity:'2'});
  await generate(page,kit,'10001');
  for (const [unit,quantity,value,newId] of [['個','50','60','LOOSE'],['袋','100','81','PACK']] as const) {
    await recorded(page,'requestRecord',{project:'10001',item:'P',unit,quantity,
      vendor:'架空材料管理',requestedOn:'2026-10-31',replyKind:'none'},null);
    await recorded(page,'receive',{newId,item:'P',unit,project:'common',location:'S1',basis:'counted',value},null);
  }
  await page.reload();
  await waitForApp(page);
  await goTo(page,'supply');
  const saved = await sharedKeys(page);
  const panel = page.locator('#supply-forecast');
  const target = panel.getByLabel('品目・単位');
  const entry = (unit:string) => page.locator('#supply article[data-group="10001/P/'+unit+'"]');
  await expect(entry('個')).toContainText(/案件未割当の共通在庫.*60個/);
  await expect(entry('袋')).toContainText(/案件未割当の共通在庫.*81袋/);
  await entry('袋').getByRole('button',{name:'この品目を試算'}).click();
  await expect(target).toHaveValue(JSON.stringify(['P','袋']));
  await expect(panel.getByRole('checkbox')).toHaveCount(1);
  await panel.getByRole('checkbox',{name:/PACK/}).check();
  await expect(panel).toContainText('残る不足 19袋');
  await expect(panel).toContainText('1台2袋　40台分　端数1袋');
  await expect(panel).toContainText('未着 100袋');
  await expect(panel).not.toContainText('未着 50個');
  await panel.getByText('次便を試す',{exact:true}).click();
  await panel.getByLabel('予定数量（袋）',{exact:true}).fill('19',{timeout:2000});
  await panel.getByLabel('使用可能と仮定する数（袋）',{exact:true}).fill('19');
  await expect(panel).toContainText('見込みの不足 0袋');
  await entry('個').getByRole('button',{name:'この品目を試算'}).click();
  await expect(target).toHaveValue(JSON.stringify(['P','個']));
  await expect(panel.getByRole('checkbox')).toHaveCount(1);
  await panel.getByRole('checkbox',{name:/LOOSE/}).check();
  await expect(panel).toContainText('残る不足 0個　未配分残 10個');
  await expect(panel).toContainText('1台1個　50台分　端数0個');
  await expect(panel).toContainText('未着 50個');
  await expect(panel).not.toContainText('未着 100袋');
  await expect(panel).not.toContainText('見込みの不足');
  await panel.getByText('次便を試す',{exact:true}).click();
  await expect(panel.getByLabel('予定数量（個）',{exact:true})).toHaveValue('');
  await expect(panel.getByLabel('使用可能と仮定する数（個）',{exact:true})).toHaveValue('');
  await target.selectOption(JSON.stringify(['P','袋']));
  await expect(panel.getByRole('checkbox',{name:/PACK/})).not.toBeChecked();
  await expect(panel).toContainText('残る不足 100袋');
  expect(await sharedKeys(page)).toEqual(saved);
});

test('同一案件の2品目で余りと不足を切り替え、次便・再開候補・入力エラーを持ち越さない', async ({page}) => {
  test.setTimeout(90000);
  await setup(page);
  await recorded(page,'masterItem',{code:'Q',name:'架空追加部品',units:'個'});
  const kit = await createTemplate(page,'架空2品目','1',{item:'Q',unit:'個',quantity:'2'});
  await generate(page,kit,'10001');
  await generate(page,kit,'10002');
  const common = {unit:'個',project:'common',location:'S1',basis:'counted'};
  await recorded(page,'receive',{newId:'BOX-P',item:'P',...common,value:'130'},null);
  await recorded(page,'receive',{newId:'BOX-Q',item:'Q',...common,value:'80'},null);
  await page.reload();
  await waitForApp(page);
  await goTo(page,'supply');
  const saved = await sharedKeys(page);
  const panel = page.locator('#supply-forecast');
  const entry = (item:string) => page.locator('#supply article[data-group="10001/'+item+'/個"]').getByRole('button',{name:'この品目を試算'});
  const target = panel.getByLabel('品目・単位');
  const boxP = panel.getByRole('checkbox',{name:/BOX-P/});
  const boxQ = panel.getByRole('checkbox',{name:/BOX-Q/});
  const next = panel.getByText('次便を試す',{exact:true});
  const amount = panel.getByLabel('予定数量');
  const usable = panel.getByLabel('使用可能と仮定する数');
  await entry('Q').click({timeout:3000});
  await boxQ.check();
  await expect(panel).toContainText('残る不足 120個');
  await expect(panel).toContainText('10001　1台2個　40台分');
  await next.click();
  await panel.getByLabel('次便の予定日').fill('2031-08-17');
  await amount.fill('20');
  await usable.fill('20');
  await expect(panel).toContainText('通常出庫の再開候補（見込み） 10002');
  await entry('Q').click();
  await expect(usable).toHaveValue('20');
  await entry('P').click();
  await expect(boxQ).toHaveCount(0);
  await expect(boxP).not.toBeChecked();
  await boxP.check();
  await expect(panel).toContainText('残る不足 0個　未配分残 30個');
  await expect(panel).not.toContainText('再開候補（見込み）');
  await expect(panel.locator('tbody td:nth-child(3)')).toHaveText(['50','50']);
  await target.selectOption(JSON.stringify(['Q','個']));
  await expect(boxP).toHaveCount(0);
  await expect(boxQ).not.toBeChecked();
  await boxQ.check();
  await expect(panel.locator('tbody td:nth-child(3)')).toHaveText(['80','0']);
  await expect(panel).not.toContainText('未配分残 30個');
  await next.click();
  await expect(panel.getByLabel('次便の予定日')).toHaveValue('');
  await expect(amount).toHaveValue('');
  await expect(usable).toHaveValue('');
  await amount.fill('20');
  await usable.fill('21');
  await expect(panel.getByRole('alert')).toContainText('予定数量の範囲');
  await target.selectOption(JSON.stringify(['P','個']));
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await boxP.check();
  await expect(panel).toContainText('残る不足 0個　未配分残 30個');
  await panel.getByRole('button',{name:'試算を閉じる'}).click();
  await expect(entry('P')).toBeFocused();
  expect(await sharedKeys(page)).toEqual(saved);
});

test('同名セットの2行目だけ異なる数量を見分け、選択した構成で2品目の必要数を生成する', async ({page}) => {
  test.setTimeout(90000);
  await page.setViewportSize({width:390,height:844});
  const name = '架空共通セット';
  await setup(page,name);
  await recorded(page,'masterItem',{code:'Q',name:'架空追加部品',units:'個'});
  await createTemplate(page,name,'1',{item:'Q',unit:'個',quantity:'2'});
  await createTemplate(page,name,'1',{item:'Q',unit:'個',quantity:'4'});
  await page.reload();
  await waitForApp(page);
  await goTo(page,'sets');
  const four = name+'（Q 4個ほか1行）';
  await expect(page.locator('[data-set]')).toHaveText([name+'（P 1個）',name+'（Q 2個ほか1行）',four],{timeout:1500});
  await page.getByRole('button',{name:four,exact:true}).click();
  await expect(page.locator('[data-set-detail] li')).toHaveText([/P.*あたり1個/,/Q.*あたり4個/]);
  await goTo(page,'stock');
  const input = form(page);
  await selectOperation(input.locator('[name=op]'),'templateNeedGenerate');
  const choice = input.locator('[name=needTemplate]');
  const label = await choice.locator('option').filter({hasText:four}).innerText();
  await choice.selectOption({label});
  await input.locator('[name=needCase]').fill('530100');
  await input.locator('[name=needCount]').fill('50');
  await input.getByRole('button',{name:'必要明細をプレビュー'}).click();
  const rows = input.getByRole('table',{name:'生成する必要明細'}).locator('tbody tr');
  await expect(rows).toHaveText([/P.*50個/,/Q.*200個/]);
  await input.locator('[name=needConfirmed]').check();
  await save(page);
  await page.reload();
  await waitForApp(page);
  const needs = Object.values((await snapshotOf(page)).supply.needs);
  expect(needs.map(n=>[n.item,n.required.value])).toEqual([['P',50],['Q',200]]);
});

test('同名セットの構成を画面で見分けて必要数を生成する', async ({page}) => {
  test.setTimeout(90000);
  await setup(page,'架空共通セット');
  await createTemplate(page,'架空共通セット','3');
  await page.reload();
  await waitForApp(page);
  const input = form(page);
  const one = '架空共通セット（P 1個）';
  const three = '架空共通セット（P 3個）';
  await goTo(page,'sets');
  await expect(page.locator('[data-set]')).toHaveText([one,three],{timeout:1500});
  await page.getByRole('button',{name:three,exact:true}).click();
  await expect(page.locator('[data-set-detail]')).toContainText('あたり3個');
  await goTo(page,'stock');
  for (const op of ['templateSave','templateReceive','templateDelete'] as const) {
    await selectOperation(input.locator('[name=op]'),op);
    const options = input.locator('[name=template] option');
    await expect(options.filter({hasText:one})).toHaveCount(1);
    await expect(options.filter({hasText:three})).toHaveCount(1);
    if (op === 'templateSave') {
      await input.locator('[name=t0item]').selectOption('R');
      await input.locator('[name=t0unit]').selectOption('台');
      await expect(input.locator('[name=t0source] option').filter({hasText:three})).toHaveCount(1);
    }
  }
  await selectOperation(input.locator('[name=op]'),'recipeStart');
  await input.locator('[name=item]').selectOption('R');
  await expect(input.locator('[name=recipe] option').filter({hasText:three})).toHaveCount(1);
  await selectOperation(input.locator('[name=op]'),'templateNeedGenerate');
  const choice = input.locator('[name=needTemplate]');
  const label = await choice.locator('option').filter({hasText:three}).innerText();
  await choice.selectOption({label});
  await input.locator('[name=needCase]').fill('530100');
  await input.locator('[name=needCount]').fill('50');
  await input.getByRole('button',{name:'必要明細をプレビュー'}).click();
  await expect(input.getByRole('table',{name:'生成する必要明細'})).toContainText('150個');
  await input.locator('[name=needConfirmed]').check();
  await save(page);
  const state = await snapshotOf(page);
  expect(Object.values(state.supply.needs).map(n=>n.required.value)).toEqual([150]);
  expect(Object.values(state.supply.receiptTemplates).map(t=>t.name)).toEqual(['架空共通セット','架空共通セット']);
});

test('同名セットの英数字と数値同順位の案件にそれぞれ手動で配分順を指定する', async ({page}) => {
  test.setTimeout(90000);
  await page.setViewportSize({width:390,height:844});
  const first = await setup(page,'架空共通セット');
  await generate(page,first,'A-02',20);
  await generate(page,first,'A-01',10);
  const second = await createTemplate(page,'架空共通セット');
  await generate(page,second,'0012',15);
  await generate(page,second,'12',25);
  await goTo(page,'sets');
  await expect(page.locator('[data-set]')).toHaveText(['架空共通セット（P 1個） #1','架空共通セット（P 1個） #2']);
  await goTo(page,'stock');
  await recorded(page,'receive',{newId:'BOX38',item:'P',unit:'個',project:'common',location:'S1',basis:'counted',value:'38'},null);
  await page.reload();
  await waitForApp(page);
  await goTo(page,'supply');
  const before = await sharedKeys(page);
  const panel = page.locator('#supply-forecast');
  await page.locator('#supply').getByRole('button',{name:'この品目を試算'}).first().click();
  await panel.getByRole('checkbox',{name:/BOX38/}).check();
  const a = '架空共通セット（案件A-02・A-01）';
  const b = '架空共通セット（案件0012・12）';
  const priorityA = panel.getByLabel(a+' の優先順');
  const priorityB = panel.getByLabel(b+' の優先順');
  const rank = (id:string) => panel.getByLabel(id+' の案件順',{exact:true});
  await priorityA.fill('1',{timeout:2500});
  await priorityB.fill('2',{timeout:2500});
  await expect(panel.getByRole('table')).toHaveCount(0);
  await rank('A-01').fill('1');
  await rank('A-02').fill('2');
  await rank('12').fill('1');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await rank('0012').fill('1');
  await expect(panel.getByRole('alert')).toContainText('案件順が重複');
  await expect(rank('0012')).toBeFocused();
  await expect(rank('0012')).toHaveAccessibleDescription(/案件順が重複.*1/,{timeout:1000});
  await expect(rank('12')).toHaveAccessibleDescription(/案件順が重複.*1/,{timeout:1000});
  await expect(rank('A-01')).toHaveAccessibleDescription('');
  await expect(panel.locator('[aria-invalid=true]')).toHaveCount(2);
  await expect(panel.getByRole('table')).toHaveCount(0);
  await rank('0012').fill('2');
  await expect(panel.locator('[aria-invalid=true]')).toHaveCount(0);
  await expect(rank('0012')).toHaveAccessibleDescription('');
  await expect(rank('12')).toHaveAccessibleDescription('');
  await expect(panel.locator('caption')).toContainText(a+' → '+b);
  await expect(panel.locator('tbody th')).toHaveText(['A-01','A-02','12','0012']);
  await expect(panel.locator('tbody td:nth-child(3)')).toHaveText(['10','20','8','0']);
  await rank('12').fill('3');
  await expect(panel.locator('tbody th')).toHaveText(['A-01','A-02','0012','12']);
  await expect(panel).toContainText('0012 はあと7個不足');
  await priorityA.fill('2');
  await priorityB.fill('1');
  await expect(panel.locator('caption')).toContainText(b+' → '+a);
  await expect(panel.locator('tbody th')).toHaveText(['0012','12','A-01','A-02']);
  await expect(panel.locator('tbody td:nth-child(3)')).toHaveText(['15','23','0','0']);
  await expect(panel).toContainText('12 はあと2個不足');
  await expect(panel).toContainText('残る不足 32個');
  expect(await sharedKeys(page)).toEqual(before);
});

test('同名セットを案件番号で見分けて優先順と試算結果を照合する', async ({page}) => {
  test.setTimeout(90000);
  await page.setViewportSize({width:390,height:844});
  const first = await setup(page,'架空共通セット');
  await generate(page,first,'530100');
  const second = await createTemplate(page,'架空共通セット');
  await generate(page,second,'00740201',20);
  await generate(page,second,'740200',20);
  await recorded(page,'receive',{newId:'BOX55',item:'P',unit:'個',project:'common',location:'S1',basis:'counted',value:'55'},null);
  await goTo(page,'supply');
  const before = await sharedKeys(page);
  const panel = page.locator('#supply-forecast');
  await page.locator('#supply').getByRole('button',{name:'この品目を試算'}).first().click();
  await panel.getByRole('checkbox',{name:/BOX55/}).check();
  const a = '架空共通セット（案件530100）';
  const b = '架空共通セット（案件740200・00740201）';
  const priorityA = panel.getByLabel(a+' の優先順');
  const priorityB = panel.getByLabel(b+' の優先順');
  await expect(priorityA).toBeVisible({timeout:1500});
  await priorityA.fill('2');
  await priorityB.fill('1',{timeout:2000});
  await expect(panel.locator('caption')).toContainText(b+' → '+a);
  await expect(panel.locator('tbody th')).toHaveText(['740200','00740201','530100']);
  await expect(panel.locator('tbody td:nth-child(7)')).toHaveText([b,b,a]);
  await expect(panel.locator('tbody td:nth-child(3)')).toHaveText(['20','20','15']);
  const units = panel.getByText('この品目の手元配分で賄える台数',{exact:true}).locator('..').getByRole('listitem');
  await expect(units).toHaveText([
    b+'　740200　1台1個　20台分　端数0個',
    b+'　00740201　1台1個　20台分　端数0個',
    a+'　530100　1台1個　15台分　端数0個',
  ],{timeout:1500});
  await priorityA.fill('1');
  await priorityB.fill('2');
  await expect(panel.locator('caption')).toContainText(a+' → '+b);
  await expect(panel.locator('tbody td:nth-child(7)')).toHaveText([a,b,b]);
  await expect(units).toHaveText([
    a+'　530100　1台1個　50台分　端数0個',
    b+'　740200　1台1個　5台分　端数0個',
    b+'　00740201　1台1個　0台分　端数0個',
  ]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(panel.locator('tbody td:nth-child(3)')).toHaveText(['50','5','0']);
  expect(await sharedKeys(page)).toEqual(before);
});

test('組立50台と検査20・20・10台を別セットに分け、検査だけ減産して優先順を比較する', async ({page}) => {
  test.setTimeout(90000);
  const assembly = await setup(page,'架空組立');
  await generate(page,assembly,'530100');
  const inspection = await createTemplate(page,'架空検査');
  await generate(page,inspection,'740202',10);
  await generate(page,inspection,'740201',20);
  await generate(page,inspection,'740200',20);
  for (const project of ['530100','740201','740202']) {
    await recorded(page,'requestRecord',{project,item:'P',unit:'個',quantity:'10',
      vendor:'架空材料管理',requestedOn:'2026-10-31',replyKind:'none'},null);
  }
  await recorded(page,'receive',{newId:'BOX83',item:'P',unit:'個',project:'common',location:'S1',basis:'counted',value:'83'},null);
  const panel = page.locator('#supply-forecast');
  const trial = async (middle:string, last:string, gap:string) => {
    await goTo(page,'supply');
    const saved = await sharedKeys(page);
    await page.locator('#supply').getByRole('button',{name:'この品目を試算'}).first().click();
    await panel.getByRole('checkbox',{name:/BOX83/}).check();
    await expect(panel.getByRole('group',{name:'セットの優先順'})).toContainText('小さい番号から配分',{timeout:1000});
    await expect(panel.getByRole('table')).toHaveCount(0);
    const a = panel.getByLabel('架空組立 の優先順');
    const b = panel.getByLabel('架空検査 の優先順');
    await a.fill('1',{timeout:3000});
    await b.fill('2');
    await expect(panel.locator('tbody th')).toHaveText(['530100','740200','740201','740202']);
    await expect(panel.locator('tbody td:nth-child(2)')).toHaveText(['50','20',middle,'10']);
    await expect(panel.locator('tbody td:nth-child(3)')).toHaveText(['50','20','13','0']);
    await expect(panel).toContainText('残る不足 '+gap+'個');
    await panel.getByText('次便を試す',{exact:true}).click();
    await panel.getByLabel('予定数量').fill('15');
    await panel.getByLabel('使用可能と仮定する数').fill('10');
    const checks = panel.locator('p').filter({hasText:'次便分の照合'});
    const second = Number(middle)-13;
    await expect(checks).toHaveText([
      '架空検査　740201　次便分の照合　次便から'+second+'個を配分する見込み　未着10個と同じ手配か確認してください。',
      '架空検査　740202　次便分の照合　次便から'+(10-second)+'個を配分する見込み　未着10個と同じ手配か確認してください。',
    ]);
    await a.fill('2');
    await expect(panel.getByRole('table')).toHaveCount(0);
    await expect(checks).toHaveCount(0);
    await b.fill('1');
    await expect(panel.locator('tbody th')).toHaveText(['740200','740201','740202','530100']);
    await expect(checks).toHaveText([
      '架空組立　530100　次便分の照合　次便から10個を配分する見込み　未着10個と同じ手配か確認してください。',
    ]);
    await expect(panel.locator('tbody td:nth-child(3)')).toHaveText(['20',middle,'10',last]);
    await expect(panel).toContainText('530100 はあと'+gap+'個不足');
    await panel.getByRole('button',{name:'試算を閉じる'}).click();
    expect(await sharedKeys(page)).toEqual(saved);
  };
  await trial('20','33','17');
  await goTo(page,'stock');
  const input = form(page);
  await selectOperation(input.locator('[name=op]'),'templateNeedEdit');
  await input.locator('[name=needProject]').selectOption('740201');
  await input.locator('[name=needAction]').selectOption('recalculate');
  await input.locator('[name=needCount]').fill('15');
  await input.locator('[name=needReason]').fill('架空検査の台数変更');
  await input.getByRole('button',{name:'変更をプレビュー'}).click();
  await expect(input.getByRole('table',{name:'必要明細の差分'}).locator('tbody td').nth(4)).toContainText('15個');
  await input.locator('[name=needConfirmed]').check();
  await save(page);
  await page.reload();
  await waitForApp(page);
  await trial('15','38','12');
});

test('空台帳から部品表の改訂前後を試算し、旧案件の明示追従でだけ配分が変わる', async ({page}) => {
  test.setTimeout(90000);
  const template = await setup(page);
  const input = form(page);
  await generate(page,template,'10001');
  const old = (await snapshotOf(page)).supply;
  await selectOperation(input.locator('[name=op]'),'templateSave');
  await input.locator('[name=template]').selectOption(template);
  await input.locator('[name=t0perSet]').fill('3');
  await save(page);
  expect((await snapshotOf(page)).supply.needs).toEqual(old.needs);
  await generate(page,template,'10002',50,150);
  await recorded(page,'receive',{newId:'BOX130',item:'P',unit:'個',project:'common',location:'S1',basis:'counted',value:'130'},null);
  const panel = page.locator('#supply-forecast');
  const trial = async () => {
    await page.reload();
    await waitForApp(page);
    await goTo(page,'supply');
    const saved = await sharedKeys(page);
    await page.locator('#supply').getByRole('button',{name:'この品目を試算'}).first().click();
    await panel.getByRole('checkbox',{name:/BOX130/}).check();
    await expect(panel.locator('tbody th')).toHaveText(['10001','10002']);
    expect(await sharedKeys(page)).toEqual(saved);
  };
  await trial();
  await expect(panel.locator('tbody td:nth-child(2)')).toHaveText(['50','150']);
  await expect(panel.locator('tbody td:nth-child(3)')).toHaveText(['50','80']);
  await expect(panel).toContainText('10001　1台1個　50台分　端数0個');
  await expect(panel).toContainText('10002　1台3個　26台分　端数2個');
  await expect(panel).toContainText('残る不足 70個');
  await panel.getByRole('button',{name:'試算を閉じる'}).click();
  await goTo(page,'stock');
  await selectOperation(input.locator('[name=op]'),'templateNeedEdit');
  await input.locator('[name=needProject]').selectOption('10001');
  await input.locator('[name=needAction]').selectOption('follow');
  await input.getByRole('button',{name:'変更をプレビュー'}).click();
  await expect(input.getByRole('table',{name:'必要明細の差分'}).locator('tbody td').nth(3)).toHaveText('150個');
  expect((await snapshotOf(page)).supply.templateNeeds['10001']).toEqual(old.templateNeeds['10001']);
  await input.locator('[name=needConfirmed]').check();
  await save(page);
  await trial();
  await expect(panel.locator('tbody td:nth-child(2)')).toHaveText(['150','150']);
  await expect(panel.locator('tbody td:nth-child(3)')).toHaveText(['130','0']);
  await expect(panel).toContainText('10001　1台3個　43台分　端数1個');
  await expect(panel).toContainText('10001 はあと20個不足');
  await expect(panel).toContainText('残る不足 170個');
});

test('同じ箱の分割返却で取消済みの引渡しだけを箱・数量・相手先で照合する', async ({page}) => {
  await page.setViewportSize({width:320,height:640});
  await setupMasters(page,'個');
  await recorded(page,'receive',{newId:'POOL60',item:'P',project:'common',unit:'個',
    location:'S1',basis:'counted',value:'60'},'08:00');
  await recorded(page,'surplusAllocate',{lot:'POOL60',childId:'BACK20',basis:'counted',
    value:'20',destination:'returnPending'},'09:00');
  const send = async (value:string,at:string,counterpart:string) => {
    await recorded(page,'handover',{lot:'BACK20',basis:'label',value,counterpart},at);
    return (await snapshotOf(page)).ledger.history.at(-1)!.eventId;
  };
  const first = await send('8','10:00','架空窓口A');
  const second = await send('12','10:30','架空窓口B');
  await selectOperation(form(page).locator('[name=op]'),'returnAck');
  const choice = form(page).locator('[name=handover]');
  await expect(choice.locator('option[value="'+first+'"]')).toContainText(/BACK20.*8個（表示の数.*架空窓口A/);
  await expect(choice.locator('option[value="'+second+'"]')).toContainText(/BACK20.*12個（表示の数.*架空窓口B/);
  const selected = form(page).locator('[data-handover-preview]');
  await expect(selected).toBeHidden();
  await choice.selectOption(first);
  await expect(selected).toBeVisible({timeout:1000});
  await expect(selected).toContainText(/架空部品.*BACK20.*8個.*架空窓口A/);
  await choice.press('ArrowDown');
  await expect(choice).toHaveValue(second);
  await expect(selected).toContainText(/架空部品.*BACK20.*12個.*架空窓口B/);
  await expect(selected).toHaveText(await choice.locator('option:checked').innerText());
  await expect(selected).not.toContainText('架空窓口A');
  await expect(choice).toHaveAccessibleName('実返却（外への引渡し）');
  await expect(choice).toBeFocused();
  expect(await selected.evaluate(el=>el.scrollWidth<=el.clientWidth && el.getBoundingClientRect().right<=innerWidth)).toBe(true);
  await choice.selectOption('');
  await expect(selected).toBeHidden();
  await expect(selected).toHaveText('');
  await recorded(page,'returnAck',{handover:second},'11:00');
  await expect(selected).toBeHidden();
  await recorded(page,'returnAck',{handover:first},'11:10');
  const confirmed = await snapshotOf(page);
  await recorded(page,'void',{target:second,reason:'返却棚に残っていた'},'11:30');
  await page.reload();
  await waitForApp(page);
  await goTo(page,'supply');
  const rows = page.getByRole('list',{name:'食い違いのある受領確認'}).getByRole('listitem');
  await expect(rows).toHaveCount(1);
  await expect(rows).toHaveAttribute('data-ack',confirmed.supply.acks[second]!);
  await expect(rows).toContainText(/BACK20.*12個（表示の数.*架空窓口B/);
  await expect(rows).not.toContainText('架空窓口A');
  await goTo(page,'stock');
  await expect(page.getByRole('list',{name:'絞り込んだ範囲の集計'})).toContainText('在庫 記録上の数52個');
  expect((await snapshotOf(page)).supply.acks).toEqual(confirmed.supply.acks);
});

test('受付確認後の引渡しの取消と日時訂正を区別し、返却待ちの現物を配分しない', async ({page}) => {
  const template = await setup(page);
  await generate(page,template,'10001');
  await recorded(page,'receive',{newId:'POOL60',item:'P',project:'common',unit:'個',
    location:'S1',basis:'counted',value:'60'},'08:00');
  await recorded(page,'surplusAllocate',{lot:'POOL60',childId:'BACK10',basis:'counted',
    value:'10',destination:'returnPending'},'09:00');
  await recorded(page,'handover',{lot:'BACK10',basis:'counted',value:'10',counterpart:'架空材料管理'},'10:00');
  const target = (await snapshotOf(page)).ledger.history.at(-1)!.eventId;
  await recorded(page,'returnAck',{handover:target},'11:00');
  const confirmed = await snapshotOf(page);
  const ack = confirmed.supply.acks[target]!;
  expect(ack).toBeTruthy();
  const notice = page.locator('#supply [data-ack="'+ack+'"]');
  await recorded(page,'correctTime',{target,corrected:'2026-09-29T11:30'},'12:00');
  await goTo(page,'supply');
  await expect(notice).toContainText('引渡しの日時を元に戻して確かめる');
  await recorded(page,'correctTime',{target,corrected:'2026-09-29T10:00'},'12:10');
  await expect(notice).toHaveCount(0);
  await recorded(page,'void',{target,reason:'引渡し対象の箱を取り違えた'},'12:20');
  await page.reload();
  await waitForApp(page);
  await goTo(page,'stock');
  await expect(page.getByRole('list',{name:'絞り込んだ範囲の集計'})).toContainText('在庫 記録上の数60個');
  await goTo(page,'supply');
  const saved = await sharedKeys(page);
  await expect(notice).toContainText('引渡し '+target+' は記録誤りとして取消済み');
  await expect(notice).not.toContainText('日時を元に戻して',{timeout:1000});
  await expect(notice).toContainText('取消理由と相手の受付記録を照合');
  await expect(notice).toContainText('取消理由「引渡し対象の箱を取り違えた」');
  await page.locator('#supply article[data-group="10001/P/個"]').getByRole('button',{name:'この品目を試算'}).click();
  const panel = page.locator('#supply-forecast');
  await panel.getByRole('checkbox',{name:/POOL60/}).check();
  await expect(panel.getByRole('checkbox',{name:/BACK10/})).toHaveCount(0);
  await expect(panel).toContainText('残る不足 0個　未配分残 0個');
  expect((await snapshotOf(page)).supply.acks).toEqual(confirmed.supply.acks);
  expect(await sharedKeys(page)).toEqual(saved);
});

test('返却の誤記録を取り消しても返却待ちを解除するまで再開候補を変えない', async ({page}) => {
  const template = await setup(page);
  await generate(page,template,'10001');
  await recorded(page,'receive',{newId:'POOL80',item:'P',project:'common',unit:'個',
    location:'S1',basis:'counted',value:'80'},'08:00');
  await recorded(page,'surplusAllocate',{lot:'POOL80',childId:'BACK30',basis:'counted',
    value:'30',destination:'returnPending'},'09:00');
  await generate(page,template,'10990');
  await recorded(page,'handover',{lot:'BACK30',basis:'counted',value:'30',counterpart:'架空材料管理'},'10:00');
  const event = (await snapshotOf(page)).ledger.history.at(-1)!;
  expect(event.kind).toBe('handover');
  const ackOption = form(page).locator('[name=handover] option[value="'+event.eventId+'"]');
  const total = page.getByRole('list',{name:'絞り込んだ範囲の集計'});
  const panel = page.locator('#supply-forecast');
  const back = panel.getByRole('checkbox',{name:/BACK30/});
  const inspect = async () => {
    await goTo(page,'supply');
    const saved = await sharedKeys(page);
    await page.locator('#supply article[data-group="10001/P/個"]').getByRole('button',{name:'この品目を試算'}).click();
    await panel.getByRole('checkbox',{name:/POOL80/}).check();
    await expect(panel).toContainText('通常出庫の再開候補 10990');
    await expect(panel.locator('tbody td:nth-child(3)')).toHaveText(['50','0']);
    expect(await sharedKeys(page)).toEqual(saved);
    return saved;
  };
  await goTo(page,'stock');
  await expect(total).toContainText('在庫 記録上の数50個');
  await selectOperation(form(page).locator('[name=op]'),'returnAck');
  await expect(ackOption).toContainText('BACK30');
  await inspect();
  await expect(back).toHaveCount(0);
  await recorded(page,'void',{target:event.eventId,reason:'現物は返却棚に残っていた'},'10:30');
  await page.reload();
  await waitForApp(page);
  await goTo(page,'stock');
  await expect(total).toContainText('在庫 記録上の数80個');
  await selectOperation(form(page).locator('[name=op]'),'returnAck');
  await expect(ackOption).toHaveCount(0);
  const restored = await snapshotOf(page);
  expect(restored.ledger.history.at(-1)).toMatchObject({kind:'void',targetEventId:event.eventId,applied:true});
  expect(restored.supply.acks[event.eventId]).toBeUndefined();
  await inspect();
  await expect(back).toHaveCount(0);
  await panel.getByText('配分対象外の現物',{exact:true}).click();
  const excluded = panel.locator('li').filter({hasText:'BACK30'});
  await expect(excluded).toContainText('30個');
  await expect(excluded).toContainText('返却待ち');
  await recorded(page,'release',{lot:'BACK30',reason:'returnPending'},'11:00');
  const saved = await inspect();
  await expect(back).not.toBeChecked();
  await back.check();
  await expect(panel.locator('tbody td:nth-child(3)')).toHaveText(['50','30']);
  await expect(panel).toContainText('10990 はあと20個不足');
  await expect(panel).not.toContainText('通常出庫の再開候補 10990');
  expect(await sharedKeys(page)).toEqual(saved);
});

test('一部を実返却した後で残りの返却を取りやめ、受付済みの分を戻さず新しい案件に回す', async ({page}) => {
  test.setTimeout(60000);
  const template = await setup(page);
  await generate(page,template,'10001');
  await recorded(page,'receive',{newId:'POOL70',item:'P',unit:'個',project:'common',
    location:'S1',basis:'counted',value:'70'},'08:00');
  await recorded(page,'surplusAllocate',{lot:'POOL70',childId:'BACK20',basis:'counted',
    value:'20',destination:'returnPending'},'09:00');
  await recorded(page,'handover',{lot:'BACK20',basis:'counted',value:'8',counterpart:'架空材料管理'},'10:00');
  const event = (await snapshotOf(page)).ledger.history.at(-1)!;
  expect(event.kind).toBe('handover');
  await recorded(page,'returnAck',{handover:event.eventId},'10:30');
  const ack = (await snapshotOf(page)).supply.acks[event.eventId];
  expect(ack).toBeDefined();
  await generate(page,template,'10300',12);
  await generate(page,template,'10990');
  const panel = page.locator('#supply-forecast');
  const back = panel.getByRole('checkbox',{name:/BACK20/});
  const inspect = async () => {
    await goTo(page,'supply');
    const saved = await sharedKeys(page);
    await panel.getByRole('button',{name:'供給を試算する'}).click();
    await panel.getByLabel('品目・単位').selectOption(JSON.stringify(['P','個']));
    await panel.getByRole('checkbox',{name:/POOL70/}).check();
    await expect(panel.locator('tbody th')).toHaveText(['10001','10300','10990']);
    await expect(panel).toContainText('通常出庫の再開候補 10300');
    return saved;
  };
  const held = await inspect();
  await expect(back).toHaveCount(0);
  await panel.getByText('配分対象外の現物',{exact:true}).click();
  const excluded = panel.locator('li').filter({hasText:'BACK20'});
  await expect(excluded).toContainText('12個');
  await expect(excluded).toContainText('返却待ち');
  expect(await sharedKeys(page)).toEqual(held);
  await goTo(page,'stock');
  await recorded(page,'release',{lot:'BACK20',reason:'returnPending'},'11:00');
  await page.reload();
  await waitForApp(page);
  expect((await snapshotOf(page)).supply.acks[event.eventId]).toEqual(ack);
  const released = await inspect();
  await expect(back).not.toBeChecked();
  await back.check();
  const available = panel.getByLabel('BACK20 の配分元数量');
  await expect(available).toHaveValue('12');
  await available.fill('11');
  await expect(panel.locator('tbody td:nth-child(3)')).toHaveText(['50','11','0']);
  await expect(panel).toContainText('通常出庫の再開候補は未決　10300 はあと1個不足');
  await available.fill('13');
  await expect(panel.getByRole('alert')).toContainText('12');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel).not.toContainText('通常出庫の再開候補');
  await available.fill('12');
  await expect(panel.locator('tbody td:nth-child(3)')).toHaveText(['50','12','0']);
  await expect(panel).toContainText('残る不足 50個　未配分残 0個');
  await expect(panel).toContainText('通常出庫の再開候補 10990');
  await expect(panel).not.toContainText('通常出庫の再開候補 10300');
  expect(await sharedKeys(page)).toEqual(released);
});

test('余り20個を分割返却し、次の実在案件からの再開候補と受付確認を区別する', async ({page}) => {
  test.setTimeout(60000);
  const template = await setup(page);
  for(const code of ['10001','10002'])await generate(page,template,code);
  await recorded(page,'receive',{newId:'POOL120',item:'P',project:'common',unit:'個',
    location:'S1',basis:'counted',value:'120'},'08:00');
  const panel = page.locator('#supply-forecast');
  const inspect = async (amounts:string[],gap:number,left:number) => {
    await goTo(page,'supply');
    const saved = await sharedKeys(page);
    await page.locator('#supply article[data-group="10001/P/個"]').getByRole('button',{name:'この品目を試算'}).click();
    await panel.getByRole('checkbox',{name:/POOL120/}).check();
    await expect(panel.getByRole('checkbox',{name:/BACK20/})).toHaveCount(0);
    await expect(panel.locator('tbody td:nth-child(3)')).toHaveText(amounts);
    await expect(panel).toContainText('残る不足 '+gap+'個　未配分残 '+left+'個');
    await expect(panel).not.toContainText('10003');
    expect(await sharedKeys(page)).toEqual(saved);
  };
  await inspect(['50','50'],0,20);
  await expect(panel).toContainText('通常出庫の再開候補 未決　未配分残があります');
  await goTo(page,'stock');
  await recorded(page,'surplusAllocate',{lot:'POOL120',childId:'BACK20',basis:'counted',
    value:'20',destination:'returnPending'},'09:00');
  await inspect(['50','50'],0,0);
  await expect(panel).toContainText('次の案件が未登録');
  await generate(page,template,'10990');
  const checkReturn = async (remaining:number) => {
    await inspect(['50','50','0'],50,0);
    await expect(panel).toContainText('通常出庫の再開候補 10990');
    if(remaining){
      await panel.getByText('配分対象外の現物',{exact:true}).click();
      const held = panel.locator('li').filter({hasText:'BACK20'});
      await expect(held).toContainText(remaining+'個');
      await expect(held).toContainText('返却待ち');
    }
    await goTo(page,'stock');
    const total = page.getByRole('list',{name:'絞り込んだ範囲の集計'});
    await expect(total).toContainText('在庫 記録上の数'+(100+remaining)+'個');
  };
  await checkReturn(20);
  for(const [value,at,ackAt,remaining] of [['8','10:00','10:30',12],['12','11:00','11:30',0]] as const){
    await recorded(page,'handover',{lot:'BACK20',basis:'counted',value,counterpart:'架空材料管理'},at);
    const before = await snapshotOf(page);
    const handover = before.ledger.history.at(-1)!;
    expect(handover.kind).toBe('handover');
    await checkReturn(remaining);
    await recorded(page,'returnAck',{handover:handover.eventId},ackAt);
    await page.reload();
    await waitForApp(page);
    const after = await snapshotOf(page);
    expect(after.ledger).toEqual(before.ledger);
    expect(after.supply.log.at(-1)).toMatchObject({kind:'returnAck',handoverEventId:handover.eventId});
    await checkReturn(remaining);
  }
});

async function twoRequests(page: Page) {
  const template = await setup(page);
  await generate(page,template,'10001');
  for(const quantity of ['20','30']){
    await recorded(page,'requestRecord',{project:'10001',item:'P',unit:'個',quantity,
      vendor:'架空材料管理',requestedOn:'2026-10-31',replyKind:'none'},null);
  }
  const requests = Object.values((await snapshotOf(page)).supply.requests);
  expect(requests).toHaveLength(2);
  const first = requests.find(r=>r.quantity===20)!.id;
  const second = requests.find(r=>r.quantity===30)!.id;
  return {first,second};
}

for (const firstAction of ['取り分け解除','良品数訂正'] as const) {
test(`到着24個のうち確認待ち2個を取り分け、${firstAction}を先にして良品へ戻す`, async ({page}) => {
  const {first,second} = await twoRequests(page);
  await recorded(page,'receive',{newId:'IN24',project:'10001',item:'P',unit:'個',location:'S1',basis:'counted',value:'24',
    r1request:first,r1arrived:'12',r1good:'12',r2request:second,r2arrived:'12',r2good:'10'},'09:00');
  const inspect = async (gap:number,good:number) => {
    await goTo(page,'supply');
    const group = page.locator('#supply article[data-group="10001/P/個"]');
    await expect(group).toContainText('依頼の未着 26個');
    await expect(group).toContainText('到着 24個（不足の解消に充てた良品 '+good+'個）');
    await expect(group).toContainText('不足 '+gap+'個（帳簿上の不足）');
    const panel = page.locator('#supply-forecast');
    await panel.getByRole('button',{name:'供給を試算する'}).click();
    await panel.getByRole('combobox').first().selectOption({index:1});
    await expect(panel.locator('tbody td:nth-child(4)')).toHaveText(String(gap));
    await panel.getByRole('button',{name:'試算を閉じる'}).click();
  };
  await inspect(26,22);
  await recorded(page,'hold',{lot:'IN24',childId:'CHECK2',value:'2',reason:'usabilityCheck'},'09:10');
  await page.reload();
  await waitForApp(page);
  await inspect(28,22);
  const arrival = (await snapshotOf(page)).supply.requests[second]!.arrivals[0]!.id;
  const release = (at:string) => recorded(page,'release',{lot:'CHECK2',reason:'usabilityCheck'},at);
  const revise = (at:string) => recorded(page,'arrivalRevise',{arrival:second+'/'+arrival,arrived:'12',good:'12'},at);
  if (firstAction === '取り分け解除') {
    await release('09:20');
    await inspect(26,22);
    await revise('09:30');
  } else {
    await revise('09:20');
    await inspect(28,24);
    await release('09:30');
  }
  await page.reload();
  await waitForApp(page);
  await inspect(26,24);
  const {ledger,supply} = await snapshotOf(page);
  expect(ledger.lots['IN24']).toMatchObject({holds:[],quantity:{numeric:{value:22}}});
  expect(ledger.lots['CHECK2']).toMatchObject({holds:[],quantity:{numeric:{value:2}}});
  expect(supply.requests[second]!.arrivals).toMatchObject([{id:arrival,arrived:12,good:12}]);
});
}

test('分納後の依頼取消で未着だけを除外し、専用の現物と別依頼への到着を保つ', async ({page}) => {
  const {first,second} = await twoRequests(page);
  const receipt = {item:'P',unit:'個',location:'S1',basis:'counted'};
  await recorded(page,'receive',{...receipt,newId:'UNKNOWN',project:'common',basis:'unknown',value:''},null);
  await recorded(page,'receive',{...receipt,newId:'POOL20',project:'common',value:'20'},null);
  await recorded(page,'receive',{...receipt,newId:'DED10',project:'10001',value:'10',
    r1request:second,r1arrived:'10',r1good:'10'},null);
  const panel = page.locator('#supply-forecast');
  const group = page.locator('#supply article[data-group="10001/P/個"]');
  const inspect = async (pending:number, ids:string[]) => {
    await goTo(page,'supply');
    const saved = await sharedKeys(page);
    await expect(group).toContainText('依頼の未着 '+pending+'個');
    await expect(panel.getByRole('table')).toHaveCount(0);
    await group.getByRole('button',{name:'この品目を試算'}).click();
    const unknown = panel.getByRole('checkbox',{name:/UNKNOWN/});
    await unknown.check();
    const lines = panel.locator('p').filter({hasText:'依頼先「架空材料管理」'});
    await expect(lines).toHaveCount(ids.length);
    for (const id of ids) await expect(lines.filter({hasText:'依頼 '+id+'　未着 20個'})).toHaveCount(1);
    await expect(panel.getByRole('table')).toHaveCount(0);
    await expect(panel).not.toContainText('重複の可能性');
    await unknown.uncheck();
    await panel.getByRole('checkbox',{name:/POOL20/}).check();
    await expect(panel.locator('tbody td:nth-child(3)')).toHaveText('20');
    expect(await sharedKeys(page)).toEqual(saved);
  };
  await inspect(40,[first,second]);
  await expect(panel).toContainText('未着合計 40個　配分後の不足 20個　重複の可能性');
  await expect(panel).toContainText('依頼 '+second+'　未着 20個');
  const before = await snapshotOf(page);
  const reason = '架空の共通分で残り20個を賄うため';
  await recorded(page,'requestCancel',{request:second,reason},null);
  for(const reload of [false,true]){
    if(reload){await page.reload();await waitForApp(page);}
    await inspect(20,[first]);
    await expect(page.locator(`#supply [name=selected-request] option[value="${second}"]`)).toHaveAccessibleName(/取消済み／依頼30個/);
    await expect(panel).toContainText('残る不足 20個');
    await expect(panel).toContainText('依頼 '+first+'　未着 20個');
    await expect(panel).not.toContainText('依頼 '+second);
    await expect(panel).not.toContainText('重複の可能性');
    await expect(panel).not.toContainText('未着合計');
  }
  const after = await snapshotOf(page);
  expect(after.ledger).toEqual(before.ledger);
  expect(after.supply.requests[first]).toEqual(before.supply.requests[first]);
  expect(after.supply.requests[second]).toMatchObject({cancelled:{reason},
    arrivals:[{receiptLotId:'DED10',arrived:10,good:10}]});
  await recorded(page,'receive',{...receipt,newId:'DED20',project:'10001',value:'20',
    r1request:first,r1arrived:'20',r1good:'20'},null);
  await inspect(0,[]);
  await expect(panel).toContainText('残る不足 0個　未配分残 0個');
  await expect(panel).not.toContainText('依頼 '+first);
  await expect(panel).not.toContainText('依頼 '+second);
  const final = await snapshotOf(page);
  expect(final.supply.requests[second]).toEqual(after.supply.requests[second]);
  expect(final.supply.requests[first]!.arrivals).toMatchObject([{receiptLotId:'DED20',arrived:20,good:20}]);
  const arrival = final.supply.requests[second]!.arrivals[0]!.id;
  const shipment = panel.getByText('次便を試す',{exact:true});
  await shipment.click();
  await panel.getByLabel('予定数量').fill('2');
  await shipment.click();
  const notice = panel.getByRole('status');
  await expect(notice).toHaveText('入力した次便は試算から除外中');
  const saved = await sharedKeys(page);
  const status = await record(page,'recount',{lot:'DED10',value:'8',receiptEffect:'revise'},null);
  await expect(status).toContainText('回答が必要');
  await expect(notice).toHaveText('入力した次便は試算から除外中');
  expect(await sharedKeys(page)).toEqual(saved);
  await answer(page,'included');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(notice).toHaveCount(0);
  await recorded(page,'arrivalRevise',{arrival:second+'/'+arrival,arrived:'8',good:'8'},null);
  await page.reload();
  await waitForApp(page);
  await inspect(0,[]);
  await expect(panel).toContainText('残る不足 2個　未配分残 0個');
  await expect(panel).not.toContainText('依頼 '+second);
  await expect(panel).not.toContainText('重複の可能性');
  const corrected = await snapshotOf(page);
  expect(corrected.supply.requests[first]).toEqual(final.supply.requests[first]);
  expect(corrected.supply.requests[second]).toMatchObject({cancelled:{reason},
    arrivals:[{receiptLotId:'DED10',arrived:8,good:8}]});
});

test('同じ箱の依頼を一方だけ取り消しても到着分は残り、訂正後だけ他方へ振り替えられる', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  const {first,second} = await twoRequests(page);
  const receipt = {item:'P',unit:'個',location:'S1',basis:'counted'};
  await recorded(page,'receive',{...receipt,newId:'POOL30',project:'common',value:'30'},null);
  await recorded(page,'receive',{...receipt,newId:'SPLIT20',project:'10001',value:'20',
    r1request:first,r1arrived:'10',r1good:'10',r2request:second,r2arrived:'10',r2good:'10'},null);
  const reason = '架空の依頼先と照合して取消';
  await recorded(page,'requestCancel',{request:second,reason},null);
  const before = await snapshotOf(page);
  const key = (id:string) => id+'/'+before.supply.requests[id]!.arrivals[0]!.id;
  const panel = page.locator('#supply-forecast');
  const inspect = async () => {
    await goTo(page,'supply');
    const saved = await sharedKeys(page);
    await page.locator('#supply article[data-group="10001/P/個"]').getByRole('button',{name:'この品目を試算'}).click();
    await panel.getByRole('checkbox',{name:/POOL30/}).check();
    // 依頼への到着を訂正しても、専用の現物20個と共通30個で必要数50個を賄える。
    await expect(panel).toContainText('残る不足 0個　未配分残 0個');
    await expect(panel.locator('tbody td:nth-child(3)')).toHaveText('30');
    await expect(panel).not.toContainText('依頼 '+second+'　未着');
    expect(await sharedKeys(page)).toEqual(saved);
  };
  await inspect();
  await expect(panel).toContainText('依頼 '+first+'　未着 10個');
  await expect(panel).toContainText('重複の可能性');
  const saved = await sharedKeys(page);
  const increase = {arrival:key(first),arrived:'20',good:'20'};
  await expect(await record(page,'arrivalRevise',increase,null)).toContainText('合計30が実際に受け取った数20を超える');
  expect(await sharedKeys(page)).toEqual(saved);
  const input = form(page);
  await input.locator('[name=arrival]').selectOption(key(second));
  await expect(input.locator('[data-arrival-preview]')).toContainText('依頼は取消済み');
  await expect(input.locator('[name=arrived]')).toHaveValue('');
  await expect(input.locator('[name=good]')).toHaveValue('');
  await recorded(page,'arrivalRevise',{arrival:key(second),arrived:'0',good:'0'},null);
  const released = await snapshotOf(page);
  expect(released.ledger).toEqual(before.ledger);
  expect(released.supply.requests[first]).toEqual(before.supply.requests[first]);
  expect(released.supply.requests[second]!.arrivals).toMatchObject([{arrived:0,good:0}]);
  await inspect();
  await expect(panel).toContainText('依頼 '+first+'　未着 10個');
  await expect(panel).toContainText('重複の可能性');
  await recorded(page,'arrivalRevise',increase,null);
  await page.reload();
  await waitForApp(page);
  await inspect();
  await expect(panel).not.toContainText('重複の可能性');
  await expect(panel).not.toContainText('依頼 '+first+'　未着');
  const after = await snapshotOf(page);
  expect(after.ledger).toEqual(before.ledger);
  expect(after.supply.requests[first]!.arrivals).toMatchObject([{receiptLotId:'SPLIT20',arrived:20,good:20}]);
  expect(after.supply.requests[second]).toMatchObject({cancelled:{reason},
    arrivals:[{receiptLotId:'SPLIT20',arrived:0,good:0}]});
});

test('同数の依頼に届いた10個の割り当て先を訂正し、在庫を増やさず未着を戻す', async ({page}) => {
  const template = await setup(page);
  await generate(page,template,'10001');
  const order = {project:'10001',item:'P',unit:'個',quantity:'25',replyKind:'none'};
  await recorded(page,'requestRecord',{...order,vendor:'架空窓口東',requestedOn:'2026-10-30'},null);
  await recorded(page,'requestRecord',{...order,vendor:'架空窓口西',requestedOn:'2026-10-31'},null);
  const input = form(page);
  const op = input.locator('[name=op]');
  await selectOperation(op,'receive');
  const east = input.locator('[name=r1request] option').filter({hasText:'架空窓口東'});
  await expect(east).toHaveAccessibleName(/架空窓口東、依頼日2026-10-30/);
  await expect(east).toHaveAttribute('label',/架空窓口東、依頼日2026-10-30/);
  const eastId = (await east.getAttribute('value'))!;
  await recorded(page,'receive',{newId:'BOX10',project:'10001',item:'P',unit:'個',location:'S1',
    basis:'counted',value:'10',r1request:eastId,r1arrived:'10',r1good:'10'},null);
  await selectOperation(op,'arrivalRevise');
  const arrival = input.locator('[name=arrival] option').filter({hasText:'BOX10'});
  await expect(arrival).toHaveAccessibleName(/架空窓口東、依頼日2026-10-30/);
  await expect(arrival).toHaveAttribute('label',/架空窓口東、依頼日2026-10-30/);
  await recorded(page,'arrivalRevise',{arrival:(await arrival.getAttribute('value'))!,arrived:'0',good:'0'},null);
  await selectOperation(op,'allocate');
  const west = input.locator('[name=request] option').filter({hasText:'架空窓口西'});
  await expect(west).toHaveAccessibleName(/架空窓口西、依頼日2026-10-31/);
  await expect(west).toHaveAttribute('label',/架空窓口西、依頼日2026-10-31/);
  const westId = (await west.getAttribute('value'))!;
  await recorded(page,'allocate',{receipt:'BOX10',request:westId,arrived:'10',good:'10'},null);
  await page.reload();
  await waitForApp(page);
  const state = await snapshotOf(page);
  expect(Object.keys(state.ledger.lots)).toEqual(['BOX10']);
  expect(state.ledger.lots['BOX10']!.quantity).toMatchObject({numeric:{value:10}});
  expect(state.supply.requests[eastId]!.arrivals).toMatchObject([{arrived:0,good:0}]);
  expect(state.supply.requests[westId]!.arrivals).toMatchObject([{arrived:10,good:10}]);
  await goTo(page,'supply');
  const panel = page.locator('#supply-forecast');
  await panel.getByRole('button',{name:'供給を試算する'}).click();
  await panel.getByLabel('品目・単位').selectOption({index:1});
  await expect(panel).toContainText('依頼 '+eastId+'　未着 25個');
  await expect(panel).toContainText('依頼 '+westId+'　未着 15個');
  await expect(panel).toContainText('残る不足 40個');
});

test('同量・同じ回答日の依頼を窓口と依頼日で区別し、分納した方だけ未着を減らす', async ({page}) => {
  const template = await setup(page);
  await generate(page,template,'10001');
  const order = {project:'10001',item:'P',unit:'個',quantity:'25',replyKind:'answered',replyDate:'2026-11-07'};
  const east = '架空材料管理 <東> & 第一';
  const west = '架空材料管理 西';
  await recorded(page,'requestRecord',{...order,vendor:east,requestedOn:'2026-10-30'},null);
  await recorded(page,'requestRecord',{...order,vendor:west,requestedOn:'2026-10-31'},null);
  const requests = Object.values((await snapshotOf(page)).supply.requests);
  const eastId = requests.find(r=>r.vendor===east)!.id;
  const westId = requests.find(r=>r.vendor===west)!.id;
  const receipt = {item:'P',unit:'個',location:'S1',basis:'counted'};
  await recorded(page,'receive',{...receipt,newId:'POOL',project:'common',value:'10'},null);
  const panel = page.locator('#supply-forecast');
  const inspect = async (remaining:number) => {
    await goTo(page,'supply');
    const saved = await sharedKeys(page);
    await page.locator('#supply article[data-group="10001/P/個"]').getByRole('button',{name:'この品目を試算'}).click();
    await panel.getByRole('checkbox',{name:/POOL/}).check();
    const lines = panel.locator('p').filter({hasText:'相手が回答した予定日2026-11-07'});
    await expect(lines.filter({hasText:'依頼 '+eastId+'　未着 25個'})).toContainText('依頼先「'+east+'」　依頼日2026-10-30');
    expect(await lines.evaluateAll(rows=>rows.every(row=>row.scrollWidth<=row.clientWidth+1))).toBe(true);
    if (remaining) {
      await expect(lines.filter({hasText:'依頼 '+westId+'　未着 '+remaining+'個'})).toContainText('依頼先「'+west+'」　依頼日2026-10-31');
    } else {
      await expect(lines).toHaveCount(1);
      await expect(panel).not.toContainText(west);
    }
    await expect(panel).toContainText('残る不足 '+(15+remaining)+'個');
    await expect(panel.locator('p').filter({hasText:'重複の可能性'})).toHaveCount(1);
    expect(await sharedKeys(page)).toEqual(saved);
  };
  await page.setViewportSize({width:390,height:844});
  await inspect(25);
  const receiveWest = (value:string) => recorded(page,'receive',{...receipt,newId:'WEST'+value,
    project:'10001',value,r1request:westId,r1arrived:value,r1good:value},null);
  await receiveWest('10');
  await inspect(15);
  const selectedWest = page.locator(`#supply [name=selected-request] option[value="${westId}"]`);
  await expect(selectedWest).toHaveAccessibleName(/未着15個.*依頼25個/,{timeout:1200});
  await selectOperation(form(page).locator('[name=op]'),'receive');
  const allocation = form(page).locator('[name=r1request]');
  const westChoice = allocation.locator(`option[value="${westId}"]`);
  await expect(westChoice).toHaveAttribute('label',/未着15個.*依頼25個.*架空材料管理 西/);
  await expect(westChoice).toHaveAccessibleName(/未着15個.*依頼25個/);
  await expect(allocation.locator(`option[value="${eastId}"]`)).toHaveAccessibleName(/未着25個.*依頼25個/);
  await receiveWest('15');
  await page.reload();
  await waitForApp(page);
  await inspect(0);
  await expect(selectedWest).toHaveAccessibleName(/未着0個.*依頼25個/);
});

test('同じ案件の依頼2件は合計で重複を判断し、後の依頼だけ届くと未着1件に戻る', async ({page}) => {
  const {first,second} = await twoRequests(page);
  const receipt = {item:'P',unit:'個',location:'S1',basis:'counted'};
  await recorded(page,'replyRecord',{request:second,replyKind:'answered',replyDate:'2026-11-07'},null);
  await recorded(page,'receive',{...receipt,newId:'POOL10',project:'common',value:'10'},null);
  const panel = page.locator('#supply-forecast');
  const inspect = async () => {
    await goTo(page,'supply');
    const saved = await sharedKeys(page);
    await page.locator('#supply article[data-group="10001/P/個"]').getByRole('button',{name:'この品目を試算'}).click();
    await expect(panel).not.toContainText('重複の可能性');
    await panel.getByRole('checkbox',{name:/POOL10/}).check();
    return saved;
  };
  const saved = await inspect();
  await expect(panel).toContainText('依頼 '+first+'　未着 20個　納期：未回答');
  await expect(panel).toContainText('依頼 '+second+'　未着 30個　納期：相手が回答した予定日2026-11-07');
  await expect(panel.locator('p').filter({hasText:'重複の可能性'})).toHaveText([
    '10001　未着合計 50個　配分後の不足 40個　重複の可能性　未着が不足を10個上回ります',
  ],{timeout:1000});
  const qty = panel.getByLabel('POOL10 の配分元数量');
  await qty.fill('0');
  await expect(panel).toContainText('未着合計 50個　配分後の不足 50個');
  await expect(panel).not.toContainText('重複の可能性');
  await expect(panel).not.toContainText('上回ります');
  await qty.fill('3');
  await expect(panel).toContainText('未着が不足を3個上回ります');
  await qty.fill('10');
  await expect(panel).toContainText('重複の可能性');
  expect(await sharedKeys(page)).toEqual(saved);
  await recorded(page,'receive',{...receipt,newId:'CASE30',project:'10001',value:'30',
    r1request:second,r1arrived:'30',r1good:'30'},null);
  await page.reload();
  await waitForApp(page);
  const after = await inspect();
  await expect(panel).toContainText('10001　依頼 '+first+'　未着 20個　重複の可能性');
  await expect(panel).toContainText('配分後の不足 10個　未着が不足を10個上回ります');
  await expect(panel).not.toContainText('2026-11-07');
  await expect(panel).not.toContainText('依頼 '+second);
  await expect(panel).not.toContainText('未着合計');
  await expect(panel).toContainText('残る不足 10個');
  expect(await sharedKeys(page)).toEqual(after);
  const state = await snapshotOf(page);
  expect(state.supply.requests[first]!.arrivals).toEqual([]);
  expect(state.supply.requests[second]!.arrivals).toMatchObject([{receiptLotId:'CASE30',arrived:30,good:30}]);
});

test('分納後の未着行で依頼の回答日程と試算用の次便を区別し、完納時には外す', async ({page}) => {
  const template = await setup(page);
  await generate(page,template,'10001');
  await recorded(page,'requestRecord',{project:'10001',item:'P',unit:'個',quantity:'50',
    vendor:'架空材料管理',requestedOn:'2026-10-31',replyKind:'estimated',replyDate:'2026-11-02'},null);
  const request = Object.keys((await snapshotOf(page)).supply.requests)[0]!;
  const receive = (value:string) => recorded(page,'receive',{newId:'CASE'+value,project:'10001',
    item:'P',unit:'個',location:'S1',basis:'counted',value,r1request:request,r1arrived:value,r1good:value},null);
  const panel = page.locator('#supply-forecast');
  const group = page.locator('#supply article[data-group="10001/P/個"]');
  const pending = panel.locator('p').filter({hasText:'依頼 '+request+'　未着'});
  const forecast = async () => {
    await goTo(page,'supply');
    await page.locator('#supply [name=asOf]').fill('2026-11-03');
    await panel.getByRole('button',{name:'供給を試算する'}).click();
    await panel.getByLabel('品目・単位').selectOption({index:1});
  };
  await receive('15');
  await forecast();
  await expect(group).toContainText('到着予定超過');
  await expect(pending).toContainText('未着 35個');
  await expect(pending).toContainText('推定の予定日2026-11-02',{timeout:1500});
  await recorded(page,'replyRecord',{request,replyKind:'answered',replyDate:'2026-11-06'},null);
  await forecast();
  await expect(group).not.toContainText('到着予定超過');
  await expect(pending).toContainText('相手が回答した予定日2026-11-06');
  await expect(panel).not.toContainText('2026-11-02');
  const saved = await sharedKeys(page);
  await panel.getByText('次便を試す',{exact:true}).click();
  await panel.getByLabel('次便の予定日').fill('2026-11-08');
  await panel.getByLabel('予定数量').fill('35');
  await panel.getByLabel('使用可能と仮定する数').fill('30');
  await expect(panel).toContainText('次便 2026-11-08　見込みの不足 5個');
  await expect(panel).toContainText('残る不足 35個');
  await expect(pending).toContainText('相手が回答した予定日2026-11-06');
  expect(await sharedKeys(page)).toEqual(saved);
  await receive('35');
  await page.reload();
  await waitForApp(page);
  await forecast();
  await expect(pending).toHaveCount(0);
  await expect(panel).toContainText('残る不足 0個　未配分残 0個');
  await expect(group).toContainText('依頼の未着 0個');
});

test('空台帳から依頼50個を15個と35個に分納し、次便の見込みを受領実績に重ねない', async ({page}) => {
  const template = await setup(page);
  for(const code of ['10001','10002'])await generate(page,template,code);
  await recorded(page,'requestRecord',{project:'10001',item:'P',unit:'個',quantity:'50',
    vendor:'架空材料管理',requestedOn:'2026-10-31',replyKind:'none'},null);
  const [request] = Object.keys((await snapshotOf(page)).supply.requests);
  expect(request).toBeTruthy();
  const receipt = {item:'P',unit:'個',location:'S1',basis:'counted'};
  await recorded(page,'receive',{...receipt,newId:'SHARED40',project:'common',value:'40'},null);
  const panel = page.locator('#supply-forecast');
  const check = async (pending:number, allocations:string[]) => {
    await goTo(page,'supply');
    const saved = await sharedKeys(page);
    await expect(panel.getByRole('table')).toHaveCount(0);
    await page.locator('#supply article[data-group="10002/P/個"]').getByRole('button',{name:'この品目を試算'}).click();
    await expect(panel.getByRole('columnheader',{name:'次便から配分'})).toHaveCount(0);
    const shared = panel.getByRole('checkbox',{name:/SHARED40/});
    await expect(shared).not.toBeChecked();
    await expect(panel).not.toContainText('重複の可能性');
    await shared.check();
    await expect(panel.locator('tbody td:nth-child(3)')).toHaveText(allocations);
    await expect(panel).toContainText('残る不足 '+(pending+10)+'個');
    if(pending){
      await expect(panel).toContainText('10001　依頼 '+request+'　未着 '+pending+'個　重複の可能性');
      await panel.getByText('次便を試す',{exact:true}).click();
      const plan = panel.getByLabel('予定数量');
      await expect(plan).toHaveValue('');
      await plan.fill(String(pending));
      await panel.getByLabel('使用可能と仮定する数').fill(String(pending));
      await expect(panel).toContainText('見込みの不足 10個');
      await expect(panel).toContainText('残る不足 '+(pending+10)+'個');
    }else{
      await expect(panel).not.toContainText('依頼 '+request);
    }
    expect(await sharedKeys(page)).toEqual(saved);
  };
  const receive = (value:string) => recorded(page,'receive',{...receipt,newId:'CASE'+value,
    project:'10001',value,r1request:request!,r1arrived:value,r1good:value},null);
  await check(50,['40','0']);
  await receive('15');
  await check(35,['35','5']);
  await receive('35');
  await check(0,['0','40']);
  await page.reload();
  await waitForApp(page);
  await check(0,['0','40']);
  const state = await snapshotOf(page);
  expect(state.supply.requests[request!]!.arrivals).toMatchObject([
    {receiptLotId:'CASE15',arrived:15,good:15},{receiptLotId:'CASE35',arrived:35,good:35},
  ]);
});

test('空台帳から4案件を依頼し、共通受入130個と170個だけで通常出庫の再開まで追う', async ({page}) => {
  test.setTimeout(90000);
  const template = await setup(page);
  for (const code of ['10001','10002','10003','10004']) {
    await generate(page,template,code);
    await recorded(page,'requestRecord',{project:code,item:'P',unit:'個',quantity:'50',
      vendor:'架空材料管理',requestedOn:'2026-10-31',replyKind:'none'},null);
  }
  const common = {item:'P',unit:'個',project:'common',location:'S1',basis:'counted'};
  await recorded(page,'receive',{...common,newId:'BOX130',value:'130'},null);
  const first = await compare(page,[50,50,30,0],70,0);
  await expect(first.panel.locator('p').filter({hasText:'重複の可能性'})).toHaveCount(3);
  await first.panel.getByText('次便を試す',{exact:true}).click();
  await first.panel.getByLabel('予定数量').fill('170');
  await first.panel.getByLabel('使用可能と仮定する数').fill('170');
  await expect(first.panel).toContainText('見込みの余り 100個');
  await first.finish();

  for (const code of ['10005','10006']) await generate(page,template,code);
  const six = await compare(page,[50,50,30,0,0,0],170,0);
  await six.finish();
  await recorded(page,'receive',{...common,newId:'BOX170',value:'170'},null);
  const covered = await compare(page,[50,50,50,50,50,50],0,0);
  await covered.panel.getByLabel('元の範囲の案件数').fill('4');
  await expect(covered.panel).toContainText('の残り 100個　拡張後（6件）の残り 0個');
  await expect(covered.panel).toContainText('次の案件が未登録');
  await expect(covered.panel).not.toContainText('10007');
  await covered.finish();

  await generate(page,template,'10007');
  await page.reload();
  await waitForApp(page);
  const final = await compare(page,[50,50,50,50,50,50,0],50,0);
  await expect(final.panel).toContainText('通常出庫の再開候補 10007');
  await final.finish();
  const state = await snapshotOf(page);
  expect(Object.keys(state.ledger.lots).sort()).toEqual(['BOX130','BOX170']);
  expect(Object.values(state.supply.requests).map(r => r.arrivals)).toEqual([[],[],[],[]]);
});
