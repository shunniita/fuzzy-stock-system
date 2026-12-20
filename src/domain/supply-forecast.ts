import { subtractScalar, sumScalars, validateScalar, type Step } from './scalar.ts';

export type Portion = { id: string; amount: number };
export type Demand = { id: string; limit: number };

export function restartOf(rows: readonly { id: string; gap: number; required: number }[],
  left: number | null, reliable: boolean, missing: boolean) {
  if (missing) return { id: null, reason: '対象案件に抜けがあります' };
  if (!reliable || left === null) return { id: null, reason: '数量の根拠を確認してください' };
  const next = rows.find(row => row.gap > 0);
  if (!next) return { id: null, reason: left ? '未配分残があります' : '次の案件が未登録です' };
  // 今回の共通在庫からの配分が0でも、専用分や組付け済みの分があれば全数は不要。
  if (next.gap < next.required) return { id: null, reason: '一部充足', partial: { id: next.id, gap: next.gap } };
  return { id: next.id, reason: '未配分残が0で、この案件には配分できません' };
}

export function ordered<T extends { id: string }>(cases: readonly T[]) {
  const keys = new Set<string>();
  const rows = cases.map(row => {
    const key = row.id.replace(/^0+(?=\d)/, '');
    if (!/^\d+$/.test(key) || keys.has(key)) throw new Error('案件IDの数値順を決められません');
    keys.add(key);
    return { key, row };
  });
  return rows.sort((a, b) => a.key.length - b.key.length || (a.key < b.key ? -1 : 1));
}

export function forecast(sources: readonly Portion[], cases: readonly Demand[], step: Step) {
  return allocateInOrder(sources, ordered(cases).map(entry => entry.row), step);
}

export function allocateInOrder(sources: readonly Portion[], cases: readonly Demand[], step: Step) {
  const remaining = sources.map(({ id, amount }) => ({ id, amount: validateScalar(amount, step) }));
  if (new Set(remaining.map(p => p.id)).size !== remaining.length) throw new Error('配分元が重複しています');
  let cursor = 0;
  const rows = cases.map(row => {
    let gap = validateScalar(row.limit, step);
    const parts: Portion[] = [];
    while (gap > 0 && cursor < remaining.length) {
      const source = remaining[cursor]!;
      const amount = Math.min(gap, source.amount);
      if (amount > 0) parts.push({ id: source.id, amount });
      gap = subtractScalar(gap, amount, step);
      source.amount = subtractScalar(source.amount, amount, step);
      if (source.amount === 0) cursor++;
    }
    return { id: row.id, amount: subtractScalar(row.limit, gap, step), gap, parts };
  });
  return { status: '算出可' as const, rows, remaining, gap: sumScalars(rows.map(r => r.gap), step), left: sumScalars(remaining.map(r => r.amount), step) };
}
