import { Container, Ellipse, Graphics, ImageSource, Sprite, Texture, WebGLRenderer } from 'pixi.js';
// Pixi 8.24 installs non-eval shader, uniform and UBO synchronizers here.
import 'pixi.js/unsafe-eval';
import 'pixi.js/graphics';

import type { Box, Viewport } from './camera.ts';

export interface MarkerBox extends Box { id: string; inset: boolean }

export interface WorldLayer {
  draw(view: Viewport, markers: readonly MarkerBox[], selected: string): boolean;
  hitTest(x: number, y: number): string | undefined;
  destroy(): void;
}

function drawSeal(ink: Graphics, base: Ellipse, top: number, active: boolean): void {
  const { x, y, halfWidth: rx, halfHeight: ry } = base;
  if (!active) {
    ink.ellipse(x, y, rx, ry).fill({ color: 0xf1da9e, alpha: .28 })
      .stroke({ color: 0x705631, width: 1, alpha: .6 });
    return;
  }
  ink.ellipse(x, y, rx + 2, ry + 2).stroke({ color: 0xe9cc8f, alpha: .72, width: 5 });
  ink.ellipse(x, y, rx, ry).fill({ color: 0xffe6a9, alpha: .48 }).stroke({ color: 0x993522, width: 1 });
  ink.ellipse(x, y, rx - 2, ry - 2).stroke({ color: 0x993522, width: 1 });
  const size = Math.min(12, rx * .19);
  const cy = top - size * .7;
  ink.poly([x, cy - size, x + size, cy, x, cy + size, x - size, cy])
    .fill(0x933525).stroke({ color: 0xfbe59e, width: 2 });
}

export async function createWorldLayer(canvas: HTMLCanvasElement, signal: AbortSignal): Promise<WorldLayer> {
  const image = new Image();
  image.src = '/landscape.svg';
  await image.decode();
  signal.throwIfAborted();

  // Probe on the actual canvas. Pixi's graphics pipe assumes its shader was
  // initialized on destroy, which is not the case if context creation fails.
  const attributes: WebGLContextAttributes = { alpha: false, antialias: true, stencil: true };
  const gl = canvas.getContext('webgl2', attributes) ?? canvas.getContext('webgl', attributes);
  if (!gl || gl.isContextLost()) throw new Error('WebGL unavailable');

  const renderer = new WebGLRenderer();
  const stage = new Container();
  const terrain = stage.addChild(new Sprite(new Texture({ source: new ImageSource({ resource: image }) })));
  const ink = stage.addChild(new Graphics());
  const hits = new Map<string, Ellipse>();

  function destroy(): void {
    hits.clear();
    stage.destroy({ children: true, texture: true, textureSource: true });
    try {
      renderer.destroy();
    } catch {
      // A partially initialized renderer may not reach its system destructors.
      renderer.scheduler?.destroy();
      renderer.view?.texture?.destroy(true);
      if (gl && !gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  }

  try {
    await renderer.init({
      canvas, width: 1, height: 1, antialias: true, background: 0xd5c39d,
      skipExtensionImports: true, gcActive: false,
    });
    // Even without Application, 8.24 registers a scheduler on Ticker.system.
    // Our scene owns its resources; detach just this renderer's idle listener.
    renderer.scheduler.destroy();
    signal.throwIfAborted();
  } catch (error) {
    destroy();
    throw error;
  }

  // Render in unscaled sheet pixels. The canvas shares the DOM camera with
  // the SVG fallback and markers; dragging does not reallocate a framebuffer.
  function draw({ width, height }: Viewport, markers: readonly MarkerBox[], selected: string): boolean {
    hits.clear();
    if (!width || !height) return false;
    if (renderer.context.isLost) throw new Error('WebGL context lost');
    const resolution = Math.min(window.devicePixelRatio || 1, 2, 4096 / Math.max(width, height));
    renderer.resize(width, height, resolution);
    terrain.setSize(renderer.screen.width, renderer.screen.height);
    ink.clear();
    for (const box of markers) {
      const { id, y: top } = box;
      const x = box.x + box.width / 2;
      const active = id === selected;
      const base = box.inset
        ? new Ellipse(x, top + box.height * .6, box.width * .4, box.height * .19)
        : new Ellipse(x, top + box.height * .63, box.width * (active ? .57 : .53), box.height * (active ? .22 : .17));
      hits.set(id, base);
      drawSeal(ink, base, box.inset ? top + box.height * .25 : top, active);
    }
    renderer.render(stage);
    return true;
  }

  return {
    draw, destroy,
    hitTest(x, y) {
      for (const [id, base] of hits) if (base.contains(x, y)) return id;
    },
  };
}
