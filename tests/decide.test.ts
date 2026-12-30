import { describe, expect, test } from 'bun:test';
import { decide, type Observation } from '../engine/ai/decide.ts';
import { deepFreeze } from '../engine/core/canonical.ts';
import type { City, Road, Unit } from '../protocol/model.ts';
import { parseIntent } from '../protocol/validate.ts';

function city(id: string, overrides: Partial<City> = {}): City {
  return { id, ownerId: 'north', capitalId: 'A', agriculture: 50, commerce: 50, grain: 100, gold: 200,
    cityMorale: 70, citySecurity: 70, alienation: 0, shortage: false, ...overrides };
}
function unit(id: string, cityId = 'A', overrides: Partial<Unit> = {}): Unit {
  return { id, cityId, ownerId: 'north', rationLineId: id, troopCount: 100, morale: 70, deserted: 0, routed: 0, ...overrides };
}
function road(from: string, to: string, open = true): Road {
  return { id: from + to, from, to, open, cost: 1, penalty: 0 };
}
function contact(unitId: string, cityId = 'X', factionId = 'south') {
  return { unitId, cityId, factionId, strengthBand: 100, defenseKnown: false };
}
function view(): Observation {
  return {
    seat: { id: 'chief', role: 'ruler', controller: 'ai', factionId: 'north', weeklyActionLimit: 6 },
    weekIndex: 0, cities: [city('A')], units: [unit('a')], contacts: [], roads: [],
    borders: [{ id: 'XA', fromCityId: 'X', toCityId: 'A' }],
    lockedUnitIds: [], recoverableUnitIds: [], peaceFactionIds: [], incidentIds: [],
  };
}

describe('AI-001 / AI-003: projected weekly orders', () => {
  test('12 cities: frozen projection, reversed collections, same player intents and budget prefixes', () => {
    const v = view();
    v.weekIndex = 4;
    v.seat.id = 's'.repeat(64);
    v.cities = [...'ABCDEFGHIJKL'].map(id => city(id));
    v.cities[1]!.grain = 0;
    v.cities[2]!.populationPersons = 12_345;
    v.roads = v.cities.slice(1).map(c => road('A', c.id));
    v.units = v.cities.map(c => unit(c.id.toLowerCase(), c.id));
    v.units[3]!.morale = 35;
    v.contacts = [contact('z'), { ...contact('x'), defenseKnown: true }, contact('y', 'Y', 'east')];
    v.borders.push({ id: 'FY', fromCityId: 'F', toCityId: 'Y' });
    v.peaceFactionIds = ['east', 'west'];
    v.lockedUnitIds = ['i', 'j'];
    v.recoverableUnitIds = ['j', 'e'];
    v.incidentIds = ['report', 'report'];
    const reversed = structuredClone(v);
    for (const list of Object.values(reversed)) if (Array.isArray(list)) list.reverse();
    const orders = decide(deepFreeze(v));
    expect(orders.map(i => i.kind)).toEqual(['sendGrain', 'recover', 'rest', 'recruit', 'investigate', 'attack']);
    expect(orders[0]).toMatchObject({ fromCityId: 'A', toCityId: 'B', amount: 12 });
    expect(orders[1]).toMatchObject({ unitId: 'e' });
    expect(orders[2]).toMatchObject({ unitId: 'd' });
    expect(orders[3]).toMatchObject({ unitId: 'c', amount: 17 });
    expect(orders[5]).toMatchObject({ attackerUnitId: 'a', targetUnitId: 'x', sustain: true, assault: true });
    expect(new Set(orders.map(i => i.intentId)).size).toBe(6);
    orders.forEach((i, sequence) => {
      expect(i).toMatchObject({ seatId: v.seat.id, weekIndex: 4, sequence });
      expect(parseIntent(i)).toEqual(i);
    });
    expect(decide(v)).toEqual(orders);
    for (let n = 6; n >= 0; n--) {
      reversed.seat.weeklyActionLimit = n;
      expect(decide(reversed)).toEqual(orders.slice(0, n));
    }
  });

  test('one store cannot ship its own reserve twice; closed links do not connect', () => {
    const v = view();
    v.cities = [city('A', { grain: 27 }), city('B', { grain: 0 }), city('C', { grain: 0, shortage: true }), city('D', { grain: 0 })];
    v.units.push(unit('b', 'B'), unit('c', 'C'), unit('d', 'D'));
    v.roads = [road('A', 'B'), road('C', 'B'), road('A', 'D', false)];
    // 100 troops need 3/week. Leave 12 in A and ship at most 15 via open roads.
    const orders = decide(v);
    expect(orders).toHaveLength(2);
    expect(orders[0]).toMatchObject({ kind: 'sendGrain', fromCityId: 'A', toCityId: 'C', amount: 12 });
    expect(orders[1]).toMatchObject({ kind: 'sendGrain', fromCityId: 'A', toCityId: 'B', amount: 3 });
  });

  test('recovery, rest and monthly recruitment share locks and local gold, not another city’s funds', () => {
    const v = view();
    v.cities = [city('A', { gold: 107, populationPersons: 100_000 }), city('B')];
    v.units = [unit('low', 'A', { morale: 30 }), unit('other', 'A', { morale: 50 }), unit('fit'),
      unit('busy'), unit('wounded', 'A', { troopCount: 0, morale: 0 }), unit('cut', 'B')];
    v.lockedUnitIds = ['busy'];
    v.recoverableUnitIds = ['busy', 'wounded', 'cut'];
    const orders = decide(v);
    expect(orders).toHaveLength(3);
    expect(orders[0]).toMatchObject({ kind: 'recover', unitId: 'wounded' });
    expect(orders[1]).toMatchObject({ kind: 'rest', unitId: 'low' });
    expect(orders[2]).toMatchObject({ kind: 'recruit', unitId: 'fit', amount: 7 });
    v.weekIndex = 1;
    expect(decide(v).map(i => i.kind)).toEqual(['recover', 'rest']);
  });

  test('governor recruits once in the assigned city; minister only investigates visible distinct cases', () => {
    const v = view();
    v.cities = [city('A', { populationPersons: 50_000 }), city('B', { populationPersons: 999 })];
    v.units.push(unit('b', 'B'), unit('c', 'B'));
    v.contacts = [contact('foe')];
    v.incidentIds = ['z', 'a', 'z'];
    v.seat.role = 'governor';
    v.seat.cityId = 'B';
    expect(decide(v)).toHaveLength(1);
    expect(decide(v)[0]).toMatchObject({ kind: 'recruit', unitId: 'b', amount: 1 });
    v.seat.role = 'minister';
    const orders = decide(v);
    expect(orders).toHaveLength(2);
    expect(orders[0]).toMatchObject({ kind: 'investigate', incidentId: 'a' });
    expect(orders[1]).toMatchObject({ kind: 'investigate', incidentId: 'z' });
    v.seat.controller = 'human';
    expect(decide(v)).toEqual([]);
  });

  test('attacks need a free adjacent pair, visible strength and no peace; no raw enemy fallback', () => {
    const v = view();
    v.seat.role = 'general';
    v.units.push(unit('b'), unit('c'), unit('hidden', 'X', { ownerId: 'south' }));
    v.cities.push(city('X', { ownerId: 'south', cityDefense: 100 }));
    v.contacts = [contact('remote', 'Y'), contact('friend', 'X', 'east'), contact('busy'),
      { ...contact('strong'), strengthBand: 200 }];
    v.peaceFactionIds = ['east'];
    v.lockedUnitIds = ['busy', 'a'];
    expect(decide(v)).toEqual([]);
    v.contacts.push(contact('x'), contact('x2'));
    const result = decide(v);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ kind: 'attack', attackerUnitId: 'b', targetUnitId: 'x', assault: false });
    v.units.pop();
    v.cities.pop();
    expect(decide(v)).toEqual(result);
  });

  test('only the ruler seeks truce at month start, never also attacks that faction', () => {
    const v = view();
    v.units = [unit('tired', 'A', { morale: 30 }), unit('ready', 'B')];
    v.cities.push(city('B'));
    v.borders.push({ id: 'BY', fromCityId: 'B', toCityId: 'Y' });
    v.contacts = [contact('x'), contact('y', 'Y')];
    v.lockedUnitIds = ['tired'];
    const orders = decide(v);
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ kind: 'truce', targetFactionId: 'south' });
    expect(parseIntent(orders[0])).toEqual(orders[0]!);
    v.weekIndex = 3;
    expect(decide(v).map(i => i.kind)).toEqual(['attack']);
    v.weekIndex = 4;
    v.seat.role = 'general';
    expect(decide(v).map(i => i.kind)).toEqual(['attack']);
    v.seat.role = 'ruler';
    v.peaceFactionIds = ['south'];
    expect(decide(v)).toEqual([]);
  });
});
