import type { Intent } from '../../protocol/model.ts';
import { canonical, compare } from '../core/canonical.ts';

// AI-001. A candidate is a seat projection, not an unvalidated script command.
// `legal` includes visible scope, approvals, mandatory terms and physical checks.
const preferences = ['policy', 'template', 'mandate', 'treaty', 'council', 'heuristic'] as const;
type Preference = typeof preferences[number];
interface Option {
  id: string;
  legal: boolean;
  source?: Preference;
}
export interface Ranked { id: string; source: Preference; score: number }
const fits = (cost: number, left: number) => Number.isSafeInteger(cost) && cost >= 0 &&
  Number.isSafeInteger(left) && cost <= left;
const yes = (fact?: boolean) => fact === true ? 1 : 0;

function rank<T extends Option>(options: readonly T[], evaluate: (o: T) => number | null): Ranked[] {
  const result: Ranked[] = [];
  for (const o of options) {
    if (!o.legal) continue;
    const score = evaluate(o);
    if (score !== null && Number.isSafeInteger(score) && score > 0) {
      result.push({ id: o.id, score, source: o.source ?? 'heuristic' });
    }
  }
  return result.sort((a, b) => preferences.indexOf(a.source) - preferences.indexOf(b.source) ||
    b.score - a.score || compare(a.id, b.id));
}

// AI-007..011. Benefits below are confirmed conjunctions in the report (e.g.
// a due pact AND a matching action), not estimates of the underlying world.
export interface Strategy extends Option {
  quotaCost: number;
  preventsCapitalLoss?: boolean;
  fulfillsPact?: boolean;
  advancesGoal?: boolean;
}
export function rankStrategy(options: readonly Strategy[], factionQuota: number) {
  return rank(options, o => fits(o.quotaCost, factionQuota) ?
    6 * yes(o.preventsCapitalLoss) + 4 * yes(o.fulfillsPact) + 3 * yes(o.advancesGoal) - 2 * o.quotaCost : null);
}

export interface Campaign extends Option {
  passable: boolean;
  etaWeeks?: number;
  deadlineWeeks?: number;
  reserveCost: number;
  weeklyCost: number;
  restoresSupply?: boolean;
}
export function rankCampaign(options: readonly Campaign[], tacticalReserve: number, weeklyActionsLeft: number) {
  return rank(options, o => {
    if (!o.passable || o.etaWeeks === undefined || !fits(0, o.etaWeeks) ||
        !fits(o.reserveCost, tacticalReserve) || !fits(o.weeklyCost, weeklyActionsLeft)) return null;
    const timely = o.deadlineWeeks !== undefined && fits(o.etaWeeks, o.deadlineWeeks);
    return 5 * yes(o.restoresSupply) + 4 * yes(timely) - o.etaWeeks - 2 * o.reserveCost;
  });
}

export interface CityOrder extends Option {
  reachable: boolean;
  workCost: number;
  quotaCost?: number;
  feedsShortage?: boolean;
  protectsSiege?: boolean;
  improvesIncome?: boolean;
}
export function rankCity(options: readonly CityOrder[], cityWorkOrder: number, factionQuota = 0) {
  return rank(options, o => o.reachable && fits(o.workCost, cityWorkOrder) && fits(o.quotaCost ?? 0, factionQuota) ?
    6 * yes(o.feedsShortage) + 5 * yes(o.protectsSiege) + 3 * yes(o.improvesIncome) - o.workCost : null);
}

export interface TacticalOption extends Option {
  moveCost: number;
  holdsObjective?: boolean;
  protectsAlly?: boolean;
  usesCover?: boolean;
}
export function rankTactics(options: readonly TacticalOption[], actionPoints: number, scoring = true) {
  return rank(options, o => !fits(o.moveCost, actionPoints) ? null : !scoring ? 1 :
    5 * yes(o.holdsObjective) + 3 * yes(o.protectsAlly) + 2 * yes(o.usesCover) - o.moveCost);
}

export interface PersonalOption extends Option {
  interest: number;
  fulfillsDuty?: boolean;
  breaksPromise?: boolean;
}
export function rankPersonal(options: readonly PersonalOption[]) {
  return rank(options, o => Number.isSafeInteger(o.interest) ?
    o.interest + 4 * yes(o.fulfillsDuty) - 3 * yes(o.breaksPromise) : null);
}

// AI-005. Only the selection is locked, not the price or the outcome. Store
// canonical drafts, never executable objects from an earlier permission snapshot.
export interface MonthKey {
  seatId: string;
  characterId: string;
  factionId: string;
  monthIndex: number;
}
export interface MonthlySubmission extends MonthKey {
  drafts: string[];
  goal: string | null;
  opinion: string | null;
  cityChoices: { cityId: string; orderId: string }[];
}
export function commitMonth(key: MonthKey, prior: unknown, orders: readonly Intent[],
  choices: Pick<MonthlySubmission, 'goal' | 'opinion' | 'cityChoices'>): MonthlySubmission {
  if (prior && typeof prior === 'object') {
    const p = prior as Partial<MonthlySubmission>;
    const idOrNull = (id: unknown) => id === null || typeof id === 'string';
    if (p.seatId === key.seatId && p.factionId === key.factionId && p.characterId === key.characterId &&
        p.monthIndex === key.monthIndex && idOrNull(p.goal) && idOrNull(p.opinion) &&
        Array.isArray(p.drafts) && p.drafts.every(d => typeof d === 'string') &&
        Array.isArray(p.cityChoices) && p.cityChoices.every(c => c && typeof c.cityId === 'string' && typeof c.orderId === 'string')) {
      return { ...key, drafts: [...p.drafts], goal: p.goal!, opinion: p.opinion!,
        cityChoices: p.cityChoices.map(({ cityId, orderId }) => ({ cityId, orderId })) };
    }
  }
  const drafts = orders.filter(i => i.seatId === key.seatId && i.weekIndex === key.monthIndex * 4 &&
    (i.kind === 'recruit' || i.kind === 'truce')).map(canonical).sort(compare);
  return { ...key, drafts, ...choices };
}

// AI-007/009: a single preflight across the faction and its cities. The result
// is advisory: an option id is never interpreted as an arbitrary action name.
export interface MonthlyOptions {
  factionQuota: number;
  strategies: Strategy[];
  cities: (CityOrder & { cityId: string })[];
  personal?: PersonalOption[];
}
export function selectMonth(options: MonthlyOptions, letters: Readonly<Record<string, number>>) {
  let quota = options.factionQuota;
  const goal = rankStrategy(options.strategies, quota)[0]?.id ?? null;
  if (goal !== null) quota -= options.strategies.find(o => o.id === goal)!.quotaCost;
  const cityChoices: MonthlySubmission['cityChoices'] = [];
  for (const cityId of Object.keys(letters).sort(compare)) {
    const local = options.cities.filter(o => o.cityId === cityId);
    const choice = rankCity(local, letters[cityId]!, quota)[0];
    if (!choice) continue;
    cityChoices.push({ cityId, orderId: choice.id });
    quota -= local.find(o => o.id === choice.id)!.quotaCost ?? 0;
  }
  return { goal, cityChoices, opinion: rankPersonal(options.personal ?? [])[0]?.id ?? null };
}

// AI-002/006. W4 slots are distinct from W0 orders: sending a protocol `hold`
// as a missing-order default would spend a weekly action. Only the authority
// resolves combat. Both sources return the very same projected intent shape.
type BattleIntent = Extract<Intent, { kind: 'attack' | 'hold' }>;
export interface BattleSlot {
  unitId: string;
  seatId: string;
  formationSlot: number;
  sideWave?: number;
  active: boolean;
  forced?: boolean;
  underAttack?: boolean;
  canDefend?: boolean;
  actionPoints: number;
  locked?: BattleIntent;
  manualId?: string;
  options: (TacticalOption & { intent: BattleIntent; actionCost: number; templateId?: string })[];
}
export interface BattleWindow {
  seatId: string;
  weekIndex: number;
  mode: 'manual' | 'auto';
  weeklyActionsLeft: number;
  trigger?: 'timeout' | 'disconnected';
  activeTemplateIds?: string[];
  scoring?: boolean;
  slots: BattleSlot[];
}
export type BattleDecision = { unitId: string; weeklyCost: number } & (
  | { kind: 'maintain' | 'selfDefense' }
  | { kind: 'order'; source: 'locked' | 'manual' | Preference; intent: BattleIntent });

export function fillBattleOrder(slot: BattleSlot): BattleDecision {
  const defend = !slot.forced && slot.underAttack && slot.canDefend && slot.actionPoints > 0;
  return { unitId: slot.unitId, kind: defend ? 'selfDefense' : 'maintain', weeklyCost: 0 };
}

export function resolveTactics(view: BattleWindow): BattleDecision[] {
  const decisions: BattleDecision[] = [];
  let left = view.weeklyActionsLeft;
  // Reserve manual proposals in side-wave/intent order, then return them in
  // formation order. A later wave never takes the earlier wave's last point.
  const formation = (a: BattleSlot, b: BattleSlot) => a.formationSlot - b.formationSlot || compare(a.unitId, b.unitId);
  const manualIntent = (s: BattleSlot) => s.options.find(o => o.id === s.manualId)?.intent;
  const slots = view.slots.toSorted((a, b) => {
    const x = manualIntent(a), y = manualIntent(b);
    return (a.sideWave ?? 1) - (b.sideWave ?? 1) ||
      (view.mode === 'manual' && x && y ? x.sequence - y.sequence || compare(x.intentId, y.intentId) :
        Number(!!y) - Number(!!x)) || formation(a, b);
  });
  const byUnit = new Map<string, BattleSlot>();
  for (const slot of slots) {
    const { unitId, locked, actionPoints } = slot;
    if (!slot.active || slot.seatId !== view.seatId || byUnit.has(unitId)) continue;
    byUnit.set(unitId, slot);
    const matches = (i: BattleIntent) => i.seatId === view.seatId && i.weekIndex === view.weekIndex &&
      (i.kind === 'attack' ? i.attackerUnitId : i.unitId) === unitId;
    if (locked && matches(locked)) {
      decisions.push({ unitId, kind: 'order', source: 'locked', intent: locked, weeklyCost: 0 });
      continue;
    }
    const manual = view.mode === 'manual';
    if (!slot.forced && !view.trigger && (!manual || fits(1, left))) {
      const valid = slot.options.filter(o => o.legal && matches(o.intent) && o.intent.intentId === o.id &&
        fits(o.actionCost, actionPoints) && fits(o.moveCost, actionPoints - o.actionCost) &&
        (o.source !== 'template' || (o.templateId !== undefined && view.activeTemplateIds?.includes(o.templateId))));
      const id = manual ? slot.manualId : rankTactics(valid, actionPoints, view.scoring === true)[0]?.id;
      const choice = valid.find(o => o.id === id);
      if (choice) {
        const weeklyCost = manual ? 1 : 0;
        decisions.push({ unitId, kind: 'order', source: manual ? 'manual' : choice.source ?? 'heuristic',
          intent: choice.intent, weeklyCost });
        left -= weeklyCost;
        continue;
      }
    }
    decisions.push(fillBattleOrder(slot));
  }
  return decisions.sort((a, b) => formation(byUnit.get(a.unitId)!, byUnit.get(b.unitId)!));
}

// AI-004. Replay the recorded events for ONE side window, never a wall clock.
export interface Claimant {
  seatId: string;
  factionId: string;
  online: boolean;
  authorized: boolean;
  requested: boolean;
  councilRank: number;
  seatRank: number;
}
export type ControlEvent = { seq: number; kind: 'disconnect' | 'graceExpired' | 'return' | 'deadline' | 'authorityLost' };
export function resolveControl(seatId: string, factionId: string, events: readonly ControlEvent[], claimants: readonly Claimant[]) {
  let controllerId: string | null = seatId;
  let graceSeconds = 0, returnNextWindow = false;
  let mode: 'owner' | 'grace' | 'proxy' | 'ai' | 'basic' | 'frozen' = 'owner';
  for (const event of events.toSorted((a, b) => a.seq - b.seq)) {
    if (event.kind === 'authorityLost') { mode = 'frozen'; controllerId = null; break; }
    if (event.kind === 'return') { returnNextWindow = true; continue; }
    if (event.kind === 'deadline') { mode = 'basic'; controllerId = null; continue; }
    if (event.kind === 'disconnect' && mode === 'owner') {
      mode = 'grace'; graceSeconds = 60; controllerId = null;
    }
    if (event.kind === 'graceExpired' && mode === 'grace') {
      const winner = claimants.filter(c => c.online && c.authorized && c.requested && c.factionId === factionId && c.seatId !== seatId)
        .sort((a, b) => a.councilRank - b.councilRank || a.seatRank - b.seatRank || compare(a.seatId, b.seatId))[0];
      mode = winner ? 'proxy' : 'ai';
      controllerId = winner?.seatId ?? null;
    }
  }
  return { mode, controllerId, graceSeconds, returnNextWindow };
}
