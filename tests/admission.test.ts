import { describe, expect, test } from 'bun:test';
import { canonical, deepFreeze } from '../engine/core/canonical.ts';
import { advanceBy, createWorld, restore, save } from '../engine/core/kernel.ts';
import { digest } from '../simulator/cli.ts';
import { loadRuleset } from '../simulator/loader.ts';
import { admitted, validateAdmission } from '../engine/rules/admission.ts';
import { fulfillMuster, reserveMusters } from '../engine/rules/muster.ts';
import { verifyRoster } from '../engine/rules/roster.ts';
import { admissionSchema, parseAdmission, type Admission } from '../protocol/formation.ts';
import type { Genesis, Roster } from '../protocol/model.ts';
import { parseIntent } from '../protocol/validate.ts';

// Reusable Genesis.admission fixture: an intact coastal dock, one faction grant and one firm price.
const fireShip: Admission = deepFreeze({
  cityProtoIds: ['trial.coast'], facilityIds: ['trial.dock'], techIds: ['trial.fireCraft'],
  sites: [{ cityId: 'C', cityProtoId: 'trial.coast', facilities: [
    { facilityId: 'trial.dock', level: 1, damaged: false },
  ] }],
  grants: [{ factionId: 'north', techIds: ['trial.fireCraft'] }],
  formations: [{ id: 'trial.fireShip', unlock: {
    allTechIds: ['trial.fireCraft'], anyCityProtoIds: ['trial.coast'],
    anyFacilitySets: [[{ facilityId: 'trial.dock', minLevel: 1 }]],
  }, quotes: [{ amount: 55, gold: 10 }] }],
  bindings: [{ unitId: 'u', formationId: 'trial.fireShip' }],
});
const city = deepFreeze({ id: 'C', ownerId: 'north', capitalId: 'C', agriculture: 50, commerce: 25,
  grain: 100, gold: 20, populationPersons: 50_500, cityMorale: 60, citySecurity: 80, alienation: 0, shortage: false });
const unit = deepFreeze({ id: 'u', cityId: 'C', ownerId: 'north', rationLineId: 'line',
  troopCount: 300, morale: 80, deserted: 0, routed: 0 });
const roster: Roster = deepFreeze({ unitId: 'u', troopType: 'spear', dead: 0,
  cohorts: [{ id: 'v', status: 'active', troopCount: 300, training: 80, battleCount: 3 }] });
const world = (admission = fireShip): Genesis => ({
  worldId: 'world', worldSeed: 'seed', randomProfile: 'zero', roads: [], cities: [city], units: [unit],
  seats: [{ id: 'a', factionId: 'north', weeklyActionLimit: 1 }], admission,
});
const order = { kind: 'recruit', unitId: 'u', amount: 55, intentId: 'r', seatId: 'a', weekIndex: 0, sequence: 0 } as const;
const tech = (unlockedWeek: number | null, factionId = 'north') => ({
  tech: [{ factionId, nodeId: 'trial.fireCraft', unlockedWeek }],
});

describe('PACK-001 admission', () => {
  test('the schema is embeddable; the parser copies closed canonical data without invoking accessors', () => {
    expect(JSON.parse(canonical(admissionSchema))).toEqual(admissionSchema);
    const copy = parseAdmission(JSON.parse(canonical(fireShip)));
    expect(copy).toEqual(fireShip);
    const altered = parseAdmission(fireShip);
    altered.sites[0]!.facilities[0]!.damaged = true;
    expect(altered).not.toEqual(fireShip);
    let accessed = false;
    const accessor = { ...fireShip, get sites() { accessed = true; return []; } };
    for (const bad of [accessor, { ...fireShip, extra: 1 }, { ...fireShip, techIds: ['constructor'] },
      { ...fireShip, sites: Array(1) }, { ...fireShip, sites: undefined }, { ...fireShip, bindings: [] }]) {
      expect(() => parseAdmission(bad)).toThrow(/schema/);
    }
    expect(accessed).toBe(false);
  });

  test('genesis rejects unresolved or ambiguous declarations and empty specialty conditions', () => {
    validateAdmission(world());
    const invalid: ((a: Admission) => void)[] = [
      a => a.facilityIds.push('trial.dock'), a => a.sites.push(a.sites[0]!),
      a => a.sites[0]!.cityId = 'missing', a => a.sites[0]!.cityProtoId = 'missing',
      a => a.sites[0]!.facilities[0]!.facilityId = 'missing', a => a.sites[0]!.facilities[0]!.level = -0,
      a => a.grants[0]!.factionId = 'missing', a => a.grants[0]!.techIds = ['missing'],
      a => a.formations[0]!.unlock.allTechIds = [], a => a.formations[0]!.unlock.allTechIds = ['missing'],
      a => a.formations[0]!.unlock.anyCityProtoIds = [], a => a.formations[0]!.unlock.anyCityProtoIds = ['missing'],
      a => a.formations[0]!.unlock.anyFacilitySets = [[]], a => a.formations[0]!.unlock.anyFacilitySets = [],
      a => a.formations[0]!.unlock.anyFacilitySets[0]![0]!.facilityId = 'missing',
      a => a.formations[0]!.unlock.anyFacilitySets[0]![0]!.minLevel = 0,
      a => a.formations[0]!.quotes.push({ amount: 55, gold: 1 }), a => a.formations[0]!.quotes[0]!.gold = 0,
      a => a.formations[0]!.quotes[0]!.amount = 1.5, a => a.bindings.push(a.bindings[0]!),
      a => a.bindings[0]!.unitId = 'missing', a => a.bindings[0]!.formationId = 'missing',
    ];
    for (const mutate of invalid) {
      const a = structuredClone(fireShip);
      mutate(a);
      expect(() => validateAdmission(world(a))).toThrow(/admission/);
    }
  });

  test('G24: intact dock alone fails; a live faction unlock admits, revocation closes the gate again', () => {
    const g = world({ ...fireShip, grants: [] });
    validateAdmission(g);
    const reserve = (economy: unknown) => reserveMusters({ ...g, domains: { economy } }, [roster], [order], { C: 1 }, []);
    expect(admitted(g, 'u')).toBe(false);
    expect(reserve(tech(null)).rejected).toEqual([{ id: 'r', reason: 'SITE_UNAVAILABLE' }]);
    expect(reserve(tech(0, 'south')).locks).toEqual([]);
    expect(reserve(tech(0)).locks[0]?.gold).toBe(10);
    expect(admitted(world(), 'u', tech(null))).toBe(false);
    expect(admitted(world(), 'u', { tech: [] })).toBe(true);
    const captured = { ...world(), cities: [{ ...city, ownerId: 'south' }], units: [{ ...unit, ownerId: 'south' }] };
    expect(admitted(captured, 'u', tech(0))).toBe(false);
    expect(admitted(captured, 'u', tech(0, 'south'))).toBe(true);
  });

  test('all techs AND allowed prototype AND any intact facility set at required levels', () => {
    const a = structuredClone(fireShip);
    a.techIds.push('hull');
    a.formations[0]!.unlock.allTechIds.push('hull');
    a.cityProtoIds.push('plain');
    a.facilityIds.push('yard');
    const groups = a.formations[0]!.unlock.anyFacilitySets;
    groups[0]!.push({ facilityId: 'yard', minLevel: 1 });
    groups.push([{ facilityId: 'trial.dock', minLevel: 2 }]);
    const g = world(a), site = a.sites[0]!, dock = site.facilities[0]!;
    validateAdmission(g);
    expect(admitted(g, 'u')).toBe(false);
    site.facilities.push({ facilityId: 'yard', level: 1, damaged: false });
    expect(admitted(g, 'u')).toBe(false);
    a.grants[0]!.techIds.push('hull');
    expect(admitted(g, 'u')).toBe(true);
    site.facilities.pop();
    expect(admitted(g, 'u')).toBe(false);
    dock.level = 2;
    expect(admitted(g, 'u')).toBe(true);
    dock.damaged = true;
    expect(reserveMusters(g, [roster], [order], { C: 1 }, []).locks).toEqual([]);
    dock.damaged = false;
    site.cityProtoId = 'plain';
    expect(admitted(g, 'u')).toBe(false);
    a.sites = [];
    expect(admitted(g, 'u')).toBe(false);
  });
});

test('G24/G29: first sealed week charges the quoted amount once, including after M4 restore', async () => {
  const rules = await loadRuleset('.', 'standard', digest);
  const start = (admission: Admission) => createWorld({
    genesis: { ...world(admission), cities: [{ ...city, commerce: 0 }] },
    rosters: [roster], facts: [], intents: [order],
  }, rules, digest);
  const denied = advanceBy(start({ ...fireShip, grants: [] }), 12, digest);
  expect(denied.state.cities[0]).toMatchObject({ populationPersons: 50_500, gold: 20 });
  expect(denied.state.units[0]!.troopCount).toBe(300);
  expect(denied.commits[0]!.events.some(e => e.kind === 'musterReserved')).toBe(false);
  const reserved = advanceBy(start(fireShip), 5, digest);
  const success = advanceBy(reserved, 7, digest);
  expect(success.state.cities[0]).toMatchObject({ populationPersons: 50_445, gold: 10 });
  expect(success.state.units[0]!.troopCount).toBe(355);
  expect(success.state.letters.C).toBe(denied.state.letters.C! - 1);
  const events = success.commits[0]!.events;
  expect(events.filter(e => e.kind === 'musterReserved')).toMatchObject([
    { phase: 'M4', data: { persons: 55, lockedGold: 10, lockedOrders: 1 } },
  ]);
  expect(events.filter(e => e.kind === 'mustered')).toMatchObject([{ phase: 'W0', data: { paid: 10 } }]);
  const restored = restore(save(reserved, digest), rules, digest);
  expect(advanceBy(restored, 7, digest).commits).toEqual(success.commits);
});

describe('ECO-002 quoted recruitment', () => {
  test('G29: reserve 55 people, 10 gold and one letter; only W0 success transfers them', () => {
    const g = deepFreeze(world()), letters = deepFreeze({ C: 1 });
    const extra = { ...order, amount: 6, intentId: 'extra', sequence: 1 };
    const { locks, rejected } = reserveMusters(g, [roster], [extra, order, order], letters, []);
    expect(locks).toHaveLength(1);
    expect(rejected).toEqual([{ id: 'extra', reason: 'CAP_EXCEEDED' }]);
    const lock = locks[0]!;
    expect(lock).toMatchObject({ amount: 55, gold: 10 });
    expect(fulfillMuster(lock, city, unit, roster, 1, true)).toBeNull();
    expect(fulfillMuster(lock, { ...city, gold: 9 }, unit, roster, 1, false)).toBeNull();
    expect(fulfillMuster(lock, city, unit, roster, 0, false)).toBeNull();
    expect([city.populationPersons, unit.troopCount, city.gold, letters.C]).toEqual([50_500, 300, 20, 1]);
    const r = fulfillMuster(lock, city, unit, roster, letters.C, false)!;
    expect([r.city.populationPersons, r.unit.troopCount, r.city.gold, r.letters]).toEqual([50_445, 355, 10, 0]);
    verifyRoster(r.unit, r.roster);
    expect(fulfillMuster(lock, r.city, r.unit, r.roster, 1, false)).toBeNull();
  });

  test('only static quotes are accepted; no price injection or fallback on bound orders', () => {
    for (const price of [{ gold: 1 }, { price: 1 }]) expect(() => parseIntent({ ...order, ...price })).toThrow(/schema/);
    const result = reserveMusters(world(), [roster], [{ ...order, amount: 1 }], { C: 1 }, []);
    expect(result.rejected).toEqual([{ id: 'r', reason: 'NO_QUOTE' }]);
    const poor = { ...world(), cities: [{ ...city, gold: 9 }] };
    expect(reserveMusters(poor, [roster], [order], { C: 1 }, []).rejected[0]?.reason).toBe('INSUFFICIENT_GOLD');
  });

  test('shared city balances count quoted gold and legacy gold separately from persons', () => {
    const g = { ...world(), units: [unit, { ...unit, id: 'v' }], cities: [{ ...city, gold: 14 }] };
    const rows = [roster, { ...roster, unitId: 'v' }];
    const five = { ...order, unitId: 'v', amount: 5, intentId: 'five', sequence: 1 };
    const four = { ...five, amount: 4, intentId: 'four', sequence: 2 };
    const res = reserveMusters(g, rows, [four, five, order], { C: 2 }, []);
    expect(res.rejected).toEqual([{ id: 'five', reason: 'INSUFFICIENT_GOLD' }]);
    expect(res.locks.map(l => [l.amount, l.gold ?? l.amount])).toEqual([[55, 10], [4, 4]]);
    expect(Object.hasOwn(res.locks[1]!, 'gold')).toBe(false);
    expect(reserveMusters(g, rows, [order, four], { C: 1 }, []).rejected[0]?.reason).toBe('QUOTA_SHORT');
  });
});
