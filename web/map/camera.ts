// CSS pixels in the illustrated sheet only. No city, route or session state.
export interface Point { x: number; y: number }
export interface Box extends Point { width: number; height: number }
export interface Viewport { width: number; height: number; keep?: Box }
export interface Camera extends Point { level: number }

export const scales = [1, 1.25, 1.6, 2] as const;
export const home: Camera = { level: 0, x: 0, y: 0 };
const keyStep = 48;
const dragThreshold = 6;

export type CameraAction =
  | { kind: 'zoom'; steps: number; at?: Point }
  | { kind: 'pan'; dx: number; dy: number }
  | { kind: 'reset' };

export function cameraKey(key: string): CameraAction | undefined {
  switch (key) {
    case '+': case '=': return { kind: 'zoom', steps: 1 };
    case '-': return { kind: 'zoom', steps: -1 };
    case '0': return { kind: 'reset' };
    case 'ArrowLeft': return { kind: 'pan', dx: keyStep, dy: 0 };
    case 'ArrowRight': return { kind: 'pan', dx: -keyStep, dy: 0 };
    case 'ArrowUp': return { kind: 'pan', dx: 0, dy: keyStep };
    case 'ArrowDown': return { kind: 'pan', dx: 0, dy: -keyStep };
  }
}

// Once a gesture crosses the threshold it is a drag even if the pointer
// comes back to the button or the sheet was already against its limit.
export function dragCamera(camera: Camera, view: Viewport, start: Point, current: Point, dragging: boolean): Camera | undefined {
  const dx = current.x - start.x;
  const dy = current.y - start.y;
  if (!dragging && Math.hypot(dx, dy) < dragThreshold) return;
  return moveCamera(camera, view, { kind: 'pan', dx, dy });
}

function levelIndex(level: number): number {
  return Math.max(0, Math.min(scales.length - 1, Math.round(level)));
}

export function scaleOf(camera: Camera): number {
  return scales[levelIndex(camera.level)]!;
}

export function sheetPoint(camera: Camera, point: Point): Point {
  const scale = scaleOf(camera);
  return { x: (point.x - camera.x) / scale, y: (point.y - camera.y) / scale };
}

// Reserve room for the seal, plaque and keyboard outline. When tabbing to
// another marker, keep both it and the selection in the clipped viewport.
export function markerArea(button: Box, plaque: Box): Box {
  const x = Math.min(button.x - button.width * .07, plaque.x) - 6;
  const y = button.y - 24;
  const right = Math.max(button.x + button.width * 1.07, plaque.x + plaque.width) + 6;
  return { x, y, width: right - x, height: button.y + button.height + 6 - y };
}

// Adaptive markers already contain their seal and label; leave room only
// for their outline, with a small rounding allowance on fractional DPRs.
export function cellArea(box: Box): Box {
  return { x: box.x - 5, y: box.y - 5, width: box.width + 10, height: box.height + 10 };
}

export function includeArea(first: Box | undefined, next: Box): Box {
  if (!first) return next;
  const x = Math.min(first.x, next.x);
  const y = Math.min(first.y, next.y);
  return {
    x, y,
    width: Math.max(first.x + first.width, next.x + next.width) - x,
    height: Math.max(first.y + first.height, next.y + next.height) - y,
  };
}

// The sheet must cover the viewport. Within those limits move only as far
// as needed to reveal the selected button (including its focus outline).
function axis(offset: number, size: number, scale: number, start = 0, length = 0): number {
  const min = size * (1 - scale);
  if (length > 0) {
    const near = -start * scale;
    const far = size - (start + length) * scale;
    offset = near <= far ? Math.max(near, Math.min(far, offset)) : (near + far) / 2;
  }
  return Math.max(min, Math.min(0, offset));
}

export function clampCamera(camera: Camera, view: Viewport): Camera {
  if (view.width <= 0 || view.height <= 0) return home;
  let level = levelIndex(camera.level);
  const { keep } = view;
  while (keep && level > 0 && (keep.width * scales[level]! > view.width || keep.height * scales[level]! > view.height)) {
    level--;
  }
  const scale = scales[level]!;
  return {
    level,
    x: axis(camera.x, view.width, scale, keep?.x, keep?.width),
    y: axis(camera.y, view.height, scale, keep?.y, keep?.height),
  };
}

export function moveCamera(camera: Camera, view: Viewport, action: CameraAction): Camera {
  if (action.kind === 'reset') return home;
  if (action.kind === 'pan') {
    return clampCamera({ level: camera.level, x: camera.x + action.dx, y: camera.y + action.dy }, view);
  }
  const at = action.at ?? { x: view.width / 2, y: view.height / 2 };
  const point = sheetPoint(camera, at);
  const level = levelIndex(camera.level + action.steps);
  const scale = scales[level]!;
  return clampCamera({ level, x: at.x - point.x * scale, y: at.y - point.y * scale }, view);
}
