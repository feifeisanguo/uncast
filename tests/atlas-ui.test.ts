import { expect, test } from 'bun:test';
import { effectScope } from 'vue';
import type { Replay, ReplayCity, ReplayId, ReplayPreset } from '../web/atlas.ts';
import { useReplay, validReplay } from '../web/composables/replay.ts';

const city: ReplayCity = {id: 'C', grain: 9, gold: 0, shortage: false, cityMorale: 70, citySecurity: 70,
  units: [{troopCount: 100, morale: 70, deserted: 0}]};
function sample(preset: ReplayPreset): Replay {
  return {id: 'reserve', preset, frames: Array.from({length: 6}, (_, i) => ({
    week: Math.min(i, 4), phase: i === 0 ? 'genesis' : i === 5 ? 'month' : 'week',
    cities: i === 4 ? [] : [structuredClone(city)],
  }))};
}

test('UI-ARC-011: incomplete, mislabeled, cross-preset and overbroad replay frames are never mounted', () => {
  const valid = (input: unknown) => validReplay(input, 'reserve', 'standard');
  const ok = sample('standard');
  expect(valid(ok)).toBeTrue();
  expect(valid({...ok, id: 'ford'})).toBeFalse();
  expect(valid(sample('heavy'))).toBeFalse();
  expect(valid({...ok, frames: ok.frames.slice(0, 5)})).toBeFalse();
  expect(valid({...ok, frames: ok.frames.toReversed()})).toBeFalse();
  for (const cities of [[city, city], [{...city, grain: -1}], [{...city, units: [{}]}],
    [{...city, raw: {}}], [{...city, units: [{...city.units[0], ownerId:'secret'}]}]]) {
    expect(valid({...ok, frames: [{...ok.frames[0], cities}, ...ok.frames.slice(1)]})).toBeFalse();
  }
});

test('UI-INF-008: frame selection stays local, losing authority removes the old city and its values', async () => {
  let reads = 0;
  const scope = effectScope();
  const ui = scope.run(() => useReplay('reserve','standard', async (_id, preset) => {
    reads++;
    return sample(preset);
  }))!;
  try {
    await ui.open('standard');
    expect(ui.city.value?.id).toBe('C');
    expect(ui.stocks.value).toEqual([9, 9, 9, 9, undefined, 9]);
    ui.seek(4);
    expect(ui.city.value).toBeUndefined();
    expect(ui.selection.value).toBe('');
    ui.seek(5);
    expect(ui.frame.value?.phase).toBe('month');
    ui.seek(-1);
    ui.seek(6);
    expect(ui.step.value).toBe(5);
    expect(reads).toBe(1);
    await ui.open('heavy');
    expect(ui.step.value).toBe(5);
    expect(ui.preset.value).toBe('heavy');
  } finally { scope.stop(); }
});

test('UI-ARC-007: a slow old response cannot overwrite a new preset or a closed replay', async () => {
  const gate = Promise.withResolvers<unknown>();
  const scope = effectScope();
  const called: AbortSignal[] = [];
  const read = async (_id: ReplayId, preset: ReplayPreset, signal: AbortSignal) => {
    called.push(signal);
    return preset === 'standard' ? gate.promise : sample('heavy');
  };
  const ui = scope.run(() => useReplay('reserve','standard', read))!;
  const old = ui.open('standard');
  await ui.open('heavy');
  expect(called[0]!.aborted).toBeTrue();
  gate.resolve({});
  await old;
  expect(ui.preset.value).toBe('heavy');
  expect(ui.error.value).toBeFalse();
  expect(ui.frame.value?.phase).toBe('genesis');
  const last = ui.open('standard');
  scope.stop();
  await last;
  expect(called.at(-1)!.aborted).toBeTrue();
  expect(ui.frame.value).toBeUndefined();
});
