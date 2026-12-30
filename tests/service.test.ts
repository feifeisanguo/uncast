import { describe, expect, test } from 'bun:test';
import type { City, Cohort, Roster, Unit } from '../protocol/model.ts';
import { deepFreeze } from '../engine/core/canonical.ts';
import { pursueExit } from '../engine/rules/pursuit.ts';
import { startCare } from '../engine/rules/recovery.ts';
import { rosterTotals, verifyRoster } from '../engine/rules/roster.ts';
import { deliverPrisoners, train, type Custody } from '../engine/rules/service.ts';

const site = { ownerId: 'north', technology: true, region: true, level: 1, damaged: false };
const home: City = deepFreeze({
  id: 'N', ownerId: 'north', capitalId: 'N', agriculture: 0, commerce: 0, grain: 0, gold: 20,
  cityMorale: 60, citySecurity: 70, alienation: 0, shortage: false,
});
const school = deepFreeze({ ...home, trainingSite: site });
const away = deepFreeze({ ...home, id: 'S', ownerId: 'south', capitalId: 'S', gold: 7 });
const unit: Unit = deepFreeze({
  id: 'D', ownerId: 'north', cityId: 'N', rationLineId: 'line', troopCount: 10, morale: 68, routed: 0, deserted: 0,
});
const batch = (id: string, troopCount: number, training: number): Cohort =>
  ({ id, status: 'active', troopCount, training, battleCount: 3 });
const roster = (...cohorts: Cohort[]): Roster => deepFreeze({ unitId: 'D', troopType: 'spear', dead: 0, cohorts });

describe('BTL-016/017 training', () => {
  test('ten active soldiers cost 20; 65 becomes 70 without gaining battles or morale', () => {
    const r = roster(batch('a', 10, 65));
    expect(train(unit, r, school, 20)).toEqual({ roster: roster(batch('a', 10, 70)), paid: 20 });
    expect(unit.morale).toBe(68);
    expect(train(unit, r, school, 19)).toBeNull();
    expect(train(unit, r, school, 20.5)).toBeNull();
    expect(train(unit, roster(batch('a', 10, 100)), school, 20)).toBeNull();
    expect(train({ ...unit, troopCount: 0 }, roster(), school, 20)).toBeNull();
    expect(train({ ...unit, troopCount: 9 }, r, school, 20)).toBeNull();
  });

  test('cap each active batch separately, charge even capped soldiers, leave off-duty history alone', () => {
    const cavalry: Cohort = { ...batch('b', 4, 98), troopType: 'cavalry' };
    const offDuty: Cohort[] = [
      { ...batch('w', 2, 33), status: 'wounded', exitMorale: 40 },
      { ...batch('c', 3, 44), status: 'captured' },
      { ...batch('r', 1, 55), status: 'routed', exitMorale: 0 },
    ];
    const r = roster(batch('a', 5, 60), cavalry, batch('z', 1, 100), ...offDuty);
    const u = { ...unit, routed: 1 };
    const result = train(u, r, school, 20)!;
    expect(result).toEqual({ paid: 20, roster: roster(batch('a', 5, 65), { ...cavalry, training: 100 },
      batch('z', 1, 100), ...offDuty) });
    expect(train(u, roster(batch('a', 10, 100), ...offDuty), school, 20)).toBeNull();
  });

  test('technology and region are independent gates; require a working local facility under own control', () => {
    const r = roster(batch('a', 10, 65));
    for (const change of [{ technology: false }, { region: false }, { level: 0 }, { level: 1.5 },
      { damaged: true }, { ownerId: 'south' }]) {
      expect(train(unit, r, { ...home, trainingSite: { ...site, ...change } }, 20)).toBeNull();
    }
    for (const city of [home, { ...school, ownerId: 'south' }, { ...school, id: 'elsewhere' }]) {
      expect(train(unit, r, city, 20)).toBeNull();
    }
  });
});

// G39: 11 hits on two equal batches leave 89 routed, 3 dead, 6 wounded and one captive per batch.
const exit = deepFreeze(pursueExit({ ...unit, troopCount: 100, morale: 0 },
  roster(batch('a', 50, 60), { ...batch('b', 50, 80), troopType: 'cavalry', battleCount: 4 }), 11, 'battle', 'A'));
const captives = exit.roster.cohorts.filter(c => c.status === 'captured');
const receipt: Custody = deepFreeze({ battleId: 'battle', episodeId: 'exit-1', captorUnitId: 'A', unitId: 'D',
  count: 2, cohortIds: captives.map(c => c.id) });

describe('BTL-018 prisoner delivery', () => {
  test('a total price of 13 moves 20/7 to 7/20, preserves history and only opens rallying once', () => {
    const out = deliverPrisoners(receipt, exit.unit, exit.roster, home, away, 13)!;
    expect(out.payer).toEqual({ ...home, gold: 7 });
    expect(out.payee).toEqual({ ...away, gold: 20 });
    expect(out.unit).toEqual({ ...exit.unit, troopCount: 0, morale: 0, routed: 91 });
    expect(rosterTotals(out.roster)).toEqual({ active: 0, routed: 91, wounded: 6, captured: 0 });
    expect(out.roster).toEqual({ ...exit.roster, dead: 3, cohorts: exit.roster.cohorts.map(c =>
      c.status === 'captured' ? { ...c, status: 'routed', exitMorale: 0 } : c) });
    verifyRoster(out.unit, out.roster);
    const orders = startCare(out.unit, out.roster, 'rally').filter(o => receipt.cohortIds.includes(o.cohortId));
    expect(orders.map(o => [o.pool, o.troopCount, o.progress, o.exitMorale])).toEqual([
      ['routed', 1, 0, 0], ['routed', 1, 0, 0],
    ]);
    expect(deliverPrisoners(receipt, out.unit, out.roster, out.payer, out.payee, 0)).toBeNull();
  });

  test('free release accepts reversed IDs and leaves captives of another battle untouched', () => {
    const old = { ...captives[0]!, id: captives[0]!.id.replace('battle', 'older'), troopCount: 5 };
    const r = deepFreeze({ ...exit.roster, cohorts: [old, ...exit.roster.cohorts] });
    const empty = { ...home, gold: 0 };
    const out = deliverPrisoners({ ...receipt, cohortIds: receipt.cohortIds.toReversed() }, exit.unit, r, empty, away, 0)!;
    expect(out.payer).toEqual(empty);
    expect(out.payee).toEqual(away);
    expect(out.roster.cohorts.filter(c => c.status === 'captured')).toEqual([old]);
    expect(out.unit.routed).toBe(91);
    expect(deliverPrisoners(receipt, out.unit, out.roster, empty, away, 0)).toBeNull();
    expect(deliverPrisoners({ ...receipt, cohortIds: [old.id, captives[1]!.id], count: 6 }, exit.unit, r, home, away, 1)).toBeNull();
  });

  test('reject stale, partial, duplicate and wrong-source receipts, even with a matching subtotal', () => {
    const id = captives[0]!.id;
    const bad: Partial<Custody>[] = [
      { unitId: 'other' }, { battleId: 'other' }, { captorUnitId: 'other' }, { captorUnitId: unit.id },
      { episodeId: '' }, { count: 1 }, { count: 3 }, { count: 0, cohortIds: [] },
      { count: 1, cohortIds: [id] }, { cohortIds: [id, id] }, { cohortIds: [id, 'a'] },
    ];
    for (const change of bad) {
      expect(deliverPrisoners({ ...receipt, ...change }, exit.unit, exit.roster, home, away, 1)).toBeNull();
    }
    const partial = { ...exit.roster, cohorts: exit.roster.cohorts.filter(c => c.id !== id) };
    expect(deliverPrisoners(receipt, exit.unit, partial, home, away, 1)).toBeNull();
  });

  test('a kernel battle ID binds the episode to the initiating attack, not the exchange order', () => {
    const battleId = '["seat","attack-1"]';
    const captured = pursueExit({ ...unit, morale: 0 }, roster(batch('a', 10, 70)), 10, battleId, 'A');
    const row = { ...receipt, battleId, episodeId: 'attack-1',
      cohortIds: captured.roster.cohorts.filter(c => c.status === 'captured').map(c => c.id) };
    expect(deliverPrisoners(row, captured.unit, captured.roster, home, away, 2)?.unit.routed).toBe(2);
    expect(deliverPrisoners({ ...row, episodeId: 'exchange-1' }, captured.unit, captured.roster, home, away, 2)).toBeNull();
  });

  test('require the home receiver, a foreign payee and a fully payable safe integer price', () => {
    for (const city of [{ ...home, id: 'elsewhere' }, { ...home, ownerId: 'third' }]) {
      expect(deliverPrisoners(receipt, exit.unit, exit.roster, city, away, 0)).toBeNull();
    }
    for (const payee of [{ ...away, ownerId: home.ownerId }, { ...away, id: home.id }, { ...away, gold: Number.MAX_SAFE_INTEGER }]) {
      expect(deliverPrisoners(receipt, exit.unit, exit.roster, home, payee, 1)).toBeNull();
    }
    for (const price of [-1, 1.5, 21, NaN, Infinity]) {
      expect(deliverPrisoners(receipt, exit.unit, exit.roster, home, away, price)).toBeNull();
    }
    expect(deliverPrisoners(receipt, exit.unit, exit.roster, home, away, 20)?.payer.gold).toBe(0);
  });
});
