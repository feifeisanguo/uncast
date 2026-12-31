import { afterAll, beforeAll, expect, spyOn, test } from 'bun:test';
import * as kernel from '../engine/core/kernel.ts';
import { startReliefServer } from '../simulator/relief-web.ts';
import type { ReliefView } from '../web/contract.ts';
import type { MandateView } from '../web/mandate.ts';

let server: Awaited<ReturnType<typeof startReliefServer>>, base: string;
beforeAll(async () => {
  server = await startReliefServer(0, { maxSessions: 2 });
  base = `http://127.0.0.1:${server.port}`;
});
afterAll(async () => { await server?.stop(true); });

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const get = (path: string, cookie = '') => fetch(`${base}/api/${path}`, { headers: cookie ? { cookie } : {} });
function post(path: string, cookie: string, body: unknown) {
  return fetch(`${base}/api/${path}`, {
    method: 'POST', headers: { cookie, origin: base, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
}

async function read(response: Response, binding = false) {
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.has('set-cookie')).toBe(binding);
  return await response.json() as MandateView;
}
async function reject(response: Response, status: number, error: string) {
  expect(response.status).toBe(status);
  expect(response.headers.has('set-cookie')).toBeFalse();
  expect(await response.json()).toStrictEqual({ error });
}
function pending(windowId: string): MandateView {
  return {
    windowId, identity: { name: '刘辟', role: 'general', specialty: '农业', aspiration: '武术师范' },
    order: { issuer: '张角', target: '巨鹿' }, status: 'pending', actions: ['obey', 'petition', 'refuse'], result: null,
  };
}
async function enter(response?: Response) {
  response ??= await get('mandate/view');
  const view = await read(response, true);
  const [cookie, ...attributes] = response.headers.get('set-cookie')!.split('; ');
  expect(cookie!.split('=')[0]).toBe(`mandate_session_${server.port}`);
  expect(cookie!.split('=')[1]).toMatch(uuid);
  expect(attributes).toEqual(expect.arrayContaining(['Path=/api/mandate', 'HttpOnly', 'SameSite=Strict']));
  expect(view.windowId).toMatch(uuid);
  expect(view).toStrictEqual(pending(view.windowId));
  return { cookie: cookie!, view, windowId: view.windowId };
}
const refresh = (cookie: string) => get('mandate/view', cookie).then(response => read(response));
const answer = (cookie: string, windowId: string, choice: string) => post('mandate/answer', cookie, { windowId, choice });
const restart = (cookie: string, windowId: string) => post('mandate/restart', cookie, { windowId });

// ROLE-003/004/009: two actions less one answer; only obey grants the quiet 100-person garrison.
for (const result of [
  { choice: 'obey', remaining: 1, troops: 100 },
  { choice: 'petition', remaining: 1, troops: null },
  { choice: 'refuse', remaining: 1, troops: null },
] as const) test(`mandate: ${result.choice} has one immutable, officer-only receipt`, async () => {
  const { cookie, view, windowId } = await enter();
  expect(await refresh(cookie)).toStrictEqual(view);
  const expected: MandateView = { ...view, status: 'answered', actions: [], result };
  const send = () => answer(cookie, windowId, result.choice);
  const replies = await Promise.all([send(), send()]);
  for (const response of replies) expect(await read(response)).toStrictEqual(expected);
  for (const other of view.actions) {
    if (other !== result.choice) await reject(await answer(cookie, windowId, other), 409, 'WINDOW_CLOSED');
  }
  expect(await refresh(cookie)).toStrictEqual(expected);
});

test('mandate: only a confirmed restart advances an answered window, even on retry', async () => {
  const { cookie, view, windowId } = await enter();
  await reject(await restart(cookie, windowId), 409, 'WINDOW_CLOSED');
  expect(await refresh(cookie)).toStrictEqual(view);
  const first = await read(await answer(cookie, windowId, 'petition'));
  await reject(await post('mandate/new', cookie, {}), 403, 'denied');
  await reject(await post('mandate/restart', cookie, { windowId, choice: 'obey' }), 400, 'invalid');
  expect(await refresh(cookie)).toStrictEqual(first);
  const next = await read(await restart(cookie, windowId));
  expect(next.windowId).toMatch(uuid);
  expect(next.windowId).not.toBe(windowId);
  expect(next).toStrictEqual(pending(next.windowId));
  expect(await read(await restart(cookie, windowId))).toStrictEqual(next);
  await reject(await answer(cookie, windowId, 'petition'), 409, 'WINDOW_CLOSED');
  expect(await refresh(cookie)).toStrictEqual(next);
  const second = await read(await answer(cookie, next.windowId, 'obey'));
  expect(second.result).toStrictEqual({ choice: 'obey', remaining: 1, troops: 100 });
  expect(await read(await restart(cookie, windowId))).toStrictEqual(second);
  expect(await refresh(cookie)).toStrictEqual(second);
});

test('mandate: exact request shapes, no implicit defaults or extra fields, no write on rejection', async () => {
  const { cookie, view, windowId } = await enter();
  for (const body of [null, [], {}, { windowId }, { choice: 'obey' }, { windowId: null, choice: 'refuse' },
    { windowId, choice: 'pending' }, { windowId, choice: ['obey'] }, { windowId, choice: 'obey', remaining: 2 }]) {
    await reject(await post('mandate/answer', cookie, body), 400, 'invalid');
  }
  for (const body of [{}, { windowId: 1 }, { windowId, confirmed: true }]) {
    await reject(await post('mandate/restart', cookie, body), 400, 'invalid');
  }
  await reject(await post('mandate/new', cookie, { windowId }), 400, 'invalid');
  await reject(await post('mandate/new', cookie, {}), 403, 'denied');
  await reject(await post('mandate/view', cookie, {}), 405, 'invalid');
  for (const path of ['answer', 'restart', 'new']) await reject(await get(`mandate/${path}`, cookie), 405, 'invalid');
  expect(await refresh(cookie)).toStrictEqual(view);
});

test('mandate: eviction is terminal for reads and writes; only explicit new {} binds a fresh desk', async () => {
  const a = await enter(), b = await enter();
  await reject(await answer(b.cookie, a.windowId, 'obey'), 409, 'WINDOW_CLOSED');
  expect(await refresh(b.cookie)).toStrictEqual(b.view);
  await enter(); // capacity two: evict A without sleeping or changing the clock
  await reject(await get('mandate/view', a.cookie), 410, 'SESSION_EXPIRED');
  await reject(await answer(a.cookie, a.windowId, 'obey'), 410, 'SESSION_EXPIRED');
  await reject(await restart(a.cookie, a.windowId), 410, 'SESSION_EXPIRED');
  await reject(await post('mandate/new', a.cookie, { choice: 'obey' }), 400, 'invalid');
  expect(await refresh(b.cookie)).toStrictEqual(b.view);
  const fresh = await enter(await post('mandate/new', a.cookie, {}));
  expect(fresh.cookie).not.toBe(a.cookie);
  expect(fresh.windowId).not.toBe(a.windowId);
  await reject(await answer(fresh.cookie, a.windowId, 'obey'), 409, 'WINDOW_CLOSED');
  expect(await refresh(fresh.cookie)).toStrictEqual(fresh.view);
  expect(await refresh(b.cookie)).toStrictEqual(b.view);
});

test('VIEW-001: missing publication freezes the desk without fabricating a result or offering a retry', async () => {
  const { cookie, view, windowId } = await enter();
  const projection = spyOn(kernel, 'projectEvents').mockReturnValue([]);
  try {
    await reject(await answer(cookie, windowId, 'obey'), 500, 'INTERNAL_ERROR');
  } finally { projection.mockRestore(); }
  const frozen: MandateView = { ...view, status: 'frozen', actions: [] };
  expect(await refresh(cookie)).toStrictEqual(frozen);
  await reject(await answer(cookie, windowId, 'obey'), 409, 'WINDOW_CLOSED');
  await reject(await answer(cookie, windowId, 'refuse'), 409, 'WINDOW_CLOSED');
  await reject(await restart(cookie, windowId), 409, 'WINDOW_CLOSED');
  await reject(await post('mandate/new', cookie, {}), 403, 'denied');
  expect(await refresh(cookie)).toStrictEqual(frozen);
});

test('mandate, relief and read-only replays preserve independent progress and receipts across transitions', async () => {
  const opening = await get('view');
  const relief = opening.headers.get('set-cookie')!.split(';')[0]!;
  expect(relief.startsWith(`relief_session_${server.port}=`)).toBeTrue();
  const initial = await opening.json() as ReliefView;
  const order = { id: crypto.randomUUID(), windowId: initial.windowId, amount: 12 };
  const active = await (await post('order', relief, order)).json() as ReliefView;
  expect(active.week).toBe(2);
  const replay = async () => {
    const response = await get('replays/ford/standard', relief);
    expect(response.status).toBe(200);
    expect(response.headers.has('set-cookie')).toBeFalse();
    return response.json();
  };
  const sample = await replay();
  const { cookie, view, windowId } = await enter(await get('mandate/view', relief));
  const both = `${relief}; ${cookie}`;
  await reject(await answer(both, active.windowId, 'obey'), 409, 'WINDOW_CLOSED');
  expect(await refresh(both)).toStrictEqual(view);
  const answered = await read(await answer(both, windowId, 'refuse'));
  expect(answered.result).toStrictEqual({ choice: 'refuse', remaining: 1, troops: null });
  expect(await (await get('view', relief)).json()).toStrictEqual(active);
  expect(await replay()).toStrictEqual(sample);
  expect(await refresh(both)).toStrictEqual(answered);
  const next = await read(await restart(both, windowId));
  expect(next).toStrictEqual(pending(next.windowId));
  expect(await (await post('receipt', relief, order)).json()).toStrictEqual({
    view: active, receipt: active.reports[0], restarted: false,
  });
  const weekThree = await post('order', relief, { ...order, id: crypto.randomUUID(), windowId: active.windowId });
  expect(await weekThree.json()).toMatchObject({ week: 3 });
  expect(await refresh(both)).toStrictEqual(next);
});
