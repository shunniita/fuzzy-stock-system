import { describe, expect, test } from 'vitest';
import { practiceLedger, register, type Meta } from '../../src/domain/ledger.ts';
import { emptySupply, registerNeed, reviseNeed } from '../../src/domain/supply.ts';
import { saveReceiptTemplate } from '../../src/domain/receipt-template.ts';
import { editTemplateNeeds, followTemplateNeeds, generateTemplateNeeds, recalculateTemplateNeeds, templateNeedContextOf, templateNeedInfo } from '../../src/domain/template-needs.ts';
import { shortageOf } from '../../src/domain/shortage.ts';
import { readNeedRow } from '../../src/domain/need-import.ts';
import { initial, parse, serialize } from '../../src/ui/storage.ts';
import { needQuantityText } from '../../src/ui/supply-format.ts';

const meta = (eventId: string): Meta => ({ eventId, actor: '架空担当A', occurredAt: '2026-11-24T09:00:00+09:00', recordedAt: '2026-11-24T09:00:00+09:00' });
const kit = { id: 'kit', name: '架空標準セット', product: 'R', basis: 'label' as const, rows: [{ item: 'P', unit: '個', perSet: 2, location: 'S1' }] };
const generated = () => generateTemplateNeeds({ ledger: practiceLedger, supply: saveReceiptTemplate(practiceLedger, emptySupply, meta('op1'), kit) }, meta('op2'), { templateId: 'kit', caseCode: '000007', count: 10, dueDate: '2026-11-10' });
// この仕様より前の版は、セットから作った必要数を「表示の数」で記録していた。
const legacy = (state = generated()) => parse(serialize(initial(state.ledger, state.supply)).replaceAll('"derived"', '"label"'));
const reason = '架空の理由';

describe('必要数の根拠「セットから算出」', () => {
  test('1.1・4.1: 生成した必要数はセットから算出と記録して表示する', () => {
    const need = generated().supply.needs['op2-n1']!;
    expect(need.required).toEqual({ basis: 'derived', value: 20 });
    expect(needQuantityText(need.required, '個')).toBe('20個（セットから算出）');
  });

  test('2.1・2.2: 数えた在庫ならセットから算出の不足は確定し、表示の数の必要数は確かめを求める', () => {
    const state = generated();
    const ledger = register(state.ledger, meta('r1'), { id: 'L1', item: 'P', unit: '個', project: { kind: 'case', id: state.supply.needs['op2-n1']!.project.id }, location: 'S1' }, 'counted', 15);
    const key = { project: state.supply.needs['op2-n1']!.project, item: 'P', unit: '個' };
    expect(shortageOf(ledger, state.supply, key).judgement).toEqual({ kind: 'ledger' });
    const old = legacy();
    expect(shortageOf(register(old.ledger, meta('r1'), { id: 'L1', item: 'P', unit: '個', project: key.project, location: 'S1' }, 'counted', 15), old.supply, key).judgement).toMatchObject({ kind: 'confirm', unconfirmed: true });
  });

  test('1.3: 手入力・取込では選べず、必要日だけの変更では根拠を保つ', () => {
    const state = generated(), need = state.supply.needs['op2-n1']!;
    expect(() => editTemplateNeeds(state, meta('op3'), '000007', { kind: 'change', needId: need.id, required: { basis: 'derived', value: 21 }, dueDate: need.dueDate, source: need.source, revision: need.revision }, reason)).toThrow('セットから算出');
    const kept = editTemplateNeeds(state, meta('op3'), '000007', { kind: 'change', needId: need.id, required: need.required, dueDate: '2026-11-20', source: need.source, revision: need.revision }, reason);
    expect(kept.supply.needs[need.id]?.required).toEqual({ basis: 'derived', value: 20 });
    expect(() => registerNeed(emptySupply, practiceLedger.masters, meta('n1'), { project: { kind: 'case', id: 'A-001' }, item: 'P', unit: '個', required: { basis: 'derived', value: 1 }, dueDate: null, source: '架空', revision: '1' })).toThrow('セットから算出');
    const manual = registerNeed(emptySupply, practiceLedger.masters, meta('n1'), { project: { kind: 'case', id: 'A-001' }, item: 'P', unit: '個', required: { basis: 'label', value: 1 }, dueDate: null, source: '架空', revision: '1' });
    expect(() => reviseNeed(manual, practiceLedger.masters, meta('n2'), 'n1', { required: { basis: 'derived', value: 1 }, dueDate: null, source: '架空', revision: '2' })).toThrow('セットから算出');
    const row = { format: 'fuzzy-stock-need-row', version: 1, source: '架空', line: '1', revision: '1', previousRevision: null, caseCode: '000007', itemCode: 'P', unit: '個', required: { basis: 'derived', value: 1 }, dueDate: null };
    expect(() => readNeedRow(JSON.stringify(row))).toThrow('根拠');
  });

  test('1.4・5.1: 保存して読み直すと同じで、手で記録した履歴に作られたセットから算出は読まない', () => {
    const state = generated();
    expect(parse(serialize(initial(state.ledger, state.supply))).supply).toEqual(state.supply);
    const manual = registerNeed(emptySupply, practiceLedger.masters, meta('n1'), { project: { kind: 'case', id: 'A-001' }, item: 'P', unit: '個', required: { basis: 'label', value: 1 }, dueDate: null, source: '架空', revision: '1' });
    expect(() => parse(serialize(initial(practiceLedger, manual)).replaceAll('"label"', '"derived"'))).toThrow('セットから算出');
  });

  test('3.1・3.2・5.3・5.4: 以前の表示の数の明細は手修正と扱わず、読み込みでは書き換えず、台数の変更・追従でセットから算出に変わる', () => {
    const old = legacy(), need = old.supply.needs['op2-n1']!;
    expect(need.required).toEqual({ basis: 'label', value: 20 });
    expect(templateNeedInfo(old.ledger.masters, templateNeedContextOf(old.supply), need)?.modified).toBe(false);
    const recalculated = recalculateTemplateNeeds(old, meta('op3'), '000007', 10 + 1, [], reason);
    expect(recalculated.supply.needs['op2-n1']?.required).toEqual({ basis: 'derived', value: 22 });
    const revised = { ...old, supply: saveReceiptTemplate(old.ledger, old.supply, meta('op3'), { ...kit, rows: [{ item: 'P', unit: '個', perSet: 2, location: 'S2' }] }) };
    const followed = followTemplateNeeds(revised, meta('op4'), '000007', []);
    expect(followed.supply.needs['op2-n1']?.required).toEqual({ basis: 'derived', value: 20 });
    expect(followed.supply.log.at(-1)).toMatchObject({ changes: [{ before: { required: { basis: 'label', value: 20 } }, after: { required: { basis: 'derived', value: 20 } } }] });
    expect(parse(serialize(initial(followed.ledger, followed.supply))).supply).toEqual(followed.supply);
  });

  test('1.3・5.1: 手で記録した明細の今の根拠だけをセットから算出に書き換えたデータは読まない', () => {
    const manual = registerNeed(emptySupply, practiceLedger.masters, meta('n1'), { project: { kind: 'case', id: 'A-001' }, item: 'P', unit: '個', required: { basis: 'label', value: 20 }, dueDate: null, source: '架空', revision: '1' });
    const saved = JSON.parse(serialize(initial(practiceLedger, manual)));
    expect(saved.supply.needs.n1.required.basis).toBe('label');
    saved.supply.needs.n1.required.basis = 'derived';
    expect(() => parse(JSON.stringify(saved))).toThrow('セットから算出');
  });

  test('5.4: セットも台数も変えずに、同じ版への追従で以前の表示の数の明細をセットから算出に変える', () => {
    const followed = followTemplateNeeds(legacy(), meta('op3'), '000007', []);
    expect(followed.supply.needs['op2-n1']?.required).toEqual({ basis: 'derived', value: 20 });
    expect(parse(serialize(initial(followed.ledger, followed.supply))).supply).toEqual(followed.supply);
    expect(() => followTemplateNeeds(followed, meta('op4'), '000007', [])).toThrow('適用済み');
  });

  test('3.3: 数えた根拠に直した明細は、値が標準値と同じでも手修正として守る', () => {
    const state = generated(), need = state.supply.needs['op2-n1']!;
    const manual = editTemplateNeeds(state, meta('op3'), '000007', { kind: 'change', needId: need.id, required: { basis: 'counted', value: 20 }, dueDate: need.dueDate, source: need.source, revision: need.revision }, reason);
    expect(templateNeedInfo(manual.ledger.masters, templateNeedContextOf(manual.supply), manual.supply.needs[need.id]!)?.modified).toBe(true);
    expect(recalculateTemplateNeeds(manual, meta('op4'), '000007', 11, [], reason).supply.needs[need.id]?.required).toEqual({ basis: 'counted', value: 20 });
  });
});
