import { describe, expect, test } from 'bun:test';
import type { Cohort, Roster, Unit } from '../protocol/model.ts';
import { canonical, deepFreeze } from '../engine/core/canonical.ts';
import { feed } from '../engine/rules/domain.ts';
import { advanceCare, finishCare, isReady, rest, startCare, type CareOrder } from '../engine/rules/recovery.ts';
import { rosterTotals, verifyRoster } from '../engine/rules/roster.ts';

const unit = (troopCount: number, morale: number, routed = 0): Unit => deepFreeze({
  id: 'u', ownerId: 'north', cityId: 'C', rationLineId: 'line', troopCount, morale, routed, deserted: 0,
});
const roster = (...cohorts: Cohort[]): Roster => deepFreeze({ unitId: 'u', troopType: 'spear', dead: 0, cohorts });
const active = (troopCount: number): Cohort => ({ id: 'a', status: 'active', troopCount, training: 60, battleCount: 1 });
const wound = (troopCount: number, exitMorale: number): Cohort => ({
  id: 'w', status: 'wounded', troopCount, training: 80, battleCount: 3, exitMorale,
});
const twoWeeks = (order: CareOrder) => advanceCare(advanceCare(order, true), true);

describe('BTL-016/018 batch recovery proposals', () => {
  test('W0 snapshots only recoverable batches, in stable ID order, as JSON', () => {
    const u = unit(3, 61, 4);
    const ignored = [active(3), { ...active(2), id: 'old', status: 'wounded' },
      { ...active(1), id: 'c', status: 'captured' }] satisfies Cohort[];
    expect(startCare(unit(3, 61), roster(...ignored), 'e')).toEqual([]);
    const r = roster(wound(2, 40), ...ignored, { ...active(4), id: 'r', status: 'routed' });
    const orders = startCare(u, r, 'e');
    expect(orders).toEqual([
      { unitId: 'u', cohortId: 'r', episodeId: 'e', pool: 'routed', troopCount: 4, exitMorale: 0, progress: 0 },
      { unitId: 'u', cohortId: 'w', episodeId: 'e', pool: 'wounded', troopCount: 2, exitMorale: 40, progress: 0 },
    ]);
    expect(JSON.parse(canonical(orders))).toEqual(orders);
    expect(startCare(u, roster(...r.cohorts.toReversed()), 'e')).toEqual(orders);
  });

  test('invalid progress and inconsistent rosters fail closed; stale orders never activate legacy wounds or captives', () => {
    const u = unit(0, 0);
    const r = roster(wound(2, 40));
    const order = startCare(u, r, 'e')[0]!;
    expect(() => startCare(unit(1, 40), r, 'e')).toThrow('ROSTER_UNIT_SUM');
    expect(() => startCare(u, roster(wound(2, 101)), 'e')).toThrow('INVALID_EXIT_MORALE');
    expect(() => advanceCare({ ...order, progress: -1 }, true)).toThrow('INVALID_CARE_PROGRESS');
    expect(finishCare(u, r, { ...order, progress: 3 }, 4)).toBeNull();
    for (const status of ['wounded', 'captured'] as const) {
      const changed = roster({ ...active(2), id: 'w', status });
      expect(finishCare(u, changed, twoWeeks(order), 4)).toBeNull();
    }
  });

  test('W2 shared line: only full supply and uninterrupted care advance W5, ready stays capped', () => {
    const u = unit(60, 20);
    const r = roster(active(60), wound(40, 50));
    const order = deepFreeze(startCare(u, r, 'e')[0]!);
    const line = [u, { ...u, id: 'care', troopCount: order.troopCount }];
    const full = feed(line, 3, 30);
    const short = feed(line, 2, 30);
    expect(full.need).toBe(3);
    expect(short.shares.every(s => s.hungry)).toBe(true);
    const first = deepFreeze(advanceCare(order, full.paid === full.need));
    expect(first.progress).toBe(1);
    const paused = advanceCare(first, short.paid === short.need);
    expect(paused).toEqual(first);
    expect(finishCare(u, r, paused, 80)).toBeNull();
    const ready = advanceCare(advanceCare(paused, false), true);
    expect(ready.progress).toBe(2);
    expect(isReady(ready)).toBe(true);
    expect(advanceCare(ready, true)).toEqual(ready);
    expect(advanceCare(ready, false)).toEqual(ready);
    expect(finishCare(u, r, ready, 80)?.unit).toEqual(unit(100, 32));
  });

  test('zero morale wounds heal before rallying; no intermediate transfer or partial payment', () => {
    const u = unit(0, 0);
    const r = roster(wound(6, 0));
    const healed = twoWeeks(startCare(u, r, 'e')[0]!);
    expect(isReady(healed)).toBe(false);
    expect(finishCare(u, r, healed, 18)).toBeNull();
    const third = advanceCare(advanceCare(healed, false), true);
    expect(third.progress).toBe(3);
    expect(finishCare(u, r, third, 18)).toBeNull();
    const ready = deepFreeze(advanceCare(third, true));
    expect(isReady(ready)).toBe(true);
    expect(finishCare(u, r, ready, 17)).toBeNull();
    const out = finishCare(u, r, ready, 18)!;
    expect(out.paid).toBe(18);
    expect(out.unit).toEqual(unit(6, 10));
    expect(out.roster.cohorts).toEqual([{ id: 'w', status: 'active', troopCount: 6, training: 80, battleCount: 3 }]);
    verifyRoster(out.unit, out.roster);
  });

  test('routed 89 return once for 89 gold; dead, captive and injured remain in their own pools', () => {
    const u = unit(0, 0, 89);
    const r = deepFreeze({ ...roster({ ...active(89), id: 'r', status: 'routed', exitMorale: 0 },
      wound(6, 0), { ...active(2), id: 'c', status: 'captured' }), dead: 3 });
    const ready = twoWeeks(startCare(u, r, 'e')[0]!);
    expect(finishCare(u, r, ready, 88)).toBeNull();
    const out = finishCare(u, r, ready, 89)!;
    expect(out.paid).toBe(89);
    expect(out.unit).toEqual(unit(89, 10));
    expect(rosterTotals(out.roster)).toEqual({ active: 89, wounded: 6, captured: 2, routed: 0 });
    expect(out.roster.dead).toBe(3);
    expect(out.roster.cohorts[0]).toEqual({ ...active(89), id: 'r' });
    verifyRoster(out.unit, out.roster);
    expect(finishCare(out.unit, out.roster, ready, 89)).toBeNull();
  });

  test('positive wound keeps its ID and history, floors weighted morale, rejects replay and stale snapshots', () => {
    const u = unit(3, 61, 4);
    const routed: Cohort = { ...active(4), id: 'z', status: 'routed' };
    const r = roster(active(3), wound(2, 40), routed);
    const ready = deepFreeze(twoWeeks(startCare(u, r, 'e')[0]!));
    expect(finishCare(u, r, ready, 3)).toBeNull();
    expect(finishCare(u, r, { ...ready, unitId: 'other' }, 4)).toBeNull();
    expect(finishCare(u, r, { ...ready, cohortId: 'z' }, 4)).toBeNull();
    expect(finishCare(u, roster(active(3), wound(1, 40), routed), ready, 4)).toBeNull();
    expect(finishCare(u, roster(active(3), wound(2, 0), routed), ready, 4)).toBeNull();
    const out = finishCare(u, r, ready, 4)!;
    expect(out.paid).toBe(4);
    expect(out.unit).toEqual(unit(5, 52, 4)); // floor((3 × 61 + 2 × 40) / 5)
    expect(out.roster).toEqual(roster(active(3), { id: 'w', status: 'active', troopCount: 2, training: 80, battleCount: 3 }, routed));
    verifyRoster(out.unit, out.roster);
    expect(finishCare(out.unit, out.roster, ready, 4)).toBeNull();
    expect(finishCare(out.unit, out.roster, { ...ready, episodeId: 'other' }, 4)).toBeNull();
  });
});

describe('BTL-017 whole-unit rest', () => {
  test('charges active strength once, caps gains at 70 and rejects empty or ineffective rest', () => {
    expect(rest(unit(10, 60, 2), 10)).toEqual({ unit: unit(10, 68, 2), paid: 10 });
    expect(rest(unit(10, 68), 10)).toEqual({ unit: unit(10, 70), paid: 10 });
    expect(rest(unit(10, 68), 9)).toBeNull();
    expect(rest(unit(10, 70), 10)).toBeNull();
    expect(rest(unit(10, 80), 10)).toBeNull();
    expect(rest(unit(0, 0, 10), 10)).toBeNull();
  });
});
