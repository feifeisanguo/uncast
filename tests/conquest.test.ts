import { describe, expect, test } from 'bun:test';
import type { City, Unit } from '../protocol/model.ts';
import { canonical, deepFreeze } from '../engine/core/canonical.ts';
import { initControls, siegeRound, settleControls, type Control } from '../engine/rules/conquest.ts';

const city: City = deepFreeze({
  id: 'X', ownerId: 'A', capitalId: 'X', cityDefense: 10, cityMorale: 29, citySecurity: 60,
  agriculture: 20, commerce: 10, grain: 101, gold: 37, alienation: 5, shortage: false,
});
const attacker: Unit = deepFreeze({
  id: 'b', cityId: 'Y', ownerId: 'B', rationLineId: 'b', troopCount: 100, morale: 60, deserted: 0, routed: 0,
});
const defender: Unit = deepFreeze({
  id: 'a', cityId: 'X', ownerId: 'A', rationLineId: 'a', troopCount: 0, morale: 0, deserted: 0, routed: 30,
});
const initial = deepFreeze(initControls([city])[0]!);

describe('BTL-012 / WAR-005: one explicit assault round', () => {
  test('one shared gate: consume only the supplied hit, cap at the remaining durability', () => {
    expect(initial).toEqual({ cityId: 'X', militaryControlId: 'A', administrationId: 'A', legalOwnerId: 'A',
      gateDurability: 200, resistanceLeft: null });
    expect(siegeRound(initial, city, attacker, defender, 0).control).toEqual(initial);
    const hit = siegeRound(initial, city, attacker, defender, 15);
    expect(hit).toEqual({ stage: 'gate', taken: false, control: { ...initial, gateDurability: 185 } });
    const last = siegeRound(hit.control, city, attacker, defender, 175);
    expect(last.control.gateDurability).toBe(10);
    const breach = siegeRound(last.control, city, attacker, defender, 15);
    expect(breach).toEqual({ stage: 'street', taken: false, control: { ...initial, gateDurability: 0, resistanceLeft: 2 } });
    expect(siegeRound(last.control, city, attacker, defender, 10)).toEqual(breach);
  });

  test('morale 29: breach, two full resistance rounds, then victory; never resample morale', () => {
    const breach = siegeRound(initial, city, attacker, defender, 200);
    const changed = { ...city, cityMorale: 0 };
    const first = siegeRound(breach.control, changed, attacker, defender, 999);
    const second = siegeRound(first.control, changed, attacker, defender, 0);
    const third = siegeRound(second.control, changed, attacker, defender, 0);
    expect([breach, first, second, third].map(r => [r.control.resistanceLeft, r.taken, r.control.militaryControlId]))
      .toEqual([[2, false, 'A'], [1, false, 'A'], [0, false, 'A'], [null, true, 'B']]);
    expect(third.control).toEqual({ ...initial, militaryControlId: 'B', gateDurability: 0 });
    expect(siegeRound(third.control, city, attacker, defender, 0).taken).toBe(false);
  });

  test('unconfigured is not zero defense; even zero morale requires a later street round', () => {
    const { cityDefense, ...legacy } = city;
    const old = initControls([legacy])[0]!;
    expect(siegeRound(old, legacy, attacker, defender, 200)).toEqual({ stage: 'blocked', control: old, taken: false });
    for (const [cityMorale, rounds] of [[0, 0], [9, 0], [10, 1], [19, 1], [20, 2], [100, 10]] as const) {
      const target = { ...city, cityDefense: 0, cityMorale };
      const entry = siegeRound(initControls([target])[0]!, target, attacker, defender, 0);
      expect(entry.taken).toBe(false);
      expect(entry.control.resistanceLeft).toBe(rounds);
      expect(siegeRound(entry.control, target, attacker, defender, 0).taken).toBe(rounds === 0);
    }
  });

  test('invalid defense or non-integer/negative damage cannot repair or breach a gate', () => {
    for (const cityDefense of [-1, 1.5, 101]) {
      expect(() => initControls([{ ...city, cityDefense }])).toThrow('INVALID_CITY_DEFENSE');
    }
    for (const damage of [-1, 0.5, NaN, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => siegeRound(initial, city, attacker, defender, damage)).toThrow('INVALID_GATE_DAMAGE');
    }
  });
});

describe('WAR-001/007/010: occupation versus final ownership', () => {
  test('a single remaining defender, ineligible attacker or wrong target blocks progress and takeover', () => {
    const cases: [Unit, Unit][] = [
      [attacker, { ...defender, troopCount: 1, morale: 1 }],
      [attacker, { ...defender, troopCount: 1 }],
      [{ ...attacker, troopCount: 0 }, defender],
      [{ ...attacker, morale: 0 }, defender],
      [{ ...attacker, ownerId: 'A' }, defender],
      [attacker, { ...defender, cityId: 'Z' }],
      [attacker, { ...defender, ownerId: 'C' }],
    ];
    for (const control of [initial, { ...initial, gateDurability: 0, resistanceLeft: 1 },
      { ...initial, gateDurability: 0, resistanceLeft: 0 }]) {
      for (const [a, d] of cases) {
        expect(siegeRound(control, city, a, d, 200)).toEqual({ control, taken: false, stage: 'blocked' });
      }
      expect(siegeRound({ ...control, cityId: 'Y' }, city, attacker, defender, 200).stage).toBe('blocked');
    }
  });

  test('clearance is not a street action: a blocked round cannot be banked for later', () => {
    const target = { ...city, cityMorale: 9 };
    const guard = { ...defender, troopCount: 1, morale: 10 };
    const blocked = siegeRound(initial, target, attacker, guard, 200);
    const entry = siegeRound(blocked.control, target, attacker, defender, 200);
    expect(entry.taken).toBe(false);
    const reinforced = siegeRound(entry.control, target, attacker, guard, 0);
    expect(reinforced.taken).toBe(false);
    expect(reinforced.control).toEqual(entry.control);
    const saved: Control = JSON.parse(canonical(reinforced.control));
    const victory = siegeRound(saved, target, attacker, defender, 0);
    expect(victory.taken).toBe(true);
    expect(victory).toEqual(siegeRound(entry.control, target, attacker, defender, 0));
    expect(() => siegeRound({ ...initial, resistanceLeft: 0 }, target, attacker, defender, 0))
      .toThrow('INVALID_ASSAULT_STATE');
  });

  test('G12: loss in week 2, recapture in week 4 nets zero transfers; the broken gate stays broken', () => {
    const target = { ...city, cityMorale: 9 };
    const w1 = siegeRound(initial, target, attacker, defender, 200);
    expect(w1.taken).toBe(false);
    const w2 = siegeRound(w1.control, target, attacker, defender, 0);
    expect(w2.taken).toBe(true);
    const occupied: Control = deepFreeze(JSON.parse(canonical(w2.control)));
    expect(occupied).toEqual({ ...initial, gateDurability: 0, militaryControlId: 'B' });
    const returnForce = { ...attacker, id: 'relief', ownerId: 'A', cityId: 'Z' };
    const formerGuard = { ...defender, id: 'guard', ownerId: 'B' };
    const w3 = siegeRound(occupied, target, returnForce, formerGuard, 0);
    expect(w3.taken).toBe(false);
    expect(w3.control.militaryControlId).toBe('B');
    const w4 = siegeRound(w3.control, target, returnForce, formerGuard, 0);
    expect(w4.taken).toBe(true);
    expect(settleControls([w4.control])).toEqual([{ ...initial, gateDurability: 0 }]);
    expect(settleControls([occupied])).toEqual([{ ...occupied, administrationId: 'B', legalOwnerId: 'B' }]);
    expect(occupied.legalOwnerId).toBe('A');
  });

  test('reversed inputs, replay and C1 preserve in-progress gates and never choose between duplicate holders', () => {
    const other = { ...city, id: 'Z', ownerId: 'C', cityDefense: 100 };
    const cities = deepFreeze([other, city]);
    const controls = initControls(cities);
    expect(controls).toEqual(initControls([city, other]));
    expect(controls.map(c => [c.cityId, c.gateDurability])).toEqual([['X', 200], ['Z', 2000]]);
    const street = siegeRound(initial, city, attacker, defender, 201).control;
    const held = { ...controls[1]!, militaryControlId: 'D', gateDurability: 0 };
    const before = deepFreeze([held, street]);
    const settled = settleControls(before);
    expect(settled).toEqual([street, { ...held, administrationId: 'D', legalOwnerId: 'D' }]);
    expect(settled).toEqual(settleControls([street, held]));
    expect(settleControls(settled)).toEqual(settled);
    expect(before[0]!.legalOwnerId).toBe('C');
    expect(() => initControls([city, city])).toThrow('DUPLICATE_CITY_CONTROL');
    const rival = { ...held, militaryControlId: 'E' };
    for (const pair of [[held, rival], [rival, held]]) {
      expect(() => settleControls(pair)).toThrow('DUPLICATE_CITY_CONTROL');
    }
  });
});
