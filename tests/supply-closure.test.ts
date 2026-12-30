import { expect, test } from 'bun:test';
import { advance, advanceBy, createWorld, restore, save, schedule } from '../engine/core/kernel.ts';
import { compileRuleset } from '../engine/plugin-host/compiler.ts';
import { summarizeCorps } from '../engine/rules/corps.ts';
import { appointedEfficiency } from '../engine/rules/domain.ts';
import type { Ration, Script } from '../protocol/model.ts';
import { digest } from '../simulator/cli.ts';

import {loadRuleset} from '../simulator/loader.ts';
const standard=await loadRuleset('.','standard',digest);
const policy=standard.packs.find(p=>p.manifest.id===standard.bindings['gameplay.policy'])!;
// Explicit trial coefficients plus the same policy provider as the primary preset.
const rules = compileRuleset([policy,{
  manifest: {
    id: 'supply-trial', version: '1.0.0', protocolVersion: 1, description: 'ECO-004/005 supply vectors.',
    state: { tier: 'L0' }, modules: { content: { entry: 'rates.json' }, rules: { entry: 'rules.json', runtime: 'declarative' } },
    capabilities: { read: ['city', 'unit'], propose: ['produce', 'feed', 'attrition', 'alienation'] },
  },
  files: {
    'rates.json': { yieldRate: 6, grainPerThousand: 40, desertionPermille: 40, hungerLoss: 6, cityMoraleLoss: 2 },
    'rules.json': [
      { hook: 'M4.production', op: 'production' }, { hook: 'W2.ration', op: 'ration' },
      { hook: 'W5.attrition', op: 'attrition' }, { hook: 'C3.governance', op: 'governance' },
    ],
  },
}], { id: 'trial', plugins: ['supply-trial',policy.manifest.id], bindings: {'gameplay.policy':policy.manifest.id} }, digest);

function fixture(agriculture: number, grain: number): Script {
  return {
    domains: ['economy'], facts: [], intents: [],
    genesis: {
      worldId: 'trial', worldSeed: 'seed', randomProfile: 'zero', roads: [], units: [],
      cities: [{ id: 'X', ownerId: 'F', capitalId: 'X', agriculture, commerce: 0, grain, gold: 0,
        cityMorale: 100, citySecurity: 100, alienation: 0, shortage: false }],
      seats: [{ id: 'ruler', factionId: 'F', role: 'ruler', weeklyActionLimit: 6 }],
    },
  };
}

test('G07 ECO-004: four W2 deposits, fourth-week replay and C2/C6 close on the same 103 grain', () => {
  const script = fixture(19, 0);
  script.intents.push({ kind: 'act', domain: 'economy', action: 'policy', intentId: 'transport', seatId: 'ruler',
    weekIndex: 0, sequence: 0, args: { cityId: 'X', policy: 'transport' } });
  let session = createWorld(script, rules, digest);
  const stocks: number[] = [];
  for (const phase of schedule) {
    if (phase === 'C1') break;
    session = advance(session, digest);
    if (phase === 'W6') stocks.push(session.state.cities[0]!.grain);
  }
  expect(session.state.plans).toEqual([{ cityId: 'X', grain: [25, 25, 25, 28], gold: [0, 0, 0, 0] }]);
  expect(stocks).toEqual([25, 50, 75, 103]);
  expect(session.commits.map(c => c.events.filter(e => e.phase === 'W2' && e.kind === 'produced').map(e => e.data)))
    .toEqual([25, 25, 25, 28].map(grain => [{ cityId: 'X', grain, gold: 0 }]));
  const month = advanceBy(session, schedule.length - session.steps, digest);
  expect(month.commits.map(c => c.kind)).toEqual(['week', 'week', 'week', 'week', 'month']);
  const close = month.commits.at(-1)!;
  expect(close.weekRefs).toEqual(session.commits.map(c => c.hash));
  expect(close.events.filter(e => e.kind === 'produced')).toHaveLength(0);
  expect(close.events.filter(e => e.phase === 'C2' && e.kind === 'balanceChecked').map(e => e.data))
    .toContainEqual({ monthIndex: 0, accountId: 'city:X', assetId: 'grain', actualClose: 103, available: 103 });
  expect(month.state.cities[0]!.grain).toBe(103);
  expect(month.state.balances.food).toBe(103);
  const beforeFourth = advanceBy(createWorld(script, rules, digest), schedule.lastIndexOf('W0'), digest);
  expect(beforeFourth.state.cities[0]!.grain).toBe(75);
  const replay = advanceBy(restore(save(beforeFourth, digest), rules, digest), schedule.length - beforeFourth.steps, digest);
  expect(replay.commits).toEqual(month.commits);
  expect(replay.state.cities[0]!.grain).toBe(103);
});

test('G27 ECO-005/WAR-003: one city, one debit; corps summarize the original unit shares only', () => {
  const script = fixture(0, 1);
  script.genesis.units = ['z', 'a'].map(id => ({ id, rationLineId: id, cityId: 'X', ownerId: 'F', troopCount: 25,
    morale: 70, deserted: 0, routed: 0 }));
  const run = () => advanceBy(createWorld(script, rules, digest), schedule.indexOf('W6') + 1, digest);
  const week = run();
  const bills = week.commits[0]!.events.filter(e => e.phase === 'W2' && e.kind === 'fed');
  expect(bills).toHaveLength(1);
  const bill = bills[0]!.data as Ration & { cityId: string };
  expect(bill).toEqual({ cityId: 'X', need: 2, paid: 1, wasteMilli: 0, shares: [
    { id: 'a', needMilli: 1000, paidMilli: 1000, hungry: false },
    { id: 'z', needMilli: 1000, paidMilli: 0, hungry: true },
  ] });
  const unpaid = { needMilli: 1000, paidMilli: 0, shortfallMilli: 1000 };
  const paid = { needMilli: 1000, paidMilli: 1000, shortfallMilli: 0 };
  const corps = { A: ['z'], B: ['a'] };
  const totals = summarizeCorps(corps, bill);
  expect(totals).toEqual([{ forceId: 'A', ...unpaid }, { forceId: 'B', ...paid }]);
  expect(summarizeCorps(corps, bill)).toEqual(totals);
  expect(summarizeCorps({ B: ['z'], A: ['a'] }, bill)).toEqual([{ forceId: 'A', ...paid }, { forceId: 'B', ...unpaid }]);
  expect(summarizeCorps({ A: ['z', 'a'] }, bill)).toEqual([{ forceId: 'A', needMilli: 2000, paidMilli: 1000, shortfallMilli: 1000 }]);
  expect(() => summarizeCorps({ A: ['a', 'z'], B: ['a'] }, bill)).toThrow('RATION_MISMATCH');
  expect(() => summarizeCorps({ A: ['z'] }, bill)).toThrow('RATION_MISMATCH');
  expect(week.state.cities[0]).toMatchObject({ grain: 0, shortage: true });
  expect(week.state.balances.food).toBe(0);
  script.genesis.units.reverse();
  expect(run().commits).toEqual(week.commits);
});

const passes = ['A', 'B', 'C', 'D'].map((from, i) => ({ id: from, from, to: 'BCDX'[i]!,
  terrain: 'pass' as const, cost: 1, open: true }));
const appointed = { politics: 100, loyalty: 80, governmentClarity: 80 };

test('G41 GOV-001: an appointed governor and four actual pass segments generate the factors', () => {
  const city = { ...fixture(0, 0).genesis.cities[0]!, capitalId: 'A' };
  expect(appointedEfficiency(city, appointed, passes)).toMatchObject({
    localBase: 100, executionAbility: 100, executionPermille: 1080, pathPermille: 800,
    governanceEfficiencyPermille: 864, tier: '畅通', autonomous: false,
  });
  expect(appointedEfficiency(city, appointed, passes.map(r => r.from === 'B' ? { ...r, terrain: 'plain' } : r)))
    .toMatchObject({ pathPermille: 850, governanceEfficiencyPermille: 918 });
  expect(appointedEfficiency(city, appointed, passes.map(r => ({ ...r, open: r.from !== 'B' }))))
    .toMatchObject({ governanceEfficiencyPermille: 250, autonomous: true });
  expect(appointedEfficiency({ ...city, alienation: 40 }, appointed, passes)).toMatchObject({ executionPermille: 1030 });
  expect(appointedEfficiency(city, { ...appointed, loyalty: 79, governmentClarity: 79 }, passes))
    .toMatchObject({ executionPermille: 1000, governanceEfficiencyPermille: 800 });
  expect(appointedEfficiency({ ...city, cityMorale: 50, citySecurity: 75 }, { ...appointed, politics: 85 }, passes))
    .toMatchObject({ localBase: 60, executionAbility: 80, executionPermille: 1000 });
});
