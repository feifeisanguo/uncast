import {expect,test} from 'bun:test';
import { loadDynasty } from '../simulator/dynasty.ts';
import { startReliefServer } from '../simulator/relief-web.ts';
import { parseScript } from '../protocol/validate.ts';
import { validateLedgers } from '../engine/core/ledgers.ts';
import { createWorld, advanceBy, restore, save } from '../engine/core/kernel.ts';
import { chronicle } from '../simulator/chronicle.ts';
import { loadRuleset } from '../simulator/loader.ts';
import { digest } from '../simulator/cli.ts';
import type { CampaignRequest,CampaignResponse,Front,PickOrder,Choice } from '../web/campaign.ts';

const yellow='f609',han='f132';
const dynasty=await loadDynasty('.');

test('DIP-004: simultaneous attacks have independent local evidence numbers, not duplicate receipts',async()=>{
  const rules=await loadRuleset('.','yellow',digest);
  const {script}=chronicle(rules,dynasty.atlas.factions.filter(f=>f.playable).map(f=>f.id));
  const strikes=[[yellow,6,10],[han,18,17]] as const;
  script.intents=strikes.map(([seatId,a,b])=>({seatId,kind:'attack',intentId:'strike',weekIndex:0,sequence:0,
    attackerUnitId:`army.c${a}`,targetUnitId:`army.c${b}`}));
  const session=advanceBy(createWorld(script,rules,digest),12,digest);
  const copies=session.commits[0]!.events.filter(e=>e.kind==='evidenceFrozen');
  expect(copies).toHaveLength(2);
  expect(copies.map(e=>e.data)).toEqual(expect.arrayContaining(strikes.map(([actorId],i)=>({actorId,incidentId:'treaty.1',
    holderId:strikes[1-i]![0],establishedWeekIndex:0}))));
  expect(()=>validateLedgers(session.state,[...copies,copies[0]!])).toThrow('DUPLICATE_LEDGER_KEY');
  expect(()=>validateLedgers(session.state,copies.map(e=>({...e,source:'court'})))).toThrow('DUPLICATE_LEDGER_KEY');
  expect(restore(save(session,digest),rules,digest).commits).toEqual(session.commits);
  script.intents.reverse();
  expect(advanceBy(createWorld(script,rules,digest),12,digest).commits).toEqual(session.commits);
});
function pick(v:Front,match:(c:Choice)=>boolean,amount?:number):PickOrder {
  const c=v.choices.find(match);
  if(!c)throw Error(`missing choice: ${v.phase} ${v.week}`);
  return {id:c.id,...(amount===undefined?{}:{amount})};
}

test('WORLD-001 / DIP-003: only declared treaty roads may become internal front lines',async()=>{
  const raw=await Bun.file('scenarios/ford.json').json();
  const edge=raw.genesis.roads[0];
  raw.genesis.borders=[{id:'test',fromCityId:edge.to,toCityId:edge.from}];
  expect(()=>parseScript(raw)).toThrow();
  raw.domains=['treaties'];
  expect(parseScript(raw).genesis.borders).toHaveLength(1);
  raw.genesis.roads=[];
  expect(()=>parseScript(raw)).toThrow();
});

test('INTENT-001 / CLOCK-001: reject forged picks, quantity and conflicting retries without publishing',()=>{
  const game=dynasty.start([yellow],false,0),v=game.view(yellow,0);
  expect(v.phase).toBe('month');
  expect(v.cities.filter(c=>c.details)).toHaveLength(9);
  expect(v.cities.find(c=>c.id==='c6')?.details?.population).toBe(183100);
  const tax=pick(v,c=>c.city==='c6'&&c.name==='发展');
  const muster=pick(v,c=>c.city==='c6'&&c.name==='征兵',10);
  for(const list of [[{id:'invalid'}],[tax,tax],[{...muster,amount:1_000_000}],[{...muster,amount:0}]]){
    expect(()=>game.lock(yellow,v.window,list,1)).toThrow();
    expect(game.view(yellow,2)).toEqual(v);
  }
  const week=game.lock(yellow,v.window,[tax,muster],3);
  expect(week.window).toBe('W0.0');
  expect(game.lock(yellow,v.window,[tax,muster],4)).toEqual(week);
  expect(()=>game.lock(yellow,v.window,[],5)).toThrow('ID_CONFLICT');
  const shipment=pick(week,c=>c.group==='调运'&&c.city==='c6',10);
  let next=game.lock(yellow,week.window,[shipment],6);
  while(next.phase==='battle')next=game.lock(yellow,next.window,[],7);
  expect(next.seq).toBe(1);
  const city=next.cities.find(c=>c.id==='c6')!.details!;
  expect(city.policy).toBe('发展');
  expect(city.population).toBe(183090);
  expect(next.reports.some(r=>r.text.includes('发运 10 粮'))).toBeTrue();
  expect(next.reports.every(r=>!r.text.includes('undefined'))).toBeTrue();
});

test('NET-001: HTTP distinct seats, month escrow, W0 conflict, alternating W4 and real casualties',async()=>{
  const server=await startReliefServer(0);
  const base=`http://127.0.0.1:${server.port}`;
  function client(){
    let cookie='';
    return async(input:CampaignRequest,status=200)=>{
      const res=await fetch(base+'/api/campaign',{method:'POST',body:JSON.stringify(input),headers:{origin:base,'content-type':'application/json',...(cookie?{cookie}:{})}});
      expect(res.status).toBe(status);
      cookie=res.headers.get('set-cookie')?.split(';')[0]??cookie;
      return await res.json() as CampaignResponse;
    };
  }
  const a=client(),b=client();
  try{
    expect((await a({op:'register'})).people).toHaveLength(857);
    const code=(await a({op:'create',name:'甲',seat:yellow,multiplayer:true})).table!.code;
    await b({op:'join',code,name:'乙',seat:han});
    await b({op:'start'},403);
    const start=(await a({op:'start'})).table!.game!;
    const guest=(await b({op:'view'})).table!.game!;
    expect(guest.cities).toHaveLength(60);
    expect(guest.cities.filter(c=>c.details)).toHaveLength(6);
    expect(guest.cities.find(c=>c.id==='c6')!.details).toBeUndefined();
    expect(start.cities.find(c=>c.id==='c24')!.details).toBeUndefined();
    const pass=(v:Front,orders:PickOrder[]=[]):CampaignRequest=>({op:'lock',window:v.window,orders});
    const wait=(await b(pass(guest))).table!.game!;
    expect(wait.locked).toBeTrue();
    expect((await b({op:'view'})).table!.game!.locked).toBeTrue();
    const week=(await a(pass(start))).table!.game!;
    expect(week.phase).toBe('week');
    const attack=pick(week,c=>c.city==='c6'&&c.target==='c10'&&c.name.startsWith('攻城'));
    await a(pass(week,[{id:'unknown'}]),409);
    await a(pass(week,[attack]));
    await b(pass(week));
    const fought=new Set<string>();
    for(let i=0;i<5;i++){
      const pair=await Promise.all([a({op:'view'}),b({op:'view'})]);
      const index=pair.findIndex(p=>p.table!.game!.phase==='battle');
      if(index===-1)break;
      const table=pair[index]!.table!,v=table.game!;
      const city=table.seat===yellow?'c6':'c10';
      const strike=v.choices.find(c=>c.city===city&&c.name==='进攻');
      if(strike)fought.add(table.seat);
      await [a,b][index]!(pass(v,strike?[{id:strike.id}]:[]));
    }
    expect(fought.size).toBe(2);
    for(const player of [a,b]){
      const t=(await player({op:'view'})).table!;
      expect(t.game!.seq).toBe(1);
      expect(t.game!.reports.some(r=>r.category==='战报'&&r.text.includes('双方损失'))).toBeTrue();
      expect(t.game!.units.some(u=>u.wounded+u.dead>0)).toBeTrue();
      expect(JSON.stringify(t.game)).not.toMatch(/worldSeed|genesisHash|privateGold|cohorts|battleId|manifestHash/);
    }
  }finally{await server.stop(true);}
},30000);

test('NET-001: deadlines and order reversal preserve the same W6 result',()=>{
  const run=(reverse:boolean)=>{
    const ids=reverse?[han,yellow]:[yellow,han];
    const g=dynasty.start(ids,true,0);
    for(const id of ids)g.lock(id,'M2.0',[],1);
    for(const id of ids)g.lock(id,'W0.0',[],2);
    const v=g.view(yellow,2);
    return v;
  };
  expect(run(true)).toEqual(run(false));
  const g=dynasty.start([han,yellow],true,0);
  g.lock(yellow,'M2.0',[],1);
  expect(g.view(yellow,180000).phase).toBe('week');
  expect(()=>g.lock(han,'M2.0',[],180000)).toThrow('WINDOW_CLOSED');
  expect(g.view(han,180000).window).toBe('W0.0');
});
