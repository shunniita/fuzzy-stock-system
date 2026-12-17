import * as SheetJS from 'xlsx';
import { describe, expect, test } from 'vitest';
import { csvRowsOf, itemImportMaxBytes, tableOf, type ReadXlsx } from '../../src/ui/item-import-file.ts';
import { firstSheetRowsOf } from '../../src/ui/xlsx.ts';

const cells = (t: ReturnType<typeof csvRowsOf>) => {
  if (!Array.isArray(t)) throw new Error('断られた');
  return t.map((r) => [r.line, ...r.cells]);
};
const csvFile = (body: BlobPart, name = 'a.csv') => new File([body], name);
const noXlsx: ReadXlsx = () => { throw new Error('呼ばれない'); };

describe('csvRowsOf', () => {
  test('カンマ区切りで、各行にファイル上の開始行番号が付く', () => {
    expect(cells(csvRowsOf('a,b\n1,2\n'))).toEqual([[1, 'a', 'b'], [2, '1', '2']]);
  });

  test('CRLFとLF、末尾の改行の有無で同じ結果になる', () => {
    const expected = [[1, 'a', 'b'], [2, '1', '2']];
    expect(cells(csvRowsOf('a,b\r\n1,2\r\n'))).toEqual(expected);
    expect(cells(csvRowsOf('a,b\n1,2'))).toEqual(expected);
  });

  test('二重引用符の中のカンマ・改行・""は値になり、後続の行番号は物理行で数える', () => {
    expect(cells(csvRowsOf('a,b\n"x,y","l1\nl2"\n"q""q",z\n'))).toEqual([[1, 'a', 'b'], [2, 'x,y', 'l1\nl2'], [4, 'q"q', 'z']]);
    expect(cells(csvRowsOf('a\n"l1\r\nl2"\n'))).toEqual([[1, 'a'], [2, 'l1\r\nl2']]);
  });

  test('空の値・空の行はそのまま残す', () => {
    expect(cells(csvRowsOf('a,,c\n\n1,2,\n'))).toEqual([[1, 'a', '', 'c'], [2, ''], [3, '1', '2', '']]);
  });

  test('先頭ゼロ・日付風の値は文字のまま', () => {
    expect(cells(csvRowsOf('0012,2026-01-02,1/2\n'))).toEqual([[1, '0012', '2026-01-02', '1/2']]);
  });

  test('閉じ引用符の後にカンマ・改行以外の文字があれば、行番号を示して断る', () => {
    expect(csvRowsOf('a,b\n"0012"x,1\n')).toMatchObject({ kind: 'refused', reason: expect.stringContaining('2行目') });
    expect(csvRowsOf('"a""",b\n')).toEqual([{ line: 1, cells: ['a"', 'b'] }]);
  });

  test('引用符で囲まない値の途中に引用符があれば、行番号を示して断る', () => {
    expect(csvRowsOf('a,b\nx"y,1\n')).toMatchObject({ kind: 'refused', reason: expect.stringContaining('2行目') });
  });

  test('引用符の中の単独のCRも改行として数え、CRLFは一つの改行にする', () => {
    expect(cells(csvRowsOf('a,b\r"l1\rl2",個\rnext,個'))).toEqual([[1, 'a', 'b'], [2, 'l1\rl2', '個'], [4, 'next', '個']]);
    expect(cells(csvRowsOf('"l1\r\nl2",x\nnext,y'))).toEqual([[1, 'l1\r\nl2', 'x'], [3, 'next', 'y']]);
  });

  test('引用符が閉じていなければ断る', () => {
    expect(csvRowsOf('a,"b\nc')).toMatchObject({ kind: 'refused' });
  });
});

describe('tableOf', () => {
  test('BOMつきUTF-8のCSVを読み、BOMは見出しに残らない', async () => {
    const r = await tableOf(csvFile('\uFEFF呼び名,単位\n架空,個\n'), noXlsx);
    expect(r).toEqual({ kind: 'table', table: [{ line: 1, cells: ['呼び名', '単位'] }, { line: 2, cells: ['架空', '個'] }] });
  });

  test('拡張子は大文字・小文字を問わない', async () => {
    expect((await tableOf(csvFile('a\n', 'A.CSV'), noXlsx)).kind).toBe('table');
  });

  test('Shift_JISのCSVはUTF-8として断り、直し方を示す', async () => {
    const sjis = new Uint8Array([0x8c, 0xc4, 0x82, 0xd1, 0x96, 0xbc, 0x2c, 0x92, 0x50, 0x88, 0xca]);
    const r = await tableOf(csvFile(sjis), noXlsx);
    expect(r).toMatchObject({ kind: 'refused' });
    expect((r as { reason: string }).reason).toContain('UTF-8');
  });

  test('対応しない拡張子・大きすぎるファイルは読む前に断る', async () => {
    expect(await tableOf(csvFile('a', 'a.txt'), noXlsx)).toMatchObject({ kind: 'refused', reason: expect.stringContaining('.xlsxか.csv') });
    expect(await tableOf(csvFile('a', 'a.xls'), noXlsx)).toMatchObject({ kind: 'refused' });
    const big = csvFile(new Uint8Array(itemImportMaxBytes + 1));
    expect(await tableOf(big, noXlsx)).toMatchObject({ kind: 'refused', reason: expect.stringContaining('5MiB') });
  });

  test('xlsxは渡された読み取り関数に任せ、例外は読めなかった理由にする', async () => {
    const ok = await tableOf(csvFile('x', 'a.xlsx'), async () => [{ line: 1, cells: ['a'] }]);
    expect(ok).toEqual({ kind: 'table', table: [{ line: 1, cells: ['a'] }] });
    const ng = await tableOf(csvFile('x', 'a.xlsx'), async () => { throw new Error('壊れている'); });
    expect(ng).toMatchObject({ kind: 'refused', reason: 'ファイルを読めなかった（壊れている）' });
  });
});

describe('firstSheetRowsOf', () => {
  const bytesOf = (build: (book: SheetJS.WorkBook) => void): Uint8Array => {
    const book = SheetJS.utils.book_new();
    build(book);
    return new Uint8Array(SheetJS.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);
  };

  test('取り込み対象外の列は未計算の数式でも無視する', () => {
    const bytes = bytesOf(book => {
      SheetJS.utils.book_append_sheet(book, {
        A1: { t: 's', v: '呼び名' }, B1: { t: 's', v: '単位' }, C1: { t: 's', v: '参考' },
        A2: { t: 's', v: '架空' }, B2: { t: 's', v: '個' }, C2: { t: 'n', f: '1+1' }, '!ref': 'A1:C2',
      }, 's');
    });
    expect(firstSheetRowsOf(bytes)[1]?.cells.slice(0, 2)).toEqual(['架空', '個']);
  });

  test('計算結果のない数式を空欄にせず、保存済みの結果は書式を保つ', () => {
    const formula = (cell: SheetJS.CellObject) => bytesOf(book => {
      SheetJS.utils.book_append_sheet(book, { A1: { t: 's', v: '品番・コード' }, A2: cell, '!ref': 'A1:A2' }, 's');
    });
    expect(() => firstSheetRowsOf(formula({ t: 'n', f: '6+6' }))).toThrow(/A2.*計算結果/);
    expect(firstSheetRowsOf(formula({ t: 'n', f: '6+6', v: 12, z: '0000' }))[1]?.cells).toEqual(['0012']);
  });

  test('疎な表の見出しの空列を空文字で保ち、列を詰めずに読む', async () => {
    const rows = firstSheetRowsOf(bytesOf(book => {
      SheetJS.utils.book_append_sheet(book, { A1: { t: 's', v: '呼び名' }, C1: { t: 's', v: '単位' },
        A2: { t: 's', v: '架空' }, C2: { t: 's', v: '個' }, IV4096: { t: 's', v: '注' }, '!ref': 'A1:IV4096' }, 's');
    }));
    expect(rows[0]?.cells).toEqual(['呼び名', '', '単位']);
    const { itemImportOf } = await import('../../src/domain/item-import.ts');
    const { emptyLedger } = await import('../../src/domain/ledger.ts');
    expect(itemImportOf(rows, emptyLedger.masters)).toMatchObject({ rows: [{ name: '架空', units: '個' }], okCount: 1 });
  });

  test('遠くのメモまで空の長方形を作らず行番号と空行数を保つ', async () => {
    const bytes = bytesOf(book => {
      SheetJS.utils.book_append_sheet(book, { A1: { t: 's', v: '呼び名' }, B1: { t: 's', v: '単位' }, A2: { t: 's', v: '架空' }, B2: { t: 's', v: '個' }, IV4096: { t: 's', v: '注' }, '!ref': 'A1:IV4096' }, 's');
    });
    const rows = firstSheetRowsOf(bytes);
    expect(rows.at(-1)?.line).toBe(4096);
    expect(rows.reduce((n, row) => n + row.cells.length, 0)).toBeLessThan(5000);
    const { itemImportOf } = await import('../../src/domain/item-import.ts');
    const { emptyLedger } = await import('../../src/domain/ledger.ts');
    expect(itemImportOf(rows, emptyLedger.masters)).toMatchObject({ kind: 'preview', okCount: 1, skipped: 4094 });
  });

  test('表示文字を読み、最初のシートだけを読む', () => {
    const bytes = bytesOf((book) => {
      const ws: SheetJS.WorkSheet = {
        A1: { t: 's', v: '品番・コード' }, B1: { t: 's', v: '呼び名' },
        A2: { t: 'n', v: 12, z: '0000' }, B2: { t: 's', v: '架空' },
        A3: { t: 's', v: '0012' }, B3: { t: 's', v: '架空2' },
        A4: { t: 'n', v: 46023, z: 'yyyy/mm/dd' }, B4: { t: 's', v: '日付' },
        '!ref': 'A1:B4',
      };
      SheetJS.utils.book_append_sheet(book, ws, '一枚目');
      SheetJS.utils.book_append_sheet(book, SheetJS.utils.aoa_to_sheet([['別'], ['シート']]), '二枚目');
    });
    expect(firstSheetRowsOf(bytes)).toEqual([
      { line: 1, cells: ['品番・コード', '呼び名'] },
      { line: 2, cells: ['0012', '架空'] },
      { line: 3, cells: ['0012', '架空2'] },
      { line: 4, cells: ['2026/01/01', '日付'] },
    ]);
  });

  test('行番号はシートの行番号で、空の行を挟んでも数える', () => {
    const bytes = bytesOf((book) => {
      SheetJS.utils.book_append_sheet(book, { A2: { t: 's', v: 'h' }, A4: { t: 's', v: 'x' }, '!ref': 'A2:A4' }, 's');
    });
    expect(firstSheetRowsOf(bytes)).toEqual([{ line: 2, cells: ['h'] }, { line: 3, cells: [''] }, { line: 4, cells: ['x'] }]);
  });

  test('空のシートは空の表になる', () => {
    expect(firstSheetRowsOf(bytesOf((book) => SheetJS.utils.book_append_sheet(book, {}, 's')))).toEqual([]);
  });
});

describe('firstSheetRowsOf: エラー値のセル', () => {
  test.each(['A', 'B', 'C', 'D', 'E'])('%s列のExcelエラーを文字列と区別し、取り込み対象の列だけ登録を止める', async col => {
    const book = SheetJS.utils.book_new();
    const sheet = SheetJS.utils.aoa_to_sheet([
      ['品番・コード', '呼び名', '単位', '最小単位', 'メモ'],
      ['0012', '架空', '個', '1', '備考'],
      ['#N/A', '文字の品番', '個', '1'],
    ]);
    sheet[col + '2'] = { t: 'e', v: 0x07 };
    SheetJS.utils.book_append_sheet(book, sheet, 's');
    const rows = firstSheetRowsOf(new Uint8Array(SheetJS.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer));
    const { itemImportOf } = await import('../../src/domain/item-import.ts');
    const { emptyLedger } = await import('../../src/domain/ledger.ts');
    const result = itemImportOf(rows, emptyLedger.masters);
    if (result.kind !== 'preview') throw new Error(result.reason);
    expect(result.rows[1]?.errors).toEqual([]);
    if (col !== 'E') expect(result.rows[0]?.errors.join()).toContain('Excel');
    expect(result.errorCount).toBe(col === 'E' ? 0 : 1);
  });

  test('エラー値のセルは空にせず表示文字（#DIV/0!）で読み、判定で誤りになる', async () => {
    const book = SheetJS.utils.book_new();
    SheetJS.utils.book_append_sheet(book, {
      A1: { t: 's', v: '品番・コード' }, B1: { t: 's', v: '呼び名' }, C1: { t: 's', v: '単位' }, D1: { t: 's', v: '最小単位' },
      A2: { t: 'e', v: 0x07, w: '#DIV/0!' }, B2: { t: 's', v: '架空' }, C2: { t: 's', v: '個' }, D2: { t: 'e', v: 0x07, w: '#DIV/0!' },
      '!ref': 'A1:D2',
    }, 's');
    const rows = firstSheetRowsOf(new Uint8Array(SheetJS.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer));
    expect(rows[1]!.cells).toEqual(['#DIV/0!', '架空', '個', '#DIV/0!']);
    const { itemImportOf } = await import('../../src/domain/item-import.ts');
    const { emptyLedger } = await import('../../src/domain/ledger.ts');
    const p = itemImportOf(rows, emptyLedger.masters);
    expect(p).toMatchObject({ kind: 'preview', errorCount: 1 });
  });
});
