import type { Border, City, Intent, Road, Seat, Unit } from '../../protocol/model.ts';
import { canonical, compare } from '../core/canonical.ts';
import { commitMonth, rankCampaign, selectMonth, type MonthlyOptions } from './strategy.ts';
import { feed, findRoute } from '../rules/domain.ts';
import { authorized } from '../rules/muster.ts';
import { rest } from '../rules/recovery.ts';

export interface Observation {
  domains?: string[];
  monthlyOptions?: MonthlyOptions;
  supplyDeadlines?: Record<string, number>;
  unavailable?: boolean;
  weeklyActionsLeft?: number;
  trigger?: 'timeout' | 'disconnected' | 'staleView';
  seat: Seat;
  weekIndex: number;
  cities: City[];
  units: Unit[];
  contacts: { unitId: string; cityId: string; factionId: string; strengthBand: number; defenseKnown: boolean }[];
  lockedUnitIds: string[];
  rangedIds?: string[];
  remainingOrders?: Record<string,number>;
  grainPerThousand?: number;
  recoverableUnitIds: string[];
  peaceFactionIds: string[];
  incidentIds: string[];
  roads: Road[];
  borders: Border[];
}

const byId = (a: { id: string }, b: { id: string }) => compare(a.id, b.id);

// A monthly commitment is a choice, not an acceptance receipt. Never replay
// a proposal as a standing order: only the current projection supplies locks.
export function plan(view: Observation, prior: unknown): { orders: Intent[]; memory: unknown } {
  const { seat, weekIndex } = view;
  const monthIndex = Math.floor(weekIndex / 4);
  const left = Math.min(seat.weeklyActionLimit, view.weeklyActionsLeft ?? seat.weeklyActionLimit);
  const key = { seatId: seat.id, characterId: seat.characterId ?? seat.id, factionId: seat.factionId, monthIndex };
  const active = !view.trigger && !view.unavailable && seat.controller !== 'human' && Number.isSafeInteger(left) && left > 0;
  const politics = view.domains?.includes('politics') === true;
  const monthly = active && politics && weekIndex % 4 === 0 ? view.monthlyOptions : undefined;
  const letters = Object.fromEntries(view.cities.filter(c => authorized(seat, c, 'recruit'))
    .map(c => [c.id, view.remainingOrders?.[c.id] ?? 0]));
  const choices = monthly ? selectMonth({ ...monthly,
    strategies: seat.role === 'ruler' || seat.role === 'minister' ? monthly.strategies : [],
    personal: view.domains?.includes('life') ? monthly.personal ?? [] : [],
  }, letters) : { goal: null, opinion: null, cityChoices: [] };
  // No projected authority for public spending by a free character. Do not
  // turn advisory preferences into new domain actions or guess their prices.
  const candidates = !active || (politics && !seat.role) ? [] : generate({ ...view,
    seat: { ...seat, weeklyActionLimit: left }, remainingOrders: letters }, politics);
  const memory = commitMonth(key, prior, candidates, choices);
  // A changed projection may invalidate a draft, never replace it after M2.
  const orders = candidates.filter(i => i.kind !== 'truce' && i.kind !== 'recruit' || memory.drafts.includes(canonical(i)));
  return { orders, memory };
}

// AI-001 / AI-003: one W0 projection, one seat budget. No order means keep existing orders.
export function decide(view: Observation): Intent[] {
  return generate(view, false);
}

function generate(view: Observation, layered: boolean): Intent[] {
  const { seat, weekIndex } = view;
  const orders: Intent[] = [];
  const full = () => orders.length >= seat.weeklyActionLimit;
  if (full() || seat.controller === 'human') return orders;
  function header() {
    const sequence = orders.length;
    // Protocol IDs are seat-scoped and at most 64 ASCII characters.
    const intentId = `ai.${weekIndex}.${sequence}.${seat.id}`.slice(0, 64);
    return { intentId, seatId: seat.id, weekIndex, sequence };
  }

  const firstWeek = weekIndex % 4 === 0;
  const ruler = seat.role === 'ruler';
  const governor = seat.role === 'governor';
  const cities = view.cities.filter(c => c.ownerId === seat.factionId).sort(byId);
  const sites = new Map(cities.map(c => [c.id, c]));
  const units = view.units.filter(u => u.ownerId === seat.factionId && sites.has(u.cityId)).sort(byId);
  const busy = new Set(view.lockedUnitIds);
  const peace = new Set(view.peaceFactionIds);
  const adjacent = (a: string, b: string) => view.borders.some(edge =>
    (edge.fromCityId === a && edge.toCityId === b) || (edge.fromCityId === b && edge.toCityId === a));
  const enemies = view.contacts.filter(c => c.factionId !== seat.factionId && !peace.has(c.factionId) &&
    !sites.has(c.cityId) && c.strengthBand > 0 && cities.some(city => adjacent(city.id, c.cityId)))
    .sort((a, b) => a.strengthBand - b.strengthBand || compare(a.unitId, b.unitId));

  // Seek a ceasefire on an exhausted front, including troops already tied up in battle.
  if (firstWeek && ruler) {
    for (const enemy of enemies) {
      const front = units.filter(u => adjacent(u.cityId, enemy.cityId));
      if (!front.length || !front.every(u => u.troopCount === 0 || u.morale < 45 || sites.get(u.cityId)!.shortage)) continue;
      orders.push({ ...header(), kind: 'truce', targetFactionId: enemy.factionId });
      peace.add(enemy.factionId);
      break;
    }
  }

  // Planning estimate only: standard ration rate, two-week warning, four-week reserve.
  if (!full() && (ruler || governor || !seat.role)) {
    const stores = cities.map(city => {
      const need = feed(units.filter(u => u.cityId === city.id), city.grain, view.grainPerThousand??30).need;
      const reserve = 4 * Math.max(need, city.shortage ? 1 : 0);
      return { city, spare: city.grain - reserve, urgent: city.shortage || city.grain < 2 * need };
    });
    const destinations = stores.filter(s => s.urgent && s.spare < 0)
      .sort((a, b) => Number(b.city.shortage) - Number(a.city.shortage) || a.spare - b.spare || byId(a.city, b.city));
    const sourcesFor = (dst: typeof stores[number]) => stores
      .filter(s => !s.urgent && s.spare > 0 && authorized(seat, s.city, 'sendGrain'))
      .map(s => ({ store: s, route: findRoute(view.roads, s.city.id, dst.city.id) }))
      .filter(s => s.route !== null)
      .sort((a, b) => a.route!.cost - b.route!.cost || byId(a.store.city, b.store.city));
    // AI-008: re-evaluate ETA when an earlier shipment exhausts a source.
    // The two-week stock warning is preventive, not proof of a broken supply line.
    while (destinations.length && !full()) {
      let index = 0;
      if (layered) {
        const routes = destinations.flatMap(dst => {
          const etaWeeks = sourcesFor(dst)[0]?.route?.cost;
          if (etaWeeks === undefined) return [];
          const deadlineWeeks = view.supplyDeadlines?.[dst.city.id];
          return [{ id: dst.city.id, legal: true, passable: true, etaWeeks,
            ...(deadlineWeeks === undefined ? {} : { deadlineWeeks }), restoresSupply: dst.city.shortage,
            weeklyCost: 1, reserveCost: 0 }];
        });
        const best = rankCampaign(routes, 0, seat.weeklyActionLimit - orders.length)[0];
        index = best ? destinations.findIndex(d => d.city.id === best.id) :
          destinations.findIndex(d => !d.city.shortage && view.supplyDeadlines?.[d.city.id] === undefined);
        if (index < 0) break;
      }
      const dst = destinations.splice(index, 1)[0]!;
      const src = sourcesFor(dst)[0]?.store;
      if (!src) continue;
      const amount = Math.min(src.spare, -dst.spare);
      orders.push({ ...header(), kind: 'sendGrain', fromCityId: src.city.id, toCityId: dst.city.id, amount });
      src.spare -= amount;
    }
  }

  const gold = new Map(cities.map(city => [city.id, city.gold]));
  const recoverable = new Set(view.recoverableUnitIds);
  const care = units.filter(u => {
    const city = sites.get(u.cityId)!;
    return !busy.has(u.id) && (recoverable.has(u.id) || u.morale < 70) &&
      authorized(seat, city, recoverable.has(u.id) ? 'recover' : 'rest') &&
      findRoute(view.roads, city.capitalId, city.id) !== null;
  }).sort((a, b) => Number(recoverable.has(b.id)) - Number(recoverable.has(a.id)) || a.morale - b.morale || byId(a, b));
  for (const u of care) {
    if (full()) return orders;
    if (recoverable.has(u.id)) {
      orders.push({ ...header(), kind: 'recover', unitId: u.id });
    } else {
      const available = gold.get(u.cityId)!;
      const quote = rest(u, available);
      if (!quote) continue;
      orders.push({ ...header(), kind: 'rest', unitId: u.id });
      gold.set(u.cityId, available - quote.paid);
    }
    busy.add(u.id);
  }

  if (firstWeek && (ruler || governor)) {
    for (const city of cities) {
      if (full()) return orders;
      if (view.remainingOrders?.[city.id]===0 || city.shortage || !authorized(seat, city, 'recruit')) continue;
      if (layered && ((view.remainingOrders?.[city.id] ?? 0) < 1 || !findRoute(view.roads, city.capitalId, city.id))) continue;
      const cap = Number(BigInt(city.populationPersons ?? 0) * BigInt(city.cityMorale) / 50_000n);
      const amount = Math.min(cap, gold.get(city.id)!);
      if (amount <= 0) continue;
      const unit = units.filter(u => u.cityId === city.id && u.troopCount > 0 && u.morale > 0 && !busy.has(u.id))
        .sort((a, b) => a.troopCount - b.troopCount || byId(a, b))[0];
      if (!unit) continue;
      orders.push({ ...header(), kind: 'recruit', unitId: unit.id, amount });
      busy.add(unit.id);
    }
  }

  if (ruler || seat.role === 'minister') {
    for (const incidentId of [...new Set(view.incidentIds)].sort(compare)) {
      if (full()) return orders;
      orders.push({ ...header(), kind: 'investigate', incidentId });
    }
  }

  if (governor || full()) return orders;
  const attackers = units.filter(u => {
    const city = sites.get(u.cityId)!;
    return u.morale >= 60 && !city.shortage && authorized(seat, city, 'attack');
  })
    .sort((a, b) => b.troopCount - a.troopCount || b.morale - a.morale || byId(a, b));
  const targeted = new Set<string>();
  for (const enemy of enemies) {
    if (full()) break;
    if (peace.has(enemy.factionId) || busy.has(enemy.unitId) || targeted.has(enemy.cityId)) continue;
    const range = (u:Unit) => view.borders.find(e=>(e.fromCityId===u.cityId&&e.toCityId===enemy.cityId)||(e.toCityId===u.cityId&&e.fromCityId===enemy.cityId))?.distance??1;
    const unit = attackers.find(u => !busy.has(u.id) && u.troopCount >= enemy.strengthBand && adjacent(u.cityId, enemy.cityId) && (range(u)===1 || view.rangedIds?.includes(u.id)));
    if (!unit) continue;
    orders.push({ ...header(), kind: 'attack', attackerUnitId: unit.id, targetUnitId: enemy.unitId,
      sustain: true, assault: enemy.defenseKnown && range(unit)===1, pursue: unit.troopCount >= 2 * enemy.strengthBand });
    busy.add(unit.id);
    busy.add(enemy.unitId);
    targeted.add(enemy.cityId);
  }
  return orders;
}
