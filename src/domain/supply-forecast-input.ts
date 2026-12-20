import { openIssuesOf, type Ledger, type Lot } from './ledger.ts';
import { divideScalar, subtractScalar, sumScalars, validateScalar, type Step } from './scalar.ts';
import { templateNeedInfo, templateNeedRows } from './template-needs-calculation.ts';
import { own, quantityStepOf, refOf } from './masters.ts';
import type { Numeric } from './quantity.ts';
import { shortageOf } from './shortage.ts';
import { checkDate, requestProgressOf, type Need, type Supply } from './supply.ts';
import { templateNeedContextOf } from './template-needs-context.ts';
import { allocateInOrder, ordered, restartOf } from './supply-forecast.ts';

export type Target = Pick<Lot, 'item' | 'unit'>;
type Stock = { lot: Lot; reasons: string[]; available: number | null };
const labels = { spare: '予備', defective: '不良', returnPending: '返却待ち', usabilityCheck: '使用可否未確認' };

function emptyLot({ quantity: q }: Lot) {
  return q.kind === 'known' && q.numeric.value === 0 && !q.numeric.approximate && q.numeric.unconfirmed === 'none';
}

function stockRow(lot: Lot, unresolved: boolean): Stock {
  const reasons = lot.holds.map(reason => labels[reason]);
  if (lot.project.kind === 'unassigned') reasons.push('所属不明');
  if (lot.stage.kind !== 'none') reasons.push('工程内');
  if (unresolved) reasons.push('未解決の確認事項');
  const q = lot.quantity;
  if (emptyLot(lot)) reasons.push('残数なし');
  const numeric = q.kind === 'unknown' ? null : q.numeric;
  return { lot, reasons, available: reasons.length ? null : numeric?.value ?? null };
}

export function stockForForecast(ledger: Ledger, target: Target): Stock[] {
  return Object.values(ledger.lots)
    .filter(l => l.item === target.item && l.unit === target.unit && l.mergedInto === null && l.project.kind !== 'case')
    .map(l => stockRow(l, openIssuesOf(ledger, l.id).length > 0));
}

export type Picked = { id: string; amount?: number };
export function selectedStock(stock: readonly Stock[], picks: readonly Picked[], step: Step = 1) {
  if (new Set(picks.map(p => p.id)).size !== picks.length) throw new Error('保管単位の選択が重複しています');
  const byId = new Map(stock.map(s => [s.lot.id, s]));
  return picks.flatMap(({ id, amount }) => {
    const row = byId.get(id);
    if (!row) throw new Error('対象の品目・単位の共通在庫を選んでください');
    if (row.reasons.length) throw new Error(row.reasons.join('、'));
    if (row.available === null) {
      if (amount !== undefined) throw new Error(id + ' の数量は不明です');
      return [];
    }
    const value = validateScalar(amount ?? row.available, step);
    if (value > row.available) throw new Error(id + ' の上限は ' + row.available + ' です');
    return { id, amount: value };
  });
}

function subtotal(parts: Numeric[], unknownCount: number, step: Step) {
  return {
    value: !parts.length && unknownCount ? null : sumScalars(parts.map(p => p.value), step),
    approximate: parts.some(p => p.approximate),
    unconfirmed: parts.some(p => p.unconfirmed !== 'none'),
    unknownCount,
  };
}

function evidence(id: string, approximate: boolean, unconfirmed: boolean) {
  const reasons: string[] = [];
  if (approximate) reasons.push(id + '：概算');
  if (unconfirmed) reasons.push(id + '：ラベル由来');
  return reasons;
}

function demand(ledger: Ledger, supply: Supply, need: Need, context: ReturnType<typeof templateNeedContextOf>) {
  const project = own(ledger.masters.cases, need.project.id);
  if (!project?.code) throw new Error('案件IDを確認してください');
  const id = project.code;
  if (!project.active) throw new Error(id + ' は利用停止中です');
  const { shortage, judgement, aux: { required, assembled, usable } } = shortageOf(ledger, supply, need);
  if (judgement.kind === 'undecidable') {
    const causes = { noNeed:'必要数未登録', needUnknown:'必要数不明', usedUnknown:'使用数不明',
      onHandUnknown:'専用在庫の数量不明', openIssue:'未解決の確認事項' };
    return { id, blocked: id + ' 以降は判断保留（' + judgement.reasons.map(r => causes[r]).join('、') + '）' };
  }
  if (shortage === null || required === null || assembled === null || usable === null)
    throw new Error(id + ' の必要数・使用数・専用在庫の数量を確認してください');
  const reasons = judgement.kind === 'confirm' ? evidence(id, judgement.approximate, judgement.unconfirmed) : [];
  const step = quantityStepOf(ledger.masters, need.item, need.unit);
  const remaining = Math.max(0, subtractScalar(required, assembled, step));
  const info = templateNeedInfo(ledger.masters, context, need);
  const standard = info?.origin === 'template' ? templateNeedRows(info.version.template, ledger.masters, 1)
    .find(row => row.item === need.item && row.unit === need.unit) : undefined;
  return { id, projectId: need.project.id, required, remaining, reasons, limit: shortage,
    standard: standard?.required, modified: info?.modified ?? false,
    surplus: Math.max(0, subtractScalar(usable, remaining, step)) };
}

function requestDetails(ledger: Ledger, supply: Supply, target: Target, projectId: string, step: Step) {
  const details = Object.values(supply.requests).flatMap(request => {
    if (request.project.kind !== 'case' || request.project.id !== projectId
      || request.item !== target.item || request.unit !== target.unit) return [];
    const { arrived, good, outstanding } = requestProgressOf(ledger.masters, request);
    const { id, vendor, requestedOn, reply } = request;
    return outstanding === null ? [] : [{ id, arrived, good, outstanding, vendor, requestedOn, reply }];
  });
  return { details, outstanding: sumScalars(details.map(d => d.outstanding), step) };
}

function projectRequests({ details, outstanding }: ReturnType<typeof requestDetails>, gap: number, step: Step) {
  const sum = (key: 'arrived' | 'good') => sumScalars(details.map(d => d[key]), step);
  const excess = Math.max(0, subtractScalar(outstanding, gap, step));
  return { details, arrived: sum('arrived'), good: sum('good'), outstanding, excess, overlap: excess > 0 };
}

export function forecastMembers(ledger: Ledger, supply: Supply, target: Target) {
  const { plans, versions } = templateNeedContextOf(supply);
  const members = Object.values(supply.needs).filter(n => n.item === target.item && n.unit === target.unit).map(need => {
    const plan = own(plans, need.project.id);
    const template = plan && own(versions, plan.version)?.template;
    const id = own(ledger.masters.cases, need.project.id)?.code ?? '';
    const custom = plan?.origins.some(o => o.needId === need.id && o.origin === 'custom');
    return { id, need, template, custom, projectId: need.project.id };
  });
  const labels = setLabels(members);
  return members.map(m => ({...m, setLabel: m.template && labels.get(m.template.id)}));
}

function caseList(codes: string[]) {
  try {
    return ordered(codes.map(id => ({id}))).map(entry => entry.row.id).join('・');
  } catch {
    // 案件順を手入力する場合は、入力前から同じ表示で識別できるよう登録順を保つ。
    return codes.join('・');
  }
}

function setLabels(members: {id: string; template: {id: string; name: string} | undefined}[]) {
  const sets = new Map<string,{name: string; codes: string[]}>();
  const seen = new Set<string>(), repeated = new Set<string>();
  for (const {id,template} of members) {
    if (!template) continue;
    const set = sets.get(template.id);
    if (set) {
      set.codes.push(id);
      continue;
    }
    if (seen.has(template.name)) repeated.add(template.name);
    seen.add(template.name);
    sets.set(template.id,{name:template.name,codes:[id]});
  }
  const labels = new Map<string,string>();
  for (const [key,{name,codes}] of sets) {
    const suffix = repeated.has(name) ? '（案件' + caseList(codes) + '）' : '';
    labels.set(key,name + suffix);
  }
  return labels;
}

type Member = ReturnType<typeof forecastMembers>[number];
function groupOf(members: Member[], groups: Selection['groups']) {
  if (!members.length) throw new Error('この品目・単位の必要明細がありません');
  if (!groups && members.some(m => !m.template)) throw new Error('機種未設定の案件があります');
  if (!groups && new Set(members.map(m => m.template?.id)).size > 1)
    throw new Error('複数の機種があり、配分順が未確定です');
  const pending = new Map(members.map(m => [m.projectId, m]));
  const seen = new Set<string>();
  const sequence = groups ?? [[...pending.keys()]];
  const list = sequence.map((ids, i) => {
    const rows = ids.map(id => {
      const member = pending.get(id);
      if (!member) throw new Error('案件が重複または対象外です');
      pending.delete(id);
      if (!member.id) throw new Error('案件IDを確認してください');
      return member;
    });
    const template = rows[0]?.template;
    if (!rows.length || rows.some(m => m.template?.id !== template?.id)) throw new Error('機種ごとにまとめてください');
    if (template && seen.has(template.id)) throw new Error('同じ機種を分割できません');
    if (template) seen.add(template.id);
    let sorted: Member[];
    try { sorted = ordered(rows).map(entry => entry.row); }
    catch (error) {
      if (!groups) throw error;
      sorted = rows;
    }
    return { id: template?.id, name: rows[0]?.setLabel ?? '手入力 ' + (i+1), rows: sorted };
  });
  if (pending.size) throw new Error('すべての案件を機種に割り当ててください');
  return { id: list[0]?.id, name: list.map(g => g.name).join(' → '), list };
}

// 工程中の専用分は不足数と手配対象数の扱いが異なる。先に数量不明の案件があっても全対象を確認する。
function dedicatedStock(ledger: Ledger, target: Target, members: Member[]) {
  const working = new Set<string>();
  type UnknownLot = Pick<Lot, 'id' | 'quantity' | 'holds'> & { locationLabel: string };
  const unknownByProject = new Map<string, UnknownLot[]>();
  for (const lot of Object.values(ledger.lots)) {
    if (lot.item !== target.item || lot.unit !== target.unit || lot.project.kind !== 'case') continue;
    if (lot.mergedInto !== null) continue;
    const project = lot.project.id;
    if (lot.stage.kind !== 'none') {
      if (!emptyLot(lot)) working.add(project);
    } else if (lot.quantity.kind !== 'known') {
      const entries = unknownByProject.get(project) ?? [];
      entries.push({ id: lot.id, locationLabel: refOf(ledger.masters.locations, lot.location),
        quantity: lot.quantity, holds: lot.holds });
      unknownByProject.set(project, entries);
    }
  }
  const blocks = members.filter(m => working.has(m.projectId)).map(m => m.id + ' に工程中の専用分があります');
  return { blocks, unknownByProject };
}

function orderedDemands(ledger: Ledger, supply: Supply, group: ReturnType<typeof groupOf>, target: Target) {
  const context = templateNeedContextOf(supply);
  const cases = [];
  const members = group.list.flatMap(g => g.rows);
  const { blocks, unknownByProject } = dedicatedStock(ledger, target, members);
  const holdAll = blocks.length > 0;
  for (const member of members) {
    const row = demand(ledger, supply, member.need, context);
    if (row.blocked !== undefined) {
      blocks.push(row.blocked);
      break;
    }
    cases.push(row);
  }
  return { members, cases: holdAll ? [] : cases, stop: blocks.join('、'), unknownByProject };
}

export function unknownPartCount(q: Lot['quantity']) {
  if (q.kind === 'partlyUnknown') return q.unknownParts.length;
  return q.kind === 'unknown' ? 1 : 0;
}

function stockEvidence(stock: readonly Stock[], picks: readonly Picked[], sources: ReturnType<typeof selectedStock>, step: Step) {
  const chosen = new Set(picks.map(p => p.id));
  const amounts = new Map(sources.map(p => [p.id, p.amount]));
  const selected: Numeric[] = [], outside: Numeric[] = [];
  const reasons: string[] = [];
  let unknown = 0, omitted = 0;
  for (const { lot, reasons: excluded } of stock) {
    if (excluded.length) continue;
    const { id, quantity: q } = lot;
    const included = chosen.has(id);
    const count = unknownPartCount(q);
    if (count) {
      if (included) { unknown += count; reasons.push(id + '：数量不明'); }
      else omitted += count;
    }
    if (q.kind === 'unknown' || !q.numeric) continue;
    const value = amounts.get(id) ?? 0;
    if (included && (value > 0 || q.numeric.value === 0)) {
      selected.push({ ...q.numeric, value });
      reasons.push(...evidence(id, q.numeric.approximate, q.numeric.unconfirmed !== 'none'));
    }
    if (!included || value < q.numeric.value)
      outside.push({ ...q.numeric, value: subtractScalar(q.numeric.value, value, step) });
  }
  const totals = { selected: subtotal(selected, unknown, step), outside: subtotal(outside, omitted, step) };
  return { reasons, unknown: unknown > 0, totals };
}

export type Incoming = { date: string | null; amount: number | null; usable: number | null };
export type Selection = Target & {
  picks: readonly Picked[];
  incoming?: Incoming;
  perUnit?: ReadonlyMap<string, number>;
  original?: readonly string[];
  groups?: readonly (readonly string[])[];
};

function compareRange({ members, cases }: ReturnType<typeof orderedDemands>, sources: ReturnType<typeof selectedStock>,
  step: Step, unknown: boolean, original?: readonly string[]) {
  if (!original) return { original: null, missing: false };
  const ids = new Set(original);
  if (!ids.size || ids.size !== original.length) throw new Error('元の範囲を重複なく選んでください');
  const range = members.filter(m => ids.has(m.projectId));
  if (range.length !== ids.size) return { original: null, missing: true };
  const missing = range.some((m, i) => members[i] !== m);
  const base = cases.filter(c => ids.has(c.projectId));
  const { left, gap } = unknown || base.length !== range.length
    ? { left: null, gap: null } : allocateInOrder(sources, base, step);
  return { original: { ids: range.map(m => m.id), left, gap }, missing };
}

function outlook(current: ReturnType<typeof allocateInOrder>, held: boolean, step: Step, incoming?: Incoming) {
  if (!incoming) return null;
  const { date, amount, usable } = incoming;
  if (date !== null) checkDate(date, '次便');
  if (amount !== null) validateScalar(amount, step);
  if (usable !== null) {
    validateScalar(usable, step);
    if (amount === null || usable > amount) throw new Error('次便の使用可能数は予定数量の範囲で入力してください');
  }
  if (held || (usable === null && amount !== 0)) return { ...incoming, rows: [], gap: null, left: null };
  const next = allocateInOrder([{ id: '次便', amount: usable ?? 0 }],
    current.rows.map(row => ({ id: row.id, limit: row.gap })), step);
  return { ...incoming, rows: next.rows, gap: next.gap, left: sumScalars([current.left, next.left], step) };
}

function unitCounts(amount: number, incoming: number | undefined, perUnit: number, step: Step) {
  const projected = incoming ? divideScalar(sumScalars([amount, incoming], step), perUnit, step) : null;
  return { ...divideScalar(amount, perUnit, step), projected };
}

export function prepareForecast(ledger: Ledger, supply: Supply, selection: Selection) {
  const stock = stockForForecast(ledger, selection);
  try {
    const step = quantityStepOf(ledger.masters, selection.item, selection.unit);
    const sources = selectedStock(stock, selection.picks, step);
    const group = groupOf(forecastMembers(ledger, supply, selection), selection.groups);
    const demands = orderedDemands(ledger, supply, group, selection);
    const { cases, stop, members } = demands;
    const requestsFor = (projectId: string) => requestDetails(ledger, supply, selection, projectId, step);
    // 配分を保留した案件でも、依頼済みの数量と納期は確認できる。
    const { reasons, unknown, totals } = stockEvidence(stock, selection.picks, sources, step);
    const onlyUnknown = totals.selected.value === null;
    const pendingWithoutAllocation = members.slice(onlyUnknown ? 0 : cases.length)
      .filter(m => m.id && own(ledger.masters.cases, m.projectId)?.active)
      .map(({ id, projectId }) => ({ id, projectId, requests: requestsFor(projectId),
        unknownLots: demands.unknownByProject.get(projectId) ?? [] }));
    if (stop && !cases.length) return { kind: 'blocked' as const, stock, reason: stop, group, pendingWithoutAllocation };
    reasons.push(...cases.flatMap(c => c.reasons));
    if (stop) reasons.push(stop);
    const known = allocateInOrder(sources, cases, step);
    const held = unknown || !!stop;
    const next = outlook(known, held, step, selection.incoming);
    const projects = new Map(cases.map(c => [c.id, c]));
    const result = {
      ...known, reasons, status: held ? '判断保留' : reasons.length ? '参考値' : '算出可',
      rows: onlyUnknown ? [] : known.rows.map((row, i) => {
        const c = projects.get(row.id)!;
        const perUnit = c.standard ?? selection.perUnit?.get(c.projectId);
        const units = perUnit === undefined ? null : { perUnit, reference: c.modified,
          ...unitCounts(row.amount, next?.rows[i]?.amount, perUnit, step) };
        return { ...row, units, requests: projectRequests(requestsFor(c.projectId), row.gap, step) };
      }),
      knownGap: onlyUnknown || stop ? null : known.gap,
      gap: held ? null : known.gap, left: held ? null : known.left,
    };
    const { original, missing } = compareRange(demands, sources, step, unknown, selection.original);
    const withNeed = ({ id, gap }: { id: string; gap: number }) => ({ id, gap, required: projects.get(id)!.required });
    const restart = restartOf(result.rows.map(withNeed), result.left, !reasons.length, missing);
    const planned = next && next.left !== null ? restartOf(next.rows.map(withNeed), next.left, !reasons.length, missing) : null;
    return { kind: 'ready' as const, stock, group, cases, result, step, totals, original, restart, outlook: next, planned,
      pendingWithoutAllocation };
  } catch (error) {
    return { kind: 'blocked' as const, stock, reason: error instanceof Error ? error.message : '条件を確認してください' };
  }
}
