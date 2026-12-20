import { expect, test } from 'vitest';
import { hold, split } from '../../src/domain/ledger.ts';
import { allocateArrival, cancelRequest, receiveLot, recordRequest } from '../../src/domain/supply.ts';
import { prepareForecast } from '../../src/domain/supply-forecast-input.ts';
import { forecastExample } from '../fixtures/supply-forecast.ts';

const at = '2026-10-31T09:00:00+09:00';
const meta = (eventId: string) => ({ eventId, actor: '架空担当A', occurredAt: at, recordedAt: at });
const target = { item:'P', unit:'個' };
const key = { ...target, project:{kind:'case' as const, id:'10001'} };
const order = { ...key, vendor:'架空手配先', quantity:50, requestedOn:'2026-10-31', reply:{kind:'none' as const} };

test('2.2 別口の50個で不足が消えても未着を残し、取消分を除外する', () => {
  const {ledger,supply} = forecastExample();
  let s = recordRequest(supply, ledger.masters, meta('one'), {...order,quantity:20});
  s = recordRequest(s, ledger.masters, meta('two'), {...order,quantity:30});
  s = recordRequest(s, ledger.masters, meta('old'), order);
  s = cancelRequest(s,ledger.masters,meta('cancel'),'old','不要');
  const before = structuredClone(s);
  const plan = prepareForecast(ledger,s,{...target,picks:[{id:'BOX130',amount:50}]});
  expect(plan.kind).toBe('ready');
  if (plan.kind !== 'ready') return;
  expect(plan.result.rows[0]).toMatchObject({id:'10001', gap:0, requests:{
    outstanding:50, overlap:true, excess:50, details:[{id:'one',outstanding:20},{id:'two',outstanding:30}] }});
  expect(s).toEqual(before);
});

test('2.2 到着20、良品15、未着30。不良を除外した不足は35', () => {
  const {ledger,supply} = forecastExample();
  const ordered = recordRequest(supply,ledger.masters,meta('order'),order);
  const receipt = receiveLot(ledger,ordered,meta('in'),{...key,id:'box',location:'S1'},'counted',20);
  const arrived = allocateArrival(receipt.ledger,receipt.supply,meta('arrival'),'order',{receiptLotId:'box',arrived:20,good:15});
  const separated = split(receipt.ledger,meta('split'),'box','bad','counted',5,'notIncluded');
  const current = hold(separated,meta('defect'),'bad','defective');
  const plan = prepareForecast(current,arrived,{...target,picks:[]});
  expect(plan.kind).toBe('ready');
  if (plan.kind !== 'ready') return;
  expect(plan.result.rows[0]).toMatchObject({gap:35,requests:{arrived:20,good:15,outstanding:30,overlap:false,excess:0}});
  expect(plan.restart).toMatchObject({id:null,partial:{id:'10001',gap:35}});
  for (const usable of [0,30,35]) {
    const next = prepareForecast(current,arrived,{...target,picks:[],incoming:{amount:usable,usable,date:null}});
    expect(next.kind).toBe('ready');
    if (next.kind !== 'ready') return;
    expect(next.planned).toMatchObject(usable === 35 ? {id:'10002'} : {id:null,partial:{id:'10001',gap:35-usable}});
  }
});
