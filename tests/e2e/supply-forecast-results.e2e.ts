import { expect, test } from '@playwright/test';
import { build } from 'esbuild';

test('3.1 供給試算の手元・次便・元範囲・端数・再開の根拠を文字で読み分ける', async ({page}) => {
  const bundle = await build({stdin:{resolveDir:test.info().config.rootDir + '/../..',contents:`
    import { forecastExample } from './tests/fixtures/supply-forecast.ts';
    import { prepareForecast } from './src/domain/supply-forecast-input.ts';
    import { resultView } from './src/ui/supply-forecast.ts';
    const {ledger,supply} = forecastExample(false,3);
    const plan = prepareForecast(ledger,supply,{item:'P',unit:'個',picks:[{id:'BOX130',amount:8}],
      original:['10001'],incoming:{amount:142,usable:142,date:null}});
    document.body.append(resultView(plan,'個'));
    const mixed = forecastExample(true);
    const selection = {item:'P',unit:'個',picks:[{id:'BOX130'}]};
    document.body.append(resultView(prepareForecast(mixed.ledger,mixed.supply,selection),'個'));
    const need = Object.values(mixed.supply.needs).find(n => n.project.id === '10002');
    const changed = {...mixed.supply,needs:{...mixed.supply.needs,[need.id]:{...need,required:{basis:'counted',value:51}}}};
    const sorted = prepareForecast(mixed.ledger,changed,{...selection,groups:[['10002','10003','10004'],['10001']]});
    document.body.append(resultView(sorted,'個'));
  `},write:false,bundle:true});
  await page.setContent('<main></main>');
  await page.addScriptTag({content:bundle.outputFiles[0]!.text});
  for (const text of ['1台3個','2台分','端数2個','元の範囲','拡張後','10001 はあと142個',
    '時期未定','見込みの不足 450個','通常出庫の再開候補（見込み） 10002','未配分残が0'])
    await expect(page.locator('body')).toContainText(text);
  const shipment = page.getByRole('table').filter({has:page.getByRole('columnheader',{name:'次便から配分'})});
  await expect(shipment.locator('thead th:nth-child(7)')).toHaveText('次便から配分');
  await expect(shipment.locator('tbody td:nth-child(7)')).toHaveText(['142','0','0','0']);
  await expect(page.locator('body')).toContainText('複数の機種があり、配分順が未確定');
  await expect(page.locator('body')).toContainText('明細変更のため参考値');
  const mixed = page.getByRole('table',{name:/架空標準部品表 → 別機種/});
  await expect(mixed.locator('tbody th')).toHaveText(['10002','10003','10004','10001']);
  await expect(mixed.locator('thead th:nth-child(7)')).toHaveText('セット・機種グループ');
  await expect(mixed.locator('tbody td:nth-child(7)')).toHaveText(['架空標準部品表','架空標準部品表','架空標準部品表','別機種']);
});
