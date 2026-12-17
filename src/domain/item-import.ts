import { changeMasters, type Ledger, type Meta } from './ledger.ts';
import { registered, unitsOf, type NewMaster } from './master-edit.ts';
import type { Masters } from './masters.ts';
import type { Step } from './scalar.ts';
import { itemImportHeaders } from './item-import-headers.ts';

export const itemImportMaxRows = 500;
export { itemImportHeaders };

// 画面の層が作る文字の表。lineはファイル上の行番号（1から）。cellsは見出し行・品目の行とも、書かれた文字のまま。
export type ImportTable = readonly { line: number; cells: readonly (string | undefined)[]; blankRowsBefore?: number; errorColumns?: readonly number[] }[];

export type ImportedItemRow = {
  line: number;
  code: string | null;
  name: string;
  units: string;
  steps: string;
  master: Extract<NewMaster, { type: 'item' }> | null;
  errors: readonly string[];
  notes: readonly string[];
};

export type ItemImportPreview = { kind: 'preview'; rows: readonly ImportedItemRow[]; skipped: number; okCount: number; errorCount: number };
export type ItemImportRefusal = { kind: 'refused'; reason: string };

const stepsError = '最小単位は1か0.1で書く（単位ごとに「、」で区切る）';

function stepsOf(text: string, units: readonly string[]): { steps: Record<string, Step> } | { error: string } {
  if (text.trim() === '') return { steps: Object.fromEntries(units.map((u): [string, Step] => [u, 1])) };
  const parts = unitsOf(text);
  if (parts.length !== units.length) return { error: `単位（${units.join('・')}）と最小単位（${parts.join('・')}）の数が合わない。単位と同じ順に1か0.1を書く` };
  if (parts.some((p) => p !== '1' && p !== '0.1')) return { error: stepsError };
  return { steps: Object.fromEntries(units.map((u, i): [string, Step] => [u, parts[i] === '0.1' ? 0.1 : 1])) };
}

// 全角・半角と大文字・小文字だけの違いを同じ単位とみなす。
const unitVariantKey = (unit: string): string => unit.normalize('NFKC').toLowerCase();

type Located = ImportTable[number];

function columnsOf(header: Located | undefined): { index: Record<keyof typeof itemImportHeaders, number> } | ItemImportRefusal {
  const names = (header?.cells ?? []).map((c) => c?.trim() ?? '');
  const index = {} as Record<keyof typeof itemImportHeaders, number>;
  const missing: string[] = [], repeated: string[] = [];
  for (const [key, name] of Object.entries(itemImportHeaders) as [keyof typeof itemImportHeaders, string][]) {
    const found = names.flatMap((n, i) => (n === name ? [i] : []));
    index[key] = found[0] ?? -1;
    if (found.length > 1) repeated.push(name);
    if (found.length === 0 && (key === 'name' || key === 'units')) missing.push(name);
  }
  if (missing.length > 0) return { kind: 'refused', reason: `見出しがない：${missing.join('・')}（読み取った見出し：${names.filter((n) => n !== '').join('、') || 'なし'}）` };
  if (repeated.length > 0) return { kind: 'refused', reason: `見出しが重なっている：${repeated.join('・')}` };
  return { index };
}

export function itemImportOf(table: ImportTable, masters: Masters): ItemImportPreview | ItemImportRefusal {
  const columns = columnsOf(table[0]);
  if ('kind' in columns) return columns;
  const cell = (row: Located, key: keyof typeof itemImportHeaders): string => row.cells[columns.index[key]] ?? '';
  const keys = Object.keys(itemImportHeaders) as (keyof typeof itemImportHeaders)[];
  const body = table.slice(1).filter((row) => keys.some((k) => cell(row, k).trim() !== ''));
  const skipped = table.length - 1 - body.length + table.reduce((n, row) => n + (row.blankRowsBefore ?? 0), 0);
  if (body.length === 0) return { kind: 'refused', reason: '品目の行がない（見出しの下に1行以上必要）' };
  if (body.length > itemImportMaxRows) return { kind: 'refused', reason: `品目の行は${itemImportMaxRows}行まで（${body.length}行ある）` };

  const codeLines = new Map<string, number[]>();
  const spellings = new Map<string, Set<string>>();
  const addSpelling = (unit: string): void => {
    if (unit === '') return;
    const key = unitVariantKey(unit);
    spellings.set(key, (spellings.get(key) ?? new Set()).add(unit));
  };
  for (const item of Object.values(masters.items)) item.units.forEach(addSpelling);
  for (const row of body) {
    const code = cell(row, 'code').trim() === '' ? null : cell(row, 'code');
    if (code !== null) codeLines.set(code, [...(codeLines.get(code) ?? []), row.line]);
    unitsOf(cell(row, 'units')).forEach(addSpelling);
  }

  const rows = body.map((row): ImportedItemRow => {
    const code = cell(row, 'code').trim() === '' ? null : cell(row, 'code');
    const name = cell(row, 'name'), unitsText = cell(row, 'units'), stepsText = cell(row, 'steps');
    const units = unitsOf(unitsText);
    const steps = stepsOf(stepsText, units);
    const master: Extract<NewMaster, { type: 'item' }> = { type: 'item', code, name, units, unitSteps: 'steps' in steps ? steps.steps : Object.fromEntries(units.map((u): [string, Step] => [u, 1])), trial: true, source: null };
    const errors = keys.filter(k => row.errorColumns?.includes(columns.index[k]))
      .map(k => `${itemImportHeaders[k]}のセルがExcelのエラー（${cell(row, k)}）。値を確認してから取り込み直す`);
    try { registered(masters, 'preview', master); } catch (error) { errors.push(error instanceof Error ? error.message : String(error)); }
    if ('error' in steps) errors.push(steps.error);
    const lines = code === null ? [] : codeLines.get(code) ?? [];
    if (lines.length > 1) errors.push(`品番・コード ${code} がファイル内の${lines.join('・')}行目で重なっている`);
    const notes = units.flatMap((u) => {
      const others = [...spellings.get(unitVariantKey(u)) ?? []].filter((s) => s !== u);
      return others.length === 0 ? [] : [`単位「${u}」は「${others.join('」「')}」と書き方が違う。同じ単位なら書き方をそろえる`];
    });
    return { line: row.line, code, name, units: unitsText, steps: stepsText, master: errors.length === 0 ? master : null, errors, notes };
  });
  const errorCount = rows.filter((r) => r.errors.length > 0).length;
  return { kind: 'preview', rows, skipped, okCount: rows.length - errorCount, errorCount };
}

// 取り込みの確認の後に登録情報が変わりうるので、登録の時点で今の登録情報に対して判定し直す。
export function registerImportedItems(ledger: Ledger, meta: Meta, table: ImportTable, fileName: string): { ledger: Ledger; count: number } {
  const result = itemImportOf(table, ledger.masters);
  if (result.kind === 'refused') throw new Error(result.reason);
  if (result.errorCount > 0) throw new Error('プレビューの後に登録情報が変わり、登録できない行がある。ファイルを選び直す');
  let next = ledger;
  for (const [n, row] of result.rows.entries()) {
    next = changeMasters(next, { ...meta, eventId: `${meta.eventId}-i${n + 1}` }, { action: 'register', master: row.master!, reason: `ファイル${fileName}の${row.line}行目から取り込み` });
  }
  return { ledger: next, count: result.rows.length };
}
