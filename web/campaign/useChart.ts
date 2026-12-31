import { computed, onMounted, onUnmounted, ref, watch, type Ref } from 'vue';
import { frame, space, reveal, home, paper, type Point } from './cartography.ts';

const clamp=(n:number,lo:number,hi:number)=>Math.min(hi,Math.max(lo,n));
export function useChart(svg:Ref<SVGSVGElement|undefined>,focus:()=>Point|undefined,select:(id:string)=>void){
  const w=ref(1200),h=ref(800);
  const area=computed(()=>space({width:w.value,height:h.value}));
  const view=ref({...home});
  const scale=computed(()=>area.value.fit*view.value.zoom);
  const transform=computed(()=>`translate(${area.value.cx} ${area.value.cy}) scale(${scale.value}) translate(${-view.value.x} ${-view.value.y})`);
  function set(x:number,y:number,z=view.value.zoom){
    const zoom=clamp(z,1,Math.max(6,2.5/area.value.fit));
    view.value={x:clamp(x,paper.left,paper.right),y:clamp(y,paper.top,paper.bottom),zoom};
  }
  function reset(){set(home.x,home.y,home.zoom);}
  function locate(p:Point){
    // A deliberate search opens the dossier. Aim at the unobstructed part of the fixed canvas.
    const f=frame(w.value,h.value,true),z=Math.max(view.value.zoom,1.12/area.value.fit,1.65);
    const k=z*area.value.fit;
    set(p.x+f.right/(2*k),p.y+(f.right?0:f.bottom/(2*k)),z);
  }
  function ensure(){
    const p=focus();if(!p)return;
    const next=reveal(view.value,p,scale.value,frame(w.value,h.value,true));set(next.x,next.y);
  }
  function zoomBy(factor:number,x=area.value.cx,y=area.value.cy){
    const z=clamp(view.value.zoom*factor,1,Math.max(6,2.5/area.value.fit));
    const shift=1/scale.value-1/(area.value.fit*z);
    set(view.value.x+(x-area.value.cx)*shift,view.value.y+(y-area.value.cy)*shift,z);
  }
  let observer:ResizeObserver|undefined;
  onMounted(()=>{
    const map=svg.value!;
    let started=false;
    const measure=()=>{
      if(!map.clientWidth||!map.clientHeight)return;
      if(started&&w.value===map.clientWidth&&h.value===map.clientHeight)return;
      w.value=map.clientWidth;h.value=map.clientHeight;
      if(!started&&w.value<840&&focus())locate(focus()!);
      else if(!started)ensure();
      started=true;
    };
    measure();observer=new ResizeObserver(measure);observer.observe(map);
  });
  watch([()=>focus()?.x,()=>focus()?.y],ensure,{flush:'post'});
  onUnmounted(()=>observer?.disconnect());
  function local(e:MouseEvent){const rect=svg.value!.getBoundingClientRect();return {x:e.clientX-rect.left,y:e.clientY-rect.top};}
  function wheel(e:WheelEvent){
    if(e.metaKey)return;
    e.preventDefault();const p=local(e);zoomBy(Math.exp(-clamp(e.deltaY*(e.deltaMode===1?16:1),-150,150)*.0024),p.x,p.y);
  }
  const pointers=new Map<number,Point>();
  let origin:Point|undefined,city:string|null=null;
  const pinch=()=>{const [a,b]=[...pointers.values()];return a&&b?{x:(a.x+b.x)/2,y:(a.y+b.y)/2,d:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))}:null;};
  function down(e:PointerEvent){
    if(e.button>1||pointers.size>=2)return;
    svg.value!.setPointerCapture(e.pointerId);
    const p=local(e);pointers.set(e.pointerId,p);
    origin=pointers.size===1?p:undefined;
    city=origin&&!e.button?(e.target as Element).closest('[data-place]')?.getAttribute('data-place')??null:null;
  }
  function move(e:PointerEvent){
    const old=pointers.get(e.pointerId);if(!old)return;
    const p=local(e);
    if(origin&&Math.hypot(p.x-origin.x,p.y-origin.y)<5)return;
    origin=undefined;city=null;
    const before=pinch();pointers.set(e.pointerId,p);const after=pinch();
    if(before&&after)zoomBy(after.d/before.d,before.x,before.y);
    const dx=(after??p).x-(before??old).x,dy=(after??p).y-(before??old).y;
    set(view.value.x-dx/scale.value,view.value.y-dy/scale.value);
  }
  function cancel(e:PointerEvent){if(pointers.delete(e.pointerId)){city=null;origin=undefined;}}
  function up(e:PointerEvent){
    if(!pointers.has(e.pointerId))return;
    move(e);const id=city;cancel(e);if(id)select(id);
  }
  function pan(e:KeyboardEvent){
    const arrow:Record<string,[number,number]>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
    if(e.key==='+'||e.key==='=')zoomBy(1.3);
    else if(e.key==='-')zoomBy(1/1.3);
    else if(e.key==='Home')reset();
    else {const a=arrow[e.key];if(!a)return;set(view.value.x+a[0]*70/scale.value,view.value.y+a[1]*70/scale.value);}
    e.preventDefault();
  }
  return {transform,scale,view,zoomBy,locate,reset,down,move,up,cancel,wheel,pan};
}
