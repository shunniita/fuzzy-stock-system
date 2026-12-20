import { expect, test, type Page } from '@playwright/test';
import { goTo, opLabels, record, recorded, selectOperation, set, startEmpty, storageBytes, waitForApp, waitForPersistence } from './helpers.ts';
import { draftOf, snapshotOf } from './conflict-helpers.ts';

const request = { project: 'B-001', item: 'P', unit: '個', quantity: '5', vendor: '架空の仕入先X', requestedOn: '2026-10-02', replyKind: 'none', replyDate: '' };
const form = (page: Page) => page.getByRole('form', { name: '操作の入力' });
const actions = (page: Page) => page.locator('#supply').getByRole('group', { name: 'この依頼にできる操作' });

async function pickRequest(page: Page, id: string): Promise<void> {
  await goTo(page, 'supply');
  await page.locator('#supply article[data-group="B-001/P/個"]').getByRole('button', { name: id, exact: true }).click();
  await expect(page.locator('#request-selected-h')).toBeFocused();
}

for (const op of ['receive','allocate'] as const) test(op+'：入力中の依頼の取消理由だけを重複なく最新記録に表示する', async ({page,context}) => {
  await startEmpty(page);
  await recorded(page,'requestRecord',request,'08:00');
  await recorded(page,'requestRecord',{...request,vendor:'架空西'},'08:01');
  await recorded(page,'requestCancel',{request:'op2',reason:'対象外の理由'},'08:02');
  await recorded(page,'receive',{newId:'WAIT',item:'P',project:request.project,unit:'個',location:'S1',basis:'counted',value:'5'},'08:03');
  const other = await context.newPage();
  await other.goto('/');
  await waitForApp(other);
  const field = (name:string) => form(other).locator(`[name=${name}]`);
  await selectOperation(field('op'),op);
  if (op === 'receive') {
    await field('r2request').selectOption('op1');
    await field('r3request').selectOption('op1');
    await field('r3arrived').fill('3');
  } else {
    await field('receipt').selectOption('WAIT');
    await field('request').selectOption('op1');
    await field('arrived').fill('3');
  }
  await recorded(page,'requestCancel',{request:'op1',reason:'手配変更 <b>架空</b>'},'08:04');
  const panel = other.locator('#conflict');
  await expect(panel).toContainText('未解消');
  await other.reload();
  await waitForApp(other);
  const notice = panel.getByText('現在の台帳で依頼op1は取消済み（理由「手配変更 <b>架空</b>」）',{exact:true});
  await expect(notice).toHaveCount(1);
  await expect(panel).not.toContainText('対象外の理由');
  expect((await snapshotOf(other)).supply.requests.op1?.arrivals).toEqual([]);
});

test('依頼から受け取りを入力中に別タブで取消。照合後は有効な依頼だけに到着を記録する', async ({page,context}) => {
  await startEmpty(page);
  await recorded(page,'requestRecord',request,'08:00');
  await recorded(page,'requestRecord',{...request,vendor:'架空西'},'08:01');
  const other = await context.newPage();
  await other.goto('/');
  await waitForApp(other);
  await pickRequest(other,'op1');
  await actions(other).getByRole('button',{name:opLabels.receive,exact:true}).click();
  const input = form(other);
  const values = {newId:'WAIT5',location:'S1',basis:'counted',value:'5',r1arrived:'3',r1good:'2',
    r2request:'op2',r2arrived:'2',r2good:'2'};
  for (const [name,value] of Object.entries(values)) await set(input.locator(`[name=${name}]`),value);
  await recorded(page,'requestCancel',{request:'op1',reason:'別便と重複 <架空>'},'08:05');
  const panel = other.locator('#conflict');
  await expect(panel).toContainText('未解消');
  const saved = await storageBytes(page);
  await other.reload();
  await waitForApp(other);
  await expect(panel).toContainText('WAIT5');
  await expect(panel).toContainText('固定した対象：op1');
  await expect(panel).toContainText('依頼op1は取消済み（理由「別便と重複 <架空>」）',{timeout:1200});
  await expect(panel).not.toContainText('依頼op2は取消済み');
  expect(await storageBytes(other)).toEqual(saved);
  await panel.getByLabel('元入力を控えた').check();
  await panel.getByLabel('最新記録から入力し直す').check();
  await panel.getByLabel('理由').fill('取消分を除き依頼を確認');
  await panel.getByLabel('最新の記録を確認した').check();
  await panel.getByRole('button',{name:'「最新記録から入力し直す」で保存する'}).click();
  await expect(panel).toContainText('確定済み：最新記録から入力し直す');
  expect((await snapshotOf(other)).ledger.lots.WAIT5).toBeUndefined();
  await selectOperation(input.locator('[name=op]'),'receive');
  await expect(input.locator('[name=r1request] option[value=op1]')).toHaveCount(0);
  await recorded(other,'receive',{newId:'WAIT5',item:'P',project:request.project,unit:'個',location:'S1',
    basis:'counted',value:'5',r1request:'op2',r1arrived:'2',r1good:'2'},'08:10');
  await other.reload();
  await waitForApp(other);
  const {ledger,supply,conflictReviews} = await snapshotOf(other);
  expect(ledger.lots.WAIT5?.quantity).toMatchObject({numeric:{value:5}});
  expect(supply.requests.op1?.arrivals).toEqual([]);
  expect(supply.requests.op2?.arrivals).toMatchObject([{receiptLotId:'WAIT5',arrived:2,good:2}]);
  expect(conflictReviews[0]?.draft.fields).toContainEqual(expect.objectContaining({name:'r1arrived',value:'3'}));
});

test('先頭行の負数や精度外の入力を後続の受入超過より先に示し、訂正後は再判定する', async ({page}) => {
  await startEmpty(page);
  await recorded(page,'requestRecord',request,'08:00');
  const input = form(page);
  const field = (name:string) => input.locator(`[name=${name}]`);
  const warning = input.locator('[data-allocation-warning]');
  const saved = await storageBytes(page);
  await selectOperation(field('op'),'receive');
  const values = {newId:'ORIGINAL',item:'P',unit:'個',project:request.project,location:'S1',basis:'counted',value:'5',
    r1request:'op1',r1arrived:'2',r1good:'-1',r2request:'op1',r2arrived:'4',r2good:'1'};
  for (const [name,value] of Object.entries(values)) await set(field(name),value);
  await expect(warning).toContainText('割り当て1以降は記録されません。使える数は0以上',{timeout:1200});
  await field('r1good').fill('0.5');
  await expect(warning).toContainText('使える数：数量は最小単位1に合う整数で入力する');
  await field('r1good').fill('');
  await expect(warning).toBeHidden({timeout:1200});
  await field('r1good').fill('0');
  await expect(warning).toContainText('割り当て2以降');
  await field('r1arrived').fill('-1');
  await expect(warning).toContainText('割り当て1以降は記録されません。届いた数は1以上');
  await field('r1arrived').fill('1.00000000000000001');
  await expect(warning).toContainText('届いた数：数量は最小単位1に合う整数で入力する');
  await field('r1arrived').fill('');
  await expect(warning).toBeHidden();
  await field('r1arrived').fill('1');
  await expect(warning).toBeHidden();
  expect(await storageBytes(page)).toEqual(saved);
});

test('先行行の良品数が到着数を超える間は、後続行の受入超過より先に案内する', async ({page}) => {
  await startEmpty(page);
  await recorded(page,'requestRecord',request,'08:00');
  const input = form(page);
  const field = (name:string) => input.locator(`[name=${name}]`);
  const warning = input.locator('[data-allocation-warning]');
  const saved = await storageBytes(page);
  await selectOperation(field('op'),'receive');
  const values = {newId:'CHECK5',item:'P',unit:'個',project:request.project,location:'S1',basis:'counted',value:'5',
    r1request:'op1',r1arrived:'2',r1good:'3',r2request:'op1',r2arrived:'4',r2good:'1'};
  for (const [name,value] of Object.entries(values)) await set(field(name),value);
  await expect(warning).toContainText('割り当て1以降は記録されません。使える数は0以上で、届いた数以下',{timeout:1200});
  await field('r1good').fill('0');
  await expect(warning).toContainText('割り当て2以降は記録されません。この行に割り当てられるのは残り3個');
  await field('r1arrived').fill('0');
  await expect(warning).toContainText('割り当て1以降は記録されません。届いた数は1以上');
  await field('r1arrived').fill('1');
  await expect(warning).toBeHidden();
  await field('r2good').fill('5');
  await expect(warning).toContainText('割り当て2以降は記録されません。使える数は0以上で、届いた数以下');
  await field('r2good').fill('4');
  await expect(warning).toBeHidden();
  expect(await storageBytes(page)).toEqual(saved);
  await field('occurredAt').fill('2026-09-29T08:10');
  await input.getByRole('button',{name:'記録する',exact:true}).click();
  await waitForPersistence(page);
  await page.reload();
  await waitForApp(page);
  const {supply} = await snapshotOf(page);
  expect(supply.requests.op1?.arrivals).toMatchObject([{arrived:1,good:0},{arrived:4,good:4}]);
});

test('0.3kgの受入で0.1kgと0.2kgは超過せず、3行目の端数を見逃さない', async ({page}) => {
  await startEmpty(page);
  await recorded(page,'masterItem',{code:'D',name:'架空材料',units:'kg','unitStep-kg':'0.1'},'08:00');
  await recorded(page,'requestRecord',{...request,item:'D',unit:'kg',quantity:'1'},'08:01');
  const input = form(page);
  const field = (name:string) => input.locator(`[name=${name}]`);
  const warning = input.locator('[data-allocation-warning]');
  await selectOperation(field('op'),'receive');
  const values = {item:'D',unit:'kg',project:request.project,basis:'counted',value:'0.3',
    r1request:'op2',r1arrived:'0.1',r1good:'0',r2request:'op2',r2arrived:'0.2',r2good:'0.2'};
  for (const [name,value] of Object.entries(values)) await set(field(name),value);
  await expect(warning).toBeHidden();
  await field('r3request').selectOption('op2');
  await field('r3arrived').fill('0.1');
  await expect(warning).toContainText('割り当て3以降は記録されません');
  await expect(warning).toContainText('残り0kg');
  await field('r1arrived').fill('0.01');
  await expect(warning).toContainText('割り当て1以降は記録されません。届いた数：数量は最小単位0.1に合う値で入力する');
  await expect(warning).not.toContainText('残り');
  await field('r1arrived').fill('0.2');
  await expect(warning).toContainText('割り当て2以降は記録されません');
  await expect(warning).toContainText('残り0.1kg');
  await field('value').fill('0.5');
  await expect(warning).toBeHidden();
});

test('受入5個を超える行を到着数で示し、受入数や割り当てを直すと再計算する', async ({page}) => {
  await startEmpty(page);
  await recorded(page,'requestRecord',request,'08:00');
  await recorded(page,'requestRecord',{...request,vendor:'架空西'},'08:01');
  const input = form(page);
  const field = (name:string) => input.locator(`[name=${name}]`);
  const warning = input.locator('[data-allocation-warning]');
  const saved = await storageBytes(page);
  await selectOperation(field('op'),'receive');
  const values = {newId:'FIVE',item:'P',unit:'個',project:request.project,location:'S1',basis:'counted',value:'5',
    r1request:'op1',r1arrived:'3',r1good:'1',r2request:'op2',r2arrived:'3',r2good:'2'};
  for (const [name,value] of Object.entries(values)) await set(field(name),value);
  await expect(warning).toContainText('割り当て2以降は記録されません',{timeout:1200});
  await expect(warning).toContainText('この行に割り当てられるのは残り2個');
  await field('value').fill('6');
  await expect(warning).toBeHidden();
  await field('value').fill('2');
  await expect(warning).toContainText('割り当て1以降');
  await field('value').fill('');
  await expect(warning).toBeHidden();
  await field('basis').selectOption('unknown');
  await expect(warning).toContainText('受入数が未確認');
  await field('basis').selectOption('counted');
  await field('value').fill('5');
  await field('r1request').selectOption('');
  await expect(warning).toBeHidden();
  await field('r1request').selectOption('op1');
  await expect(warning).toContainText('この行に割り当てられるのは残り2個');
  await field('r2arrived').fill('2');
  await expect(warning).toBeHidden();
  expect(await storageBytes(page)).toEqual(saved);
  await field('occurredAt').fill('2026-09-29T08:10');
  await input.getByRole('button',{name:'記録する',exact:true}).click();
  await waitForPersistence(page);
  const {supply} = await snapshotOf(page);
  expect(supply.requests.op1?.arrivals).toMatchObject([{arrived:3,good:1}]);
  expect(supply.requests.op2?.arrivals).toMatchObject([{arrived:2,good:2}]);
});

test('幅390で割り当て先の単位違いをその行の直下に示し、単位を直すと消す', async ({page}) => {
  await page.setViewportSize({width:390,height:680});
  await startEmpty(page);
  await recorded(page,'requestRecord',{...request,item:'S',unit:'本'});
  const input = form(page);
  const field = (name:string) => input.locator(`[name=${name}]`);
  await selectOperation(field('op'),'receive');
  await field('item').selectOption('S');
  await field('project').selectOption(request.project);
  await field('unit').selectOption('箱');
  await field('r1request').evaluate(el=>el.scrollIntoView({block:'center'}));
  await field('r1request').selectOption('op1');
  const warning = input.locator('[data-allocation-warning]');
  await expect(warning).toContainText('依頼の単位本と、現物の単位箱が違う');
  await expect(warning).toBeInViewport({ratio:0.99,timeout:1200});
  await field('unit').selectOption('本');
  await expect(warning).toBeHidden();
});

test('受け取りで2行目が別案件ならその行以降の未記録を予告し、選び直して全行を記録できる', async ({page}) => {
  await startEmpty(page);
  await recorded(page,'requestRecord',request,'08:00');
  await recorded(page,'requestRecord',{...request,project:'A-001'},'08:01');
  await recorded(page,'requestRecord',{...request,vendor:'架空西'},'08:02');
  await pickRequest(page,'op1');
  await actions(page).getByRole('button',{name:opLabels.receive,exact:true}).click();
  const input = form(page);
  const field = (name:string) => input.locator(`[name=${name}]`);
  const saved = await storageBytes(page);
  const values = {newId:'MIX5',location:'S1',basis:'counted',value:'5',r1arrived:'2',r1good:'2',
    r2request:'op2',r2arrived:'1',r2good:'1',r3request:'op3',r3arrived:'2',r3good:'2'};
  for (const [name,value] of Object.entries(values)) await set(field(name),value);
  const warning = input.locator('[data-allocation-warning]');
  await expect(warning).toContainText('割り当て2以降は記録されません',{timeout:1200});
  await expect(warning).toContainText('別の案件・用途');
  await field('r2request').selectOption('op3');
  await expect(warning).toBeHidden();
  await expect(field('r2arrived')).toHaveValue('');
  await expect(field('r3arrived')).toHaveValue('2');
  await field('r2arrived').fill('1');
  await field('r2good').fill('1');
  expect(await storageBytes(page)).toEqual(saved);
  await field('occurredAt').fill('2026-09-29T08:10');
  await input.getByRole('button',{name:'記録する',exact:true}).click();
  await waitForPersistence(page);
  const {supply} = await snapshotOf(page);
  expect(supply.requests.op1?.arrivals).toMatchObject([{arrived:2}]);
  expect(supply.requests.op2?.arrivals).toEqual([]);
  expect(supply.requests.op3?.arrivals).toMatchObject([{arrived:1},{arrived:2}]);
});

test('箱に残りがあっても依頼と案件・品目・単位が違うときは記録前に理由を示す', async ({page}) => {
  await startEmpty(page);
  const screw = {...request,item:'S',unit:'本'};
  await recorded(page,'requestRecord',screw,'08:00');
  await recorded(page,'requestRecord',{...screw,project:'A-001'},'08:01');
  await recorded(page,'requestRecord',{...screw,item:'V'},'08:02');
  const box = {item:'S',project:request.project,location:'S1',basis:'counted',value:'5'};
  await recorded(page,'receive',{...box,newId:'SCREW',unit:'本'},'08:05');
  await recorded(page,'receive',{...box,newId:'PACK',unit:'箱'},'08:06');
  await recorded(page,'masterCode',{target:'item:V',code:'WASHER',reason:'架空の品目コード変更'},'08:07');
  const input = form(page);
  const field = (name:string) => input.locator(`[name=${name}]`);
  const balance = input.locator('[data-allocation-balance]');
  const saved = await storageBytes(page);
  await selectOperation(field('op'),'allocate');
  await field('receipt').selectOption('SCREW');
  await field('request').selectOption('op1');
  await expect(balance).toHaveText('依頼への割り当て残り 5本');
  await field('arrived').fill('3');
  await field('good').fill('2');
  await field('request').selectOption('op2');
  await expect(balance).toContainText('別の案件・用途',{timeout:1200});
  await expect(balance).not.toContainText('割り当て残り');
  await field('request').selectOption('op3');
  const mismatch = '依頼の品目WASHERと、現物の品目Sが違う';
  await expect(balance).toContainText(mismatch);
  await field('request').selectOption('op1');
  await field('receipt').selectOption('PACK');
  await expect(balance).toContainText('依頼の単位本と、現物の単位箱が違う');
  await field('receipt').selectOption('SCREW');
  await expect(balance).toHaveText('依頼への割り当て残り 5本');
  await expect(field('arrived')).toHaveValue('3');
  await expect(field('good')).toHaveValue('2');
  expect(await storageBytes(page)).toEqual(saved);
  await expect(await record(page,'allocate',{receipt:'SCREW',request:'op3',arrived:'1',good:'1'},'08:10')).toContainText(mismatch);
  expect(await storageBytes(page)).toEqual(saved);
});

test('0.3kgの受け取りから0.2kgを割り当てた残りを0.1kgと示し、ちょうど使い切れる', async ({page}) => {
  await startEmpty(page);
  await recorded(page,'masterItem',{code:'D',name:'架空材料',units:'kg','unitStep-kg':'0.1'},'08:00');
  await recorded(page,'requestRecord',{...request,item:'D',unit:'kg',quantity:'0.3'},'08:01');
  await recorded(page,'receive',{newId:'KG',project:request.project,item:'D',unit:'kg',location:'S1',
    basis:'counted',value:'0.3',r1request:'op2',r1arrived:'0.2',r1good:'0.2'},'08:05');
  const input = form(page);
  const show = async () => {
    await selectOperation(input.locator('[name=op]'),'allocate');
    await input.locator('[name=receipt]').selectOption('KG');
  };
  await show();
  await expect(input.locator('[data-allocation-balance]')).toHaveText('依頼への割り当て残り 0.1kg');
  await recorded(page,'allocate',{receipt:'KG',request:'op2',arrived:'0.1',good:'0.1'},'08:06');
  await page.reload();
  await waitForApp(page);
  await show();
  await expect(input.locator('[data-allocation-balance]')).toHaveText('依頼への割り当て残り 0kg');
  expect((await snapshotOf(page)).ledger.lots.KG?.quantity).toMatchObject({numeric:{value:0.3}});
});

test('後から割り当てる残りは良品数や現在庫でなく到着分を引き、未確認・仮・超過を区別する', async ({page}) => {
  await page.setViewportSize({width:390,height:800});
  await startEmpty(page);
  await recorded(page,'requestRecord',request,'08:00');
  await recorded(page,'requestRecord',{...request,vendor:'架空西'},'08:01');
  const box = {item:'P',unit:'個',project:request.project,location:'S1'};
  await expect(await record(page,'receive',{...box,newId:'R5',basis:'counted',value:'5',
    r1request:'op1',r1arrived:'3',r1good:'2',r2request:'op2',r2arrived:'3',r2good:'3'},'08:05')).toContainText('1行目までを記録した');
  await recorded(page,'requestCancel',{request:'op1',reason:'追加不要'},'08:06');
  await recorded(page,'receive',{...box,newId:'L4',basis:'label',value:'4'},'08:07');
  await recorded(page,'receive',{...box,newId:'U',basis:'unknown',value:''},'08:08');
  const input = form(page);
  const field = (name:string) => input.locator(`[name=${name}]`);
  const balance = input.locator('[data-allocation-balance]');
  const saved = await storageBytes(page);
  await selectOperation(field('op'),'allocate');
  await field('receipt').selectOption('R5');
  await expect(balance).toHaveText('依頼への割り当て残り 2個',{timeout:1200});
  await field('receipt').selectOption('L4');
  await expect(balance).toHaveText('依頼への割り当て残り 4個（仮）');
  await field('receipt').selectOption('U');
  await expect(balance).toHaveText('受入数が未確認のため、割り当てできません');
  await field('receipt').selectOption('');
  await expect(balance).toBeHidden();
  expect(await storageBytes(page)).toEqual(saved);
  await recorded(page,'allocate',{receipt:'R5',request:'op2',arrived:'2',good:'2'},'08:10');
  await selectOperation(field('op'),'allocate');
  await field('receipt').selectOption('R5');
  await expect(balance).toHaveText('依頼への割り当て残り 0個');
  await recorded(page,'receiptRevise',{receipt:'R5',received:'4',reason:'実数を再確認'},'08:12');
  await page.reload();
  await waitForApp(page);
  await selectOperation(field('op'),'allocate');
  await field('receipt').selectOption('R5');
  await expect(balance).toHaveText('割り当てが受入数を1個超えています。「割り当ての訂正」で確認してください');
});

for (const change of [
  {label:'案件',field:'project',value:'A-001',reason:'別の案件・用途'},
  {label:'品目',field:'item',value:'Q',reason:'依頼の品目Pと、現物の品目Qが違う'},
]) test(`受け取り直前に${change.label}を変えたら、箱だけが記録されたと分かり、同じ箱を正しい依頼に割り当て直せる`, async ({page}) => {
  await startEmpty(page);
  await recorded(page,'requestRecord',request,'08:00');
  const correct = {...request,[change.field]:change.value};
  await recorded(page,'requestRecord',correct,'08:01');
  const input = form(page);
  const field = (name:string) => input.locator(`[name=${name}]`);
  await selectOperation(field('op'),'receive');
  const values = {newId:'BOX5',item:'P',unit:'個',project:request.project,location:'S1',basis:'counted',
    value:'5',r1request:'op1',r1arrived:'3',r1good:'3',r2request:'op2',r2arrived:'2',r2good:'2'};
  for (const [name,value] of Object.entries(values)) await set(field(name),value);
  await field(change.field).selectOption(change.value);
  await field('unit').selectOption('個');
  await expect(input.locator('[data-allocation-warning]')).toContainText('割り当て1以降は記録されません');
  await expect(input.locator('[data-allocation-warning]')).toContainText(change.reason);
  await field('occurredAt').fill('2026-09-29T08:10');
  await input.getByRole('button',{name:'記録する',exact:true}).click();
  await waitForPersistence(page);
  const status = page.locator('#input > [role=status]');
  await expect(status).toContainText('受け取りは記録した。割り当ては拒否した（1行目：'+change.reason);
  await expect(status).toContainText('割り当ては1件も記録していません',{timeout:1200});
  await expect(status).not.toContainText('0行目');
  await expect(status).toContainText('保管単位「BOX5」');
  await expect(status).toContainText('受け取った現物への割り当て');
  await page.reload();
  await waitForApp(page);
  const before = await snapshotOf(page);
  expect(before.ledger.lots.BOX5).toMatchObject({item:correct.item,project:{kind:'case',id:correct.project},quantity:{numeric:{value:5}}});
  expect(before.supply.requests.op1?.arrivals).toEqual([]);
  expect(before.supply.requests.op2?.arrivals).toEqual([]);
  await recorded(page,'allocate',{receipt:'BOX5',request:'op2',arrived:'5',good:'5'},'08:15');
  const after = await snapshotOf(page);
  expect(after.ledger.lots).toEqual(before.ledger.lots);
  expect(after.supply.requests.op1?.arrivals).toEqual([]);
  expect(after.supply.requests.op2?.arrivals).toMatchObject([{receiptLotId:'BOX5',arrived:5,good:5}]);
});

test('別タブが同じ箱を先に割り当てたら、選択中の依頼と数量だけを退避し、残りを超える再入力を拒む', async ({ page, context }) => {
  await startEmpty(page);
  for (const vendor of ['架空東', '架空西']) await recorded(page, 'requestRecord', { ...request, vendor });
  await recorded(page, 'receive', { newId: 'SHARED', project: request.project, item: 'P', unit: '個', location: 'S1', basis: 'counted', value: '5' });
  const other = await context.newPage();
  await other.goto('/');
  await waitForApp(other);
  const field = (name: string) => form(other).locator(`[name=${name}]`);
  await selectOperation(field('op'), 'allocate');
  await field('receipt').selectOption('SHARED');
  await field('request').selectOption('op1');
  await field('arrived').fill('4');
  await field('good').fill('4');
  await field('request').selectOption('op2');
  await field('arrived').fill('3');
  await field('good').fill('2');
  await recorded(page, 'allocate', { receipt: 'SHARED', request: 'op1', arrived: '3', good: '3' });
  const panel = other.locator('#conflict');
  await expect(panel).toContainText('未解消');
  await other.reload();
  await waitForApp(other);
  await expect(panel).toContainText('SHARED');
  await expect(panel).toContainText('箱SHARED：依頼への割り当て残り 2個');
  await expect(panel).toContainText('op2');
  await expect(panel).toContainText(/届いた数.*"3"/);
  await expect(panel).toContainText(/使える数.*"2"/);
  await panel.getByLabel('元入力を控えた').check();
  await panel.getByLabel('最新記録から入力し直す').check();
  await panel.getByLabel('理由').fill('同じ箱の残り2個を確認');
  await panel.getByLabel('最新の記録を確認した').check();
  await panel.getByRole('button', { name: '「最新記録から入力し直す」で保存する' }).click();
  await expect(panel).toContainText('確定済み：最新記録から入力し直す');
  const before = await storageBytes(other);
  const retry = { receipt: 'SHARED', request: 'op2', arrived: '3', good: '2' };
  await expect(panel).not.toContainText('箱SHARED：依頼への割り当て残り');
  await expect(await record(other, 'allocate', retry)).toContainText('実際に受け取った数5を超える');
  expect(await storageBytes(other)).toEqual(before);
  await recorded(other, 'allocate', { ...retry, arrived: '2' });
  await other.reload();
  await waitForApp(other);
  const { supply, ledger, conflictReviews } = await snapshotOf(other);
  expect(conflictReviews[0]?.draft.fields.filter(f => f.kind === 'text').map(f => f.value)).not.toContain('4');
  expect(supply.requests.op1?.arrivals).toMatchObject([{ receiptLotId: 'SHARED', arrived: 3, good: 3 }]);
  expect(supply.requests.op2?.arrivals).toMatchObject([{ receiptLotId: 'SHARED', arrived: 2, good: 2 }]);
  expect(ledger.lots.SHARED?.quantity).toMatchObject({ numeric: { value: 5 } });
});

test('後から割り当てる数量は受け取った箱と依頼の組ごとに保持する', async ({ page }) => {
  await startEmpty(page);
  for (const vendor of ['架空東', '架空西']) await recorded(page, 'requestRecord', { ...request, vendor });
  for (const newId of ['BOX-A', 'BOX-B']) {
    await recorded(page, 'receive', { newId, project: request.project, item: 'P', unit: '個', location: 'S1', basis: 'counted', value: '5' });
  }
  const input = form(page);
  const field = (name: string) => input.locator(`[name=${name}]`);
  await selectOperation(field('op'), 'allocate');
  const before = await storageBytes(page);
  await field('receipt').selectOption('BOX-A');
  await field('request').selectOption('op1');
  await field('arrived').fill('3');
  await field('good').fill('2');
  await field('request').selectOption('op2');
  await expect(field('arrived')).toHaveValue('', { timeout: 1200 });
  await expect(field('good')).toHaveValue('');
  await field('arrived').fill('1');
  await field('good').fill('0');
  await field('receipt').selectOption('BOX-B');
  await expect(field('arrived')).toHaveValue('');
  await expect(field('good')).toHaveValue('');
  await field('request').selectOption('op1');
  await expect(field('arrived')).toHaveValue('');
  await field('receipt').selectOption('BOX-A');
  await expect(field('arrived')).toHaveValue('3');
  await expect(field('good')).toHaveValue('2');
  expect(await storageBytes(page)).toEqual(before);
  await input.getByRole('button', { name: '記録する', exact: true }).click();
  await waitForPersistence(page);
  await page.reload();
  await waitForApp(page);
  const { supply, ledger } = await snapshotOf(page);
  expect(supply.requests.op1?.arrivals).toMatchObject([{ receiptLotId: 'BOX-A', arrived: 3, good: 2 }]);
  expect(supply.requests.op2?.arrivals).toEqual([]);
  for (const id of ['BOX-A', 'BOX-B']) expect(ledger.lots[id]?.quantity).toMatchObject({ numeric: { value: 5 } });
});

test('受け取りの依頼を選び直しても、別の依頼や別の割り当て行に数量を持ち込まない', async ({page}) => {
  await startEmpty(page);
  for (const vendor of ['架空東','架空西','架空南']) await recorded(page,'requestRecord',{...request,vendor});
  const input = form(page);
  const field = (name:string) => input.locator(`[name=${name}]`);
  await selectOperation(field('op'),'receive');
  const values = {newId:'MIX',project:request.project,item:'P',unit:'個',location:'S1',basis:'counted',
    value:'5',r1request:'op1',r1arrived:'3',r1good:'2',r2request:'op2',r2arrived:'2',r2good:'1'};
  for (const [name,value] of Object.entries(values)) await set(field(name),value);
  const before = await storageBytes(page);
  await field('r1request').selectOption('op3');
  await expect(field('r1arrived')).toHaveValue('',{timeout:1200});
  await expect(field('r1good')).toHaveValue('');
  await field('r1arrived').fill('1');
  await field('r1good').fill('0');
  await field('r1request').selectOption('op1');
  await expect(field('r1arrived')).toHaveValue('3');
  await expect(field('r1good')).toHaveValue('2');
  await expect(field('r2arrived')).toHaveValue('2');
  await expect(field('r2good')).toHaveValue('1');
  await field('r3request').selectOption('op3');
  await expect(field('r3arrived')).toHaveValue('');
  await field('r3request').selectOption('');
  await expect(field('r3arrived')).toBeDisabled();
  await expect(field('r3good')).toBeDisabled();
  expect(await storageBytes(page)).toEqual(before);
  await input.getByRole('button',{name:'記録する',exact:true}).click();
  await waitForPersistence(page);
  await expect(page.locator('#input > [role=status]')).toContainText('記録した');
  await page.reload();
  await waitForApp(page);
  const {supply,ledger} = await snapshotOf(page);
  expect(supply.requests.op1?.arrivals).toMatchObject([{arrived:3,good:2}]);
  expect(supply.requests.op2?.arrivals).toMatchObject([{arrived:2,good:1}]);
  expect(supply.requests.op3?.arrivals).toEqual([]);
  expect(ledger.lots.MIX?.quantity).toMatchObject({numeric:{value:5}});
});

test('依頼と受け取りだけでは訂正対象はなく、割り当ててから数量を訂正できる', async ({page}) => {
  await startEmpty(page);
  await recorded(page, 'requestRecord', request);
  await recorded(page, 'receive', {project:request.project, item:'P', unit:'個', location:'S1',
    newId:'FREE', basis:'counted', value:'2'});
  const input = form(page);
  const op = input.locator('[name=op]');
  const choice = input.locator('[name=arrival]');
  await selectOperation(op, 'arrivalRevise');
  await expect(choice.locator('option:checked')).toHaveText('訂正できる割り当てがありません',{timeout:1200});
  await expect(input.locator('[name=arrived]')).toBeDisabled();
  await expect(input.locator('[name=good]')).toBeDisabled();
  await recorded(page, 'allocate', {receipt:'FREE', request:'op1', arrived:'2', good:'2'});
  await selectOperation(op, 'arrivalRevise');
  await expect(choice.locator('option:checked')).toHaveText('選ぶ');
  await choice.selectOption({index:1});
  await expect(input.locator('[data-arrival-preview]')).toContainText('保管単位FREE');
  await expect(input.locator('[name=arrived]')).toBeEnabled();
  await expect(input.locator('[name=good]')).toBeEnabled();
});

test('一箱を同数ずつ二つの依頼に割り当てたときも、訂正値を依頼間で共有しない', async ({page}) => {
  await startEmpty(page);
  await recorded(page, 'requestRecord', request);
  await recorded(page, 'requestRecord', {...request, vendor:'架空の仕入先Y'});
  await recorded(page, 'receive', {project:request.project, item:'P', unit:'個', location:'S1',
    newId:'SHARED', basis:'counted', value:'4', r1request:'op1', r1arrived:'2', r1good:'2',
    r2request:'op2', r2arrived:'2', r2good:'2'});
  const input = form(page);
  await selectOperation(input.locator('[name=op]'), 'arrivalRevise');
  const choice = input.locator('[name=arrival]');
  const preview = input.locator('[data-arrival-preview]');
  await choice.selectOption({index:1});
  await expect(preview).toContainText('依頼op1、架空の仕入先X');
  await input.locator('[name=arrived]').fill('1');
  await input.locator('[name=good]').fill('0');
  await choice.selectOption({index:2});
  await expect(preview).toContainText('依頼op2、架空の仕入先Y');
  await expect(input.locator('[name=arrived]')).toHaveValue('');
  await expect(input.locator('[name=good]')).toHaveValue('');
  await choice.selectOption({index:1});
  await input.getByRole('button',{name:'記録する',exact:true}).click();
  await waitForPersistence(page);
  const {supply,ledger} = await snapshotOf(page);
  expect(supply.requests.op1?.arrivals).toMatchObject([{receiptLotId:'SHARED',arrived:1,good:0}]);
  expect(supply.requests.op2?.arrivals).toMatchObject([{receiptLotId:'SHARED',arrived:2,good:2}]);
  expect(ledger.lots.SHARED?.quantity).toMatchObject({numeric:{value:4}});
});

test('同数の分納を選び直しても、別の箱に訂正値を持ち込まない', async ({page}) => {
  await page.setViewportSize({width:320,height:640});
  await startEmpty(page);
  await recorded(page, 'requestRecord', request);
  for (const newId of ['BOX-A','BOX-B']) {
    await recorded(page, 'receive', {project:request.project, item:'P', unit:'個', location:'S1',
      newId, basis:'counted', value:'2', r1request:'op1', r1arrived:'2', r1good:'2'});
  }
  const input = form(page);
  await selectOperation(input.locator('[name=op]'), 'arrivalRevise');
  const choice = input.locator('[name=arrival]');
  const arrived = input.locator('[name=arrived]');
  const good = input.locator('[name=good]');
  const preview = input.locator('[data-arrival-preview]');
  const before = await storageBytes(page);
  await expect(arrived).toBeDisabled({timeout:1200});
  await expect(good).toBeDisabled();
  await choice.selectOption({index:1});
  await expect(arrived).toBeEnabled();
  await expect(good).toBeEnabled();
  await arrived.fill('3');
  await good.fill('0');
  await input.getByRole('button',{name:'記録する',exact:true}).click();
  await waitForPersistence(page);
  const status = page.locator('#input > [role=status]');
  await expect(status).toContainText('実際に受け取った数2を超える');
  expect(await storageBytes(page)).toEqual(before);
  await choice.selectOption({index:2});
  await expect(status).toHaveCount(0);
  await expect(arrived).toHaveValue('',{timeout:1000});
  await expect(good).toHaveValue('');
  await expect(preview).toContainText('保管単位BOX-B');
  await expect(preview).toContainText('到着2個・良品2個');
  expect(await preview.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  await arrived.fill('2');
  await good.fill('1');
  await goTo(page,'management');
  await expect(input).toBeHidden();
  await goTo(page,'stock');
  await expect(preview).toContainText('保管単位BOX-B');
  await expect(arrived).toHaveValue('2');
  await expect(good).toHaveValue('1');
  await goTo(page,'supply');
  await expect(preview).toContainText('保管単位BOX-B');
  await choice.selectOption('');
  await expect(preview).toBeHidden();
  await expect(arrived).toBeDisabled();
  await expect(good).toBeDisabled();
  await expect(arrived).toHaveValue('');
  await expect(good).toHaveValue('');
  await choice.selectOption({index:1});
  await expect(preview).toContainText('保管単位BOX-A');
  await expect(arrived).toHaveValue('3');
  await expect(good).toHaveValue('0');
  await choice.selectOption({index:2});
  await expect(arrived).toHaveValue('2');
  await expect(good).toHaveValue('1');
  expect(await storageBytes(page)).toEqual(before);
  await input.getByRole('button',{name:'記録する',exact:true}).click();
  await waitForPersistence(page);
  await expect(preview).toBeHidden();
  await expect(arrived).toBeDisabled();
  await expect(good).toBeDisabled();
  await choice.selectOption({index:1});
  await expect(arrived).toHaveValue('');
  await expect(good).toHaveValue('');
  await page.reload();
  await waitForApp(page);
  expect((await snapshotOf(page)).supply.requests.op1?.arrivals).toMatchObject([
    {receiptLotId:'BOX-A',arrived:2,good:2},{receiptLotId:'BOX-B',arrived:2,good:1},
  ]);
});

test('分納後に依頼の行から受け取りを開くと、固定した対象にも到着分を除いた未着数が出る', async ({page}) => {
  await startEmpty(page);
  await recorded(page, 'requestRecord', request);
  await recorded(page, 'receive', {project:request.project, item:'P', unit:'個', location:'S1',
    newId:'PART', basis:'counted', value:'3', r1request:'op1', r1arrived:'3', r1good:'2'});
  await pickRequest(page, 'op1');
  await actions(page).getByRole('button', {name:opLabels.receive, exact:true}).click();
  const input = form(page);
  await expect(input.locator('[data-fixed-subject]').filter({hasText:'op1：'}))
    .toContainText('op1：未着2個／依頼5個');
  await expect(input.locator('[data-fixed-subject]').filter({hasText:'op1：'}))
    .toContainText('架空の仕入先X、依頼日2026-10-02');
  await expect(input.locator('input[name=r1request]')).toHaveValue('op1');
});

async function holdEnter(page: Page) {
  await page.keyboard.down('Enter');
  // 保存中の操作制限が解けた後にも、同じキーを押し続けている場合を試す。
  await waitForPersistence(page);
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await waitForPersistence(page);
}

test('簡単操作の在庫登録でEnter長押しでも自動採番と記録は1件だけ', async ({page}) => {
  await startEmpty(page);
  await goTo(page,'management');
  await page.getByLabel('操作モード').selectOption('simple');
  await goTo(page,'stock');
  await page.locator('#list').getByRole('button',{name:'入れる',exact:true}).focus();
  await holdEnter(page);
  const input = form(page);
  for (const [name,value] of Object.entries({item:'P',location:'S1',basis:'counted',value:'12'}))
    await set(input.locator('[name='+name+']'),value);
  await input.locator('[name=value]').focus();
  await holdEnter(page);
  await expect(page.locator('#input > [role=status]')).toContainText('記録した',{timeout:1500});
  await page.reload();
  await waitForApp(page);
  const {ledger} = await snapshotOf(page);
  expect(Object.keys(ledger.lots)).toEqual(['L-0001']);
  expect(ledger.lots['L-0001']?.quantity).toMatchObject({numeric:{value:12}});
});

test('依頼から注文の確定を開くEnter長押しは記録まで進まない', async ({page}) => {
  await startEmpty(page);
  await recorded(page,'requestRecord',request);
  await pickRequest(page,'op1');
  const before = await storageBytes(page);
  await actions(page).getByRole('button',{name:opLabels.orderConfirm,exact:true}).focus();
  await holdEnter(page);
  expect(await storageBytes(page)).toEqual(before);
  await expect(form(page).locator('input[type=hidden][name=request]')).toHaveValue('op1');
  await form(page).getByRole('button',{name:'記録する',exact:true}).focus();
  await holdEnter(page);
  await expect(page.locator('#input > [role=status]')).toContainText('記録した');
  expect((await snapshotOf(page)).supply.requests.op1?.orderConfirmedBy).toBeTruthy();
});

for (const submit of ['クリック','Enter長押し'] as const) test('依頼の行から受け取り: 依頼・品目・単位・案件を引き継いで固定し、届いた数を割り当てる '+submit, async ({ page }) => {
  await startEmpty(page);
  await recorded(page, 'requestRecord', request);
  await pickRequest(page, 'op1');
  await actions(page).getByRole('button', { name: opLabels.receive, exact: true }).click();
  const input = form(page);
  await expect(input.locator('[name=op]')).toHaveValue('receive');
  for (const [name, value] of [['r1request', 'op1'], ['item', 'P'], ['unit', '個'], ['project', 'B-001']] as const) {
    await expect(input.locator(`input[type=hidden][name=${name}]`)).toHaveValue(value);
    await expect(input.locator(`select[name=${name}]`)).toHaveCount(0);
  }
  await input.locator('[name=newId]').fill('R1');
  await input.locator('select[name=location]').selectOption('S1');
  await input.locator('[name=basis]').selectOption('counted');
  await input.locator('[name=value]').fill('5');
  await input.locator('[name=r1arrived]').fill('5');
  await input.locator('[name=r1good]').fill('5');
  const save = input.getByRole('button', { name: '記録する', exact: true });
  if (submit === 'クリック') await save.click();
  else {
    await save.focus();
    await holdEnter(page);
  }
  await expect(page.locator('#input > [role=status]')).toContainText('記録した');
  await page.reload();
  await waitForApp(page);
  const {ledger,supply} = await snapshotOf(page);
  expect(Object.keys(ledger.lots)).toEqual(['R1']);
  const arrivals = supply.requests.op1?.arrivals ?? [];
  expect(arrivals.map(a => [a.receiptLotId, a.arrived, a.good])).toEqual([['R1', 5, 5]]);
});

test('依頼の行から注文の確定と取消: 状態で出す操作を変え、条件を外れた固定を解く', async ({ page }) => {
  await startEmpty(page);
  await recorded(page, 'requestRecord', request);
  await pickRequest(page, 'op1');
  await actions(page).getByRole('button', { name: opLabels.orderConfirm, exact: true }).click();
  await expect(form(page).locator('input[type=hidden][name=request]')).toHaveValue('op1');
  await form(page).getByRole('button', { name: '記録する', exact: true }).click();
  await expect(page.locator('#input > [role=status]')).toContainText('記録した');
  await expect(form(page).locator('select[name=request]')).toBeVisible();
  await expect(actions(page).getByRole('button', { name: opLabels.orderConfirm, exact: true })).toHaveCount(0);

  await actions(page).locator('summary', { hasText: 'その他の操作' }).click();
  await actions(page).getByRole('button', { name: opLabels.requestCancel, exact: true }).click();
  await form(page).locator('[name=reason]').fill('架空の取消');
  await form(page).getByRole('button', { name: '記録する', exact: true }).click();
  await expect(page.locator('#input > [role=status]')).toContainText('記録した');
  await expect(form(page).locator('select[name=request]')).toBeVisible();
  await expect(actions(page)).toHaveCount(0);
});

test('固定した依頼の競合: 依頼と引き継いだ品目を退避し、再読込後も参照できる', async ({ page, context }) => {
  await startEmpty(page);
  await recorded(page, 'requestRecord', request);
  const other = await context.newPage(); await other.goto('/'); await waitForApp(other);
  await pickRequest(other, 'op1');
  await actions(other).getByRole('button', { name: opLabels.receive, exact: true }).click();
  await form(other).locator('[name=newId]').fill('conflict-r');
  await recorded(page, 'replyRecord', { request: 'op1', replyKind: 'estimated', replyDate: '2026-10-08' });
  await expect(other.locator('#conflict')).toContainText('未解消');
  const draft = await draftOf(other);
  for (const text of ['conflict-r', '固定した対象：op1：', '固定した対象：架空部品P（P）', '固定した対象：案件・用途B-001']) expect(draft).toContain(text);
  await other.reload(); await waitForApp(other);
  await expect(other.locator('#conflict')).toContainText('conflict-r');
});

test('依頼の行から返事: 選び直した依頼を固定して開く', async ({ page }) => {
  await startEmpty(page);
  await recorded(page, 'requestRecord', request);
  await recorded(page, 'requestRecord', { ...request, quantity: '3' });
  await pickRequest(page, 'op1');
  await page.locator('#supply [name=selected-request]').selectOption('op2');
  await expect(page.locator('#supply [name=selected-request]')).toBeFocused();
  await actions(page).getByRole('button', { name: opLabels.replyRecord, exact: true }).click();
  await expect(form(page).locator('input[type=hidden][name=request]')).toHaveValue('op2');
  await form(page).locator('[name=replyKind]').selectOption('estimated');
  await form(page).locator('[name=replyDate]').fill('2026-10-08');
  await form(page).getByRole('button', { name: '記録する', exact: true }).click();
  await expect(page.locator('#input > [role=status]')).toContainText('記録した');
  expect((await snapshotOf(page)).supply.requests.op2?.reply).toEqual({ kind: 'estimated', date: '2026-10-08' });
});
