import { expect, test } from 'bun:test';
import { join } from 'node:path';
import type { CommonsOptions, Dynasty } from '../simulator/commons.ts';
import { createLanApp, parseLanArgs } from '../simulator/lan.ts';
import { startReliefServer } from '../simulator/relief-web.ts';
import type { CampaignResponse, Front, Gazette, PickOrder } from '../web/campaign.ts';

const atlas: Gazette = {
  title: '试局', year: 184, month: 1, roads: [], cities: [],
  factions: ['a', 'b', 'c', 'guard'].map(id => ({
    id, name: id, leader: id, capital: id, brief: '', color: '', ...(id === 'guard' ? { playable: false } : {}),
  })),
};
const create = { op: 'create', seat: 'b', name: '乙', multiplayer: true };
const joinRoom = (code: string, seat = 'a') => ({ op: 'join', code, seat, name: '甲' });
const view = { op: 'view' }, start = { op: 'start' }, catalog = { op: 'catalog' };
const lock = { op: 'lock', window: 'w1', orders: [{ id: 'send', amount: 2 }] };

function fixture() {
  const starts: [string[], boolean, number][] = [], views: [string, number][] = [];
  const locks: [string, PickOrder[], number][] = [], roots: string[] = [];
  const load = async (root: string): Promise<Dynasty> => {
    roots.push(root);
    return { atlas, start(seats, multi, now) {
      starts.push([seats, multi, now]);
      const locked = new Set<string>();
      function front(seat: string): Front {
        return { week: 1, seq: 1, window: 'w1', phase: 'week', locked: locked.has(seat), seconds: 12, limit: 30,
          prompt: seat, cities: [], units: [], choices: [], reports: [], objective: '', outcome: '' };
      }
      return {
        view(seat, time) { views.push([seat, time]); return front(seat); },
        lock(seat, window, orders, time) {
          if (window !== 'w1') throw Error('WINDOW_CLOSED');
          if (orders.some(order => order.id !== 'send')) throw Error('INVALID_ORDER');
          if (locked.has(seat)) throw Error('hidden: private state');
          locks.push([seat, orders, time]);
          locked.add(seat);
          return front(seat);
        },
      };
    } };
  };
  return { starts, views, locks, roots, load };
}

async function listen(commons: CommonsOptions) {
  const server = await startReliefServer(0, { commons, maxSessions: 1 });
  const origin = `http://127.0.0.1:${server.port}`;
  function send(body: unknown, cookie = '', extra: Record<string, string> = {}) {
    return fetch(origin + '/api/campaign', { method: 'POST', headers: { origin, cookie, 'content-type': 'application/json', ...extra },
      body: typeof body === 'string' ? body : JSON.stringify(body) });
  }
  return { send, origin, [Symbol.asyncDispose]: async () => { await server.stop(true); } };
}
async function ok(response: Response, fresh = false) {
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.has('set-cookie')).toBe(fresh);
  return await response.json() as CampaignResponse;
}
async function bind(response: Response) {
  const { table } = await ok(response, true), set = response.headers.get('set-cookie')!;
  expect(set).toMatch(/^campaign_session_\d+=[a-f0-9-]{36}; Path=\/api\/campaign; HttpOnly; SameSite=Strict$/);
  const cookie = set.split(';')[0]!;
  expect(JSON.stringify(table)).not.toContain(cookie.split('=')[1]!);
  return { cookie, table: table! };
}
async function reject(response: Response, status: number) {
  expect(response.status).toBe(status);
  expect(response.headers.has('set-cookie')).toBeFalse();
  expect(await response.json()).toEqual({ error: expect.stringMatching(/^[\p{Script=Han}，。]+$/u) });
}

test('NET-001 / VIEW-001: two HTTP clients, occupied seats, host lock, reconnect and simultaneous orders', async () => {
  const f = fixture();
  let time = 500;
  await using app = await listen({ load: f.load, clock: () => time });
  const { send } = app;
  expect(f.roots).toEqual([]);
  const [info, opening] = await Promise.all([send(catalog), send(create)]);
  expect(await ok(info)).toEqual({ atlas });
  expect(f.roots).toEqual([join(import.meta.dir, '..')]);
  const host = await bind(opening), code = host.table.code, peek = { op: 'peek', code };
  expect(code).toMatch(/^[0-9A-F]{32}$/);
  expect(host.table).toMatchObject({ game: null, seat: 'b', host: true, multiplayer: true, players: [{ seat: 'b', name: '乙' }] });
  expect(await ok(await send(peek))).toEqual({ seats: ['b'] });
  await reject(await send(joinRoom(code, 'guard')), 400);
  await reject(await send(joinRoom(code, 'b')), 409);
  await reject(await send(joinRoom(code), host.cookie), 409);
  await reject(await send(lock, host.cookie), 409);
  const race = await Promise.all([send(joinRoom(code)), send(joinRoom(code))]);
  expect(race.map(r => r.status).sort()).toEqual([200, 409]);
  await reject(race.find(r => !r.ok)!, 409);
  const guest = await bind(race.find(r => r.ok)!);
  expect(guest.cookie).not.toBe(host.cookie);
  expect(guest.table).toMatchObject({ game: null, seat: 'a', host: false, code });
  expect(guest.table.players).toEqual([{ seat: 'b', name: '乙' }, { seat: 'a', name: '甲' }]);
  expect(await ok(await send(peek))).toEqual({ seats: ['b', 'a'] });
  await reject(await send(start, guest.cookie), 403);
  await reject(await send(view), 403);
  await reject(await send({ ...view, seat: 'b', code }, guest.cookie), 400);
  expect(f.starts).toEqual([]);
  expect((await ok(await send(start, host.cookie))).table?.game?.prompt).toBe('b');
  await reject(await send(start, host.cookie), 409);
  await reject(await send(joinRoom(code, 'c')), 404);
  expect(f.starts).toEqual([[['a', 'b'], true, 500]]);
  time = 300;
  const current = (await ok(await send(view, guest.cookie))).table!;
  expect(current.game).toMatchObject({ prompt: 'a', locked: false });
  expect(f.views).toEqual([['b', 500], ['a', 500]]);
  await reject(await send({ ...lock, window: 'old' }, guest.cookie), 409);
  await reject(await send({ ...lock, orders: [{ id: 'invalid' }] }, guest.cookie), 409);
  expect(f.locks).toEqual([]);
  time = 600;
  const [a, b] = await Promise.all([send(lock, guest.cookie), send({ ...lock, orders: [] }, host.cookie)]);
  expect((await ok(a)).table?.game).toMatchObject({ prompt: 'a', locked: true });
  expect((await ok(b)).table?.game).toMatchObject({ prompt: 'b', locked: true });
  expect(f.locks.sort(([l], [r]) => l < r ? -1 : 1)).toEqual([['a', lock.orders, 600], ['b', [], 600]]);
  expect(f.views).toHaveLength(2);
  await reject(await send(lock, guest.cookie), 500);
  expect(f.locks).toHaveLength(2);
  expect((await ok(await send(view, guest.cookie))).table).toEqual({ ...current, game: { ...current.game!, locked: true } });
});

test('WORLD-001: solo starts immediately; listener and teaching cookies are independent', async () => {
  const f = fixture();
  await using app = await listen({ load: f.load, clock: () => 42 });
  await using other = await listen({ load: f.load });
  const old = await fetch(app.origin + '/api/view'), teaching = old.headers.get('set-cookie')!.split(';')[0]!;
  const before = await old.json();
  await reject(await app.send(view, teaching), 403);
  const solo = await bind(await app.send({ ...create, multiplayer: false }, teaching));
  expect(solo.table.game?.prompt).toBe('b');
  expect(f.starts).toEqual([[['b'], false, 42]]);
  await reject(await app.send({ op: 'peek', code: solo.table.code }), 404);
  await reject(await app.send(joinRoom(solo.table.code)), 404);
  await reject(await other.send(view, solo.cookie), 403);
  const fresh = await bind(await other.send(create));
  expect(fresh.table.code).not.toBe(solo.table.code);
  expect(fresh.cookie.split('=')[0]).not.toBe(solo.cookie.split('=')[0]);
  const jar = `${teaching}; ${fresh.cookie}; ${solo.cookie}`;
  expect((await ok(await app.send(view, jar))).table).toEqual(solo.table);
  expect(await (await fetch(app.origin + '/api/view', { headers: { cookie: jar } })).json()).toEqual(before);
  const next = await bind(await app.send(create, solo.cookie));
  expect(next.cookie).not.toBe(solo.cookie);
  await reject(await app.send(view, solo.cookie), 403);
});

test('INTENT-001: rejected forms, authorities, cookies and batches do not call the game or consume capacity', async () => {
  const f = fixture();
  await using app = await listen({ load: f.load, maxRooms: 1 });
  const { send, origin } = app;
  await reject(await fetch(origin + '/api/campaign'), 405);
  await reject(await fetch(origin + '/api/campaign', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(create) }), 403);
  for (const extra of [{ origin: 'null' }, { origin: origin + '1' }, { 'sec-fetch-site': 'cross-site' }, { 'x-forwarded-host': 'localhost' }] as Record<string, string>[])
    await reject(await send(create, '', extra), 403);
  await reject(await send(create, '', { 'content-type': 'text/plain' }), 400);
  for (const body of ['{', [], {}, { ...create, name: ' ' }, { ...create, name: '甲\n乙' }, { ...create, name: '长'.repeat(21) },
    { ...create, seat: 'guard' }, { ...create, seat: 'unknown' }, { ...create, multiplayer: 1 }, { ...create, host: true },
    JSON.stringify(create).replace('{', '{"seat":"a",')]) await reject(await send(body), 400);
  const solo = JSON.stringify({ ...create, multiplayer: false });
  const full = solo + ' '.repeat(4096 - Buffer.byteLength(solo));
  await reject(await send(full + ' '), 400);
  const { cookie, table } = await bind(await send(full));
  await reject(await send(lock, `${cookie}; ${cookie}`), 403);
  await reject(await send(lock, cookie.split('=')[0] + '=' + crypto.randomUUID()), 403);
  for (const body of [{ ...lock, seat: 'a' }, { ...lock, window: '' }, { ...lock, window: 'x'.repeat(129) },
    ...[null, [null], [{}], [{ id: 'x', seat: 'a' }], [{ id: 'x', amount: null }], [{ id: 'x', amount: -1 }],
      [lock.orders[0], lock.orders[0]], Array.from({ length: 33 }, (_, i) => ({ id: String(i) }))].map(orders => ({ ...lock, orders })),
    JSON.stringify(lock).replace(':2', ':2.000000000000001')]) await reject(await send(body, cookie), 400);
  expect(f.views).toHaveLength(1);
  expect(f.locks).toEqual([]);
  expect((await ok(await send(view, cookie))).table).toEqual(table);
});

test('idle cleanup: no live eviction or extension by peek, failure or foreign requests', async () => {
  let time = 0;
  await using app = await listen({ clock: () => time, load: fixture().load, maxRooms: 1, ttl: 100 });
  const { send } = app, first = await bind(await send(create));
  time = 99;
  await reject(await send(create), 503);
  await reject(await send(lock, first.cookie), 409);
  expect(await ok(await send({ op: 'peek', code: first.table.code }))).toEqual({ seats: ['b'] });
  time = 100;
  const second = await bind(await send(create));
  expect(second.table.code).not.toBe(first.table.code);
  await reject(await send(view, first.cookie), 403);
  await reject(await send(joinRoom(first.table.code)), 404);
});

test('loader and start failures are opaque, retryable and isolated from dev and the lobby', async () => {
  const f = fixture();
  let ready = false, fail = true;
  await using app = await listen({ load: async root => {
    if (!ready) throw Error('server path and seed');
    const d = await f.load(root);
    return { atlas, start(...args) {
      if (fail) throw Error('server path and seed');
      return d.start(...args);
    } };
  }, maxRooms: 1 });
  await reject(await app.send(create), 500);
  expect((await fetch(app.origin + '/api/view')).status).toBe(200);
  ready = true;
  await reject(await app.send({ ...create, multiplayer: false }), 500);
  const host = await bind(await app.send(create));
  await reject(await app.send(start, host.cookie), 500);
  expect((await ok(await app.send(view, host.cookie))).table).toEqual(host.table);
  await bind(await app.send(joinRoom(host.table.code)));
  fail = false;
  expect((await ok(await app.send(start, host.cookie))).table?.game?.prompt).toBe('b');
});

test('LAN CLI requires a single explicit private IPv4, never wildcard, DNS, loopback or public', () => {
  for (const host of ['10.0.0.1', '172.16.0.3', '172.31.255.2', '192.168.0.4'])
    expect(parseLanArgs(['--host', host, '--port', '5180'])).toEqual({ host, port: 5180 });
  for (const host of ['0.0.0.0', 'localhost', '127.0.0.1', '::', '::ffff:192.168.0.2', '8.8.8.8', '172.15.0.1', '172.32.0.1', '10.0.0.256', '010.0.0.1'])
    expect(() => parseLanArgs(['--host', host])).toThrow();
  const host = ['--host', '10.0.0.1'];
  for (const args of [[], ['--port', '5180'], [...host, ...host], [...host, '--other'], [...host, '--port', '1', '--port', '2'],
    ...['0', '65536', '1.5', '5e3'].map(port => [...host, '--port', port])]) expect(() => parseLanArgs(args)).toThrow();
});

test('LAN router in memory: same-origin campaign and build allowlist only; no listener or dev cache mutation', async () => {
  const ip = '192.168.0.10', host = `${ip}:5180`, origin = `http://${host}`, remote = '192.168.0.11';
  const f = fixture(), handle = await createLanApp(ip, 5180, { load: f.load });
  const get = (path: string, from: string | null = remote) => handle(new Request(origin + path, { headers: { host } }), from);
  function post(data: unknown, extra: Record<string, string> = {}) {
    const body = JSON.stringify(data);
    return handle(new Request(origin + '/api/campaign', { method: 'POST', body, headers: { host, origin,
      'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)), ...extra } }), remote);
  }
  const meta = '<meta name="campaign-only" content="true">', home = await get('/');
  expect((await home.text()).split(meta)).toHaveLength(2);
  expect(home.headers.get('content-security-policy')).toContain("connect-src 'self'");
  for (const path of ['/app.js', '/style.css', '/landscape.svg']) expect((await get(path)).status).toBe(200);
  for (const path of ['/room', '/api/view', '/api/mandate/view', '/api/replays/ford/standard', '/api/campaign?seat=b', '/web/App.vue',
    '/app.ts', '/app.js.map', '/simulator/dynasty.ts', '/scenarios/campaign.json', '/package.json']) await reject(await get(path), 404);
  for (const from of [null, '8.8.8.8', '::1']) await reject(await get('/', from), 403);
  await reject(await post(create, { host: 'localhost:5180' }), 403);
  await reject(await post(create, { origin: 'http://127.0.0.1:5180' }), 403);
  await reject(await post(create, { forwarded: 'for=localhost' }), 403);
  expect(f.roots).toEqual([]);
  const a = await bind(await post(create)), b = await bind(await post(joinRoom(a.table.code)));
  await ok(await post(start, { cookie: a.cookie }));
  expect((await ok(await post(view, { cookie: b.cookie }))).table?.game?.prompt).toBe('a');
  await using dev = await listen({ load: f.load });
  expect(await (await fetch(dev.origin + '/')).text()).not.toContain(meta);
});
