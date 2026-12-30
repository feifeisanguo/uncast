import {actionSchema,signatures} from '../protocol/actions.ts';
import { describe, expect, test } from 'bun:test';
import type { City, Fact, Genesis, Intent, Script } from '../protocol/model.ts';
import { parseFact, parseGenesis, parseIntent, parseScript } from '../protocol/validate.ts';

const capital: City = {
  id: 'A', ownerId: 'north', capitalId: 'A', agriculture: 100, commerce: 0, grain: 0, gold: 0,
  cityMorale: 0, citySecurity: 100, alienation: 0, shortage: false,
};
const unit = { id: 'U', cityId: 'B', ownerId: 'north', rationLineId: 'origin', troopCount: 100, morale: 70, deserted: 0, routed: 0 };
const road = { id: 'AB', from: 'A', to: 'B', cost: 1, penalty: 0, open: true };
const seat = { id: 'S', factionId: 'north', weeklyActionLimit: 1 };
const genesis: Genesis = {
  worldId: 'world.1', worldSeed: 'A_0-z', randomProfile: 'zero',
  cities: [
    { ...capital, id: 'B' }, capital,
    { ...capital, id: 'C', ownerId: 'south', capitalId: 'C' },
  ],
  units: [unit], roads: [road], seats: [seat, { id: 'T', factionId: 'south', weeklyActionLimit: 9 }],
};
const hold: Intent = { intentId: 'h', seatId: 'S', weekIndex: 0, sequence: 0, kind: 'hold', unitId: 'U' };
const send: Intent = {
  intentId: 'g', seatId: 'S', weekIndex: 0, sequence: 1, kind: 'sendGrain', fromCityId: 'A', toCityId: 'B', amount: 1,
};
const recover: Extract<Intent, { kind: 'recover' }> = { ...hold, kind: 'recover', intentId: 'r' };
const rest: Extract<Intent, { kind: 'rest' }> = { ...hold, kind: 'rest', intentId: 's' };
const attack: Intent = {
  intentId: 'a', seatId: 'S', weekIndex: 0, sequence: 2, kind: 'attack', attackerUnitId: 'U', targetUnitId: 'V',
};
const border = { id: 'BC', fromCityId: 'B', toCityId: 'C' };
const battle = { ...genesis, borders: [border], units: [unit, { ...unit, id: 'V', cityId: 'C', ownerId: 'south' }] };
const active = { id: 'active1', status: 'active', troopCount: 100, training: 60, battleCount: 1 } as const;
const wounded = { ...active, id: 'w1', status: 'wounded', troopCount: 1 } as const;
const routed = { ...wounded, id: 'r1', status: 'routed' } as const;
const roster = { unitId: 'U', troopType: 'spear', dead: 0, cohorts: [active, wounded] };
const close: Fact = { kind: 'road', roadId: 'AB', weekIndex: 2, open: false };
const siege: Fact = { kind: 'siege', cityId: 'B', weekIndex: 2, encirclement: 100 };
const script: Script = { genesis, intents: [hold, send], facts: [close, siege] };

describe('Draft 4 schema', () => {
  test('all parsers preserve values and detach arrays, records and repeated references', () => {
    const input = structuredClone(script);
    const output = parseScript(input);
    expect(output).toEqual(script);
    expect(parseGenesis(genesis)).toEqual(genesis);
    expect(parseIntent(send)).not.toBe(send);
    expect(parseFact(close)).not.toBe(close);
    input.genesis.cities[0]!.grain = 7;
    input.genesis.units.pop();
    input.intents[0]!.sequence = 20;
    output.genesis.roads[0]!.open = false;
    output.facts[0]!.weekIndex = 9;
    expect(output.genesis.cities[0]!.grain).toBe(0);
    expect(output.genesis.units).toEqual([unit]);
    expect(output.intents[0]!.sequence).toBe(0);
    expect(input.genesis.roads).toEqual([road]);
    expect(input.facts).toEqual(script.facts);
  });

  test('JSON Schema records declare exactly the required protocol fields, including each union branch', async () => {
    const schema = await Bun.file(new URL('../protocol/schema/script.schema.json', import.meta.url)).json();
    expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
    const defs = schema.$defs;
    const header = { intentId: 'i', seatId: 'S', weekIndex: 0, sequence: 0 };
    const trainingSite = { ownerId: 'north', technology: true, region: true, level: 3, damaged: false };
    const train: Intent = { ...header, kind: 'train', unitId: 'U' };
    const exchange: Intent = { ...header, kind: 'exchange', captorUnitId: 'U', prisonerUnitId: 'V', episodeId: attack.intentId, price: 0 };
    const recruit: Intent = { ...header, kind: 'recruit', unitId: 'U', amount: 1 };
    const truce: Intent = { ...header, kind: 'truce', targetFactionId: 'south' };
    const investigate: Intent = { ...header, kind: 'investigate', incidentId: 'case1' };
    const choose: Intent = { ...header, kind: 'choose', cardId: 'card1' };
    const incident: Fact = { kind: 'incident', weekIndex: 0, incidentId: 'case1', actorId: 'north', victimId: 'south', loss: 0, release: 'W5' };
    const cases = [
      [schema, script, ['rosters','domains']], [defs.genesis, genesis, ['borders','admission','initiative']], [defs.city, capital, ['cityDefense', 'populationPersons', 'trainingSite']],
      [defs.trainingSite, trainingSite], [defs.unit, unit, ['forceId']],
      [defs.border, border, ['terrain', 'distance']], [defs.roster, roster], [defs.cohort, wounded, ['exitMorale', 'troopType']],
      [defs.road, road, ['terrain']], [defs.seat, seat, ['controller', 'role', 'cityId', 'characterId', 'politics']],
      [defs.intent.oneOf, hold], [defs.intent.oneOf, send], [defs.intent.oneOf, attack, ['forceId','sustain', 'assault', 'pursue']],
      [defs.intent.oneOf, recover], [defs.intent.oneOf, rest], [defs.intent.oneOf, recruit], [defs.intent.oneOf, truce],
      [defs.intent.oneOf, investigate], [defs.intent.oneOf, choose], [defs.intent.oneOf, train], [defs.intent.oneOf, exchange],
      [defs.fact.oneOf, close], [defs.fact.oneOf, siege], [defs.fact.oneOf, incident],
    ] as const;
    expect(defs.intent.oneOf).toHaveLength(12);
    expect(defs.intent.oneOf[11]).toEqual(actionSchema());
    expect(schema.properties.domains.items.enum).toEqual(Object.keys(signatures));
    expect(defs.genesis.properties.randomProfile.enum).toEqual(['zero', 'low', 'full']);
    expect(defs.city.properties.trainingSite.$ref).toBe('#/$defs/trainingSite');
    expect(defs.trainingSite.properties.level).toEqual({ type: 'integer', minimum: 0, maximum: 3 });
    for (const field of ['technology', 'region', 'damaged']) expect(defs.trainingSite.properties[field].type).toBe('boolean');
    expect(defs.fact.oneOf).toHaveLength(3);
    expect(defs.cohort.properties.troopType.enum).toEqual(['spear', 'halberd', 'cavalry', 'crossbow']);
    expect(defs.cohort.properties.troopType).toEqual(defs.roster.properties.troopType);
    expect(defs.border.properties.terrain.enum).toEqual(['plain', 'forest', 'mountain', 'street']);
    expect(defs.border.properties.distance.enum).toEqual([1, 2]);
    expect(defs.city.properties.cityDefense.$ref).toBe('#/$defs/score');
    expect(defs.city.properties.populationPersons.$ref).toBe('#/$defs/count');
    expect(defs.seat.properties.politics.$ref).toBe('#/$defs/score');
    expect(defs.seat.properties.controller.enum).toEqual(['human', 'ai']);
    expect(defs.seat.properties.role.enum).toEqual(['ruler', 'governor', 'minister', 'general']);
    expect(defs.seat.if).toEqual({ required: ['role'], properties: { role: { const: 'governor' } } });
    expect(defs.seat.then).toEqual({ required: ['cityId'] });
    expect(defs.count).toEqual({ type: 'integer', minimum: 0, maximum: 1_000_000_000 });
    expect(defs.cohort.properties.status.enum).toEqual(['active', 'wounded', 'captured', 'routed']);
    expect(defs.cohort.properties.exitMorale.$ref).toBe('#/$defs/score');
    expect(defs.score).toEqual({ type: 'integer', minimum: 0, maximum: 100 });
    expect(defs.cohort.if).toEqual({ required: ['exitMorale'] });
    expect(defs.cohort.then.properties.status.enum).toEqual(['wounded', 'routed']);
    expect(defs.cohort.then.if).toEqual({ properties: { status: { const: 'routed' } } });
    expect(defs.cohort.then.then).toEqual({ properties: { exitMorale: { const: 0 } } });
    for (const [definition, example, optional = []] of cases) {
      const shape = Array.isArray(definition) && 'kind' in example
        ? definition.find(branch => branch.properties.kind.const === example.kind) : definition;
      expect(shape.type).toBe('object');
      expect(shape.additionalProperties).toBe(false);
      if (example === attack) {
        for (const key of ['sustain', 'assault', 'pursue']) expect(shape.properties[key].type).toBe('boolean');
      }
      if (example === exchange) expect(shape.properties.price.$ref).toBe('#/$defs/count');
      if (example === recruit) expect(shape.properties.amount).toEqual({ type: 'integer', minimum: 1, maximum: 1_000_000_000 });
      if (example === incident) {
        expect(shape.properties.loss.$ref).toBe('#/$defs/count');
        expect(shape.properties.release.enum).toEqual(['private', 'W5', 'C4']);
      }
      for (const key of Object.keys(shape.properties)) {
        if (key.endsWith('Id')) expect(shape.properties[key].$ref).toBe('#/$defs/id');
        if (key === 'weekIndex' || key === 'sequence') expect(shape.properties[key].$ref).toBe('#/$defs/count');
      }
      if (example === recover || example === rest) expect(shape.properties.unitId.$ref).toBe('#/$defs/id');
      expect(Object.keys(shape.properties).sort()).toEqual([...Object.keys(example), ...optional].sort());
      expect([...shape.required].sort()).toEqual(Object.keys(example).sort());
    }
  });

  test('only cities and seats require at least one element', () => {
    const minimal = { genesis: { ...genesis, cities: [capital], seats: [seat], units: [], roads: [] }, intents: [], facts: [] };
    expect(parseScript(minimal)).toEqual(minimal);
    for (const key of ['cities', 'seats']) expect(() => parseGenesis({ ...genesis, [key]: [] })).toThrow(/schema/);
  });

  test('reject missing, extra and wrong-variant fields without coercion', () => {
    for (const raw of [null, 1, [], 'script', { genesis, facts: [] }, { ...script, extra: undefined },
      { ...script, facts: {} }, { ...script, genesis: { ...genesis, randomProfile: 'unknown' } },
      { ...script, genesis: { ...genesis, units: [{ ...unit, extra: null }] } },
      { ...script, genesis: { ...genesis, cities: [{ ...capital, shortage: 1 }] } },
      { ...script, genesis: { ...genesis, roads: [{ ...road, open: 'false' }] } },
    ]) expect(() => parseScript(raw)).toThrow(/schema/);
    for (const raw of [{ ...hold, amount: 1 }, { ...send, unitId: 'U' }, { ...send, kind: 'move' }, { kind: 'hold' }]) {
      expect(() => parseIntent(raw)).toThrow(/schema/);
    }
    for (const raw of [{ ...close, open: 0 }, { ...close, cityId: 'C' }, { ...siege, open: true }, { ...siege, kind: 'hold' }]) {
      expect(() => parseFact(raw)).toThrow(/schema/);
    }
  });

  test('reject non-data properties and non-records, never invoke getters', () => {
    let called = false;
    const getter = Object.defineProperty({ ...hold }, 'kind', { get() { called = true; return 'hold'; } });
    for (const raw of [getter, Object.create(hold), Object.assign(new Date(), hold),
      { ...hold, [Symbol()]: 0 }, Object.defineProperty({ ...hold }, 'hidden', { value: 0 }),
      { ...hold, ['__proto__']: {} }, { ...hold, constructor: 1 },
    ]) expect(() => parseIntent(raw)).toThrow(/schema/);
    expect(called).toBe(false);
    expect(parseIntent(Object.assign(Object.create(null), hold))).toEqual(hold);
    for (const intents of [new Array(1), Object.assign([hold], { extra: true }), Object.assign(new Array(1), { fake: hold })]) {
      expect(() => parseScript({ ...script, intents })).toThrow(/schema/);
    }
  });

  test('IDs and seed: ASCII, length and prototype key exclusions', () => {
    for (const bad of ['', 'a'.repeat(65), 'a b', 'a:b', 'a\n', '汉', '__proto__', 'prototype', 'constructor', null, 1]) {
      expect(() => parseGenesis({ ...genesis, worldSeed: bad })).toThrow(/worldSeed/);
      expect(() => parseIntent({ ...hold, intentId: bad })).toThrow(/intentId/);
      expect(() => parseIntent({ intentId: 'e', seatId: 'S', weekIndex: 1, sequence: 0, kind: 'exchange',
        captorUnitId: 'U', prisonerUnitId: 'V', episodeId: bad, price: 0 })).toThrow(/episodeId/);
      expect(() => parseFact({ ...close, roadId: bad })).toThrow(/roadId/);
    }
    expect(parseIntent({ ...hold, unitId: 'a'.repeat(64) }).kind).toBe('hold');
    expect(parseGenesis({ ...genesis, worldSeed: '0' }).worldSeed).toBe('0');
  });

  test('reject noncanonical numbers, fractions and out-of-range counts', () => {
    for (const bad of [-1, -0, 0.5, 1_000_000_001, NaN, Infinity, '1', true, 1n, undefined]) {
      expect(() => parseIntent({ ...hold, sequence: bad })).toThrow(/sequence/);
      expect(() => parseFact({ ...close, weekIndex: bad })).toThrow(/weekIndex/);
      expect(() => parseGenesis({ ...genesis, units: [{ ...unit, routed: bad }] })).toThrow(/routed/);
    }
    for (const amount of [0, -1, 1.5, 1_000_000_001]) expect(() => parseIntent({ ...send, amount })).toThrow(/amount/);
    const max = { ...send, weekIndex: 1_000_000_000, sequence: 1_000_000_000, amount: 1_000_000_000 };
    expect(parseIntent(max)).toEqual(max);
  });

  test('score, cost, penalty and weekly action limits are inclusive', () => {
    for (const value of [-1, 101]) {
      for (const field of ['agriculture', 'commerce', 'cityMorale', 'citySecurity', 'alienation']) {
        expect(() => parseGenesis({ ...genesis, cities: [{ ...capital, [field]: value }] })).toThrow(new RegExp(field));
      }
      expect(() => parseGenesis({ ...genesis, units: [{ ...unit, morale: value }] })).toThrow(/morale/);
      expect(() => parseFact({ ...siege, encirclement: value })).toThrow(/encirclement/);
    }
    for (const patch of [{ cost: 0 }, { cost: 1001 }, { penalty: -1 }, { penalty: 401 }]) {
      expect(() => parseGenesis({ ...genesis, roads: [{ ...road, ...patch }] })).toThrow(/schema/);
    }
    for (const weeklyActionLimit of [0, 10]) {
      expect(() => parseGenesis({ ...genesis, seats: [{ ...seat, weeklyActionLimit }] })).toThrow(/weeklyActionLimit/);
    }
    const maxRoad = { ...road, cost: 1000, penalty: 400 };
    expect(parseGenesis({ ...genesis, roads: [maxRoad] }).roads).toEqual([maxRoad]);
    expect(parseFact({ ...siege, encirclement: 0 }).kind).toBe('siege');
  });
});

describe('Draft 4.3 orders and exit morale', () => {
  test('INTENT-001: preserve absent, false and true sustain, retries and conflicting payloads', () => {
    const intents: Intent[] = [attack, { ...attack, sustain: false }, { ...attack, sustain: true }, recover, recover, rest];
    const result = parseScript({ genesis: battle, intents, facts: [] });
    expect(result.intents).toStrictEqual(intents);
    expect(Object.hasOwn(result.intents[0]!, 'sustain')).toBe(false);
    expect(result.intents[3]).not.toBe(result.intents[4]);
    for (const cmd of intents) expect(parseIntent(cmd)).toStrictEqual(cmd);
  });

  test('sustain is a boolean data property exclusive to attack', () => {
    for (const sustain of [undefined, null, 0, 1, 'true', 'false', {}, []]) {
      expect(() => parseIntent({ ...attack, sustain })).toThrow(/schema intent.sustain/);
    }
    for (const cmd of [send, hold, recover, rest]) {
      expect(() => parseIntent({ ...cmd, sustain: false })).toThrow(/unexpected field sustain/);
    }
    expect(() => parseIntent({ ...attack, unitId: 'U', sustain: true })).toThrow(/unexpected field unitId/);
    expect(() => parseIntent(Object.defineProperty({ ...attack }, 'sustain', { value: true }))).toThrow(/sustain/);
  });

  test('recover and rest require the full header and exactly one valid unit ID', () => {
    for (const cmd of [recover, rest]) {
      for (const key of ['intentId', 'seatId', 'weekIndex', 'sequence', 'kind', 'unitId'] as const) {
        const raw: Partial<typeof cmd> = { ...cmd };
        delete raw[key];
        expect(() => parseIntent(raw)).toThrow(new RegExp(`schema intent\\.${key}`));
      }
      for (const patch of [{ unitId: '' }, { unitId: 1 }, { unitId: 'prototype' }, { kind: 'Recover' },
        { kind: 'heal' }, { kind: 'Train' }, { kind: 'train', price: 0 }, { targetUnitId: 'V' }, { exitMorale: 0 }, { extra: undefined }]) {
        expect(() => parseIntent({ ...cmd, ...patch })).toThrow(/schema/);
      }
    }
  });

  test('orders resolve typed seat and unit references only in a script', () => {
    for (const cmd of [recover, rest, { ...attack, sustain: true }]) {
      const fields = cmd.kind === 'attack' ? ['attackerUnitId', 'targetUnitId'] : ['unitId'];
      for (const key of ['seatId', ...fields]) {
        const raw = { ...cmd, [key]: 'A' }; // existing city, not a seat or unit
        expect(parseIntent(raw)).toStrictEqual(raw);
        expect(() => parseScript({ genesis: battle, intents: [raw], facts: [] }))
          .toThrow(`semantic script.intents[0].${key}: unknown ${key === 'seatId' ? 'seat' : 'unit'}`);
      }
    }
  });

  test('BTL-018: historical cohorts stay unmarked; explicit wound scores and routed zero survive', () => {
    const cohorts = [active, wounded, { ...wounded, id: 'w2', exitMorale: 0 }, { ...wounded, id: 'w3', exitMorale: 100 },
      { ...wounded, id: 'w4', exitMorale: 37 }, routed, { ...routed, id: 'r2', exitMorale: 0 }];
    const input = { ...script, genesis: { ...genesis, units: [{ ...unit, routed: 2 }] }, rosters: [{ ...roster, cohorts }] };
    const result = parseScript(input).rosters![0]!.cohorts;
    expect(result).toStrictEqual(cohorts);
    expect(result[1]).not.toBe(wounded);
    for (const index of [0, 1, 5]) expect(Object.hasOwn(result[index]!, 'exitMorale')).toBe(false);
  });

  test('exitMorale is an optional integer score restricted by status, never coerced or inferred', () => {
    function parseCohorts(cohorts: unknown[], routedCount = 0) {
      return parseScript({ ...script, genesis: { ...genesis, units: [{ ...unit, routed: routedCount }] },
        rosters: [{ ...roster, cohorts }] });
    }
    for (const exitMorale of [-1, -0, 101, 0.5, NaN, Infinity, '0', false, null, undefined]) {
      expect(() => parseCohorts([active, { ...wounded, exitMorale }])).toThrow(/schema .*exitMorale/);
    }
    expect(() => parseCohorts([{ ...active, exitMorale: 0 }])).toThrow(/schema .*exitMorale/);
    expect(() => parseCohorts([active, { ...wounded, status: 'captured', exitMorale: 0 }])).toThrow(/schema .*exitMorale/);
    expect(() => parseCohorts([active, { ...routed, exitMorale: 1 }], 1)).toThrow(/schema .*exitMorale/);
    expect(() => parseCohorts([active, { ...wounded, status: 'recovering' }])).toThrow(/unknown cohort status/);
    expect(() => parseCohorts([active, { ...wounded, morale: 10 }])).toThrow(/unexpected field morale/);
    const getter = Object.defineProperty({ ...wounded }, 'exitMorale', { enumerable: true, get() { throw Error('invoked'); } });
    expect(() => parseCohorts([active, getter])).toThrow(/expected own enumerable data property/);
  });

  test('exit scores do not bypass roster references, enums, uniqueness or active/routed totals', () => {
    const marked = { ...roster, cohorts: [active, { ...wounded, exitMorale: 50 }] };
    const parse = (...rosters: unknown[]) => parseScript({ ...script, genesis: battle, rosters });
    expect(() => parse({ ...marked, unitId: 'A' })).toThrow(/unknown unit/);
    expect(() => parse({ ...marked, troopType: 'archer' })).toThrow(/unknown troop type/);
    expect(() => parse(marked, roster)).toThrow(/duplicate roster/);
    expect(() => parse({ ...marked, cohorts: [...marked.cohorts, wounded] })).toThrow(/duplicate cohort ID/);
    expect(() => parse(marked, { ...roster, unitId: 'V', cohorts: [{ ...active, id: 'v1' }, wounded] })).toThrow(/duplicate cohort ID/);
    expect(() => parse({ ...marked, cohorts: marked.cohorts.slice(1) })).toThrow(/active cohorts must sum/);
    expect(() => parse({ ...marked, cohorts: [...marked.cohorts, { ...routed, exitMorale: 0 }] })).toThrow(/routed cohorts must sum/);
  });
});

describe('Draft 4 semantics', () => {
  test('entity IDs are unique, but split units can share a supply line (ECO-005)', () => {
    for (const key of ['cities', 'units', 'roads', 'seats'] as const) {
      expect(() => parseGenesis({ ...genesis, [key]: [...genesis[key], genesis[key][0]] })).toThrow(/duplicate entity/);
    }
    expect(() => parseGenesis({ ...genesis, seats: [{ ...seat, id: road.id }] })).toThrow(/duplicate entity/);
    const split = [unit, { ...unit, id: 'U2', troopCount: 0, morale: 0 }];
    expect(parseGenesis({ ...genesis, units: split }).units).toEqual(split);
    expect(() => parseGenesis({ ...genesis, units: [{ ...unit, morale: 0 }] })).toThrow(/morale/);
  });

  test('reject dangling and foreign references, indirect capitals, loops and cross-border roads', () => {
    const branch = { ...capital, id: 'D', capitalId: 'B' };
    for (const patch of [
      { cities: [...genesis.cities, branch] }, { cities: [...genesis.cities, { ...branch, capitalId: 'missing' }] },
      { cities: [...genesis.cities, { ...branch, capitalId: 'C' }] },
      { units: [{ ...unit, cityId: 'missing' }] }, { units: [{ ...unit, ownerId: 'south' }] },
      { seats: [{ ...seat, factionId: 'missing' }] }, { roads: [{ ...road, from: 'missing' }] },
      { roads: [{ ...road, to: 'missing' }] }, { roads: [{ ...road, to: 'A' }] },
      { roads: [{ ...road, to: 'C', open: false }] },
    ]) expect(() => parseGenesis({ ...genesis, ...patch })).toThrow(/semantic/);
  });

  test('typed references require a script, not a stand-alone command or fact', () => {
    for (const cmd of [{ ...hold, unitId: 'A' }, { ...send, fromCityId: 'X' }, { ...send, toCityId: 'X' }, { ...hold, seatId: 'X' }]) {
      expect(parseIntent(cmd)).toEqual(cmd);
      expect(() => parseScript({ ...script, intents: [cmd] })).toThrow(/semantic/);
    }
    for (const event of [{ ...close, roadId: 'A' }, { ...siege, cityId: 'AB' }]) {
      expect(parseFact(event)).toEqual(event);
      expect(() => parseScript({ ...script, facts: [event] })).toThrow(/semantic/);
    }
  });

  test('one fact per week, kind and target even for identical payloads', () => {
    for (const event of [close, siege, { ...close, open: true }, { ...siege, encirclement: 0 }]) {
      expect(() => parseScript({ ...script, facts: [...script.facts, event] })).toThrow(/duplicate weekly fact/);
    }
    const facts = [close, siege, { ...close, weekIndex: 3 }, { ...siege, cityId: 'A' }];
    expect(parseScript({ ...script, facts }).facts).toEqual(facts);
  });

  test('INTENT-001 retries, conflicts, authority, WAL and stock are left to the kernel', () => {
    const intents = [hold, hold, { ...hold, sequence: 3 }, { ...hold, seatId: 'T' }, send, { ...send, toCityId: 'C' }];
    const result = parseScript({ ...script, intents });
    expect(result.intents).toEqual(intents);
    expect(result.intents[0]).not.toBe(result.intents[1]);
  });
});
