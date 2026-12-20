import type { Ledger } from '../domain/ledger.ts';
import { quantityStepOf, refOf } from '../domain/masters.ts';
import { sumQuantities, type Quantity } from '../domain/quantity.ts';
import { conditions, invalid, quantity } from './supply-forecast-conditions.ts';
import type { Supply } from '../domain/supply.ts';
import { prepareForecast, stockForForecast, unknownPartCount, type Incoming, type Target } from '../domain/supply-forecast-input.ts';
import { field, h } from './dom.ts';
import { holdLabel, itemWithRef, quantityText } from './format.ts';
import { appliedText, progressText, replyText } from './supply-format.ts';

export type ForecastHint = (target: Target) => HTMLElement | null;

function commonStock(ledger: Ledger, target: Target) {
  const amounts = stockForForecast(ledger, target).filter(s => !s.reasons.length)
    .map(s => s.lot.quantity);
  if (!amounts.length) return null;
  const step = quantityStepOf(ledger.masters, target.item, target.unit);
  const total = sumQuantities(amounts, step);
  return '案件未割当の共通在庫 ' + quantityText(total, target.unit) + '（各案件で共用・不足に未反映）';
}

type Ready = Extract<ReturnType<typeof prepareForecast>, { kind: 'ready' }>;

function restartView(restart: Ready['restart'], unit: string, planned = false) {
  const title = '通常出庫の再開候補' + (planned ? '（見込み）' : '');
  if (restart.partial) return h('p', {}, title + 'は未決　' + restart.partial.id + ' はあと' + restart.partial.gap + unit + '不足');
  return h('p', {}, title + ' ' + (restart.id ?? '未決') + '　' + restart.reason);
}

function shipmentView(outlook: Incoming, unit: string, result = '見込み未定') {
  const quantity = (value: number | null) => value === null ? '未定' : value + unit;
  const usable = outlook.amount === 0 ? 0 : outlook.usable;
  return h('p', {}, '次便 ' + (outlook.date ?? '時期未定') + '　', result,
    '　予定数量 ' + quantity(outlook.amount) + '　使用可能数（仮） ' + quantity(usable));
}

function comparison(plan: Ready, unit: string) {
  const { original, outlook, result, planned } = plan;
  const reference = result.status === '参考値' ? '　参考値' : '';
  const totalCases = plan.group.list.reduce((n, group) => n + group.rows.length, 0);
  const balance = (value: number | null) => value === null ? '不明' : value + unit;
  return h('div', {},
    original && h('p', {}, '元の範囲（' + original.ids.join('・') + '）の残り ' + balance(original.left)
      + '　拡張後（' + totalCases + '件）の残り ' + balance(result.left), reference),
    original && h('p', {}, '元の範囲の不足 ' + balance(original.gap) + '　拡張後の不足 ' + balance(result.gap), reference),
    restartView(plan.restart, unit),
    outlook && shipmentView(outlook, unit, outlook.gap === null ? undefined
      : '見込みの不足 ' + outlook.gap + unit + '　見込みの余り ' + balance(outlook.left) + reference),
    planned && restartView(planned, unit, true));
}

function unitView(rows: Ready['result']['rows'], unit: string, qualifier: string, groupOf: (id: string) => string | undefined) {
  const counts = ({ count, remainder }: { count: number; remainder: number }) => count + '台分　端数' + remainder + unit;
  const lines = rows.flatMap(({id, units}) => {
    if (!units) return [];
    const name = [groupOf(id), id].filter(Boolean).join('　');
    return [h('li', {}, name + '　1台' + units.perUnit + unit + '　' + counts(units),
      units.projected && '　次便後の見込み ' + counts(units.projected),
      units.reference && '（明細変更のため参考値）')];
  });
  if (!lines.length) return null;
  const title = rows.some(row => row.units?.projected)
    ? 'この品目で賄える台数（手元・次便後の見込み）'
    : 'この品目の手元配分で賄える台数';
  return h('div', {}, h('strong', {}, title + qualifier), h('ul', {}, ...lines));
}

function amountText(value: number, unit: string, approximate: boolean, unconfirmed: boolean, suffix = '') {
  return (approximate ? '約' : '') + value + unit + suffix + (unconfirmed ? '（未確認分あり）' : '');
}

function subtotalText(part: Ready['totals']['selected'], unit: string) {
  const unknown = '数量不明' + part.unknownCount + '件';
  if (part.value === null) return unknown;
  return amountText(part.value, unit, part.approximate, part.unconfirmed)
    + (part.unknownCount ? ' ＋ ' + unknown : '');
}

function groupLabels(group: Ready['group'], numbers: readonly number[]) {
  const names = group.list.map((g,i) => g.id === undefined && numbers[i] !== undefined ? '手入力 ' + numbers[i] : g.name);
  const byProject = new Map<string,string>();
  if (names.length > 1) group.list.forEach((g,i) => {
    for (const row of g.rows) byProject.set(row.projectId, names[i]!);
  });
  return {caption:names.join(' → '),byProject};
}

function pendingLine(project: string, d: Ready['result']['rows'][number]['requests']['details'][number],
  unit: string, comparison = '') {
  return h('p', {}, project + '　依頼 ' + d.id + '　未着 ' + d.outstanding + unit,
    comparison, '　納期：' + replyText(d.reply),
    d.good < d.arrived ? '　到着' + d.arrived + unit + appliedText(d.good, unit) : '',
    '　依頼先「' + d.vendor + '」　依頼日' + d.requestedOn);
}

function pendingLines(project: string, requests: Ready['pendingWithoutAllocation'][number]['requests'],
  unit: string, singleComparison = '', totalComparison = '') {
  const pending = requests.details.filter(d => d.outstanding > 0);
  const lines = pending.map(d => pendingLine(project, d, unit, pending.length === 1 ? singleComparison : ''));
  if (pending.length > 1) {
    lines.unshift(h('p', {}, project + '　未着合計 ' + requests.outstanding + unit + totalComparison));
  }
  return lines;
}

function requestLines({ id, gap, requests }: Ready['result']['rows'][number], unit: string, qualifier: string,
  incoming: number | undefined, groupName?: string) {
  const project = groupName ? groupName + '　' + id : id;
  const warning = requests.overlap ? '　重複の可能性' : '';
  const excess = requests.overlap ? '　未着が不足を' + requests.excess + unit + '上回ります' + qualifier : '';
  const remaining = '　配分後の不足 ' + gap + unit + qualifier;
  const lines = pendingLines(project, requests, unit, warning + remaining + excess, remaining + warning + excess);
  if (requests.outstanding > 0 && incoming) {
    lines.push(h('p', {}, project + '　次便分の照合　次便から' + incoming + unit + 'を配分する見込み' + qualifier,
      '　未着' + requests.outstanding + unit + 'と同じ手配か確認してください。'));
  }
  if (gap > 0) {
    const delivered = requests.details.filter(d => d.outstanding === 0 && d.good < d.arrived);
    lines.push(...delivered.map(d => h('p', {}, project + '　依頼 ' + d.id + '　', progressText(d, unit), remaining)));
  }
  return lines;
}

function qualifiers(selected: Ready['totals']['selected'], status: Ready['result']['status']) {
  if (!selected.unknownCount) return { qualifier: status === '参考値' ? '　参考値' : '', gapNote: '' };
  return selected.approximate || selected.unconfirmed
    ? { qualifier: '　既知分のみ・参考値', gapNote: '（参考値）' }
    : { qualifier: '　既知分のみ', gapNote: '' };
}

export function resultView(plan: ReturnType<typeof prepareForecast>, unit: string, incoming?: Incoming, groupNumbers: readonly number[] = []) {
  const labels = plan.group ? groupLabels(plan.group, groupNumbers) : {caption:'',byProject:new Map<string,string>()};
  const unallocated = plan.pendingWithoutAllocation?.flatMap(({ id, projectId, requests, unknownLots }) => {
    const project = [labels.byProject.get(projectId), id].filter(Boolean).join('　');
    return [
      ...unknownLots.map(lot => h('p', {}, [
        project, '専用分の数量を確認', lot.id + '（' + lot.locationLabel + '）',
        lot.quantity.kind === 'partlyUnknown' && quantityText(lot.quantity, unit),
        lot.holds.map(reason => holdLabel[reason]).join('・'),
      ].filter(Boolean).join('　'))),
      ...pendingLines(project, requests, unit),
    ];
  }) ?? [];
  if (plan.kind === 'blocked') return h('div', {}, h('p', {}, '判断保留　', plan.reason),
    ...unallocated, incoming && shipmentView(incoming, unit));
  const { result, cases } = plan;
  const byId = new Map(cases.map(c => [c.id, c]));
  const groupOf = (id: string) => labels.byProject.get(byId.get(id)!.projectId);
  const candidates = plan.stock.filter(s => !s.reasons.length);
  const total = sumQuantities(candidates.map(s => s.lot.quantity), plan.step);
  const { selected, outside } = plan.totals;
  const summary = h('p', {}, '試算対象 ' + subtotalText(selected, unit) + '　試算対象外 ' + subtotalText(outside, unit));
  const basis = result.reasons.join('、');
  if (!result.rows.length) return h('div', {}, summary, h('p', {}, '判断保留　', basis, '。数量を確認してください。'),
    ...unallocated,
    plan.outlook && shipmentView(plan.outlook, unit));
  const titles = ['案件ID', '必要数', '手元から配分', '残る不足', '試算上の状態', '専用分の余り（参考）'];
  if (labels.byProject.size) titles.push('セット・機種グループ');
  const used = cases.some(c => c.remaining !== c.required);
  if (used) titles.splice(2, 0, '組付後の残必要数');
  if (plan.outlook) titles.push('次便から配分', '見込みの不足');
  const { qualifier, gapNote } = qualifiers(selected, result.status);
  const table = h('table', {}, h('caption', {}, labels.caption + '　案件別の試算（' + unit + '）' + qualifier),
    h('thead', {}, h('tr', {}, ...titles.map(t => h('th', { scope: 'col' }, t)))),
    h('tbody', {}, ...result.rows.map((row, i) => {
      const { required, remaining, surplus, projectId } = byId.get(row.id)!;
      const state = row.gap === 0 ? '充足' : row.gap < required ? '一部充足' : '未充足';
      const values = [required, row.amount, row.gap, state, surplus];
      if (labels.byProject.size) values.push(labels.byProject.get(projectId)!);
      if (used) values.splice(1, 0, remaining);
      const next = plan.outlook?.rows[i];
      if (plan.outlook) values.push(next?.amount ?? '未定', next?.gap ?? '未定');
      return h('tr', {}, h('th', { scope: 'row' }, row.id), ...values.map(v => h('td', {}, String(v))));
    })));
  return h('div', {},
    h('p', {}, `配分候補 ${quantityText(total, unit)}`),
    summary,
    h('p', {}, '試算では在庫の取り分けや案件への割り当ては記録されません。'),
    basis && h('p', {}, basis),
    ...result.rows.flatMap((row, i) => requestLines(row, unit, qualifier, plan.outlook?.rows[i]?.amount,
      groupOf(row.id))),
    ...unallocated,
    h('p', {}, result.status, result.knownGap === null ? '　全体の過不足は不明です。' : result.gap === null
      ? `　既知分だけの不足 ${result.knownGap}${unit}${gapNote}。全体の過不足は不明です。`
      : `　残る不足 ${result.gap}${unit}　未配分残 ${result.left}${unit}`),
    comparison(plan, unit),
    h('div', { class: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': '案件別の試算（左右キーで横スクロール）' }, table),
    unitView(result.rows, unit, qualifier, groupOf));
}

function pickedText(ledger: Ledger, unit: string, { id, amount }: { id: string; amount?: number }) {
  const q = ledger.lots[id]!.quantity;
  const count = unknownPartCount(q);
  const parts = [];
  if (amount !== undefined && q.kind !== 'unknown' && q.numeric) {
    parts.push(amount === 0 && q.numeric.value > 0 ? '0' + unit
      : amountText(amount, unit, q.numeric.approximate, q.numeric.unconfirmed !== 'none'));
  }
  if (count) parts.push('数量不明' + count + '件');
  return id + ' ' + parts.join(' ＋ ');
}

function sourceLimit(q: Quantity, unit: string) {
  if (q.kind !== 'partlyUnknown' || !q.numeric) return '';
  const {value, approximate, unconfirmed} = q.numeric;
  return '既知分' + amountText(value, unit, approximate, unconfirmed !== 'none', value ? 'まで' : '');
}

function stockControls(ledger: Ledger, supply: Supply, target: Target) {
  const step = quantityStepOf(ledger.masters, target.item, target.unit);
  const choices = h('fieldset', {}, h('legend', {}, '今回使える共通在庫'));
  const excluded = h('ul');
  const output = h('div', { 'aria-live': 'polite' });
  // 次便の有無で列数が変わるため、比較中の横位置をそれぞれの表に戻す。
  const tableOffsets = { current: 0, planned: 0 };
  let view: keyof typeof tableOffsets = 'current';
  const selected = new Map<string, HTMLInputElement>();
  const options = conditions(ledger, supply, target, step);
  const limits = new Map<string, number>();
  options.panel.oninput = calculate;
  function calculate() {
    tableOffsets[view] = output.querySelector('.table-scroll')?.scrollLeft ?? tableOffsets[view];
    for (const root of [choices, options.panel]) {
      root.querySelectorAll('[data-trial-error]').forEach(el => el.remove());
      root.querySelectorAll('[aria-invalid]').forEach(el => {
        el.removeAttribute('aria-invalid');
        el.removeAttribute('aria-describedby');
      });
    }
    try {
      const picks = [...selected].map(([id, input]) => {
        if (input.disabled) return {id};
        if (!input.value.trim()) invalid(input, id + ' の配分元数量を入力するか、選択を外すと試算できます');
        const amount = quantity(input, step);
        if (amount > limits.get(id)!) invalid(input, id + ' の上限は ' + limits.get(id) + target.unit + ' です');
        return {id,amount};
      });
      const detail = picks.map(p => pickedText(ledger, target.unit, p)).join('、');
      const { groupNumbers, ...conditions } = options.read();
      const selection = { ...target, picks, ...conditions };
      const plan = prepareForecast(ledger, supply, selection);
      output.replaceChildren(h('p', {}, '試算用の割り当て待ち　', detail || '選択なし'),
        resultView(plan, target.unit, selection.incoming, groupNumbers));
      const table = output.querySelector('.table-scroll');
      view = selection.incoming ? 'planned' : 'current';
      if (table) table.scrollLeft = tableOffsets[view];
    } catch (error) {
      if (choices.querySelector('[data-trial-error]') || options.panel.querySelector('[data-trial-error]')) {
        output.replaceChildren();
        return;
      }
      output.replaceChildren(h('p', {}, error instanceof Error ? error.message : '数量を確認してください'));
    }
  }
  const stock = stockForForecast(ledger, target);
  for (const { lot, available, reasons } of stock) {
    const name = [lot.id, refOf(ledger.masters.locations, lot.location), quantityText(lot.quantity, lot.unit)].join('　');
    if (reasons.length) {
      excluded.append(h('li', {}, name, '　', reasons.join('・')));
      continue;
    }
    const check = h('input', { type: 'checkbox' });
    const limit = sourceLimit(lot.quantity, target.unit);
    const amount = h('input', { inputmode: step === 1 ? 'numeric' : 'decimal', 'aria-label': lot.id + ' の配分元数量（' + target.unit + '）' + limit });
    const control = limit ? field(limit, amount) : amount;
    control.hidden = true;
    amount.readOnly = available === 0;
    amount.disabled = available === null;
    if (available !== null) limits.set(lot.id, available);
    check.onchange = () => {
      control.hidden = !check.checked || amount.disabled;
      amount.value = available === null ? '' : String(available);
      if (check.checked) selected.set(lot.id, amount);
      else selected.delete(lot.id);
      calculate();
    };
    amount.oninput = calculate;
    choices.append(h('div', {}, h('label', {}, check, name), control));
  }
  if (stock.length === excluded.childElementCount) {
    choices.append('選択できる共通在庫はありません');
    const reasons = new Set(stock.flatMap(row => row.reasons));
    if (reasons.size) choices.append(h('p', {}, '対象外' + stock.length + '件（' + [...reasons].join('・') + '）'));
  }
  calculate();
  return h('div', {}, choices, excluded.childElementCount ? h('details', {}, h('summary', {}, '配分対象外の現物'), excluded) : null, output, options.panel);
}

function controls(ledger: Ledger, supply: Supply, target?: Target) {
  const targets = new Map<string, Target>();
  for (const { item, unit } of Object.values(supply.needs)) targets.set(JSON.stringify([item, unit]), { item, unit });
  if (target) targets.set(JSON.stringify([target.item, target.unit]), target);
  const select = h('select', {}, h('option', { value: '' }, targets.size ? '選択してください' : '必要明細がありません'));
  const body = h('div');
  for (const [key, t] of targets) select.append(h('option', { value: key }, itemWithRef(ledger.masters, t.item), '（', t.unit, '）'));
  function show() {
    const current = targets.get(select.value);
    body.replaceChildren(...(current ? [stockControls(ledger, supply, current)] : []));
  }
  select.onchange = show;
  if (target) select.value = JSON.stringify([target.item, target.unit]);
  show();
  return { select, body: h('div', {}, field('品目・単位', select), body) };
}

export function mountForecast(root: HTMLElement) {
  const button = h('button', { type: 'button', 'aria-expanded': 'false' }, '供給を試算する');
  const warning = h('p', { role: 'status' });
  warning.hidden = true;
  const panel = h('div');
  root.append(button, warning, panel);
  let current: { ledger: Ledger; supply: Supply } | undefined;
  let origin = button as HTMLElement;
  function close() {
    panel.replaceChildren();
    button.setAttribute('aria-expanded', 'false');
    button.textContent = '供給を試算する';
  }
  function open(target?: Target, trigger: HTMLElement = button) {
    if (!current || button.disabled) return;
    origin = trigger;
    const active = panel.querySelector('select');
    if (target && active?.value === JSON.stringify([target.item, target.unit])) {
      active.focus();
      return;
    }
    const { select, body } = controls(current.ledger, current.supply, target);
    panel.replaceChildren(body);
    button.textContent = '試算を閉じる';
    button.setAttribute('aria-expanded', 'true');
    select.focus();
  }
  function dismiss() {
    close();
    (origin.isConnected ? origin : button).focus();
  }
  panel.onkeydown = e => {
    if (e.key === 'Escape' && !e.isComposing) {
      e.preventDefault();
      dismiss();
    }
  };
  button.onclick = () => panel.childElementCount ? dismiss() : open();
  function setBlocked(blocked: boolean) {
    if (button.disabled === blocked) return;
    if (blocked) close();
    button.disabled = blocked;
    warning.hidden = !blocked;
    warning.textContent = blocked ? '試算を停止しました。画面上部の保存の状態を確認してください。' : '';
    root.parentElement?.querySelectorAll<HTMLButtonElement>('[data-forecast-open]').forEach(b => { b.disabled = blocked; });
  }
  const hints = new Map<string, string | null>();
  const hint: ForecastHint = target => {
    if (!current) return null;
    const key = JSON.stringify([target.item, target.unit]);
    if (!hints.has(key)) {
      try { hints.set(key, commonStock(current.ledger, target)); }
      catch { hints.set(key, '共通在庫の数量を確認してください'); }
    }
    const text = hints.get(key);
    if (!text) return null;
    const trigger = h('button', { type: 'button', class: 'link', 'data-forecast-open': '' }, 'この品目を試算');
    trigger.disabled = button.disabled;
    trigger.onclick = () => open(target, trigger);
    return h('p', {}, text, ' ', trigger);
  };
  return { open, hint, setBlocked, update(ledger: Ledger, supply: Supply) {
    if (current?.ledger === ledger && current.supply === supply) return;
    close();
    hints.clear();
    current = { ledger, supply };
  } };
}
