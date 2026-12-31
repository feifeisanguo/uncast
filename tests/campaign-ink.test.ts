import { expect, test } from 'bun:test';
import { chronicle } from '../simulator/chronicle.ts';
import { loadRuleset } from '../simulator/loader.ts';
import { loadDynasty } from '../simulator/dynasty.ts';
import { digest } from '../simulator/cli.ts';
import { inkWidth } from '../web/campaign/brush.ts';
import { home, paper, projectPoint, space, traces } from '../web/campaign/cartography.ts';
import { routePaths } from '../web/campaign/routePaths.ts';
import { previewRoute } from '../web/campaign/itinerary.ts';
import { orderIndex, retainOrders } from '../web/campaign/orders.ts';

const {atlas}=chronicle(await loadRuleset('.','yellow',digest),[]);

test('UI-MAP-005: the rendered banks taper continuously through each real fork, in either direction',()=>{
  const {trunks,branches}=routePaths(traces(atlas));
  expect(trunks).toHaveLength(39);
  function sections(d:string){
    const pts=d.slice(1,-1).split('L').map(p=>p.split(' ').map(Number));
    return pts.slice(0,pts.length/2).map(([x,y],i)=>{
      const [a,b]=pts[pts.length-1-i]!;
      return Math.hypot(x!-a!,y!-b!);
    });
  }
  for(const t of trunks){
    const trunk=sections(t.ink!.rim);
    expect(trunk[0]!).toBeGreaterThan(trunk.at(-1)!);
    expect(new Set(trunk.map(w=>w.toFixed(2))).size).toBeGreaterThan(8);
    for(const key of t.members){
      const r=branches.find(b=>b.key===key)!;
      const reverse=r.to.id===t.city.id;
      const widths=sections(r.ink!.rim);
      if(reverse)widths.reverse();
      expect(widths[0]!).toBeCloseTo(trunk.at(-1)!,2);
      expect(widths[0]!).toBeGreaterThan(widths[Math.floor(widths.length/2)]!);
      expect(inkWidth(t.stroke,1)).toBeCloseTo(inkWidth(r.stroke,reverse?1:0),8);
      expect(Math.abs(widths[0]!-widths[1]!)).toBeLessThan(.4);
      expect(r.ink!.body).not.toMatch(/NaN|Infinity/);
      if(t.kind==='water')expect(r.ink!.current).toEndWith('Z');
    }
  }
});

test('UI-MAP-002: reset fits the entire southern and eastern paper on desktop and mobile',()=>{
  for(const [width,height] of [[390,730],[1103,775],[1440,840]] as const){
    const a=space({width,height});
    for(const x of [paper.left,paper.right])for(const y of [paper.top,paper.bottom]){
      const p=projectPoint({x,y},home,a.fit,a);
      expect(p.x).toBeGreaterThan(0);expect(p.y).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(width);expect(p.y).toBeLessThan(height);
    }
  }
});

async function opening(){
  const {start}=await loadDynasty('.');
  const session=start(['f609'],false,0),month=session.view('f609',0);
  const week=session.lock('f609',month.window,[],0);
  return {session,week};
}
test('ROUTE-001: itinerary previews keep every intermediate city; incomplete routes never render partial shortcuts',async()=>{
  const {week}=await opening();
  const choice=week.choices.find(c=>c.city==='c6'&&c.target==='c17'&&c.name==='移驻')!;
  const preview=previewRoute(choice,week,atlas)!;
  expect(preview.text).toBe('巨鹿 → 甘陵 → 濮阳');
  expect(preview.keys).toEqual(['c6/c7','c17/c7']);
  expect(preview.weeks).toBe(2);
  expect(previewRoute(choice,{...week,locked:true},atlas)).toBeUndefined();
  expect(previewRoute(choice,{...week,cities:week.cities.filter(c=>c.id!=='c7')},atlas)).toBeUndefined();
  expect(previewRoute(choice,week,{...atlas,roads:[]})).toBeUndefined();
  for(const cities of [['c6','c7'],['c6','c7','c7','c17'],['c6','c17']]){
    expect(previewRoute({...choice,itinerary:{cities,weeks:2}},week,atlas)).toBeUndefined();
  }
});

test('BTL-002: one standing instruction and one sortie share a weekly desk but have independent conflict slots',async()=>{
  const {session,week}=await opening();
  const unit=week.choices.filter(c=>c.unit==='army.c6');
  const press=unit.find(c=>c.name==='持续进攻')!, hold=unit.find(c=>c.name==='持续坚守')!;
  const siege=unit.find(c=>c.target==='c5'&&c.name.startsWith('攻城'))!;
  const picks=[{id:siege.id},{id:press.id}];
  expect(retainOrders(week,picks)).toEqual(picks);
  expect(orderIndex(week,picks,hold)).toBe(1);
  expect(()=>session.lock('f609',week.window,[...picks,{id:hold.id}],0)).toThrow('CONFLICT');
  let g=session.lock('f609',week.window,picks,0);
  for(let i=0;g.phase==='battle'&&i<3;i++)g=session.lock('f609',g.window,[],0);
  expect(g.week).toBe(1);
  expect(g.units.find(u=>u.id==='army.c6')).toMatchObject({troops:6373,status:expect.stringContaining('持续进攻')});
});
