import {expect, spyOn, test} from 'bun:test';
import type {ReliefView} from '../web/contract.ts';
import {Rejection, rejectionMessage, useRelief} from '../web/composables/useRelief.ts';

const initial: ReliefView = {
  identity: {role: 'ruler'},
  duty: {kind: 'supply', from: 'A', to: 'C', actions: ['sendGrain', 'maintain']},
  windowId: crypto.randomUUID(), week: 1, closed: false, frozen: false, maxAmount: 20,
  cities: [{id: 'A', grain: 20}, {id: 'C', grain: 0}],
  garrison: {troopCount: 100, morale: 70, deserted: 0}, reports: [],
};

test('UI-CMD-008: HTTP recovery posts the exact body and only explicit confirmation posts empty JSON', async () => {
  const receipt = {week: 1, order: 'maintain' as const, dispatched: [], delivered: [], need: 3, paid: 0, remaining: null};
  const view = {...initial, windowId: crypto.randomUUID(), week: 2, reports: [receipt]};
  const network = spyOn(globalThis, 'fetch');
  try {
    network.mockResolvedValueOnce(Response.json(initial))
      .mockResolvedValueOnce(Response.json(initial))
      .mockRejectedValueOnce(Error('lost'))
      .mockResolvedValueOnce(Response.json(view))
      .mockResolvedValueOnce(Response.json({view, receipt, restarted: false}))
      .mockResolvedValueOnce(Response.json({error: 'SESSION_EXPIRED'}, {status: 410}))
      .mockResolvedValueOnce(Response.json({...initial, windowId: crypto.randomUUID()}));
    const ui = useRelief(undefined, undefined, undefined, tab());
    await ui.refresh();
    ui.stage(null);
    const raw = JSON.stringify(ui.draft.value);
    await ui.submit();
    expect(ui.pending.value).toBeUndefined();
    expect(ui.view.value).toEqual(view);
    await ui.refresh();
    expect(ui.expired.value).toBeTrue();
    expect(network).toHaveBeenCalledTimes(6);
    await ui.startFresh();
    expect(network.mock.calls.map(([url]) => url)).toEqual([
      '/api/view', '/api/view', '/api/order', '/api/view', '/api/receipt', '/api/view', '/api/new',
    ]);
    for (const index of [2, 4, 6]) {
      expect(network.mock.calls[index]?.[1]).toMatchObject({
        method: 'POST', headers: {'Content-Type': 'application/json'}, body: index === 6 ? '{}' : raw,
      });
    }
  } finally {
    network.mockRestore();
  }
});

function tab() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  };
}

test('UI-CMD-008: reload stores only pending input, never posts automatically or exposes it in another window', async () => {
  const storage = tab();
  let current = initial;
  let posts = 0;
  const load = () => useRelief(async body => {
    if (!body) return current;
    posts++;
    throw Error('lost');
  }, async () => { throw Error('offline'); }, undefined, storage);
  const ui = load();
  await ui.refresh();
  ui.editing.value = true;
  ui.stage(12);
  const body = ui.draft.value!;
  expect(storage.data.size).toBe(0);
  await ui.submit();
  expect([...storage.data.values()].map(s => JSON.parse(s))).toEqual([{week: 1, body, blocked: false}]);
  const same = load();
  await same.refresh();
  expect(same.review.value?.body).toEqual(body);
  current = {...initial, windowId: crypto.randomUUID()};
  const other = load();
  await other.refresh();
  expect(other.pending.value).toBeUndefined();
  expect(other.unavailable.value).toBeTrue();
  other.stage(null);
  expect(other.review.value).toBeUndefined();
  const report = {week: 1, order: 'sent' as const, dispatched: [12], delivered: [], need: 3, paid: 0, remaining: 2};
  current = {...initial, windowId: crypto.randomUUID(), week: 2, reports: [report]};
  const checked = useRelief(async () => current, async original => {
    expect(original).toEqual(body);
    return {view: current, receipt: report, restarted: false};
  }, undefined, storage);
  await checked.refresh();
  expect(checked.unavailable.value).toBeFalse();
  expect(storage.data.size).toBe(0);
  expect(posts).toBe(1);
});

test('UI-CMD-008: a withdrawn action never unlocks a pending POST on refresh or reload', async () => {
  const storage = tab();
  let current = initial;
  let posts = 0;
  const load = () => useRelief(async body => {
    if (!body) return current;
    posts++;
    throw Error('lost');
  }, async () => ({view: current, receipt: null, restarted: false}), undefined, storage);
  const ui = load();
  await ui.refresh();
  ui.editing.value = true;
  ui.stage(12);
  const original = ui.draft.value!;
  await ui.submit();
  expect(ui.review.value?.body).toEqual(original);
  current = {...initial, duty: {...initial.duty, actions: ['maintain']}};
  const restored = load();
  await restored.refresh();
  expect(restored.pending.value).toBeUndefined();
  expect(restored.unavailable.value).toBeTrue();
  expect([...storage.data.values()].map(s => JSON.parse(s))).toEqual([{week: 1, body: original, blocked: true}]);
  await ui.submit();
  expect(ui.pending.value?.blocked).toBeTrue();
  current = initial;
  for (const desk of [ui, restored, load()]) {
    await desk.refresh();
    desk.stage(null);
    expect(desk.review.value).toBeUndefined();
    await desk.submit();
  }
  expect(posts).toBe(1);
});

test('UI-INT-006: expiry waits for confirmation, rejects malformed fresh responses and clears pending on success', async () => {
  const storage = tab();
  let expired = false;
  let opens = 0;
  const ui = useRelief(async body => {
    if (expired) throw new Rejection('SESSION_EXPIRED', 410);
    if (body) throw Error('offline');
    return initial;
  }, undefined, async () => ++opens === 1 ? {...initial, week: 2} : {...initial, windowId: crypto.randomUUID()}, storage);
  await ui.refresh();
  await ui.startFresh();
  ui.stage(null);
  await ui.submit();
  expired = true;
  await ui.refresh();
  expect(ui.expired.value).toBeTrue();
  expect(ui.busy.value).toBeFalse();
  expect(ui.notice.value).toContain('失效');
  expect(ui.notice.value).not.toContain('正在');
  expect(ui.view.value).toBeUndefined();
  expect(ui.review.value).toBeUndefined();
  expect(opens).toBe(0);
  await ui.startFresh();
  expect(ui.expired.value).toBeTrue();
  expect(storage.data.size).toBe(1);
  await Promise.all([ui.startFresh(), ui.startFresh()]);
  await ui.startFresh();
  expect(opens).toBe(2);
  expect(ui.expired.value).toBeFalse();
  expect(ui.unavailable.value).toBeFalse();
  expect(storage.data.size).toBe(0);
  expect(ui.pending.value).toBeUndefined();
  expect(ui.draft.value).toBeUndefined();
  expect(ui.view.value?.week).toBe(1);
});

test('UI-CMD-003: same-window editing survives recheck; offline and denied are never writable', async () => {
  let fault: Error | undefined;
  const ui = useRelief(async () => {
    if (fault) throw fault;
    return initial;
  });
  await ui.refresh();
  ui.editing.value = true;
  await ui.refresh();
  expect(ui.editing.value).toBeTrue();
  fault = Error('offline');
  await ui.refresh();
  ui.stage(12);
  expect(ui.draft.value).toBeUndefined();
  expect(ui.view.value).toEqual(initial);
  fault = new Rejection('denied', 403);
  await ui.refresh();
  expect(ui.editing.value).toBeFalse();
  expect(ui.expired.value).toBeFalse();
  expect(ui.view.value).toBeUndefined();
  expect(ui.unavailable.value).toBeTrue();
});

test('UI-INT-005: rejection messages give an action without exposing raw codes', () => {
  for (const [code, cause] of Object.entries({
    invalid: '格式', INVALID_AMOUNT: '数量', denied: '授权', ID_CONFLICT: '冲突',
    WINDOW_CLOSED: '关闭', ORDER_FROZEN: '锁定', INTERNAL_ERROR: '内部', UNKNOWN: '原因不明',
  })) {
    const text = rejectionMessage(code);
    expect(text).toContain(cause);
    expect(text).toContain('请');
    expect(text).not.toContain(code);
  }
});

test('UI-CMD-008: disconnected or changed window never releases an unanswered order', async () => {
  let current: ReliefView | undefined = initial;
  let posts = 0;
  const ui = useRelief(async body => {
    if (body) {
      posts++;
      current = undefined;
    }
    if (!current) throw Error('lost');
    return current;
  });
  await ui.refresh();
  ui.editing.value = true;
  ui.stage(12);
  const original = ui.draft.value!;
  await ui.submit();
  expect(ui.unavailable.value).toBe(true);
  expect(ui.review.value).toBeUndefined();
  expect(ui.view.value).toEqual(initial);
  await ui.submit();
  current = {...initial, week: 2, windowId: crypto.randomUUID(), reports: [
    {week: 1, order: 'sent', dispatched: [12], delivered: [], need: 3, paid: 0, remaining: 2},
  ]};
  await ui.refresh();
  await ui.refresh();
  expect(ui.pending.value?.body).toBe(original);
  expect(ui.pending.value?.blocked).toBe(true);
  expect(ui.feedback.value).toContain('结果未知');
  expect(ui.review.value).toBeUndefined();
  ui.stage(null);
  await ui.submit();
  expect(ui.draft.value).toBeUndefined();
  expect(posts).toBe(1);
});

test('UI-INT-006: conflicts and frozen inputs remain read-only after recheck', async () => {
  for (const code of ['ID_CONFLICT', 'ORDER_FROZEN', 'WINDOW_CLOSED', 'INTERNAL_ERROR']) {
    let posts = 0;
    const ui = useRelief(async body => {
      if (body) {
        posts++;
        throw new Rejection(code, code === 'INTERNAL_ERROR' ? 500 : 409);
      }
      return posts && code === 'INTERNAL_ERROR' ? {...initial, frozen: true, maxAmount: 0, duty: {...initial.duty, actions: []}} : initial;
    });
    await ui.refresh();
    ui.stage(null);
    const original = ui.draft.value!;
    await ui.submit();
    expect(ui.feedback.value).toContain(rejectionMessage(code));
    expect(ui.notice.value).not.toContain(code);
    await ui.refresh();
    ui.stage(null);
    await ui.submit();
    expect(ui.pending.value?.body).toBe(original);
    expect(ui.review.value).toBeUndefined();
    expect(posts).toBe(1);
  }
});

test('UI-INT-004/007: preflight, POST and refusal are distinct; no optimistic stock or report', async () => {
  const post = Promise.withResolvers<ReliefView>();
  const ui = useRelief(async body => body ? post.promise : initial);
  await ui.refresh();
  ui.editing.value = true;
  for (const amount of [0, -1, 21, 1.5, NaN]) ui.stage(amount);
  expect(ui.draft.value).toBeUndefined();
  ui.stage(12);
  const submit = ui.submit();
  expect(ui.feedback.value).toContain('复核中');
  await Promise.resolve();
  expect(ui.feedback.value).toContain('提交中');
  expect(ui.view.value).toEqual(initial);
  post.reject(new Rejection('INVALID_AMOUNT', 400));
  await submit;
  expect(ui.feedback.value).toContain('数量未获准');
  expect(ui.notice.value).not.toContain('已发布');
  expect(ui.view.value).toEqual(initial);
  expect(ui.busy.value).toBe(false);
  expect(ui.pending.value).toBeUndefined();
});
