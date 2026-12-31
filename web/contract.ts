// A local teaching view, not a serialized Session, room request or save format.
export type ReliefRole = 'ruler' | 'governor' | 'minister' | 'general';
export interface ReliefIdentity {
  role: ReliefRole;
}
export interface WeekReport {
  week: number;
  order: 'sent' | 'maintain' | 'rejected';
  dispatched: number[];
  delivered: number[];
  need: number;
  paid: number;
  remaining: number | null;
}
// Public teaching aliases and draft choices, not a route or an acceptance receipt.
export interface ReliefDuty {
  kind: 'supply';
  from: 'A';
  to: 'C';
  actions: ('sendGrain' | 'maintain')[];
}
export interface ReliefView {
  identity: ReliefIdentity;
  duty: ReliefDuty;
  windowId: string;
  week: number;
  closed: boolean;
  frozen: boolean;
  cities: {id: string; grain: number}[];
  garrison: {troopCount: number; morale: number; deserted: number};
  maxAmount: number;
  reports: WeekReport[];
}
export interface ReliefOrder {
  id: string;
  windowId: string;
  amount: number | null;
}
export interface ReliefRestart { windowId: string }
// An exact lookup is distinct from the latest view; a report by itself
// does not identify the request that caused the week to be published.
export interface ReliefRecovery {
  view: ReliefView;
  receipt: WeekReport | null;
  restarted: boolean;
}
export interface ReliefError { error: string }
