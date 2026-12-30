import { describe, expect, test } from 'bun:test';
import { canonical, deepFreeze } from '../engine/core/canonical.ts';
import { validateLedgers } from '../engine/core/ledgers.ts';
import { applyModifiers, computeEfficiency, efficiency, evaluateModifiers, executionPermille,
  type Modifier, type StackPolicy } from '../engine/rules/domain.ts';
import type { Frame, Notice } from '../protocol/domain.ts';
import type { Phase } from '../protocol/model.ts';

const policy: StackPolicy = { targetId: 'C', targetStat: 'yield' };
function mod(effectId: string, valuePermille: number, extra: Partial<Modifier> = {}): Modifier {
  return { sourceId: 'pack', effectId, dimension: 'soil', operation: 'add', valuePermille,
    priority: 0, declarationIndex: 0, ...extra };
}
const stack = (ms: Modifier[], base = 100) => applyModifiers(base, ms, ['soil', 'rain'], policy);

describe('STACK-001', () => {
  test('clamp dimensions after adds and explicit products; keep fractions until the signed final round', () => {
    const soil = [mod('a', 400), mod('b', 300)];
    expect(stack(soil, 1000)).toBe(1500);
    expect(stack([...soil, mod('c', -200, { dimension: 'rain' })])).toBe(120);
    expect(stack([...soil, mod('c', 500, { operation: 'multiply' })])).toBe(85);
    expect(stack([mod('a', -900)], -5)).toBe(-3);
    expect(stack([mod('a', 1), mod('b', 501, { operation: 'multiply' })], 1000000)).toBe(501501);
    expect(stack([mod('a', 1), mod('b', -1, { dimension: 'rain' })], 1000000)).toBe(999999);
    expect(stack([mod('a', Number.MAX_SAFE_INTEGER), mod('b', -Number.MAX_SAFE_INTEGER)])).toBe(100);
  });

  test('dimension, priority, topology, declaration and UTF-8 order do not depend on input arrival', () => {
    const effects = [mod('rain', 0, { dimension: 'rain', priority: 99 }),
      mod('low', 500, { operation: 'override', priority: -1 }), mod('high', 900, { operation: 'override', priority: 1 }),
      mod('late', 5, { topologyIndex: 1 }), mod('second', 5, { declarationIndex: 1 }), mod('𐀀', 5), mod('\uE000', 5)];
    const a = evaluateModifiers(1000, deepFreeze(effects), ['soil', 'rain'], policy);
    expect(a.value).toBe(920);
    expect(a.sources.map(m => m.effectId)).toEqual(['high', '\uE000', '𐀀', 'second', 'late', 'rain']);
    expect(evaluateModifiers(1000, [...effects].reverse(), ['soil', 'rain'], policy)).toEqual(a);
    expect(stack([mod('x', 100), mod('x', 100)])).toBe(110);
    expect(stack([mod('x', 100), mod('x', 100, { sourceId: 'other' })])).toBe(120);
  });

  test('ambiguous overrides, inconsistent duplicates, undeclared dimensions and precision errors stop evaluation', () => {
    for (const effects of [
      [mod('a', 100), mod('a', 200)], [mod('a', 100, { targetId: 'other' })],
      [mod('a', 100, { dimension: 'unknown' })], [mod('a', 0.5)], [mod('a', 2 ** 53)],
      [mod('a', 900, { operation: 'override' }), mod('b', 901, { operation: 'override' }),
        mod('top', 700, { operation: 'override', priority: 5 })],
    ]) expect(() => stack(effects)).toThrow('INVALID_STACK');
    expect(() => stack([mod('x', 1)], Number.MAX_SAFE_INTEGER)).toThrow('INVALID_STACK');
    expect(() => applyModifiers(1, [], ['x', 'x'], policy)).toThrow('INVALID_STACK');
  });

  test('independent factors and actionable efficiency are declared once and bypass the ordinary cap', () => {
    const adversity = mod('R4', 400, { dimension: 'adversityPermille', operation: 'multiply' });
    expect(() => applyModifiers(100, [adversity], [adversity.dimension], policy)).toThrow('INVALID_STACK');
    expect(applyModifiers(100, [adversity], [adversity.dimension],
      { ...policy, external: { adversityPermille: 'independent' } })).toBe(40);
    const dimension = 'governanceEfficiencyPermille';
    const action = (...values: number[]) => applyModifiers(1000,
      values.map((v, i) => mod(String(i), v, { dimension, operation: 'multiply' })), [dimension],
      { ...policy, external: { [dimension]: 'governanceAction' } });
    expect(action(400)).toBe(400);
    expect(action(849)).toBe(849);
    expect(action(850)).toBe(1000);
    expect(() => action(399)).toThrow('INVALID_STACK');
    expect(() => action(700, 700)).toThrow('INVALID_STACK');
  });
});

describe('GOV-001', () => {
  const run = (x: number) => computeEfficiency(1000, 1000, 1000, x, 1000, true, 0, false);
  test('G01–G04: operator inputs, isolation, and all tier edges', () => {
    expect(run(1000)).toEqual({ governanceEfficiencyPermille: 1000, tier: '畅通', autonomous: false });
    expect(computeEfficiency(920, 900, 1000, 900, 1000, true, 2, true)).toEqual(
      { governanceEfficiencyPermille: 745, tier: '折损', autonomous: false });
    const isolated = { governanceEfficiencyPermille: 250, tier: '隔绝', autonomous: true };
    expect(computeEfficiency(700, 600, 350, 300, 550, true, 0, false)).toEqual(isolated);
    expect(computeEfficiency(1000, 1000, 1000, 1000, 1000, false, null, true)).toEqual(isolated);
    expect(computeEfficiency(1000, 1000, 1000, 1000, 1000, true, 13, true)).toEqual(isolated);
    expect(run(300).governanceEfficiencyPermille).toBe(300);
    expect([399, 400, 649, 650, 849, 850].map(x => run(x).tier)).toEqual(['隔绝', '迟滞', '迟滞', '折损', '折损', '畅通']);
    expect(() => run(1101)).toThrow('INVALID_FACTOR');
  });
  test('G41: execution is not final efficiency; the legacy profile still uses 90 and neutral clarity', () => {
    const x = executionPermille(100, 50, 80);
    expect(x).toBe(1080);
    expect(executionPermille(0, -200, 39)).toBe(300);
    expect(computeEfficiency(1000, 800, 1000, x, 1000, true, 0, false)).toEqual(
      { governanceEfficiencyPermille: 864, tier: '畅通', autonomous: false });
    expect(run(1100).governanceEfficiencyPermille).toBe(1000);
    expect(efficiency(frame().cities[0]!, { cost: 0, penalty: 200, path: ['C'] }, false)).toBe(768);
    const dimension = 'executionPermille';
    expect(() => applyModifiers(1000, [mod('a', 800, { dimension }), mod('b', 800, { dimension })], [dimension],
      { targetId: 'C', targetStat: 'governanceEfficiencyPermille' })).toThrow('INVALID_STACK');
  });
});

function frame(): Frame {
  return { worldId: 'w', worldSeed: 'seed', randomProfile: 'zero', weekIndex: 1, roads: [], rosters: [],
    cities: [{ id: 'C', ownerId: 'f', capitalId: 'C', agriculture: 50, commerce: 40, grain: 7, gold: 4,
      shortage: false, cityMorale: 70, citySecurity: 70, alienation: 20 }],
    units: [{ id: 'u', cityId: 'C', ownerId: 'f', rationLineId: 'line', troopCount: 10, deserted: 0, routed: 0, morale: 75 }],
    seats: [{ id: 's', characterId: 'p', factionId: 'f', weeklyActionLimit: 2 }],
    remaining: [{ seatId: 's', points: 1 }], letters: { C: 1 },
    controls: [{ cityId: 'C', legalOwnerId: 'f', administrationId: 'f', militaryControlId: 'f',
      gateDurability: 0, resistanceLeft: null }] };
}
type Entry = Notice & { phase?: Phase };
const paid: Entry = { ledger: 'authority', kind: 'accepted', phase: 'W0', data: { id: 'a', seatId: 's', remaining: 1 } };
const bill = { cityId: 'C', need: 1, paid: 1, wasteMilli: 700,
  shares: [{ id: 'u', hungry: false, needMilli: 300, paidMilli: 300 }] };
const fed: Entry = { ledger: 'material', kind: 'fed', phase: 'W2', data: bill };
const proof: Entry = { ledger: 'information', kind: 'responsibilityApplied', phase: 'C3',
  data: { responsibilityId: 'fact', liableFactionId: 'f', assessed: 25 } };
const closed: Entry = { ledger: 'relationship', kind: 'alienation', phase: 'C3',
  data: { cityId: 'C', alienation: 20, samples: [6, 3, 1, 0] } };

describe('KERNEL-001 / INV-02,03: ledger preflight', () => {
  test('open vocabulary, signed deltas, and untagged notices; immutable and repeatable', () => {
    const w = deepFreeze(frame());
    const events: Entry[] = deepFreeze([paid, fed, { ledger: 'relationship', kind: 'newDomain', data: { delta: -5 } },
      { ledger: 'information', kind: 'private', data: [null, 'evidence'] }]);
    validateLedgers(w, events);
    validateLedgers(w, events);
    validateLedgers({ ...w, weekIndex: 4 }, [proof, closed]);
  });
  test('M4 plans share the first W6 journal, not C6; free receipts precede the W0 wallet refresh', () => {
    const plan: Entry = { phase: 'M4', ledger: 'material', kind: 'planned',
      data: [{ cityId: 'C', grain: [1, 1, 1, 1], gold: [0, 0, 0, 0] }] };
    const free: Entry = { ...paid, phase: 'M4',
      data: { id: 'price', seatId: 's', action: 'quote', domain: 'economy', remaining: 0 } };
    validateLedgers(frame(), [plan, free, paid, fed]);
    const wrong:Entry={...free,phase:'W0'};
    expect(() => validateLedgers(frame(), [wrong])).toThrow('INVALID_LEDGER_PHASE');
    expect(() => validateLedgers({ ...frame(), weekIndex: 4 }, [fed, closed])).toThrow('INVALID_LEDGER_PHASE');
  });
  test('invalid inventories, identities, controls and wallets cannot be offset by positive balances', () => {
    const changes: ((w: Frame) => void)[] = [w => w.cities[0]!.grain = -1, w => w.cities[0]!.gold = 1.1,
      w => w.cities[0]!.alienation = 101, w => w.units[0]!.deserted = 2 ** 53, w => w.units[0]!.cityId = 'unknown',
      w => w.seats.push(w.seats[0]!), w => w.remaining[0]!.points = 3, w => w.remaining[0]!.seatId = 'ghost',
      w => w.letters.C = -1, w => w.controls.pop(), w => w.controls[0]!.legalOwnerId = ''];
    for (const change of changes) {
      const w = frame(); change(w);
      const before = structuredClone(w);
      expect(() => validateLedgers(w, [])).toThrow();
      expect(w).toEqual(before);
    }
  });
  test('W6 rejects wrong writers, malformed data, double spending and invalid charge windows', () => {
    const invalid: Entry[] = [{ ...paid, ledger: 'material' }, { ...fed, phase: 'C2' }, { ...fed, ledger: 'authority' },
      { ...paid, data: { id: 'a', seatId: 'ghost', remaining: 1 } }, { ...fed, data: { ...bill, wasteMilli: 699 } },
      { ...fed, data: { ...bill, paid: -1 } }, { ...fed, data: { ...bill, need: 2 } },
      { ledger: 'information', kind: 'future', data: { delta: 1.2 } }, { ...paid, phase: 'W9' as Phase },
      { ...fed, ledger: 'private' as Notice['ledger'] }];
    for (const event of invalid) expect(() => validateLedgers(frame(), [event])).toThrow();
    expect(() => validateLedgers(frame(), [paid, paid])).toThrow('DUPLICATE_LEDGER_KEY');
    expect(() => validateLedgers(frame(), [paid, { ...paid, data: { id: 'b', seatId: 's', remaining: 1 } }])).toThrow('INVALID_LEDGER_SPEND');
    expect(() => validateLedgers(frame(), [fed, fed])).toThrow('DUPLICATE_LEDGER_KEY');
  });
  test('late C6 failures leave all inputs unchanged and no consumed identity on retry', () => {
    const w = { ...frame(), weekIndex: 4 };
    for (const last of [proof, { ...closed, ledger: 'material' as const },
      { ...closed, data: { cityId: 'C', alienation: 50, samples: [1] } }, { ...proof, phase: 'C4' as const }]) {
      const events = [proof, last];
      const before = canonical([w, events]);
      expect(() => validateLedgers(w, events)).toThrow();
      expect(canonical([w, events])).toBe(before);
      validateLedgers(w, [proof, closed]);
    }
  });
});
