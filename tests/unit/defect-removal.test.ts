import { describe, expect, test } from 'vitest';
import { fixedMasters } from '../../src/domain/masters.ts';
import { assemblyOf, assignProject, beginRework, changeStage, handOver, move, practiceLedger as practiceBase, recordDefectRemoval, recordReworkPart, register, start, use, voidRecord, type DefectRemovalRequest, type Ledger, type Meta, type Process, type Project } from '../../src/domain/ledger.ts';
import { emptySupply, recordRequest, registerNeed, type Supply } from '../../src/domain/supply.ts';
import { requestSummaryOf, shortageOf, type GroupKey } from '../../src/domain/shortage.ts';
import { initial, parse, serialize } from '../../src/ui/storage.ts';
import { eventText } from '../../src/ui/format.ts';
import { shortageLinesText } from '../../src/ui/supply-format.ts';
import { viewSheetsOf } from '../../src/ui/viewsheets.ts';
import { withProcesses } from './process-fixture.ts';

const practiceLedger = withProcesses(practiceBase, { id: '架空組立', criterion: 'workEnd' });
const process = { id: '架空組立', criterion: 'workEnd' } satisfies Process;
const b001: Project & { kind: 'case' } = { kind: 'case', id: 'B-001' };
const key: GroupKey = { project: b001, item: 'P', unit: '個' };
const meta = (eventId: string, hour = 9): Meta => {
  const at = `2026-11-24T${String(hour).padStart(2, '0')}:00:00+09:00`;
  return { eventId, occurredAt: at, recordedAt: at, actor: '架空担当A' };
};
const need = (value = 4): Supply =>
  registerNeed(emptySupply, fixedMasters, meta('n1', 7), { project: b001, item: 'P', unit: '個', required: { basis: 'counted', value }, dueDate: null, source: '架空の部品表', revision: '初版' });
const removal = (patch: Partial<DefectRemovalRequest> = {}): DefectRemovalRequest => ({ ...key, value: 1, reason: '組付け後の不良', kept: null, ...patch });
// 必要4個の案件に4個受け入れて4個とも組み付けた。
const assembled4 = (): Ledger => use(register(practiceLedger, meta('r1', 8), { id: 'L1', ...key, location: 'S1' }, 'counted', 4), meta('u1', 9), 'L1', 'counted', 4, '組立');
const removed1 = (kept: DefectRemovalRequest['kept'] = null) => recordDefectRemoval(assembled4(), meta('x1', 10), removal({ kept }));
// 交換品を1個受け入れて使う。
const replaced = (l: Ledger) => use(register(l, meta('r2', 11), { id: 'L2', ...key, location: 'S1' }, 'counted', 1), meta('u2', 12), 'L2', 'counted', 1, '不良交換');

describe('要件1・2 取り外しの記録', () => {
  test('1.1・3.2・3.3: 4個使って1個外すと正常に組み付いている数3・不足1、交換品を使うと延べ5・取り外し1・正常4・不足0', () => {
    expect(assemblyOf(assembled4(), key)).toMatchObject({ recorded: 0, removed: 0, assembled: 4 });
    const l = removed1();
    expect(assemblyOf(l, key)).toMatchObject({ recorded: 1, assembled: 3 });
    expect(shortageOf(l, need(), key)).toMatchObject({ shortage: 1, aux: { required: 4, used: 4, removed: 1, assembled: 3, usable: 0 } });
    const r = replaced(l);
    expect(shortageOf(r, need(), key)).toMatchObject({ shortage: 0, aux: { used: 5, removed: 1, assembled: 4 } });
  });

  test('2.1: 手元に置くと、不良として取り分けた数えた1個の保管単位ができ、手元の総数は増え、使用可能は増えない', () => {
    const l = removed1({ lotId: 'D1', location: 'S2' });
    expect(l.lots['D1']).toMatchObject({ item: 'P', unit: '個', project: b001, location: 'S2', holds: ['defective'], stage: { kind: 'none' }, lastCount: { value: 1, eventId: 'x1' }, splitFrom: null, mergedInto: null });
    expect(l.lots['D1']?.quantity).toMatchObject({ kind: 'known', numeric: { value: 1, approximate: false, unconfirmed: 'none' } });
    expect(shortageOf(l, need(), key)).toMatchObject({ shortage: 1, aux: { onHand: 1, usable: 0 } });
    expect(l.history.at(-1)).toMatchObject({ kind: 'removeDefect', project: b001, item: 'P', unit: '個', value: 1, keptLotId: 'D1' });
  });

  test('2.2: 手元に置かないと保管単位はできない', () => {
    const before = assembled4(), l = removed1();
    expect(Object.keys(l.lots)).toEqual(Object.keys(before.lots));
    expect(l.history.at(-1)).toMatchObject({ kind: 'removeDefect', keptLotId: null, changes: [] });
  });

  test('1.3〜1.5・2.3: 根拠のない取り外しは拒否し、台帳を変えない', () => {
    const l = assembled4(), before = JSON.stringify(l);
    const run = (ledger: Ledger, patch: Partial<DefectRemovalRequest>) => () => recordDefectRemoval(ledger, meta('x1', 10), removal(patch));
    expect(run(l, { value: 5 })).toThrow(/正常に組み付いている数 4個/);
    expect(run(recordDefectRemoval(l, meta('x0', 10), removal({ value: 3 })), { value: 2 })).toThrow(/正常に組み付いている数 1個/);
    expect(run(l, { value: 0 })).toThrow();
    expect(run(l, { value: -1 })).toThrow();
    expect(run(l, { value: 0.5 })).toThrow();
    expect(run(l, { reason: ' ' })).toThrow(/理由/);
    expect(run(l, { kept: { lotId: 'D1', location: '' } })).toThrow();
    expect(run(l, { kept: { lotId: 'L1', location: 'S2' } })).toThrow(/使用済み/);
    expect(run(l, { project: { kind: 'case', id: 'A-001' } })).toThrow(/正常に組み付いている数 0個/);
    const base = register(practiceLedger, meta('r9', 8), { id: 'L9', ...key, location: 'S1' }, 'counted', 10);
    expect(run(use(base, meta('u9', 9), 'L9', 'unknown', null, '組立'), {})).toThrow(/求められない/);
    expect(run(use(base, meta('u9', 9), 'L9', 'approximate', 4, '組立'), {})).toThrow(/求められない/);
    expect(JSON.stringify(l)).toBe(before);
  });

  test('3.5: 取り外しは申告・依頼を作らない（台帳だけを変える）', () => {
    const supply = need();
    expect(requestSummaryOf(removed1(), supply, key)).toMatchObject({ effectiveShortage: 1, ordered: 0, toOrder: 1 });
  });
});

describe('要件3 不足と手配', () => {
  test('3.4: 手配対象数と不要かもしれない依頼が、正常に組み付いている数で決まる', () => {
    let supply = need();
    supply = recordRequest(supply, fixedMasters, meta('q1', 10), { ...key, quantity: 1, vendor: '架空の手配先', requestedOn: '2026-11-24', reply: { kind: 'none' } });
    expect(requestSummaryOf(assembled4(), supply, key)).toMatchObject({ effectiveShortage: 0, outstanding: 1, toOrder: 0, possiblyUnneeded: [expect.any(String)] });
    expect(requestSummaryOf(removed1(), supply, key)).toMatchObject({ effectiveShortage: 1, outstanding: 1, toOrder: 0, possiblyUnneeded: [] });
  });

  test('3.6: 手直しで2個交換して廃棄2個を記録すると、元の現物の案件の不足が2個増える', () => {
    let l = register(practiceLedger, meta('parts', 8), { id: 'parts', ...key, location: 'S1' }, 'counted', 20);
    l = use(l, meta('original-use', 9), 'parts', 'counted', 20, '初回組立');
    l = start(l, meta('start', 10), { id: 'working', item: 'R', unit: '台', project: b001, location: 'T' }, process, 'counted', 20, ['original-use']);
    l = changeStage(l, meta('complete', 11), 'working', 'finished', 'counted', 20, { kind: 'awaitingHandover', process });
    l = beginRework(l, meta('rework', 12), 'finished', 'repair', 'counted', 2, '架空のやり直し・修理');
    const supply = need(20);
    expect(shortageOf(l, supply, key)).toMatchObject({ shortage: 0, aux: { used: 20, removed: 0, assembled: 20 } });
    l = recordReworkPart(l, meta('discard', 13), { action: 'discard', reworkId: 'rework', subjectLotId: 'repair', item: 'P', unit: '個', value: 2, reason: '外した2個を廃棄' });
    expect(assemblyOf(l, key)).toMatchObject({ recorded: 0, removed: 2, assembled: 18 });
    expect(shortageOf(l, supply, key)).toMatchObject({ shortage: 2, aux: { used: 20, removed: 2, assembled: 18 } });
    l = register(l, meta('parts2', 14), { id: 'parts2', ...key, location: 'S1' }, 'counted', 2);
    l = recordReworkPart(l, meta('replace', 15), { action: 'replace', reworkId: 'rework', subjectLotId: 'repair', lotId: 'parts2', value: 2, reason: '交換2個' });
    expect(shortageOf(l, supply, key)).toMatchObject({ shortage: 0, aux: { used: 22, removed: 2, assembled: 20 } });
  });

  test('3.6: 手直しの回収も取り外した不良に数え、使用のない群では正常に組み付いている数は0で止まる', () => {
    // 途中から始めた台帳：完成品だけを登録し、部品の使用は記録していない（RUN-02）。
    let l = register(practiceLedger, meta('finished', 8), { id: 'finished', item: 'R', unit: '台', project: b001, location: 'T', stage: { kind: 'awaitingHandover', process } }, 'counted', 20);
    l = beginRework(l, meta('rework', 12), 'finished', 'repair', 'counted', 1, '架空のやり直し・修理');
    l = recordReworkPart(l, meta('recover', 13), { action: 'recover', reworkId: 'rework', subjectLotId: 'repair', lotId: 'back', item: 'P', unit: '個', location: 'S1', value: 3, reason: '外して回収' });
    expect(assemblyOf(l, key)).toMatchObject({ recorded: 0, removed: 3, assembled: 0 });
    expect(shortageOf(l, need(), key)).toMatchObject({ aux: { used: 0, removed: 3, assembled: 0 } });
  });

  test('4.2: 数が不明の使用を足しても、正常に組み付いている数は分かっている分から取り外しを引く', () => {
    const l = use(register(removed1(), meta('r3', 11), { id: 'L3', ...key, location: 'S1' }, 'counted', 2), meta('u3', 12), 'L3', 'unknown', null, '組立');
    expect(shortageOf(l, need(), key).aux).toMatchObject({ used: 4, removed: 1, assembled: 3 });
  });

  test('7.3: 旧版で受け付けた手直しの廃棄の合計が数量の上限を超えても読み込め、正常に組み付いている数は0', () => {
    let l = register(practiceLedger, meta('finished', 8), { id: 'finished', item: 'R', unit: '台', project: b001, location: 'T', stage: { kind: 'awaitingHandover', process } }, 'counted', 20);
    l = beginRework(l, meta('rework', 9), 'finished', 'repair', 'counted', 1, '架空のやり直し・修理');
    l = recordReworkPart(l, meta('d1', 10), { action: 'discard', reworkId: 'rework', subjectLotId: 'repair', item: 'P', unit: '個', value: Number.MAX_SAFE_INTEGER, reason: '廃棄' });
    l = recordReworkPart(l, meta('d2', 11), { action: 'discard', reworkId: 'rework', subjectLotId: 'repair', item: 'P', unit: '個', value: 1, reason: '廃棄' });
    expect(assemblyOf(l, key)).toMatchObject({ removed: null, assembled: 0 });
    const s = initial(l, need());
    expect(parse(serialize(s)).ledger).toEqual(s.ledger);
  });

  test('7.4: 取り外しのない記録の不足は今と同じ', () => {
    expect(shortageOf(assembled4(), need(), key)).toMatchObject({ shortage: 0, aux: { used: 4, removed: 0, assembled: 4 } });
  });
});

describe('要件5 取消', () => {
  test('5.1: 取り外しを取り消すと不足が戻り、手元に置いた保管単位は0になる', () => {
    const l = voidRecord(removed1({ lotId: 'D1', location: 'S2' }), meta('v1', 11), 'x1', '記録の誤り');
    expect(shortageOf(l, need(), key)).toMatchObject({ shortage: 0, aux: { removed: 0, assembled: 4, onHand: 0 } });
    expect(l.lots['D1']?.quantity).toMatchObject({ kind: 'known', numeric: { value: 0 } });
    expect(l.lots['D1']?.holds).toEqual(['defective']);
    expect(() => voidRecord(l, meta('v2', 12), 'x1', '二度目')).toThrow(/取消済み/);
  });

  test('5.1: 手元に置かない取り外しも取り消せる', () => {
    const l = voidRecord(removed1(), meta('v1', 11), 'x1', '記録の誤り');
    expect(assemblyOf(l, key)).toMatchObject({ recorded: 0, assembled: 4 });
  });

  test('5.2: 手元に置いた保管単位に後の記録があると、取り外しの取消を拒否する', () => {
    const l = move(removed1({ lotId: 'D1', location: 'S2' }), meta('m1', 11), 'D1', 'S1');
    expect(() => voidRecord(l, meta('v1', 12), 'x1', '記録の誤り')).toThrow(/先に/);
    const out = handOver(removed1({ lotId: 'D1', location: 'S2' }), meta('h1', 11), 'D1', 'counted', 1, '返送');
    expect(() => voidRecord(out, meta('v1', 12), 'x1', '記録の誤り')).toThrow(/先に/);
    const back = voidRecord(out, meta('v1', 12), 'h1', '記録の誤り');
    expect(voidRecord(back, meta('v2', 13), 'x1', '記録の誤り').lots['D1']?.quantity).toMatchObject({ kind: 'known', numeric: { value: 0 } });
  });

  test('5.3: 取り外しの合計が使用を超える使用の取消を拒否し、取り外しの取消の後なら取り消せる', () => {
    const l = removed1();
    expect(() => voidRecord(l, meta('v1', 11), 'u1', '記録の誤り')).toThrow(/先に取り外し/);
    const r = replaced(l);
    expect(voidRecord(r, meta('v1', 13), 'u2', '記録の誤り').history.at(-1)).toMatchObject({ kind: 'void', targetEventId: 'u2' });
    const cleared = voidRecord(l, meta('v1', 11), 'x1', '記録の誤り');
    expect(voidRecord(cleared, meta('v2', 12), 'u1', '記録の誤り').history.at(-1)).toMatchObject({ kind: 'void', targetEventId: 'u1' });
  });
});

describe('7.2 所属不明の結び付け', () => {
  test('取り外しを記録した所属不明の保管単位を案件へ結び付けると、取り外しが使用を超えるので拒否し、取り消した後なら結び付けられる', () => {
    const unassigned: Project = { kind: 'unassigned' };
    let l = register(practiceLedger, meta('r1', 8), { id: 'L1', item: 'P', unit: '個', project: unassigned, location: 'S1' }, 'counted', 10);
    l = use(l, meta('u1', 9), 'L1', 'counted', 4, '組立');
    l = recordDefectRemoval(l, meta('x1', 10), { project: unassigned, item: 'P', unit: '個', value: 2, reason: '不良', kept: null });
    expect(() => assignProject(l, meta('a1', 11), 'L1', b001, '所属が分かった')).toThrow(/先に取り外しを取り消す/);
    const cleared = assignProject(voidRecord(l, meta('v1', 11), 'x1', '記録の誤り'), meta('a1', 12), 'L1', b001, '所属が分かった');
    expect(parse(serialize(initial(cleared, need()))).ledger).toEqual(cleared);
  });
});

describe('要件4・7 表示と保存', () => {
  test('4.3: 履歴に案件・品目・外した数・理由・行き先を文で示す', () => {
    const kept = removed1({ lotId: 'D1', location: 'S2' });
    expect(eventText(kept, kept.history.at(-1)!)).toMatch(/取り外した不良.*B-001.*P.*1個.*D1.*S2.*組付け後の不良/);
    const gone = removed1();
    expect(eventText(gone, gone.history.at(-1)!)).toMatch(/手元に置いていない/);
  });

  test('4.4: 閲覧用出力の履歴に取り外しの行がある', () => {
    const l = removed1();
    const rows = viewSheetsOf({ ledger: l, supply: need() }, meta('export', 13).recordedAt).flatMap(s => s.rows);
    expect(rows.some(r => r[0] === 'x1' && r[1] === '取り外した不良' && r.some(c => c.includes('手元に置いていない')))).toBe(true);
    const voided = viewSheetsOf({ ledger: voidRecord(l, meta('v1', 11), 'x1', '記録の誤り'), supply: need() }, meta('export', 13).recordedAt).flatMap(s => s.rows);
    expect(voided.find(r => r[0] === 'v1')?.some(c => c.startsWith('操作x1') && !c.includes('保管単位'))).toBe(true);
  });

  test('4.1・4.2: 取り外しがある群だけ、使用（延べ）・取り外した不良・正常に組み付いている数を分けて示す', () => {
    expect(shortageLinesText(shortageOf(removed1(), need(), key), '個')[0]).toContain('使用（延べ） 4個／取り外した不良 1個／正常に組み付いている 3個');
    expect(shortageLinesText(shortageOf(assembled4(), need(), key), '個')[0]).toContain('使用済み 4個');
  });

  test('7.1: 取り外しを含む写しを保存して読み込み直すと同じ台帳になる', () => {
    let l = voidRecord(removed1({ lotId: 'D1', location: 'S2' }), meta('v1', 11), 'x1', '記録の誤り');
    l = recordDefectRemoval(l, meta('x2', 12), removal({ kept: { lotId: 'D2', location: 'S2' } }));
    l = recordDefectRemoval(l, meta('x3', 13), removal());
    const s = initial(l, need());
    expect(parse(serialize(s)).ledger).toEqual(s.ledger);
  });

  test('7.2: 取り外しの合計が使用を超える写し、保管単位が記録と食い違う・ない写しは読み込まない', () => {
    const s = initial(removed1({ lotId: 'D1', location: 'S2' }), need());
    type E = (typeof s.ledger.history)[number];
    const forge = (edit: (e: E) => E) => serialize({ ...s, ledger: { ...s.ledger, history: s.ledger.history.map(e => e.kind === 'removeDefect' ? edit(e) : e) } });
    const gone = initial(removed1(), need());
    const over = serialize({ ...gone, ledger: { ...gone.ledger, history: gone.ledger.history.map(e => e.kind === 'removeDefect' ? { ...e, value: 5 } : e) } });
    expect(() => parse(over)).toThrow(/取り外しの合計 5個/);
    const { D1: _, ...lots } = s.ledger.lots;
    expect(() => parse(serialize({ ...s, ledger: { ...s.ledger, lots } }))).toThrow(/取り外し/);
    expect(() => parse(forge(e => ({ ...e, keptLotId: 'other' }) as E))).toThrow(/取り外し/);
    expect(() => parse(forge(e => ({ ...e, changes: e.changes.map(c => ({ ...c, after: { ...c.after, holds: [] } })) }) as E))).toThrow(/取り外し/);
    expect(() => parse(forge(e => ({ ...e, keptLotId: null }) as E))).toThrow(/取り外し/);
  });
});
