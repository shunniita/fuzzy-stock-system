import { expect, test } from 'vitest';
import { forecast } from '../../src/domain/supply-forecast.ts';

const cases = ['10004', '10002', '10003', '10001'].map(id => ({ id, limit: 50 }));
test('供給試算 1.1: 130個を番号順に回し、各保管単位の数量を保存する', () => {
  for (let n = 0; n <= 400; n++) {
    const sources = [{ id: 'a', amount: Math.min(n, 21) }, { id: 'b', amount: Math.max(0, n - 21) }];
    const result = forecast(sources, cases, 1);
    expect(result.status).toBe('算出可');
    expect(result.rows.map(r => r.id)).toEqual(['10001', '10002', '10003', '10004']);
    expect(result.rows.map(r => r.amount)).toEqual([0, 50, 100, 150].map(start => Math.min(50, Math.max(0, n - start))));
    expect(result.gap).toBe(Math.max(0, 200 - n));
    expect(result.left).toBe(Math.max(0, n - 200));
    for (const source of sources) {
      const used = result.rows.flatMap(r => r.parts).filter(p => p.id === source.id).reduce((a, p) => a + p.amount, 0);
      expect(used + result.remaining.find(p => p.id === source.id)!.amount).toBe(source.amount);
    }
  }
});
test('供給試算: 長いID・先頭ゼロと数値同順位', () => {
  const run = (...ids: string[]) => forecast([], ids.map(id => ({ id, limit: 1 })), 1);
  expect(run('9007199254740993','0002','10','9007199254740992').rows.map(r => r.id))
    .toEqual(['0002','10','9007199254740992','9007199254740993']);
  expect(() => run('02','2')).toThrow(/順/);
  expect(() => run('A')).toThrow(/順/);
});
