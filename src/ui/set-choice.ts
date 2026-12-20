import type { Ledger } from '../domain/ledger.ts';
import type { ReceiptTemplate } from '../domain/receipt-template.ts';
import type { Supply } from '../domain/supply.ts';
import { itemRef } from './format.ts';

function groupBy<K>(templates: ReceiptTemplate[], keyOf: (t: ReceiptTemplate) => K) {
  const groups = new Map<K,ReceiptTemplate[]>();
  for (const t of templates) {
    const key = keyOf(t);
    const group = groups.get(key) ?? [];
    group.push(t);
    groups.set(key,group);
  }
  return groups;
}

// 同じ行数のセット同士で、品目と数量の組み合わせが最も多く分かれる行を使う。
function distinguishingRows(ledger: Ledger, templates: ReceiptTemplate[], count: number) {
  let best = new Map<string,ReceiptTemplate[]>();
  for (let i = 0; i < count && best.size < templates.length; i++) {
    const groups = groupBy(templates,t => {
      const row = t.rows[i]!;
      return itemRef(ledger.masters,row.item) + ' ' + row.perSet + row.unit;
    });
    if (groups.size > best.size) best = groups;
  }
  return best;
}

// 一覧と各操作で同じ候補名を使う。絞り込みで番号を振り直さない。
export function setChoiceNames(ledger: Ledger, supply: Supply) {
  const labels = new Map<string,string>();
  for (const [name,templates] of groupBy(Object.values(supply.receiptTemplates),t => t.name)) {
    if (templates.length === 1) continue;
    for (const [count,sets] of groupBy(templates,t => t.rows.length)) {
      const more = count > 1 ? 'ほか' + (count - 1) + '行' : '';
      for (const [row,matches] of distinguishingRows(ledger,sets,count)) {
        const label = name + '（' + row + more + '）';
        matches.forEach((t,i) => labels.set(t.id, matches.length === 1 ? label : label + ' #' + (i + 1)));
      }
    }
  }
  return (template: ReceiptTemplate) => labels.get(template.id) ?? template.name;
}
