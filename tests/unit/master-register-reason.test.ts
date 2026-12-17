import { describe, expect, test } from 'vitest';
import { changeMasters, practiceLedger, type Meta } from '../../src/domain/ledger.ts';
import { unitsOf } from '../../src/domain/master-edit.ts';
import { emptySupply } from '../../src/domain/supply.ts';
import { eventText } from '../../src/ui/format.ts';
import { initial, parse, serialize } from '../../src/ui/storage.ts';

const meta: Meta = { eventId: 'm1', occurredAt: '2026-10-09T09:00:00+09:00', recordedAt: '2026-10-09T09:00:00+09:00', actor: '架空担当A' };
const master = { type: 'item', code: null, name: '架空部品Z', units: ['個'], unitSteps: { '個': 1 }, trial: true, source: null } as const;

describe('品目の登録の任意の理由', () => {
  test('理由なしの登録は今までどおり理由なしで記録される', () => {
    const l = changeMasters(practiceLedger, meta, { action: 'register', master });
    expect(l.history.at(-1)).toMatchObject({ action: 'register', reason: null });
  });

  test('理由つきの登録は保存・再読み込みを経ても同じ内容で、履歴の文に理由が出る', () => {
    const l = changeMasters(practiceLedger, meta, { action: 'register', master, reason: 'ファイルa.csvの2行目から取り込み' });
    const e = l.history.at(-1)!;
    expect(e).toMatchObject({ action: 'register', reason: 'ファイルa.csvの2行目から取り込み' });
    const loaded = parse(serialize(initial(l, emptySupply)));
    expect(loaded.ledger.history.at(-1)).toEqual(e);
    expect(eventText(loaded.ledger, loaded.ledger.history.at(-1)!)).toContain('理由「ファイルa.csvの2行目から取り込み」');
  });

  test('unitsOf は「、」「,」で区切り前後の空白を除く', () => {
    expect(unitsOf(' 個 、m,  kg')).toEqual(['個', 'm', 'kg']);
  });
});
