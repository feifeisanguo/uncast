import { expect, test } from 'bun:test';
import { campaignPath, createCommons } from '../simulator/commons.ts';
import type { CampaignRequest, CampaignResponse, Choice, Front, PickOrder } from '../web/campaign.ts';

const yellow='f609', han='f132';
const solo={op:'create',seat:yellow,name:'张角',multiplayer:false} as const;
const view={op:'view'} as const, register={op:'register'} as const;

// Real campaign handler and loader, independent cookie jars, no listener or wall-clock deadlines.
function lobby(){
  let now=0;
  const api=createCommons({clock:()=>now});
  const port=49152+Math.floor(Math.random()*16384), base=`http://127.0.0.1:${port}`;
  function client(){
    let cookie='';
    async function post(input:unknown,status=200){
      const body=JSON.stringify(input);
      const response=await api(new Request(base+campaignPath,{method:'POST',body,headers:{
        origin:base,cookie,'content-type':'application/json','content-length':String(new TextEncoder().encode(body).byteLength),
      }}),base,port);
      expect(response.status).toBe(status);
      cookie=response.headers.get('set-cookie')?.split(';')[0]??cookie;
      const data=await response.json() as CampaignResponse;
      if(status!==200){
        expect(Object.keys(data)).toEqual(['error']);
        expect(data.error).toBeString();
      }
      if(data.table?.historical){
        expect(JSON.stringify(data)).not.toMatch(/"(?:deathYear|deathMonth|end|endMonth|pool|lifespan|worldSeed|token)":|诸葛亮|颜良/);
      }
      return data;
    }
    async function game(input:CampaignRequest=view){
      const {table}=await post(input);
      expect(table?.historical).toBeTrue();
      expect(table?.game).toBeTruthy();
      return table!.game!;
    }
    return {post,game};
  }
  return {client,advance:(ms:number)=>{now+=ms;}};
}

function pick(v:Front,match:(choice:Choice)=>boolean):PickOrder {
  const choice=v.choices.find(match);
  if(!choice)throw Error(`缺少令笺 ${v.window}: ${match}`);
  return {id:choice.id};
}
const lock=(v:Front,...orders:PickOrder[])=>({op:'lock',window:v.window,orders} as const);
const boat=(v:Front)=>v.works!.nodes.find(n=>n.id==='boat1');
const hill=(v:Front)=>v.works!.nodes.find(n=>n.id==='hill1');
const student=(v:Front)=>v.mentorship!.commanders.find(p=>p.unitId==='army.c8');

function opening(v:Front,ruler:string){
  expect(v).toMatchObject({phase:'month',window:'M2.0',seq:0,week:0});
  expect(v.objective).toContain('第 360 月');
  expect(v.history).toMatchObject({year:184,ruler});
  expect(v.history!.people).toHaveLength(237);
  expect(v.history!.people.every(p=>p.appearYear<=184&&p.death===null)).toBeTrue();
  expect(v.works!.nodes).toHaveLength(18);
  expect(v.choices.filter(c=>c.group==='研习')).toHaveLength(6);
  expect(v.mentorship!.courses).toEqual([]);
}

test('WORLD-001 / VIEW-001: historical 只在创建时显式启用，同一大厅的单机长短局互不串用',async()=>{
  const {client}=lobby(), old=client(), era=client();
  for(const historical of [false,'true',1,null])await era.post({...solo,historical},400);
  const short=(await old.post(solo)).table!;
  expect(short).not.toHaveProperty('historical');
  expect(short.game!.objective).toContain('第 36 月');
  for(const key of ['history','works','mentorship'])expect(short.game).not.toHaveProperty(key);
  expect(short.game!.choices.some(c=>c.group==='研习')).toBeFalse();
  const long=(await era.post({...solo,historical:true})).table!;
  expect(long).toMatchObject({seat:yellow,host:true,multiplayer:false,historical:true});
  opening(long.game!,'张角');
  await era.post(register,403);
  await era.post({...view,historical:true},400);
  expect((await era.post(view)).table).toEqual(long);
  expect((await old.post(view)).table).toEqual(short);
  expect((await old.post(register)).people).toHaveLength(857);
  const study=pick(long.game!,c=>c.name.includes('轻舟操桨'));
  await old.post(lock(short.game!,study),409);
  const week=await era.game(lock(long.game!,study));
  expect(week).toMatchObject({window:'W0.0',seconds:0});
  let next=await era.game(lock(week));
  for(let i=0;i<8&&next.phase==='battle';i++)next=await era.game(lock(next));
  expect(next.seq).toBe(1);
  expect(boat(next)).toMatchObject({progress:25,active:true});
  expect((await old.post(lock(short.game!))).table!.game).not.toHaveProperty('works');
},30000);

async function pair(){
  const {client,advance}=lobby(), a=client(), b=client();
  const host=(await a.post({...solo,multiplayer:true,historical:true})).table!;
  expect(host).toMatchObject({historical:true,seat:yellow,host:true,game:null});
  const join={op:'join',code:host.code,seat:han,name:'何进'} as const;
  await b.post({...join,historical:true},400);
  const guest=(await b.post(join)).table!;
  expect(guest).toMatchObject({historical:true,seat:han,host:false,code:host.code,game:null});
  expect((await b.post(view)).table).toEqual(guest);
  await b.post({op:'start'},403);
  await a.post(register,403);
  await b.post(register,403);
  const x=await a.game({op:'start'}), y=await b.game();
  opening(x,'张角');opening(y,'何进');
  expect(x.cities.find(c=>c.id==='c24')!.details).toBeUndefined();
  expect(y.cities.find(c=>c.id==='c6')!.details).toBeUndefined();
  expect(y.works!.nodes).toEqual(x.works!.nodes);
  return {a,b,x,y,advance};
}

test('NET-001: 逾期未锁的旧窗不能补交，也不能顶替另一个席位的回执',async()=>{
  const {a,b,x,y,advance}=await pair();
  const submit=lock(x);
  expect((await a.game(submit)).locked).toBeTrue();
  advance(y.seconds*1000);
  await b.post(lock(y),409);
  expect(await a.game(submit)).toMatchObject({window:'W0.0',seq:0});
  expect(await b.game()).toMatchObject({window:'W0.0',seq:0,locked:false});
},30000);

test('NET-001 / CLOCK-001 / ECO-014 / VIEW-001: 两席同场研习、移驻、授业和造舰，按席发布且重试不重结',async()=>{
  const {a,b,x,y}=await pair();
  const study=lock(x,pick(x,c=>c.name.includes('轻舟操桨')));
  const waiting=await a.game(study);
  expect(waiting).toMatchObject({locked:true,phase:'waiting',seq:0});
  expect(await a.game(study)).toEqual(waiting);
  expect(await a.game()).toEqual(waiting);
  await a.post(lock(x),409);
  expect(await b.game()).toEqual(y);
  await b.game(lock(y,pick(y,c=>c.name.includes('负粮越岭'))));
  let left=await a.game(), right=await b.game();
  expect(left.window).toBe('W0.0');
  expect(boat(left)).toMatchObject({progress:0,active:false});
  expect(await a.game(study)).toEqual(left);
  await a.post(lock(x),409);

  async function step(first:PickOrder[]=[],second:PickOrder[]=[]){
    expect(right.window).toBe(left.window);
    const request=lock(left,...first);
    await a.game(request);
    await b.game(lock(right,...second));
    // Only submit to an active W4 seat; the other may be waiting or in the same wave.
    for(let i=0;i<8;i++){
      left=await a.game();right=await b.game();
      if(left.phase!=='battle'&&right.phase!=='battle')break;
      if(left.phase==='battle')await a.game(lock(left));
      if(right.phase==='battle')await b.game(lock(right));
    }
    expect(left.phase).toMatch(/^(week|month)$/);
    expect(right).toMatchObject({phase:left.phase,window:left.window,week:left.week,seq:left.seq});
    return request;
  }

  await step([pick(left,c=>c.name==='移驻'&&c.unit==='army.c8'&&c.target==='c6')]);
  expect(boat(left)?.progress).toBe(25);
  expect(hill(right)?.progress).toBe(25);
  await step();
  expect(left.week).toBe(2);
  expect(boat(left)?.progress).toBe(50);
  expect(student(left)).toMatchObject({name:'张梁',cityId:'c6',skill:null});
  await step([pick(left,c=>c.group==='授业'&&c.unit==='army.c8'&&c.teacher==='army.c6')]);
  expect(boat(left)?.progress).toBe(75);
  expect(left.mentorship!.courses).toEqual([{teacherUnitId:'army.c6',studentUnitId:'army.c8',startWeek:2}]);
  expect(student(left)?.skill).toBeNull();
  expect(right.mentorship!.courses).toEqual([]);
  await step();
  expect(left).toMatchObject({phase:'month',week:4,seq:5});
  expect(boat(left)).toMatchObject({unlocked:true,progress:100});
  expect(left.reports.some(r=>r.category==='工艺'&&r.text.includes('轻舟操桨'))).toBeTrue();
  expect(right.reports.some(r=>r.text.includes('轻舟操桨'))).toBeFalse();
  expect(hill(right)).toMatchObject({unlocked:true,progress:100});
  expect(boat(right)).toMatchObject({unlocked:false,progress:0});
  expect(hill(left)).toMatchObject({unlocked:false,progress:0});
  expect(left.mentorship!.courses).toEqual([]);
  expect(student(left)).toMatchObject({skill:'文化',technique:'太平要术',teacherUnitId:'army.c6',completedWeek:3});
  expect(left.history!.people.find(p=>p.id===609)?.death).toBeNull();
  expect(left.history!.people.find(p=>p.id===174)?.death).toMatchObject({year:184,month:2});
  await step();
  expect(left.window).toBe('W0.4');
  const build=pick(left,c=>c.name==='造船 · 走舸'&&c.unit==='army.c19');
  const train=pick(right,c=>c.name==='专兵 · 山卒'&&c.unit==='army.c10');
  const receipt=await step([build],[train]);
  expect(left.seq).toBe(6);
  expect(left.reports.some(r=>r.category==='军备'&&r.text.includes('走舸')&&r.text.includes('180 金'))).toBeTrue();
  expect(right.reports.some(r=>r.category==='军备'&&r.text.includes('走舸'))).toBeFalse();
  expect(left.works!.equipped).toEqual([{unitId:'army.c19',gearId:'skiff'}]);
  expect(right.works!.equipped).toEqual([{unitId:'army.c10',gearId:'hillGuard'}]);
  expect(JSON.stringify(left)).not.toContain('army.c10"');
  expect(JSON.stringify(right)).not.toMatch(/army\.c(?:6|8|19)"/);
  expect(await a.game(receipt)).toEqual(left);
  await a.post({...receipt,orders:[]},409);
  expect(await a.game()).toEqual(left);
  expect(await b.game()).toEqual(right);
  await a.post(register,403);
  await b.post(register,403);
},30000);
