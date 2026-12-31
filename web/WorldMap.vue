<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { ReliefView } from './contract.ts';
import {
  cameraKey, clampCamera, dragCamera, home, includeArea, markerArea, moveCamera, scaleOf, scales, sheetPoint,
  type Box, type Camera, type CameraAction, type Point, type Viewport,
} from './map/camera.ts';
import type { MarkerBox, WorldLayer } from './map/world.ts';

const props = defineProps<{ cities: ReliefView['cities']; selected: string }>();
const emit = defineEmits<{ select: [id: string] }>();

// These are the four illustrated positions, not a source of city data.
const visible = computed(() => ['A', 'B', 'C', 'D'].flatMap(id => {
  const city = props.cities.find(row => row.id === id);
  return city?.grain === undefined ? [] : [{ id, grain: city.grain }];
}));
const terrain = ref<HTMLDivElement>();
const sheet = ref<HTMLDivElement>();
const canvas = ref<HTMLCanvasElement>();
const renderer = ref<'loading' | 'pixi-webgl' | 'fallback'>('loading');
let layer: WorldLayer | undefined;
const graphics = new AbortController();
const lifetime = new AbortController();

const camera = ref(home);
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
  if (id) select(id);
}

function revealFocus(): void {
  const button = terrain.value?.querySelector<HTMLButtonElement>('.marker:focus-visible');
  const area = areas.get(button?.dataset.city ?? '');
  if (area) camera.value = clampCamera(camera.value, { ...view, keep: includeArea(view.keep, area) });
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
  // CSS remains the only source of the four illustrated positions. Measure
  // the actual rendered transform, not a pending Vue update.
  const markers: MarkerBox[] = [];
  areas.clear();
  for (const button of sheet.value.querySelectorAll<HTMLButtonElement>('.marker')) {
    const id = button.dataset.city;
    if (!id) continue;
    const box = measure(button);
    markers.push({ id, ...box });
    areas.set(id, markerArea(box, measure(button.querySelector('.plaque') ?? button)));
  }
  view = { width, height };
  const selected = areas.get(props.selected);
  if (selected) view.keep = selected;
  camera.value = clampCamera(camera.value, view);
  revealFocus();
  if (!layer) return;
  try {
    if (layer.draw(view, markers, props.selected)) renderer.value = 'pixi-webgl';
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

watch([visible, () => props.selected], redraw, { flush: 'post' });
onMounted(async () => {
  const surface = canvas.value;
  const host = terrain.value;
  if (!surface || !host) return;
  const observer = new ResizeObserver(redraw);
  observer.observe(host);
  lifetime.signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  window.addEventListener('resize', redraw, { signal: lifetime.signal });
  window.addEventListener('blur', cancelPointer, { signal: lifetime.signal });
  redraw();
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
  <section class="atlas" aria-label="天下沙盘" :data-renderer="renderer" @keydown="keydown">
    <div ref="terrain" class="terrain" tabindex="0" role="group" :class="{ dragging }"
      aria-label="地图，滚轮或加减键缩放，拖动或方向键平移，0 复位。山水和城位仅为示意，道路投影未接入。"
      @wheel="wheel" @pointerdown="startPointer" @pointermove="trackPointer" @pointerup="endPointer"
      @pointercancel="endPointer" @lostpointercapture="endPointer" @click.capture="filterClick">
      <svg v-for="n in 4" :key="n" class="trim" aria-hidden="true" viewBox="0 0 76 76"><use href="#corner"/></svg>
      <div ref="sheet" class="sheet" :style="{ transform }">
        <h2>天下圖</h2>
        <svg class="compass" viewBox="0 0 100 120" aria-hidden="true"><use href="#compass"/></svg>
        <canvas v-if="renderer !== 'fallback'" ref="canvas" class="world-layer" aria-hidden="true"/>
        <div id="markers">
          <button v-for="city in visible" :key="city.id" type="button" class="marker" :class="city.id"
            :data-city="city.id" :aria-pressed="selected === city.id" :aria-label="`查看 ${city.id} 城，仓粮 ${city.grain}`"
            @focus="revealFocus" @click="select(city.id)">
            <svg viewBox="0 0 180 112" aria-hidden="true"><use :href="`#city-${city.id}`"/></svg>
            <span class="plaque">{{ city.id }} 城 <span><svg viewBox="0 0 26 26" aria-hidden="true"><use href="#grain"/></svg>{{ city.grain }}</span></span>
          </button>
        </div>
      </div>
    </div>
    <div class="map-bar">
      <nav id="roster" tabindex="-1" aria-label="城池列表">
        <span>城邑</span>
        <button v-for="city in visible" :key="city.id" type="button" :data-city="city.id"
          :aria-pressed="selected === city.id" @click="select(city.id)">{{ city.id }} 城</button>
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
</style>
