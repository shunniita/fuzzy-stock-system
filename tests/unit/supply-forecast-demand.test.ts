import { expect, test } from 'vitest';
import { register, use } from '../../src/domain/ledger.ts';
import { observe, quantityOf } from '../../src/domain/quantity.ts';
import { prepareForecast } from '../../src/domain/supply-forecast-input.ts';
import { forecastExample } from '../fixtures/supply-forecast.ts';

const selection = { item: 'P', unit: '個', picks: [{ id: 'BOX130' }] };
test('1.3 セットの案件を表示コードで並べ、専用の余りは移さない', () => {
  const { ledger, supply } = forecastExample();
  const before = structuredClone({ ledger, supply });
  const plan = prepareForecast(ledger, supply, selection);
  expect(plan).toMatchObject({ kind: 'ready', group: { id: 'kit', name: '架空標準部品表' },
    cases: Array(4).fill({ limit: 50, surplus: 0 }) });
  const at = '2026-10-30T09:00:00+09:00';
  const added = register(ledger, { eventId: 'extra', actor: '架空担当A', recordedAt: at, occurredAt: at },
    { item: 'P', unit: '個', id: 'extra', location: 'S1', project: { kind: 'case', id: '10001' } }, 'counted', 60);
  const cases = { ...added.masters.cases, '10001': { ...added.masters.cases['10001']!, code: '00009' } };
  const ready = prepareForecast({ ...added, masters: { ...added.masters, cases } }, supply, selection);
  expect(ready).toMatchObject({ kind: 'ready', result: { gap: 20 } });
  if (ready.kind === 'ready') {
    expect(ready.cases.find(c => c.id === '00009')).toMatchObject({ limit: 0, surplus: 10 });
    expect(ready.result.rows.map(r => r.id)).toEqual(['00009','10002','10003','10004']);
  }
  expect({ledger,supply}).toEqual(before);
});
test('1.3 機種未設定・混在・案件IDなしなら全体を保留', () => {
  const { ledger, supply } = forecastExample();
  expect(prepareForecast(ledger, { ...supply, templateNeeds: {} }, selection)).toMatchObject({kind:'blocked',reason:expect.stringContaining('機種未設定')});
  const mixed = forecastExample(true);
  expect(prepareForecast(mixed.ledger, mixed.supply, selection)).toMatchObject({kind:'blocked',reason:expect.stringContaining('複数')});
  const cases = { ...ledger.masters.cases, '10001': { ...ledger.masters.cases['10001']!, code: null } };
  expect(prepareForecast({ ...ledger, masters: { ...ledger.masters, cases } }, supply, selection)).toMatchObject({kind:'blocked',reason:expect.stringContaining('案件ID')});
});

test('専用30個のうち10個を組み付けても不足は20個。工程中・未確認・停止中は保留', () => {
  const { ledger, supply } = forecastExample();
  const at = '2026-10-30T09:00:00+09:00';
  const meta = { eventId: 'in', actor: '架空担当A', recordedAt: at, occurredAt: at };
  const lot = { item: 'P', unit: '個', id: 'dedicated', location: 'S1', project: { kind: 'case' as const, id: '10001' } };
  const added = register(ledger, meta, lot, 'counted', 30);
  const later = '2026-10-30T10:00:00+09:00';
  const used = use(added, { ...meta, eventId: 'out', occurredAt: later, recordedAt: later }, lot.id, 'counted', 10, '架空作業');
  const plan = prepareForecast(used, supply, selection);
  expect(plan).toMatchObject({ kind: 'ready', result: { gap: 40 } });
  if (plan.kind === 'ready') expect(plan.result.rows[0]?.amount).toBe(20);
  if (plan.kind === 'ready') expect(plan.cases[0]).toMatchObject({required:50,remaining:40,limit:20});
  const stage = { kind: 'working' as const, process: { id: 'W', criterion: 'workEnd' as const } };
  const working = { ...added, lots: { ...added.lots, dedicated: { ...added.lots.dedicated!, stage } } };
  expect(prepareForecast(working, supply, selection)).toMatchObject({ kind: 'blocked', reason: expect.stringContaining('工程中') });
  for (const basis of ['label','approximate','unknown'] as const) {
    const pending = register(ledger, meta, lot, basis, basis === 'unknown' ? null : 30);
    const result = prepareForecast(pending, supply, selection);
    if (basis === 'unknown') expect(result).toMatchObject({ kind:'blocked', reason:expect.stringContaining('10001') });
    else expect(result).toMatchObject({ kind:'ready', result:{ status:'参考値', gap:40 } });
  }
  const cases = { ...ledger.masters.cases, '10001': { ...ledger.masters.cases['10001']!, active: false } };
  expect(prepareForecast({ ...ledger, masters: { ...ledger.masters, cases } }, supply, selection).kind).toBe('blocked');
});

test('工程内の残数は実数0個なら配分を妨げず、概算0・ラベル0・不明は保留する', () => {
  const { ledger, supply } = forecastExample();
  const stage = { kind: 'working' as const, process: { id: 'W', criterion: 'workEnd' as const } };
  const project = { kind: 'case' as const, id: '10003' };
  for (const basis of ['counted','approximate','label','unknown'] as const) {
    const quantity = quantityOf(observe('check',basis,basis === 'unknown' ? null : 0));
    const work = { ...ledger.lots.BOX130!, id:'work', project, stage, quantity };
    const plan = prepareForecast({ ...ledger, lots:{...ledger.lots,work} },supply,selection);
    if (basis === 'counted') expect(plan).toMatchObject({kind:'ready',result:{gap:70}});
    else expect(plan).toMatchObject({kind:'blocked',reason:expect.stringContaining('工程中')});
  }
});

test('2.1 混在する根拠と不明分を保持し、0個とは区別する', () => {
  let { ledger, supply } = forecastExample();
  const at = '2026-11-01T00:00:00+09:00';
  for (const basis of ['label','approximate','unknown'] as const) {
    ledger = register(ledger, { eventId:basis, actor:'架空担当A', recordedAt:at, occurredAt:at },
      { id:basis, item:'P', unit:'個', project:{kind:'common'}, location:'S1' }, basis, basis === 'unknown' ? null : 10);
  }
  const run = (...ids:string[]) => prepareForecast(ledger,supply,{ ...selection, picks:ids.map(id=>({id})) });
  expect(run('label','approximate')).toMatchObject({totals:{
    selected:{value:20,approximate:true,unconfirmed:true,unknownCount:0},
    outside:{value:130,approximate:false,unconfirmed:false,unknownCount:1},
  }});
  expect(run('unknown')).toMatchObject({totals:{
    selected:{value:null,unknownCount:1},outside:{value:150,unknownCount:0},
  }});
  expect(prepareForecast(ledger,supply,{...selection,picks:[{id:'unknown'},{id:'approximate',amount:0}]}))
    .toMatchObject({
      totals:{selected:{value:null,unknownCount:1},outside:{value:150,approximate:true}},
      result:{status:'判断保留',rows:[],knownGap:null},
    });
  expect(prepareForecast(ledger,supply,{...selection,picks:[{id:'label',amount:4},{id:'unknown'}]}))
    .toMatchObject({totals:{
      selected:{value:4,approximate:false,unconfirmed:true,unknownCount:1},
      outside:{value:146,approximate:true,unconfirmed:true,unknownCount:0},
    }});
  expect(run('BOX130','label','approximate')).toMatchObject({ result:{ status:'参考値', gap:50,
    reasons:expect.arrayContaining(['label：ラベル由来','approximate：概算']) } });
  expect(run('BOX130','unknown')).toMatchObject({ result:{ status:'判断保留', gap:null, left:null,
    knownGap:70, reasons:expect.arrayContaining(['unknown：数量不明']) } });
  expect(run('unknown')).toMatchObject({ result:{ status:'判断保留', rows:[], gap:null, left:null } });
  const pending = register(ledger, {eventId:'pending',actor:'架空担当A',recordedAt:at,occurredAt:at},
    {id:'lot2', item:'P', unit:'個', location:'S1', project:{kind:'case',id:'10002'}}, 'unknown', null);
  expect(prepareForecast(pending, supply, selection)).toMatchObject({ result:{
    status:'判断保留', rows:[{ id:'10001',amount:50 }], gap:null, left:null,
    reasons:[expect.stringMatching(/10002.*在庫.*不明/)] } });
  expect(prepareForecast(ledger,supply,{...selection,picks:[{id:'BOX130',amount:0}]})).toMatchObject({
    result:{status:'算出可',gap:200,left:0} });
});
