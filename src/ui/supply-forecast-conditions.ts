import type { Ledger } from '../domain/ledger.ts';
import { parseScalar, type Step } from '../domain/scalar.ts';
import { checkDate, type Supply } from '../domain/supply.ts';
import { forecastMembers, type Selection, type Target } from '../domain/supply-forecast-input.ts';
import { ordered } from '../domain/supply-forecast.ts';
import { field, h } from './dom.ts';

type Member = ReturnType<typeof forecastMembers>[number];

let errorSequence = 0;

export function invalid(input: HTMLInputElement, message: string, related?: HTMLInputElement): never {
  const id = 'forecast-error-' + ++errorSequence;
  for (const field of related ? [input,related] : [input]) {
    field.setAttribute('aria-invalid','true');
    field.setAttribute('aria-describedby',id);
  }
  const anchor = related?.matches(':focus') ? related : input;
  (anchor.closest('label') ?? anchor).after(h('span', {id,role:'alert','data-trial-error':''}, message));
  throw new Error(message);
}

export function quantity(input: HTMLInputElement, step: Step) {
  try { return parseScalar(input.value, step); }
  catch (error) { return invalid(input, error instanceof Error ? error.message : '数量を確認してください'); }
}

function positive(input: HTMLInputElement, step: Step = 1) {
  const value = quantity(input, step);
  return value || invalid(input, '正の値を入力してください');
}

function numeric(step: Step = 1) {
  return h('input', {inputmode:step === 1 ? 'numeric' : 'decimal', autocomplete:'off', size:'8'});
}

function shipment(step: Step, unit: string) {
  const date = h('input', {placeholder:'YYYY-MM-DD',size:'12'});
  const amount = numeric(step), usable = numeric(step);
  const toggle = h('summary', {}, '次便を試す');
  const status = h('span', {id:'forecast-shipment-status',role:'status'});
  const panel = h('details', {}, toggle, field('次便の予定日',date),
    field('予定数量（' + unit + '）',amount), field('使用可能と仮定する数（' + unit + '）',usable));
  function updateStatus() {
    const excluded = !panel.open && [date,amount,usable].some(input => input.value !== '');
    status.textContent = excluded ? '入力した次便は試算から除外中' : '';
    if (excluded) toggle.setAttribute('aria-describedby',status.id);
    else toggle.removeAttribute('aria-describedby');
  }
  function read() {
    if (!panel.open) return undefined;
    if (date.value) {
      try { checkDate(date.value,'次便'); }
      catch { return invalid(date,'実在する日付をYYYY-MM-DDで入力してください'); }
    }
    const total = amount.value ? quantity(amount,step) : null;
    const available = usable.value ? quantity(usable,step) : null;
    if (available !== null && total === null)
      return invalid(amount,'予定数量を入力するか、未定の場合は使用可能数も空欄にしてください',usable);
    if (available !== null && total !== null && available > total)
      return invalid(usable,'使用可能数は予定数量の範囲で入力してください',amount);
    return {date:date.value || null,amount:total,usable:available};
  }
  return {panel,status,updateStatus,read};
}

function priorityHeading(hasSets: boolean, manual: boolean) {
  const targets = [hasSets && 'セット',manual && '手入力案件'].filter(Boolean);
  const title = targets.join('と') + 'の優先順（小さい番号から配分）';
  const heading: HTMLElement[] = [h('legend',{},title)];
  if (manual) heading.push(h('p',{},'手入力の案件同士は、同じ機種なら同じ番号を使います。'
    + (hasSets ? 'セットとは別の番号を指定してください。' : '')));
  return heading;
}

function orderNumber(label: string) {
  const input = numeric();
  let edited = false;
  input.oninput = () => { edited = true; };
  function read() {
    if (input.value) return positive(input);
    const message = label + 'を指定してください';
    if (edited) return invalid(input,message);
    throw new Error(message);
  }
  return {input,field:field(label,input),read};
}

function priorityFields(members: Member[], step: Step) {
  const panel = h('fieldset',{});
  const templates = new Map<string,ReturnType<typeof orderNumber>>();
  const rows = members.map(member => {
    const {template,id} = member;
    let priority = template && templates.get(template.id);
    if (!priority) {
      priority = orderNumber(template ? member.setLabel + ' の優先順' : id + ' の機種グループ');
      if (template) templates.set(template.id,priority);
      panel.append(priority.field);
    }
    const rank = orderNumber(id + ' の案件順'), perUnit = numeric(step);
    rank.field.hidden = true;
    panel.append(rank.field);
    if (!template || member.custom || !template.rows.some(r => r.item === member.need.item && r.unit === member.need.unit))
      panel.append(field(id + ' の1台当たり',perUnit));
    return {member, priority, rank, perUnit};
  });
  const manual = members.some(m => !m.template);
  const multiple = manual || templates.size > 1;
  if (multiple) panel.prepend(...priorityHeading(templates.size > 0,manual));
  if (!multiple) for (const priority of templates.values()) {
    priority.input.value = '1';
    priority.field.hidden = true;
  }
  function read() {
    const groups = new Map<number,typeof rows>();
    const perUnit = new Map<string,number>();
    for (const row of rows) {
      const key = row.priority.read();
      const group = groups.get(key) ?? [];
      if (group.length && group[0]!.member.template?.id !== row.member.template?.id)
        invalid(row.priority.input,'優先順が重複しています。番号「' + key + '」をどちらか一方で変更してください',group[0]!.priority.input);
      group.push(row);
      groups.set(key,group);
      if (row.perUnit.value) perUnit.set(row.member.projectId,positive(row.perUnit,step));
    }
    const groupNumbers = [...groups.keys()].sort((a,b) => a-b);
    const sorted = groupNumbers.map(number => groups.get(number)!);
    const sequences = sorted.map(group => {
      try { return ordered(group.map(r => r.member)).map(r => r.row.projectId); }
      catch { return null; }
    });
    sorted.forEach((group,i) => group.forEach(row => { row.rank.field.hidden = sequences[i] !== null; }));
    const ids = sorted.map((group,i) => {
      if (sequences[i]) return sequences[i];
      const byRank = new Map<number,typeof group[number]>();
      for (const row of group) {
        const rank = row.rank.read();
        const previous = byRank.get(rank);
        if (previous) invalid(row.rank.input,'案件順が重複しています。番号「' + rank + '」をどちらか一方で変更してください',previous.rank.input);
        byRank.set(rank,row);
      }
      return [...byRank].sort(([a],[b]) => a-b).map(([,row]) => row.member.projectId);
    });
    return {groups:ids,perUnit,groupNumbers};
  }
  if (!multiple) {
    const legend = h('legend',{},'1台当たりの必要数');
    panel.prepend(legend);
    try { ordered(members); panel.hidden = !rows.some(r => panel.contains(r.perUnit)); }
    catch { legend.textContent = '案件順'; }
  }
  return {panel,read};
}

export function conditions(ledger: Ledger, supply: Supply, target: Target, step: Step) {
  const members = forecastMembers(ledger,supply,target);
  const priority = priorityFields(members,step);
  const next = shipment(step,target.unit);
  const count = numeric();
  const panel = h('div',{},priority.panel,field('元の範囲の案件数（現在の配分順の先頭から）',count),next.panel,next.status);
  next.panel.ontoggle = () => {
    next.updateStatus();
    panel.dispatchEvent(new Event('input'));
  };
  function read(): Omit<Selection,'item'|'unit'|'picks'> & {groupNumbers: number[]} {
    const { groups,perUnit,groupNumbers } = priority.read();
    const size = count.value ? positive(count) : undefined;
    if (size !== undefined && size > members.length) invalid(count,'案件数の上限は ' + members.length + ' です');
    const original = size === undefined ? undefined : groups.flat().slice(0,size);
    const incoming = next.read();
    return {groups,perUnit,groupNumbers,...(original && {original}),...(incoming && {incoming})};
  }
  return {panel,read};
}
