import { describe, expect, test } from 'vitest';
import { emptyLedger, type Meta } from '../../src/domain/ledger.ts';
import { emptySupply } from '../../src/domain/supply.ts';
import { itemImportSession } from '../../src/ui/item-import-ui.ts';
import type { ReadXlsx } from '../../src/ui/item-import-file.ts';

const meta: Meta = { eventId: 'op1', occurredAt: '2026-10-09T09:00:00+09:00', recordedAt: '2026-10-09T09:00:00+09:00', actor: '架空担当A' };
const state = { ledger: emptyLedger, supply: emptySupply };
const csv = (body: string, name = 'a.csv') => new File([body], name);
const good = '呼び名,単位\n架空部品1,個\n架空部品2,m\n';
const noXlsx: ReadXlsx = () => { throw new Error('呼ばれない'); };
const session = (readXlsx: ReadXlsx = noXlsx) => itemImportSession(readXlsx, () => emptyLedger.masters);

describe('取り込みの記録の操作', () => {
  test('ファイルを選んでいなければ選ぶよう示す', () => {
    expect(() => session().run(state, meta)).toThrow('取り込むファイルを選ぶ');
  });

  test('誤りのない表なら全品目を登録し、通知に件数とファイル名を出す', async () => {
    const s = session();
    expect((await s.choose(csv(good)))?.kind).toBe('preview');
    const r = s.run(state, meta);
    expect(Object.keys(r.state.ledger.masters.items)).toHaveLength(2);
    expect(r.notice).toBe('品目を2件登録した（a.csvから取り込み）');
    expect(r.state.supply).toBe(state.supply);
  });

  test('誤りの行があれば、台帳を変えずにファイルを直して選び直すよう示す', async () => {
    const s = session();
    await s.choose(csv('呼び名,単位\n,個\n'));
    expect(() => s.run(state, meta)).toThrow('選び直す');
  });

  test('断りならその理由を示す', async () => {
    const s = session();
    expect((await s.choose(csv('a.txt', 'a.txt')))?.kind).toBe('refused');
    expect(() => s.run(state, meta)).toThrow('対応していない種類');
    await s.choose(csv('名前,単位\n'));
    expect(() => s.run(state, meta)).toThrow('呼び名');
  });

  test('取りやめ・欄の作り直しでプレビューを捨てる', async () => {
    const s = session();
    await s.choose(csv(good));
    s.cancel();
    expect(() => s.run(state, meta)).toThrow('取り込むファイルを選ぶ');
    await s.choose(csv(good));
    s.reset();
    expect(() => s.run(state, meta)).toThrow('取り込むファイルを選ぶ');
  });

  test('読み込み中に選び直すと、古い読み込みの結果は捨てる', async () => {
    let release: () => void = () => {};
    const slow: ReadXlsx = () => new Promise((resolve) => { release = () => resolve([{ line: 1, cells: ['呼び名', '単位'] }, { line: 2, cells: ['古い', '個'] }]); });
    const s = session(slow);
    const first = s.choose(csv('x', 'old.xlsx'));
    const second = await s.choose(csv('呼び名,単位\n新しい,個\n', 'new.csv'));
    release();
    expect(await first).toBeUndefined();
    expect(second?.kind).toBe('preview');
    expect(s.run(state, meta).notice).toContain('new.csv');
  });

  test('CSVではxlsxの読み取り関数を呼ばない', async () => {
    let called = false;
    const result = await session(async () => { called = true; return []; }).choose(csv(good));
    expect(called).toBe(false);
    expect(result?.kind).toBe('preview');
  });
});
