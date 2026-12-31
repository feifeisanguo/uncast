import {expect,test} from 'bun:test';
import {districts,ownerFor,traces,frame,space,reveal,projectPoint} from '../web/campaign/cartography.ts';
import type {CityIntel,Province} from '../web/campaign.ts';

const cities:Province[]=[{id:'a',name:'甲',region:'北',x:300,y:400},{id:'b',name:'乙',region:'南',x:900,y:400}];
test('UI-MAP-007: nearest-city shading has a shared seam; unseen military control never borrows public title',()=>{
  const cells=districts(cities);
  expect(cells).toHaveLength(2);
  expect(Math.max(...cells[0]!.points.map(p=>p.x))).toBe(600);
  expect(Math.min(...cells[1]!.points.map(p=>p.x))).toBe(600);
  const city:CityIntel={...cities[0]!,owner:'a',administration:'b',military:''};
  expect(ownerFor(city,'military')).toBe('');
  expect(ownerFor(city,'owner')).toBe('a');
  expect(ownerFor(city,'administration')).toBe('b');
});
test('UI-MAP-001: route labels are undirected, preserve both anchors, do not invent connections',()=>{
  const map={title:'test',year:184,month:2,factions:[],cities,roads:[['a','b'] as [string,string]]};
  const roads=traces({...map,roadKinds:[['b','a','water']]});
  expect(roads.map(r=>r.kind)).toEqual(['water']);
  expect(roads[0]!.path.startsWith('M300 400Q')).toBeTrue();
  expect(roads[0]!.path.endsWith(' 900 400')).toBeTrue();
  expect(traces(map)[0]!.kind).toBe('unspecified');
  expect(traces({...map,cities:[cities[0]!]})).toHaveLength(0);
});
test('UI-MAP-002: scroll-aware focus keeps targets out of the drawer on desktop and mobile',()=>{
  for(const [w,h] of [[390,762],[1103,772],[1440,850]] as const){
    const f=frame(w,h,true),full=frame(w,h,false);
    expect(f.bottom+f.right).toBeGreaterThan(full.bottom+full.right);
    const viewport=space(f);
    // Only the explicit reveal action may use the occluded rectangle.
    expect(viewport).toEqual(space(full));
    for (const z of [1,1.35,3,6]) for(const c of cities) {
      const v={x:455,y:635},other=space(full);
      expect(projectPoint(c,v,z*viewport.fit,viewport)).toEqual(projectPoint(c,v,z*other.fit,other));
    }
    for(const p of [{x:46,y:742},{x:1142,y:508},{x:1125,y:45}]){
      const scale=viewport.fit*4;
      const center=reveal({x:600,y:400},p,scale,f);
      const screen=projectPoint(p,center,scale,viewport);
      expect(screen.x).toBeGreaterThan(40);expect(screen.y).toBeGreaterThan(40);
      expect(screen.x).toBeLessThan(w-f.right-40);expect(screen.y).toBeLessThan(h-f.bottom-40);
    }
  }
});
