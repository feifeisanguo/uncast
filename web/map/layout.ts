import type { Box, Viewport } from './camera.ts';

export interface MapCity {
  id: string;
  grain: number;
  units?: { troopCount: number; morale: number; deserted: number }[];
  shortage?: boolean;
}
export type MapMode = 'overview' | 'supply' | 'garrison';

const buildings = ['A', 'B', 'C', 'D'] as const;

// An alias is text, never an SVG reference or a CSS class. Reuse the same
// illustration even when the visible set changes between frames.
function buildingFor(id: string) {
  const original = buildings.find(key => key === id);
  if (original) return original;
  let index = 0;
  for (const char of id) index = (index * 31 + char.codePointAt(0)!) % buildings.length;
  return buildings[index]!;
}

function detail(city: MapCity, mode: MapMode): string {
  if (mode === 'supply') {
    const payment = city.shortage === undefined ? '' : city.shortage ? ' · 断粮' : ' · 未断粮';
    return `粮 ${city.grain}${payment}`;
  }
  if (mode === 'garrison') {
    const count = city.units?.reduce((sum, unit) => sum + unit.troopCount, 0);
    return `可见在列 ${count === undefined ? '未提供' : `${count} 人`}`;
  }
  return '';
}

// Reserve the top and bottom for the corner ornaments. Only wide sheets
// carry a title and compass in the side margins. All units are CSS pixels.
function cells(count: number, { width, height }: Viewport): Box[] {
  if (!count) return [];
  const side = width >= 640 ? 64 : Math.min(12, width / 10);
  const edge = Math.min(28, height / 10);
  const w = width - 2 * side;
  const h = height - 2 * edge;
  // Maximise the smallest usable cell, favouring slightly wider city art.
  let columns = 1;
  let best = 0;
  for (let n = 1; n <= count; n++) {
    const size = Math.min(w / n / 1.2, h / Math.ceil(count / n));
    if (size > best) {
      best = size;
      columns = n;
    }
  }
  const rows = Math.ceil(count / columns);
  const dx = w / columns;
  const dy = h / rows;
  const gap = Math.min(10, dx / 6, dy / 6);
  const bw = Math.min(dx - gap, 180, width * .42);
  const bh = Math.min(dy - gap, 144, height * .42);
  const boxes: Box[] = [];
  // Distribute vacancies between rows rather than stranding a single city.
  for (let row = 0; row < rows; row++) {
    const length = Math.round((row + 1) * count / rows) - boxes.length;
    for (let col = 0; col < length; col++) {
      boxes.push({
        x: side + (col + .5) * w / length - bw / 2,
        y: edge + (row + .5) * dy - bh / 2,
        width: bw, height: bh,
      });
    }
  }
  return boxes;
}

export function layoutCities(cities: readonly MapCity[], view: Viewport, mode?: MapMode) {
  const ordered = [...cities].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  // Only the complete teaching scene uses the existing illustrated CSS.
  const teaching = mode === undefined && ordered.length === buildings.length &&
    ordered.every((city, i) => city.id === buildings[i] && city.units === undefined && city.shortage === undefined);
  const boxes = teaching ? [] : cells(ordered.length, view);
  const markers = ordered.map((city, i) => ({
    id: city.id, grain: city.grain, building: buildingFor(city.id), box: boxes[i],
    name: buildings.some(key => key === city.id) ? `${city.id} 城` : city.id,
    detail: detail(city, mode ?? 'overview'),
  }));
  return { teaching, markers };
}

// Labels use screen-size type, not scaled-down sheet type. The readout and
// roster retain the full text even when only the building fits on the map.
export function labelLevel(box: Box, scale: number, detail: string, priority = false): 'symbol' | 'name' | 'detail' {
  const width = box.width * scale;
  const height = box.height * scale;
  if (width < 54 || height < 52) return 'symbol';
  if (!priority && scale === 1 && width < 76) return 'symbol';
  // Reserve a full em for CJK and a little over half for digits and spaces.
  const line = detail.replace(/[\d ]/g, '').length * 6 + detail.length * 8;
  if (detail && height >= 74 && width >= line + 16) return 'detail';
  return 'name';
}
