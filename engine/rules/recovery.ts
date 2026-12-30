import type { Cohort, Roster, Unit } from '../../protocol/model.ts';
import { compare } from '../core/canonical.ts';
import { activeTroopTypes,verifyRoster } from './roster.ts';

// BTL-018: freeze the off-duty batch, not a copy of its service history.
export type CareOrder = {
  unitId: string;
  cohortId: string;
  episodeId: string;
  pool: 'wounded' | 'routed';
  troopCount: number;
  exitMorale: number;
  progress: number;
};

function departure(c: Cohort): Pick<CareOrder, 'pool' | 'exitMorale'> | null {
  if (c.status === 'routed') return { pool: c.status, exitMorale: 0 };
  // Legacy wounds have no departure snapshot. Never substitute current morale.
  if (c.status !== 'wounded' || c.exitMorale === undefined) return null;
  const exitMorale = c.exitMorale;
  if (!Number.isSafeInteger(exitMorale) || exitMorale < 0 || exitMorale > 100) throw Error('INVALID_EXIT_MORALE');
  return { pool: c.status, exitMorale };
}

export function startCare(unit: Unit, roster: Roster, episodeId: string): CareOrder[] {
  verifyRoster(unit, roster);
  const orders: CareOrder[] = [];
  for (const c of roster.cohorts) {
    const source = departure(c);
    if (!source) continue;
    orders.push({ unitId: unit.id, cohortId: c.id, episodeId, ...source, troopCount: c.troopCount, progress: 0 });
  }
  return orders.sort((a, b) => compare(a.cohortId, b.cohortId));
}

function requiredWeeks(order: CareOrder): number {
  // A zero-morale wound spends weeks 1–2 healing and only then 3–4 rallying.
  return order.pool === 'wounded' && order.exitMorale === 0 ? 4 : 2;
}

// The caller supplies one W5 decision per batch/episode/week, including full W2 supply.
export function advanceCare(order: CareOrder, eligible: boolean): CareOrder {
  const weeks = requiredWeeks(order);
  if (!Number.isSafeInteger(order.progress) || order.progress < 0 || order.progress > weeks) throw Error('INVALID_CARE_PROGRESS');
  return { ...order, progress: eligible && order.progress < weeks ? order.progress + 1 : order.progress };
}

export function isReady(order: CareOrder): boolean {
  return order.progress === requiredWeeks(order);
}

function canPay(availableGold: number, paid: number): boolean {
  return Number.isSafeInteger(availableGold) && availableGold >= paid;
}

export function returnMass(order: CareOrder): bigint {
  return BigInt(order.troopCount) * BigInt(order.exitMorale === 0 ? 10 : order.exitMorale);
}

// BTL-016: one batch per proposal. The caller owns W0 locks and episode receipts.
export function finishCare(unit: Unit, roster: Roster, order: CareOrder, availableGold: number):
  { unit: Unit; roster: Roster; paid: number } | null {
  if (!isReady(order) || unit.id !== order.unitId || roster.unitId !== unit.id) return null;
  const batch = roster.cohorts.find(c => c.id === order.cohortId);
  if (!batch || batch.troopCount !== order.troopCount) return null;
  const types=activeTroopTypes(roster);
  if(types.length===2&&!types.includes(batch.troopType??roster.troopType))return null;
  const source = departure(batch);
  if (!source || source.pool !== order.pool || source.exitMorale !== order.exitMorale) return null;
  verifyRoster(unit, roster);

  // Fixed market index 1000: treatment costs 2, rallying costs 1 (never twice).
  const paid = batch.troopCount * ((batch.status === 'wounded' ? 2 : 0) + (order.exitMorale === 0 ? 1 : 0));
  if (!canPay(availableGold, paid)) return null;
  const troopCount = unit.troopCount + batch.troopCount;
  if (!Number.isSafeInteger(troopCount)) throw Error('INTEGER_OVERFLOW');
  const mass = BigInt(unit.troopCount) * BigInt(unit.morale) + returnMass(order);
  const morale = Number(mass / BigInt(troopCount));
  const routed = unit.routed - (batch.status === 'routed' ? batch.troopCount : 0);
  const cohorts = roster.cohorts.map((c): Cohort => {
    if (c.id !== batch.id) return { ...c };
    const { exitMorale, ...record } = c;
    return { ...record, status: 'active' };
  });
  return { unit: { ...unit, troopCount, morale, routed }, roster: { ...roster, cohorts }, paid };
}

// BTL-017: only for a whole unit whose full-week eligibility was rechecked at W5.
export function rest(unit: Unit, availableGold: number): { unit: Unit; paid: number } | null {
  const paid = unit.troopCount;
  if (paid <= 0 || unit.morale <= 0 || unit.morale >= 70 || !canPay(availableGold, paid)) return null;
  return { unit: { ...unit, morale: Math.min(70, unit.morale + 8) }, paid };
}
