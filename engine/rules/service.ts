import type { City, Cohort, Roster, Unit } from '../../protocol/model.ts';
import { canonical } from '../core/canonical.ts';
import { verifyRoster } from './roster.ts';

export type Custody = {
  battleId: string;
  episodeId: string;
  captorUnitId: string;
  unitId: string;
  count: number;
  cohortIds: string[];
};

function atHome(unit: Unit, roster: Roster, city: City): boolean {
  if (city.id !== unit.cityId || city.ownerId !== unit.ownerId) return false;
  try {
    verifyRoster(unit, roster);
    return true;
  } catch {
    return false;
  }
}

// BTL-016/017: the caller rechecks the full week and settles the reserved gold.
export function train(unit: Unit, roster: Roster, city: City, availableGold: number):
  { roster: Roster; paid: number } | null {
  const site = city.trainingSite;
  const paid = unit.troopCount * 2;
  if (!site || site.ownerId !== unit.ownerId || site.technology !== true || site.region !== true ||
      !Number.isSafeInteger(site.level) || site.level < 1 || site.damaged !== false ||
      !Number.isSafeInteger(unit.morale) || unit.morale <= 0 || unit.morale > 100 ||
      !Number.isSafeInteger(availableGold) || availableGold < paid || !atHome(unit, roster, city)) return null;
  if (!roster.cohorts.some(c => c.status === 'active' && c.training < 100)) return null;

  const cohorts = roster.cohorts.map(c => c.status === 'active'
    ? { ...c, training: Math.min(100, c.training + 5) } : c);
  return { roster: { ...roster, cohorts }, paid };
}

// The kernel encodes [seatId, initiating intentId]; standalone pursuits may use opaque battle IDs.
function matchesEpisode(battleId: string, episodeId: string): boolean {
  if (!battleId.startsWith('[')) return true;
  try {
    const source: unknown = JSON.parse(battleId);
    return Array.isArray(source) && source.length === 2 && typeof source[0] === 'string' && source[1] === episodeId;
  } catch {
    return false;
  }
}

// pursueExit appends an optional collision ordinal, then ':' and the original batch ID.
function fromPursuit(id: string, key: string): boolean {
  return id.startsWith(key) && /^(?:\.[1-9]\d*)?:./s.test(id.slice(key.length));
}

// BTL-018: the caller binds the live episode and the captor's city to both parties' agreement.
export function deliverPrisoners(receipt: Custody, unit: Unit, roster: Roster, payer: City, payee: City, price: number):
  { unit: Unit; roster: Roster; payer: City; payee: City } | null {
  const { battleId, episodeId, captorUnitId, unitId, count, cohortIds } = receipt;
  if (!battleId || !episodeId || !matchesEpisode(battleId, episodeId) ||
      !captorUnitId || captorUnitId === unitId || unitId !== unit.id ||
      !Number.isSafeInteger(count) || count <= 0 || !Array.isArray(cohortIds) || !cohortIds.length ||
      payer.id === payee.id || payer.ownerId === payee.ownerId || !atHome(unit, roster, payer) ||
      !Number.isSafeInteger(price) || price < 0 || !Number.isSafeInteger(payer.gold) || payer.gold < price ||
      !Number.isSafeInteger(payee.gold) || payee.gold < 0 || !Number.isSafeInteger(payee.gold + price) ||
      !Number.isSafeInteger(unit.routed + count)) return null;

  const ids = new Set(cohortIds);
  if (ids.size !== cohortIds.length) return null;
  const key = '@' + canonical(['pursuit', battleId, unitId, captorUnitId, 'captured']);
  const captives = roster.cohorts.filter(c => c.status === 'captured' && fromPursuit(c.id, key));
  if (captives.length !== ids.size || captives.some(c => !ids.has(c.id) || (c.exitMorale ?? 0) !== 0) ||
      captives.reduce((sum, c) => sum + c.troopCount, 0) !== count) return null;

  const cohorts = roster.cohorts.map((c): Cohort => ids.has(c.id) ? { ...c, status: 'routed', exitMorale: 0 } : c);
  return {
    unit: { ...unit, routed: unit.routed + count }, roster: { ...roster, cohorts },
    payer: { ...payer, gold: payer.gold - price }, payee: { ...payee, gold: payee.gold + price },
  };
}
