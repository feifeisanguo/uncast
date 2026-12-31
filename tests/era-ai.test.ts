import { expect, test } from 'bun:test';
import { eraOrders, type WorksView } from '../engine/ai/era.ts';
import { decide, type Observation } from '../engine/ai/decide.ts';
import { deepFreeze } from '../engine/core/canonical.ts';
import { parseIntent } from '../protocol/validate.ts';
import { signature } from '../protocol/actions.ts';

import { gather } from '../engine/core/front.ts';
import { createWorld } from '../engine/core/kernel.ts';
import { loadRuleset } from '../simulator/loader.ts';
import { digest } from '../simulator/cli.ts';
import { chronicle } from '../simulator/chronicle.ts';
import type { EconomyState } from '../engine/rules/economy.ts';

test('VIEW-001: no works in yellow; private tech and stale grants cannot supply a study', async () => {
  for (const preset of ['yellow', 'historical']) {
    const rules = await loadRuleset('.', preset, digest);
    const world = createWorld(chronicle(rules, ['f552']).script, rules, digest).state;
    const run = (state: typeof world) => gather(state, [], [], 30).filter(i => i.kind === 'act' && i.domain === 'economy');
    const orders = run(structuredClone(world));
    expect(orders.some(i => i.seatId === 'f552')).toBeFalse();
    if (preset === 'yellow') {
      expect(orders).toEqual([]);
      continue;
    }
    const ai = world.seats.filter(s => s.controller === 'ai' && s.role === 'ruler');
    expect(orders.map(i => i.seatId).sort()).toEqual(ai.map(s => s.id).sort());
    const other = structuredClone(world);
    const economy = other.domains.economy as EconomyState;
    for (const row of economy.tech) if (row.factionId === 'f552') row.unlockedWeek = 0;
    expect(run(other)).toEqual(orders);
    economy.grants = [];
    expect(run(other)).toEqual([]);
  }
});

function fixture() {
  const view: Observation = {
    seat: { id: 'lord', characterId: 'p', controller: 'ai', factionId: 'north', role: 'ruler', weeklyActionLimit: 2 },
    domains: ['economy'], weekIndex: 0, borders: [], roads: [], incidentIds: [], contacts: [], peaceFactionIds: [],
    lockedUnitIds: [], recoverableUnitIds: [], cities: [{ id: 'A', capitalId: 'A', ownerId: 'north', grain: 6, gold: 180,
      cityMorale: 70, citySecurity: 70, agriculture: 50, commerce: 50, alienation: 0, shortage: false,
      trainingSite: { region: true, ownerId: 'north', technology: false, level: 1, damaged: false } }],
    units: [{ id: 'u', ownerId: 'north', cityId: 'A', morale: 80, rationLineId: 'u', troopCount: 100, deserted: 0, routed: 0 }],
  };
  const node = (id: string, requires: string | null) => ({ id, name: id, chain: id, requires, cost: 100, rate: 25,
    progress: 0, unlocked: false, active: false });
  const works: WorksView = { equipped: [], nodes: [node('a', null), node('boat', null), node('tower', 'boat')], gear: [
    { id: 'fleet', name: 'F', kind: 'fleet', node: 'boat', terrain: 'water', cities: ['A'], gold: 180, training: 4 },
    { id: 'archers', name: 'B', kind: 'special', node: 'a', terrain: 'land', cities: ['B'], gold: 100, training: 8 },
  ] };
  return { view, works };
}

test('AI-005: one original study, only the published prerequisite, never a speculative equip', () => {
  const { view, works } = fixture();
  const orders = eraOrders(view, works, []);
  expect(orders).toHaveLength(1);
  expect(orders[0]).toMatchObject({ kind: 'act', domain: 'economy', action: 'study', args: { nodeId: 'boat', method: 'original' } });
  expect(signature(orders[0]!)).toMatchObject({ phase: 'M4', wal: 0 });
  expect(parseIntent(orders[0])).toEqual(orders[0]!);
  works.nodes[1]!.active = true;
  works.nodes[1]!.progress = 100;
  expect(eraOrders(view, works, [])).toEqual([]);
  works.nodes[1]!.active = false;
  works.gear[0]!.node = 'tower';
  expect(eraOrders(view, works, [])).toEqual(orders);
  works.nodes[1]!.unlocked = true;
  expect(eraOrders(view, works, [])[0]?.args.nodeId).toBe('tower');
  expect(eraOrders({ ...view, weekIndex: 1 }, works, [])).toEqual([]);
});

test('AI-001: local gear, exact gold, two weeks of food, one WAL, stable frozen projections', () => {
  const { view, works } = fixture();
  view.weekIndex = 5;
  works.nodes[1]!.unlocked = true;
  works.nodes[0]!.unlocked = true;
  const reversed = structuredClone(works);
  reversed.nodes.reverse(); reversed.gear.reverse();
  const orders = eraOrders(deepFreeze(view), deepFreeze(works), []);
  expect(orders).toHaveLength(1);
  expect(orders[0]).toMatchObject({ action: 'equip', args: { cityId: 'A', unitId: 'u', gearId: 'fleet' } });
  expect(parseIntent(orders[0])).toEqual(orders[0]!);
  expect(signature(orders[0]!)).toMatchObject({ phase: 'W0', wal: 1 });
  expect(eraOrders(view, reversed, [])).toEqual(orders);
  expect(eraOrders(view, works, [], 2)).toEqual([]);
  expect(eraOrders(view, works, [], 1)).toEqual(orders);
  reversed.gear[0]!.cities = ['A']; reversed.gear[1]!.cities = ['B'];
  expect(eraOrders(view, reversed, [])[0]?.args.gearId).toBe('archers');
  reversed.equipped.push({ unitId: 'u', gearId: 'fleet' });
  expect(eraOrders(view, reversed, [])).toEqual([]);
  for (const patch of [{ gold: 179 }, { grain: 5 }, { shortage: true }, { ownerId: 'south' },
    { trainingSite: { ...view.cities[0]!.trainingSite!, damaged: true } }]) {
    expect(eraOrders({ ...view, cities: [{ ...view.cities[0]!, ...patch }] }, works, [])).toEqual([]);
  }
});

test('AI-003: no proxy spending, military commitments take priority', () => {
  const { view, works } = fixture();
  works.nodes[1]!.unlocked = true;
  for (const patch of [{ domains: [] }, { unavailable: true }, { weeklyActionsLeft: 0 }, { trigger: 'timeout' as const },
    { seat: { ...view.seat, controller: 'human' as const } }, { seat: { ...view.seat, role: 'governor' as const } }]) {
    expect(eraOrders({ ...view, ...patch }, works, [])).toEqual([]);
  }
  view.weekIndex = 1;
  for (const patch of [{ lockedUnitIds: ['u'] }, { recoverableUnitIds: ['u'] }, { grainPerThousand: 40 },
    { units: [{ ...view.units[0]!, ownerId: 'other' }] }]) expect(eraOrders({ ...view, ...patch }, works, [])).toEqual([]);
  view.contacts.push({ unitId: 'enemy', cityId: 'B', factionId: 'south', strengthBand: 100, defenseKnown: false });
  view.borders.push({ id: 'AB', fromCityId: 'A', toCityId: 'B' });
  const drafts = decide(view);
  expect(drafts[0]?.kind).toBe('attack');
  expect(eraOrders(view, works, drafts)).toEqual([]);
  expect(eraOrders({ ...view, weeklyActionsLeft: 1 }, works, [{ ...drafts[0]!, kind: 'investigate', incidentId: 'i' }])).toEqual([]);
});
