import { expect, test } from 'bun:test';
import type { ReliefView, WeekReport } from '../web/contract.ts';
import { fullWeeks, useReliefBrief } from '../web/composables/reliefBrief.ts';
import { Rejection, useRelief } from '../web/composables/useRelief.ts';

const start: ReliefView = {
  identity: {role: 'ruler'}, duty: {kind: 'supply', from: 'A', to: 'C', actions: ['sendGrain', 'maintain']},
  windowId: crypto.randomUUID(), week: 1, closed: false, frozen: false, maxAmount: 20,
  cities: [{id: 'A', grain: 20}, {id: 'C', grain: 0}],
  garrison: {troopCount: 100, morale: 70, deserted: 0}, reports: [],
};
const reports: WeekReport[] = [1, 2, 3, 4].map(week => ({
  week, order: week === 1 ? 'sent' : 'maintain', dispatched: week === 1 ? [12] : [],
  delivered: week === 3 ? [12] : [], need: 3, paid: week < 3 ? 0 : 3, remaining: week === 1 ? 0 : null,
}));

test('UI-LOOP-003: navigation never stages; editing, draft, refresh and loss of a candidate follow the desk', async () => {
  let current = start;
  let posts = 0;
  const ui = useRelief(async body => {
    if (body) posts++;
    return current;
  });
  const brief = useReliefBrief(ui);
  await ui.refresh();
  expect(brief.value.action).toBe('edit');
  ui.selected.value = 'A';
  ui.editing.value = true;
  expect(brief.value.action).toBe('quantity');
  expect(ui.draft.value).toBeUndefined();
  ui.stage(12);
  const draft = ui.draft.value;
  expect(brief.value.action).toBe('draft');
  const recheck = ui.refresh();
  expect(brief.value.action).toBeNull();
  await recheck;
  expect(ui.review.value?.body).toBe(draft!);
  expect(brief.value.action).toBe('draft');
  current = {...start, duty: {...start.duty, actions: ['maintain']}};
  await ui.refresh();
  expect(ui.draft.value).toBeUndefined();
  expect(brief.value.action).toBe('maintain');
  ui.stage(null);
  expect(brief.value.action).toBe('draft');
  expect(posts).toBe(0);
});

test('UI-MSG-002: lost response, offline, unproven window and expiry never invite another order', async () => {
  let current = start;
  let fault: Error | undefined;
  let posts = 0;
  const ui = useRelief(async body => {
    if (fault) throw fault;
    if (body) { posts++; throw Error('lost'); }
    return current;
  });
  const brief = useReliefBrief(ui);
  await ui.refresh();
  ui.stage(null);
  const original = ui.draft.value;
  await ui.submit();
  expect(brief.value.action).toBe('pending');
  expect(ui.review.value?.body).toBe(original!);
  fault = Error('offline');
  await ui.refresh();
  expect(brief.value.action).toBe('refresh');
  expect(ui.review.value).toBeUndefined();
  fault = undefined;
  current = {...start, windowId: crypto.randomUUID(), week: 2, reports: reports.slice(0, 1)};
  await ui.refresh();
  expect(brief.value.action).toBe('refresh');
  expect(ui.pending.value?.blocked).toBeTrue();
  fault = new Rejection('SESSION_EXPIRED', 410);
  await ui.refresh();
  expect(brief.value.action).toBe('fresh');
  expect(ui.view.value).toBeUndefined();
  expect(posts).toBe(1);
});

test('CLOCK-001: a fourth W6 is not a month; count only published rations, not stock or transport', async () => {
  let current = {...start, windowId: crypto.randomUUID(), week: 2, reports: reports.slice(0, 1)};
  const ui = useRelief(async () => current);
  const brief = useReliefBrief(ui);
  await ui.refresh();
  expect(brief.value.action).toBe('edit'); // The previous receipt has zero remaining actions.
  current = {...current, week: 4, reports, frozen: true, maxAmount: 0, duty: {...start.duty, actions: []}};
  await ui.refresh();
  expect(brief.value.action).toBe('week');
  expect(ui.review.value).toBeUndefined();
  expect(fullWeeks(ui.view.value!)).toBeUndefined();
  current = {...current, frozen: false, closed: true, windowId: crypto.randomUUID()};
  await ui.refresh();
  expect(brief.value.action).toBe('month');
  expect(fullWeeks(ui.view.value!)).toBe(2);
  expect(fullWeeks({...current, reports: reports.map(r => ({...r, delivered: [12, 12], paid: 0}))})).toBe(0);
});
