import {expect, test} from 'bun:test';
import {
  cameraKey, cellArea, clampCamera, dragCamera, home, includeArea, markerArea, moveCamera, scaleOf, sheetPoint,
} from '../web/map/camera.ts';
import {layoutCities} from '../web/map/layout.ts';

test('UI-MAP-006/013: dense map keeps selection and distant keyboard focus visible at fractional sizes', () => {
  const size = {width: 289.5, height: 340.25};
  const cities = Array.from({length: 50}, (_, i) => ({id: String(i), grain: 0}));
  const {markers} = layoutCities(cities, size);
  const first = cellArea(markers[0]!.box!);
  for (const city of markers) {
    const keep = cellArea(city.box!);
    const zoom = clampCamera({level: 3, x: -999, y: 999}, {...size, keep});
    expect(zoom.level).toBe(3);
    for (const area of [keep, includeArea(keep, first)]) {
      const camera = clampCamera(zoom, {...size, keep: area});
      const scale = scaleOf(camera);
      expect(area.x * scale + camera.x).toBeGreaterThanOrEqual(-1e-6);
      expect(area.y * scale + camera.y).toBeGreaterThanOrEqual(-1e-6);
      expect((area.x + area.width) * scale + camera.x).toBeLessThanOrEqual(size.width + 1e-6);
      expect((area.y + area.height) * scale + camera.y).toBeLessThanOrEqual(size.height + 1e-6);
    }
  }
});

const view = {width: 800, height: 400};

test('UI-MAP-013: clamp zoom and pan to the sheet, reset even after reaching a corner', () => {
  const corner = clampCamera({level: 12, x: -9000, y: 50}, view);
  expect(corner).toEqual({level: 3, x: -800, y: 0});
  expect(scaleOf(corner)).toBe(2);
  expect(moveCamera(corner, view, {kind: 'pan', dx: 950, dy: -920})).toEqual({level: 3, x: 0, y: -400});
  expect(moveCamera(corner, view, {kind: 'zoom', steps: -9})).toEqual(home);
  expect(moveCamera(corner, view, cameraKey('0')!)).toEqual(home);
  expect(clampCamera(corner, {width: 0, height: 200})).toEqual(home);
});

test('UI-ART-004: wheel anchor survives zoom on an already panned map; hit tests use sheet pixels', () => {
  const camera = {level: 1, x: -80, y: -60};
  const at = {x: 170, y: 90};
  const next = moveCamera(camera, view, {kind: 'zoom', steps: 1, at});
  expect(next).toEqual({level: 2, x: -150, y: -102});
  expect(sheetPoint(next, at)).toEqual({x: 200, y: 120});
  expect(sheetPoint(next, {x: 490, y: 218})).toEqual({x: 400, y: 200});
  expect(moveCamera(next, view, {kind: 'zoom', steps: -1, at})).toEqual(camera);
});

test('UI-MAP-006: selection beats pointer anchoring and stays visible through extreme pans', () => {
  const keep = {x: 550, y: 150, width: 120, height: 100};
  const pinned = {...view, keep};
  const zoom = moveCamera(home, pinned, {kind: 'zoom', steps: 3, at: {x: 0, y: 0}});
  expect(zoom).toEqual({level: 3, x: -540, y: -100});
  expect(moveCamera(zoom, pinned, {kind: 'pan', dx: -9000, dy: -9000})).toEqual({level: 3, x: -800, y: -300});
  const other = {x: 100, y: 40, width: 100, height: 80};
  expect(clampCamera(zoom, {...view, keep: other})).toEqual({level: 3, x: -200, y: -80});
  const both = includeArea(keep, other);
  expect(clampCamera(zoom, {...view, keep: both})).toEqual({level: 1, x: -125, y: -50});
});

test('UI-MAP-006: narrow viewport keeps the plaque, seal and keyboard outline inside the clip', () => {
  const button = {x: 190, y: 100, width: 72, height: 70};
  const plaque = {x: 182, y: 142, width: 96, height: 28};
  const keep = markerArea(button, plaque);
  const narrow = {width: 300, height: 300, keep};
  const camera = clampCamera({level: 3, x: 0, y: 0}, narrow);
  expect(camera.level).toBe(3);
  expect((plaque.x + plaque.width) * 2 + camera.x).toBe(288);
  expect((button.y + button.height) * 2 + camera.y).toBe(288);
  expect((button.y - 24) * 2 + camera.y).toBeGreaterThanOrEqual(0);
});

test('UI-MAP-010/013: camera keys produce only local transforms; activation is not a camera action', () => {
  const initial = Object.freeze({...home});
  const zoom = moveCamera(initial, view, cameraKey('+')!);
  expect(zoom).toEqual({level: 1, x: -100, y: -50});
  expect(moveCamera(zoom, view, cameraKey('ArrowRight')!)).toEqual({level: 1, x: -148, y: -50});
  expect(moveCamera(zoom, view, cameraKey('ArrowUp')!)).toEqual({level: 1, x: -100, y: -2});
  expect(moveCamera(zoom, view, cameraKey('-')!)).toEqual(initial);
  for (const key of ['Enter', ' ', 'Tab', 'Process', 'a']) expect(cameraKey(key)).toBeUndefined();
});

test('UI-MAP-010: tolerate click jitter but recognize a drag even when the map cannot move', () => {
  const start = {x: 100, y: 30};
  expect(dragCamera(home, view, start, {x: 103, y: 34}, false)).toBeUndefined();
  expect(dragCamera(home, view, start, {x: 106, y: 30}, false)).toEqual(home);
  const zoom = {level: 2, x: -300, y: -100};
  const away = dragCamera(zoom, view, start, {x: 160, y: 20}, false);
  expect(away).toEqual({level: 2, x: -240, y: -110});
  expect(dragCamera(zoom, view, start, start, !!away)).toEqual(zoom);
});
