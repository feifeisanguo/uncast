import { expect, test } from 'bun:test';
import type { Cohort, Fact, Intent, Script, Seat } from '../protocol/model.ts';
import { parseFact, parseGenesis, parseIntent, parseScript } from '../protocol/validate.ts';

const city = { id: 'A', capitalId: 'A', ownerId: 'north', agriculture: 50, commerce: 20, grain: 0, gold: 0,
  cityMorale: 60, citySecurity: 40, alienation: 0, shortage: false };
const other = { ...city, id: 'B', capitalId: 'B', ownerId: 'south' };
const seat = { id: 'S', factionId: 'north', weeklyActionLimit: 1 };
const border = { id: 'AB', fromCityId: 'A', toCityId: 'B' };
const unit = { id: 'U', ownerId: 'north', cityId: 'A', rationLineId: 'line', troopCount: 3, morale: 50, deserted: 0, routed: 0 };
const genesis = { worldId: 'world', worldSeed: 'seed', randomProfile: 'zero' as const, cities: [city, other],
  seats: [seat], roads: [], borders: [border], units: [unit, { ...unit, id: 'V', ownerId: 'south', cityId: 'B' }] };
const header = { intentId: 'order', weekIndex: 0, sequence: 0, seatId: 'S' };
const attack = { ...header, kind: 'attack', attackerUnitId: 'U', targetUnitId: 'V' } as const;
const recruit = { ...header, kind: 'recruit', unitId: 'V', amount: 1 } as const;
const truce = { ...header, kind: 'truce', targetFactionId: 'south' } as const;
const investigate = { ...header, kind: 'investigate', incidentId: 'case' } as const;
const choose = { ...header, kind: 'choose', cardId: 'option' } as const;
const train = { ...header, kind: 'train', unitId: 'U' } as const;
const exchange = { ...header, intentId: 'release', weekIndex: 1, kind: 'exchange', captorUnitId: 'U',
  prisonerUnitId: 'V', episodeId: attack.intentId, price: 0 } as const;
const orders: Intent[] = [recruit, truce, investigate, choose, train, exchange];
const incident: Fact = { kind: 'incident', weekIndex: 2, incidentId: 'case', actorId: 'north', victimId: 'south', loss: 0, release: 'private' };
const script: Script = { genesis, intents: orders, facts: [incident] };

test('old scenarios retain their exact shape without inferred fields', async () => {
  for (const name of ['campaign', 'conquest', 'court', 'field-care', 'ford', 'frontier', 'relief', 'reserve', 'skirmish', 'veteran', 'weather']) {
    const input = await Bun.file(new URL(`../scenarios/${name}.json`, import.meta.url)).json();
    const expected = structuredClone(input);
    expect(parseScript(input)).toStrictEqual(expected);
    expect(input).toStrictEqual(expected);
  }
});

test('BTL-016: count only distinct active types, using roster fallback without materializing it', () => {
  const a: Cohort = { id: 'a', status: 'active', troopCount: 1, training: 20, battleCount: 1 };
  const b: Cohort = { ...a, id: 'b', troopType: 'crossbow' };
  const c: Cohort = { ...a, id: 'c', troopType: 'cavalry' };
  const reserve: Cohort = { ...c, id: 'd', status: 'wounded', exitMorale: 30 };
  const parse = (...cohorts: unknown[]) => parseScript({ ...script, rosters: [{ unitId: 'U', troopType: 'spear', dead: 0, cohorts }] }).rosters![0]!.cohorts;
  const mixed: Cohort[] = [a, b, { ...c, troopType: 'spear' }, reserve, { ...a, id: 'e', status: 'captured', troopType: 'halberd' }];
  expect(parse(...mixed)).toStrictEqual(mixed);
  expect(Object.hasOwn(parse(...mixed)[0]!, 'troopType')).toBe(false);
  expect(parse({ ...a, troopType: 'cavalry' }, b, c)).toHaveLength(3);
  expect(() => parse(a, b, c)).toThrow(/two active troop types/);
  expect(() => parse(c, b, a)).toThrow(/two active troop types/);
  for (const troopType of [undefined, null, 1, 'archer']) {
    expect(() => parse(...mixed, { ...reserve, id: 'x', troopType })).toThrow(/troopType/);
  }
});

test('BTL-016/017: training sites are optional, detached and bound to the initial city owner', () => {
  const site = { ownerId: city.ownerId, technology: true, region: false, level: 3, damaged: false };
  const withSite = (trainingSite: unknown) => ({ ...genesis, cities: [{ ...city, trainingSite }, other] });
  for (const randomProfile of ['zero', 'low', 'full'] as const) {
    for (const trainingSite of [site, { ...site, level: 0, technology: false, region: true, damaged: true }]) {
      const input: Script = { ...script, genesis: { ...genesis, cities: [{ ...city, trainingSite }, other], randomProfile }, intents: [train] };
      const output = parseScript(input);
      expect(output).toStrictEqual(input);
      expect(output.genesis.cities[0]!.trainingSite).not.toBe(trainingSite);
      expect(Object.hasOwn(output.genesis.cities[1]!, 'trainingSite')).toBe(false);
    }
  }
  for (const bad of [undefined, null, [], false, { ...site, extra: 0 }, { ...site, ownerId: '__proto__' }]) {
    expect(() => parseGenesis(withSite(bad))).toThrow(/schema .*trainingSite/);
  }
  for (const key of Object.keys(site)) {
    const raw: Record<string, unknown> = { ...site };
    delete raw[key];
    expect(() => parseGenesis(withSite(raw))).toThrow(new RegExp('trainingSite[.]' + key));
  }
  for (const level of [-1, -0, 4, 1.5, '2', null, undefined]) {
    expect(() => parseGenesis(withSite({ ...site, level }))).toThrow(/schema .*trainingSite.level/);
  }
  for (const key of ['technology', 'region', 'damaged']) {
    for (const value of [0, 'false', null, undefined]) {
      expect(() => parseGenesis(withSite({ ...site, [key]: value }))).toThrow(new RegExp('trainingSite[.]' + key));
    }
  }
  for (const ownerId of ['south', 'missing']) {
    const raw = withSite({ ...site, ownerId, technology: false });
    expect(() => parseGenesis(raw)).toThrow(/semantic .*trainingSite.ownerId/);
    expect(() => parseScript({ ...script, genesis: raw })).toThrow(/semantic .*trainingSite.ownerId/);
  }
});

test('BTL-017/018: train and exchange resolve units; exchange requires opposing factions', () => {
  const intents = [attack, exchange, { ...exchange, price: 1_000_000_000 }];
  expect(parseScript({ ...script, intents }).intents).toStrictEqual(intents);
  const units = [...genesis.units, { ...unit, id: 'ally' }];
  const parse = (order: Intent) => parseScript({ ...script, genesis: { ...genesis, units }, intents: [order] });
  expect(() => parse({ ...train, unitId: 'A' })).toThrow(/semantic .*unitId: unknown unit/);
  for (const key of ['captorUnitId', 'prisonerUnitId']) {
    for (const value of ['A', 'missing']) {
      const order = { ...exchange, [key]: value };
      expect(parseIntent(order)).toStrictEqual(order);
      expect(() => parse(order)).toThrow(new RegExp(key + ': unknown unit'));
    }
  }
  for (const prisonerUnitId of ['U', 'ally']) {
    expect(() => parse({ ...exchange, prisonerUnitId })).toThrow(/semantic .*prisonerUnitId: .*different factions/);
  }
  expect(() => parseIntent({ ...train, price: 0 })).toThrow(/unexpected field price/);
  expect(() => parseIntent({ ...exchange, unitId: 'U' })).toThrow(/unexpected field unitId/);
});

test('ROLE-001: governor city required, all supplied cities owned; character bindings unique', () => {
  const governor: Seat = { ...seat, role: 'governor', cityId: 'A', controller: 'ai', characterId: 'p', politics: 100 };
  const parse = (...seats: unknown[]) => parseGenesis({ ...genesis, seats }).seats;
  expect(parse(governor)).toStrictEqual([governor]);
  for (const role of ['general', 'minister', 'ruler'] as const) {
    const s: Seat = { ...seat, role, controller: 'human', politics: 0 };
    expect(parse(s)).toStrictEqual([s]);
  }
  expect(() => parse({ ...seat, role: 'governor' })).toThrow(/cityId/);
  for (const cityId of ['B', 'missing', 'U']) {
    expect(() => parse({ ...seat, cityId })).toThrow(/expected own city/);
    expect(() => parse({ ...governor, cityId })).toThrow(/expected own city/);
  }
  expect(() => parse(governor, { ...seat, id: 'T', characterId: 'p' })).toThrow(/duplicate character/);
  for (const patch of [{ role: 'king' }, { controller: 'AI' }, { characterId: 'constructor' }, { cityId: undefined }]) {
    expect(() => parse({ ...seat, ...patch })).toThrow(/schema/);
  }
});

test('scores, population, loss and recruitment respect canonical integer bounds', () => {
  const withCity = (patch: object) => parseGenesis({ ...genesis, cities: [{ ...city, ...patch }, other] }).cities[0];
  for (const patch of [{ cityDefense: 0, populationPersons: 0 }, { cityDefense: 100, populationPersons: 1_000_000_000 }]) {
    expect(withCity(patch)).toStrictEqual({ ...city, ...patch });
    expect(parseFact({ ...incident, loss: patch.populationPersons })).toMatchObject({ loss: patch.populationPersons });
  }
  for (const bad of [-1, -0, 0.5, 1_000_000_001, Infinity, NaN, '1', true, undefined, null]) {
    expect(() => withCity({ populationPersons: bad })).toThrow(/populationPersons/);
    expect(() => parseFact({ ...incident, loss: bad })).toThrow(/loss/);
    expect(() => parseIntent({ ...recruit, amount: bad })).toThrow(/amount/);
    expect(() => parseIntent({ ...exchange, price: bad })).toThrow(/price/);
  }
  for (const bad of [-1, -0, 101, 1.5, '0', undefined, null]) {
    expect(() => withCity({ cityDefense: bad })).toThrow(/cityDefense/);
    expect(() => parseGenesis({ ...genesis, seats: [{ ...seat, politics: bad }] })).toThrow(/politics/);
  }
  expect(() => parseIntent({ ...recruit, amount: 0 })).toThrow(/amount/);
  expect(parseIntent({ ...recruit, amount: 1_000_000_000 })).toMatchObject({ amount: 1_000_000_000 });
});

test('border enums and independent attack flags: reject coercion, accessors and wrong branches', () => {
  const parse = (patch: object) => parseGenesis({ ...genesis, borders: [{ ...border, ...patch }] }).borders;
  for (const terrain of ['plain', 'forest', 'mountain', 'street'] as const) {
    for (const distance of [1, 2] as const) expect(parse({ terrain, distance })).toStrictEqual([{ ...border, terrain, distance }]);
  }
  for (const terrain of ['river', '', null, undefined]) expect(() => parse({ terrain })).toThrow(/terrain/);
  for (const distance of [0, 3, 1.5, '1', null, undefined]) expect(() => parse({ distance })).toThrow(/distance/);
  for (const patch of [{}, { assault: false }, { pursue: true }, { assault: true, pursue: false, sustain: true }]) {
    expect(parseIntent({ ...attack, ...patch })).toStrictEqual({ ...attack, ...patch });
  }
  for (const key of ['assault', 'pursue']) {
    for (const value of [0, 1, 'false', null, undefined]) expect(() => parseIntent({ ...attack, [key]: value })).toThrow(new RegExp(key));
    const getter = Object.defineProperty({ ...attack }, key, { enumerable: true, get() { throw Error('invoked'); } });
    expect(() => parseIntent(getter)).toThrow(/own enumerable data property/);
    for (const order of orders) expect(() => parseIntent({ ...order, [key]: true })).toThrow(/unexpected field/);
  }
});

test('new branches require every field, reject extras and use canonical IDs', () => {
  for (const value of [...orders, incident]) {
    const parse = value.kind === 'incident' ? parseFact : parseIntent;
    expect(parse(value)).toStrictEqual(value);
    for (const key of Object.keys(value)) {
      const raw: Record<string, unknown> = { ...value };
      delete raw[key];
      expect(() => parse(raw)).toThrow(new RegExp(key));
      if (key.endsWith('Id')) expect(() => parse({ ...value, [key]: 'prototype' })).toThrow(new RegExp(key));
    }
    expect(() => parse({ ...value, cityId: 'A' })).toThrow(/unexpected field/);
  }
});

test('INTENT-001: resolve typed references but leave retries, conflicts, ownership, timing and offers to kernel', () => {
  const intents = [...orders, recruit, { ...recruit, amount: 2 }];
  const result = parseScript({ ...script, intents });
  expect(result.intents).toStrictEqual(intents);
  expect(result.intents[0]).not.toBe(result.intents[orders.length]);
  for (const order of orders) expect(() => parseScript({ ...script, intents: [{ ...order, seatId: 'A' }] })).toThrow(/unknown seat/);
  for (const order of [{ ...recruit, unitId: 'A' }, { ...truce, targetFactionId: 'S' }, { ...investigate, incidentId: 'U' }]) {
    expect(parseIntent(order)).toStrictEqual(order);
    expect(() => parseScript({ ...script, intents: [order] })).toThrow(/semantic .*unknown/);
  }
});

test('INF-005: incident IDs are unique across weeks; parties are distinct existing factions even without seats', () => {
  const facts: Fact[] = [incident, { ...incident, incidentId: 'other', release: 'C4' }, { ...incident, incidentId: 'third', release: 'W5' }];
  expect(parseScript({ ...script, facts }).facts).toStrictEqual(facts);
  for (const weekIndex of [2, 3]) {
    expect(() => parseScript({ ...script, facts: [incident, { ...incident, weekIndex }] })).toThrow(/duplicate incident/);
  }
  for (const key of ['actorId', 'victimId']) {
    const event = { ...incident, [key]: 'A' };
    expect(parseFact(event)).toStrictEqual(event);
    expect(() => parseScript({ ...script, facts: [event] })).toThrow(/unknown faction/);
  }
  expect(() => parseFact({ ...incident, victimId: incident.actorId })).toThrow(/distinct factions/);
  for (const release of ['W4', 'public', false, undefined]) expect(() => parseFact({ ...incident, release })).toThrow(/release/);
});
