import { describe, expect, test } from 'bun:test';
import { decide, plan, type Observation } from '../engine/ai/decide.ts';
import { rankCampaign, rankCity, rankPersonal, rankStrategy, rankTactics, resolveControl, resolveTactics,
  type BattleSlot, type BattleWindow } from '../engine/ai/strategy.ts';
import { canonical, deepFreeze } from '../engine/core/canonical.ts';
import { fightBattle } from '../engine/rules/battle.ts';
import type { City, Roster, Unit } from '../protocol/model.ts';
import { parseIntent } from '../protocol/validate.ts';

const city = (id: string): City => ({ id, ownerId: 'north', capitalId: 'A', agriculture: 50, commerce: 50,
  grain: 100, gold: 200, cityMorale: 70, citySecurity: 70, alienation: 0, shortage: false });
const unit = (id: string, cityId: string): Unit => ({ id, cityId, ownerId: 'north', rationLineId: id,
  troopCount: 100, morale: 70, deserted: 0, routed: 0 });
function view(): Observation {
  return { seat: { id: 'chief', factionId: 'north', controller: 'ai', role: 'ruler', weeklyActionLimit: 3 },
    domains: ['politics'], weekIndex: 0, cities: [city('A')], units: [unit('a', 'A')], contacts: [], roads: [],
    borders: [], lockedUnitIds: [], recoverableUnitIds: [], peaceFactionIds: [], incidentIds: [] };
}

describe('AI-007..011: authorized alternatives only', () => {
  test('strategy: 6 vs 1, quota and approval are hard constraints', () => {
    const rescue = { id: 'rescue', legal: true, quotaCost: 2, preventsCapitalLoss: true, fulfillsPact: true };
    const options = [rescue, { id: 'goal', legal: true, quotaCost: 1, advancesGoal: true },
      { ...rescue, id: 'forbidden', legal: false, advancesGoal: true }, { id: 'none', legal: true, quotaCost: 0 }];
    expect(rankStrategy(options, 2).map(o => [o.id, o.score])).toEqual([['rescue', 6], ['goal', 1]]);
    expect(rankStrategy(options.reverse(), 1).map(o => o.id)).toEqual(['goal']);
    expect(rankStrategy(options, 0)).toEqual([]);
  });

  test('campaign: 5 vs 3; no invisible ETA, reserve overdraft or borrowed weekly actions', () => {
    const route = { legal: true, passable: true, deadlineWeeks: 2, reserveCost: 1, weeklyCost: 1 };
    const options = [{ ...route, id: 'guard', etaWeeks: 2, restoresSupply: true },
      { ...route, id: 'reinforce', etaWeeks: 1, reserveCost: 0 },
      { ...route, id: 'unknown', restoresSupply: true },
      { ...route, id: 'closed', passable: false, restoresSupply: true, etaWeeks: 0 }];
    expect(rankCampaign(options, 1, 1).map(o => o.score)).toEqual([5, 3]);
    expect(rankCampaign(options, 0, 1).map(o => o.id)).toEqual(['reinforce']);
    expect(rankCampaign(options, 1, 0)).toEqual([]);
  });

  test('city: 5 vs 4, ties by id, isolated cities and insufficient letters', () => {
    const farm = { id: 'farm', legal: true, reachable: true, workCost: 1, feedsShortage: true };
    const options = [farm, { ...farm, id: 'wall', feedsShortage: false, protectsSiege: true },
      { ...farm, id: 'cut', reachable: false, improvesIncome: true }];
    expect(rankCity(options, 1).map(o => o.score)).toEqual([5, 4]);
    expect(rankCity(options, 0)).toEqual([]);
    expect(rankCity([farm, { ...farm, id: 'a' }], 1)[0]?.id).toBe('a');
    expect(rankCity([{ ...farm, quotaCost: 1 }], 1, 0)).toEqual([]);
  });

  test('tactics: 6 vs 1, disabled scoring, invalid choices and exhausted AP', () => {
    const options = [{ id: 'a', legal: true, usesCover: true, moveCost: 1 },
      { id: 'b', legal: true, holdsObjective: true, protectsAlly: true, moveCost: 2 }];
    expect(rankTactics(options, 2).map(o => o.score)).toEqual([6, 1]);
    expect(rankTactics(options.reverse(), 2, false)[0]?.id).toBe('a');
    expect(rankTactics(options, 0)).toEqual([]);
    expect(rankTactics(options.map(o => ({ ...o, legal: false })), 2)).toEqual([]);
  });

  test('personal: 4 vs 2, opinion is not authority', () => {
    const options = [{ id: 'transfer', legal: true, interest: 0, fulfillsDuty: true },
      { id: 'home', legal: true, interest: 5, breaksPromise: true }, { id: 'sign', legal: false, interest: 10 }];
    expect(rankPersonal(options).map(o => [o.id, o.score])).toEqual([['transfer', 4], ['home', 2]]);
    expect(rankPersonal([{ id: 'refuse', legal: true, interest: -1 }])).toEqual([]);
  });
});

describe('AI-001/003/005: seat-scoped planning', () => {
  test('one action, quickest shortage first; no hidden facts, cross-seat WAL or mutation', () => {
    const v = view();
    v.weeklyActionsLeft = 1;
    for (const id of ['B', 'C']) {
      v.cities.push({ ...city(id), shortage: true, grain: 0 });
      v.units.push(unit(id, id));
      v.roads.push({ id, from: 'A', to: id, open: true, cost: id === 'C' ? 1 : 3, penalty: 0 });
    }
    const reversed = structuredClone(v);
    for (const list of Object.values(reversed)) if (Array.isArray(list)) list.reverse();
    const result = plan(deepFreeze(v), null);
    expect(result.orders).toHaveLength(1);
    expect(result.orders[0]).toMatchObject({ kind: 'sendGrain', toCityId: 'C', amount: 12 });
    expect(parseIntent(result.orders[0])).toEqual(result.orders[0]!);
    expect(decide(v)[0]).toMatchObject({ toCityId: 'B' });
    const hidden = { ...reversed, mastermind: 'unknown' };
    expect(plan(hidden, undefined)).toEqual(result);
    expect(plan(v, JSON.parse(canonical(result.memory)))).toEqual(result);
    for (const trigger of ['timeout', 'disconnected', 'staleView'] as const) {
      expect(plan({ ...v, trigger }, result.memory).orders).toEqual([]);
    }
    expect(plan({ ...v, weeklyActionsLeft: 0, lockedUnitIds: ['a'] }, null).orders).toEqual([]);
    expect(plan({ ...v, unavailable: true }, null).orders).toEqual([]);
  });

  test('M2 locks even an empty draft; no late recruitment, false acceptance or stale authority', () => {
    const v = view();
    v.remainingOrders = { A: 1 };
    v.cities[0]!.populationPersons = 50_000;
    const empty = plan({ ...v, trigger: 'timeout' }, undefined);
    expect(plan(v, empty.memory).orders).toEqual([]);
    const first = plan(v, null);
    expect(first.orders[0]).toMatchObject({ kind: 'recruit', amount: 70 });
    expect(first.memory).toMatchObject({ drafts: [canonical(first.orders[0])] });
    expect(plan({ ...v, lockedUnitIds: ['a'] }, first.memory).orders).toEqual([]);
    expect(plan({ ...v, remainingOrders: { A: 0 } }, first.memory).orders).toEqual([]);
    expect(plan({ ...v, weekIndex: 1 }, first.memory)).toEqual({ orders: [], memory: first.memory });
    expect(plan({ ...v, weekIndex: 4 }, empty.memory).orders).toHaveLength(1);
    expect(plan({ ...v, seat: { ...v.seat, id: 'other' } }, empty.memory).orders).toHaveLength(1);
    expect(plan({ ...v, seat: { ...v.seat, controller: 'human' } }, null).orders).toEqual([]);
  });

  test('one quota shared with city options, no signing on the strength of a personal ranking', () => {
    const v = view();
    v.remainingOrders = { A: 1, B: 3 };
    v.monthlyOptions = { factionQuota: 2,
      strategies: [{ id: 'save', legal: true, preventsCapitalLoss: true, quotaCost: 2 }],
      cities: [{ cityId: 'A', id: 'expensive', legal: true, reachable: true, workCost: 1, feedsShortage: true, quotaCost: 1 },
        { cityId: 'A', id: 'wall', legal: true, reachable: true, workCost: 1, protectsSiege: true }],
      personal: [{ id: 'transfer', legal: true, interest: 0, fulfillsDuty: true }] };
    expect(plan(v, null).memory).toMatchObject({ goal: 'save', opinion: null, cityChoices: [{ cityId: 'A', orderId: 'wall' }] });
    const result = plan({ ...v, domains: ['politics', 'life'] }, null);
    expect(result.memory).toMatchObject({ opinion: 'transfer' });
    expect(result.orders).toEqual([]);
    expect(plan({ ...v, domains: [] }, null).memory).toMatchObject({ goal: null, cityChoices: [] });
  });
});

const header = { seatId: 'chief', weekIndex: 0, sequence: 0 };
function slot(unitId: string, formationSlot = 0): BattleSlot {
  return { unitId, seatId: 'chief', active: true, formationSlot, actionPoints: 3, options: [] };
}
function window(slots: BattleSlot[]): BattleWindow {
  return { seatId: 'chief', weekIndex: 0, weeklyActionsLeft: 1, mode: 'auto', scoring: true, slots };
}

describe('AI-001/002/004/006: one side window', () => {
  test('G10: 2 self defenses, 3 maintains, no paid hold and no change to accepted orders', () => {
    const slots = ['a', 'b', 'c', 'd', 'e'].map((id, i) => ({ ...slot(id, i), underAttack: true,
      canDefend: true, actionPoints: i < 2 ? 1 : 0 }));
    const w = { ...window(slots.reverse()), weeklyActionsLeft: 0, activeTemplateIds: ['p', 'q'] };
    const result = resolveTactics(deepFreeze(w));
    expect(result.map(d => d.kind)).toEqual(['selfDefense', 'selfDefense', 'maintain', 'maintain', 'maintain']);
    expect(result.every(d => d.weeklyCost === 0)).toBe(true);
    for (const trigger of ['timeout', 'disconnected'] as const) {
      expect(resolveTactics({ ...w, trigger, activeTemplateIds: [] })).toEqual(result);
    }
    const locked = { ...header, kind: 'hold' as const, unitId: 'x', intentId: 'old' };
    expect(resolveTactics({ ...w, slots: [{ ...slot('x'), locked }, { ...slot('y'), active: false },
      { ...slot('z'), seatId: 'other' }, { ...slots[4]!, forced: true }] }).map(d => d.kind)).toEqual(['maintain', 'order']);
  });

  test('policy outranks enabled template; lost AP or disabled template cannot authorize an attack', () => {
    const s = slot('a');
    s.options = [{ id: 'hold', legal: true, source: 'policy', usesCover: true, moveCost: 0, actionCost: 1,
      intent: { ...header, intentId: 'hold', kind: 'hold', unitId: 'a' } },
    { id: 'attack', legal: true, source: 'template', templateId: 'rush', holdsObjective: true, moveCost: 2, actionCost: 1,
      intent: { ...header, intentId: 'attack', kind: 'attack', attackerUnitId: 'a', targetUnitId: 'd' } }];
    const w = { ...window([s]), activeTemplateIds: ['rush'] };
    expect(resolveTactics(w)[0]).toMatchObject({ source: 'policy' });
    s.options[0]!.legal = false;
    expect(resolveTactics(w)[0]).toMatchObject({ source: 'template' });
    expect(resolveTactics(window([s]))[0]?.kind).toBe('maintain');
    s.actionPoints = 2;
    expect(resolveTactics(w)[0]?.kind).toBe('maintain');
  });

  test('G21: identical authorized attacks feed the same battle resolver; only the manual source costs WAL', () => {
    const s = slot('a');
    s.manualId = 'hit';
    s.options = [{ id: 'hit', legal: true, holdsObjective: true, moveCost: 1, actionCost: 1,
      intent: { ...header, intentId: 'hit', kind: 'attack', attackerUnitId: 'a', targetUnitId: 'd' } }];
    const roster = (unitId: string, troopType: Roster['troopType']): Roster => ({ unitId, troopType, dead: 0,
      cohorts: [{ id: unitId, status: 'active', troopCount: 100, training: 50, battleCount: 0 }] });
    function run(mode: BattleWindow['mode']) {
      const choice = resolveTactics({ ...window([s]), mode, weeklyActionsLeft: mode === 'manual' ? 1 : 0 })[0];
      if (choice?.kind !== 'order' || choice.intent.kind !== 'attack') throw Error('missing attack');
      const { attackerUnitId, targetUnitId, intentId } = choice.intent;
      const outcome = fightBattle({ battleId: intentId, attacker: unit(attackerUnitId, 'A'),
        defender: { ...unit(targetUnitId, 'D'), ownerId: 'south' }, attackerRoster: roster(attackerUnitId, 'spear'),
        defenderRoster: roster(targetUnitId, 'cavalry'), coefficients: { baseDamagePermille: 100, deadPermille: 300, woundedPermille: 700 } });
      return { cost: choice.weeklyCost, outcome };
    }
    const manual = run('manual'), auto = run('auto');
    expect([manual.cost, auto.cost]).toEqual([1, 0]);
    expect(auto.outcome).toEqual(manual.outcome);
    expect(auto.outcome).toMatchObject({ defenderLoss: 12, attackerLoss: 9 });
    expect(resolveTactics({ ...window([s]), mode: 'manual', weeklyActionsLeft: 0 })[0]?.kind).toBe('maintain');
  });

  test('G30: side wave before sequence, not arrival or formation order', () => {
    function manual(id: string, sequence: number, sideWave: number): BattleSlot {
      return { ...slot(id), manualId: id, sideWave, options: [{ id, legal: true, actionCost: 1, moveCost: 0,
        intent: { ...header, sequence, intentId: id, unitId: id, kind: 'hold' } }] };
    }
    const slots = [manual('Y', 1, 2), manual('X', 2, 1)];
    const w = { ...window(slots), mode: 'manual' as const };
    const first = resolveTactics(w);
    expect(first.map(d => [d.unitId, d.kind, d.weeklyCost])).toEqual([['X', 'order', 1], ['Y', 'maintain', 0]]);
    slots.reverse();
    expect(resolveTactics(w)).toEqual(first);
    slots[1]!.sideWave = 1;
    expect(resolveTactics(w).map(d => d.weeklyCost)).toEqual([0, 1]);
  });

  test('control uses recorded order, one grace period, authorized tie and frozen authority', () => {
    const people = ['b', 'a'].map(seatId => ({ seatId, factionId: 'north', online: true, requested: true,
      authorized: true, councilRank: 1, seatRank: 1 }));
    people.push({ ...people[0]!, seatId: 'foreign', factionId: 'east', councilRank: 0 });
    const events = [{ seq: 3, kind: 'graceExpired' }, { seq: 1, kind: 'disconnect' },
      { seq: 2, kind: 'disconnect' }, { seq: 4, kind: 'return' }] as const;
    const result = resolveControl('chief', 'north', events, people);
    expect(result).toEqual({ mode: 'proxy', controllerId: 'a', graceSeconds: 60, returnNextWindow: true });
    expect(resolveControl('chief', 'north', [...events].reverse(), people.reverse())).toEqual(result);
    expect(resolveControl('chief', 'north', events, []).mode).toBe('ai');
    expect(resolveControl('chief', 'north', [...events, { seq: 5, kind: 'deadline' }], []).mode).toBe('basic');
    expect(resolveControl('chief', 'north', [...events, { seq: 5, kind: 'authorityLost' }], []).mode).toBe('frozen');
  });
});

