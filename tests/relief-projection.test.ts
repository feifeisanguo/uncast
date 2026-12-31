import {expect, test} from 'bun:test';
import {advanceBy, createWorld, enqueue, project, projectEvents, restore, save} from '../engine/core/kernel.ts';
import type {Script} from '../protocol/model.ts';
import {digest} from '../simulator/cli.ts';
import {loadRuleset} from '../simulator/loader.ts';

const rules = await loadRuleset('.', 'standard', digest);
const original: Script = await Bun.file('scenarios/relief.json').json();
const player = 'commander';

// Same business inputs, different office. The original scenario is not a transport log.
test('VIEW-001: a declared office enables weekly supply evidence without changing settlement', () => {
  const input = structuredClone(original);
  input.genesis.seats.find(s => s.id === player)!.role = 'ruler';
  const orders = input.intents;
  input.intents = [];
  const old = advanceBy(createWorld(original, rules, digest), 39, digest);
  const start = createWorld(input, rules, digest);
  const prepared = enqueue(start, orders, digest);
  expect(projectEvents(advanceBy(prepared, 11, digest), player)).toEqual([]);
  const week = advanceBy(prepared, 12, digest);
  const end = advanceBy(restore(save(week, digest), rules, digest), 27, digest);
  expect(end.commits.map(c => c.kind)).toEqual(['week', 'week', 'week', 'week', 'month']);
  expect(project(end, player)).toEqual(project(old, player));
  expect(projectEvents(old, player)).toMatchObject([{kind: 'accepted', data: {remaining: 2}}]);
  expect(projectEvents(end, 'observer')).toEqual([]);
  const events = projectEvents(end, player) as {kind: string; weekIndex: number; data: Record<string, unknown>}[];
  expect(events.filter(e => e.kind === 'fed' && e.data.cityId === 'C')
    .map(e => [e.weekIndex, e.data.need, e.data.paid])).toEqual([[0, 3, 0], [1, 3, 0], [2, 3, 3], [3, 3, 3]]);
  const transport = events.filter(e => ['dispatched', 'delivered'].includes(e.kind));
  expect(transport.map(e => [e.weekIndex, e.kind, e.data.amount])).toEqual([[0, 'dispatched', 12], [2, 'delivered', 12]]);
  for (const e of transport) {
    expect(e.data).toEqual({fromCityId: 'A', toCityId: 'C', amount: 12, dueWeekIndex: 2});
  }
  expect(projectEvents(end, player, projectEvents(week, player).length)).toEqual(events.filter(e => e.weekIndex > 0));
  expect(() => restore({...save(end, digest), version: 'd4.10'}, rules, digest)).toThrow('RULESET_MISMATCH');
});

test('INTENT-001: equal shipments remain separate facts, not additional inferred order references', () => {
  const input = structuredClone(original);
  input.genesis.seats.find(s => s.id === player)!.role = 'ruler';
  const shipment = input.intents[0]!;
  if (shipment.kind !== 'sendGrain') throw Error('Expected the relief fixture');
  const first = {...shipment, amount: 6};
  const second = {...first, sequence: 1, intentId: 'second'};
  const run = (intents: Script['intents']) => advanceBy(createWorld({...input, intents}, rules, digest), 39, digest);
  const end = run([first, second]);
  expect(run([second, first, first]).commits).toEqual(end.commits);
  const events = projectEvents(end, player) as {kind: string; data: Record<string, unknown>}[];
  for (const kind of ['dispatched', 'delivered']) {
    const rows = events.filter(e => e.kind === kind);
    expect(rows.map(e => e.data.amount)).toEqual([6, 6]);
    expect(rows[0]!.data).toEqual(rows[1]!.data);
  }
  expect(project(end, player).cities.find(c => c.id === 'C')?.grain).toBe(6);
});
