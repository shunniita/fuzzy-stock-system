import { expect, test } from 'vitest';
import * as L from '../../src/domain/ledger.ts';
import * as S from '../../src/domain/supply.ts';
import { requestSummaryOf } from '../../src/domain/shortage.ts';
import { initial as initialState, parse, serialize } from '../../src/ui/storage.ts';

const meta = (eventId: string, hour: number): L.Meta => {
  const at = new Date(Date.UTC(2026, 9, 2, hour)).toISOString();
  return { eventId, actor: '架空担当A', occurredAt: at, recordedAt: at };
};
const project = { kind: 'case', id: 'A-001' } as const;
const key = { project, item: 'P', unit: '個' };
const lot = { ...key, location: 'S1', id: 'x' };
const product = { ...lot, id: 'z', item: 'R', unit: '台' };
const process = { id: 'R組立', criterion: 'inspection' } as const;
const request = { ...key, quantity: 5, vendor: '架空', requestedOn: '2026-10-02', reply: { kind: 'none' } } as const;
const seed = L.practiceLedger;

test('所属確定後は旧依頼への追加配分を訂正でも禁止し、減額は許す', () => {
  const unknown = { kind: 'unassigned' } as const;
  const initial = S.recordRequest(S.emptySupply, seed.masters, meta('q', 7), { ...request, project: unknown });
  const { ledger, supply } = S.receiveLot(seed, initial, meta('r', 8), { ...lot, project: unknown }, 'counted', 10);
  const allocated = S.allocateArrival(ledger, supply, meta('a', 9), 'q', { receiptLotId: 'x', arrived: 1, good: 0 });
  const assigned = L.assignProject(ledger, meta('p', 10), 'x', project, '所属を確認');
  const saved = parse(serialize(initialState(assigned, allocated)));
  const revise = (arrived: number, good: number) => S.reviseArrival(saved.ledger, saved.supply, meta('v', 11), 'q', 'a', { arrived, good });
  expect(() => revise(10, 10)).toThrow('別の案件');
  expect(() => revise(1, 1)).toThrow('別の案件');
  expect(revise(0, 0).requests['q']?.arrivals[0]?.arrived).toBe(0);
});

test('振替前の別案件専用の材料で着手しない', () => {
  const stock = L.register(seed, meta('r', 8), lot, 'counted', 5);
  const used = L.use(stock, meta('u', 9), 'x', 'counted', 5, '材料');
  expect(() => L.start(used, meta('s', 9), { ...product, project: { kind: 'case', id: 'B-001' } }, process, 'counted', 1, ['u'])).toThrow('案件');
});

test('不明から数え直した後の工程内数を過去の中断に使う', () => {
  let l = L.start(seed, meta('a', 8), product, process, 'unknown', null, []);
  l = L.recount(l, meta('c', 9), 'z', 2, { kind: 'unknown' });
  l = L.start(l, meta('b', 12), { ...product, id: 'y' }, process, 'counted', 20, []);
  expect(() => L.recordStop(l, meta('s', 10), { item: 'R', unit: '台', process: process.id, project, reason: '架空', shortage: null, affected: 15 })).toThrow('工程内数2');
});

test('保留適用を経た取消で概算の根拠を残さない', () => {
  let l = L.register(seed, meta('r', 8), lot, 'counted', 10);
  l = L.recount(l, meta('c', 10), 'x', 10, { kind: 'unknown' });
  l = L.use(l, meta('error', 11), 'x', 'approximate', 2, '誤記');
  l = L.use(l, meta('u', 9), 'x', 'counted', 1, '材料', 'unknown');
  l = L.resolveIssue(l, meta('apply', 12), 'u', 'apply', 'notIncluded');
  l = L.voidRecord(l, meta('cancel', 13), 'error', '記録誤り');
  expect(l.lots['x']?.quantity).toMatchObject({ numeric: { value: 9, approximate: false, unconfirmed: 'none' } });
});

test('割り当てを全て0に戻したら日時不明を挟んでも追加発注数は変わらない', () => {
  let ledger = seed;
  let supply = S.registerNeed(S.emptySupply, seed.masters, meta('n', 6), { ...key, required: { basis: 'counted', value: 10 }, dueDate: null, source: '架空', revision: '1' });
  supply = S.recordRequest(supply, seed.masters, meta('q', 7), request);
  for (const [id, hour] of [['x', 12], ['y', null], ['z', 10]] as const) {
    const m = meta('r' + id, hour ?? 11);
    ({ ledger, supply } = S.receiveLot(ledger, supply, hour === null ? { ...m, occurredAt: null } : m, { ...lot, id }, 'counted', 1));
  }
  const summary = () => requestSummaryOf(ledger, supply, key);
  expect(summary()).toMatchObject({ effectiveShortage: 7, toOrder: 2 });
  for (const id of ['x', 'y', 'z']) {
    supply = S.allocateArrival(ledger, supply, meta('a' + id, 14), 'q', { receiptLotId: id, arrived: 1, good: 1 });
    supply = S.reviseArrival(ledger, supply, meta('v' + id, 15), 'q', 'a' + id, { arrived: 0, good: 0 });
  }
  expect(summary()).toMatchObject({ effectiveShortage: 7, toOrder: 2 });
});

test.each(['label', 'approximate'] as const)('受入時点の%sの0は確定しない', basis => {
  const { ledger, supply } = S.receiveLot(seed, S.emptySupply, meta('r', 8), lot, basis, 0);
  expect(S.receiptStatusOf(ledger, supply, 'x')).toBe('provisional');
});

test.each(['constructor', 'toString', '__proto__'])('継承した名前 %s も保管単位として保存できる', id => {
  const l = L.register(seed, meta('r', 8), { ...lot, id }, 'counted', 1);
  expect(l.history[0]?.changes[0]?.before).toBeNull();
  expect(parse(serialize(initialState(l, S.emptySupply))).ledger.lots[id]?.id).toBe(id);
  expect(() => L.register(l, meta('again', 9), { ...lot, id }, 'counted', 1)).toThrow('使用済み');
});
