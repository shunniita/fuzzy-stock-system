import { expect, test } from 'vitest';
import { beginRework, changeStage, recordReworkPart, correctMaterialUse, practiceLedger, recount, recordDefectRemoval, register, start, use } from '../../src/domain/ledger.ts';
import { emptySupply, registerNeed } from '../../src/domain/supply.ts';
import { requestSummaryOf, shortageOf } from '../../src/domain/shortage.ts';
import { templateNeedSurplus } from '../../src/domain/template-needs-calculation.ts';
import { initial, parse, serialize } from '../../src/ui/storage.ts';
import { backupTextOf, readBackup } from '../../src/ui/backup.ts';
import { viewSheetsOf } from '../../src/ui/viewsheets.ts';
import { eventText } from '../../src/ui/format.ts';

const meta = (n: number) => ({ eventId: 'op'+n, actor: '架空担当A', occurredAt: '2026-10-01T10:0'+n+':00+09:00', recordedAt: '2026-10-01T10:0'+n+':00+09:00' });
const group = { project: { kind: 'case', id: 'B-001' }, item: 'P', unit: '個' } as const;
const supply = registerNeed(emptySupply, practiceLedger.masters, meta(1), { ...group, required: { basis: 'counted', value: 30 }, source: '架空', revision: '初版', dueDate: null });
const stock = register(practiceLedger, meta(2), { ...group, id: 'L', location: 'S1' }, 'counted', 20);
const used = use(stock, meta(3), 'L', 'approximate', 15, '架空の材料');
const work = start(used, meta(4), { id: 'R1', item: 'R', unit: '台', project: group.project, location: 'T' }, { id: 'R組立', criterion: 'inspection' }, 'counted', 5, ['op3']);
const correction = { useId: 'op3', value: 5, basis: 'counted', text: '架空の転記誤り' } as const;

test.each([work, recount(work, meta(5), 'L', 15, { kind: 'unknown' })])('訂正で残数と使用実績を一度だけ直す %#', ledger => {
  const next = correctMaterialUse(ledger, meta(6), 'L', 15, correction);
  expect(next.history.slice(0, -1)).toEqual(ledger.history);
  expect(next.lots['R1']).toEqual(work.lots['R1']);
  expect(shortageOf(next, supply, group)).toMatchObject({ shortage: 10, aux: { used: 5, assembled: 5, usable: 15 } });
  expect(requestSummaryOf(next, supply, group).toOrder).toBe(10);
  expect(templateNeedSurplus(next, supply, { ...supply.needs['op1']!, required: { basis: 'counted', value: 18 } }).value).toBe(2);
  const again = correctMaterialUse(next, meta(7), 'L', 13, { ...correction, value: 7 });
  expect(shortageOf(again, supply, group).aux).toMatchObject({ assembled: 7, usable: 13 });
  const zero = correctMaterialUse(again, meta(8), 'L', 20, { ...correction, value: 0 });
  expect(shortageOf(zero, supply, group).aux).toMatchObject({ assembled: 0, usable: 20 });
});

test('履歴・復元は訂正前後の根拠を残し、対象の改変は拒否する', () => {
  const next = correctMaterialUse(work, meta(6), 'L', 15, correction);
  const snapshot = initial(next, supply);
  const text = serialize(snapshot);
  expect(parse(text)).toEqual(snapshot);
  expect(readBackup(new TextEncoder().encode(backupTextOf(snapshot, meta(7).recordedAt)))).toMatchObject({ kind: 'ok', snapshot });
  expect(eventText(next, next.history.at(-1)!)).toMatch(/op3.*15個.*5個.*転記誤り/);
  const history = viewSheetsOf(snapshot, meta(7).recordedAt).flatMap(sheet => sheet.rows).find(row => row.join('').includes('転記誤り'));
  expect(history?.join(' ')).toMatch(/材料使用数の訂正.*op3.*15個.*5個.*転記誤り/);
  expect(text).toContain('"useId":"op3"');
  expect(() => parse(text.replace('"useId":"op3"', '"useId":"op4"'))).toThrow();
});

test('訂正前後と食い違う差異を持つ保存記録を拒否する', () => {
  const fixed = correctMaterialUse(work, meta(6), 'L', 15, correction);
  const saved = JSON.parse(serialize(initial(fixed, supply)));
  const event = saved.ledger.history.at(-1);
  event.difference = event.compared;
  expect(() => parse(JSON.stringify(saved))).toThrow(/差異/);
});

test('同じ保管単位の別の使用を保ち、不明の使用だけを実数に訂正する', () => {
  const more = use(work, meta(5), 'L', 'unknown', null, '別の着手');
  const second = start(more, meta(6), { id: 'R2', item: 'R', unit: '台', project: group.project, location: 'T' },
    { id: 'R組立', criterion: 'inspection' }, 'counted', 1, ['op5']);
  const fixed = correctMaterialUse(second, meta(7), 'L', 2, { ...correction, useId: 'op5', value: 3 });
  expect(shortageOf(fixed, supply, group).aux).toMatchObject({ used: 18, usable: 2 });
  const again = correctMaterialUse(fixed, meta(8), 'L', 12, correction);
  expect(shortageOf(again, supply, group).aux).toMatchObject({ assembled: 8, usable: 12 });
  expect(parse(serialize(initial(again, supply))).ledger).toEqual(again);
});

const process = { id: 'R組立', criterion: 'inspection' } as const;

test('手直しで回収した数を下回る訂正は残数も変更しない', () => {
  const inspecting = changeStage(work, meta(5), 'R1', 'R2', 'counted', 5, { kind: 'inspecting', process });
  const done = changeStage(inspecting, meta(6), 'R2', 'R3', 'counted', 5, { kind: 'awaitingHandover', process });
  const repair = beginRework(done, meta(7), 'R3', 'R4', 'counted', 2, '手直し');
  const recovered = recordReworkPart(repair, meta(8), { action: 'recover', reworkId: 'op7', subjectLotId: 'R4', lotId: 'D', item: 'P', unit: '個', location: 'S1', value: 2, reason: '回収' });
  const before = JSON.stringify(recovered);
  expect(() => correctMaterialUse(recovered, meta(9), 'L', 19, { ...correction, value: 1 })).toThrow(/取り外し/);
  expect(JSON.stringify(recovered)).toBe(before);
});

test('残数に含まれていた後入力の使用は訂正でき、未確定の使用は拒否する', () => {
  const counted = recount(stock, meta(4), 'L', 15, { kind: 'unknown' });
  const late = (answer: 'included' | 'unknown') => start(use(counted, meta(3), 'L', 'counted', 5, '材料', answer),
    meta(5), { id: 'R1', item: 'R', unit: '台', project: group.project, location: 'T' }, process, 'counted', 5, ['op3']);
  expect(() => correctMaterialUse(late('unknown'), meta(6), 'L', 16, correction)).toThrow();
  const fixed = correctMaterialUse(late('included'), meta(6), 'L', 16, { ...correction, value: 4 });
  expect(shortageOf(fixed, supply, group).aux).toMatchObject({ assembled: 4, usable: 16 });
  expect(parse(serialize(initial(fixed, supply))).ledger).toEqual(fixed);
});

test('通常使用・別の現物・不正精度・理由なし・保留を拒否する', () => {
  expect(() => correctMaterialUse(used, meta(6), 'L', 15, correction)).toThrow();
  expect(() => correctMaterialUse(work, meta(6), 'R1', 15, correction)).toThrow();
  expect(() => correctMaterialUse(work, meta(6), 'L', 15, { ...correction, value: 1.5 })).toThrow();
  expect(() => correctMaterialUse(work, meta(6), 'L', 15, { ...correction, text: ' ' })).toThrow();
  const original = JSON.stringify(work);
  for (const answer of ['unknown', 'notIncluded'] as const) {
    expect(() => correctMaterialUse(work, { ...meta(6), occurredAt: meta(3).occurredAt }, 'L', 15, correction, answer)).toThrow(/現在の残数/);
    expect(JSON.stringify(work)).toBe(original);
  }
  const counted = correctMaterialUse(work, meta(6), 'L', 15, correction);
  const removed = recordDefectRemoval(counted, meta(7), { ...group, value: 2, reason: '不良', kept: null });
  expect(() => correctMaterialUse(removed, meta(8), 'L', 19, { ...correction, value: 1 })).toThrow(/取り外し/);
});
