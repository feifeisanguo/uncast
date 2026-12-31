export interface Camera { x:number; y:number; zoom:number }
const clamp = (n:number, min:number, max:number) => Math.min(max, Math.max(min,n));
export function camera(x = 600, y = 400, scale = 1): Camera {
  const zoom = clamp(scale, 1, 6);
  return { x:clamp(x,600/zoom,1200-600/zoom), y:clamp(y,400/zoom,800-400/zoom), zoom };
}
export function zoomAt(c:Camera, factor:number, x=c.x, y=c.y) {
  const zoom = clamp(c.zoom * factor, 1, 6);
  return camera(x + (c.x-x)*c.zoom/zoom, y + (c.y-y)*c.zoom/zoom, zoom);
}
