import type { ImportTable } from '../domain/item-import.ts';

export const itemImportMaxBytes = 5 * 1024 * 1024;
export type ReadXlsx = (bytes: Uint8Array) => Promise<ImportTable>;
export type ImportFileRead = { kind: 'table'; table: ImportTable } | { kind: 'refused'; reason: string };

// 引用符の外の改行だけがレコードの区切り。lineは各レコードの開始の物理行番号で、引用符の中の改行（CRLF・CR・LF）も数える。
// 閉じ引用符の直後や引用符なしの値の途中の二重引用符は、値が黙って変わるのを避けるため断る。
export function csvRowsOf(text: string): ImportTable | { kind: 'refused'; reason: string } {
  const rows: { line: number; cells: string[] }[] = [];
  let cells: string[] = [], value = '', state: 'start' | 'plain' | 'quoted' | 'after' = 'start', started = false, line = 1, start = 1;
  const endRecord = (): void => {
    cells.push(value);
    rows.push({ line: start, cells });
    cells = []; value = ''; state = 'start'; started = false;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (!started) { started = true; start = line; }
    if (state === 'quoted') {
      if (ch === '"' && text[i + 1] === '"') { value += '"'; i++; }
      else if (ch === '"') state = 'after';
      else if (ch === '\r' && text[i + 1] === '\n') { value += '\r\n'; i++; line++; }
      else { value += ch; if (ch === '\r' || ch === '\n') line++; }
    } else if (ch === ',') { cells.push(value); value = ''; state = 'start'; }
    else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      line++;
      endRecord();
    } else if (state === 'after') return { kind: 'refused', reason: `${line}行目：閉じた二重引用符の後に文字がある。値に二重引用符を含めるときは""と書く` };
    else if (ch === '"') {
      if (state === 'plain') return { kind: 'refused', reason: `${line}行目：二重引用符で囲んでいない値の途中に二重引用符がある。値に含めるときは値全体を囲み、""と書く` };
      state = 'quoted';
    } else { value += ch; state = 'plain'; }
  }
  if (state === 'quoted') return { kind: 'refused', reason: `二重引用符が閉じていない（${start}行目から）` };
  if (started) endRecord();
  return rows;
}

export async function tableOf(file: File, readXlsx: ReadXlsx): Promise<ImportFileRead> {
  const name = file.name.toLowerCase();
  const csv = name.endsWith('.csv');
  if (!csv && !name.endsWith('.xlsx')) return { kind: 'refused', reason: '対応していない種類のファイル。.xlsxか.csvを選ぶ' };
  if (file.size > itemImportMaxBytes) return { kind: 'refused', reason: 'ファイルが大きすぎる（5MiBまで）。品目の行を分けて取り込む' };
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!csv) return { kind: 'table', table: await readXlsx(bytes) };
    let text: string;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch {
      return { kind: 'refused', reason: 'UTF-8として読めない。CSVはUTF-8で保存し直すか、Excelのファイル（.xlsx）を使う' };
    }
    const rows = csvRowsOf(text);
    return 'kind' in rows ? rows : { kind: 'table', table: rows };
  } catch (error) {
    return { kind: 'refused', reason: `ファイルを読めなかった（${error instanceof Error ? error.message : String(error)}）` };
  }
}
