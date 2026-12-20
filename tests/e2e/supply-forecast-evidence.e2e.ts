import { expect, test, type Page } from '@playwright/test';
import { initial, serialize } from '../../src/ui/storage.ts';
import { forecastExample } from '../fixtures/supply-forecast.ts';
import { answer, goTo, record, recorded, waitForApp } from './helpers.ts';
import { sharedKeys } from './conflict-helpers.ts';

async function openStock(page: Page) {
  const {ledger,supply} = forecastExample();
  await page.goto('/');
  await waitForApp(page);
  await page.evaluate(raw => {
    localStorage.setItem('fuzzy-stock/slot-A',raw);
    localStorage.setItem('fuzzy-stock/head','A');
  },serialize(initial(ledger,supply)));
  await page.reload();
  await goTo(page,'stock');
}

test('既知分0個と数量不明の合流後は再開を保留し、全体を数え直してから候補を出す', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await openStock(page);
  const recount = async (value:string) => {
    await record(page,'recount',{lot:'BOX130',value,causeUnknown:true},null);
    await answer(page,'included');
  };
  await recount('0');
  await recorded(page,'receive',{newId:'UNKNOWN',item:'P',unit:'個',location:'S1',project:'common',basis:'unknown',value:''},null);
  await recorded(page,'merge',{lot:'UNKNOWN',target:'BOX130'},null);
  await page.reload();
  await goTo(page,'supply');
  const before = await sharedKeys(page);
  const panel = page.locator('#supply-forecast');
  const entry = page.locator('#supply').getByRole('button',{name:'この品目を試算'}).first();
  await entry.click();
  const box = panel.getByRole('checkbox',{name:/BOX130/});
  await expect(box).toHaveAccessibleName(/数値部分の小計0個.*数が不明1件/);
  await box.check();
  const amount = panel.getByLabel('BOX130 の配分元数量');
  await expect(amount).toHaveAccessibleName(/既知分0個/,{timeout:1000});
  await expect(amount).not.toBeEditable();
  await expect(panel.getByText('既知分0個',{exact:true})).toBeVisible();
  await expect(panel).toContainText('試算対象 0個 ＋ 数量不明1件');
  await expect(panel).toContainText('全体の過不足は不明');
  await expect(panel).toContainText('通常出庫の再開候補 未決');
  await expect(panel).not.toContainText('残る不足 200個');
  await panel.getByText('次便を試す',{exact:true}).click();
  await panel.getByLabel('予定数量').fill('50');
  await panel.getByLabel('使用可能と仮定する数').fill('50');
  await expect(panel).toContainText('見込み未定');
  await expect(panel).not.toContainText('通常出庫の再開候補（見込み）');
  expect(await sharedKeys(page)).toEqual(before);
  await goTo(page,'stock');
  await recount('50');
  await goTo(page,'supply');
  await expect(panel.locator('table')).toHaveCount(0);
  await entry.click();
  await expect(box).not.toBeChecked();
  await box.check();
  await expect(panel).toContainText('試算対象 50個');
  await expect(amount).toBeEditable();
  await expect(amount).not.toHaveAccessibleName(/既知分/);
  await expect(panel).not.toContainText('数量不明');
  await expect(panel).toContainText('残る不足 150個');
  await expect(panel).toContainText('通常出庫の再開候補 10002');
});

test('数量不明2件を130個に合流しても試算対象と対象外で件数を失わない', async ({page}) => {
  await openStock(page);
  for (const newId of ['UNKNOWN-A','UNKNOWN-B']) {
    await recorded(page,'receive',{newId,item:'P',unit:'個',location:'S1',project:'common',basis:'unknown',value:''},null);
  }
  await recorded(page,'merge',{lot:'UNKNOWN-B',target:'UNKNOWN-A'},null);
  const panel = page.locator('#supply-forecast');
  const entry = page.locator('#supply').getByRole('button',{name:'この品目を試算'}).first();
  await goTo(page,'supply');
  await entry.click();
  await panel.getByRole('checkbox',{name:/UNKNOWN-A/}).check();
  await expect(panel).toContainText('試算用の割り当て待ち　UNKNOWN-A 数量不明2件');
  await expect(panel).toContainText('試算対象 数量不明2件　試算対象外 130個');
  await expect(panel.locator('table')).toHaveCount(0);
  const unknown = panel.getByRole('checkbox',{name:/UNKNOWN-A/});
  await unknown.uncheck();
  await panel.getByRole('checkbox',{name:/BOX130/}).check();
  await panel.getByText('次便を試す',{exact:true}).click();
  await panel.getByLabel('予定数量').fill('20');
  await panel.getByLabel('使用可能と仮定する数').fill('20');
  await expect(panel).toContainText('10003　1台1個　30台分　端数0個　次便後の見込み 50台分　端数0個');
  await unknown.check();
  await expect(panel).toContainText('見込み未定');
  await expect(panel).not.toContainText('次便後の見込み');
  await expect(panel).toContainText('この品目の手元配分で賄える台数　既知分のみ');
  await unknown.uncheck();
  await expect(panel).toContainText('次便後の見込み 50台分');
  await goTo(page,'stock');
  await recorded(page,'merge',{lot:'UNKNOWN-A',target:'BOX130'},null);
  await page.reload();
  await goTo(page,'supply');
  const saved = await sharedKeys(page);
  await entry.click();
  const box = panel.getByRole('checkbox',{name:/BOX130/});
  await expect(box).toHaveAccessibleName(/数値部分の小計130個.*数が不明2件/);
  await expect(panel.getByRole('checkbox',{name:/UNKNOWN-/})).toHaveCount(0);
  const totals = panel.locator('p').filter({hasText:'試算対象外'});
  await expect(totals).toContainText('試算対象外 130個 ＋ 数量不明2件');
  const limit = panel.getByText('既知分130個まで',{exact:true});
  await expect(limit).toBeHidden();
  await box.check();
  await expect(limit).toBeVisible({timeout:1000});
  await expect(panel.getByLabel('BOX130 の配分元数量')).toHaveAccessibleName(/既知分130個まで/);
  await panel.getByLabel('BOX130 の配分元数量').fill('100');
  await expect(totals).toContainText('試算対象 100個 ＋ 数量不明2件　試算対象外 30個');
  await expect(panel).toContainText('試算用の割り当て待ち　BOX130 100個 ＋ 数量不明2件',{timeout:1000});
  await expect(panel.locator('caption')).toContainText('既知分のみ');
  await expect(panel).toContainText('既知分だけの不足 100個');
  await expect(panel).toContainText('通常出庫の再開候補 未決');
  await panel.getByText('次便を試す',{exact:true}).click();
  await panel.getByLabel('予定数量').fill('100');
  await panel.getByLabel('使用可能と仮定する数').fill('100');
  await expect(panel).toContainText('見込み未定');
  await expect(panel).not.toContainText('見込みの余り');
  const amount = panel.getByLabel('BOX130 の配分元数量');
  await amount.fill('0');
  await expect(amount).toBeFocused();
  await expect(box).toBeChecked();
  await expect(totals).toHaveText('試算対象 数量不明2件　試算対象外 130個');
  await expect(panel).toContainText('BOX130 0個 ＋ 数量不明2件');
  await expect(panel).toContainText('次便 時期未定　見込み未定　予定数量 100個　使用可能数（仮） 100個');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel).not.toContainText('既知分だけの不足');
  await expect(panel).not.toContainText('通常出庫の再開候補');
  await amount.fill('1');
  await expect(totals).toHaveText('試算対象 1個 ＋ 数量不明2件　試算対象外 129個');
  await expect(panel).toContainText('既知分だけの不足 199個');
  await expect(panel).toContainText('通常出庫の再開候補 未決');
  await expect(panel).toContainText('見込み未定');
  await expect(panel).not.toContainText('見込みの余り');
  await box.uncheck();
  await expect(limit).toBeHidden();
  await expect(totals).toContainText('試算対象外 130個 ＋ 数量不明2件');
  expect(await sharedKeys(page)).toEqual(saved);
});

test('幅390で概算とラベルと不明を合流し、配分元の上限と訂正後の明細にも根拠を残す', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await openStock(page);
  const common = {item:'P',unit:'個',location:'S1',project:'common'};
  for (const [newId,basis,value] of [['EST','approximate','20'],['LABEL','label','10'],['UNKNOWN','unknown','']] as const)
    await recorded(page,'receive',{...common,newId,basis,value},null);
  for (const lot of ['LABEL','UNKNOWN']) await recorded(page,'merge',{lot,target:'EST'},null);
  await goTo(page,'supply');
  const saved = await sharedKeys(page);
  const panel = page.locator('#supply-forecast');
  await page.locator('#supply').getByRole('button',{name:'この品目を試算'}).first().click();
  await panel.getByRole('checkbox',{name:/EST/}).check();
  const amount = panel.getByLabel('EST の配分元数量');
  await expect(amount).toHaveAccessibleName(/既知分約30個まで（未確認分あり）/,{timeout:1000});
  await amount.fill('31');
  await expect(panel.getByRole('alert')).toContainText('EST の上限は 30個');
  await expect(panel.locator('table')).toHaveCount(0);
  await amount.fill('15');
  await expect(panel.locator('p').filter({hasText:'試算用の割り当て待ち'})).toContainText(
    'EST 約15個（未確認分あり） ＋ 数量不明1件',{timeout:1000});
  await expect(panel).toContainText('試算対象 約15個（未確認分あり） ＋ 数量不明1件');
  await expect(panel).toContainText('既知分だけの不足 185個');
  await expect(panel).toContainText('通常出庫の再開候補 未決');
  await expect(panel.getByRole('alert')).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(await sharedKeys(page)).toEqual(saved);
});

for (const basis of ['approximate','label']) test('実数と混ぜた箱の根拠を比較と次便にも示し、対象外にすると再開候補を戻す '+basis, async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await openStock(page);
  await recorded(page,'receive',{newId:'EXTRA',item:'P',unit:'個',location:'S1',project:'common',basis,value:'20'},null);
  await goTo(page,'supply');
  const saved = await sharedKeys(page);
  const panel = page.locator('#supply-forecast');
  await page.locator('#supply').getByRole('button',{name:'この品目を試算'}).first().click();
  await panel.getByRole('checkbox',{name:/BOX130/}).check();
  await panel.getByLabel('BOX130 の配分元数量').fill('100');
  const extra = panel.getByRole('checkbox',{name:/EXTRA/});
  await extra.check();
  await panel.getByLabel('元の範囲の案件数').fill('2');
  await panel.getByText('次便を試す',{exact:true}).click();
  await panel.getByLabel('予定数量').fill('50');
  const usable = panel.getByLabel('使用可能と仮定する数');
  await usable.fill('30');
  const comparison = panel.locator('p').filter({hasText:'元の範囲（'});
  const next = panel.locator('p').filter({hasText:'見込みの不足'});
  await expect(comparison).toContainText('残り 20個');
  await expect(next).toContainText('見込みの不足 50個');
  await expect(panel).toContainText('通常出庫の再開候補（見込み） 未決');
  await expect(comparison).toContainText('参考値');
  await expect(panel.locator('p').filter({hasText:'元の範囲の不足'})).toContainText('参考値');
  await expect(next).toContainText('参考値');
  const amount = panel.getByLabel('EXTRA の配分元数量');
  await amount.fill('0');
  await expect(extra).toBeChecked();
  await expect(panel).toContainText('試算対象 100個　試算対象外',{timeout:1500});
  await expect(panel).toContainText('EXTRA 0個');
  await expect(comparison).not.toContainText('参考値');
  await expect(next).not.toContainText('参考値');
  await expect(panel).toContainText('通常出庫の再開候補 10003');
  await amount.fill('1');
  await expect(comparison).toContainText('参考値');
  await expect(next).toContainText('参考値');
  await expect(panel).not.toContainText('通常出庫の再開候補 10003');
  await extra.uncheck();
  await usable.fill('50');
  await expect(comparison).not.toContainText('参考値');
  await expect(next).not.toContainText('参考値');
  await expect(panel).toContainText('通常出庫の再開候補 10003');
  await expect(panel).toContainText('通常出庫の再開候補（見込み） 10004');
  expect(await sharedKeys(page)).toEqual(saved);
});

test('複数案件の数量不明の専用箱を棚と照合し、数え直した箱を確認対象から外す',async ({page})=>{
  await page.setViewportSize({width:390,height:844});
  await openStock(page);
  for (const [newId,project,location] of [
    ['LATE','10004','S2'],['FIRST','10002','S1'],['SECOND','10002','S2']
  ] as const) {
    await recorded(page,'receive',{newId,project,location,item:'P',unit:'個',basis:'unknown',value:''},null);
  }
  const inspect = async (expected:string[],cases:string[])=>{
    await goTo(page,'supply');
    const saved = await sharedKeys(page);
    await page.locator('#supply').getByRole('button',{name:'この品目を試算'}).first().click();
    const panel = page.locator('#supply-forecast');
    await panel.getByRole('checkbox',{name:/BOX130/}).check();
    await expect(panel.locator('p').filter({hasText:'専用分の数量を確認'})).toHaveText(expected,{timeout:1500});
    await expect(panel.locator('tbody th')).toHaveText(cases);
    await expect(panel.getByRole('checkbox',{name:/FIRST|SECOND|LATE|KNOWN/})).toHaveCount(0);
    await panel.getByRole('button',{name:'試算を閉じる'}).click();
    expect(await sharedKeys(page)).toEqual(saved);
  };
  const first = '10002　専用分の数量を確認　FIRST（S1）';
  const second = '10002　専用分の数量を確認　SECOND（S2）';
  const late = '10004　専用分の数量を確認　LATE（S2）';
  await inspect([first,second,late],['10001']);
  const sameShelf = {project:'10004',location:'S2',item:'P',unit:'個'};
  await recorded(page,'receive',{...sameShelf,newId:'KNOWN',basis:'counted',value:'5'},null);
  await recorded(page,'merge',{lot:'LATE',target:'KNOWN'},null);
  const merged = '10004　専用分の数量を確認　KNOWN（S2）　数値部分の小計5個、ほかに数が不明1件。全体数量は不明';
  await inspect([first,second,merged],['10001']);
  await recorded(page,'hold',{lot:'KNOWN',reason:'defective'},null);
  await recorded(page,'hold',{lot:'KNOWN',reason:'returnPending'},null);
  await inspect([first,second,merged+'　不良・返却待ち'],['10001']);
  await recorded(page,'release',{lot:'KNOWN',reason:'returnPending'},null);
  await inspect([first,second,merged+'　不良'],['10001']);
  await recorded(page,'release',{lot:'KNOWN',reason:'defective'},null);
  await record(page,'recount',{lot:'FIRST',value:'10',receiptEffect:'derive',causeText:'棚S1で確認'},null);
  await answer(page,'included');
  await inspect([second,merged],['10001']);
  await record(page,'recount',{lot:'SECOND',value:'5',receiptEffect:'derive',causeText:'棚S2で確認'},null);
  await answer(page,'included');
  await page.reload();
  await waitForApp(page);
  await inspect([merged],['10001','10002','10003']);
  for (const [newId,basis,value] of [['LABEL','label','4'],['EST','approximate','3']] as const) {
    await recorded(page,'receive',{...sameShelf,newId,basis,value},null);
    await recorded(page,'merge',{lot:newId,target:'KNOWN'},null);
  }
  await inspect(['10004　専用分の数量を確認　KNOWN（S2）　数値部分の小計約12個・中身未確認部分あり、ほかに数が不明1件。全体数量は不明'],
    ['10001','10002','10003']);
});

test('工程中は未着を残して配分を保留し、専用分を全量引き渡すと共通在庫の試算を再開する',async ({page})=>{
  await openStock(page);
  await recorded(page,'requestRecord',{project:'10004',item:'P',unit:'個',quantity:'25',
    vendor:'架空材料管理',requestedOn:'2026-10-31',replyKind:'none'},null);
  await recorded(page,'start',{process:'R組立',newId:'WIP',item:'P',project:'10003',
    location:'T',basis:'counted',value:'20'},'09:00');
  const panel = page.locator('#supply-forecast');
  const inspect = async (blocked:boolean) => {
    await goTo(page,'supply');
    const saved = await sharedKeys(page);
    await page.locator('#supply').getByRole('button',{name:'この品目を試算'}).first().click();
    await panel.getByRole('checkbox',{name:/BOX130/}).check();
    if (blocked) {
      await expect(panel).toContainText('10003 に工程中の専用分があります');
      await expect(panel.getByRole('table')).toHaveCount(0);
      await expect(panel).toContainText(/10004\s+依頼 .+未着 25個.*架空材料管理/,{timeout:1000});
      await expect(panel).not.toContainText('配分後の不足');
    } else {
      await expect(panel.locator('tbody th')).toHaveText(['10001','10002','10003','10004'],{timeout:1500});
      await expect(panel.locator('tbody td:nth-child(3)')).toHaveText(['50','50','30','0']);
      await expect(panel).toContainText('残る不足 50個');
      await expect(panel).toContainText(/10004\s+依頼 .+未着 25個.*配分後の不足 50個/);
    }
    await panel.getByRole('button',{name:'試算を閉じる'}).click();
    expect(await sharedKeys(page)).toEqual(saved);
  };
  await inspect(true);
  await recorded(page,'finish',{lot:'WIP',childId:'CHECK',basis:'counted',value:'20'},'10:00');
  await recorded(page,'inspect',{lot:'CHECK',childId:'GOOD',basis:'counted',value:'20'},'10:10');
  await recorded(page,'toNext',{lot:'GOOD',childId:'PART',basis:'counted',value:'19',location:'N'},'10:20');
  await inspect(true);
  await recorded(page,'toNext',{lot:'GOOD',childId:'LAST',basis:'counted',value:'1',location:'N'},'10:30');
  await page.reload();
  await waitForApp(page);
  await inspect(false);
});

for (const [unknown,working] of [['10002','10003'],['10003','10002']] as const) {
  test('数量不明の'+unknown+'と工程中の'+working+'が重なる間は全体の配分を保留する',async ({page})=>{
    await openStock(page);
    await recorded(page,'receive',{newId:'PRIVATE',project:unknown,item:'P',unit:'個',location:'S1',basis:'unknown',value:''},null);
    await recorded(page,'start',{process:'R組立',newId:'WIP',item:'P',project:working,
      location:'T',basis:'counted',value:'20'},'09:00');
    const panel = page.locator('#supply-forecast');
    const check = async (expected:string[])=>{
      await goTo(page,'supply');
      const saved = await sharedKeys(page);
      await page.locator('#supply').getByRole('button',{name:'この品目を試算'}).first().click();
      await panel.getByRole('checkbox',{name:/BOX130/}).check();
      await expect(panel).toContainText(unknown+' 以降は判断保留（専用在庫の数量不明）',{timeout:1200});
      if (!expected.length) {
        await expect(panel).toContainText(working+' に工程中の専用分があります',{timeout:1200});
        await expect(panel.getByRole('table')).toHaveCount(0);
      } else {
        await expect(panel).not.toContainText('工程中の専用分');
        await expect(panel.locator('tbody th')).toHaveText(expected);
      }
      await panel.getByRole('button',{name:'試算を閉じる'}).click();
      expect(await sharedKeys(page)).toEqual(saved);
    };
    await check([]);
    await recorded(page,'finish',{lot:'WIP',childId:'CHECK',basis:'counted',value:'20'},'10:00');
    await recorded(page,'inspect',{lot:'CHECK',childId:'GOOD',basis:'counted',value:'20'},'10:10');
    await recorded(page,'toNext',{lot:'GOOD',childId:'PART',basis:'counted',value:'20',location:'N'},'10:20');
    await check(unknown==='10002'?['10001']:['10001','10002']);
    await record(page,'recount',{lot:'PRIVATE',value:'10',receiptEffect:'derive',causeText:'専用箱の残りを数えた'},null);
    await answer(page,'included');
    await page.reload();
    await goTo(page,'supply');
    await page.locator('#supply').getByRole('button',{name:'この品目を試算'}).first().click();
    await panel.getByRole('checkbox',{name:/BOX130/}).check();
    await expect(panel.locator('tbody th')).toHaveText(['10001','10002','10003','10004']);
    await expect(panel.locator('tbody td:nth-child(3)')).toHaveText(unknown==='10002'
      ? ['50','40','30','10'] : ['50','30','40','10']);
    await expect(panel).toContainText('残る不足 40個');
    await expect(panel).not.toContainText('判断保留');
  });
}

test('数量不明だけでも案件ごとの未着合計を示し、別案件の依頼や配分後の不足を混ぜない',async ({page})=>{
  await page.setViewportSize({width:390,height:844});
  await openStock(page);
  for (const [project,quantity,vendor] of [
    ['10002','7','架空の倉庫B'],['10001','20','架空の倉庫A'],
    ['10002','8','架空の倉庫C'],['10001','30','架空の倉庫D']
  ] as const) {
    await recorded(page,'requestRecord',{project,item:'P',unit:'個',quantity,vendor,requestedOn:'2026-10-31',replyKind:'none'},null);
  }
  await recorded(page,'receive',{item:'P',unit:'個',location:'S1',project:'common',newId:'UNKNOWN',basis:'unknown',value:''},null);
  await goTo(page,'supply');
  const saved = await sharedKeys(page);
  await page.locator('#supply').getByRole('button',{name:'この品目を試算'}).first().click();
  const panel = page.locator('#supply-forecast');
  await panel.getByRole('checkbox',{name:/UNKNOWN/}).check();
  const totals = panel.locator('p').filter({hasText:'未着合計'});
  await expect(totals).toHaveText(['10001　未着合計 50個','10002　未着合計 15個'],{timeout:1200});
  const details = panel.locator('p').filter({hasText:'依頼先「架空の倉庫'});
  await expect(details).toHaveCount(4);
  await expect(details.filter({hasText:'10001'})).toHaveText([/未着 20個.*倉庫A/,/未着 30個.*倉庫D/]);
  await expect(details.filter({hasText:'10002'})).toHaveText([/未着 7個.*倉庫B/,/未着 8個.*倉庫C/]);
  await expect(panel).not.toContainText('配分後の不足');
  await expect(panel).not.toContainText('重複の可能性');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await panel.getByRole('checkbox',{name:/BOX130/}).check();
  await expect(totals).toHaveText([/10001　未着合計 50個　配分後の不足 0個/,/10002　未着合計 15個　配分後の不足 0個/]);
  await expect(details).toHaveCount(4);
  expect(await sharedKeys(page)).toEqual(saved);
});

test('概算・ラベル・数量不明の箱を選び直すと試算対象と対象外の根拠も移る', async ({page}) => {
  await openStock(page);
  await recorded(page,'requestRecord',{project:'10001',item:'P',unit:'個',quantity:'50',
    vendor:'架空材料管理',requestedOn:'2026-10-31',replyKind:'none'},null);
  const common = {item:'P',unit:'個',location:'S1',project:'common'};
  for (const [newId,basis,value] of [['EST','approximate','20'],['LABEL','label','10'],['UNKNOWN','unknown','']] as const)
    await recorded(page,'receive',{...common,newId,basis,value},null);
  await goTo(page,'supply');
  const saved = await sharedKeys(page);
  const panel = page.locator('#supply-forecast');
  await page.locator('#supply').getByRole('button',{name:'この品目を試算'}).first().click();
  const box = (id:string) => panel.getByRole('checkbox',{name:new RegExp(id)});
  const totals = panel.locator('p').filter({hasText:'試算対象外'});
  await box('EST').check();
  await box('LABEL').check();
  await expect(panel).toContainText('試算用の割り当て待ち　EST 約20個、LABEL 10個（未確認分あり）',{timeout:1000});
  await expect(totals).toContainText('試算対象 約30個（未確認分あり）');
  await expect(totals).toContainText('試算対象外 130個');
  await expect(totals).not.toContainText('試算対象外 約');
  await expect(totals).toContainText('数量不明1件');
  await panel.getByLabel('EST の配分元数量').fill('5');
  await expect(totals).toContainText('試算対象 約15個（未確認分あり）');
  await expect(totals).toContainText('試算対象外 約145個');
  await box('UNKNOWN').check();
  await expect(panel.getByRole('table')).toHaveAccessibleName(/既知分のみ/);
  await expect(panel.locator('strong')).toContainText('賄える台数　既知分のみ');
  await expect(panel).toContainText('既知分だけの不足 185個');
  const warning = panel.locator('p').filter({hasText:'重複の可能性'});
  await expect(warning).toContainText('未着が不足を15個上回ります　既知分のみ・参考値',{timeout:1500});
  await expect(panel.getByRole('table')).toHaveAccessibleName(/既知分のみ・参考値/);
  await expect(panel.locator('strong')).toContainText('既知分のみ・参考値');
  await expect(panel).toContainText('既知分だけの不足 185個（参考値）',{timeout:1500});
  await panel.getByText('次便を試す',{exact:true}).click();
  await panel.getByLabel('予定数量').fill('200');
  await panel.getByLabel('使用可能と仮定する数').fill('200');
  await expect(panel).toContainText('見込み未定');
  await expect(panel).not.toContainText('見込みの余り');
  await box('EST').uncheck();
  await expect(warning).toContainText('未着が不足を10個上回ります　既知分のみ・参考値');
  await panel.getByLabel('LABEL の配分元数量').fill('0');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(warning).toHaveCount(0);
  await expect(totals).toContainText('試算対象 数量不明1件');
  await box('LABEL').uncheck();
  await expect(warning).toHaveCount(0);
  await expect(panel.locator('table')).toHaveCount(0);
  await expect(totals).toContainText('試算対象 数量不明1件　試算対象外 約160個（未確認分あり）');
  await expect(panel).toContainText('次便 時期未定　見込み未定　予定数量 200個　使用可能数（仮） 200個');
  const pending = panel.locator('p').filter({hasText:'依頼先「架空材料管理」'});
  await expect(pending).toHaveCount(1,{timeout:1200});
  await expect(pending).toContainText(/10001\s+依頼 .+未着 50個.*納期.*依頼日2026-10-31/);
  await expect(pending).not.toContainText('配分後の不足');
  await expect(panel).not.toContainText('次便分の照合');
  await expect(panel).not.toContainText('通常出庫の再開候補');
  await expect(panel).not.toContainText('試算対象 0個');
  await box('BOX130').check();
  await expect(pending).toHaveCount(1);
  await expect(pending).toContainText('配分後の不足 0個　既知分のみ');
  await expect(warning).toContainText('未着が不足を50個上回ります　既知分のみ');
  await expect(warning).not.toContainText('参考値');
  await expect(panel).toContainText('既知分だけの不足 70個。全体の過不足は不明です。');
  await box('UNKNOWN').uncheck();
  await expect(warning).not.toContainText('既知分のみ');
  await expect(totals).toContainText('試算対象 130個　試算対象外 約30個（未確認分あり）');
  await expect(panel).toContainText('見込みの余り 130個');
  expect(await sharedKeys(page)).toEqual(saved);
});
