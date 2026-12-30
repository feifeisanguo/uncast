import type { City, Ration, Road, Route, Unit } from '../../protocol/model.ts';
import { compare } from '../core/canonical.ts';

const FIXED = 1000n;

function integer(value: number, error: string, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new RangeError(error);
  return value;
}

function narrow(value: bigint): number {
  return integer(Number(value), 'INTEGER_OVERFLOW', Number.MIN_SAFE_INTEGER);
}

// Positive divisor; exact halves round away from zero.
function roundDiv(value: bigint, divisor: bigint): bigint {
  return value < 0n ? -((-value + divisor / 2n) / divisor) : (value + divisor / 2n) / divisor;
}

// STACK-001: a call evaluates one declared target. Local declarations can inherit
// the target; an explicitly addressed effect must belong to that same stack.
export interface Modifier {
  targetId?: string;
  targetStat?: string;
  dimension: string;
  operation: 'override' | 'add' | 'multiply';
  valuePermille: number;
  priority: number;
  topologyIndex?: number;
  declarationIndex: number;
  sourceId: string;
  effectId: string;
}

export interface StackPolicy {
  targetId: string;
  targetStat: string;
  // Independent factors are already converted to permille by the target rule.
  external?: Readonly<Record<string, 'independent' | 'governanceAction'>>;
}

const independentStats = new Set([
  'adversityPermille', 'warFatigue', 'encirclement', 'shortageLevel', 'marketIndexPermille', 'initialHalfWidth',
]);
const governanceStat = 'governanceEfficiencyPermille';
const governanceBounds = {
  distanceBasePermille: [700, 1000], pathPermille: [600, 1000], safetyPermille: [350, 1000],
  executionPermille: [300, 1100], localPermille: [550, 1000],
} as const;
const governanceDimensions = Object.keys(governanceBounds) as (keyof typeof governanceBounds)[];

function stackCheck(valid: unknown): asserts valid {
  if (!valid) throw new RangeError('INVALID_STACK');
}

function stackId(id: string): boolean {
  return typeof id === 'string' && id.trim().length > 0 && !/[\uD800-\uDFFF]/u.test(id);
}

function modifierOrder(a: Modifier, b: Modifier): number {
  return b.priority - a.priority || (a.topologyIndex ?? 0) - (b.topologyIndex ?? 0) ||
    a.declarationIndex - b.declarationIndex || compare(a.sourceId, b.sourceId) || compare(a.effectId, b.effectId);
}

// Ordered, private source detail. Never attach this to a public event or mutate inputs.
export function evaluateModifiers(
  baseValue: number, modifiers: readonly Modifier[], dimensionOrder: readonly string[], policy: StackPolicy,
): { value: number; sources: Modifier[] } {
  stackCheck(Number.isSafeInteger(baseValue) && policy && stackId(policy.targetId) && stackId(policy.targetStat) &&
    Array.isArray(modifiers) && Array.isArray(dimensionOrder));
  const groups = new Map<string, Modifier[]>();
  for (const dimension of dimensionOrder) {
    stackCheck(stackId(dimension) && !groups.has(dimension));
    groups.set(dimension, []);
  }
  const external = new Map(Object.entries(policy.external ?? {}));
  for (const [dimension, mode] of external) {
    stackCheck(groups.has(dimension) && (dimension === governanceStat ? mode === 'governanceAction' : mode === 'independent'));
    stackCheck(!Object.hasOwn(governanceBounds, dimension));
  }
  const seen = new Map<string, Modifier>();
  for (const m of modifiers) {
    stackCheck(m && typeof m === 'object');
    const group = groups.get(m.dimension);
    stackCheck(group && stackId(m.sourceId) && stackId(m.effectId) &&
      (m.targetId === undefined || m.targetId === policy.targetId) &&
      (m.targetStat === undefined || m.targetStat === policy.targetStat) &&
      ['override', 'add', 'multiply'].includes(m.operation) && Number.isSafeInteger(m.valuePermille) &&
      Number.isSafeInteger(m.priority) && Number.isSafeInteger(m.declarationIndex) && m.declarationIndex >= 0 &&
      (m.topologyIndex === undefined || (Number.isSafeInteger(m.topologyIndex) && m.topologyIndex >= 0)));
    // The other two components of the business key are constant for this call.
    const key = JSON.stringify([m.sourceId, m.effectId]);
    const prior = seen.get(key);
    if (prior) {
      stackCheck(prior.dimension === m.dimension && prior.operation === m.operation &&
        prior.valuePermille === m.valuePermille && modifierOrder(prior, m) === 0);
      continue;
    }
    seen.set(key, m);
    group.push(m);
  }

  let numerator = BigInt(baseValue), denominator = 1n;
  const sources: Modifier[] = [];
  for (const [dimension, group] of groups) {
    if (!group.length) continue;
    const mode = external.get(dimension);
    if (mode) {
      const factor = group[0]!;
      stackCheck(group.length === 1 && factor.operation === 'multiply' && factor.valuePermille >= 0);
      let value = factor.valuePermille;
      if (mode === 'governanceAction') {
        stackCheck(policy.targetStat !== governanceStat && value >= 400 && value <= 1000);
        if (value >= 850) value = 1000;
      }
      numerator *= BigInt(value);
      denominator *= FIXED;
      sources.push(factor);
      continue;
    }
    stackCheck(!independentStats.has(dimension) && dimension !== governanceStat);
    const governance = Object.hasOwn(governanceBounds, dimension);
    if (governance) stackCheck(policy.targetStat === governanceStat);
    if (dimension === 'executionPermille') stackCheck(group.length === 1);
    const [min, max] = governance ? governanceBounds[dimension as keyof typeof governanceBounds] : [500, 1500];
    const priorities = new Set<number>();
    let base = FIXED, delta = 0n, product = 1n, scale = 1n;
    for (const m of group.sort(modifierOrder)) {
      const value = BigInt(m.valuePermille);
      if (m.operation === 'override') {
        stackCheck(!priorities.has(m.priority)); // Even a shadowed tie is an invalid declaration.
        priorities.add(m.priority);
        if (priorities.size > 1) continue;
        base = value;
      } else if (m.operation === 'add') delta += value;
      else {
        product *= value;
        scale *= FIXED;
      }
      sources.push(m);
    }
    const raw = (base + delta) * product;
    const low = BigInt(min) * scale, high = BigInt(max) * scale;
    numerator *= raw < low ? low : raw > high ? high : raw;
    denominator *= FIXED * scale;
  }
  const value = roundDiv(numerator, denominator);
  stackCheck(value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER));
  return { value: Number(value), sources };
}

export function applyModifiers(
  baseValue: number, modifiers: readonly Modifier[], dimensionOrder: readonly string[], externalPolicy: StackPolicy,
): number {
  return evaluateModifiers(baseValue, modifiers, dimensionOrder, externalPolicy).value;
}

function ascii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sequence(a: readonly string[], b: readonly string[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const order = ascii(a[i]!, b[i]!);
    if (order !== 0) return order;
  }
  return a.length - b.length;
}

type Label = { cost: bigint; penalty: bigint; path: string[]; edges: string[] };
const terrainPenalty = {plain:0, mountain:30, pass:50, ford:40} as const;

function compareLabels(a: Label, b: Label): number {
  if (a.cost !== b.cost) return a.cost < b.cost ? -1 : 1;
  return sequence(a.path, b.path) || sequence(a.edges, b.edges);
}

// ROUTE-001: every open road has the same (own-faction) access rank.
export function findRoute(roads: readonly Road[], from: string, to: string): Route | null {
  const graph = new Map<string, Road[]>();
  for (const road of roads) {
    integer(road.cost, 'INVALID_ROAD_COST', 1);
    integer(road.penalty, 'INVALID_PENALTY', Number.MIN_SAFE_INTEGER);
    if (!road.open) continue;
    for (const node of [road.from, road.to]) {
      const adjacent = graph.get(node) ?? [];
      adjacent.push(road);
      graph.set(node, adjacent);
    }
  }

  const settled = new Set<string>();
  const frontier = new Map<string, Label>();
  frontier.set(from, { cost: 0n, penalty: 0n, path: [from], edges: [] });
  while (frontier.size > 0) {
    let best: Label | undefined;
    for (const label of frontier.values()) {
      if (!best || compareLabels(label, best) < 0) best = label;
    }
    if (!best) break;
    const node = best.path[best.path.length - 1]!;
    if (node === to) return { cost: narrow(best.cost), penalty: narrow(best.penalty), path: best.path };
    frontier.delete(node);
    settled.add(node);
    for (const road of graph.get(node) ?? []) {
      const next = road.from === node ? road.to : road.from;
      if (settled.has(next)) continue;
      const candidate = {
        cost: best.cost + BigInt(road.cost), penalty: best.penalty + BigInt(road.terrain===undefined ? road.penalty : terrainPenalty[road.terrain]),
        path: [...best.path, next], edges: [...best.edges, road.id],
      };
      const old = frontier.get(next);
      if (!old || compareLabels(candidate, old) < 0) frontier.set(next, candidate);
    }
  }
  return null;
}

// GOV-001: in this profile the courier travels one cost unit per week.
const distanceByWeek = [1000, 950, 920, 890, 860, 830, 830, 790, 790, 790, 750, 750, 750];

const attitudeDeltas = [50, 0, -50, -100, -200];

export function executionPermille(ability: number, attitudeDelta: number, clarity: number): number {
  integer(ability, 'INVALID_FACTOR', 0, 100);
  integer(clarity, 'INVALID_FACTOR', 0, 100);
  if (!attitudeDeltas.includes(attitudeDelta)) throw new RangeError('INVALID_FACTOR');
  const clarityDelta = clarity >= 80 ? 30 : clarity >= 60 ? 0 : clarity >= 40 ? -60 : -120;
  return Math.max(300, Math.min(1100, 600 + 4 * ability + attitudeDelta + clarityDelta));
}

export function computeEfficiency(
  distanceBasePermille: number, pathPermille: number, safetyPermille: number, executionPermille: number,
  localPermille: number, hasRoute: boolean, routeWeeks: number | null, isRemote: boolean,
) {
  if (hasRoute) {
    if (routeWeeks === null) throw new RangeError('INVALID_FACTOR');
    integer(routeWeeks, 'INVALID_FACTOR');
  }
  const factors = { distanceBasePermille, pathPermille, safetyPermille, executionPermille, localPermille };
  const modifiers = governanceDimensions.map((dimension, declarationIndex): Modifier => {
    const [min, max] = governanceBounds[dimension];
    const valuePermille = integer(factors[dimension], 'INVALID_FACTOR', min, max);
    return { dimension, operation: 'override', valuePermille, priority: 0, declarationIndex,
      sourceId: 'GOV-001', effectId: dimension };
  });
  const isolated = !hasRoute || (isRemote && routeWeeks !== null && routeWeeks > 12);
  const result = isolated ? 250 : applyModifiers(1000, modifiers, governanceDimensions,
    { targetId: 'GOV-001', targetStat: governanceStat });
  const governanceEfficiencyPermille = Math.max(250, Math.min(1000, result));
  const tier = result >= 850 ? '畅通' : result >= 650 ? '折损' : result >= 400 ? '迟滞' : '隔绝';
  return { governanceEfficiencyPermille, tier, autonomous: tier === '隔绝' };
}

type GovernanceCity = Pick<City, 'id' | 'capitalId' | 'cityMorale' | 'citySecurity' | 'alienation' | 'shortage'>;
type Governor = { politics: number; loyalty: number; governmentClarity: number };
type GovernanceRoad = Omit<Road, 'penalty'> & { terrain: 'plain' | 'mountain' | 'pass' | 'ford' };

export function routedEfficiency(city: Readonly<GovernanceCity>, route: Route | null, besieged: boolean, governor?: Readonly<Governor>) {
  const remote = !governor && city.id !== city.capitalId;
  const isolated = { governanceEfficiencyPermille: 250, tier: '隔绝', autonomous: true };
  if (!route) return isolated;
  const weeks = integer(route.cost, 'INVALID_FACTOR');
  if (remote && weeks > 12) return isolated;
  const distance = remote ? distanceByWeek[weeks]! : 1000;
  const penalty = integer(route.penalty, 'INVALID_FACTOR', Number.MIN_SAFE_INTEGER);
  const pathPermille = 1000 - Math.min(400, Math.max(0, penalty));
  const morale = integer(city.cityMorale, 'INVALID_FACTOR', 0, 100);
  const security = integer(city.citySecurity, 'INVALID_FACTOR', 0, 100);
  const alienation = integer(city.alienation, 'INVALID_FACTOR', 0, 100);
  const localBase = narrow(roundDiv(BigInt(6 * morale + 4 * security), 10n));
  // Existing profile: remote 观望 / capital 安分, clarity 70, capital politics 90.
  let executionAbility = remote ? localBase : 90;
  let tierIndex = remote ? 2 : 1;
  if (governor) {
    const politics = integer(governor.politics, 'INVALID_FACTOR', 0, 100);
    const loyalty = integer(governor.loyalty, 'INVALID_FACTOR', 0, 100);
    executionAbility = narrow(roundDiv(BigInt(8 * politics + 2 * localBase), 10n));
    tierIndex = loyalty >= 80 ? 0 : loyalty >= 60 ? 1 : loyalty >= 40 ? 2 : loyalty >= 20 ? 3 : 4;
  }
  const attitude = attitudeDeltas[Math.min(4, tierIndex + (alienation >= 40 ? 1 : 0))]!;
  const execution = executionPermille(executionAbility, attitude, governor ? governor.governmentClarity : 70);
  const local = 1000 - (besieged ? 150 : 0) - (city.shortage ? 80 : 0) - (morale < 30 ? 50 : 0);
  const result = computeEfficiency(distance, pathPermille, 1000, execution, local, true, weeks, remote);
  return { ...result, localBase, executionAbility, pathPermille, executionPermille: execution };
}

export function efficiency(city: Readonly<City>, route: Route | null, besieged: boolean): number {
  return routedEfficiency(city, route, besieged).governanceEfficiencyPermille;
}

// GOV-001 opt-in 8:2 trial, already appointed. Own roads, clear weather, no facilities,
// hostile contact or courier risks. The factor trace is private, not a projection.
export function appointedEfficiency(
  city: Readonly<GovernanceCity>, governor: Readonly<Governor>, roads: readonly GovernanceRoad[],
) {
  const route = findRoute(roads.map(road => {
    if (!Object.hasOwn(terrainPenalty, road.terrain)) throw new RangeError('INVALID_FACTOR');
    return { ...road, penalty: 0 };
  }), city.capitalId, city.id);
  return routedEfficiency(city, route, false, governor);
}

// GOV-002: W5 uses this week's receipt, not the shortage frozen at W0.
export function risk(city: Readonly<City>, efficiency: number, shortage: boolean, besieged: boolean): number {
  integer(efficiency, 'INVALID_FACTOR', 250, 1000);
  const remote = city.id !== city.capitalId;
  const base = efficiency < 400 ? 6 : remote && efficiency < 650 ? 3 : remote && efficiency < 850 ? 1 : 0;
  if (base === 0) return 0;
  return base + (shortage ? 2 : 0) + (city.cityMorale < 30 ? 2 : 0) + (besieged ? 1 : 0);
}

// ECO-004: only the fourth deposit receives the monthly remainder.
export function produce(stat: number, yieldRate: number, weekOfMonth: number): number {
  integer(weekOfMonth, 'invalidWeek', 1, 4);
  const month = BigInt(integer(stat, 'INVALID_STAT')) * BigInt(integer(yieldRate, 'INVALID_YIELD'));
  const quarter = month / 4n;
  return narrow(weekOfMonth === 4 ? month - 3n * quarter : quarter);
}

function byId(a: Unit, b: Unit): number {
  return ascii(a.id, b.id);
}

function headcount(units: readonly Unit[]): bigint {
  return units.reduce((sum, unit) => sum + BigInt(unit.troopCount), 0n);
}

// ECO-005 and WAR-008 share the same largest-remainder tie break. Only
// positive-strength units enter a pool; the two rules form different pools.
function apportion(units: readonly Unit[], total: bigint, people: bigint): Map<string, number> {
  let left = total;
  const rows = units.map(unit => {
    const weighted = total * BigInt(unit.troopCount);
    const amount = weighted / people;
    left -= amount;
    return { unit, amount, remainder: weighted % people };
  });
  rows.sort((a, b) => a.remainder === b.remainder ? byId(a.unit, b.unit) : a.remainder > b.remainder ? -1 : 1);
  const result = new Map<string, number>();
  for (const row of rows) {
    result.set(row.unit.id, narrow(row.amount + (left > 0n ? 1n : 0n)));
    if (left > 0n) left--;
  }
  return result;
}

// ECO-005 / WAR-003: the caller supplies one eligible supply group and store.
export function feed(units: readonly Unit[], stock: number, grainPerThousand: number): Ration {
  integer(stock, 'invalidStock');
  const rate = BigInt(integer(grainPerThousand, 'missingSupplyRate', 1));
  const active = units.filter(unit => integer(unit.troopCount, 'negativePersons') > 0);
  active.sort((a, b) => ascii(a.rationLineId, b.rationLineId) || byId(a, b));
  const need = narrow((headcount(active) * rate + FIXED - 1n) / FIXED);
  const paid = Math.min(stock, need);
  let remaining = BigInt(paid) * FIXED;
  const shares: Ration['shares'] = [];
  for (let start = 0; start < active.length;) {
    let end = start + 1;
    while (end < active.length && active[end]!.rationLineId === active[start]!.rationLineId) end++;
    const line = active.slice(start, end);
    const people = headcount(line);
    const demand = people * rate;
    const hungry = remaining < demand;
    const issued = hungry ? remaining : demand;
    const amounts = apportion(line, issued, people);
    for (const unit of line) {
      shares.push({ id: unit.id, needMilli: narrow(BigInt(unit.troopCount) * rate), paidMilli: amounts.get(unit.id)!, hungry });
    }
    remaining -= issued;
    start = end;
  }
  return { need, paid, wasteMilli: narrow(remaining), shares };
}

// WAR-008: morale is per unit; desertion still pools the entire exposed group.
export type HungerLoss = number | ((unit: Unit) => number);
export function attrition(
  units: readonly Unit[], ration: Ration, besieged: boolean, desertionPermille: number, hungerLoss: HungerLoss,
): Unit[] {
  if (typeof hungerLoss === 'number') integer(hungerLoss, 'INVALID_HUNGER_LOSS');
  const hungry = new Set(ration.shares.filter(share => share.hungry).map(share => share.id));
  const affected = units.filter(unit => integer(unit.troopCount, 'negativePersons') > 0 && hungry.has(unit.id));
  let losses = new Map<string, number>();
  if (besieged && affected.length > 0) {
    const rate = integer(desertionPermille, 'invalidDesertionRate', 30, 50);
    const people = headcount(affected);
    losses = apportion(affected, roundDiv(people * BigInt(rate), FIXED), people);
  }
  return units.map(unit => {
    if (unit.troopCount === 0) return { ...unit };
    const lost = losses.get(unit.id) ?? 0;
    const remaining = unit.troopCount - lost;
    const due = hungry.has(unit.id) ? (typeof hungerLoss === 'number' ? hungerLoss : hungerLoss(unit)) : 0;
    const morale = Math.max(0, unit.morale - integer(due, 'INVALID_HUNGER_LOSS'));
    const routed = morale === 0 ? remaining : 0;
    return {
      ...unit, morale, troopCount: remaining - routed,
      deserted: integer(unit.deserted + lost, 'INTEGER_OVERFLOW'),
      routed: integer(unit.routed + routed, 'INTEGER_OVERFLOW'),
    };
  }).sort(byId);
}
