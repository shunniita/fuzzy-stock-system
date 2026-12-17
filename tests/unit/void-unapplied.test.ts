import { describe, expect, test } from 'vitest';
import { handOver, practiceLedger, recount, register, use, voidRecord, type Meta } from '../../src/domain/ledger.ts';
import { emptySupply } from '../../src/domain/supply.ts';
import { initial, parse, serialize } from '../../src/ui/storage.ts';

const meta = (eventId: string, hour = 12): Meta => ({ eventId, occurredAt: `2026-11-21T${String(hour).padStart(2, '0')}:00:00+09:00`, recordedAt: '2026-11-21T22:00:00+09:00', actor: '架空担当A' });
const common = { kind: 'common' } as const;
// 1箱だけの水を誤って二度使うと、二度目は負数になるため台帳に反映されず、確認事項が開く。
const doubled = () => {
  let l = register(practiceLedger, meta('box', 8), { id: 'box', item: 'P', unit: '個', project: common, location: 'S1' }, 'counted', 1);
  l = use(l, meta('first', 9), 'box', 'counted', 1, '架空の作業');
  return use(l, meta('twice', 10), 'box', 'counted', 1, '架空の作業');
};

describe('負数で保留した記録の取消', () => {
  test('二重に記録した使用は、数え直しや確認事項の解消を経ずに取り消せ、その確認事項も同じ記録で閉じる', () => {
    const before = doubled();
    expect(before.issues['twice']).toMatchObject({ reason: 'negative', resolution: null });
    const l = voidRecord(before, meta('void', 11), 'twice', '二重に記録した');
    expect(l.issues['twice']?.resolution).toEqual({ eventId: 'void', outcome: 'close', actor: '架空担当A' });
    expect(l.lots['box']?.quantity).toEqual(before.lots['box']?.quantity);
    expect(l.history.at(-1)).toMatchObject({ kind: 'void', targetEventId: 'twice', applied: false });
    const s = initial(l, emptySupply);
    expect(parse(serialize(s)).ledger).toEqual(s.ledger);
  });

  test('台帳に反映済みの使用は今までどおり取り消して数を戻す', () => {
    const l = voidRecord(doubled(), meta('void', 11), 'first', '誤り');
    expect(l.lots['box']?.quantity).toMatchObject({ numeric: { value: 1 } });
  });

  test('負数で保留した引渡しも同じく取り消せ、閉じるのはその記録自身の確認事項だけ', () => {
    let l = register(practiceLedger, meta('other', 8), { id: 'other', item: 'P', unit: '個', project: common, location: 'S1' }, 'counted', 1);
    l = use(l, meta('other-twice', 9), 'other', 'counted', 2, '架空の作業');
    l = register(l, meta('box', 8), { id: 'box', item: 'P', unit: '個', project: common, location: 'S1' }, 'counted', 1);
    l = handOver(l, meta('out', 10), 'box', 'counted', 2, '架空の外');
    expect(l.issues['out']).toMatchObject({ reason: 'negative', resolution: null });
    const voided = voidRecord(l, meta('void', 11), 'out', '誤り');
    expect(voided.issues['out']?.resolution).toMatchObject({ eventId: 'void', outcome: 'close' });
    expect(voided.issues['other-twice']).toMatchObject({ reason: 'negative', resolution: null });
    expect(() => voidRecord(voided, meta('void2', 12), 'out', '誤り')).toThrow('取消済み');
  });

  test('最後に数えた数に含まれていたか不明の後入力は、今までどおり先に確認事項の解消を求める', () => {
    let l = register(practiceLedger, meta('box', 8), { id: 'box', item: 'P', unit: '個', project: common, location: 'S1' }, 'counted', 10);
    l = recount(l, meta('count', 12), 'box', 10, { kind: 'unknown' });
    l = use(l, meta('late', 10), 'box', 'counted', 1, '架空の作業', 'unknown');
    expect(l.issues['late']).toMatchObject({ reason: 'lateEntry', resolution: null });
    expect(() => voidRecord(l, meta('void', 13), 'late', '誤り')).toThrow('確認事項');
  });
});
