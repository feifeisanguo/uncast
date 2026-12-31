import {expect,test} from 'bun:test';
import {chronicle} from '../simulator/chronicle.ts';
import {digest} from '../simulator/cli.ts';
import {loadRuleset} from '../simulator/loader.ts';
import {traces,type Point} from '../web/campaign/cartography.ts';
import {highlightedRoutes,routePaths} from '../web/campaign/routePaths.ts';

const {atlas}=chronicle(await loadRuleset('.','yellow',digest),[]);
const roads=traces(atlas),ink=routePaths(roads);

test('UI-MAP-001: road order, classification order and both endpoint directions are immaterial',()=>{
  const reversed=traces({...atlas,cities:atlas.cities.toReversed(),
    roads:atlas.roads.toReversed().map(([a,b])=>[b,a]),
    roadKinds:atlas.roadKinds!.toReversed().map(([a,b,k])=>[b,a,k])});
  expect(routePaths(reversed)).toEqual(ink);
  expect(ink.branches.map(b=>b.key)).toEqual(roads.map(r=>r.key).sort());
  expect(new Set(ink.trunks.map(t=>t.path)).size).toBe(ink.trunks.length);
});

function points(path:string){
  const values=path.slice(1).split(/[ C]/).map(Number);
  expect(values.every(Number.isFinite)).toBeTrue();
  return Array.from({length:values.length/2},(_,i)=>({x:values[i*2]!,y:values[i*2+1]!}));
}
const cross=(a:Point,b:Point,c:Point)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);

for(const [kind,count] of [['land',37],['pass',42],['water',24],['ford',13]] as const){
  test(`UI-MAP-005: ${kind} keeps ${count} distinct branches and highlights exactly their city-to-city curves`,()=>{
    const subset=roads.filter(r=>r.kind===kind);
    const {branches,trunks}=routePaths(subset);
    expect(branches).toHaveLength(count);
    expect(branches).toEqual(ink.branches.filter(r=>r.kind===kind));
    expect(trunks).toEqual(ink.trunks.filter(r=>r.kind===kind));
    if(kind==='ford')expect(trunks).toHaveLength(0);
    else expect(trunks.length).toBeGreaterThan(0);
    for(const t of trunks){
      expect(new Set(t.members).size).toBeGreaterThan(1);
      for(const key of t.members){
        const road=subset.find(r=>r.key===key)!;
        expect([road.from.id,road.to.id]).toContain(t.city.id);
      }
    }
    let both=0;
    for(const r of branches){
      const shared=trunks.filter(t=>t.members.includes(r.key));
      const left=shared.find(t=>t.city.id===r.from.id),right=shared.find(t=>t.city.id===r.to.id);
      if(left&&right)both++;
      const [p,a,b,q]=points(r.path) as [Point,Point,Point,Point];
      expect(p).toMatchObject({x:left?.fork.x??r.from.x,y:left?.fork.y??r.from.y});
      expect(q).toMatchObject({x:right?.fork.x??r.to.x,y:right?.fork.y??r.to.y});
      if(left)expect(cross(left.city,p,a)).toBeCloseTo(0,6);
      if(right)expect(cross(right.city,q,b)).toBeCloseTo(0,6);
      expect(r.x).toBeCloseTo((p.x+3*a.x+3*b.x+q.x)/8,7);
      expect(r.y).toBeCloseTo((p.y+3*a.y+3*b.y+q.y)/8,7);
      expect(r.fullPath).toStartWith(`M${r.from.x} ${r.from.y}C`);
      expect(r.fullPath).toEndWith(` ${r.to.x} ${r.to.y}`);
      expect(r.fullPath).toBe((left?.path??`M${p.x} ${p.y}`)+r.path.slice(r.path.indexOf('C'))+(right?.back??''));
      const single=routePaths([subset.find(s=>s.key===r.key)!]);
      expect(single.trunks).toHaveLength(0);
      const [start,c,,end]=points(single.branches[0]!.path);
      expect(cross(start!,end!,c!)).not.toBe(0);
    }
    if(kind!=='ford')expect(both).toBeGreaterThan(0);
  });
}

// Sample only the actual strokes. The end of a common trunk is a legitimate
// join; an interior crossing in this planar atlas would look like a false fork.
function sample(path:string){
  const [p,a,b,q]=points(path) as [Point,Point,Point,Point];
  return Array.from({length:33},(_,i)=>{
    const t=i/32,u=1-t;
    const at=(k:keyof Point)=>u**3*p[k]+3*u*u*t*a[k]+3*u*t*t*b[k]+t**3*q[k];
    return {x:at('x'),y:at('y')};
  });
}
test('UI-MAP-005: the 116-road atlas has no spurious crossings',()=>{
  const lines=[...ink.trunks,...ink.branches].map(r=>({title:r.title,curve:sample(r.path)}));
  const crossings:string[]=[];
  for(const [i,line] of lines.entries())for(const other of lines.slice(i+1)){
    const a=line.curve,b=other.curve;
    for(let j=1;j<a.length;j++)for(let k=1;k<b.length;k++){
      const p=a[j-1]!,q=a[j]!,s=b[k-1]!,t=b[k]!;
      if(cross(p,q,s)*cross(p,q,t)<-1e-8&&cross(s,t,p)*cross(s,t,q)<-1e-8)
        crossings.push(`${line.title} × ${other.title} @ ${Math.round(p.x)},${Math.round(p.y)}`);
    }
  }
  expect(crossings).toEqual([]);
});

test('UI-MAP-001: a multihop selection is the union of visible keys, never a shortcut',()=>{
  const [a,b]=ink.trunks.find(t=>t.kind==='water')!.members;
  const selected=highlightedRoutes(ink,a,[b!,a!,b!,'absent']);
  expect(selected.map(r=>r.key)).toEqual([a!,b!].sort());
  const subset=routePaths(roads.filter(r=>r.key===b));
  expect(highlightedRoutes(subset,a,[a!,b!])).toEqual(subset.branches);
  expect(highlightedRoutes(subset,a)).toEqual([]);
  expect(highlightedRoutes(subset,undefined,[b!])).toEqual(subset.branches);
});

test('UI-MAP-005: wraparound neighbours and collinear destinations fork, the opposite road does not',()=>{
  const cities=[[0,0],[-100,0],[-140,0],[-100,-12],[-100,12],[100,0]].map(([x,y],i)=>
    ({id:String(i),name:String(i),region:'',x:x!,y:y!}));
  const rays=traces({...atlas,cities,roads:cities.slice(1).map(c=>[c.id,'0']),
    roadKinds:cities.slice(1).map(c=>['0',c.id,'land'])});
  const {trunks,branches}=routePaths(rays);
  expect(trunks).toHaveLength(1);
  expect(trunks[0]!.members.slice().sort()).toEqual(['0/1','0/2','0/3','0/4']);
  expect(branches[0]!.y*branches[1]!.y).toBeLessThan(0);
  expect(branches[4]!.fullPath).toBe(branches[4]!.path);
});

test('VIEW-001: removing a neighbour dissolves the fork; no phantom or unclassified bundle',()=>{
  expect(routePaths([])).toEqual({trunks:[],branches:[]});
  const t=ink.trunks.find(t=>t.members.length===2)!;
  const visible=roads.filter(r=>r.key!==t.members[0]);
  const filtered=routePaths(visible);
  expect(filtered.trunks.some(s=>s.members.includes(t.members[0]!))).toBeFalse();
  expect(filtered.branches.map(r=>r.key)).toEqual(visible.map(r=>r.key).sort());
  const {roadKinds,...legacy}=atlas;
  expect(routePaths(traces(legacy)).trunks).toHaveLength(0);
});
