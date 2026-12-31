import type { Point, RouteKind } from './cartography.ts';

export type Curve = readonly [Point,Point,Point,Point];
export type Stroke = {curve:Curve; kind:RouteKind; shared:boolean; startFork:boolean; endFork:boolean};
// Widths in map units, from a shared approach through the fork to a single track.
const widths = {land:[6.6,4.7,2.35],pass:[6.8,4.9,2.9],water:[10,7.6,4.6]} as const;
const ease=(t:number)=>t*t*(3-2*t);
export function inkWidth(s:Stroke,t:number){
  if(s.kind==='ford'||s.kind==='unspecified')return s.kind==='ford'?4:2.4;
  const [root,joint,tip]=widths[s.kind];
  if(s.shared)return root+(joint-root)*ease(t);
  const d=Math.min(s.startFork?t:1,s.endFork?1-t:1);
  const taperLength=s.startFork && s.endFork ? .5 : .78;
  return joint+(tip-joint)*ease(Math.min(1,d/taperLength));
}

// Evaluate the centreline and its tangent once, then offset BOTH banks along
// its normal. Easing uses distance travelled, not Bézier parameter or screen X.
function samples([p,a,b,q]:Curve){
  const length=Math.hypot(a.x-p.x,a.y-p.y)+Math.hypot(b.x-a.x,b.y-a.y)+Math.hypot(q.x-b.x,q.y-b.y);
  const n=Math.max(16,Math.min(96,Math.ceil(length/2)));
  let total=0,last=p;
  return Array.from({length:n+1},(_,i)=>{
    const t=i/n,u=1-t;
    const pos=(k:keyof Point)=>u**3*p[k]+3*u*u*t*a[k]+3*u*t*t*b[k]+t**3*q[k];
    const tangent=(k:keyof Point)=>u*u*(a[k]-p[k])+2*u*t*(b[k]-a[k])+t*t*(q[k]-b[k]);
    const x=pos('x'),y=pos('y'),dx=tangent('x'),dy=tangent('y'),mag=Math.hypot(dx,dy)||1;
    total+=Math.hypot(x-last.x,y-last.y);last={x,y};
    return {x,y,nx:-dy/mag,ny:dx/mag,d:total};
  });
}
const xy=(x:number,y:number)=>`${+x.toFixed(3)} ${+y.toFixed(3)}`;
export function brush(s:Stroke){
  if(s.kind==='ford'||s.kind==='unspecified')return;
  const points=samples(s.curve),length=points.at(-1)!.d;
  if(!length)return;
  const strip=(start:number,end:number,extra:number,factor=1)=>{
    const left:string[]=[],right:string[]=[];
    for(let i=start;i<=end;i++){
      const p=points[i]!,r=inkWidth(s,p.d/length)*factor/2+extra;
      left.push(xy(p.x+r*p.nx,p.y+r*p.ny));right.push(xy(p.x-r*p.nx,p.y-r*p.ny));
    }
    return `M${left.join('L')}L${right.reverse().join('L')}Z`;
  };
  const last=points.length-1;
  // Preserve the mountain trail's interrupted ink while keeping a continuous
  // paper edge. Both ends finish on a dash so no junction floats in a gap.
  let body='';
  if(s.kind==='pass'){
    const cycles=Math.max(1,Math.round(length/11));
    for(let i=0;i<=cycles;i++){
      const start=Math.max(0,Math.round((i-.33)*last/cycles));
      const end=Math.min(last,Math.round((i+.33)*last/cycles));
      body+=strip(start,end,0);
    }
  }else body=strip(0,last,0);
  return {body,rim:strip(0,last,1.05),current:s.kind==='water'?strip(0,last,0,.31):''};
}
