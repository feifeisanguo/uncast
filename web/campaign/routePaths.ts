import {routeNames,type Point,type RouteKind,type traces} from './cartography.ts';

import { brush, type Stroke } from './brush.ts';

type Route=ReturnType<typeof traces>[number];
type City=Route['from'];
interface Ray {key:string;angle:number;length:number}
interface Trunk {
  key:string;kind:RouteKind;members:string[];title:string;
  city:City;fork:Point;axis:Point;path:string;back:string;
  stroke:Stroke;ink:ReturnType<typeof brush>;
}
const xy=(p:Point)=>`${p.x} ${p.y}`;
const shift=(p:Point,v:Point,d:number)=>({x:p.x+v.x*d,y:p.y+v.y*d});
const normal=(v:Point)=>({x:-v.y,y:v.x});
const cubic=(a:Point,b:Point,end:Point)=>`C${xy(a)} ${xy(b)} ${xy(end)}`;
const turn=2*Math.PI, fanLimit=74*Math.PI/180;

// Cut the circle at its widest gap (not at +/-π). Bound the whole fan,
// not just consecutive gaps: a chain of neighbours must not wrap a city.
function fans(rays:Ray[]){
  rays.sort((a,b)=>a.angle-b.angle);
  let start=0,largest=rays[0]!.angle+turn-rays.at(-1)!.angle;
  for(let i=1;i<rays.length;i++){
    const gap=rays[i]!.angle-rays[i-1]!.angle;
    if(gap>largest){largest=gap;start=i;}
  }
  const groups:Ray[][]=[];
  for(const ray of [...rays.slice(start),...rays.slice(0,start).map(r=>({...r,angle:r.angle+turn}))]){
    const group=groups.at(-1);
    if(group&&ray.angle-group[0]!.angle<=fanLimit)group.push(ray);
    else groups.push([ray]);
  }
  return groups.filter(g=>g.length>1);
}

function trunk(city:City,kind:RouteKind,group:Ray[]):Trunk {
  const first=group[0]!.angle,last=group.at(-1)!.angle,angle=(first+last)/2;
  const axis={x:Math.cos(angle),y:Math.sin(angle)};
  // Even a road bundled at both ends retains at least a third for its own branch.
  const reach=Math.min(44,Math.min(...group.map(r=>r.length))*(.34-.04*(last-first)/fanLimit));
  const fork=shift(city,axis,reach);
  const a=shift(shift(city,axis,reach/3),normal(axis),reach*.09),b=shift(fork,axis,-reach/3);
  const members=group.map(r=>r.key);
  const stroke:Stroke={curve:[city,a,b,fork],kind,shared:true,startFork:false,endFork:true};
  return {key:`${kind}:${city.id}:${members.join(',')}`,city,kind,axis,fork,members,stroke,ink:brush(stroke),
    title:`${city.name} · ${routeNames[kind]} · ${members.length} 路共段`,
    path:`M${xy(city)}${cubic(a,b,fork)}`,back:cubic(b,a,city)};
}

function branch(key:string,kind:RouteKind,from:City,to:City,left?:Trunk,right?:Trunk){
  const p=left?.fork??from,q=right?.fork??to;
  const span={x:q.x-p.x,y:q.y-p.y},side=normal(span);
  const handle=Math.min(18,Math.hypot(span.x,span.y)*.22);
  // Use the same handedness on free curves. Opposite bends can make
  // different road types cross just before reaching a shared city.
  const bend=kind==='water' ? .095 : kind==='pass' ? .075 : .05;
  // Match the trunk tangent exactly. At a free end bow away from the
  // bundle's axis so that even almost parallel siblings separate promptly.
  const fan=left??right;
  let offset=bend;
  if(fan){
    const lateral=fan.axis.x*span.y-fan.axis.y*span.x;
    // Collinear destinations have no geometric left/right preference.
    // Give them stable, distinct lanes instead of drawing through one another.
    const rank=2*fan.members.indexOf(key)/(fan.members.length-1)-1;
    offset=Math.abs(lateral)<1e-6 ? rank*bend*(left?1:-1) : Math.sign(lateral)*bend;
  }
  const a=left?shift(p,left.axis,handle):shift(shift(p,span,1/3),side,offset);
  const b=right?shift(q,right.axis,handle):shift(shift(p,span,2/3),side,offset);
  const curve=cubic(a,b,q);
  const stroke:Stroke={curve:[p,a,b,q],kind,shared:false,startFork:!!left,endFork:!!right};
  return {key,kind,from,to,stroke,ink:brush(stroke),title:`${from.name} — ${to.name} · ${routeNames[kind]}`,
    path:`M${xy(p)}${curve}`,fullPath:(left?.path??`M${xy(p)}`)+curve+(right?.back??''),
    x:(p.x+3*a.x+3*b.x+q.x)/8,y:(p.y+3*a.y+3*b.y+q.y)/8};
}

export function highlightedRoutes(ink:ReturnType<typeof routePaths>,selectedKey?:string,highlightedKeys?:readonly string[]){
  const keys=new Set(highlightedKeys);
  if(selectedKey)keys.add(selectedKey);
  return ink.branches.filter(r=>keys.has(r.key));
}

// Only the caller's visible edges participate. Canonical orientation also
// fixes the handedness of curves when a gazette reverses its road tuples.
export function routePaths(routes:readonly Route[]){
  const roads=routes.map(({key,kind,from,to})=>from.id<to.id?{key,kind,from,to}:{key,kind,from:to,to:from})
    .sort((a,b)=>a.key<b.key?-1:a.key>b.key?1:0);
  const hubs=new Map<string,{city:City;kind:RouteKind;rays:Ray[]}>();
  function add(city:City,other:City,key:string,kind:RouteKind){
    if(kind==='ford'||kind==='unspecified')return;
    const dx=other.x-city.x,dy=other.y-city.y,length=Math.hypot(dx,dy);
    if(!length)return;
    const id=`${kind}:${city.id}`;
    if(!hubs.has(id))hubs.set(id,{city,kind,rays:[]});
    hubs.get(id)!.rays.push({key,angle:Math.atan2(dy,dx),length});
  }
  for(const {from,to,key,kind} of roads){add(from,to,key,kind);add(to,from,key,kind);}
  const trunks:Trunk[]=[],ends=new Map<string,Trunk>();
  for(const {city,kind,rays} of hubs.values())for(const group of fans(rays)){
    const t=trunk(city,kind,group);
    trunks.push(t);
    for(const key of t.members)ends.set(`${city.id}:${key}`,t);
  }
  const branches=roads.map(({key,kind,from,to})=>branch(key,kind,from,to,
    ends.get(`${from.id}:${key}`),ends.get(`${to.id}:${key}`)));
  return {trunks,branches};
}
