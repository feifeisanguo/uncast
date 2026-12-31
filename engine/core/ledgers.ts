import { signature } from '../../protocol/actions.ts';
import type { Frame, Notice } from '../../protocol/domain.ts';
import type { Phase } from '../../protocol/model.ts';
import { verifyRosters } from '../rules/roster.ts';
import { alienationAdjustment, type PoliticsState } from '../rules/politics.ts';
import { canonical } from './canonical.ts';

function check(ok: unknown, code = 'INVALID_LEDGER'): asserts ok {
  if (!ok) throw Error(code);
}

function id(value: unknown): string {
  check(typeof value === 'string' && value.trim().length > 0, 'INVALID_LEDGER_ID');
  return value;
}

function amount(value: unknown, max = Number.MAX_SAFE_INTEGER, min = 0): number {
  check(typeof value === 'number' && Number.isSafeInteger(value) && !Object.is(value, -0) &&
    value >= min && value <= max, 'INVALID_LEDGER_AMOUNT');
  return value;
}

function record(value: unknown): Record<string, unknown> {
  check(value !== null && typeof value === 'object' && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null));
  return value as Record<string, unknown>;
}

function unique(keys: Set<string>, key: string): void {
  check(!keys.has(key), 'DUPLICATE_LEDGER_KEY');
  keys.add(key);
}

// The candidate is not a new Genesis: an occupied city, a displaced governor or
// an observer with a zero limit need not satisfy initial ownership constraints.
function validateFrame(world: Frame) {
  id(world.worldId);
  amount(world.weekIndex);
  for (const rows of [world.cities, world.units, world.seats, world.roads, world.controls, world.remaining, world.rosters]) {
    check(Array.isArray(rows));
  }
  check(world.cities.length && world.seats.length);
  const entities = new Set<string>(), characters = new Set<string>();
  for (const rows of [world.cities, world.units, world.roads, world.seats, world.borders ?? []]) {
    for (const row of rows) unique(entities, id(row.id));
  }
  const cities = new Map(world.cities.map(c => [c.id, c]));
  const units = new Set(world.units.map(u => u.id));
  const seats = new Map(world.seats.map(s => [s.id, s]));
  for (const c of world.cities) {
    id(c.ownerId);
    check(cities.has(c.capitalId), 'INVALID_LEDGER_ID');
    amount(c.grain); amount(c.gold);
    if (c.populationPersons !== undefined) amount(c.populationPersons);
    if (c.cityDefense !== undefined) amount(c.cityDefense, 100);
    for (const score of [c.agriculture, c.commerce, c.cityMorale, c.citySecurity, c.alienation]) amount(score, 100);
    check(typeof c.shortage === 'boolean');
  }
  for (const u of world.units) {
    id(u.ownerId); id(u.rationLineId);
    check(cities.has(u.cityId), 'INVALID_LEDGER_ID');
    amount(u.troopCount); amount(u.deserted); amount(u.routed); amount(u.morale, 100);
  }
  verifyRosters(world.units, world.rosters);
  for (const s of world.seats) {
    id(s.factionId);
    if (s.characterId !== undefined) unique(characters, id(s.characterId));
    if (s.cityId !== undefined) check(cities.has(s.cityId), 'INVALID_LEDGER_ID');
    amount(s.weeklyActionLimit);
  }
  const wallets = new Map<string, number>();
  for (const row of world.remaining) {
    const seat = seats.get(row.seatId);
    check(seat && !wallets.has(row.seatId), 'INVALID_LEDGER_WALLET');
    wallets.set(row.seatId, amount(row.points, seat.weeklyActionLimit));
  }
  check(wallets.size === seats.size, 'INVALID_LEDGER_WALLET');
  const controlled = new Set<string>();
  for (const row of world.controls) {
    unique(controlled, id(row.cityId));
    check(cities.has(row.cityId), 'INVALID_LEDGER_ID');
    id(row.militaryControlId); id(row.administrationId); id(row.legalOwnerId);
    amount(row.gateDurability);
    if (row.resistanceLeft !== null) {
      amount(row.resistanceLeft);
      check(row.gateDurability === 0, 'INVALID_ASSAULT_STATE');
    }
  }
  check(controlled.size === cities.size, 'INVALID_LEDGER_CONTROL');
  for (const [cityId, n] of Object.entries(record(world.letters))) {
    check(cities.has(cityId), 'INVALID_LEDGER_ID');
    amount(n, 3);
  }
  return { cities, units, seats, wallets };
}

// Closed ownership and write windows only for existing core receipts. The
// domain protocol intentionally leaves the vocabulary of other notices open.
const windows = new Map<string, { ledger: Notice['ledger']; phases: Phase[] }>();
function window(ledger: Notice['ledger'], phases: Phase[], ...kinds: string[]) {
  for (const kind of kinds) windows.set(kind, { ledger, phases });
}
window('material', ['M4'], 'planned', 'musterReserved');
window('material', ['W0'], 'mustered', 'musterReleased', 'rejoined', 'custodyExchanged', 'careStarted', 'dispatched');
window('material', ['W1'], 'delivered');
window('material', ['W2'], 'produced', 'fed');
window('material', ['W4'], 'battleRound', 'battleResolved', 'assaultRound', 'unitExited');
window('material', ['W5'], 'careProgress', 'trainingReleased', 'restReleased', 'trained', 'rested', 'attrition');
window('material', ['W0', 'W4', 'W6'], 'battleEnded');
window('authority', ['M1', 'W0'], 'aiOrder');
window('authority', ['W0'], 'governed', 'attacked');
window('authority', ['W0', 'W4'], 'assaultStopped');
window('authority', ['W3'], 'fieldLocked');
window('authority', ['W4'], 'basicOrderFilled');
window('material', ['W4'], 'hungerApplied');
window('authority', ['W5'], 'cityTaken');
window('authority', ['W6'], 'assaultStarted');
window('authority', ['C1'], 'controlSettled');
window('authority', ['C4'], 'meritPosted');
window('information', ['W5'], 'incidentOpened', 'lossObserved', 'evidenceFrozen', 'responsibilityEstablished', 'weatherObserved', 'roadChanged');
window('information', ['C3'], 'responsibilityApplied', 'credibilityClosed');
window('information', ['C4'], 'responsibilityDeferred', 'casePublished');
window('relationship', ['M1'], 'treatyDrafted');
window('relationship', ['M4'], 'agreementUnmatched', 'agreementMatched');
window('material', ['W0'], 'paymentPosted','gearEquipped','fleetTransferred');
window('material', ['W5'], 'gearLost','craftLearned');
window('authority', ['W0'], 'generalAppointed');
window('relationship', ['W0'], 'mentorshipStarted');
window('relationship', ['W5'], 'mentorshipCompleted','mentorshipInterrupted');
window('material', ['C2'], 'personsMoved');
window('authority', ['M0'], 'poolsOpened');
window('authority', ['W0'], 'rewardOrdered', 'pacificationOrdered', 'officerArrived');
window('information', ['W0'], 'inquiryAccepted');
window('relationship', ['W5'], 'pressure', 'governanceSample', 'reliefRecorded');
window('relationship', ['C3'], 'alienation', 'alienationAdjustment');
window('relationship', ['C5'], 'pathsOffered', 'pathChosen');

function validateRation(d: Record<string, unknown>, recipients: Set<string>) {
  const need = amount(d.need), paid = amount(d.paid, need), waste = amount(d.wasteMilli, 999);
  check(Array.isArray(d.shares));
  let demand = 0n, issued = 0n;
  for (const share of d.shares) {
    const row = record(share);
    unique(recipients, id(row.id)); // Includes synthetic care lines, not just units.
    const required = amount(row.needMilli);
    demand += BigInt(required);
    issued += BigInt(amount(row.paidMilli, required));
    check(typeof row.hungry === 'boolean');
  }
  check((demand + 999n) / 1000n === BigInt(need) && issued + BigInt(waste) === 1000n * BigInt(paid) &&
    (paid === need || waste === 0), 'RATION_MISMATCH');
}

// W6/C6 preflight. All indexes are transaction-local; the caller owns the
// opening/closing balances, domain totals and publication of the candidate.
export function validateLedgers(world: Frame & { domains?: Record<string, unknown> }, events: readonly Notice[]): void {
  const { cities, units, seats, wallets } = validateFrame(world);
  const politics = world.domains?.politics as PoliticsState | undefined;
  const week = world.weekIndex - 1, month = Math.floor(week / 4);
  const payments = new Map<string, Record<string, unknown>>(), adjustments = new Map<string, Record<string, unknown>>();
  const orders = new Map<string, { cityId: string; factionId: string; amount: number }>();
  const accepted = new Set<string>(), linked = new Set<string>();
  const sampled = new Set<string>(), recorded = new Set<string>(), settled = new Set<string>();
  const link = (domain: string, action: string, seat: unknown, intent: unknown) =>
    unique(linked, canonical([domain, action, id(seat), id(intent)]));
  check(Array.isArray(events));
  const receipts = new Set<string>(), recipients = new Set<string>(), spent = new Map<string, number>();
  const once = (...key: string[]) => unique(receipts, canonical(key));
  let close: boolean | undefined;
  for (const e of events as readonly (Notice & { phase?: Phase; source?: string })[]) {
    check(e && ['material', 'authority', 'information', 'relationship'].includes(e.ledger));
    const kind = id(e.kind), rule = windows.get(kind);
    check(Object.hasOwn(e, 'data'));
    canonical(e.data);
    if (e.source !== undefined) id(e.source);
    if (e.phase !== undefined) {
      const phase = id(e.phase);
      check(/^(M[0-4]|W[0-6]|C[1-6])$/.test(phase), 'INVALID_LEDGER_PHASE');
      close ??= phase.startsWith('C');
      // W6 increments weekIndex before seal. M0–M4 are in that first week's
      // journal, whereas the C6 candidate keeps the fourth W6 index.
      check(close === phase.startsWith('C') && (!close || world.weekIndex % 4 === 0) &&
        (!phase.startsWith('M') || world.weekIndex % 4 === 1), 'INVALID_LEDGER_PHASE');
      if (rule) check(rule.phases.includes(e.phase), 'INVALID_LEDGER_PHASE');
    }
    if (kind === 'accepted' || kind === 'rejected') {
      check(e.ledger === 'authority');
      const d = record(e.data);
      const order = id(d.id);
      if (kind === 'rejected') { id(d.reason); continue; }
      const seatId = id(d.seatId), seat = seats.get(seatId);
      check(seat, 'INVALID_LEDGER_ID');
      once('order', seatId, order);
      if ((d.domain === 'politics' && (d.action === 'reward' || d.action === 'pacify')) ||
          (d.domain === 'economy' && ['pay','equip','transferFleet'].includes(String(d.action))) ||
          (d.domain === 'life' && (d.action === 'mentor'||d.action === 'appointGeneral')) ||
          (d.domain === 'intel' && d.action === 'inquire'))
        accepted.add(canonical([d.domain, d.action, seatId, order]));
      const spec = d.domain === undefined && d.action === undefined ? { phase: 'W0', wal: 1 } :
        signature({ domain: id(d.domain), action: id(d.action) });
      check(e.phase === undefined || e.phase === spec.phase, 'INVALID_LEDGER_PHASE');
      const remaining = amount(d.remaining);
      // A free monthly receipt can precede the W0 budget refresh or a C1 succession.
      if (spec.phase.startsWith('W')) check(remaining <= seat.weeklyActionLimit, 'INVALID_LEDGER_SPEND');
      if (spec.wal) {
        const total = (spent.get(seatId) ?? 0) + amount(spec.wal);
        check(remaining <= seat.weeklyActionLimit - spec.wal && remaining >= wallets.get(seatId)! &&
          total <= seat.weeklyActionLimit - wallets.get(seatId)!, 'INVALID_LEDGER_SPEND');
        spent.set(seatId, total);
      }
      continue;
    }
    if (!rule) continue;
    check(e.ledger === rule.ledger, 'INVALID_LEDGER_OWNER');
    if (kind === 'planned') {
      check(Array.isArray(e.data));
      for (const item of e.data) {
        const plan = record(item);
        check(cities.has(id(plan.cityId)), 'INVALID_LEDGER_ID');
        once(kind, id(plan.cityId));
        for (const row of [plan.grain, plan.gold]) {
          check(Array.isArray(row) && row.length === 4);
          for (const n of row) amount(n);
        }
      }
      continue;
    }
    const d = record(e.data);
    if (d.cityId !== undefined) check(cities.has(id(d.cityId)), 'INVALID_LEDGER_ID');
    if (d.seatId !== undefined) check(seats.has(id(d.seatId)), 'INVALID_LEDGER_ID');
    if (d.unitId !== undefined && kind !== 'gearLost') check(units.has(id(d.unitId)), 'INVALID_LEDGER_ID');
    switch (kind) {
      case 'dispatched': case 'delivered':
        check(cities.has(id(d.fromCityId)) && cities.has(id(d.toCityId)) && d.fromCityId !== d.toCityId, 'INVALID_LEDGER_ID');
        id(d.intentId); check(amount(d.amount) > 0); break;
      case 'musterReserved': case 'mustered': case 'musterReleased': {
        const n = amount(d.amount);
        check(n > 0 && seats.get(id(d.seatId))?.factionId === id(d.factionId));
        id(d.unitId); id(d.cityId);
        once(kind === 'musterReserved' ? kind : 'musterClosed', id(d.seatId), id(d.intentId));
        const cost=d.gold===undefined?n:amount(d.gold);
        if (kind === 'musterReserved') check(d.persons === n && d.lockedGold === cost && d.lockedOrders === 1);
        if (kind === 'mustered') check(d.persons === n && d.paid === cost);
        break;
      }
      case 'produced': once(kind, id(d.cityId)); amount(d.grain); amount(d.gold); break;
      case 'fed': once(kind, id(d.cityId)); validateRation(d, recipients); break;
      case 'basicOrderFilled':
        once(kind,id(d.battleId),id(d.unitId)); id(d.seatId);
        check(d.kind==='maintain'&&d.weeklyCost===0&&(d.sideWave===1||d.sideWave===2),'INVALID_BASIC_ORDER');
        break;
      case 'hungerApplied': {
        once(kind,id(d.unitId));
        // A quality modifier can raise the liability above 100, but not the actual debit.
        const due=amount(d.due), applied=amount(d.applied,Math.min(100,due),1), after=amount(d.morale,100);
        check(d.weekIndex===week&&amount(d.paidMilli)<amount(d.needMilli)&&after+applied<=100&&
          (after===0||applied===due),'INVALID_HUNGER_RECEIPT');
        break;
      }
      case 'trained': case 'rested': once('service', id(d.unitId)); amount(d.paid); break;
      case 'trainingReleased': case 'restReleased': once('service', id(d.unitId)); amount(d.amount); break;
      case 'rejoined': once(kind, id(d.cohortId)); amount(d.paid); amount(d.troopCount); break;
      case 'custodyExchanged':
        once(kind, id(d.battleId), id(d.unitId)); amount(d.price); check(amount(d.count) > 0); break;
      case 'unitExited':
        once(kind, id(d.battleId), id(d.unitId));
        for (const n of [d.dead, d.wounded, d.captured, d.routed]) amount(n);
        break;
      case 'governed': once(kind, id(d.cityId)); amount(d.efficiency, 1000, 250); break;
      case 'cityTaken': case 'controlSettled': once(kind, id(d.cityId)); id(d.militaryControlId); break;
      case 'lossObserved': amount(d.loss); break;
      case 'evidenceFrozen': {
        const holder=id(d.holderId), incident=id(d.incidentId);
        check(seats.has(holder), 'INVALID_LEDGER_ID'); id(d.actorId);
        // DIP-004/009: treaty copy numbers are private to each recipient.
        // Court incident IDs remain global; never permit a duplicate by changing actor.
        if(e.source==='treaties') once(kind,'treatyCopy',holder,incident);
        else once(kind,incident);
        break;
      }
      case 'responsibilityApplied':
        once(kind, id(d.responsibilityId)); id(d.liableFactionId); amount(d.assessed); break;
      case 'credibilityClosed': once(kind, id(d.factionId)); amount(d.deduction); amount(d.next, 100); break;
      case 'poolsOpened': {
        once(kind, id(d.factionId));
        check(week % 12 === 0 && d.seasonId === week / 12 && Array.isArray(d.cityWorkOrder));
        amount(d.factionQuota, 7, 4); amount(d.tacticalReserve, 3, 2);
        for (const item of d.cityWorkOrder) {
          const row = record(item), cityId = id(row.cityId);
          once('workOrder', cityId);
          check(cities.get(cityId)?.ownerId === d.factionId && world.letters[cityId]! <= amount(row.letters, 3, 1), 'INVALID_LEDGER_SPEND');
        }
        break;
      }
      case 'inquiryAccepted': {
        link('intel', 'inquire', d.applicantId, d.inquiryId);
        check(seats.has(id(d.applicantId)) && ['open', 'covert', 'cross'].includes(id(d.method)));
        if (d.method === 'open') amount(d.cityWorkOrder, 3, 1);
        else check(d.cityWorkOrder === 0);
        check(d.factionQuota === (d.method === 'covert' ? 1 : 0), 'INVALID_LEDGER_SPEND');
        break;
      }
      case 'personsMoved':
        once(kind, id(d.flowId)); amount(d.persons, Number.MAX_SAFE_INTEGER, 1);
        check(cities.has(id(d.fromCityId)) && cities.has(id(d.toCityId)) && d.fromCityId !== d.toCityId, 'INVALID_LEDGER_ID');
        break;
      case 'gearEquipped':case 'fleetTransferred':case 'gearLost': {
        check(e.source===undefined||e.source==='economy','INVALID_LEDGER_OWNER');
        check(units.has(id(d.unitId)) || kind==='gearLost','INVALID_LEDGER_ID');
        id(d.gearId);id(d.issueId);
        if(kind==='gearLost'){once(kind,id(d.issueId));break;}
        link('economy',kind==='gearEquipped'?'equip':'transferFleet',d.seatId,d.intentId);
        if(kind==='gearEquipped'){
          check(d.issueId===canonical([d.seatId,d.intentId]),'INVALID_LEDGER_ID');
          amount(d.paid,Number.MAX_SAFE_INTEGER,1);
        }else check(d.targetUnitId!==d.unitId&&units.has(id(d.targetUnitId)),'INVALID_LEDGER_ID');
        break;
      }
      case 'generalAppointed':case 'mentorshipStarted': {
        check(e.source===undefined||e.source==='life','INVALID_LEDGER_OWNER');
        link('life',kind==='generalAppointed'?'appointGeneral':'mentor',d.seatId,d.intentId);
        if(kind==='generalAppointed'){
          once(kind,id(d.unitId));once('officer',id(d.personId));
        }else{
          check(units.has(id(d.teacherUnitId))&&units.has(id(d.studentUnitId)),'INVALID_LEDGER_ID');
          once(kind,id(d.teacherId));once(kind,id(d.studentId));
        }
        break;
      }
      case 'paymentPosted': {
        check(e.source === undefined || e.source === 'economy', 'INVALID_LEDGER_OWNER');
        const charge = id(d.chargeId), price = amount(d.amount), paid = amount(d.paid, price, 1);
        once(kind, charge); id(d.cityId); link('economy', 'pay', d.seatId, d.paymentId);
        check(d.status === 'paid' && d.released === price - paid, 'INVALID_PAYMENT');
        payments.set(charge, d);
        break;
      }
      case 'rewardOrdered': case 'pacificationOrdered': case 'officerArrived': {
        check(e.source === undefined || e.source === 'politics', 'INVALID_LEDGER_OWNER');
        const key = id(d.reliefEventId), cityId = id(d.cityId), seatId = id(d.seatId);
        const factionId = seats.get(seatId)!.factionId;
        once('reliefOrder', key);
        if (kind === 'rewardOrdered') {
          link('politics', 'reward', seatId, d.intentId);
          const payment = payments.get(id(d.chargeId));
          check(payment && payment.cityId === cityId && payment.seatId === seatId && payment.paymentId === d.paymentId &&
            payment.purpose === 'reward' && payment.amount === payment.paid && key === canonical(['reward', d.chargeId]), 'INVALID_PAYMENT');
        } else if (kind === 'pacificationOrdered') {
          link('politics', 'pacify', seatId, d.intentId);
          check(key === canonical(['pacify', seatId, d.intentId]) && d.factionId === factionId && d.weekIndex === week &&
            d.amount === (cities.get(cityId)!.alienation >= 60 ? 10 : 15), 'INVALID_RELIEF');
        } else {
          check(key === canonical(['arrival', seatId, id(d.appointmentId), amount(d.startWeekIndex, week)]) &&
            d.factionId === factionId && d.weekIndex === week && d.status === 'arrived', 'INVALID_RELIEF');
        }
        orders.set(key, { cityId, factionId, amount: kind === 'rewardOrdered' ? 8 : kind === 'officerArrived' ? 5 : amount(d.amount) });
        break;
      }
      case 'reliefRecorded': {
        const key = id(d.reliefEventId), order = orders.get(key);
        unique(recorded, key);
        check((e.source === undefined || e.source === 'politics') && order && order.cityId === d.cityId &&
          order.factionId === d.factionId && order.amount === d.amount && d.weekIndex === week &&
          d.pauseIncrease === (d.amount === 10 || d.amount === 15), 'INVALID_RELIEF');
        break;
      }
      case 'pressure': unique(sampled, id(d.cityId)); check(!politics); amount(d.pressure); break;
      case 'governanceSample': {
        const cityId = id(d.cityId);
        unique(sampled, cityId);
        check((e.source === undefined || e.source === 'politics') && d.weekIndex === week && typeof d.effective === 'boolean');
        const base = amount(d.base, 6), twice = amount(d.twiceRisk, 32);
        check([0, 1, 3, 6].includes(base) && (base ? twice >= base * (d.effective ? 1 : 2) : twice === 0));
        if (politics) check(politics.samples.some(x => x.cityId === cityId && x.weekIndex === week && x.twiceRisk === twice), 'INVALID_SAMPLE');
        break;
      }
      case 'alienationAdjustment': {
        const cityId = id(d.cityId);
        once(kind, cityId);
        check(politics && (e.source === undefined || e.source === 'politics') &&
          canonical(d) === canonical(alienationAdjustment(politics, cityId, cities.get(cityId)!.ownerId, month)), 'INVALID_ADJUSTMENT');
        adjustments.set(cityId, d);
        break;
      }
      case 'alienation': {
        const cityId = id(d.cityId);
        unique(settled, cityId); amount(d.alienation, 100);
        check(Array.isArray(d.samples) && d.samples.length === 4, 'INCOMPLETE_MONTH');
        for (const n of d.samples) amount(n);
        check(cities.get(cityId)!.alienation === d.alienation, 'INVALID_ADJUSTMENT');
        if (politics) {
          const samples = politics.samples.filter(x => x.cityId === cityId).map(x => x.twiceRisk);
          check(d.sampleScale === 2 && canonical(samples) === canonical(d.samples) && typeof d.delta === 'number' &&
            adjustments.get(cityId)?.delta === d.delta && d.alienation === Math.max(0, Math.min(100, amount(d.previous, 100) + d.delta)), 'INVALID_ADJUSTMENT');
        }
        break;
      }
      case 'pathsOffered': case 'pathChosen':
        once(kind, id(d.offerId), id(d.seatId));
        check(seats.get(id(d.seatId))?.characterId === id(d.characterId), 'INVALID_LEDGER_ID');
        break;
    }
  }
  check(accepted.size === linked.size && [...linked].every(key => accepted.has(key)), 'UNMATCHED_DOMAIN_RECEIPT');
  for (const [key, order] of orders) {
    const control = world.controls.find(x => x.cityId === order.cityId)!;
    const effective = cities.get(order.cityId)!.ownerId === order.factionId &&
      control.administrationId === order.factionId && control.militaryControlId === order.factionId;
    check(recorded.has(key) === effective, 'INVALID_RELIEF');
  }
  if (!politics) return;
  if (close) {
    check(settled.size === cities.size && adjustments.size === cities.size, 'INCOMPLETE_MONTH');
  } else {
    check(sampled.size === cities.size, 'INVALID_SAMPLE');
    const current = politics.relief.filter(x => x.weekIndex === week);
    check(current.length === orders.size, 'INVALID_RELIEF');
    for (const row of current) {
      const order = orders.get(row.reliefEventId);
      once('relief', row.reliefEventId);
      check(order && order.cityId === row.cityId && order.factionId === row.factionId && order.amount === row.amount &&
        row.recorded === recorded.has(row.reliefEventId), 'INVALID_RELIEF');
    }
  }
}
