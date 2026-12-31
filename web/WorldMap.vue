<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { labelLevel, layoutCities, type MapCity, type MapMode } from './map/layout.ts';
import {
  cameraKey, cellArea, clampCamera, dragCamera, home, includeArea, markerArea, moveCamera, scaleOf, scales, sheetPoint,
  type Box, type Camera, type CameraAction, type Point, type Viewport,
} from './map/camera.ts';
import type { MarkerBox, WorldLayer } from './map/world.ts';

const props = defineProps<{ cities: MapCity[]; selected: string; mode?: MapMode }>();
const emit = defineEmits<{ select: [id: string] }>();

const size = ref({ width: 0, height: 0 });
const layout = computed(() => layoutCities(props.cities, size.value, props.mode));
const teaching = computed(() => layout.value.teaching);
const visible = computed(() => layout.value.markers);
const filter = ref('');
const searchable = computed(() => visible.value.length > 4);
const roster = computed(() => {
  const query = filter.value.trim().toLowerCase();
  return searchable.value && query ? visible.value.filter(city => city.name.toLowerCase().includes(query)) : visible.value;
});
const hovered = ref<string>();
const focused = ref<string>();
const current = computed(() => visible.value.find(city => city.id === props.selected));
const preview = computed(() => visible.value.find(city => city.id === (focused.value ?? hovered.value)));
const search = ref<HTMLInputElement>();
const terrain = ref<HTMLDivElement>();
const sheet = ref<HTMLDivElement>();
const canvas = ref<HTMLCanvasElement>();
const renderer = ref<'loading' | 'pixi-webgl' | 'fallback'>('loading');
let layer: WorldLayer | undefined;
const graphics = new AbortController();
const lifetime = new AbortController();

const camera = ref(home);
const scale = computed(() => scaleOf(camera.value));
const markers = computed(() => visible.value.map(city => {
  const { box } = city;
  return {
    ...city,
    level: box && labelLevel(box, scale.value, city.detail, city.id === props.selected || city.id === preview.value?.id),
    style: box && {
      left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px`,
      fontSize: `${13 / scale.value}px`,
    },
  };
}));
const transform = computed(() => {
  const c = camera.value;
  return `translate(${c.x}px, ${c.y}px) scale(${scaleOf(c)})`;
});
let view: Viewport = { width: 0, height: 0 };
const areas = new Map<string, Box>();

function select(id: string): void {
  if (visible.value.some(city => city.id === id)) emit('select', id);
}

function local(event: MouseEvent): Point {
  const rect = terrain.value!.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

function selectBase(event: MouseEvent): void {
  const point = sheetPoint(camera.value, local(event));
  const id = layer?.hitTest(point.x, point.y);
  if (id !== undefined) select(id);
}

function revealFocus(): void {
  const button = terrain.value?.querySelector<HTMLButtonElement>('.marker:focus-visible');
  focused.value = button?.dataset.city;
  const area = focused.value === undefined ? undefined : areas.get(focused.value);
  if (area) camera.value = clampCamera(camera.value, { ...view, keep: includeArea(view.keep, area) });
}

function measureTerrain(): void {
  if (!terrain.value) return;
  const { width, height } = terrain.value.getBoundingClientRect();
  if (!width || !height) return;
  if (width !== size.value.width || height !== size.value.height) {
    cancelPointer();
    size.value = { width, height };
  } else redraw();
}

function move(action: CameraAction): void {
  // A keyboard-focused marker must not disappear outside the clip on pan.
  if (terrain.value?.querySelector('.marker:focus-visible')) terrain.value.focus({ preventScroll: true });
  camera.value = moveCamera(camera.value, view, action);
}

function wheel(event: WheelEvent): void {
  if (event.ctrlKey || event.metaKey || !event.deltaY || pointer) return;
  event.preventDefault();
  move({ kind: 'zoom', steps: -Math.sign(event.deltaY), at: local(event) });
}

function keydown(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.target === search.value && event.key === 'Enter') {
    if (roster.value.length === 1) select(roster.value[0]!.id);
    event.preventDefault();
    return;
  }
  if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest('input, textarea, select'))) return;
  if (event.key === 'Escape') {
    if (pointer) camera.value = clampCamera(pointer.camera, view);
    cancelPointer();
    terrain.value?.focus({ preventScroll: true });
  } else {
    const action = cameraKey(event.key);
    if (!action || pointer) return;
    move(action);
  }
  event.preventDefault();
  event.stopPropagation();
}

let pointer: { id: number; target: Element; start: Point; camera: Camera } | undefined;
const dragging = ref(false);
let suppressClick = false;

function startPointer(event: PointerEvent): void {
  if (pointer || !event.isPrimary || (event.button !== 0 && event.button !== 1)) return;
  const host = terrain.value!;
  const marker = (event.target as Element).closest('.marker');
  // Capture on the native button itself, not its parent: a tap must still
  // produce a real button click, even when it starts on the nested SVG.
  const target = marker ?? host;
  if (event.button === 1) event.preventDefault();
  if (!marker || event.button === 1) host.focus({ preventScroll: true });
  target.setPointerCapture(event.pointerId);
  pointer = { id: event.pointerId, target, start: { x: event.clientX, y: event.clientY }, camera: camera.value };
  suppressClick = false;
}

function trackPointer(event: PointerEvent): void {
  if (!pointer || pointer.id !== event.pointerId) return;
  const point = { x: event.clientX, y: event.clientY };
  const next = dragCamera(pointer.camera, view, pointer.start, point, dragging.value);
  if (!next) return;
  if (!dragging.value) terrain.value?.focus({ preventScroll: true });
  dragging.value = true;
  suppressClick = true;
  camera.value = next;
}

function cancelPointer(): void {
  if (!pointer) return;
  const { target, id } = pointer;
  pointer = undefined;
  dragging.value = false;
  suppressClick = true;
  if (target.hasPointerCapture(id)) target.releasePointerCapture(id);
}

function endPointer(event: PointerEvent): void {
  if (pointer?.id !== event.pointerId) return;
  if (event.type === 'pointerup') {
    trackPointer(event);
    pointer = undefined;
    dragging.value = false;
  } else cancelPointer();
}

function filterClick(event: MouseEvent): void {
  if (suppressClick && event.detail !== 0) {
    event.preventDefault();
    event.stopPropagation();
  } else if (!(event.target as Element).closest('.marker')) {
    selectBase(event);
  }
}

function disposeGraphics(): void {
  graphics.abort();
  layer?.destroy();
  layer = undefined;
}

function fallback(): void {
  renderer.value = 'fallback';
  disposeGraphics();
}

function redraw(): void {
  if (!terrain.value || !sheet.value) return;
  const { width, height } = terrain.value.getBoundingClientRect();
  if (!width || !height) return;
  const bounds = sheet.value.getBoundingClientRect();
  const scale = bounds.width / width;
  function measure(element: Element): Box {
    const rect = element.getBoundingClientRect();
    return {
      x: (rect.left - bounds.left) / scale, y: (rect.top - bounds.top) / scale,
      width: rect.width / scale, height: rect.height / scale,
    };
  }
  // Only teaching plaques can extend beyond their button. Adaptive cells
  // contain their seal, label and hit area at every zoom level.
  const bases: MarkerBox[] = [];
  areas.clear();
  for (const button of sheet.value.querySelectorAll<HTMLButtonElement>('.marker')) {
    const id = button.dataset.city;
    if (id === undefined) continue;
    const box = measure(button);
    bases.push({ id, ...box, inset: !teaching.value });
    areas.set(id, teaching.value ? markerArea(box, measure(button.querySelector('.plaque') ?? button)) : cellArea(box));
  }
  view = { width, height };
  const selected = areas.get(props.selected);
  if (selected) view.keep = selected;
  camera.value = clampCamera(camera.value, view);
  revealFocus();
  if (!layer) return;
  try {
    if (layer.draw(view, bases, props.selected)) renderer.value = 'pixi-webgl';
  } catch {
    fallback();
  }
}

function observeDensity(): void {
  const query = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
  query.addEventListener('change', () => {
    observeDensity();
    redraw();
  }, { once: true, signal: graphics.signal });
}

watch(visible, cities => {
  if (!searchable.value) filter.value = '';
  if (!cities.some(city => city.id === hovered.value)) hovered.value = undefined;
  const active = document.activeElement;
  if (active instanceof HTMLElement && active.dataset.city !== undefined &&
      terrain.value?.parentElement?.contains(active) && !cities.some(city => city.id === active.dataset.city)) {
    terrain.value.focus({ preventScroll: true });
  }
});
watch([visible, () => props.selected], redraw, { flush: 'post' });
onMounted(async () => {
  const surface = canvas.value;
  const host = terrain.value;
  if (!surface || !host) return;
  const observer = new ResizeObserver(measureTerrain);
  observer.observe(host);
  lifetime.signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  window.addEventListener('resize', measureTerrain, { signal: lifetime.signal });
  window.addEventListener('blur', cancelPointer, { signal: lifetime.signal });
  measureTerrain();
  const { signal } = graphics;
  surface.addEventListener('webglcontextlost', fallback, { signal });
  try {
    const { createWorldLayer } = await import('./map/world.ts');
    if (signal.aborted) return;
    const ready = await createWorldLayer(surface, signal);
    if (signal.aborted) {
      ready.destroy();
      return;
    }
    layer = ready;
    observeDensity();
    redraw();
  } catch {
    if (!signal.aborted) fallback();
  }
});

onBeforeUnmount(() => {
  cancelPointer();
  lifetime.abort();
  disposeGraphics();
});
</script>

<template>
  <section class="atlas" aria-label="天下沙盘" :class="{ adaptive: !teaching }" :data-renderer="renderer" @keydown="keydown">
    <div ref="terrain" class="terrain" tabindex="0" role="group" :class="{ dragging }"
      aria-label="地图，滚轮或加减键缩放，拖动或方向键平移，0 复位。山水和城位仅为示意，道路投影未接入。"
      @wheel="wheel" @pointerdown="startPointer" @pointermove="trackPointer" @pointerup="endPointer"
      @pointercancel="endPointer" @lostpointercapture="endPointer" @click.capture="filterClick">
      <svg v-for="n in 4" v-show="teaching || camera.level === 0" :key="n" class="trim" aria-hidden="true" viewBox="0 0 76 76"><use href="#corner"/></svg>
      <div ref="sheet" class="sheet" :style="{ transform }">
        <template v-if="teaching || size.width >= 640">
          <h2>天下圖</h2>
          <svg class="compass" viewBox="0 0 100 120" aria-hidden="true"><use href="#compass"/></svg>
        </template>
        <canvas v-if="renderer !== 'fallback'" ref="canvas" class="world-layer" aria-hidden="true"/>
        <div id="markers">
          <button v-for="city in markers" :key="city.id" type="button" class="marker"
            :class="teaching ? city.building : city.level" :style="city.style"
            :data-city="city.id" :aria-pressed="selected === city.id"
            :aria-label="teaching ? `查看 ${city.name}，仓粮 ${city.grain}` : `查看 ${city.name} ${city.detail}`"
            @pointerenter="hovered = city.id" @pointerleave="hovered = undefined"
            @focus="revealFocus" @blur="focused = undefined" @click="select(city.id)">
            <svg viewBox="0 0 180 112" aria-hidden="true"><use :href="`#city-${city.building}`"/></svg>
            <span v-if="teaching" class="plaque">{{ city.id }} 城 <span><svg viewBox="0 0 26 26" aria-hidden="true"><use href="#grain"/></svg>{{ city.grain }}</span></span>
            <span v-else-if="city.level !== 'symbol'" class="plaque">
              <b>{{ city.name }}</b>
              <span v-if="city.level === 'detail'">{{ city.detail }}</span>
            </span>
          </button>
        </div>
      </div>
    </div>
    <div class="map-bar">
      <div v-if="!teaching && visible.length" class="readout">
        <strong role="status">{{ current ? `◆ ${current.name} ${current.detail}` : '请选择城邑' }}</strong>
        <span v-if="preview && preview !== current" aria-hidden="true">◇ {{ preview.name }} {{ preview.detail }}</span>
      </div>
      <nav id="roster" tabindex="-1" aria-label="城池列表" :class="{ searchable }">
        <template v-if="searchable">
          <input ref="search" v-model="filter" type="search" placeholder="筛选城名" aria-label="筛选城名，唯一匹配时回车定位"/>
          <span role="status">{{ roster.length }} / {{ visible.length }} 城</span>
        </template>
        <span v-else>{{ visible.length ? '城邑' : '暂无获准城邑' }}</span>
        <div class="choices">
          <button v-for="city in roster" :key="city.id" type="button" :data-city="city.id"
            :aria-pressed="selected === city.id" @click="select(city.id)">{{ city.name }}<small v-if="city.detail">{{ city.detail }}</small></button>
        </div>
      </nav>
      <div class="camera" role="group" aria-label="沙盘镜头">
        <small title="仅在接入获准且版本匹配的道路投影后显示路线">山水城位仅示意<br>道路投影未接入</small>
        <button type="button" aria-label="缩小" :aria-disabled="camera.level === 0" @click="move({ kind: 'zoom', steps: -1 })">−</button>
        <output aria-label="镜头档位">Z{{ camera.level }}</output>
        <button type="button" aria-label="放大" :aria-disabled="camera.level === scales.length - 1" @click="move({ kind: 'zoom', steps: 1 })">＋</button>
        <button type="button" @click="move({ kind: 'reset' })">复位</button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.atlas .terrain { overflow: clip; background-image: none; touch-action: pinch-zoom; user-select: none; cursor: grab; }
.terrain:focus-visible { outline-offset: -4px; outline-color: var(--ink); }
.terrain.dragging, .dragging .marker { cursor: grabbing; }
.sheet { position: absolute; inset: 0; transform-origin: 0 0; background: url('/landscape.svg') center / 100% 100% no-repeat; }
.terrain::after { content: ''; position: absolute; inset: 0; pointer-events: none; box-shadow: inherit; }
.trim { z-index: 1; pointer-events: none; }
.world-layer { position: absolute; inset: 0; width: 100%; height: 100%; z-index: -1; visibility: hidden; }
[data-renderer="pixi-webgl"] .world-layer { visibility: visible; }
[data-renderer="pixi-webgl"] .sheet { background-image: none; }
[data-renderer="pixi-webgl"] .marker[aria-pressed="true"]::before,
[data-renderer="pixi-webgl"] .marker[aria-pressed="true"]::after { content: none; }
.map-bar, .camera { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 4px; }
.map-bar { padding-block: 2px; column-gap: 24px; }
#roster { max-width: 100%; flex-wrap: wrap; gap: clamp(4px, 1vw, 18px); }
.camera small { color: var(--muted); font-size: 12px; line-height: 1.4; margin-right: 4px; }
.camera button { padding: 4px 8px; }
.camera button[aria-disabled="true"] { color: var(--muted); border-color: var(--rule); cursor: default; }
.camera output { min-width: 3ch; text-align: center; color: #ffd994; }
.choices { display: contents; }

.adaptive { min-width: 0; }
.adaptive .terrain { min-height: clamp(340px, 52svh, 540px); }
@media (min-width: 821px) {
  .atlas.adaptive .terrain { min-height: clamp(290px, calc(100svh - 438px), 540px); }
}
.adaptive .trim { width: 22px; }
.adaptive h2 { left: 16px; top: 36px; font-size: 24px; }
.adaptive .compass { right: 10px; bottom: 36px; width: 46px; }
.adaptive .marker {
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  min-width: 0; min-height: 0; transform: none; border-radius: 8px; outline-offset: 0;
}
.adaptive .marker > svg { flex: 1 1 0; min-height: 0; width: 92%; transform: none; }
.adaptive .marker:is(:hover, :focus-visible) { background: #fff1be55; }
.adaptive .marker[aria-pressed="true"] { outline: 2px solid var(--red); background: #ffe6aa69; }
.adaptive .marker:focus-visible { outline: 3px dashed var(--ink); }
.adaptive .marker[aria-pressed="true"]::before { inset: 38% 6% 18%; }
.adaptive .marker[aria-pressed="true"]::after { content: none; }
.adaptive .plaque {
  display: block; flex: none; max-width: 96%; margin: 0; padding: 0 .25em;
  font: inherit; line-height: 1.35; box-shadow: 0 1px 2px #29190088;
}
.adaptive .plaque b, .adaptive .plaque span { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.adaptive .plaque span { font: inherit; }
.adaptive .map-bar { container-type: inline-size; }
.readout { width: 100%; padding: 4px 8px; min-height: 3.8em; font-size: 14px; color: var(--paper); overflow-wrap: anywhere; }
.readout strong { display: block; color: #ffd994; }
.adaptive #roster { width: 100%; gap: 6px; }
#roster.searchable .choices { height: 104px; align-content: start; }
@container (min-width: 620px) {
  .adaptive #roster.searchable { display: grid; grid-template-columns: 150px minmax(0, 1fr); text-align: center; }
  #roster.searchable .choices { grid-column: 2; grid-row: 1 / 3; }
  .readout { display: flex; gap: 1em; min-height: 2.2em; }
}
#roster input { background: var(--ink); width: min(12em, 100%); min-height: 44px; padding-inline: 10px; }
#roster input::placeholder { color: var(--muted); }
.adaptive .choices {
  display: grid; grid-template-columns: repeat(auto-fit, minmax(min(116px, 100%), 1fr));
  width: 100%; max-height: 112px; overflow-y: auto; gap: 2px; overscroll-behavior: contain;
}
.adaptive #roster button { min-width: 0; padding: 3px 6px; line-height: 1.4; overflow-wrap: anywhere; outline-offset: -3px; }
.choices small { display: block; font-size: 13px; color: var(--paper); }
</style>
