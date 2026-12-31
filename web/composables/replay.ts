import { computed, onScopeDispose, ref, shallowRef } from 'vue';
import type { Replay, ReplayId, ReplayPreset } from '../atlas.ts';

export const frameNames = ['开局', '第一周', '第二周', '第三周', '第四周', '月末封账'];
export const presetNames = { standard: '标准供给', heavy: '加重粮耗' };
export const scenarioNames = { ford: '渡口断粮', reserve: '九粮守城', atlas: '列城推演' };

function exact(value: unknown, fields: string[]): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every(key => Object.hasOwn(value, key));
}
function count(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
}
function score(n: unknown) { return count(n) && n <= 100; }

// Fail closed before mounting even a partial frame. Each frame has its own
// visible set; do not require late and early city rosters to be identical.
export function validReplay(value: unknown, id: ReplayId, preset: ReplayPreset): value is Replay {
  if (!exact(value, ['id','preset','frames']) || value.id !== id || value.preset !== preset ||
      !Array.isArray(value.frames) || value.frames.length !== 6) return false;
  for (const [i, frame] of value.frames.entries()) {
    if (!exact(frame, ['week','phase','cities']) || frame.week !== Math.min(i, 4) ||
        frame.phase !== (i === 0 ? 'genesis' : i === 5 ? 'month' : 'week') ||
        !Array.isArray(frame.cities) || frame.cities.length > 50) return false;
    const seen = new Set<string>();
    for (const city of frame.cities) {
      if (!exact(city, ['id','grain','gold','cityMorale','citySecurity','shortage','units']) ||
          typeof city.id !== 'string' || !city.id.trim() || city.id.length > 24 || seen.has(city.id) ||
          !count(city.grain) || !count(city.gold) || !score(city.cityMorale) || !score(city.citySecurity) ||
          typeof city.shortage !== 'boolean' || !Array.isArray(city.units)) return false;
      seen.add(city.id);
      for (const unit of city.units) {
        if (!exact(unit, ['troopCount','morale','deserted']) || !count(unit.troopCount) ||
            !count(unit.deserted) || !score(unit.morale)) return false;
      }
    }
  }
  return true;
}

async function load(id: ReplayId, preset: ReplayPreset, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(`/api/replays/${id}/${preset}`, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
    redirect: 'error', cache: 'no-store', credentials: 'omit',
  });
  if (!response.ok) throw Error('REPLAY_UNAVAILABLE');
  return response.json();
}

export function useReplay(id: ReplayId, initial: ReplayPreset, read = load) {
  const data = shallowRef<Replay>();
  const preset = ref(initial);
  const step = ref(0);
  const selection = ref('C');
  const loading = ref(false);
  const error = ref(false);
  const frame = computed(() => data.value?.frames[step.value]);
  const city = computed(() => frame.value?.cities.find(c => c.id === selection.value) ?? frame.value?.cities[0]);
  let request: AbortController | undefined;
  onScopeDispose(() => request?.abort());

  function seek(index: number) {
    if (!data.value || !Number.isInteger(index) || index < 0 || index >= frameNames.length) return;
    step.value = index;
    selection.value = city.value?.id ?? '';
  }

  async function open(next: ReplayPreset) {
    request?.abort();
    request = new AbortController();
    const { signal } = request;
    data.value = undefined;
    preset.value = next;
    error.value = false;
    loading.value = true;
    try {
      const result = await read(id, next, signal);
      if (signal.aborted) return;
      if (!validReplay(result, id, next)) throw Error('INVALID_REPLAY');
      data.value = result;
      seek(step.value);
    } catch {
      if (!signal.aborted) error.value = true;
    } finally {
      if (!signal.aborted) loading.value = false;
    }
  }
  // Never infer continuity from a row number; only the same visible alias links snapshots.
  const stocks = computed(() => data.value?.frames.map(f => f.cities.find(c => c.id === city.value?.id)?.grain) ?? []);
  return { frame, city, preset, selection, step, loading, error, open, seek, stocks };
}
