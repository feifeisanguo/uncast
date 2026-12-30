import { parseAdmission, type Admission } from '../../protocol/formation.ts';
import type { Genesis } from '../../protocol/model.ts';

function unique<T>(values: T[], field: string): Set<T> {
  const ids = new Set(values);
  if (ids.size !== values.length) throw Error(`admission: duplicate ${field}`);
  return ids;
}

function references(ids: string[], known: Set<string>, field: string): void {
  for (const id of unique(ids, field)) {
    if (!known.has(id)) throw Error(`admission: unknown ${field} ${id}`);
  }
}

// Missing unlocks at the current posting are legal: an existing unit can still move and fight.
export function validateAdmission(g: Genesis): void {
  if (g.admission === undefined) return;
  const a = parseAdmission(g.admission);
  const protos = unique(a.cityProtoIds, 'cityProtoId');
  const facilities = unique(a.facilityIds, 'facilityId');
  const tech = unique(a.techIds, 'techId');
  references(a.sites.map(s => s.cityId), new Set(g.cities.map(c => c.id)), 'cityId');
  for (const site of a.sites) {
    references([site.cityProtoId], protos, 'cityProtoId');
    references(site.facilities.map(f => f.facilityId), facilities, 'facilityId');
  }
  references(a.grants.map(t => t.factionId), new Set(g.cities.map(c => c.ownerId)), 'factionId');
  for (const grant of a.grants) references(grant.techIds, tech, 'techId');
  const formations = unique(a.formations.map(f => f.id), 'formationId');
  for (const { unlock, quotes } of a.formations) {
    references(unlock.allTechIds, tech, 'techId');
    references(unlock.anyCityProtoIds, protos, 'cityProtoId');
    for (const group of unlock.anyFacilitySets) references(group.map(f => f.facilityId), facilities, 'facilityId');
    unique(quotes.map(q => q.amount), 'quote amount');
  }
  references(a.bindings.map(b => b.unitId), new Set(g.units.map(u => u.id)), 'unitId');
  for (const binding of a.bindings) references([binding.formationId], formations, 'formationId');
}

// A live economy node supersedes the initial grant, including when its unlock was revoked.
function unlocked(a: Admission, factionId: string, nodeId: string, state: unknown): boolean {
  if (state !== undefined) {
    if (!state || typeof state !== 'object' || !('tech' in state) || !Array.isArray(state.tech)) return false;
    const node = state.tech.find(t => t?.factionId === factionId && t.nodeId === nodeId);
    if (node) return Number.isSafeInteger(node.unlockedWeek) && node.unlockedWeek >= 0;
  }
  return a.grants.some(t => t.factionId === factionId && t.techIds.includes(nodeId));
}

// PACK-001: an additional gate for training and recruitment only. Legacy units have no binding.
export function admitted(g: Genesis, unitId: string, state?: unknown): boolean {
  const unit = g.units.find(u => u.id === unitId);
  if (!unit) return false;
  const a = g.admission;
  const binding = a?.bindings.find(b => b.unitId === unitId);
  if (!a || !binding) return true;
  const city = g.cities.find(c => c.id === unit.cityId);
  const site = a.sites.find(s => s.cityId === unit.cityId);
  const unlock = a.formations.find(f => f.id === binding.formationId)?.unlock;
  if (!city || city.ownerId !== unit.ownerId || !site || !unlock) return false;
  return unlock.anyCityProtoIds.includes(site.cityProtoId) &&
    unlock.allTechIds.every(id => unlocked(a, unit.ownerId, id, state)) &&
    unlock.anyFacilitySets.some(group => group.every(requirement => site.facilities.some(f =>
      f.facilityId === requirement.facilityId && !f.damaged && f.level >= requirement.minLevel)));
}

// undefined keeps the d4.4 per-person price; null rejects a bound order without an exact quote.
export function musterQuote(g: Genesis, unitId: string, amount: number): number | null | undefined {
  const a = g.admission;
  const binding = a?.bindings.find(b => b.unitId === unitId);
  if (!a || !binding) return undefined;
  const formation = a.formations.find(f => f.id === binding.formationId);
  return formation?.quotes.find(q => q.amount === amount)?.gold ?? null;
}
