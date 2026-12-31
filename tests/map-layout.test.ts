import {expect, test} from 'bun:test';
import {labelLevel, layoutCities, type MapCity} from '../web/map/layout.ts';
import type {Box} from '../web/map/camera.ts';

const wide = {width: 880, height: 410};
const narrow = {width: 280, height: 340};
const sample = (count: number) => Array.from({length: count}, (_, i) => ({
  id: `城${String(i + 1).padStart(2, '0')}`, grain: i,
}));
const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width &&
  a.y < b.y + b.height && b.y < a.y + a.height;

test('UI-MAP-001: no implicit cities, including partial teaching sets and non-illustrated aliases', () => {
  expect(layoutCities([], wide).markers).toEqual([]);
  const one = layoutCities([{id: 'C', grain: 0}], narrow);
  expect(one.teaching).toBeFalse();
  expect(one.markers).toHaveLength(1);
  const box = one.markers[0]!.box!;
  expect(box.x + box.width / 2).toBeCloseTo(140);
  expect(box.y + box.height / 2).toBeCloseTo(170);
  const aliases = ['<城>', 'A', 'B', 'marker D'];
  const {teaching, markers} = layoutCities(aliases.map(id => ({id, grain: 1})), wide);
  expect(teaching).toBeFalse();
  expect(markers.map(m => m.id)).toEqual(aliases);
  for (const marker of markers) expect(['A', 'B', 'C', 'D']).toContain(marker.building);
});

test('teaching: the exact four-city input keeps its original CSS positions, illustrations and stocks', () => {
  const cities = ['C', 'A', 'D', 'B'].map((id, grain) => ({id, grain}));
  const result = layoutCities(cities, narrow);
  expect(result.teaching).toBeTrue();
  expect(result.markers.map(m => [m.name, m.building, m.grain, m.box])).toEqual([
    ['A 城', 'A', 1, undefined], ['B 城', 'B', 3, undefined],
    ['C 城', 'C', 0, undefined], ['D 城', 'D', 2, undefined],
  ]);
  expect(layoutCities(cities, narrow, 'overview').teaching).toBeFalse();
  expect(layoutCities(cities.slice(1), wide).markers.map(m => m.id)).toEqual(['A', 'B', 'D']);
});

test('UI-MAP-006/014: every visible hit box fits, with space for focus, corners and side artwork', () => {
  for (const count of [1, 4, 17, 50]) {
    const cities = sample(count);
    for (const view of [narrow, {width: 320, height: 300}, {width: 640, height: 380}, wide, {width: 1200.5, height: 550.25}]) {
      const {markers} = layoutCities(cities, view);
      expect(markers.map(m => m.id)).toEqual(cities.map(c => c.id));
      const boxes = markers.map(m => m.box!);
      for (const [i, box] of boxes.entries()) {
        expect(box.width).toBeGreaterThan(20);
        expect(box.height).toBeGreaterThan(20);
        expect(box.x).toBeGreaterThanOrEqual(view.width >= 640 ? 60 : 5);
        expect(box.x + box.width).toBeLessThanOrEqual(view.width - (view.width >= 640 ? 60 : 5));
        expect(box.y).toBeGreaterThanOrEqual(27);
        expect(box.y + box.height).toBeLessThanOrEqual(view.height - 27);
        const focused = {x: box.x - 3, y: box.y - 3, width: box.width + 6, height: box.height + 6};
        expect(boxes.slice(i + 1).some(other => overlaps(focused, other))).toBeFalse();
      }
    }
  }
});

test('UI-MAP-003: shuffle, stock, unit and mode changes do not move cities or change their buildings', () => {
  const cities = Object.freeze(sample(17).reverse());
  const original = layoutCities(cities, wide);
  expect(cities[0]!.id).toBe('城17');
  expect(original).toEqual(layoutCities([...cities].reverse(), wide));
  const changed = cities.map(c => ({...c, grain: 0, units: [], shortage: true}));
  const geometry = ({markers}: typeof original) => markers.map(({id, building, box}) => ({id, building, box}));
  for (const mode of ['overview', 'supply', 'garrison'] as const) {
    expect(geometry(layoutCities(changed, wide, mode))).toEqual(geometry(original));
  }
  const reduced = layoutCities(cities.slice(1), narrow);
  expect(reduced.markers.map(m => m.building)).toEqual(original.markers.slice(0, -1).map(m => m.building));
});

test('UI-MAP-008: inventory does not imply payment, and missing units are not a zero count', () => {
  const cities: MapCity[] = [
    {id: '东', grain: 0},
    {id: '北', grain: 0, shortage: false, units: []},
    {id: '南', grain: 8, shortage: true, units: [
      {troopCount: 96, morale: 46, deserted: 4}, {troopCount: 7, morale: 25, deserted: 1},
    ]},
  ];
  const labels = (mode: 'overview' | 'supply' | 'garrison') => layoutCities(cities, wide, mode).markers.map(m => m.detail);
  expect(labels('overview')).toEqual(['', '', '']);
  expect(labels('supply')).toEqual(['粮 0', '粮 0 · 未断粮', '粮 8 · 断粮']);
  expect(labels('garrison')).toEqual(['可见在列 未提供', '可见在列 0 人', '可见在列 103 人']);
});

test('UI-MAP-006: narrow dense views keep symbols, zoom adds labels without removing cities', () => {
  const {markers} = layoutCities(sample(50), narrow, 'supply');
  expect(markers).toHaveLength(50);
  for (const {box, detail} of markers) {
    expect(labelLevel(box!, 1, detail)).toBe('symbol');
    expect(labelLevel(box!, 2, detail)).not.toBe('symbol');
  }
  const dense = layoutCities(sample(50), wide).markers[0]!.box!;
  expect(labelLevel(dense, 1, '')).toBe('symbol');
  expect(labelLevel(dense, 1, '', true)).toBe('name');
  const city = layoutCities(sample(17), wide, 'supply').markers[0]!;
  expect(labelLevel(city.box!, 2, city.detail)).toBe('detail');
});
