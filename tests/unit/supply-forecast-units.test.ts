import { expect, test } from 'vitest';
import { divideScalar } from '../../src/domain/scalar.ts';
import { prepareForecast } from '../../src/domain/supply-forecast-input.ts';
import { forecastExample } from '../fixtures/supply-forecast.ts';
import { editTemplateNeeds, followTemplateNeeds } from '../../src/domain/template-needs.ts';
import { saveReceiptTemplate } from '../../src/domain/receipt-template.ts';

test('2.4 独自明細を新版の標準に切り替えない限り、同じ品目でも倍率を推測しない', () => {
  const at = '2026-10-31T09:00:00+09:00';
  const meta = (eventId:string) => ({eventId,actor:'架空担当A',recordedAt:at,occurredAt:at});
  const target = {item:'Q',unit:'個'};
  const state = editTemplateNeeds(forecastExample(),meta('custom'),'10001',
    {kind:'add',...target,required:{basis:'counted',value:7},dueDate:null},'架空独自');
  const revised = saveReceiptTemplate(state.ledger,state.supply,meta('revision'),{
    id:'kit',name:'架空標準部品表',product:'R',basis:'counted',
    rows:[{item:'P',unit:'個',perSet:1,location:'S1'},{...target,perSet:3,location:'S1'}],
  });
  const {ledger,supply} = followTemplateNeeds({...state,supply:revised},meta('follow'),'10001',[]);
  const plan = prepareForecast(ledger,supply,{...target,picks:[]});
  expect(plan.kind === 'ready' && plan.result.rows[0]?.units).toBeNull();
});

test('2.4 台数と端数を最小単位で計算する', () => {
  expect(divideScalar(0.3,0.1,0.1)).toEqual({count:3,remainder:0});
  expect(divideScalar(0.7,0.3,0.1)).toEqual({count:2,remainder:0.1});
  expect(() => divideScalar(1,0,1)).toThrow();
  expect(() => divideScalar(1,0.1,1)).toThrow();
});

test('2.4 1台3個のセットで8個を回すと端数2個を次に渡さない', () => {
  const {ledger,supply} = forecastExample(false,3);
  const selection = {item:'P', unit:'個', picks:[{id:'BOX130',amount:8}]};
  const plan = prepareForecast(ledger,supply,selection);
  expect(plan.kind).toBe('ready');
  if (plan.kind !== 'ready') return;
  expect(plan.result.rows[0]).toMatchObject({amount:8,units:{perUnit:3,count:2,remainder:2,reference:false}});
  expect(plan.result.rows[1]?.amount).toBe(0);
  const projected = (usable: number | null) => {
    const trial = prepareForecast(ledger,supply,{...selection,incoming:{date:null,amount:150,usable}});
    if (trial.kind !== 'ready') throw new Error(trial.reason);
    return trial.result.rows.map(row=>row.units?.projected);
  };
  expect(projected(null)[0]).toBeNull();
  expect(projected(0)[0]).toBeNull();
  expect(projected(1)[0]).toEqual({count:3,remainder:0});
  expect(projected(150)).toEqual([{count:50,remainder:0},{count:2,remainder:2},null,null]);
  const need = Object.values(supply.needs).find(n => n.project.id === '10001')!;
  const changed = {...supply,needs:{...supply.needs,[need.id]:{...need,required:{basis:'counted' as const,value:151}}}};
  const revised = prepareForecast(ledger,changed,selection);
  expect(revised.kind === 'ready' && revised.result.rows[0]?.units).toMatchObject({perUnit:3,reference:true});
});
