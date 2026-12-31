import {parseAdmission} from './formation.ts';
import {signature,signatures} from './actions.ts';
import type {Action,Argument,Params,Scalar} from './domain.ts';
import type { Border, City, Cohort, CohortStatus, Fact, Genesis, InitiativePreparation, Intent, Road, Roster, Script, Seat, TrainingSite, TroopType, Unit } from './model.ts';

// Schema layer: read only own JSON data properties, building a fresh tree in input order.
type Reader<T> = (raw: unknown, path: string) => T;

function invalid(path: string, reason: string): never {
  throw new TypeError(`schema ${path}: ${reason}`);
}

function property(raw: object, key: string, path: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(raw, key);
  if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
    invalid(path, 'expected own enumerable data property');
  }
  return descriptor.value;
}

function record<T extends object>(
  fields: { [K in keyof T as undefined extends T[K] ? never : K]: Reader<T[K]> },
  optional: { [K in keyof T as undefined extends T[K] ? K : never]?: Reader<Exclude<T[K], undefined>> } = {},
): Reader<T> {
  return (raw, path) => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) invalid(path, 'expected record');
    const proto = Object.getPrototypeOf(raw);
    if (proto !== Object.prototype && proto !== null) invalid(path, 'expected plain record');
    for (const key of Reflect.ownKeys(raw)) {
      if (!Object.hasOwn(fields, key) && !Object.hasOwn(optional, key)) invalid(path, `unexpected field ${String(key)}`);
    }
    const result = {} as T;
    const fieldsMap = fields as Record<string, Reader<unknown>>;
    for (const key in fieldsMap) {
      if (!Object.hasOwn(fieldsMap, key)) continue;
      const fieldPath = `${path}.${key}`;
      (result as Record<string, unknown>)[key] = fieldsMap[key]!(property(raw, key, fieldPath), fieldPath);
    }
    for (const [key, reader] of Object.entries(optional as Record<string, Reader<unknown>>)) {
      if (Object.hasOwn(raw, key)) {
        const fieldPath = `${path}.${key}`;
        (result as Record<string, unknown>)[key] = reader(property(raw, key, fieldPath), fieldPath);
      }
    }
    return result;
  };
}

function list<T>(read: Reader<T>, min = 0): Reader<T[]> {
  return (raw, path) => {
    if (!Array.isArray(raw) || Object.getPrototypeOf(raw) !== Array.prototype) invalid(path, 'expected array');
    if (raw.length < min) invalid(path, 'empty array');
    if (Reflect.ownKeys(raw).length !== raw.length + 1) invalid(path, 'sparse array or extra keys');
    const result: T[] = [];
    for (let i = 0; i < raw.length; i++) {
      const itemPath = `${path}[${i}]`;
      result.push(read(property(raw, String(i), itemPath), itemPath));
    }
    return result;
  };
}

function integer(min: number, max: number): Reader<number> {
  return (raw, path) => {
    if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || Object.is(raw, -0) || raw < min || raw > max) {
      invalid(path, `expected integer in [${min}, ${max}]`);
    }
    return raw;
  };
}

const count = integer(0, 1_000_000_000);
const score = integer(0, 100);
const bool: Reader<boolean> = (raw, path) => typeof raw === 'boolean' ? raw : invalid(path, 'expected boolean');
const id: Reader<string> = (raw, path) => {
  if (typeof raw !== 'string' || !/^[a-zA-Z0-9_.-]{1,64}$/.test(raw) ||
      raw === '__proto__' || raw === 'prototype' || raw === 'constructor') invalid(path, 'invalid ID');
  return raw;
};

function literal<T extends string>(value: T): Reader<T> {
  return (raw, path) => raw === value ? value : invalid(path, `expected ${value}`);
}

function oneOf<T extends string | number>(...values: T[]): Reader<T> {
  return (raw, path) => {
    for (const value of values) if (raw === value) return value;
    return invalid(path, `expected one of ${values.join(', ')}`);
  };
}

const trainingSite = record<TrainingSite>({
  ownerId: id, technology: bool, region: bool, level: integer(0, 3), damaged: bool,
});
const city = record<City>({
  id, ownerId: id, capitalId: id, agriculture: score, commerce: score, grain: count, gold: count,
  cityMorale: score, citySecurity: score, alienation: score, shortage: bool,
}, { cityDefense: score, populationPersons: count, trainingSite });
const unitFields = record<Unit>({
  id, cityId: id, ownerId: id, rationLineId: id, troopCount: count, morale: score, deserted: count, routed: count,
}, {forceId:id});
const unit: Reader<Unit> = (raw, path) => {
  const value = unitFields(raw, path);
  if (value.troopCount > 0 && value.morale === 0) invalid(`${path}.morale`, 'active troops require morale');
  return value;
};
const roadFields = record<Road>({
  id, from: id, to: id, cost: integer(1, 1000), penalty: integer(0, 400), open: bool,
}, {terrain:oneOf('plain','mountain','pass','ford')});
const road:Reader<Road>=(raw,path)=>{
  const value=roadFields(raw,path);
  if(value.terrain!==undefined&&value.penalty!==0)invalid(path+'.penalty','explicit terrain cannot be combined with a manual penalty');
  return value;
};
const seatFields = record<Seat>({ id, factionId: id, weeklyActionLimit: integer(1, 9) }, {
  controller: oneOf('human', 'ai'), role: oneOf('ruler', 'governor', 'minister', 'general'),
  cityId: id, characterId: id, politics: score,
});
const seat: Reader<Seat> = (raw, path) => {
  const value = seatFields(raw, path);
  if (value.role === 'governor' && value.cityId === undefined) invalid(`${path}.cityId`, 'governor requires city');
  return value;
};
const border = record<Border>({ id, fromCityId: id, toCityId: id }, {
  terrain: oneOf('plain', 'forest', 'mountain', 'street'), distance: oneOf(1, 2),
});
const troopType: Reader<TroopType> = (raw, path) => {
  if (raw === 'spear' || raw === 'halberd' || raw === 'cavalry' || raw === 'crossbow') return raw;
  return invalid(path, 'unknown troop type');
};
const status: Reader<CohortStatus> = (raw, path) => {
  if (raw === 'active' || raw === 'wounded' || raw === 'captured' || raw === 'routed') return raw;
  return invalid(path, 'unknown cohort status');
};
const cohortFields = record<Cohort>({
  id, status, troopCount: count, training: score, battleCount: count,
}, { exitMorale: score, troopType });
const cohort: Reader<Cohort> = (raw, path) => {
  const value = cohortFields(raw, path);
  if (value.exitMorale !== undefined) {
    if (value.status !== 'wounded' && value.status !== 'routed') invalid(`${path}.exitMorale`, 'expected wounded or routed cohort');
    if (value.status === 'routed' && value.exitMorale !== 0) invalid(`${path}.exitMorale`, 'routed morale must be zero');
  }
  return value;
};
const roster = record<Roster>({ unitId: id, troopType, dead: count, cohorts: list(cohort) });
const preparation = record<InitiativePreparation>({
  unitId: id, recon: score, terrainPrep: score, commandPrep: score,
});
const genesis = record<Genesis>({
  worldId: id, worldSeed: id, randomProfile: oneOf('zero','low','full'), cities: list(city, 1),
  units: list(unit), roads: list(road), seats: list(seat, 1),
}, { borders: list(border), admission:parseAdmission, initiative: list(preparation, 1) });

const header = { intentId: id, seatId: id, weekIndex: count, sequence: count };
const sendGrain = record<Extract<Intent, { kind: 'sendGrain' }>>({
  ...header, kind: literal('sendGrain'), fromCityId: id, toCityId: id, amount: integer(1, 1_000_000_000),
});
const hold = record<Extract<Intent, { kind: 'hold' }>>({ ...header, kind: literal('hold'), unitId: id });
const recover = record<Extract<Intent, { kind: 'recover' }>>({ ...header, kind: literal('recover'), unitId: id });
const rest = record<Extract<Intent, { kind: 'rest' }>>({ ...header, kind: literal('rest'), unitId: id });
const train = record<Extract<Intent, { kind: 'train' }>>({ ...header, kind: literal('train'), unitId: id });
const exchange = record<Extract<Intent, { kind: 'exchange' }>>({
  ...header, kind: literal('exchange'), captorUnitId: id, prisonerUnitId: id, episodeId: id, price: count,
});
const attack = record<Extract<Intent, { kind: 'attack' }>>({
  ...header, kind: literal('attack'), attackerUnitId: id, targetUnitId: id,
}, { forceId:id, sustain: bool, assault: bool, pursue: bool });
const recruit = record<Extract<Intent, { kind: 'recruit' }>>({
  ...header, kind: literal('recruit'), unitId: id, amount: integer(1, 1_000_000_000),
});
const truce = record<Extract<Intent, { kind: 'truce' }>>({
  ...header, kind: literal('truce'), targetFactionId: id,
});
const investigate = record<Extract<Intent, { kind: 'investigate' }>>({
  ...header, kind: literal('investigate'), incidentId: id,
});
const choose = record<Extract<Intent, { kind: 'choose' }>>({ ...header, kind: literal('choose'), cardId: id });
const roadFact = record<Extract<Fact, { kind: 'road' }>>({
  weekIndex: count, kind: literal('road'), roadId: id, open: bool,
});
const siege = record<Extract<Fact, { kind: 'siege' }>>({
  weekIndex: count, kind: literal('siege'), cityId: id, encirclement: score,
});

const incident = record<Extract<Fact, { kind: 'incident' }>>({
  weekIndex: count, kind: literal('incident'), incidentId: id, actorId: id, victimId: id,
  loss: count, release: oneOf('private', 'W5', 'C4'),
});

function kind(raw: unknown, path: string): unknown {
  if (typeof raw !== 'object' || raw === null) invalid(path, 'expected record');
  return property(raw, 'kind', `${path}.kind`);
}

function readArgument(type:Argument):Reader<Scalar>{
  switch(type){
    case 'flag':return bool;
    case 'score':return score;
    case 'positive':return integer(1,1000000000);
    case 'int':return integer(-1000000000,1000000000);
    default:return typeof type==='string'?id:oneOf(...type);
  }
}
const act:Reader<Action>=(raw,path)=>{
  const read=(key:string)=>id(property(raw as object,key,path+'.'+key),path+'.'+key);
  const domain=read('domain'),action=read('action');
  if(!Object.hasOwn(signatures,domain)||!Object.hasOwn(signatures[domain]!,action))invalid(path,'unknown domain action');
  const spec=signature({domain,action});
  const map=(args:Record<string,Argument>)=>Object.fromEntries(Object.entries(args).map(([name,type])=>[name,readArgument(type)]));
  const args=record<Params>(map(spec.fields),map(spec.optional??{}));
  return record<Action>({...header,kind:literal('act'),action:id,domain:id,args},{batchId:id})(raw,path);
};
const intent: Reader<Intent> = (raw, path) => {
  switch (kind(raw, path)) {
    case 'act': return act(raw,path);
    case 'hold': return hold(raw, path);
    case 'recover': return recover(raw, path);
    case 'rest': return rest(raw, path);
    case 'train': return train(raw, path);
    case 'exchange': return exchange(raw, path);
    case 'sendGrain': return sendGrain(raw, path);
    case 'attack': return attack(raw, path);
    case 'recruit': return recruit(raw, path);
    case 'truce': return truce(raw, path);
    case 'investigate': return investigate(raw, path);
    case 'choose': return choose(raw, path);
    default: return invalid(`${path}.kind`, 'unknown intent');
  }
};
const fact: Reader<Fact> = (raw, path) => {
  switch (kind(raw, path)) {
    case 'road': return roadFact(raw, path);
    case 'siege': return siege(raw, path);
    case 'incident': {
      const value = incident(raw, path);
      if (value.actorId === value.victimId) invalid(`${path}.victimId`, 'expected distinct factions');
      return value;
    }
    default: return invalid(`${path}.kind`, 'unknown fact');
  }
};
const script = record<Script>({ genesis, intents: list(intent), facts: list(fact) }, { rosters: list(roster), domains:list(oneOf(...Object.keys(signatures)),1) });

// Semantic layer: resolve typed references only after the entire input has been copied.
function reject(path: string, reason: string): never {
  throw new Error(`semantic ${path}: ${reason}`);
}

function indexGenesis(g: Genesis, path: string, allowCrossBorder = false) {
  const ids = new Set<string>();
  function index<T extends { id: string }>(rows: T[], name: string): Map<string, T> {
    const byId = new Map<string, T>();
    for (const [i, row] of rows.entries()) {
      if (ids.has(row.id)) reject(`${path}.${name}[${i}].id`, 'duplicate entity ID');
      ids.add(row.id);
      byId.set(row.id, row);
    }
    return byId;
  }
  const cities = index(g.cities, 'cities');
  const units = index(g.units, 'units');
  if (g.initiative !== undefined) {
    const prepared = new Set<string>();
    for (const [i, { unitId }] of g.initiative.entries()) {
      const ref = `${path}.initiative[${i}].unitId`;
      if (!units.has(unitId)) reject(ref, 'unknown unit');
      if (prepared.has(unitId)) reject(ref, 'duplicate preparation');
      prepared.add(unitId);
    }
    if (prepared.size !== units.size) reject(`${path}.initiative`, 'missing unit preparation');
    // IDs are ASCII, so code-unit order equals UTF-8 byte order. Sort only the detached copy.
    g.initiative.sort((a, b) => a.unitId < b.unitId ? -1 : a.unitId > b.unitId ? 1 : 0);
  }
  const roads = index(g.roads, 'roads');
  const seats = index(g.seats, 'seats');
  const borders = g.borders === undefined ? new Map<string, Border>() : index(g.borders, 'borders');
  const factions = new Set(g.cities.map(c => c.ownerId));
  for (const [i, c] of g.cities.entries()) {
    if (c.trainingSite && c.trainingSite.ownerId !== c.ownerId) {
      reject(`${path}.cities[${i}].trainingSite.ownerId`, 'expected initial city owner');
    }
    const capital = cities.get(c.capitalId);
    if (!capital || capital.ownerId !== c.ownerId || capital.capitalId !== capital.id) {
      reject(`${path}.cities[${i}].capitalId`, 'expected own self-referencing capital');
    }
  }
  for (const [i, u] of g.units.entries()) {
    if (cities.get(u.cityId)?.ownerId !== u.ownerId) reject(`${path}.units[${i}].cityId`, 'expected own city');
  }
  for (const [i, r] of g.roads.entries()) {
    const from = cities.get(r.from);
    const to = cities.get(r.to);
    if (!from || !to || from === to) reject(`${path}.roads[${i}]`, 'expected distinct cities');
    if (!allowCrossBorder && from.ownerId !== to.ownerId) {
      reject(`${path}.roads[${i}]`, 'expected distinct cities of one faction');
    }
  }
  // DIP-003 / WAR-001: in a treaty map an existing road can become a front
  // after C1. Declaring its terrain at genesis grants neither passage nor a target.
  const interior = new Set(allowCrossBorder ? g.roads.map(r=>[r.from,r.to].sort().join('/')) : []);
  const pairs = new Set<string>();
  for (const [i, b] of (g.borders ?? []).entries()) {
    const a = cities.get(b.fromCityId), z = cities.get(b.toCityId);
    if (!a || !z || a.id === z.id || (a.ownerId === z.ownerId && !interior.has([a.id,z.id].sort().join('/')))) {
      reject(`${path}.borders[${i}]`, 'expected distinct cities of different factions or a treaty map road');
    }
    const key = [a.id, z.id].sort().join('/');
    if (pairs.has(key)) reject(`${path}.borders[${i}]`, 'duplicate border');
    pairs.add(key);
  }
  const characters = new Set<string>();
  for (const [i, s] of g.seats.entries()) {
    const seatPath = `${path}.seats[${i}]`;
    if (!factions.has(s.factionId)) reject(`${seatPath}.factionId`, 'unknown faction');
    if (s.cityId !== undefined && cities.get(s.cityId)?.ownerId !== s.factionId) {
      reject(`${seatPath}.cityId`, 'expected own city');
    }
    if (s.characterId !== undefined) {
      if (characters.has(s.characterId)) reject(`${seatPath}.characterId`, 'duplicate character ID');
      characters.add(s.characterId);
    }
  }
  return { cities, units, roads, seats, borders, factions };
}

export function parseGenesis(raw: unknown): Genesis {
  const result = genesis(raw, 'genesis');
  indexGenesis(result, 'genesis');
  return result;
}

export function parseIntent(raw: unknown): Intent {
  return intent(raw, 'intent');
}

export function parseFact(raw: unknown): Fact {
  return fact(raw, 'fact');
}

export function parseScript(raw: unknown): Script {
  const result = script(raw, 'script');
  // DIP-003: this admits map edges only. Transit still requires a live grant.
  const { cities, units, roads, seats, factions } = indexGenesis(result.genesis, 'script.genesis', result.domains?.includes('treaties'));
  const incidents = new Set<string>(), weeklyFacts = new Set<string>();
  for (const [i, event] of result.facts.entries()) {
    const path = `script.facts[${i}]`;
    if (event.kind === 'incident') {
      if (!factions.has(event.actorId)) reject(`${path}.actorId`, 'unknown faction');
      if (!factions.has(event.victimId)) reject(`${path}.victimId`, 'unknown faction');
      if (incidents.has(event.incidentId)) reject(`${path}.incidentId`, 'duplicate incident ID');
      incidents.add(event.incidentId);
      continue;
    }
    const target = event.kind === 'road' ? event.roadId : event.cityId;
    if (!(event.kind === 'road' ? roads : cities).has(target)) reject(path, 'unknown fact target');
    const key = `${event.weekIndex}:${event.kind}:${target}`;
    if (weeklyFacts.has(key)) reject(path, 'duplicate weekly fact');
    weeklyFacts.add(key);
  }
  const enabled=new Set(result.domains??[]);
  if(enabled.size!==(result.domains??[]).length)reject('script.domains','duplicate domain');
  const batchKeys=new Map<string,string>();
  // INTENT-001: preserve retries and conflicting payloads for kernel arbitration.
  for (const [i, cmd] of result.intents.entries()) {
    const path = `script.intents[${i}]`;
    if (!seats.has(cmd.seatId)) reject(`${path}.seatId`, 'unknown seat');
    switch (cmd.kind) {
      case 'act': {
        if(!enabled.has(cmd.domain))reject(path,'DOMAIN_DISABLED');
        const spec=signature(cmd);
        if((spec.phase.startsWith('M')&&cmd.weekIndex%4!==0)||(spec.phase.startsWith('C')&&cmd.weekIndex%4!==3))reject(path,'INVALID_PHASE_WEEK');
        if(cmd.batchId){
          const key=cmd.seatId+':'+cmd.batchId,window=cmd.weekIndex+':'+spec.phase+((cmd.domain==='tactics'&&cmd.action==='order')?':tactical':'');
          if(batchKeys.has(key)&&batchKeys.get(key)!==window)reject(path,'BATCH_WINDOW');
          batchKeys.set(key,window);
        }
        for(const [name,type] of Object.entries({...spec.fields,...spec.optional})){
          const ref=cmd.args[name];if(ref===undefined)continue;
          if((type==='unit'&&!units.has(String(ref)))||(type==='seat'&&!seats.has(String(ref)))||(type==='city'&&!cities.has(String(ref)))||(type==='faction'&&!factions.has(String(ref))))reject(path+'.args.'+name,'unknown reference');
        }
        break;
      }
      case 'hold': case 'recover': case 'rest': case 'train': case 'recruit':
        if (!units.has(cmd.unitId)) reject(`${path}.unitId`, 'unknown unit');
        break;
      case 'exchange': {
        const captor = units.get(cmd.captorUnitId), prisoner = units.get(cmd.prisonerUnitId);
        if (!captor) reject(`${path}.captorUnitId`, 'unknown unit');
        if (!prisoner) reject(`${path}.prisonerUnitId`, 'unknown unit');
        if (captor.ownerId === prisoner.ownerId) reject(`${path}.prisonerUnitId`, 'expected units of different factions');
        // Only the kernel can match the opening attack ID to actual custody.
        break;
      }
      case 'attack':
        if (result.genesis.initiative !== undefined && cmd.forceId !== undefined) {
          reject(`${path}.forceId`, 'initiative does not support coordinated attacks');
        }
        if (!units.has(cmd.attackerUnitId)) reject(`${path}.attackerUnitId`, 'unknown unit');
        if (!units.has(cmd.targetUnitId)) reject(`${path}.targetUnitId`, 'unknown unit');
        break;
      case 'sendGrain':
        if (!cities.has(cmd.fromCityId)) reject(`${path}.fromCityId`, 'unknown city');
        if (!cities.has(cmd.toCityId)) reject(`${path}.toCityId`, 'unknown city');
        break;
      case 'truce':
        if (!factions.has(cmd.targetFactionId)) reject(`${path}.targetFactionId`, 'unknown faction');
        break;
      case 'investigate':
        if (!incidents.has(cmd.incidentId)) reject(`${path}.incidentId`, 'unknown incident');
        break;
      case 'choose':
        // Card availability depends on the seat's private offer, not Genesis.
        break;
    }
  }
  const seenUnits = new Set<string>(), seenCohorts = new Set<string>();
  for (const [i, roster] of (result.rosters ?? []).entries()) {
    const path = `script.rosters[${i}]`, unit = units.get(roster.unitId);
    if (!unit) reject(`${path}.unitId`, 'unknown unit');
    if (seenUnits.has(roster.unitId)) reject(`${path}.unitId`, 'duplicate roster');
    seenUnits.add(roster.unitId);
    const sums = { active: 0, wounded: 0, captured: 0, routed: 0 };
    const activeTypes = new Set<TroopType>();
    for (const [j, c] of roster.cohorts.entries()) {
      if (seenCohorts.has(c.id)) reject(`${path}.cohorts[${j}].id`, 'duplicate cohort ID');
      seenCohorts.add(c.id);
      if (c.troopCount === 0) reject(`${path}.cohorts[${j}].troopCount`, 'inactive cohort');
      if (c.status === 'active') {
        activeTypes.add(c.troopType ?? roster.troopType);
        if (activeTypes.size > 2) reject(`${path}.cohorts`, 'at most two active troop types');
      }
      sums[c.status] += c.troopCount;
      if (!Number.isSafeInteger(sums[c.status])) reject(`${path}.cohorts[${j}].troopCount`, 'count overflow');
    }
    if (sums.active !== unit.troopCount) reject(`${path}.cohorts`, 'active cohorts must sum to unit troops');
    if (sums.routed !== unit.routed) reject(`${path}.cohorts`, 'routed cohorts must sum to unit routed');
  }
  return result;
}
