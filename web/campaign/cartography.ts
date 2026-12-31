import type { CityIntel, Gazette, Province, RoadKind } from '../campaign.ts';

export type PoliticalLayer='owner'|'administration'|'military';
export type MapLayer=PoliticalLayer|'grain';
export const modes={owner:'势力',administration:'行政',military:'军控',grain:'补给'} as const;
export const routeNames={land:'陆路',water:'水路',pass:'山道',ford:'渡口',unspecified:'未分类'} as const;
export type RouteKind=RoadKind|'unspecified';
export interface Point {x:number;y:number}
export type Settings={layer:MapLayer; faction:string; paint:boolean; relief:boolean; roads:RouteKind[]};
export const roadKey=(a:string,b:string)=>a<b?`${a}/${b}`:`${b}/${a}`;

// UI only. Each district is a clipped closest-city cell, NOT inferred territory,
// passage rights or a pathfinding graph. Adjacent cells share their bisector.
function clip(points:Point[],a:Point,b:Point):Point[]{
  const nx=b.x-a.x,ny=b.y-a.y;
  const dist=(p:Point)=>(p.x-(a.x+b.x)/2)*nx+(p.y-(a.y+b.y)/2)*ny;
  const result:Point[]=[];
  let prev=points.at(-1)!;
  for(const p of points){
    const d=dist(p),last=dist(prev);
    if((last<=0)!==(d<=0)){
      const t=last/(last-d);
      result.push({x:prev.x+(p.x-prev.x)*t,y:prev.y+(p.y-prev.y)*t});
    }
    if(d<=0)result.push(p);
    prev=p;
  }
  return result;
}
export function districts(cities:readonly Province[]){
  return cities.map(city=>{
    let points=[{x:-55,y:-40},{x:1255,y:-40},{x:1255,y:860},{x:-55,y:860}];
    for(const other of cities)if(city.id!==other.id)points=clip(points,city,other);
    return {id:city.id,points,path:points.map(p=>`${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ')};
  });
}
export function ownerFor(c:CityIntel,layer:MapLayer){
  return layer==='grain'?c.owner:c[layer];
}
export function traces(atlas:Gazette){
  const byId=new Map(atlas.cities.map(c=>[c.id,c]));
  const kinds=new Map(atlas.roadKinds?.map(([a,b,k])=>[roadKey(a,b),k]));
  return atlas.roads.flatMap(([a,b])=>{
    const from=byId.get(a),to=byId.get(b);
    if(!from||!to)return [];
    const key=roadKey(a,b),kind:RouteKind=kinds.get(key)??'unspecified';
    const dx=to.x-from.x,dy=to.y-from.y;
    const bend=kind==='water'?0.21:kind==='pass'?-0.15:0.064;
    const cx=(from.x+to.x)/2-bend*dy,cy=(from.y+to.y)/2+bend*dx;
    const path=`M${from.x} ${from.y}Q${cx} ${cy} ${to.x} ${to.y}`;
    return [{key,kind,path,from,to,x:(from.x+2*cx+to.x)/4,y:(from.y+2*cy+to.y)/4}];
  });
}

// Public paper extents include the southern archipelago. No change to city coordinates.
export const paper={left:-55,top:-40,right:1340,bottom:1070} as const;
export const home={x:(paper.left+paper.right)/2,y:(paper.top+paper.bottom)/2,zoom:1};
// Occlusion matters ONLY when explicitly finding a city. It never sets the camera's fit or origin.
export interface Frame {width:number;height:number;right:number;bottom:number}
export function frame(width:number,height:number,open:boolean):Frame {
  const narrow=width<840;
  return {width,height,right:open&&!narrow?Math.min(400,Math.max(348,width*.28))+32:0,
    bottom:open&&narrow?Math.round(height*.53):72};
}
export function space(f:Pick<Frame,'width'|'height'>){
  const w=Math.max(1,f.width-20),h=Math.max(1,f.height-80);
  return {cx:f.width/2,cy:f.height/2,fit:Math.max(.1,Math.min(w/(paper.right-paper.left),h/(paper.bottom-paper.top)))};
}
export function projectPoint(p:Point,view:Point,scale:number,center:{cx:number;cy:number}){
  return {x:center.cx+(p.x-view.x)*scale,y:center.cy+(p.y-view.y)*scale};
}
export function reveal(view:Point,p:Point,scale:number,f:Frame){
  const center=space(f),pos=projectPoint(p,view,scale,center);
  const pad=44, adjust=(n:number,hi:number)=>n-Math.max(pad,Math.min(hi-pad,n));
  return {x:view.x+adjust(pos.x,f.width-f.right)/scale,y:view.y+adjust(pos.y,f.height-f.bottom)/scale};
}
