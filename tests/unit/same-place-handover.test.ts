import { describe, expect, test } from 'vitest';
import { changeStage, isUsable, move, noStage, practiceLedger, productionOf, register, start, use, type Meta, type Process, type Project } from '../../src/domain/ledger.ts';
import { emptySupply } from '../../src/domain/supply.ts';
import { eventText } from '../../src/ui/format.ts';
import { initial, parse, serialize } from '../../src/ui/storage.ts';

const a001: Project = { kind: 'case', id: 'A-001' };
const assembly: Process = { id: 'R組立', criterion: 'inspection' };
const meta = (eventId: string, time: string): Meta => {
  const at = `2026-11-24T${time}:00+09:00`;
  return { eventId, occurredAt: at, recordedAt: at, actor: '架空担当A' };
};

const awaiting = () => register(practiceLedger, meta('r1', '09:00'), { id: 'R1', item: 'R', unit: '台', project: a001, location: 'T', stage: { kind: 'awaitingHandover', process: assembly } }, 'counted', 5);
const handed = (l = awaiting()) => changeStage(l, meta('h1', '10:00'), 'R1', 'R2', 'counted', 2, noStage);
const textOf = (l: ReturnType<typeof awaiting>, id: string) => eventText(l, l.history.find(e => e.eventId === id)!);

describe('この場所での引渡し', () => {
  test('場所を変えずに工程外へ移し、引渡済み累計に数え、材料に使える', () => {
    const l = handed();
    expect(l.lots['R2']).toMatchObject({ location: 'T', stage: { kind: 'none' } });
    expect(l.lots['R1']!.location).toBe('T');
    const p = productionOf(l, assembly.id, 'R', '台', a001);
    expect(p.handedOver.kind === 'known' && p.handedOver.numeric.value).toBe(2);
    expect(isUsable(l.lots['R2']!)).toBe(true);
    expect(() => use(l, meta('u1', '11:00'), 'R2', 'counted', 1, '本体組立')).not.toThrow();
  });

  test('移動の続かない引渡しだけ「この場所で渡した」と示す', () => {
    const here = handed();
    expect(textOf(here, 'h1')).toMatch(/^次の作業へ渡す：.*、この場所で渡した（.*T.*）/);
    const next = move(here, meta('h1-m', '10:00'), 'R2', 'N');
    expect(textOf(next, 'h1')).not.toContain('この場所で渡した');
  });

  test('同じ操作IDに「-m」が付いた別の保管単位の記録があっても、この場所で渡したと示す', () => {
    const other = register(handed(), meta('h1-m', '10:30'), { id: 'X1', item: 'R', unit: '台', project: a001, location: 'N' }, 'counted', 1);
    expect(textOf(other, 'h1')).toContain('この場所で渡した');
  });

  test('3.1・3.2: 渡した物を材料に作業を開始しても、予備組立に使った部品は減らない', () => {
    let l = register(practiceLedger, meta('p1', '08:00'), { id: 'P1', item: 'P', unit: '個', project: a001, location: 'T' }, 'counted', 10);
    l = use(l, meta('u0', '08:10'), 'P1', 'counted', 2, '予備組立');
    l = start(l, meta('s0', '08:20'), { id: 'W1', item: 'R', unit: '台', project: a001, location: 'T' }, assembly, 'counted', 2, ['u0']);
    l = changeStage(l, meta('c1', '08:30'), 'W1', 'W2', 'counted', 2, { kind: 'inspecting', process: assembly });
    l = changeStage(l, meta('c2', '08:40'), 'W2', 'W3', 'counted', 2, { kind: 'awaitingHandover', process: assembly });
    l = changeStage(l, meta('h1', '09:00'), 'W3', 'W4', 'counted', 2, noStage);
    const parts = l.lots['P1'];
    l = use(l, meta('u1', '09:10'), 'W4', 'counted', 1, '本体組立');
    l = start(l, meta('s1', '09:20'), { id: 'M1', item: 'R', unit: '台', project: a001, location: 'T' }, assembly, 'counted', 1, ['u1']);
    expect(l.lots['P1']).toEqual(parts);
    expect(l.lots['W4']!.location).toBe('T');
  });

  test('保存して読み直しても同じ台帳になる', () => {
    const snapshot = initial(handed(), emptySupply);
    expect(parse(serialize(snapshot)).ledger).toEqual(snapshot.ledger);
  });
});
