import { expect, test } from 'vitest';
import { prepareForecast } from '../../src/domain/supply-forecast-input.ts';
import { forecastExample } from '../fixtures/supply-forecast.ts';

const target = {item:'P',unit:'個',picks:[{id:'BOX130'}]};
const a = ['10001'], b = ['10002','10003','10004'];
test('2.6 複数機種の順序を人が指定し、次便でも維持する', () => {
  const {ledger,supply} = forecastExample(true);
  for (const groups of [[a,b],[b,a]]) {
    const plan = prepareForecast(ledger,supply,{...target,groups,incoming:{amount:20,usable:20,date:null}});
    expect(plan.kind).toBe('ready');
    if (plan.kind !== 'ready') return;
    expect(plan.result.rows.map(r => r.id)).toEqual(groups.flat());
    expect(plan.result.rows.map(r => r.amount)).toEqual([50,50,30,0]);
    expect(plan.result.left).toBe(0);
    expect(plan.outlook?.rows[2]).toMatchObject({id:groups.flat()[2],amount:20});
  }
  for (const groups of [[a,a,b],[a],[a.concat(b)],[a,b.slice(0,1),b.slice(1)]])
    expect(prepareForecast(ledger,supply,{...target,groups}).kind).toBe('blocked');
});

test('2.6 機種未設定の案件をまとめ、非数字IDは明示順、倍率は手入力のみ', () => {
  const {ledger,supply} = forecastExample();
  const cases = {...ledger.masters.cases,'10001':{...ledger.masters.cases['10001']!,code:'A'}};
  const changed = {...ledger,masters:{...ledger.masters,cases}};
  const manual = {...supply,templateNeeds:{}};
  const groups = [[...b,...a]];
  const plan = prepareForecast(changed,manual,{...target,groups,perUnit:new Map([['10002',3]])});
  expect(plan.kind).toBe('ready');
  if (plan.kind !== 'ready') return;
  expect(plan.result.rows.map(r => r.id)).toEqual([...b,'A']);
  expect(plan.result.rows[0]?.units).toMatchObject({count:16,remainder:2});
  expect(plan.result.rows[1]?.units).toBeNull();
  expect(prepareForecast(changed,manual,{...target,groups,perUnit:new Map([['10002',0]])}).kind).toBe('blocked');
});
