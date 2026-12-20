import { expect, test } from 'vitest';
import { register } from '../../src/domain/ledger.ts';
import { generateTemplateNeeds } from '../../src/domain/template-needs.ts';
import { prepareForecast } from '../../src/domain/supply-forecast-input.ts';
import { forecastExample } from '../fixtures/supply-forecast.ts';

const at = '2026-10-31T09:00:00+09:00';
const meta = { actor:'架空担当A', recordedAt:at, occurredAt:at };
function example(last: number) {
  let state = forecastExample();
  for (let i = 5; i <= last; i++) state = generateTemplateNeeds(state, {...meta,eventId:'gen'+i},
    { templateId:'kit',caseCode:String(10000+i),count:50,dueDate:null });
  const ledger = register(state.ledger,{...meta,eventId:'in'},
    {id:'more',item:'P',unit:'個',location:'S1',project:{kind:'common'}},'counted',170);
  return { ledger, supply:state.supply };
}
const target = { item:'P',unit:'個',picks:[{id:'BOX130'},{id:'more'}] };
const original = ['10001','10002','10003','10004'];

test('2.5 元の4件と拡張後の6件で300個を独立に計算し、次のIDは推測しない', () => {
  const {ledger,supply} = example(6);
  expect(prepareForecast(ledger,supply,{...target,original})).toMatchObject({
    original:{left:100},result:{left:0},restart:{id:null,reason:expect.stringContaining('次の案件')}});
  const seven = example(7);
  expect(prepareForecast(seven.ledger,seven.supply,{...target,original})).toMatchObject({
    original:{left:100},result:{left:0},restart:{id:'10007'}});
});

test('元の範囲ですでに不足している場合も拡張前後の不足を独立して返す', () => {
  const {ledger,supply} = example(6);
  const picks = [{id:'BOX130'}];
  expect(prepareForecast(ledger,supply,{...target,picks,original})).toMatchObject({
    original:{ids:original,left:0,gap:70},result:{left:0,gap:170}});
  const mixed = register(ledger,{...meta,eventId:'unknown'},
    {id:'unknown',item:'P',unit:'個',location:'S1',project:{kind:'common'}},'unknown',null);
  expect(prepareForecast(mixed,supply,{...target,picks:[...picks,{id:'unknown'}],original})).toMatchObject({
    original:{ids:original,left:null,gap:null},result:{left:null,gap:null,knownGap:170}});
});

test('元の範囲に専用在庫が不明な案件があっても対象の抜けとは区別する', () => {
  const state = forecastExample();
  const ledger = register(state.ledger,{...meta,eventId:'private'},
    {id:'private',item:'P',unit:'個',location:'S1',project:{kind:'case',id:'10003'}},'unknown',null);
  const run = (ids:string[]) => prepareForecast(ledger,state.supply,
    {...target,picks:[{id:'BOX130'}],original:ids});
  expect(run(original.slice(0,2))).toMatchObject({original:{left:30,gap:0}});
  expect(run(original)).toMatchObject({
    original:{ids:original,left:null,gap:null},
    restart:{id:null,reason:expect.stringContaining('数量の根拠')}});
  expect(run(['10001','10003'])).toMatchObject({restart:{id:null,reason:expect.stringContaining('抜け')}});
  expect(run(['10001','99999'])).toMatchObject({original:null,restart:{id:null,reason:expect.stringContaining('抜け')}});
});

test('2.5 途中の不足、在庫0、範囲の抜けを区別する', () => {
  const {ledger,supply} = example(7);
  expect(prepareForecast(ledger,supply,{...target,picks:[{id:'BOX130'}]})).toMatchObject({
    restart:{id:null,partial:{id:'10003',gap:20}}});
  expect(prepareForecast(ledger,supply,{...target,picks:[]})).toMatchObject({restart:{id:'10001'}});
  expect(prepareForecast(ledger,supply,{...target,original:['10001','10003']})).toMatchObject({
    restart:{id:null,reason:expect.stringContaining('抜け')}});
});
