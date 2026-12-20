import { expect, test } from 'vitest';
import { prepareForecast } from '../../src/domain/supply-forecast-input.ts';
import { forecastExample } from '../fixtures/supply-forecast.ts';

function trial(amount: number | null, usable: number | null, date: string | null = null) {
  const { ledger, supply } = forecastExample();
  return prepareForecast(ledger, supply, {
    item:'P', unit:'個', picks:[{id:'BOX130'}], incoming:{date, amount, usable},
  });
}

test('2.3 次便は手元の不足だけに充当し、使用可能な分だけを数える', () => {
  const plan = trial(170,170);
  expect(plan).toMatchObject({kind:'ready',result:{gap:70,left:0},
    outlook:{date:null,gap:0,left:100,rows:[{amount:0},{amount:0},{amount:20},{amount:50}]}});
  expect(trial(170,25)).toMatchObject({outlook:{gap:45,left:0}});
});

test('2.3 未定と0、矛盾する数量と存在しない日付を区別する', () => {
  expect(trial(null,null,'2026-12-20')).toMatchObject({outlook:{date:'2026-12-20',gap:null,left:null}});
  expect(trial(170,null)).toMatchObject({outlook:{gap:null,left:null}});
  expect(trial(0,null)).toMatchObject({outlook:{gap:70,left:0}});
  for (const plan of [trial(null,1),trial(1,2),trial(-1,0),trial(1,0.5),trial(1,1,'2026-02-29')])
    expect(plan.kind).toBe('blocked');
});
