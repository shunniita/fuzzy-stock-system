import { itemImportMaxRows, itemImportOf, registerImportedItems, type ImportTable, type ItemImportPreview, type ItemImportRefusal } from '../domain/item-import.ts';
import { itemImportHeaders } from '../domain/item-import-headers.ts';
import type { Meta } from '../domain/ledger.ts';
import type { Masters } from '../domain/masters.ts';
import { h } from './dom.ts';
import { tableOf, type ReadXlsx } from './item-import-file.ts';
import type { Ctx, State, UiOp } from './supply-ui.ts';

type Result = ItemImportPreview | ItemImportRefusal;
type Current = { fileName: string; table: ImportTable | null; result: Result };

function headerButton(format: 'Excel' | 'CSV', feedback: HTMLElement): HTMLButtonElement {
  const excel = format === 'Excel';
  const { code, name, units } = itemImportHeaders;
  const text = [code, name, units].join(excel ? '\t' : ',');
  const button = h('button', { type: 'button' }, format + '用の見出しをコピー');
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(text);
      feedback.replaceChildren(excel ? 'コピーしました。ExcelのA1に貼り付けてください。' : 'コピーしました。CSVの1行目に貼り付けてください。');
    } catch {
      const field = h('input', { readonly: '', 'aria-label': '手動コピー用の見出し', value: text });
      feedback.replaceChildren('自動コピーできません。選択した見出しをコピーしてください。', field);
      field.select();
    }
  });
  return button;
}

function importGuide(): HTMLElement {
  const feedback = h('div', { 'aria-live': 'assertive' });
  const { code, name, units, steps } = itemImportHeaders;
  return h('section', { class: 'import-guide', 'aria-label': '品目のひな形' },
    h('strong', {}, '品目のひな形'),
    h('div', {}, '1行目に見出しを入れ、2行目から1行に1品目ずつ並べます。'),
    h('dl', {},
      h('dt', {}, 'A列　' + code), h('dd', {}, '品目ID（任意）　例 0012'),
      h('dt', {}, 'B列　' + name), h('dd', {}, '名称（必須）　例 六角ナット'),
      h('dt', {}, 'C列　' + units), h('dd', {}, '数え方（必須）　例 個')),
    h('div', { class: 'import-copy' }, headerButton('Excel', feedback), headerButton('CSV', feedback)),
    feedback,
    h('div', {}, `Excelは先頭のシート、CSVはUTF-8。最大${itemImportMaxRows}行。在庫数は取り込みません。`),
    h('details', {}, h('summary', {}, 'IDの先頭の0・複数の単位・最小単位'),
      h('p', {}, 'Excelで先頭の0を残すには、入力前にA列の表示形式を「文字列」にします。'),
      h('p', {}, `単位が複数なら「個、袋」のように区切ります。D列「${steps}」（任意）には単位と同じ順に1か0.1を並べます。例「m、個」なら「0.1、1」。省略するとすべて1です。`)));
}

// 選んだ順の番号で、読み込み中に選び直された古い結果を捨てる。DOMを持たず、画面は結果を描くだけにする。
export function itemImportSession(readXlsx: ReadXlsx, masters: () => Masters) {
  let selection = 0;
  let current: Current | null = null;
  return {
    reset(): void { selection++; current = null; },
    cancel(): void { selection++; current = null; },
    // 古い選択の結果は undefined（描かない）。
    async choose(file: File): Promise<Result | undefined> {
      const mine = ++selection;
      current = null;
      const read = await tableOf(file, readXlsx);
      if (mine !== selection) return undefined;
      if (read.kind === 'refused') { current = { fileName: file.name, table: null, result: read }; return current.result; }
      const result = itemImportOf(read.table, masters());
      current = { fileName: file.name, table: read.table, result };
      return result;
    },
    run(s: State, meta: Meta): { state: State; notice: string } {
      if (current === null) throw new Error('取り込むファイルを選ぶ');
      if (current.result.kind === 'refused') throw new Error(current.result.reason);
      if (current.result.errorCount > 0) throw new Error('誤りのある行がある。ファイルを直して選び直す');
      const { ledger, count } = registerImportedItems(s.ledger, meta, current.table!, current.fileName);
      return { state: { ...s, ledger }, notice: `品目を${count}件登録した（${current.fileName}から取り込み）` };
    },
  };
}

const headers = ['行', '品番・コード', '呼び名', '単位', '最小単位', '判定', '理由・注意'];

function previewFilters(result: ItemImportPreview, body: HTMLTableRowElement[]): HTMLElement[] {
  const normalize = (text: string) => text.normalize('NFKC').toLowerCase();
  const keys = result.rows.map(row => normalize(`${row.code ?? ''} ${row.name}`));
  const search = h('input', { type: 'search', autocomplete: 'off' });
  const count = h('span', {});
  const toggle = h('button', { type: 'button' }, '誤りの行だけ表示');
  let errorsOnly = false;
  const refresh = () => {
    const query = normalize(search.value).trim();
    let shown = 0;
    body.forEach((row, i) => {
      row.hidden = (errorsOnly && result.rows[i]!.errors.length === 0) || !keys[i]!.includes(query);
      if (!row.hidden) shown++;
    });
    const scope = result.errorCount ? '誤りを直すまで登録できません' : `登録対象${body.length}行`;
    count.textContent = query || errorsOnly ? `表示${shown}行／${scope}` : '';
  };
  // 表示条件の変更でフォームを送信したり、登録用の入力を変更したりしない。
  search.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.isComposing) event.preventDefault(); });
  search.addEventListener('input', event => { event.stopPropagation(); refresh(); });
  toggle.addEventListener('click', () => {
    errorsOnly = !errorsOnly;
    search.value = '';
    toggle.textContent = errorsOnly ? '全行を表示' : '誤りの行だけ表示';
    refresh();
  });
  const label = h('label', {}, '品番・呼び名で絞り込む', search);
  return result.errorCount ? [label, toggle, count] : [label, count];
}

function previewNodes(result: Result): HTMLElement[] {
  if (result.kind === 'refused') return [h('p', {}, result.reason)];
  const summary = `登録できる${result.okCount}行・誤り${result.errorCount}行${result.skipped > 0 ? `・飛ばした空の行${result.skipped}行` : ''}`;
  const body = result.rows.map((r) => h('tr', {}, ...[
    String(r.line), r.code ?? 'なし', r.name, r.units, r.steps, r.errors.length > 0 ? '誤り' : '登録できる',
    [...r.errors, ...r.notes.map((n) => `注意：${n}`)].join(' / '),
  ].map((text) => h('td', {}, text))));
  const controls: HTMLElement[] = [h('p', {}, '取り込みプレビュー（未登録）　' + summary)];
  controls.push(...previewFilters(result, body));
  return [...controls, h('div', { class: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': '取り込みのプレビュー（横スクロール）' },
    h('table', { 'aria-label': '取り込みのプレビュー' }, h('thead', {}, h('tr', {}, ...headers.map((t) => h('th', { scope: 'col' }, t)))), h('tbody', {}, ...body)))];
}

function setImportSubmit(input: HTMLInputElement, result?: Result) {
  const submit = input.form?.querySelector('button[type="submit"]');
  if (!submit) return;
  submit.textContent = result?.kind === 'preview' && result.errorCount === 0 && result.okCount > 0
    ? `全${result.okCount}品目を記録する` : '記録する';
}

export function itemImportOps(ctx: Ctx, readXlsx: ReadXlsx): Record<'masterItemImport', UiOp> {
  const session = itemImportSession(readXlsx, () => ctx.ledger().masters);
  return {
    masterItemImport: {
      label: '品目をファイルから取り込む',
      fields: () => {
        session.reset();
        const input = h('input', { type: 'file', name: 'itemImportFile', accept: '.xlsx,.csv' });
        const preview = h('div', { 'aria-live': 'polite' });
        const cancel = h('button', { type: 'button' }, '取りやめる');
        input.addEventListener('change', () => {
          setImportSubmit(input);
          const file = input.files?.[0];
          if (file === undefined) { session.cancel(); delete input.dataset['readState']; preview.replaceChildren(); return; }
          input.dataset['readState'] = 'reading';
          preview.replaceChildren(h('p', {}, '読み込み中'));
          void session.choose(file).then((result) => {
            if (result === undefined) return;
            input.dataset['readState'] = result.kind === 'refused' ? 'failed' : 'read';
            preview.replaceChildren(...previewNodes(result));
            setImportSubmit(input, result);
          });
        });
        cancel.addEventListener('click', () => {
          session.cancel();
          input.value = '';
          delete input.dataset['readState'];
          preview.replaceChildren();
          setImportSubmit(input);
        });
        return [importGuide(), h('label', {}, '取り込むファイル（.xlsx・.csv）', input), cancel, preview];
      },
      run: (s, m) => session.run(s, m),
    },
  };
}
