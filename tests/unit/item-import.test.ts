import { describe, expect, test } from 'vitest';
import { changeMasters, emptyLedger, practiceLedger, type Meta } from '../../src/domain/ledger.ts';
import { itemImportMaxRows, itemImportOf, registerImportedItems, type ImportTable, type ItemImportPreview } from '../../src/domain/item-import.ts';

const meta: Meta = { eventId: 'imp', occurredAt: '2026-10-09T09:00:00+09:00', recordedAt: '2026-10-09T09:00:00+09:00', actor: '架空担当A' };
const head = ['品番・コード', '呼び名', '単位', '最小単位'];
const table = (...rows: string[][]): ImportTable => rows.map((cells, i) => ({ line: i + 1, cells }));
const preview = (t: ImportTable, masters = emptyLedger.masters): ItemImportPreview => {
  const r = itemImportOf(t, masters);
  if (r.kind !== 'preview') throw new Error(`断られた: ${r.reason}`);
  return r;
};
const refusal = (t: ImportTable, masters = emptyLedger.masters): string => {
  const r = itemImportOf(t, masters);
  if (r.kind !== 'refused') throw new Error('断られなかった');
  return r.reason;
};

describe('見出しと品目の行', () => {
  test('見出しは前後の空白を除いて照合し、順不同・余分な列・空の行があっても読める', () => {
    const p = preview(table([' 単位 ', '備考', '呼び名', '品番・コード'], ['個', 'x', '架空部品1', 'A1'], ['', '', ' ', ''], ['m', 'y', '架空部品2', '']));
    expect(p.skipped).toBe(1);
    expect(p.rows.map((r) => [r.line, r.code, r.name, r.units, r.steps, r.errors])).toEqual([
      [2, 'A1', '架空部品1', '個', '', []],
      [4, null, '架空部品2', 'm', '', []],
    ]);
    expect(p.okCount).toBe(2);
    expect(p.errorCount).toBe(0);
    expect(p.rows[0]!.master).toEqual({ type: 'item', code: 'A1', name: '架空部品1', units: ['個'], unitSteps: { '個': 1 }, trial: true, source: null });
  });

  test('任意の見出しがなくても読める', () => {
    expect(preview(table(['呼び名', '単位'], ['架空部品1', '個'])).okCount).toBe(1);
  });

  test('必須の見出しがなければ、足りない名前と読み取った見出しを示して断る', () => {
    const reason = refusal(table(['品番・コード', '名前'], ['A1', 'x']));
    expect(reason).toContain('呼び名');
    expect(reason).toContain('単位');
    expect(reason).toContain('名前');
  });

  test('品目の列の見出しが重なれば断る。ほかの列の重なりは見ない', () => {
    expect(refusal(table(['呼び名', '呼び名', '単位'], ['a', 'b', '個']))).toContain('呼び名');
    expect(preview(table(['呼び名', '単位', '備考', '備考'], ['a', '個', '1', '2'])).okCount).toBe(1);
  });

  test('品目の行がない、または500行を超えれば断る。500行ちょうどは受け付ける', () => {
    expect(refusal(table(head, ['', '', '', '']))).toContain('品目の行がない');
    expect(refusal(table(head))).toContain('品目の行がない');
    const rows = (n: number) => Array.from({ length: n }, (_, i) => [`C${i}`, `架空${i}`, '個', '']);
    expect(itemImportMaxRows).toBe(500);
    expect(preview(table(head, ...rows(500))).okCount).toBe(500);
    expect(refusal(table(head, ...rows(501)))).toContain('500行まで');
  });
});

describe('行ごとの判定', () => {
  test('値は変換せず使う。先頭ゼロ・日付風・空白を含む呼び名がそのまま残る', () => {
    const p = preview(table(head, ['0012', ' 架空 部品 ', '個', ''], ['2026-01-02', 'b', ' 個 、 m ', '']));
    expect(p.rows[0]!.master).toMatchObject({ code: '0012', name: ' 架空 部品 ' });
    expect(p.rows[1]!.master).toMatchObject({ code: '2026-01-02', units: ['個', 'm'], unitSteps: { '個': 1, m: 1 } });
    expect(p.rows[1]!.units).toBe(' 個 、 m ');
  });

  test('品番・コードのセルが空白だけなら品番・コードなし', () => {
    expect(preview(table(head, ['  ', 'a', '個', ''])).rows[0]!.code).toBeNull();
  });

  test('呼び名・単位の誤りは今の登録と同じ理由の文になる', () => {
    const p = preview(table(head, ['A', '', '個', ''], ['B', 'b', '', ''], ['C', 'c', '個、個', '']));
    expect(p.rows[0]!.errors).toEqual(['呼び名を入力する']);
    expect(p.rows[1]!.errors).toEqual(['単位を入力する']);
    expect(p.rows[2]!.errors).toEqual(['単位は重ならずに一つ以上入力する']);
    expect(p.rows.every((r) => r.master === null)).toBe(true);
    expect(p.errorCount).toBe(3);
    expect(p.okCount).toBe(0);
  });

  test('最小単位は単位と同じ順で読み、空なら全単位1。1か0.1以外や数の不一致は誤り', () => {
    const p = preview(table(head, ['A', 'a', '個、m', '1、0.1'], ['B', 'b', '個、m', ''], ['C', 'c', '個、m', '1'], ['D', 'd', '個', '0.5'], ['E', 'e', '個', '1.0']));
    expect(p.rows[0]!.master?.unitSteps).toEqual({ '個': 1, m: 0.1 });
    expect(p.rows[1]!.master?.unitSteps).toEqual({ '個': 1, m: 1 });
    expect(p.rows[2]!.errors[0]).toContain('数が合わない');
    expect(p.rows[3]!.errors[0]).toContain('1か0.1で書く');
    expect(p.rows[4]!.errors[0]).toContain('1か0.1で書く');
  });

  test('登録済みの品目（利用停止中を含む）と品番・コードが重なれば、今の登録と同じ理由になる', () => {
    const stopped = changeMasters(practiceLedger, meta, { action: 'deactivate', type: 'item', id: 'P', reason: '停止' }).masters;
    const p = preview(table(head, ['P', 'a', '個', '']), stopped);
    expect(p.rows[0]!.errors[0]).toMatch(/品番・コード P.*架空部品P.*利用停止中/);
  });

  test('ファイル内で品番・コードが重なる行はすべて誤りになり、重なった行番号を示す', () => {
    const p = preview(table(head, ['A', 'a', '個', ''], ['B', 'b', '個', ''], ['A', 'c', '個', '']));
    expect(p.rows.map((r) => r.errors.length)).toEqual([1, 0, 1]);
    expect(p.rows[0]!.errors[0]).toMatch(/A.*2.*4/);
    expect(p.rows[2]!.errors[0]).toMatch(/A.*2.*4/);
    expect(p.okCount).toBe(1);
    expect(p.errorCount).toBe(2);
  });

  test('品番・コードなしの行どうしは重ならない', () => {
    expect(preview(table(head, ['', 'a', '個', ''], ['', 'b', '個', ''])).okCount).toBe(2);
  });

  test('全角・半角や大文字・小文字だけが違う単位は注意になり、誤りにはしない（ファイル内・登録済みとの間）', () => {
    const p = preview(table(head, ['A', 'a', 'kg', ''], ['B', 'b', 'ｋｇ', ''], ['C', 'c', 'KG', ''], ['D', 'd', 'm', '']));
    expect(p.rows.map((r) => r.notes.length > 0)).toEqual([true, true, true, false]);
    expect(p.rows.every((r) => r.errors.length === 0)).toBe(true);
    expect(p.rows[0]!.notes[0]).toContain('ｋｇ');

    const withSet = preview(table(head, ['A', 'a', '台', '']), practiceLedger.masters);
    expect(withSet.rows[0]!.notes).toEqual([]);
    const full = preview(table(head, ['A', 'a', '個', '']), practiceLedger.masters);
    expect(full.rows[0]!.notes).toEqual([]);
    const wide = preview(table(head, ['A', 'a', '個', '']), { ...practiceLedger.masters, items: { ...practiceLedger.masters.items, Z: { ...practiceLedger.masters.items['P']!, id: 'Z', code: 'Z', units: ['ｍ'] } } });
    expect(wide.rows[0]!.notes).toEqual([]);
    const reg = preview(table(head, ['A', 'a', 'm', '']), { ...practiceLedger.masters, items: { ...practiceLedger.masters.items, Z: { ...practiceLedger.masters.items['P']!, id: 'Z', code: 'Z', units: ['ｍ'] } } });
    expect(reg.rows[0]!.notes[0]).toContain('ｍ');
  });
});

describe('registerImportedItems', () => {
  const t = table(head, ['0012', '架空部品1', '個、m', '1、0.1'], ['', '架空部品2', ' 本 ', ''], ['', '', '', ''], ['B7', '架空部品3', 'kg', '']);

  test('品目の数だけ登録の記録ができ、操作ID・理由・内容が手での登録と同じ', () => {
    const { ledger, count } = registerImportedItems(emptyLedger, meta, t, 'a.csv');
    expect(count).toBe(3);
    const events = ledger.history.filter((e) => e.kind === 'master');
    expect(events.map((e) => e.eventId)).toEqual(['imp-i1', 'imp-i2', 'imp-i3']);
    expect(events.map((e) => (e as { reason: string | null }).reason)).toEqual([
      'ファイルa.csvの2行目から取り込み', 'ファイルa.csvの3行目から取り込み', 'ファイルa.csvの5行目から取り込み',
    ]);
    const manual = changeMasters(emptyLedger, { ...meta, eventId: 'imp-i1' }, { action: 'register', master: { type: 'item', code: '0012', name: '架空部品1', units: ['個', 'm'], unitSteps: { '個': 1, m: 0.1 }, trial: true, source: null } });
    expect(ledger.masters.items['0012']).toEqual(manual.masters.items['0012']);
    expect(Object.values(ledger.masters.items).find((m) => m.name === '架空部品2')).toMatchObject({ code: null, units: ['本'], trial: true, source: null, active: true });
  });

  test('誤りのある表は例外で、台帳を返さない', () => {
    expect(() => registerImportedItems(emptyLedger, meta, table(head, ['A', '', '個', '']), 'a.csv')).toThrow('登録できない行');
    expect(() => registerImportedItems(emptyLedger, meta, table(head), 'a.csv')).toThrow('品目の行がない');
  });

  test('プレビューの後に重なる品目が登録された台帳では例外になり、何も登録されない', () => {
    expect(preview(t).okCount).toBe(3);
    const changed = changeMasters(emptyLedger, { ...meta, eventId: 'other' }, { action: 'register', master: { type: 'item', code: 'B7', name: '先に登録', units: ['個'], unitSteps: { '個': 1 }, trial: true, source: null } });
    expect(() => registerImportedItems(changed, meta, t, 'a.csv')).toThrow('プレビューの後に登録情報が変わり');
    expect(changed.history).toHaveLength(1);
  });
});
