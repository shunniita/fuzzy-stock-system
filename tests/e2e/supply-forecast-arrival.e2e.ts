import { expect, test, type Page } from '@playwright/test';
import { recordRequest } from '../../src/domain/supply.ts';
import { initial, serialize } from '../../src/ui/storage.ts';
import { forecastExample } from '../fixtures/supply-forecast.ts';
import { answer, goTo, record, recorded, waitForApp } from './helpers.ts';
import { sharedKeys, snapshotOf } from './conflict-helpers.ts';

async function seed(page: Page) {
  const {ledger,supply} = forecastExample();
  const at = '2026-10-31T09:00:00+09:00';
  const ordered = recordRequest(supply,ledger.masters,{actor:'架空担当A',eventId:'order',occurredAt:at,recordedAt:at},{
    item:'P',unit:'個',project:{kind:'case',id:'10003'},quantity:50,vendor:'架空手配先',
    requestedOn:'2026-10-31',reply:{kind:'none'},
  });
  await page.goto('/');
  await waitForApp(page);
  await page.evaluate(raw => {
    localStorage.setItem('fuzzy-stock/slot-A',raw);
    localStorage.setItem('fuzzy-stock/head','A');
  },serialize(initial(ledger,ordered)));
  await page.reload();
  await waitForApp(page);
}

async function inspect(page: Page, outstanding: number) {
  await goTo(page,'supply');
  const saved = await sharedKeys(page);
  const panel = page.locator('#supply-forecast');
  await expect(panel.getByRole('table')).toHaveCount(0);
  const group = page.locator('#supply article[data-group="10003/P/個"]');
  await expect(group).toContainText('依頼の未着 '+outstanding+'個');
  await group.getByRole('button',{name:'この品目を試算'}).click();
  await expect(panel.getByRole('columnheader',{name:'次便から配分'})).toHaveCount(0);
  await panel.getByRole('checkbox',{name:/BOX130/}).check();
  await expect(panel).toContainText('10003　依頼 order　未着 '+outstanding+'個　重複の可能性');
  return {panel,unchanged:async () => expect(await sharedKeys(page)).toEqual(saved)};
}

test('次便170個を専用20個と共通150個に分けて受け取り、到着の照合と試算を分離する', async ({page}) => {
  await seed(page);
  const first = await inspect(page,50);
  await first.panel.getByText('次便を試す',{exact:true}).click();
  await first.panel.getByLabel('予定数量').fill('170');
  await first.panel.getByLabel('使用可能と仮定する数').fill('170');
  await expect(first.panel).toContainText('残る不足 70個');
  await expect(first.panel).toContainText('見込みの余り 100個');
  await first.unchanged();

  const receipt = {item:'P',unit:'個',basis:'counted',location:'S1'};
  await recorded(page,'receive',{...receipt,newId:'CASE20',project:'10003',value:'20'},null);
  const partial = await inspect(page,50);
  await expect(partial.panel.getByRole('checkbox',{name:/CASE20/})).toHaveCount(0);
  await expect(partial.panel).toContainText('残る不足 50個');
  await expect(partial.panel).toContainText('通常出庫の再開候補 10004');
  await partial.unchanged();

  await recorded(page,'allocate',{receipt:'CASE20',request:'order',arrived:'20',good:'20'},null);
  const matched = await inspect(page,30);
  await expect(matched.panel).toContainText('残る不足 50個');
  await matched.unchanged();

  await recorded(page,'receive',{...receipt,newId:'COMMON150',project:'common',value:'150'},null);
  for (const reload of [false,true]) {
    if (reload) { await page.reload(); await waitForApp(page); }
    const full = await inspect(page,30);
    await full.panel.getByRole('checkbox',{name:/COMMON150/}).check();
    await expect(full.panel.locator('tbody td:nth-child(3)')).toHaveText(['50','50','30','50']);
    await expect(full.panel).toContainText('残る不足 0個　未配分残 100個');
    await expect(full.panel).toContainText('通常出庫の再開候補 未決');
    await full.unchanged();
    const state = await snapshotOf(page);
    expect(state.supply.requests['order']?.arrivals).toMatchObject([{receiptLotId:'CASE20',arrived:20,good:20}]);
  }
});

test('専用の良品15個を使える案件は全数の再開候補にせず、未着30個と次便30個を重ねない', async ({page}) => {
  await seed(page);
  await recorded(page,'receive',{newId:'CASE20',item:'P',unit:'個',location:'S1',project:'10003',
    basis:'counted',value:'20',r1request:'order',r1arrived:'20',r1good:'15'},null);
  await record(page,'split',{lot:'CASE20',childId:'BAD5',basis:'counted',value:'5'},null);
  await answer(page,'notIncluded');
  await recorded(page,'hold',{lot:'BAD5',reason:'defective'},null);
  const {panel,unchanged} = await inspect(page,30);
  await panel.getByLabel('BOX130 の配分元数量').fill('100');
  await expect(panel).toContainText('残る不足 85個');
  await expect(panel).not.toContainText('重複の可能性');
  const request = panel.locator('p').filter({hasText:'10003　依頼 order'});
  await expect(request).toContainText('未着 30個　配分後の不足 35個');
  await expect(request).toContainText('到着20個・不足の解消に充てた良品15個',{timeout:1500});
  const row = panel.locator('tbody tr').filter({hasText:'10003'});
  await expect(row.locator('td')).toHaveText(['50','0','35','一部充足','0']);
  await panel.getByText('次便を試す',{exact:true}).click();
  await panel.getByLabel('予定数量').fill('30');
  await panel.getByLabel('使用可能と仮定する数').fill('30');
  await expect(row.locator('td').last()).toHaveText('5');
  await expect(panel).toContainText('見込みの不足 55個');
  await expect(panel).toContainText('10003 はあと5個不足');
  await expect(panel).toContainText('10003 はあと35個不足');
  await expect(request).toContainText('到着20個・不足の解消に充てた良品15個');
  await expect(request).toContainText('未着 30個　配分後の不足 35個');
  const check = panel.locator('p').filter({hasText:'次便分の照合'});
  await expect(check).toHaveText('10003　次便分の照合　次便から30個を配分する見込み　未着30個と同じ手配か確認してください。',{timeout:1200});
  await expect(panel).not.toContainText('重複の可能性');
  const usable = panel.getByLabel('使用可能と仮定する数');
  await usable.fill('10');
  await expect(check).toContainText('次便から10個を配分する見込み　未着30個');
  await usable.clear();
  await expect(check).toHaveCount(0);
  await usable.fill('0');
  await expect(check).toHaveCount(0);
  await usable.fill('30');
  await expect(check).toHaveCount(1);
  await expect(panel).not.toContainText('通常出庫の再開候補 10003');
  await unchanged();

  await recorded(page,'receive',{newId:'CASE30',item:'P',unit:'個',location:'S1',project:'10003',
    basis:'counted',value:'30',r1request:'order',r1arrived:'30',r1good:'30'},null);
  await page.reload();
  await waitForApp(page);
  await goTo(page,'supply');
  const saved = await sharedKeys(page);
  await page.locator('#supply article[data-group="10003/P/個"]').getByRole('button',{name:'この品目を試算'}).click();
  await panel.getByRole('checkbox',{name:/BOX130/}).check();
  await panel.getByLabel('BOX130 の配分元数量').fill('100');
  await expect(panel).toContainText('残る不足 55個');
  await expect(request).toContainText('到着50個・未着0個・不足の解消に充てた良品45個　配分後の不足 5個',{timeout:1500});
  await expect(request).not.toContainText('納期');
  await expect(panel).not.toContainText('重複の可能性');
  await panel.getByLabel('BOX130 の配分元数量').fill('105');
  await expect(panel).toContainText('通常出庫の再開候補 10004');
  await expect(request).toHaveCount(0);
  expect(await sharedKeys(page)).toEqual(saved);
});

test('分納の割り当てだけを訂正し、依頼1件の未着と手元配分後の不足を並べて照合する', async ({page}) => {
  await seed(page);
  await recorded(page,'receive',{newId:'CASE20',item:'P',unit:'個',location:'S1',project:'10003',
    basis:'counted',value:'20',r1request:'order',r1arrived:'20',r1good:'20'},null);
  const first = await inspect(page,30);
  await expect(first.panel).toContainText('残る不足 50個');
  await first.unchanged();
  const arrival = (await snapshotOf(page)).supply.requests.order!.arrivals[0]!.id;
  await recorded(page,'arrivalRevise',{arrival:'order/'+arrival,arrived:'15',good:'15'},null);
  await recorded(page,'replyRecord',{request:'order',replyKind:'answered',replyDate:'2027-01-25'},null);
  await page.reload();
  await waitForApp(page);
  const {panel,unchanged} = await inspect(page,35);
  const pending = panel.locator('p').filter({hasText:'依頼 order'});
  await expect(pending).toContainText('2027-01-25');
  await expect(panel).toContainText('残る不足 50個');
  await panel.getByText('次便を試す',{exact:true}).click();
  await panel.getByLabel('予定数量').fill('35');
  await panel.getByLabel('使用可能と仮定する数').fill('35');
  await expect(panel).toContainText('見込みの不足 15個');
  await expect(pending).toContainText('配分後の不足 0個',{timeout:1200});
  await panel.getByLabel('BOX130 の配分元数量').fill('110');
  await expect(pending).toContainText('配分後の不足 20個');
  await expect(pending).toContainText('未着 35個');
  await expect(panel).toContainText('見込みの不足 35個');
  await unchanged();
});

test('組付後の不良を外した1個だけを再び必要とし、交換後は通常出庫候補が戻る', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await seed(page);
  const install = async (lot:string,value:string) => {
    await recorded(page,'register',{newId:lot,item:'P',location:'S1',project:'10003',basis:'counted',value},null);
    await record(page,'use',{lot,basis:'counted',value,usedFor:'10003 組付け'},null);
    await answer(page,'notIncluded');
  };
  const check = async (removed:boolean) => {
    const {panel,unchanged} = await inspect(page,50);
    const row = panel.locator('tbody tr').filter({hasText:'10003'});
    await expect(panel).toContainText(removed ? '残る不足 51個' : '残る不足 50個');
    await expect(panel).toContainText(removed ? '10003 はあと1個不足' : '通常出庫の再開候補 10004');
    await expect(panel).toContainText('10003　1台1個　30台分　端数0個');
    await expect(row.locator('td')).toHaveText(['50',removed ? '31' : '30','30',removed ? '1' : '0',removed ? '一部充足' : '充足','0'],{timeout:1200});
    await expect(panel.locator('thead th')).toHaveText(['案件ID','必要数','組付後の残必要数','手元から配分','残る不足','試算上の状態','専用分の余り（参考）']);
    const required = panel.getByRole('columnheader',{name:'必要数',exact:true});
    await required.scrollIntoViewIfNeeded();
    await expect(required).toBeInViewport({ratio:1});
    await expect(panel.getByRole('columnheader',{name:'組付後の残必要数'})).toBeInViewport({ratio:1});
    await unchanged();
  };
  await install('PART20','20');
  await check(false);
  await recorded(page,'removeDefect',{lot:'PART20',removed:'1',reason:'組付け後の不良'},null);
  await check(true);
  await install('REPLACE1','1');
  await page.reload();
  await waitForApp(page);
  await check(false);
});
