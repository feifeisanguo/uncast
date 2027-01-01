import { expect, test } from 'bun:test';
import vue from '@vitejs/plugin-vue';
import { createServer } from 'vite';
import { h, ref } from 'vue';
import { renderToString } from 'vue/server-renderer';
import type { Briefing } from '../engine/core/briefing.ts';
import { navyOrders, navyReport } from '../simulator/dynasty/navy.ts';
import type { Choice, Front } from '../web/campaign.ts';
import { orderIndex } from '../web/campaign/orders.ts';
import { navyStations } from '../web/navy.ts';

const cities=[{id:'a',name:'甲港',region:'南',x:300,y:400},{id:'b',name:'乙港',region:'北',x:900,y:400}];
const fleet={id:'f1',name:'横江',city:'a',strength:18,food:5,status:'航行',target:'b'};
const navy={
  fleets:[{...fleet,internal:'private'}],ports:[{city:'a',blocked:false},{city:'b',blocked:true}],
  reports:[{week:0,text:'舰队启航'}],
  choices:[
    {operation:'sail',fleetId:'f1',targetId:'b',city:'a',name:'进航',hint:'往乙港'},
    {operation:'detach',fleetId:'army.b',city:'b',name:'分船',hint:'从陆军分出'},
  ],
};
function briefing(economy:unknown):Briefing{
  return {view:{domains:{economy},cities},units:[{unit:{id:'army.b'}}],controls:cities.map(c=>({cityId:c.id}))} as unknown as Briefing;
}
const b=briefing({navy});
const choices:Choice[]=[];
navyOrders(b,c=>choices.push({id:`p${choices.length}`,...c}));

test('VIEW-001: 旧局不增加水军；简报仅发布获准的展示字段，不带可执行参数',()=>{
  for(const economy of [undefined,{}]){
    const old=briefing(economy);
    expect(navyReport(old)).toEqual({});
    navyOrders(old,()=>{throw Error('unexpected order');});
  }
  expect(navyReport(b)).toEqual({navy:{fleets:[fleet],ports:navy.ports,choices:navy.choices,reports:navy.reports}});
  const stations=navyStations(navyReport(b).navy);
  expect(stations.get('a')).toMatchObject({blocked:false,fleets:[fleet],orders:[]});
  expect(stations.get('b')).toMatchObject({blocked:true,fleets:[],orders:[]});
});

test('WAR-003: a locked garrison cannot build, detach or lift a blockade; existing fleets can still sail',()=>{
  const all=briefing({navy:{...navy,choices:[navy.choices[0],...['build','detach','relieve'].map(operation=>({...navy.choices[1],operation}))]}});
  for(const state of [{locked:true},{active:true},{assault:{cityId:'a',round:1}}]){
    const busy={...all,units:[{...all.units[0]!,...state}]};
    const offered:string[]=[];
    navyOrders(busy,c=>offered.push(c.name));
    expect(offered).toEqual(['进航']);
    expect(navyReport(busy).navy?.choices.map(c=>c.operation)).toEqual(['sail']);
  }
});

test('INTENT-001: 只编译宿主候选，分船令与同部陆军互斥，无目标时不写 targetId',()=>{
  const head={seatId:'seat',intentId:'order',sequence:0,weekIndex:2};
  const intents:unknown[]=[];
  navyOrders(b,(_,issue)=>intents.push(issue(head,0)));
  const act={...head,kind:'act',domain:'economy',action:'naval'};
  expect(intents).toStrictEqual([
    {...act,args:{operation:'sail',fleetId:'f1',targetId:'b'}},
    {...act,args:{operation:'detach',fleetId:'army.b'}},
  ]);
  expect(choices[0]).toMatchObject({group:'水军',fleet:'f1',city:'a',target:'b'});
  expect(choices[0]).not.toHaveProperty('unit');
  expect(choices[1]).toMatchObject({group:'水军',fleet:'army.b',city:'b',unit:'army.b'});
  const march={id:'land',group:'行军',unit:'army.b',name:'移驻',hint:'',city:'b'};
  const game={phase:'week',choices:[...choices,march]} as Front;
  expect(orderIndex(game,[{id:'land'}],choices[1]!)).toBe(0);
  expect(orderIndex(game,[{id:'land'}],choices[0]!)).toBe(-1);
  expect(navyStations(navyReport(b).navy,game.choices).get('b')?.orders).toEqual([choices[1]!]);
});

test('UI-MAP-002 / VIEW-001: 实际卷轴按港显示周令；沙盘仅在实驻城标舰，撤权清除且地图变换不变',async()=>{
  const server=await createServer({configFile:false,plugins:[vue()],appType:'custom',
    server:{middlewareMode:true,watch:null,hmr:false},optimizeDeps:{noDiscovery:true}});
  try{
    const {default:Navy}=await server.ssrLoadModule('/web/campaign/Navy.vue');
    const {default:MapScroll}=await server.ssrLoadModule('/web/campaign/MapScroll.vue');
    const atlas={cities,roads:[],factions:[],year:184,month:2};
    const game={...navyReport(b),phase:'week',choices,units:[],cities,window:'w1',limit:2};
    const ui={table:ref({atlas}),game:ref(game),editable:ref(true),draft:ref([{id:'p0'}])};
    const panel=await renderToString(h(Navy,{game,ui,city:'a'}));
    expect(panel).toContain('横江');
    expect(panel).toContain('乙港');
    expect(panel).toContain('舰队启航');
    expect(panel).toContain('进航');
    expect(panel).toContain('已选 · 取消');
    expect(panel).not.toContain('分船');
    const month=await renderToString(h(Navy,{game:{...game,phase:'month'},ui,city:''}));
    expect(month).not.toContain('进航');
    expect(month).toContain('港口封锁');
    const map=(front:object)=>renderToString(h(MapScroll,{atlas,game:front,selected:'a',seat:'seat',
      target:'',targets:[],routeKeys:[],routeLabel:''}));
    const shown=await map(game),empty=await map({cities,choices});
    expect(shown).toContain('我方舰队：横江');
    expect(shown.match(/data-fleet/g)).toHaveLength(1);
    expect(shown.match(/data-blockade/g)).toHaveLength(1);
    expect(empty).not.toMatch(/data-fleet|data-blockade|横江/);
    const transforms=(html:string)=>html.match(/<g data-(?:world|place)[^>]+>/g);
    expect(transforms(shown)).toHaveLength(3);
    expect(transforms(shown)).toEqual(transforms(empty));
  }finally{await server.close();}
});
