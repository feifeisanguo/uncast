import { afterAll, beforeAll, expect, test } from 'bun:test';
import { advance, createWorld, project } from '../engine/core/kernel.ts';
import { createReplayProjector } from '../simulator/atlas.ts';
import { digest } from '../simulator/cli.ts';
import { labScript, parseLabArgs } from '../simulator/lab.ts';
import { loadRuleset } from '../simulator/loader.ts';
import { startReliefServer } from '../simulator/relief-web.ts';
import type { Replay, ReplayId, ReplayPreset } from '../web/atlas.ts';
import type { ReliefView } from '../web/contract.ts';

let server: Awaited<ReturnType<typeof startReliefServer>>, base: string;
beforeAll(async () => {
  server = await startReliefServer(0, { maxSessions: 2 });
  base = `http://127.0.0.1:${server.port}`;
});
afterAll(async () => { await server?.stop(true); });

async function replay(id: ReplayId, preset: ReplayPreset, cookie?: string) {
  const response = await fetch(`${base}/api/replays/${id}/${preset}`, { headers: cookie ? { cookie } : {} });
  expect(response.status).toBe(200);
  expect(response.headers.has('set-cookie')).toBeFalse();
  expect(response.headers.get('cache-control')).toBe('no-store');
  const data = await response.json() as Replay;
  expect(Object.keys(data).sort()).toEqual(['frames', 'id', 'preset']);
  expect(data).toMatchObject({ id, preset });
  expect(data.frames.map(f => [f.phase, f.week])).toEqual([
    ['genesis', 0], ['week', 1], ['week', 2], ['week', 3], ['week', 4], ['month', 4],
  ]);
  for (const frame of data.frames) {
    expect(Object.keys(frame).sort()).toEqual(['cities', 'phase', 'week']);
    for (const city of frame.cities) {
      expect(Object.keys(city).sort()).toEqual(['cityMorale', 'citySecurity', 'gold', 'grain', 'id', 'shortage', 'units']);
      for (const unit of city.units) expect(Object.keys(unit).sort()).toEqual(['deserted', 'morale', 'troopCount']);
    }
  }
  expect(JSON.stringify(data)).not.toMatch(/trial-01|uncast\.atlas|commander|observer|garrison|[cuspf]\d{4}|world|seed|trace|hash|windowId/i);
  return data;
}

async function enter() {
  const response = await fetch(base + '/api/view');
  expect(response.status).toBe(200);
  const cookie = response.headers.get('set-cookie')!.split(';')[0]!;
  return { cookie, view: await response.json() as ReliefView };
}
const refresh = (cookie: string) => fetch(base + '/api/view', { headers: { cookie } });

test('menu and public replays do not bind, evict or refresh a teaching session', async () => {
  const a = await enter(), b = await enter();
  const menu = await fetch(base + '/');
  expect(menu.status).toBe(200);
  expect(menu.headers.has('set-cookie')).toBeFalse();
  await menu.text();
  const sample = await replay('ford', 'standard');
  expect(await (await refresh(b.cookie)).json()).toEqual(b.view);
  expect(await (await refresh(a.cookie)).json()).toEqual(a.view);
  await refresh(b.cookie);
  expect(await replay('ford', 'standard', a.cookie)).toEqual(sample);
  await enter();
  // A would still be alive if replay had touched its LRU position.
  expect((await refresh(a.cookie)).status).toBe(410);
  expect(await (await refresh(b.cookie)).json()).toEqual(b.view);
});

test('changing scenario and preset preserves the active teaching window, order and receipt', async () => {
  const { cookie, view } = await enter();
  const order = { id: crypto.randomUUID(), windowId: view.windowId, amount: 12 };
  const post = (path: string) => fetch(base + '/api/' + path, {
    method: 'POST', headers: { cookie, origin: base, 'content-type': 'application/json' }, body: JSON.stringify(order),
  });
  const active = await (await post('order')).json() as ReliefView;
  expect(active.week).toBe(2);
  await replay('reserve', 'heavy', cookie);
  await replay('atlas', 'standard', cookie);
  expect(await (await refresh(cookie)).json()).toEqual(active);
  expect(await (await post('receipt')).json()).toEqual({ view: active, receipt: active.reports[0], restarted: false });
});

test('only exact public GET paths pass the existing host and origin checks', async () => {
  const url = base + '/api/replays/';
  async function reject(path: string, status: number, init: RequestInit = {}) {
    const response = await fetch(url + path, init);
    expect(response.status).toBe(status);
    expect(response.headers.has('set-cookie')).toBeFalse();
    expect(await response.json()).toEqual({ error: status === 403 ? 'denied' : 'invalid' });
  }
  for (const path of ['', 'ford', 'Ford/standard', 'ford/standard/', 'ford//standard', 'ford%2Fstandard',
    'ford/standard?seatId=observer', 'atlas/heavy/s0001', 'atlas/heavy?seed=other', 'relief/standard',
    'reserve/reform', 'atlas/anchored', 'ford/constructor']) await reject(path, 404);
  await reject('ford/standard', 405, { method: 'POST', body: '{}' });
  await reject('atlas/heavy', 405, { method: 'PUT' });
  for (const headers of [{ host: `localhost:${server.port}` }, { origin: 'null' }, { 'sec-fetch-site': 'cross-site' },
    { 'x-forwarded-host': 'localhost' }]) await reject('ford/standard', 403, { headers });
});

test('PACK-002 / G36: only A–D, C garrison, empty versus hungry, and real preset substitution', async () => {
  for (const preset of ['standard', 'heavy'] as const) {
    const ford = await replay('ford', preset), reserve = await replay('reserve', preset);
    for (const frame of [...ford.frames, ...reserve.frames]) {
      expect(frame.cities.map(c => c.id)).toEqual(['A', 'B', 'C', 'D']);
      expect(frame.cities.map(c => c.units.length)).toEqual([0, 0, 1, 0]);
    }
    expect(ford.frames.map(f => f.cities[0]!.grain)).toEqual([20, 120, 220, 320, 420, 420]);
    expect(ford.frames.at(-1)!.cities[2]).toMatchObject({ grain: 0, cityMorale: 68,
      units: [{ troopCount: 96, morale: 46, deserted: 4 }] });
    const c = reserve.frames.map(f => f.cities[2]!);
    expect(c.map(row => row.grain)).toEqual(preset === 'standard' ? [9, 6, 3, 0, 0, 0] : [9, 5, 1, 0, 0, 0]);
    expect(c.map(row => row.shortage)).toEqual([false, false, false, preset === 'heavy', true, true]);
    expect(c.at(-1)!.units).toEqual([preset === 'standard'
      ? { troopCount: 100, morale: 64, deserted: 0 } : { troopCount: 96, morale: 58, deserted: 4 }]);
  }
});

test('VIEW-001: changing city scope keeps aliases stable and only joins visible same-city units, including ties', () => {
  const { cities, units } = labScript(parseLabArgs([])).genesis;
  const frame = createReplayProjector('atlas');
  const a = cities[0]!, b = cities[3]!, c = cities[6]!;
  const unit = units[6]!;
  const view = { seatId: 's0000', weekIndex: 0, remaining: 0, cities: [c, a],
    units: [units[3]!, unit, { ...unit, id: 'another' }] };
  const first = frame('genesis', view);
  const next = frame('week', { ...view, weekIndex: 1, cities: [b, c] });
  expect(first.cities.map(row => [row.id, row.units.length])).toEqual([['城01', 0], ['城02', 2]]);
  expect(first.cities[1]!.units[0]).toEqual(first.cities[1]!.units[1]);
  expect(next.cities.map(row => [row.id, row.units.length])).toEqual([['城02', 2], ['城03', 1]]);
  expect(next.cities[0]).toEqual(first.cities[1]!);
});

for (const preset of ['standard', 'heavy'] as const) {
  test(`VIEW-001: atlas/${preset} matches s0000 at each published boundary`, async () => {
    const { frames } = await replay('atlas', preset);
    expect(frames[0]!.cities).toHaveLength(17);
    const source = labScript(parseLabArgs(['--cities', '50', '--people', '1448', '--factions', '3', '--seed', 'uncast.atlas']));
    let world = createWorld(source, await loadRuleset('.', preset, digest), digest);
    const visible: string[] = [];
    // Walk individual phases rather than assuming the host's step sizes or final scope.
    for (const frame of frames) {
      if (frame.phase !== 'genesis') {
        do { world = advance(world, digest); } while (world.candidate);
        expect(world.commits.at(-1)!.kind).toBe(frame.phase);
      }
      const view = project(world, 's0000');
      for (const id of view.cities.map(city => city.id).sort()) if (!visible.includes(id)) visible.push(id);
      const ids = visible.filter(id => view.cities.some(c => c.id === id));
      expect(frame.cities).toHaveLength(ids.length);
      for (const [i, id] of ids.entries()) {
        const { grain, gold, cityMorale, citySecurity, shortage } = view.cities.find(c => c.id === id)!;
        const city = frame.cities[i]!;
        expect(city).toMatchObject({ id: `城${String(visible.indexOf(id) + 1).padStart(2, '0')}`,
          grain, gold, cityMorale, citySecurity, shortage });
        const units = view.units.filter(u => u.cityId === id).map(({ troopCount, morale, deserted }) => ({ troopCount, morale, deserted }));
        expect(city.units).toEqual(units.sort((a, b) => a.troopCount - b.troopCount || a.morale - b.morale || a.deserted - b.deserted));
      }
    }
  }, 20000);
}
