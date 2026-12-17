import { expect, test } from 'vitest';
import { changeMasters, practiceLedger, resolveIssue } from '../../src/domain/ledger.ts';
import { itemImportOf } from '../../src/domain/item-import.ts';
import { cancelRequest, confirmOrder, emptySupply, linkDeclaration, recordRemainder, reviseNeed } from '../../src/domain/supply.ts';
import { dateStatusOf } from '../../src/domain/shortage.ts';
import { mergeRecovery } from '../../src/ui/shared-backup.ts';
import { parseRecovery } from '../../src/ui/backup.ts';
import type { SharedState } from '../../src/ui/shared-authority.ts';
import { quantityTargetOf } from '../../src/ui/fields.ts';

const { masters } = practiceLedger;
const at = '2026-12-16T10:00:00+09:00';
const meta = { eventId: 'op1', actor: '架空', occurredAt: at, recordedAt: at };

test.each([
  [' P-99', '前後の空白'], ['P-99 ', '前後の空白'], ['　P-99', '前後の空白'],
  ['P-\n99', '改行'], ['P-\r99', '改行'], ['P-\r\n99', '改行'],
] as const)('入力欄で別の品番と区別できなくなるコード「%s」は取り込み・場所登録・コード変更で止める', (code, reason) => {
  const preview = itemImportOf([{ line: 1, cells: ['品番・コード', '呼び名', '単位'] },
    { line: 2, cells: ['P-99', '架空A', '個'] }, { line: 3, cells: [code, '架空B', '個'] }], masters);
  expect(preview).toMatchObject({ okCount: 1, errorCount: 1, rows: [{ code: 'P-99' }, { code, master: null }] });
  expect(() => changeMasters(practiceLedger, meta, { action: 'register', master: {
    type: 'location', name: '架空', code, trial: false, inScope: true }, reason: '新設' })).toThrow(reason);
  expect(() => changeMasters(practiceLedger, meta, { action: 'code', type: 'item', id: 'P', code, reason: '変更' })).toThrow(reason);
});

test.each(['toString', 'constructor', '__proto__'])('未登録のID %s と継承したプロパティを区別する', id => {
  const s = emptySupply;
  expect(() => recordRemainder(practiceLedger, s, meta, id, 'half')).toThrow('がない');
  expect(() => reviseNeed(s, masters, meta, id, { required: { basis: 'counted', value: 1 }, dueDate: null, source: '架空', revision: '1' })).toThrow('がない');
  expect(() => linkDeclaration(s, masters, meta, id, true)).toThrow('がない');
  expect(() => dateStatusOf(s, masters, id, '2026-12-16')).toThrow('がない');
  expect(() => confirmOrder(s, masters, meta, id)).toThrow('がない');
  expect(() => cancelRequest(s, masters, meta, id, '誤り')).toThrow('がない');
  expect(() => resolveIssue(practiceLedger, meta, id, 'close')).toThrow('がない');
  for (const key of ['lot', 'need', 'stop', 'request']) {
    expect(quantityTargetOf(name => name === key ? id : null, practiceLedger, s, 'value')).toBeNull();
  }
});

test.each(['toString', 'constructor', '__proto__'])('回収資料の処置ID %s を復元し、同じ処置を重複させない', id => {
  const state: SharedState = { format: 'fuzzy-stock-authority', version: 1, generation: 'g', core: [], legacy: [], archive: {}, receipts: {} };
  const receipt = JSON.stringify({ generation: 'g', requestHash: 'a'.repeat(64), snapshotHash: 'b'.repeat(64) });
  const recovery = parseRecovery(JSON.stringify({ generation: 'g', archive: {}, receipts: { [id]: receipt } }));
  mergeRecovery(state, recovery);
  mergeRecovery(state, recovery);
  expect(Object.keys(state.receipts)).toEqual([id]);
  expect(state.receipts[id]).toBe(receipt);
});
