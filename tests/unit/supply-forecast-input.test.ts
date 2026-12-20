import { expect, test } from 'vitest';
import { practiceLedger, register, type Lot } from '../../src/domain/ledger.ts';
import { stockForForecast, selectedStock } from '../../src/domain/supply-forecast-input.ts';
import { observe, quantityOf, sumQuantities } from '../../src/domain/quantity.ts';

const key = { item: 'P', unit: '個' };
const at = '2026-10-30T09:00:00+09:00';
const meta = (eventId: string) => ({ eventId, actor: '架空担当A', occurredAt: at, recordedAt: at });
const base = register(practiceLedger, meta('r'), { ...key, id: 'box', project: { kind: 'common' }, location: 'S1' }, 'counted', 130);
test('実数0の現物だけを除き、数量不明や一部不明を0として除外しない', () => {
  const zero = quantityOf(observe('zero','counted',0));
  const unknown = quantityOf(observe('unknown','unknown',null));
  const lot = (id:string,quantity:Lot['quantity']) => ({...base.lots.box!,id,quantity});
  const stock = stockForForecast({...base,lots:{
    zero:lot('zero',zero), unknown:lot('unknown',unknown),
    mixed:lot('mixed',sumQuantities([zero,unknown],1)),
    estimate:lot('estimate',quantityOf(observe('estimate','approximate',0))),
    label:lot('label',quantityOf(observe('label','label',0))),
  }},key);
  expect(stock.map(s=>s.reasons)).toEqual([['残数なし'],[],[],[],[]]);
  expect(() => selectedStock(stock,[{id:'zero'}])).toThrow(/残数なし/);
  expect(selectedStock(stock,[{id:'unknown'}])).toEqual([]);
});

test('1.2 共通在庫だけを選べる。理由が重なる現物も一行', () => {
  const lot = (id: string, changes: Partial<Lot>): Lot => ({ ...base.lots.box!, id, ...changes });
  const ledger = { ...base, lots: { ...base.lots,
    x: lot('x', { holds: ['spare','defective','returnPending','usabilityCheck'] }),
    y: lot('y', { project: { kind: 'unassigned' } }),
    z: lot('z', { stage: { kind: 'working', process: { id: 'W', criterion: 'workEnd' } } }),
    a: lot('a', {}), m: lot('m', { mergedInto: 'box' }), b: lot('b', { unit: '箱' }),
  }, issues: { a: { id: 'a', lotId: 'a', reason: 'declared' as const, resolution: null } } };
  const before = structuredClone(ledger);
  const stock = stockForForecast(ledger, key);
  expect(stock.map(s => s.reasons)).toEqual([[], ['予備','不良','返却待ち','使用可否未確認'],['所属不明'],['工程内'],['未解決の確認事項']]);
  expect(selectedStock(stock, [])).toEqual([]);
  expect(selectedStock(stock, [{id:'box'}])).toEqual([{id:'box',amount:130}]);
  expect(() => selectedStock(stock, [{id:'box',amount:131}])).toThrow(/上限/);
  expect(() => selectedStock(stock, [{id:'box'},{id:'box'}])).toThrow(/重複/);
  expect(() => selectedStock(stock, [{id:'b'}])).toThrow(/単位/);
  expect(() => selectedStock(stock, [{id:'x'}])).toThrow(/予備/);
  expect(ledger).toEqual(before);
});
