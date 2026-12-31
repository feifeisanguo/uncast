import {expect, test} from 'bun:test';
import type {ReliefOrder, ReliefRecovery, ReliefRestart, ReliefView, WeekReport} from '../web/contract.ts';
import {checkView} from '../web/composables/checkView.ts';
import {canMaintain, canSend, useRelief} from '../web/composables/useRelief.ts';
import {reliefRoleLabel} from '../web/roles.ts';
import {webAssets} from '../simulator/web-assets.ts';

const initial: ReliefView = {
  identity: {role: 'ruler'},
  duty: {kind: 'supply', from: 'A', to: 'C', actions: ['sendGrain', 'maintain']},
  windowId: crypto.randomUUID(), week: 1, closed: false, frozen: false, maxAmount: 20,
  cities: [{id: 'A', grain: 20}, {id: 'C', grain: 0}],
  garrison: {troopCount: 100, morale: 70, deserted: 0}, reports: [],
};

test('VIEW-001: only host choices authorize drafts, including when stock remains', async () => {
  for (const maxAmount of [20, 0]) {
    let current = initial;
    let posts = 0;
    const ui = useRelief(async body => {
      if (body) posts++;
      return current;
    });
    await ui.refresh();
    ui.editing.value = true;
    ui.stage(12);
    expect(ui.review.value).toBeDefined();
    current = {...initial, maxAmount, duty: {...initial.duty, actions: ['maintain']}};
    await ui.submit();
    expect(posts).toBe(0);
    expect(ui.draft.value).toBeUndefined();
    expect(ui.view.value).toEqual(current);
    expect(canSend(current)).toBeFalse();
    expect(canMaintain(current)).toBeTrue();
    ui.editing.value = true;
    ui.stage(1);
    expect(ui.draft.value).toBeUndefined();
    await ui.refresh();
    expect(ui.editing.value).toBeFalse();
    ui.stage(null);
    expect(ui.review.value?.body).toMatchObject({amount: null});
    current = initial;
    await ui.refresh();
    expect(ui.draft.value).toBeUndefined();
  }
  expect(canMaintain(closed)).toBeFalse();
  expect(canSend(closed)).toBeFalse();
});

test('VIEW-001: local v3 requires a closed set of draft choices, not an order field', async () => {
  const schema = await Bun.file('web/relief.schema.json').json();
  expect(schema.$id).toBe('urn:uncast:local-web:relief:3');
  const {view, duty, order} = schema.$defs;
  expect(view.required).toContain('duty');
  const {duty: projection, ...oldView} = initial;
  expect(() => checkView(oldView)).toThrow('Invalid relief view');
  for (const key of Object.keys(projection)) {
    const incomplete = Object.fromEntries(Object.entries(projection).filter(([field]) => field !== key));
    expect(() => checkView({...initial, duty: incomplete})).toThrow('Invalid relief view');
  }
  expect(duty.additionalProperties).toBeFalse();
  expect(duty.required).toEqual(['kind', 'from', 'to', 'actions']);
  expect(duty.properties.actions.enum).toEqual([[], ['maintain'], ['sendGrain', 'maintain']]);
  expect(Object.keys(order.properties)).toEqual(['id', 'windowId', 'amount']);
});

test('UI-CMD-008: lost response rechecks before retrying exactly the same order', async () => {
  const sent: (ReliefOrder | ReliefRestart)[] = [];
  const ui = useRelief(async body => {
    if (!body) return initial;
    sent.push(body);
    if (sent.length === 1) throw Error('lost response');
    return second;
  });
  await ui.refresh();
  ui.editing.value = true;
  ui.stage(12);
  const original = ui.draft.value;
  expect(original?.amount).toBe(12);
  expect(sent).toHaveLength(0);
  await Promise.all([ui.submit(), ui.submit()]);
  expect(sent).toEqual([original!]);
  expect(ui.view.value?.cities[0]?.grain).toBe(20);
  expect(ui.pending.value?.body).toEqual(original!);
  ui.stage(null);
  expect(ui.review.value?.body).toEqual(original!);
  await ui.submit();
  expect(sent).toEqual([original!, original!]);
  expect(ui.pending.value).toBeUndefined();
  expect(ui.view.value?.week).toBe(2);
});

test('UI-ARC-012: a changed window or a frozen view closes submission without changing stock', async () => {
  let current = initial;
  let posted = 0;
  const ui = useRelief(async body => {
    if (body) posted++;
    return current;
  });
  await ui.refresh();
  ui.stage(null);
  current = {...initial, windowId: crypto.randomUUID()};
  await ui.submit();
  expect(ui.review.value).toBeUndefined();
  expect(ui.draft.value).toBeUndefined();
  expect(posted).toBe(0);
  current = {...current, frozen: true, maxAmount: 0, duty: {...initial.duty, actions: []}};
  await ui.refresh();
  expect(ui.view.value?.frozen).toBeTrue();
  ui.stage(null);
  await ui.submit();
  expect(ui.review.value).toBeUndefined();
  expect(posted).toBe(0);
});

const sent: WeekReport = {week: 1, order: 'sent', dispatched: [12], delivered: [], need: 3, paid: 0, remaining: 2};
const second: ReliefView = {...initial, windowId: crypto.randomUUID(), week: 2, reports: [sent]};
const reports: WeekReport[] = [1, 2, 3, 4].map(week => ({
  week, order: 'maintain', dispatched: [], delivered: [], need: 3, paid: 0, remaining: null,
}));
const closed: ReliefView = {...initial, windowId: crypto.randomUUID(), week: 4, closed: true, reports, maxAmount: 0, duty: {...initial.duty, actions: []}};

test('UI-CMD-008: only an exact receipt in the current published history resolves a lost order', async () => {
  let current = initial;
  let posts = 0;
  let proof: ReliefRecovery = {view: second, receipt: null, restarted: false};
  const queries: (ReliefOrder | ReliefRestart)[] = [];
  const ui = useRelief(async body => {
    if (!body) return current;
    posts++;
    current = second;
    throw Error('lost');
  }, async body => {
    queries.push(body);
    return proof;
  });
  await ui.refresh();
  ui.editing.value = true;
  ui.stage(12);
  const order = ui.draft.value!;
  await ui.submit();
  expect(queries).toEqual([order]);
  for (const mismatch of [
    {receipt: {...sent, week: 2}}, {receipt: {...sent, delivered: [12]}}, {receipt: {...sent, paid: 1}},
    {receipt: {...sent, remaining: 0}}, {receipt: sent, restarted: true},
    {receipt: sent, view: {...second, windowId: crypto.randomUUID()}},
    {receipt: sent, view: {...second, maxAmount: 15}},
    {receipt: sent, view: {...second, duty: {...initial.duty, actions: ['maintain' as const]}}},
    {receipt: sent, view: {...second, duty: {...initial.duty, seatId: 'hidden'}}},
    {receipt: sent, view: {...second, garrison: {...initial.garrison, morale: 60}}},
    {receipt: sent, view: {...second, reports: []}}, {receipt: sent, view: {...second, reports: [{...sent, dispatched: [5]}]}},
  ]) {
    proof = {view: second, restarted: false, ...mismatch};
    await ui.refresh();
    expect(ui.pending.value?.blocked).toBeTrue();
    expect(ui.review.value).toBeUndefined();
    ui.stage(null);
    expect(ui.draft.value).toBeUndefined();
    await ui.submit();
  }
  current = {...second, week: 3, windowId: crypto.randomUUID(), reports: [sent, reports[1]!]};
  proof = {view: current, receipt: {...sent}, restarted: false};
  await ui.refresh();
  expect(queries.every(body => body === order)).toBeTrue();
  expect(posts).toBe(1);
  expect(ui.pending.value).toBeUndefined();
  expect(ui.notice.value).toContain('第一周');
  ui.stage(null);
  expect(ui.draft.value?.windowId).toBe(current.windowId);
});

test('UI-INT-006: a new first week is not proof of a restart', async () => {
  let current = closed;
  let restarted = false;
  const queries: (ReliefOrder | ReliefRestart)[] = [];
  const ui = useRelief(async body => {
    if (!body) return current;
    current = initial;
    throw Error('lost');
  }, async body => {
    queries.push(body);
    return {view: current, receipt: null, restarted};
  });
  await ui.refresh();
  await ui.submit();
  ui.stage(null);
  expect(ui.draft.value).toBeUndefined();
  expect(ui.unavailable.value).toBeTrue();
  restarted = true;
  await ui.refresh();
  expect(queries).toEqual([{windowId: closed.windowId}, {windowId: closed.windowId}]);
  expect(ui.unavailable.value).toBeFalse();
  expect(ui.pending.value).toBeUndefined();
});

test('CLOCK-001: reject malformed projections; keep both W6 and C6 failure boundaries readable', async () => {
  const ui = useRelief(async () => current);
  let current = initial;
  await ui.refresh();
  for (const patch of [
    {duty: null}, {duty: undefined}, {duty: {}}, {duty: {...initial.duty, seatId: 'hidden'}},
    {duty: {...initial.duty, kind: 'siege'}}, {duty: {...initial.duty, from: 'B'}}, {duty: {...initial.duty, to: 'E'}},
    ...[null, 'maintain', [], ['sendGrain'], ['maintain', 'sendGrain'], ['maintain', 'maintain'], ['sendGrain', 'sendGrain'],
      ['sendGrain', 'maintain', 'maintain'], ['other', 'maintain']].map(actions => ({duty: {...initial.duty, actions}})),
    {maxAmount: 0}, {frozen: true, maxAmount: 0, duty: {...initial.duty, actions: ['maintain']}},
    {...closed, duty: {...initial.duty, actions: ['maintain']}},
    {identity: null}, {identity: {}}, {identity: {role: 'king'}}, {identity: {role: 'ruler', extra: true}},
    {week: 0}, {week: 5}, {week: 2.5}, {week: 2}, {week: '1'}, {windowId: 'bad'}, {closed: 0}, {frozen: 'false'},
    {week: 3, reports: [sent, sent]}, {week: 3, reports: [reports[1], sent]}, {reports: [sent]},
    {closed: true, maxAmount: 0}, {...closed, frozen: true}, {...closed, reports: reports.slice(0, 3)},
    {...closed, closed: false}, {...closed, maxAmount: 1}, {frozen: true}, {frozen: true, week: 2, maxAmount: 0},
    {maxAmount: 21}, {maxAmount: -1}, {maxAmount: '5'}, {cities: []}, {cities: [...initial.cities, initial.cities[0]]},
    {cities: [...initial.cities, {id: 'E', grain: 1}]}, {cities: [...initial.cities, {id: 'B', grain: -1}]},
    {garrison: {...initial.garrison, morale: 101}}, {garrison: {...initial.garrison, deserted: 0.1}},
    {garrison: {...initial.garrison, troopCount: 2 ** 53}}, {garrison: null}, {secret: true},
    ...[{order: 'ok'}, {paid: 4}, {need: -1}, {remaining: '2'}, {dispatched: []}, {delivered: [0]},
      {dispatched: [1.2]}, {delivered: null}].map(change => ({week: 2, reports: [{...sent, ...change}]})),
  ]) {
    current = {...initial, ...patch} as ReliefView;
    await ui.refresh();
    expect(ui.unavailable.value).toBeTrue();
    expect(ui.view.value).toEqual(initial);
    ui.stage(null);
    expect(ui.draft.value).toBeUndefined();
  }
  for (const count of [3, 4]) {
    current = {...closed, closed: false, frozen: true, reports: reports.slice(0, count)};
    await ui.refresh();
    expect(ui.view.value).toEqual(current);
    expect(ui.review.value).toBeUndefined();
    ui.stage(null);
    expect(ui.draft.value).toBeUndefined();
  }
});

test('UI-LOOP-004: incomplete preflight or POST never opens another week', async () => {
  let current = initial;
  let posts = 0;
  const incomplete = {...second, reports: []};
  const ui = useRelief(async body => {
    if (body) {
      posts++;
      current = incomplete;
    }
    return current;
  });
  await ui.refresh();
  ui.stage(null);
  current = incomplete;
  await ui.submit();
  expect(posts).toBe(0);
  expect(ui.unavailable.value).toBeTrue();
  current = initial;
  await ui.refresh();
  await ui.submit();
  expect(posts).toBe(1);
  expect(ui.pending.value).toBeDefined();
  expect(ui.view.value).toEqual(initial);
  expect(ui.review.value).toBeUndefined();
  ui.stage(null);
  expect(ui.draft.value).toBeUndefined();
});

test('UI-PLY-001: teaching seat identity is validated and presented without inventing a character', () => {
  expect(reliefRoleLabel(initial.identity.role)).toBe('势力主');
  expect(reliefRoleLabel('governor')).toBe('太守');
  expect(reliefRoleLabel('minister')).toBe('重臣');
  expect(reliefRoleLabel('general')).toBe('部将');
});

test('UI-ARC-001: browser entry loads the map separately, no source or world archive is published', async () => {
  const files = await webAssets();
  const entry = await files.get('/app.js')!.text();
  expect(entry).toContain('本席身份');
  expect(entry).toContain('势力主');
  const map = [...files.keys()].find(key => key.startsWith('/assets/world-'));
  expect(map).toBeDefined();
  expect(entry).toContain(map!.slice(1));
  expect(files.get(map!)?.type).toStartWith('text/javascript');
  expect(await files.get(map!)!.text()).toContain('/landscape.svg');
  for (const [key, file] of files) {
    expect(key).not.toMatch(/\.(vue|ts|map|json)$/);
    expect(await file.text()).not.toMatch(/worldSeed|trial-01|RELIEF_UNAVAILABLE|RULESET_MISMATCH/);
  }
});
