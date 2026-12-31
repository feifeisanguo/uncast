import type { Action } from '../../protocol/domain.ts';
import type { EraGear, EraNode } from '../../protocol/era.ts';
import type { Intent } from '../../protocol/model.ts';
import { compare } from '../core/canonical.ts';
import { feed } from '../rules/domain.ts';
import type { Observation } from './decide.ts';

export interface WorksView {
  nodes: (EraNode & { progress: number; unlocked: boolean; active: boolean })[];
  gear: EraGear[];
  equipped: { unitId: string; gearId: string }[];
}

// Work backwards from local designs, including those with no gear on the
// intermediate nodes. Never infer an unlock from progress or this week's order.
function research(works: WorksView, sites: Set<string>) {
  if (works.nodes.some(n => n.active)) return;
  const nodes = new Map(works.nodes.map(n => [n.id, n]));
  const distance = new Map<string, number>();
  for (const gear of works.gear) {
    if (!gear.cities.some(id => sites.has(id))) continue;
    let node = nodes.get(gear.node);
    for (let steps = 1; node && !node.unlocked && steps <= nodes.size; steps++) {
      distance.set(node.id, Math.min(distance.get(node.id) ?? steps, steps));
      node = node.requires === null ? undefined : nodes.get(node.requires);
    }
  }
  const rank = (id: string) => distance.get(id) ?? nodes.size + 1;
  return works.nodes.filter(n => !n.unlocked && (n.requires === null || nodes.get(n.requires)?.unlocked))
    .sort((a, b) => rank(a.id) - rank(b.id) || (a.cost - a.progress) - (b.cost - b.progress) || compare(a.id, b.id))[0];
}

// Append only to this seat's own drafts. No authority state, other seats'
// proposals, receipts or speculative W5 unlocks enter this decision.
export function eraOrders(view: Observation, works: WorksView, drafts: readonly Intent[], lastEquipWeek?: number): Action[] {
  const { seat, weekIndex } = view;
  const left = Math.min(seat.weeklyActionLimit, view.weeklyActionsLeft ?? seat.weeklyActionLimit);
  if (seat.controller !== 'ai' || seat.role !== 'ruler' || !seat.characterId || seat.factionId === 'neutral' || view.unavailable ||
      view.trigger || !view.domains?.includes('economy') || !Number.isSafeInteger(left) || left <= 0) return [];
  const cities = view.cities.filter(c => c.ownerId === seat.factionId);
  if (!cities.length) return [];
  const orders: Action[] = [];
  function propose(action: 'study' | 'equip', args: Action['args']) {
    const sequence = drafts.length + orders.length;
    orders.push({ kind: 'act', domain: 'economy', action, args, weekIndex, seatId: seat.id, sequence,
      intentId: `ai.${weekIndex}.${sequence}.${seat.id}`.slice(0, 64) });
  }
  if (weekIndex % 4 === 0) {
    const node = research(works, new Set(cities.map(c => c.id)));
    if (node) propose('study', { nodeId: node.id, method: 'original' });
  }

  // Study consumes no WAL. Keep the ordinary plan intact and leave any city
  // with a local muster/care commitment its entire budget (quotes can vary).
  if (drafts.length >= left || (lastEquipWeek !== undefined && weekIndex - lastEquipWeek < 4)) return orders;
  const busy = new Set([...view.lockedUnitIds, ...view.recoverableUnitIds, ...works.equipped.map(e => e.unitId)]);
  const committed = new Set<string>();
  for (const order of drafts) {
    if (order.kind === 'attack') busy.add(order.attackerUnitId);
    if (order.kind === 'sendGrain') committed.add(order.fromCityId);
    if ('unitId' in order) {
      const unit = view.units.find(u => u.id === order.unitId);
      if (unit) committed.add(unit.cityId);
    }
  }
  const unlocked = new Set(works.nodes.filter(n => n.unlocked).map(n => n.id));
  const choices = cities.flatMap(city => {
    const site = city.trainingSite;
    if (committed.has(city.id) || city.shortage || !site?.region || site.damaged || site.level < 1) return [];
    const local = view.units.filter(u => u.ownerId === seat.factionId && u.cityId === city.id);
    const unit = local.filter(u => u.troopCount > 0 && u.morale >= 70 && !busy.has(u.id))
      .sort((a, b) => b.troopCount - a.troopCount || compare(a.id, b.id))[0];
    if (!unit || city.grain < 2 * feed(local, city.grain, view.grainPerThousand ?? 30).need) return [];
    return works.gear.filter(g => unlocked.has(g.node) && g.cities.includes(city.id) && city.gold >= g.gold)
      .map(gear => ({ city, unit, gear }));
  });
  const best = choices.sort((a, b) => Number(b.gear.kind === 'fleet') - Number(a.gear.kind === 'fleet') ||
    b.gear.training - a.gear.training || a.gear.gold - b.gear.gold || compare(a.gear.id, b.gear.id) ||
    compare(a.city.id, b.city.id))[0];
  if (best) propose('equip', { cityId: best.city.id, unitId: best.unit.id, gearId: best.gear.id });
  return orders;
}
