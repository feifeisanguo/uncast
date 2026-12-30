import type { City, Genesis, Intent, Roster, Seat, Unit } from '../../protocol/model.ts';
import { canonical, compare } from '../core/canonical.ts';
import { admitted, musterQuote } from './admission.ts';
import { recruitCap, type PolicyTable } from './policy.ts';
import { activeTroopTypes,verifyRoster } from './roster.ts';

type Action = 'attack' | 'hold' | 'sendGrain' | 'rest' | 'recover' | 'recruit';

// WAR-001: temporary military control authorizes field commands, not local administration.
export function militaryOrder(seat:Seat,unit:Unit,city:City,holder:string|undefined):boolean{
  if(!seat.weeklyActionLimit||seat.factionId!==unit.ownerId||holder!==unit.ownerId||unit.cityId!==city.id)return false;
  if(city.ownerId===holder)return authorized(seat,city,'attack');
  return seat.role==='ruler'||seat.role==='general'&&seat.cityId===city.id;
}

export function authorized(seat: Seat, city: City, action: Action): boolean {
  if (seat.factionId !== city.ownerId) return false;
  switch (seat.role) {
    case undefined:
    case 'ruler': return true;
    case 'governor': return seat.cityId === city.id;
    case 'general': return (seat.cityId === undefined || seat.cityId === city.id) &&
      (action === 'attack' || action === 'hold' || action === 'rest' || action === 'recover');
    default: return false;
  }
}

export type MusterLock = {
  unitId: string;
  cityId: string;
  seatId: string;
  intentId: string;
  amount: number;
  gold?: number;
  factionId: string;
};

function activeRoster(unit: Unit, roster: Roster): boolean {
  if (unit.troopCount <= 0 || !Number.isSafeInteger(unit.morale) || unit.morale < 1 || unit.morale > 100) return false;
  try {
    verifyRoster(unit, roster);
    return true;
  } catch {
    return false;
  }
}

function available(n: number | undefined, cost: number): n is number {
  return n !== undefined && Number.isSafeInteger(n) && n >= cost;
}

// M4: all orders in this window are ordinary office orders (ROLE-006, INTENT-001).
// Residents and monthly places are per person; quotes and city letters are per order.
export function reserveMusters(g: Genesis & { domains?: { economy?: unknown } }, rosters: readonly Roster[], intents: readonly Intent[],
  letters: Readonly<Record<string, number>>, locked: readonly string[], policy?:PolicyTable):
  { locks: MusterLock[]; rejected: { id: string; reason: string }[] } {
  const locks: MusterLock[] = [], rejected: { id: string; reason: string }[] = [];
  const reserved = new Map<string, { persons: number; gold: number; orders: number }>();
  const orders = intents.filter(i => i.kind === 'recruit').sort((a, b) =>
    compare(a.seatId, b.seatId) || a.sequence - b.sequence || compare(a.intentId, b.intentId));
  // Keep the first sorted position for each business key, but reject conflicting copies together.
  const unique = new Map<string, { order: typeof orders[number]; conflict: boolean }>();
  for (const order of orders) {
    const key = canonical([order.seatId, order.intentId]);
    const prior = unique.get(key);
    if (!prior) unique.set(key, { order, conflict: false });
    else if (prior.order.weekIndex !== order.weekIndex || prior.order.sequence !== order.sequence ||
             prior.order.unitId !== order.unitId || prior.order.amount !== order.amount) prior.conflict = true;
  }
  for (const { order, conflict } of unique.values()) {
    const { seatId, intentId, unitId, amount } = order;
    const reject = (reason: string) => rejected.push({ id: intentId, reason });
    if (conflict) { reject('ID_CONFLICT'); continue; }
    const seat = g.seats.find(s => s.id === seatId);
    const unit = g.units.find(u => u.id === unitId);
    const city = g.cities.find(c => c.id === unit?.cityId);
    if (!seat || !unit || !city || unit.ownerId !== seat.factionId || !authorized(seat, city, 'recruit')) {
      reject('NOT_AUTHORIZED'); continue;
    }
    if (!available(amount, 1)) { reject('INVALID_AMOUNT'); continue; }
    if (locked.includes(unitId)) { reject('UNIT_BUSY'); continue; }
    const matches = rosters.filter(r => r.unitId === unitId);
    if (matches.length !== 1 || !activeRoster(unit, matches[0]!)) { reject('ARMY_NOT_READY'); continue; }
    const types=activeTroopTypes(matches[0]!);
    if(types.length===2&&!types.includes(matches[0]!.troopType)){reject('TOO_MANY_TROOP_TYPES');continue;}
    const { id: cityId, populationPersons, cityMorale } = city;
    if (!available(populationPersons, 0) || !available(cityMorale, 0) || cityMorale > 100 ||
        !admitted(g, unitId, g.domains?.economy)) {
      reject('SITE_UNAVAILABLE'); continue;
    }
    const used = reserved.get(cityId) ?? { persons: 0, gold: 0, orders: 0 };
    const baseCap = Number(BigInt(populationPersons) * BigInt(cityMorale) / 50_000n);
    const cap = recruitCap(baseCap, cityId, g.domains?.economy, policy);
    if (amount > Math.min(cap, populationPersons) - used.persons) { reject('CAP_EXCEEDED'); continue; }
    const quote = musterQuote(g, unitId, amount);
    if (quote === null) { reject('NO_QUOTE'); continue; }
    const gold = quote ?? amount;
    if (!available(letters[cityId], used.orders + 1)) { reject('QUOTA_SHORT'); continue; }
    if (!available(city.gold, used.gold + gold)) { reject('INSUFFICIENT_GOLD'); continue; }
    reserved.set(cityId, { persons: used.persons + amount, gold: used.gold + gold, orders: used.orders + 1 });
    const lock: MusterLock = { unitId, cityId, seatId, intentId, amount, factionId: seat.factionId };
    if (quote !== undefined) lock.gold = quote;
    locks.push(lock);
  }
  return { locks, rejected };
}

// W0: the cap was fixed at M4. Recheck the live balances, not a cap on the reduced population.
export function fulfillMuster(lock: MusterLock, city: City, unit: Unit, roster: Roster, letters: number, locked: boolean):
  { city: City; unit: Unit; roster: Roster; letters: number } | null {
  const { amount, factionId, seatId, intentId, cityId, unitId } = lock;
  const gold = lock.gold ?? amount;
  if (locked || city.id !== cityId || unit.cityId !== cityId || unit.id !== unitId ||
      city.ownerId !== factionId || unit.ownerId !== factionId || !activeRoster(unit, roster) ||
      !available(amount, 1) || !available(gold, 1) || !available(city.populationPersons, amount) || !available(city.gold, gold) ||
      !available(letters, 1)) return null;
  const types=activeTroopTypes(roster);
  if(types.length===2&&!types.includes(roster.troopType))return null;
  const id = '@' + canonical(['muster', seatId, intentId, unitId]);
  const troopCount = unit.troopCount + amount;
  if (!Number.isSafeInteger(troopCount) || roster.cohorts.some(c => c.id === id)) return null;
  const mass = BigInt(unit.troopCount) * BigInt(unit.morale) + 50n * BigInt(amount);
  return {
    city: { ...city, populationPersons: city.populationPersons - amount, gold: city.gold - gold },
    unit: { ...unit, troopCount, morale: Number(mass / BigInt(troopCount)) },
    roster: { ...roster, cohorts: [...roster.cohorts, { id, status: 'active', troopCount: amount, training: 20, battleCount: 0 }] },
    letters: letters - 1,
  };
}
