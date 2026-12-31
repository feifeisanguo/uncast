import {afterAll,beforeAll,expect,test} from 'bun:test';
import {advanceBy,projectEvents} from '../engine/core/kernel.ts';
import {createReliefApp,startReliefServer} from '../simulator/relief-web.ts';
import {ReliefSession} from '../simulator/relief-session.ts';
import {loadRuleset} from '../simulator/loader.ts';
import {digest} from '../simulator/cli.ts';
import type {Script} from '../protocol/model.ts';
import type {ReliefOrder,ReliefView} from '../web/contract.ts';

let server:Awaited<ReturnType<typeof startReliefServer>>,base:string;
beforeAll(async()=>{
  server=await startReliefServer(0);
  base=`http://127.0.0.1:${server.port}`;
});
afterAll(async()=>{await server?.stop(true);});

interface Client {origin:string;cookie:string}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const decision=(view:ReliefView,amount:number|null=null):ReliefOrder=>({id:crypto.randomUUID(),windowId:view.windowId,amount});
const grain=(v:ReliefView,id:string)=>v.cities.find(c=>c.id===id)!.grain;

async function read(response:Response):Promise<ReliefView>{
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const view=await response.json() as ReliefView;
  expect(Object.keys(view).sort()).toEqual(['cities','closed','duty','frozen','garrison','identity','maxAmount','reports','week','windowId']);
  expect(view.identity).toEqual({role:'ruler'});
  expect(view.duty).toEqual({kind:'supply',from:'A',to:'C',
    actions:view.closed||view.frozen?[]:grain(view,'A')>0?['sendGrain','maintain']:['maintain']});
  expect(view.windowId).toMatch(uuid);
  expect(typeof view.frozen).toBe('boolean');
  expect(view.cities.map(c=>c.id)).toEqual(['A','B','C','D']);
  for(const c of view.cities)expect(Object.keys(c).sort()).toEqual(['grain','id']);
  expect(Object.keys(view.garrison).sort()).toEqual(['deserted','morale','troopCount']);
  for(const report of view.reports)expect(Object.keys(report).sort()).toEqual([
    'delivered','dispatched','need','order','paid','remaining','week',
  ]);
  expect(JSON.stringify(view)).not.toMatch(/trial-01|rescue|order-\d|commander|observer|world|seed|intentId|shipment|roads|hash|dueWeekIndex/i);
  return view;
}
async function enter(origin=base){
  const response=await fetch(origin+'/api/view');
  const set=response.headers.get('set-cookie')!;
  expect(set).toMatch(/HttpOnly/i);
  expect(set).toMatch(/SameSite=Strict/i);
  expect(set).not.toMatch(/Domain=/i);
  return {client:{origin,cookie:set.split(';')[0]!},view:await read(response)};
}
const refresh=({origin,cookie}:Client)=>fetch(origin+'/api/view',{headers:{cookie}}).then(read);
function post({origin,cookie}:Client,body:unknown,path='order'){
  return fetch(`${origin}/api/${path}`,{method:'POST',headers:{origin,cookie,'content-type':'application/json'},
    body:typeof body==='string'?body:JSON.stringify(body)});
}
const submit=(client:Client,view:ReliefView,amount:number|null=null)=>post(client,decision(view,amount)).then(read);
async function checkReceipt(client:Client,body:unknown,view:ReliefView,receipt:ReliefView['reports'][number]|null=null,restarted=false){
  const response=await post(client,body,'receipt');
  expect(response.status).toBe(200);
  expect(response.headers.has('set-cookie')).toBeFalse();
  expect(await response.json()).toEqual({view,receipt,restarted});
}
const getView=({origin,cookie}:Client)=>fetch(origin+'/api/view',{headers:{cookie}});
async function reject(response:Response,status:number,error:string){
  expect(response.status).toBe(status);
  expect(response.headers.has('set-cookie')).toBeFalse();
  expect(await response.json()).toEqual({error});
}

test('VIEW-001: empty authorized source only offers maintenance until the next publication',async()=>{
  const script:Script=await Bun.file('scenarios/relief.json').json();
  script.genesis.cities.find(city=>city.id==='A')!.grain=0;
  const session=new ReliefSession(await loadRuleset('.','standard',digest),script);
  const view=session.view(),request=decision(view,1);
  expect(view.maxAmount).toBe(0);
  expect(view.duty).toEqual({kind:'supply',from:'A',to:'C',actions:['maintain']});
  expect(()=>session.order(request)).toThrow('INVALID_AMOUNT');
  expect(session.receipt(request)).toEqual({view,receipt:null,restarted:false});
  const maintain=decision(view),next=session.order(maintain);
  expect(next.duty.actions).toEqual(['sendGrain','maintain']);
  expect(session.receipt(maintain)).toEqual({view:next,receipt:next.reports[0]!,restarted:false});
});

test('UI-LOOP-005: real weekly dispatch, third-week arrival, two paid rations and C6',async()=>{
  const {client,view}=await enter();
  expect(view).toMatchObject({week:1,closed:false,maxAmount:20,reports:[],garrison:{troopCount:100,morale:70,deserted:0}});
  expect(grain(view,'C')).toBe(0);
  const first=decision(view,12);
  const [a,b]=await Promise.all([post(client,first).then(read),post(client,first).then(read)]);
  expect(a).toEqual(b);
  expect(a).toMatchObject({week:2,closed:false,maxAmount:108});
  expect(grain(a,'A')).toBe(108);
  expect(a.reports).toEqual([{week:1,order:'sent',dispatched:[12],delivered:[],need:3,paid:0,remaining:2}]);
  const third=await submit(client,a);
  expect(third.week).toBe(3);
  expect(third.reports).toHaveLength(2);
  expect(grain(third,'C')).toBe(0);
  expect(await post(client,first).then(read)).toEqual(third);
  const fourth=await submit(client,third);
  expect(fourth).toMatchObject({week:4,closed:false});
  expect(fourth.reports).toHaveLength(3);
  expect(grain(fourth,'C')).toBe(9);
  const end=await submit(client,fourth);
  expect(new Set([view,a,third,fourth,end].map(v=>v.windowId)).size).toBe(5);
  expect(end).toMatchObject({closed:true,week:4,maxAmount:0,garrison:{troopCount:100,morale:58,deserted:0}});
  expect(grain(end,'C')).toBe(6);
  expect(end.reports).toEqual([
    ...a.reports,
    {week:2,order:'maintain',dispatched:[],delivered:[],need:3,paid:0,remaining:null},
    {week:3,order:'maintain',dispatched:[],delivered:[12],need:3,paid:3,remaining:null},
    {week:4,order:'maintain',dispatched:[],delivered:[],need:3,paid:3,remaining:null},
  ]);
  expect(await refresh(client)).toEqual(end);
});

test('explicit maintenance has no preloaded rescue; only the new closed window can restart',async()=>{
  const {client,view}=await enter();
  const restart=(windowId:string)=>post(client,{windowId},'restart');
  await reject(await restart(view.windowId),409,'WINDOW_CLOSED');
  let current=view;
  for(let week=1;week<4;week++)current=await submit(client,current);
  const last=decision(current);
  const end=await post(client,last).then(read);
  expect(end.garrison).toEqual({troopCount:96,morale:46,deserted:4});
  expect(end.reports).toHaveLength(4);
  for(const report of end.reports)expect(report).toMatchObject({order:'maintain',dispatched:[],delivered:[],remaining:null,paid:0});
  expect(grain(end,'C')).toBe(0);
  await reject(await post(client,decision(end)),409,'WINDOW_CLOSED');
  await reject(await restart(current.windowId),409,'WINDOW_CLOSED');
  expect(await refresh(client)).toEqual(end);
  const fresh=await restart(end.windowId).then(read);
  expect(fresh.windowId).not.toBe(view.windowId);
  expect(fresh).toEqual({...view,windowId:fresh.windowId});
  await reject(await restart(end.windowId),409,'WINDOW_CLOSED');
  await reject(await post(client,last),409,'WINDOW_CLOSED');
  await reject(await post(client,decision(view,12)),409,'WINDOW_CLOSED');
  expect(await refresh(client)).toEqual(fresh);
});

test('INTENT-001: invalid JSON, extra powers, conflicts and stale orders do not consume a window',async()=>{
  const {client,view}=await enter(),first=decision(view,20);
  for(const amount of [0,-1,21])await reject(await post(client,{...first,amount}),400,'INVALID_AMOUNT');
  for(const body of ['{',[],{}, {...first,id:'rescue'}, {...first,windowId:'W0.0'}, {...first,amount:1.5},
    {...first,duty:view.duty}, {...first,actions:['maintain']}, {...first,identity:view.identity},
    {...first,amount:'12'}, {...first,seatId:'observer'}, {...first,toCityId:'E'}, {...first,worldId:'relief'},
    JSON.stringify(first).replace('{','{"amount":1,'),JSON.stringify(first).replace(':20',':20.000000000000001')])
    await reject(await post(client,body),400,'invalid');
  await reject(await post(client,JSON.stringify(first).padEnd(4097)),400,'invalid');
  await reject(await post(client,first,'restart'),400,'invalid');
  expect(await refresh(client)).toEqual(view);
  const next=await post(client,first).then(read);
  expect(next.reports[0]!.dispatched).toEqual([20]);
  await reject(await post(client,{...first,amount:null}),409,'ID_CONFLICT');
  await reject(await post(client,{...first,windowId:next.windowId}),409,'ID_CONFLICT');
  await reject(await post(client,decision(view)),409,'WINDOW_CLOSED');
  expect(await refresh(client)).toEqual(next);
});

test('isolated views, exact origin and session binding; only static allowlist is served',async()=>{
  const a=await enter(),b=await enter();
  expect(a.client.cookie).not.toBe(b.client.cookie);
  expect(a.view.windowId).not.toBe(b.view.windowId);
  const order=decision(a.view,12);
  await reject(await post(b.client,order),409,'WINDOW_CLOSED');
  const headers={origin:base,cookie:a.client.cookie,'content-type':'application/json'};
  for(const h of [{...headers,origin:'null'},{...headers,origin:base+'1'}, {...headers,cookie:''},
    {...headers,'x-forwarded-host':'localhost'}, {...headers,'sec-fetch-site':'cross-site'},
    {cookie:headers.cookie,'content-type':'application/json'}]){
    await reject(await fetch(base+'/api/order',{method:'POST',headers:h,body:JSON.stringify(order)}),403,'denied');
  }
  await reject(await fetch(base+'/api/view',{headers:{origin:'http://localhost'}}),403,'denied');
  await reject(await fetch(base+'/api/order',{method:'POST',headers:{...headers,'content-type':'text/plain'},
    body:JSON.stringify(order)}),400,'invalid');
  expect(await refresh(a.client)).toEqual(a.view);
  await post(a.client,order).then(read);
  expect(await refresh(b.client)).toEqual(b.view);
  for(const path of ['/room','/app.ts','/scenarios/relief.json','/api/view?seat=observer'])
    await reject(await fetch(base+path),404,'invalid');
  for(const [path,type] of [['/','text/html'],['/app.js','text/javascript'],['/style.css','text/css'],['/landscape.svg','image/svg+xml']] as const){
    const response=await fetch(base+path);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toStartWith(type);
    const text=await response.text();
    expect(text.length).toBeGreaterThan(0);
    if(path==='/'){
      expect(response.headers.get('content-security-policy')).toContain("script-src 'self'");
      expect(response.headers.get('content-security-policy')).not.toContain('unsafe-');
      expect(text).toContain('src="/app.js"');
    }
    if(path==='/app.js')expect(text).not.toMatch(/\beval\(|sourceMappingURL=data:|trial-01|worldSeed/);
  }
});

test('host and byte limit checks; an evicted cookie cannot execute or recreate a session by POST',async()=>{
  const handle=await createReliefApp({maxSessions:1});
  const host='127.0.0.1:5173',origin='http://'+host;
  const get=(hostname=host)=>handle(new Request(origin+'/api/view',{headers:{host:hostname}}),5173,'127.0.0.1');
  await reject(await get('localhost:5173'),403,'denied');
  const response=await get(),cookie=response.headers.get('set-cookie')!.split(';')[0]!;
  const view=await read(response);
  const send=(body:string)=>handle(new Request(origin+'/api/order',{method:'POST',body,headers:{host,origin,cookie,
    'content-type':'application/json','content-length':String(body.length)}}),5173,'127.0.0.1');
  const command=JSON.stringify(decision(view,12));
  await reject(await send(command.padEnd(4097)),400,'invalid');
  const next=await get();
  expect((await read(next)).windowId).not.toBe(view.windowId);
  await reject(await send(command),403,'denied');
});

test('missing W6 ration or receipt freezes the original decision instead of fabricating a report',async()=>{
  for(const missing of ['fed','accepted','dispatched']){
    const broken=await startReliefServer(0,{engine:{advanceBy,projectEvents:(world,seat,after)=>
      projectEvents(world,seat,after).filter(row=>(row as {kind:string}).kind!==missing)}});
    try{
      const {client,view}=await enter(`http://127.0.0.1:${broken.port}`);
      const first=decision(view,12);
      await reject(await post(client,first),500,'INTERNAL_ERROR');
      expect(await refresh(client)).toEqual({...view,frozen:true,maxAmount:0,duty:{...view.duty,actions:[]}});
      await reject(await post(client,decision(view)),409,'ORDER_FROZEN');
      await reject(await post(client,first),500,'INTERNAL_ERROR');
    }finally{await broken.stop(true);}
  }
});

test('CLOCK-001: failed C6 preserves fourth W6 and forbids replacement, replay or restart',async()=>{
  const steps:number[]=[];
  const broken=await startReliefServer(0,{engine:{projectEvents,advanceBy(world,n,digest){
    steps.push(n);
    if(n===6)throw Error('month close unavailable');
    return advanceBy(world,n,digest);
  }}});
  try{
    const {client,view}=await enter(`http://127.0.0.1:${broken.port}`);
    const fourth=await submit(client,await submit(client,await submit(client,view,12)));
    const last=decision(fourth);
    await reject(await post(client,last),500,'INTERNAL_ERROR');
    const frozen=await refresh(client);
    expect(frozen.closed).toBeFalse();
    expect(frozen.frozen).toBeTrue();
    expect(frozen.reports).toHaveLength(4);
    expect(frozen.reports[3]).toMatchObject({week:4,order:'maintain',need:3,paid:3});
    expect(grain(frozen,'C')).toBe(6);
    await reject(await post(client,last),500,'INTERNAL_ERROR');
    await reject(await post(client,decision(fourth,1)),409,'ORDER_FROZEN');
    await reject(await post(client,{windowId:frozen.windowId},'restart'),409,'ORDER_FROZEN');
    expect(await refresh(client)).toEqual(frozen);
    await checkReceipt(client,last,frozen,frozen.reports[3]!);
    expect(steps).toEqual([12,7,7,7,6]);
  }finally{await broken.stop(true);}
});

test('INTENT-001: lost responses recover the exact order after later windows and only the latest restart',async()=>{
  const {client,view}=await enter(),first=decision(view,12);
  const other=await enter();
  await checkReceipt(client,first,view);
  // Discard the real POST response. Another tab continues without retrying it.
  const lost=await post(client,first);
  expect(lost.status).toBe(200);
  await lost.body?.cancel();
  const second=await refresh(client),third=await submit(client,second,12);
  const fourth=await submit(client,third);
  expect(fourth.reports.map(r=>r.dispatched)).toEqual([[12],[12],[]]);
  expect(fourth.reports[2]!.delivered).toEqual([12]);
  await checkReceipt(client,first,fourth,{week:1,order:'sent',dispatched:[12],delivered:[],need:3,paid:0,remaining:2});
  await checkReceipt(client,decision(view,12),fourth);
  await checkReceipt(other.client,first,other.view);
  for(const changed of [{...first,amount:null},{...first,windowId:fourth.windowId}])
    await reject(await post(client,changed,'receipt'),409,'ID_CONFLICT');
  for(const bad of [{},[],{...first,duty:view.duty},{...first,seatId:'commander'},{...first,amount:0},{id:first.id,windowId:first.windowId},
    {...first,id:'bad'},JSON.stringify(first).replace('{','{"amount":12,')])
    await reject(await post(client,bad,'receipt'),400,'invalid');
  await reject(await post({...client,cookie:''},first,'receipt'),403,'denied');
  await reject(await fetch(base+'/api/receipt',{method:'POST',headers:{cookie:client.cookie,'content-type':'application/json'},
    body:JSON.stringify(first)}),403,'denied');
  expect(await refresh(client)).toEqual(fourth);
  const last=decision(fourth),end=await post(client,last).then(read),restart={windowId:end.windowId};
  await checkReceipt(client,last,end,end.reports[3]!);
  await checkReceipt(client,restart,end);
  const lostRestart=await post(client,restart,'restart');
  expect(lostRestart.status).toBe(200);
  await lostRestart.body?.cancel();
  let current=await refresh(client);
  expect(current.reports).toEqual([]);
  await checkReceipt(client,restart,current,null,true);
  await checkReceipt(client,last,current);
  await checkReceipt(client,first,current);
  await checkReceipt(client,{windowId:current.windowId},current);
  current=await submit(client,current);
  await checkReceipt(client,restart,current,null,true);
  for(let i=0;i<3;i++)current=await submit(client,current);
  const next={windowId:current.windowId},fresh=await post(client,next,'restart').then(read);
  await checkReceipt(client,restart,fresh);
  await checkReceipt(client,next,fresh,null,true);
});

test('VIEW-001: incomplete or non-contiguous seat deltas freeze in the affected week, not on the next read',async()=>{
  for(const fault of ['missing delivery','duplicate delivery','same length duplicate seq','reordered','missing tail','renumbered gap']){
    let injected=false;
    const broken=await startReliefServer(0,{engine:{advanceBy,projectEvents(world,seat,after){
      const rows=projectEvents(world,seat,after) as {kind:string;seq:number}[];
      if(world.state.weekIndex!==3)return rows;
      const index=rows.findIndex(row=>row.kind==='delivered');
      if(index<1||index>=rows.length-1)return rows;
      injected=true;
      const delivery=rows[index]!;
      switch(fault){
        case 'missing delivery': rows.splice(index,1); break;
        case 'duplicate delivery': rows.splice(index,0,delivery); break;
        case 'same length duplicate seq': rows[index-1]=delivery; break;
        case 'reordered': rows.splice(index-1,2,delivery,rows[index-1]!); break;
        case 'missing tail': rows.pop(); break;
        case 'renumbered gap': rows.splice(index,1); for(const row of rows.slice(index))row.seq--; break;
      }
      return rows;
    }}});
    try{
      const {client,view}=await enter(`http://127.0.0.1:${broken.port}`),first=decision(view,12);
      const third=await submit(client,await post(client,first).then(read)),pending=decision(third);
      await reject(await post(client,pending),500,'INTERNAL_ERROR');
      expect(injected).toBeTrue();
      const frozen={...third,frozen:true,maxAmount:0,duty:{...third.duty,actions:[]}};
      expect(await refresh(client)).toEqual(frozen);
      await checkReceipt(client,pending,frozen);
      await checkReceipt(client,first,frozen,third.reports[0]!);
      await reject(await post(client,{...pending,amount:1},'receipt'),409,'ID_CONFLICT');
      await reject(await post(client,decision(third)),409,'ORDER_FROZEN');
    }finally{await broken.stop(true);}
  }
});

test('VIEW-001: a projected rejection is recoverable and distinct equal-amount facts are not deduplicated',async()=>{
  // Exercise the adapter with an authorized rejection and two independent arrivals.
  // The default scenario does not itself publish this combination.
  const injected=await startReliefServer(0,{engine:{advanceBy,projectEvents(world,seat,after){
    const rows=projectEvents(world,seat,after) as {kind:string;seq:number;data:{id?:string}}[];
    if(world.state.weekIndex!==3)return rows;
    const arrival=rows.find(row=>row.kind==='delivered')!;
    return rows.map(row=>{
      if(row.kind==='accepted')return {...row,kind:'rejected',data:{id:row.data.id}};
      if(row.kind==='dispatched')return {...arrival,seq:row.seq};
      return row;
    });
  }}});
  try{
    const {client,view}=await enter(`http://127.0.0.1:${injected.port}`);
    const third=await submit(client,await submit(client,view,12)),request=decision(third,1);
    const fourth=await post(client,request).then(read);
    const report={week:3,order:'rejected' as const,dispatched:[],delivered:[12,12],need:3,paid:3,remaining:null};
    expect(fourth.reports[2]).toEqual(report);
    await checkReceipt(client,request,await submit(client,fourth),report);
  }finally{await injected.stop(true);}
});

test('expired bindings require an explicit same-origin empty POST; queries do not change eviction order',async()=>{
  const small=await startReliefServer(0,{maxSessions:2});
  try{
    const origin=`http://127.0.0.1:${small.port}`;
    const {client,view}=await enter(origin),first=decision(view,12),second=await post(client,first).then(read);
    const live=await enter(origin);
    await checkReceipt(client,first,second,second.reports[0]!);
    const newest=await enter(origin);
    await reject(await getView(client),410,'SESSION_EXPIRED');
    await reject(await post(client,first,'receipt'),403,'denied');
    await reject(await post(client,first),403,'denied');
    await reject(await post(client,{windowId:view.windowId},'restart'),403,'denied');
    await reject(await post({...client,cookie:''},{},'new'),403,'denied');
    await reject(await post(live.client,{},'new'),403,'denied');
    for(const body of [null,'{',[],{windowId:view.windowId},{id:first.id}])
      await reject(await post(client,body,'new'),400,'invalid');
    for(const headers of [{cookie:client.cookie},{cookie:client.cookie,origin:base}])
      await reject(await fetch(origin+'/api/new',{method:'POST',body:'{}',headers:{...headers,'content-type':'application/json'}}),403,'denied');
    await reject(await getView(client),410,'SESSION_EXPIRED');
    expect(await refresh(live.client)).toEqual(live.view);
    expect(await refresh(newest.client)).toEqual(newest.view);
    const response=await post(client,{},'new'),cookie=response.headers.get('set-cookie')!.split(';')[0]!;
    const fresh=await read(response);
    expect(cookie).not.toBe(client.cookie);
    expect(fresh.windowId).not.toBe(view.windowId);
    expect(fresh).toEqual({...view,windowId:fresh.windowId});
    await checkReceipt({origin,cookie},first,fresh);
    await reject(await getView(client),410,'SESSION_EXPIRED');
    await reject(await post({origin,cookie},{},'new'),403,'denied');
  }finally{await small.stop(true);}
});

test('same host cookie jar keeps independent bindings on different ports',async()=>{
  const other=await startReliefServer(0);
  try{
    const a=await enter(),origin=`http://127.0.0.1:${other.port}`;
    const response=await getView({...a.client,origin}),cookie=response.headers.get('set-cookie')!.split(';')[0]!;
    const b=await read(response);
    expect(cookie.split('=')[0]).not.toBe(a.client.cookie.split('=')[0]);
    const jar=`${cookie}; ${a.client.cookie}`,left={origin:base,cookie:jar},right={origin,cookie:jar};
    const first=decision(a.view,12),second=await post(left,first).then(read);
    await checkReceipt(right,first,b);
    expect(await refresh(right)).toEqual(b);
    expect(await refresh(left)).toEqual(second);
  }finally{await other.stop(true);}
});
