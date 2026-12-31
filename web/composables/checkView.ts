import type { ReliefOrder, ReliefRecovery, ReliefRestart, ReliefRole, ReliefView, WeekReport } from '../contract.ts';

const cityIds = ['A', 'B', 'C', 'D'];
const roles: readonly ReliefRole[] = ['ruler', 'governor', 'minister', 'general'];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function validIdentity(value: unknown): boolean {
  return fields(value, ['role']) && typeof value.role === 'string' &&
    roles.includes(value.role as ReliefRole);
}

function fields(value: unknown, keys: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function identifier(value: unknown): value is string {
  return typeof value === 'string' && uuid.test(value);
}

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function validWeek(value: unknown): value is number {
  return count(value) && value >= 1 && value <= 4;
}

function quantities(value: unknown): value is number[] {
  return Array.isArray(value) && Array.from(value).every(n => count(n) && n > 0);
}

function report(value: unknown): value is WeekReport {
  return fields(value, ['week', 'order', 'dispatched', 'delivered', 'need', 'paid', 'remaining']) &&
    validWeek(value.week) && quantities(value.dispatched) && quantities(value.delivered) &&
    count(value.need) && count(value.paid) && value.paid <= value.need &&
    (value.order === 'sent' ? value.dispatched.length > 0 && (value.remaining === null || count(value.remaining))
      : (value.order === 'maintain' || value.order === 'rejected') && value.remaining === null);
}

function validDuty(value: unknown, readOnly: boolean, maxAmount: number): boolean {
  if (!fields(value, ['kind', 'from', 'to', 'actions']) || value.kind !== 'supply' ||
      value.from !== 'A' || value.to !== 'C' || !Array.isArray(value.actions)) return false;
  const actions = value.actions;
  if (readOnly) return actions.length === 0 && maxAmount === 0;
  return actions.length === 1 && actions[0] === 'maintain' ||
    actions.length === 2 && actions[0] === 'sendGrain' && actions[1] === 'maintain' && maxAmount > 0;
}

function validView(v: unknown): v is ReliefView {
  if (!fields(v, ['identity', 'duty', 'windowId', 'week', 'closed', 'frozen', 'cities', 'garrison', 'maxAmount', 'reports']) ||
      !validIdentity(v.identity) || !identifier(v.windowId) || !validWeek(v.week) || typeof v.closed !== 'boolean' || typeof v.frozen !== 'boolean' ||
      !count(v.maxAmount) || !Array.isArray(v.reports) || !Array.isArray(v.cities) || v.cities.length > 4) return false;

  // Fourth W6 is published even if C6 fails. A failure before W6 has only prior weeks.
  if (v.closed && (v.frozen || v.week !== 4)) return false;
  const afterFourth = v.week === 4 && v.frozen && v.reports.length === 4;
  if (v.reports.length !== (v.closed || afterFourth ? 4 : v.week - 1)) return false;
  for (const [index, row] of v.reports.entries()) {
    if (!report(row) || row.week !== index + 1) return false;
  }

  const stocks = new Map<string, number>();
  for (const city of v.cities) {
    if (!fields(city, ['id', 'grain']) || typeof city.id !== 'string' || !cityIds.includes(city.id) ||
        stocks.has(city.id) || !count(city.grain)) return false;
    stocks.set(city.id, city.grain);
  }
  const unit = v.garrison;
  return stocks.has('A') && stocks.has('C') && v.maxAmount <= stocks.get('A')! &&
    validDuty(v.duty, v.frozen || v.closed, v.maxAmount) && fields(unit, ['troopCount', 'morale', 'deserted']) &&
    count(unit.troopCount) && count(unit.morale) && unit.morale <= 100 && count(unit.deserted);
}

export function checkView(value: unknown): ReliefView {
  if (!validView(value)) throw new Error('Invalid relief view');
  return value;
}

export function checkRecovery(value: unknown): ReliefRecovery {
  if (!fields(value, ['view', 'receipt', 'restarted']) || !validView(value.view) ||
      typeof value.restarted !== 'boolean' || (value.receipt !== null && (value.restarted || !report(value.receipt)))) {
    throw new Error('Invalid relief recovery');
  }
  return { view: value.view, receipt: value.receipt, restarted: value.restarted };
}

export function sameReport(a: WeekReport, b: WeekReport): boolean {
  const same = (left: number[], right: number[]) => left.length === right.length && left.every((n, i) => n === right[i]);
  return a.week === b.week && a.order === b.order && a.need === b.need && a.paid === b.paid &&
    a.remaining === b.remaining && same(a.dispatched, b.dispatched) && same(a.delivered, b.delivered);
}

export function sameView(a: ReliefView, b: ReliefView): boolean {
  return a.identity.role === b.identity.role &&
    a.duty.kind === b.duty.kind && a.duty.from === b.duty.from && a.duty.to === b.duty.to &&
    a.duty.actions.length === b.duty.actions.length && a.duty.actions.every((action, i) => action === b.duty.actions[i]) &&
    a.windowId === b.windowId && a.week === b.week && a.closed === b.closed && a.frozen === b.frozen &&
    a.maxAmount === b.maxAmount && a.cities.length === b.cities.length &&
    a.cities.every(city => b.cities.some(other => city.id === other.id && city.grain === other.grain)) &&
    a.garrison.troopCount === b.garrison.troopCount && a.garrison.morale === b.garrison.morale &&
    a.garrison.deserted === b.garrison.deserted && a.reports.length === b.reports.length &&
    a.reports.every((row, i) => sameReport(row, b.reports[i]!));
}

// Storage is not a trusted source of request fields or permissions.
export function readPending(value: unknown): { week: number; body: ReliefOrder | ReliefRestart; blocked: boolean } {
  if (fields(value, ['week', 'body', 'blocked']) && validWeek(value.week) && typeof value.blocked === 'boolean') {
    const { week, body, blocked } = value;
    if (fields(body, ['id', 'windowId', 'amount']) && identifier(body.id) && identifier(body.windowId) &&
        (body.amount === null || (count(body.amount) && body.amount > 0))) {
      return { week, body: { id: body.id, windowId: body.windowId, amount: body.amount }, blocked };
    }
    if (week === 4 && fields(body, ['windowId']) && identifier(body.windowId)) {
      return { week, body: { windowId: body.windowId }, blocked };
    }
  }
  throw new Error('Invalid pending relief request');
}
