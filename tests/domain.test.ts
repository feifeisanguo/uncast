import { describe, expect, test } from 'bun:test';
import { attrition, efficiency, feed, findRoute, produce, risk } from '../engine/rules/domain.ts';
import type { City, Road, Route, Unit } from '../protocol/model.ts';

const city: City = {
  id: 'C', ownerId: 'own', capitalId: 'A', agriculture: 0, commerce: 0, gold: 0, grain: 0,
  cityMorale: 70, citySecurity: 70, alienation: 19, shortage: false,
};

function unit(id: string, troopCount = 100, rationLineId = id): Unit {
  return { id, cityId: 'C', ownerId: 'own', troopCount, rationLineId, morale: 70, deserted: 0, routed: 0 };
}

function road(id: string, from: string, to: string, cost: number, penalty = 0, open = true): Road {
  return { id, from, to, cost, penalty, open };
}

function route(cost: number, penalty = 0): Route {
  return { cost, penalty, path: ['A', 'C'] };
}

describe('ROUTE-001 / GOV-001 / GOV-002', () => {
  test('G25: ford, detour, isolation, reopening; W0 uses the previous shortage', () => {
    function crossing(ford: boolean, mountain: boolean) {
      return findRoute([
        road('ab', 'B', 'A', 1, 40, ford), road('bc', 'B', 'C', 1),
        road('ad', 'A', 'D', 2, 30, mountain), road('dc', 'C', 'D', 2),
      ], 'A', 'C');
    }
    const routes = [crossing(true, true), crossing(false, true), crossing(false, false), crossing(true, false)];
    const direct = { cost: 2, penalty: 40, path: ['A', 'B', 'C'] };
    expect(routes).toEqual([direct, { cost: 4, penalty: 30, path: ['A', 'D', 'C'] }, null, direct]);
    const values = routes.map((path, i) => efficiency({
      ...city, shortage: i > 0, cityMorale: i === 3 ? 68 : 70,
    }, path, i === 2));
    expect(values).toEqual([733, 637, 250, 671]);
    expect(values.map((value, i) => risk(city, value, true, i === 2))).toEqual([3, 5, 9, 3]);
    expect(feed([unit('u')], city.grain, 30).paid).toBe(0);
  });

  test('cost first, then entire node sequence before edge IDs, never penalty or input order', () => {
    const roads = [
      road('direct', 'S', 'T', 5), road('a', 'S', 'B', 1), road('b', 'B', 'C', 1), road('c', 'C', 'T', 2),
      road('z', 'S', 'A', 2, 1), road('Z', 'A', 'S', 2, 30), road('y', 'A', 'X', 1, 40), road('x', 'X', 'T', 1, 50),
    ];
    const expected = { cost: 4, penalty: 120, path: ['S', 'A', 'X', 'T'] };
    expect(findRoute(roads, 'S', 'T')).toEqual(expected);
    expect(findRoute([...roads].reverse(), 'S', 'T')).toEqual(expected);
    expect(findRoute([], 'A', 'A')).toEqual({ cost: 0, penalty: 0, path: ['A'] });
    expect(() => findRoute([road('bad', 'A', 'B', 0)], 'A', 'B')).toThrow();
  });

  test('remote distance tiers, path clamp, isolation and final half-up rounding', () => {
    const high = { ...city, cityMorale: 100, citySecurity: 100 };
    expect(Array.from({ length: 14 }, (_, i) => efficiency(high, route(i), false))).toEqual([
      950, 903, 874, 846, 817, 789, 789, 751, 751, 751, 713, 713, 713, 250,
    ]);
    expect(efficiency(high, route(2, 800), false)).toBe(524);
    expect(efficiency(high, null, false)).toBe(250);
    expect(efficiency({ ...city, cityMorale: 0, citySecurity: 0, shortage: true }, route(12, 400), true)).toBe(250);
  });

  test('6:4 local ability and alienation tier shift apply before one product rounding', () => {
    const low = { ...city, cityMorale: 23, citySecurity: 92, alienation: 39 };
    expect(efficiency(low, route(0), false)).toBe(716); // 50.6 → 51; 754 × .95
    expect(efficiency({ ...low, alienation: 40, shortage: true }, route(2, 40), true)).toBe(448);
    const capital = { ...city, id: 'A' };
    const home = findRoute([], 'A', 'A');
    expect(efficiency(capital, home, false)).toBe(960);
    expect(efficiency({ ...capital, alienation: 40, shortage: true }, home, true)).toBe(701);
    expect(efficiency(capital, null, false)).toBe(250);
  });

  test('only vacuum weeks add current W5 risks, without doubling', () => {
    const low = { ...city, cityMorale: 29 };
    expect([399, 400, 649, 650, 849, 850].map(e => risk(low, e, true, true))).toEqual([11, 8, 8, 6, 6, 0]);
    expect(risk({ ...city, cityMorale: 30, shortage: true }, 650, false, false)).toBe(1);
    expect(risk({ ...low, id: 'A' }, 400, true, true)).toBe(0);
    expect(risk({ ...low, id: 'A' }, 399, false, false)).toBe(8);
  });
});

describe('ECO-004 / ECO-005 / WAR-003', () => {
  test('G07: only week four receives the remainder', () => {
    const weeks = [1, 2, 3, 4];
    expect(weeks.map(w => produce(1, 103, w))).toEqual([25, 25, 25, 28]);
    expect(weeks.map(w => produce(3, 1, w))).toEqual([0, 0, 0, 3]);
    expect(weeks.map(w => produce(25, 8, w))).toEqual([50, 50, 50, 50]);
    expect(() => produce(1, 1, 0)).toThrow('invalidWeek');
    expect(() => produce(1, 1, 5)).toThrow('invalidWeek');
  });

  test('partial supply: original line first, then largest remainder; empty units excluded', () => {
    const units = [unit('a', 100, 'z'), unit('z', 11, 'A'), unit('b', 1, 'B'), unit('c', 3, 'B'), unit('d', 0, 'B')];
    const ration = feed(units, 1, 90);
    expect(ration).toEqual({ need: 11, paid: 1, wasteMilli: 0, shares: [
      { id: 'z', needMilli: 990, paidMilli: 990, hungry: false },
      { id: 'b', needMilli: 90, paidMilli: 3, hungry: true },
      { id: 'c', needMilli: 270, paidMilli: 7, hungry: true },
      { id: 'a', needMilli: 9000, paidMilli: 0, hungry: true },
    ] });
    expect(feed([...units].reverse(), 1, 90)).toEqual(ration);
    expect(feed([unit('empty', 0)], 0, 30)).toEqual({ need: 0, paid: 0, wasteMilli: 0, shares: [] });
  });

  test('an individually full split still shares the original line shortage', () => {
    const units = [unit('big', 90, 'x'), unit('small', 1, 'x')];
    const ration = feed(units, 1, 11);
    expect(ration.shares).toEqual([
      { id: 'big', needMilli: 990, paidMilli: 989, hungry: true },
      { id: 'small', needMilli: 11, paidMilli: 11, hungry: true },
    ]);
    expect(attrition(units, ration, false, 0, 6).map(u => u.morale)).toEqual([64, 64]);
  });

  test('round once per group; record waste; preserve precision in proportional products', () => {
    const full = feed([unit('x', 1001)], 31, 30);
    expect(full).toEqual({ need: 31, paid: 31, wasteMilli: 970, shares: [
      { id: 'x', needMilli: 30030, paidMilli: 30030, hungry: false },
    ] });
    const large = feed([unit('y', 2_000_000_000, 'x'), unit('x', 1_000_000_000)], 89_999_999, 30);
    expect(large.shares.map(s => s.paidMilli)).toEqual([29_999_999_667, 59_999_999_333]);
    expect(() => feed([], -1, 30)).toThrow('invalidStock');
    expect(() => feed([], 0, 0)).toThrow('missingSupplyRate');
  });
});

describe('WAR-008', () => {
  test('G14: W4 already charged six, W5 outstanding loss is zero', () => {
    const units = Object.freeze([Object.freeze({ ...unit('u'), morale: 64 })]);
    const after = attrition(units, feed(units, 0, 30), true, 40, 0);
    expect(after).toEqual([{ ...unit('u', 96), deserted: 4, morale: 64 }]);
    expect(after[0]).not.toBe(units[0]);
  });

  test('G34: desert before routing; preserve existing counters, no second exit', () => {
    const units = [{ ...unit('u'), morale: 6, deserted: 2, routed: 3 }];
    const after = attrition(units, feed(units, 0, 30), true, 40, 6);
    expect(after).toEqual([{ ...unit('u', 0), morale: 0, deserted: 6, routed: 99 }]);
    expect(attrition(after, feed(after, 0, 30), true, 0, 6)).toEqual(after);
  });

  test('G35: ten splits share one demand and one desertion rounding, ties by ASCII ID', () => {
    const units = Array.from('jihgfedcba', id => unit(id, 10, 'root'));
    const ration = feed(units, 0, 30);
    expect(ration.need).toBe(3);
    const after = attrition(units, ration, true, 40, 6);
    expect(after.filter(u => u.deserted === 1).map(u => u.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(after.reduce((sum, u) => sum + u.troopCount, 0)).toBe(96);
    expect(attrition([...units].reverse(), ration, true, 40, 6)).toEqual(after);
    expect(units[0]).toEqual(unit('j', 10, 'root'));
  });

  test('only hungry troops pool; half rounds up and the larger remainder beats ID', () => {
    const units = [unit('a', 4, 'z'), unit('b', 6, 'z'), unit('c', 100, 'A')];
    const ration = feed(units, 1, 10);
    expect(attrition(units, ration, true, 50, 6)).toEqual([
      { ...unit('a', 4, 'z'), morale: 64 }, { ...unit('b', 5, 'z'), deserted: 1, morale: 64 }, unit('c', 100, 'A'),
    ]);
    expect(() => attrition(units, ration, true, 51, 6)).toThrow('invalidDesertionRate');
    expect(attrition(units, ration, false, 0, 6).map(u => u.deserted)).toEqual([0, 0, 0]);
  });

  test('G36 / PACK-002: last grain paid in week three versus four hungry weeks', () => {
    function month(stock: number) {
      let troops = [unit('u')];
      return [1, 2, 3, 4].map(week => {
        const ration = feed(troops, stock, 30);
        stock -= ration.paid;
        troops = attrition(troops, ration, week === 3, 40, 6);
        const { troopCount, deserted, morale } = troops[0]!;
        return [stock, troopCount, deserted, morale];
      });
    }
    expect(month(9)).toEqual([[6, 100, 0, 70], [3, 100, 0, 70], [0, 100, 0, 70], [0, 100, 0, 64]]);
    expect(month(0)).toEqual([[0, 100, 0, 64], [0, 100, 0, 58], [0, 96, 4, 52], [0, 96, 4, 46]]);
  });
});
