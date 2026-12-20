import { practiceLedger, register } from '../../src/domain/ledger.ts';
import { emptySupply } from '../../src/domain/supply.ts';
import { saveReceiptTemplate } from '../../src/domain/receipt-template.ts';
import { generateTemplateNeeds } from '../../src/domain/template-needs.ts';

const at = '2026-10-30T09:00:00+09:00';
const meta = (eventId: string) => ({ eventId, actor: '架空担当A', occurredAt: at, recordedAt: at });

export function forecastExample(mixed = false, perSet = 1) {
  const ledger = register(practiceLedger, meta('receipt'), {
    id: 'BOX130', item: 'P', unit: '個', location: 'S1', project: { kind: 'common' },
  }, 'counted', 130);
  const supply = saveReceiptTemplate(ledger, emptySupply, meta('save'), {
    id: 'kit', name: '架空標準部品表', product: 'R', basis: 'counted',
    rows: [{ item: 'P', unit: '個', perSet, location: 'S1' }],
  });
  let state = { ledger, supply };
  for (const caseCode of ['10004', '10002', '10001', '10003']) {
    const other = mixed && caseCode === '10001';
    if (other) state.supply = saveReceiptTemplate(state.ledger, state.supply, meta('other'), {
      id: 'other', name: '別機種', product: 'R', basis: 'counted',
      rows: [{ item: 'P', unit: '個', perSet: 1, location: 'S1' }],
    });
    state = generateTemplateNeeds(state, meta('gen-' + caseCode), { templateId: other ? 'other' : 'kit', caseCode, count: 50, dueDate: '2026-11-10' });
  }
  return state;
}
