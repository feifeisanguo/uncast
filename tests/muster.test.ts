import { describe, expect, test } from 'bun:test';
import type { City, Genesis, Intent, Roster, Seat, Unit } from '../protocol/model.ts';
import { canonical, deepFreeze } from '../engine/core/canonical.ts';
import { authorized, fulfillMuster, reserveMusters } from '../engine/rules/muster.ts';
import { effectiveStats, verifyRoster } from '../engine/rules/roster.ts';

const city: City = deepFreeze({
  id: 'C', ownerId: 'north', capitalId: 'C', agriculture: 50, commerce: 25, grain: 10, gold: 100,
  cityMorale: 60, citySecurity: 80, alienation: 0, shortage: false, populationPersons: 50_500,
});
const unit: Unit = deepFreeze({ id: 'u', cityId: 'C', ownerId: 'north', rationLineId: 'line',
  troopCount: 300, morale: 80, deserted: 0, routed: 0 });
const roster: Roster = deepFreeze({ unitId: 'u', troopType: 'spear', dead: 2, cohorts: [
  { id: 'v', status: 'active', troopCount: 300, training: 80, battleCount: 3 },
  { id: 'w', status: 'wounded', troopCount: 5, training: 40, battleCount: 1, exitMorale: 30 },
] });
const seat: Seat = deepFreeze({ id: 'a', factionId: 'north', weeklyActionLimit: 1 });
const g: Genesis = deepFreeze({ worldId: 'world', worldSeed: 'seed', randomProfile: 'zero', roads: [],
  cities: [city], units: [unit], seats: [seat, { ...seat, id: 'b', role: 'governor', cityId: 'C' }] });
const recruit = (intentId: string, amount: number, sequence = 0, seatId = 'a'): Extract<Intent, { kind: 'recruit' }> =>
  ({ kind: 'recruit', intentId, amount, seatId, unitId: 'u', weekIndex: 0, sequence });

describe('ROLE-001 military authority', () => {
  test('faction precedes every role; no governor fallback and no minister command', () => {
    const actions = ['attack', 'hold', 'sendGrain', 'rest', 'recover', 'recruit'] as const;
    for (const action of actions) {
      for (const actor of [seat, { ...seat, role: 'ruler', cityId: 'D' },
        { ...seat, role: 'governor', cityId: 'C' }] satisfies Seat[]) {
        expect(authorized(actor, city, action)).toBe(true);
        expect(authorized(actor, { ...city, ownerId: 'south' }, action)).toBe(false);
      }
      expect(authorized({ ...seat, role: 'minister', cityId: 'C' }, city, action)).toBe(false);
      expect(authorized({ ...seat, role: 'governor' }, city, action)).toBe(false);
      expect(authorized({ ...seat, role: 'governor', cityId: 'D' }, city, action)).toBe(false);
      const general: Seat = { ...seat, role: 'general' };
      const allowed = action !== 'sendGrain' && action !== 'recruit';
      expect(authorized(general, city, action)).toBe(allowed);
      expect(authorized({ ...general, cityId: 'C' }, city, action)).toBe(allowed);
      expect(authorized({ ...general, cityId: 'D' }, city, action)).toBe(false);
      expect(authorized(general, { ...city, ownerId: 'south' }, action)).toBe(false);
    }
  });
});

describe('ECO-002 / BTL-016', () => {
  test('G29: monthly cap 60, reserve 55 not 61, transfer only on W0 success', () => {
    const letters = deepFreeze({ C: 2 });
    const orders = deepFreeze([recruit('extra', 6, 2), recruit('first', 55, 1)]);
    const { locks, rejected } = reserveMusters(g, [roster], orders, letters, []);
    expect(locks).toHaveLength(1);
    expect(locks[0]).toMatchObject({ unitId: 'u', cityId: 'C', seatId: 'a', intentId: 'first', amount: 55 });
    expect(rejected).toEqual([{ id: 'extra', reason: 'CAP_EXCEEDED' }]);
    expect([city.populationPersons, unit.troopCount, city.gold, letters.C]).toEqual([50_500, 300, 100, 2]);
    const result = fulfillMuster(locks[0]!, city, unit, roster, letters.C, false)!;
    expect(result.city).toEqual({ ...city, populationPersons: 50_445, gold: 45 });
    expect(result.letters).toBe(1);
    expect(result.unit).toEqual({ ...unit, troopCount: 355, morale: 75 }); // floor(26750 / 355)
    expect(result.roster.cohorts.slice(0, 2)).toEqual(roster.cohorts);
    expect(result.roster.cohorts[2]).toMatchObject({ status: 'active', troopCount: 55, training: 20, battleCount: 0 });
    expect(effectiveStats(result.roster)).toEqual({ troopCount: 355, training: 70, battleCount: 2 });
    verifyRoster(result.unit, result.roster);
    expect(fulfillMuster(locks[0]!, result.city, result.unit, result.roster, 1, false)).toBeNull();
  });

  test('INTENT-001: canonical order, duplicate receipt, conflict and non-recruit isolation', () => {
    const first = recruit('x', 30, 1);
    const orders: Intent[] = [recruit('z', 1, 1), recruit('y', 30, 1), first, first, recruit('a', 1, 0, 'b'),
      recruit('dup', 2), recruit('dup', 3), { kind: 'hold', intentId: 'hold', unitId: 'u', seatId: 'a', weekIndex: 0, sequence: 0 }];
    const result = reserveMusters(g, [roster], orders, { C: 3 }, []);
    expect(result).toEqual(reserveMusters(g, [roster], orders.toReversed(), { C: 3 }, []));
    expect(result.locks.map(l => l.intentId)).toEqual(['x', 'y']);
    expect(result.rejected.map(r => r.id)).toEqual(['dup', 'z', 'a']);
    expect(result.rejected[0]?.reason).toBe('ID_CONFLICT');
  });

  test('ROLE-002/004: shared city gold and letters, rejected order reserves nothing', () => {
    const poor = { ...g, cities: [{ ...city, gold: 10 }] };
    const orders = [recruit('one', 6, 1), recruit('two', 5, 2), recruit('three', 4, 3, 'b')];
    const result = reserveMusters(poor, [roster], orders, { C: 2 }, []);
    expect(result.locks.map(l => l.amount)).toEqual([6, 4]);
    expect(result.rejected).toEqual([{ id: 'two', reason: 'INSUFFICIENT_GOLD' }]);
    const limited = reserveMusters(g, [roster], orders, { C: 1, D: 3 }, []);
    expect(limited.locks.map(l => l.seatId)).toEqual(['a']);
    expect(limited.rejected.map(r => r.reason)).toEqual(['QUOTA_SHORT', 'QUOTA_SHORT']);
    expect(reserveMusters(g, [roster], orders, {}, []).locks).toEqual([]);
  });

  test('cap uses persons before division; distinct seats may reuse an order ID without batch collision', () => {
    const small = { ...city, populationPersons: 1_500, cityMorale: 100 };
    const { locks } = reserveMusters({ ...g, cities: [small] }, [roster],
      [recruit('same', 1), recruit('same', 2, 0, 'b')], { C: 2 }, []);
    expect(locks).toHaveLength(2);
    const first = fulfillMuster(locks[0]!, small, unit, roster, 2, false)!;
    const last = fulfillMuster(locks[1]!, first.city, first.unit, first.roster, first.letters, false)!;
    expect(last.roster.cohorts).toHaveLength(4);
    expect(last.letters).toBe(0);
    verifyRoster(last.unit, last.roster);
  });

  test('M4 rejects unavailable targets, inconsistent or inactive rosters and invalid amounts', () => {
    const { populationPersons, ...legacy } = city;
    const order = recruit('r', 1);
    const check = (world: Genesis, rows: Roster[], locked: string[] = []) => {
      const result = reserveMusters(world, rows, [order], { C: 1 }, locked);
      expect(result.locks).toEqual([]);
      expect(result.rejected).toHaveLength(1);
    };
    check(g, [roster], ['u']);
    check(g, []);
    check(g, [{ ...roster, unitId: 'other' }]);
    check(g, [{ ...roster, cohorts: [] }]);
    check({ ...g, units: [{ ...unit, troopCount: 0 }] }, [{ ...roster, cohorts: roster.cohorts.slice(1) }]);
    check({ ...g, cities: [legacy] }, [roster]);
    check({ ...g, cities: [{ ...city, ownerId: 'south' }] }, [roster]);
    check({ ...g, units: [{ ...unit, ownerId: 'south' }] }, [roster]);
    check({ ...g, seats: [{ ...seat, role: 'general' }] }, [roster]);
    for (const amount of [0, -1, 1.5, NaN, Infinity]) {
      expect(reserveMusters(g, [roster], [recruit('bad', amount)], { C: 1 }, []).locks).toEqual([]);
    }
  });

  test('W0 failure releases the entire proposal with no writes and no automatic fallback', () => {
    const { locks } = reserveMusters(g, [roster], [recruit('r', 55)], { C: 1 }, []);
    const lock = deepFreeze(locks[0]!);
    const before = canonical([city, unit, roster, lock]);
    expect(fulfillMuster(lock, city, unit, roster, 1, true)).toBeNull();
    expect(fulfillMuster(lock, city, unit, roster, 0, false)).toBeNull();
    expect(fulfillMuster(lock, { ...city, gold: 54 }, unit, roster, 1, false)).toBeNull();
    expect(fulfillMuster(lock, { ...city, populationPersons: 54 }, unit, roster, 1, false)).toBeNull();
    expect(fulfillMuster(lock, { ...city, ownerId: 'south' }, { ...unit, ownerId: 'south' }, roster, 1, false)).toBeNull();
    expect(fulfillMuster(lock, city, { ...unit, cityId: 'D' }, roster, 1, false)).toBeNull();
    expect(fulfillMuster(lock, city, { ...unit, troopCount: 299 }, roster, 1, false)).toBeNull();
    expect(fulfillMuster(lock, city, unit, { ...roster, unitId: 'other' }, 1, false)).toBeNull();
    expect(canonical([city, unit, roster, lock])).toBe(before);
  });
});
