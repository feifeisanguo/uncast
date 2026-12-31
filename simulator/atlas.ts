import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { compare } from '../engine/core/canonical.ts';
import { advanceBy, createWorld, project } from '../engine/core/kernel.ts';
import type { SeatView } from '../protocol/model.ts';
import { parseScript } from '../protocol/validate.ts';
import type { Replay, ReplayFrame, ReplayId, ReplayPreset } from '../web/atlas.ts';
import { digest } from './cli.ts';
import { labScript, parseLabArgs } from './lab.ts';
import { loadRuleset, parsePluginJson } from './loader.ts';

export function createReplayProjector(id: ReplayId) {
  // Number only cities already seen by this seat. Loss of access never renumbers another city.
  const aliases = new Map<string, string>();
  function alias(cityId: string) {
    if (id !== 'atlas') {
      if (!['A', 'B', 'C', 'D'].includes(cityId)) throw Error('UNEXPECTED_REPLAY_CITY');
      return cityId;
    }
    if (!aliases.has(cityId)) aliases.set(cityId, `城${String(aliases.size + 1).padStart(2, '0')}`);
    return aliases.get(cityId)!;
  }

  return (phase: ReplayFrame['phase'], { weekIndex, cities, units }: SeatView): ReplayFrame => {
    return {
      phase, week: weekIndex,
      cities: cities.toSorted((a, b) => compare(a.id, b.id)).map(city => ({
        id: alias(city.id), grain: city.grain, gold: city.gold, cityMorale: city.cityMorale,
        citySecurity: city.citySecurity, shortage: city.shortage,
        units: units.filter(unit => unit.cityId === city.id)
          .map(({ troopCount, morale, deserted }) => ({ troopCount, morale, deserted }))
          .sort((a, b) => a.troopCount - b.troopCount || a.morale - b.morale || a.deserted - b.deserted),
      })).sort((a, b) => compare(a.id, b.id)),
    };
  };
}

async function runReplay(root: string, id: ReplayId, preset: ReplayPreset): Promise<Replay> {
  const rules = await loadRuleset(root, preset, digest);
  const script = id === 'atlas'
    ? labScript(parseLabArgs(['--cities', '50', '--people', '1448', '--factions', '3', '--seed', 'uncast.atlas']))
    : parseScript(parsePluginJson(await readFile(join(root, 'scenarios', `${id}.json`), 'utf8')));
  const seat = id === 'atlas' ? 's0000' : 'commander';
  const frame = createReplayProjector(id);
  let world = createWorld(script, rules, digest);
  const frames = [frame('genesis', project(world, seat))];
  for (const steps of [12, 7, 7, 7, 6]) {
    world = advanceBy(world, steps, digest);
    const phase = steps === 6 ? 'month' : 'week';
    if (world.candidate || world.commits.length !== frames.length || world.commits.at(-1)?.kind !== phase)
      throw Error('INCOMPLETE_REPLAY');
    frames.push(frame(phase, project(world, seat)));
  }
  return { id, preset, frames };
}

// Exactly six lazy entries per listener. Share concurrent reads, but never cache a failure.
export function createReplayCatalog(root: string) {
  const catalog = new Map<string, () => Promise<Replay>>();
  for (const id of ['ford', 'reserve', 'atlas'] as const) {
    for (const preset of ['standard', 'heavy'] as const) {
      let cached: Promise<Replay> | undefined;
      catalog.set(`/api/replays/${id}/${preset}`, () => cached ??= runReplay(root, id, preset)
        .catch(error => { cached = undefined; throw error; }));
    }
  }
  return catalog;
}
