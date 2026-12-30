import {expect,test} from 'bun:test';
import {domainInputs} from '../engine/core/queries.ts';
import {loadRuleset} from '../simulator/loader.ts';
import {digest} from '../simulator/cli.ts';
import type {Action,Context,Frame,Notice,Params} from '../protocol/domain.ts';
import type {Intent,Phase,Seat} from '../protocol/model.ts';
import {canonical} from '../engine/core/canonical.ts';
import {initControls} from '../engine/rules/conquest.ts';
import {courtStep,initCourt} from '../engine/rules/court.ts';
import {verifyRosters} from '../engine/rules/roster.ts';
import {life,rankSuccessors,sampleCards,weighInterest} from '../engine/rules/life.ts';

const rules=await loadRuleset('.','standard',digest);
const player=(id:string,factionId='north',cityId='N'):Seat=>({id,factionId,cityId,characterId:`p.${id}`,weeklyActionLimit:2,
  controller:'human',...factionId==='neutral'?{}:{role:'general'}});
const free=(id:string,cityId='A')=>player(id,'neutral',cityId);
const city=(id:string,ownerId:string)=>({id,ownerId,capitalId:id,agriculture:0,commerce:0,grain:100,gold:80,cityMorale:60,
  citySecurity:60,alienation:0,shortage:false,populationPersons:357});
const road=(from:string,to:string)=>({id:`${from}.${to}`,from,to,open:true,cost:1,penalty:0});
const offices:Seat[]=[{...player('a'),role:'ruler'},player('b'),player('c')];
function setup(seats:Seat[]=offices,cities=[city('N','north'),city('S','south'),...['A','B','X'].map(id=>city(id,'neutral'))]) {
  const world:Frame={worldId:'life',worldSeed:'trial',cities,roads:[road('A','X'),road('B','X')],seats:structuredClone(seats),
    controls:initControls(cities),rosters:[],units:[],weekIndex:0,letters:{},randomProfile:'zero',remaining:seats.map(s=>({seatId:s.id,points:2}))};
  const h={world,s:life.init(world),events:[] as Notice[],orders:[] as Intent[],inputs:[] as Notice[],
    domains:{} as Record<string,unknown>,court:initCourt(world),gameplay:rules.gameplay,
    run(phase:Phase,weekIndex:number,action?:string,args:Params={},seatId='a',sequence=1) {
      const actor=action?world.seats.find(x=>x.id===seatId)!:null;
      const i:Action|null=action?{kind:'act',action,domain:'life',args,weekIndex,seatId,sequence,intentId:`${seatId}.${action}.${weekIndex}.${sequence}`}:null;
      const ctx:Context={phase,weekIndex,actor,world,orders:h.orders,states:domainInputs('life',h.domains,{court:h.court,gameplay:h.gameplay},[]),events:h.inputs,lockedIds:[],besiegedIds:[],hungryIds:[]};
      const before=canonical(h.s),w=canonical(world),result=life.apply(h.s,ctx,i);
      expect(canonical(h.s)).toBe(before);
      if(result.reject) {
        expect(canonical(world)).toBe(w);expect(canonical(result.state)).toBe(before);expect(result.events).toEqual([]);
      }
      h.events.push(...result.events);h.s=result.state;
      canonical(result);return result;
    },
    get(id='a'){return h.s.lives.find(l=>l.id===`p.${id}`)!;},
    view(id='a'){return life.view(h.s,world.seats.find(s=>s.id===id)!,world);},
    notices(kind:string){return h.events.filter(e=>e.kind===kind);},
  };
  return h;
}
const choice=(cardId:string,sequence:number):Intent=>({kind:'choose',cardId,sequence,weekIndex:11,seatId:'a',intentId:`pick.${sequence}`});
const confirm=(sourceEventId:string,pathId:string):Notice=>({kind:'seasonFactConfirmed',ledger:'relationship',
  data:{characterId:'p.a',seasonId:0,sourceEventId,pathId}});

test('LIFE-001 一人一生：出身仅一次，拒绝换牌，换托管不发第二份实物',()=>{
  const h=setup();
  h.run('M0',0,'origin',{originId:'healer'});h.run('M0',0);
  h.get().flags.push('heldWatch');h.world.seats[0]!.controller='ai';h.run('M0',4);
  expect(h.get().originId).toBe('healer');expect(h.get().flags).toEqual(['origin.healer','heldWatch']);
  expect(h.get().relicIds).toEqual(['token.p.a']);expect(h.notices('lifeOpened')).toHaveLength(3);
  expect(h.run('M0',8,'origin',{originId:'scribe'}).reject).toBe('originLocked');
  expect(h.run('M0',8,'origin',{originId:'freeGold'}).reject).toBe('lifeEffectForbidden');
  expect(canonical(h.view('b'))).not.toContain('healer');
});

test('LIFE-002 权重正数、去重、短组和无放回；缺点位中止，不降档',()=>{
  const pool=[{id:'d',weight:6},{id:'b',weight:9},{id:'a',weight:9},{id:'c',weight:8},{id:'e',weight:0}];
  for(const profile of ['low','zero'] as const) {
    expect(sampleCards([...pool,pool[1]!],profile,()=>{throw Error('unexpected');}).map(c=>c.id)).toEqual(['a','b','c']);
    expect(sampleCards(pool.slice(0,2),profile).map(c=>c.id)).toEqual(['b','d']);
  }
  const totals:number[]=[];
  expect(sampleCards(pool,'full',(_,n)=>{totals.push(n);return n-1;}).map(c=>c.id)).toEqual(['d','c','b']);
  expect(totals).toEqual([32,26,18]);
  expect(()=>sampleCards(pool,'full')).toThrow('ROLL_UNREGISTERED');
});

test('G42 原 choose：无效 x 后 b 锁定，再改 a 无效；丢弃 C6 候选后原输入重试一次',()=>{
  const h=setup();h.run('M0',0);h.run('W0',10,'preset',{first:'x',second:'c',third:'b'});
  const before=h.s;h.orders=[choice('a',3),choice('b',2),choice('x',1)];
  const failed=h.run('C5',11);h.s=before;h.orders.reverse();
  const retry=h.run('C5',11);expect(retry).toEqual(failed);
  expect(h.get().ranks.civil).toBe(1);expect(h.get().offers[0]?.answer?.cardId).toBe('b');
  expect(h.run('C5',11).events).toEqual([]);expect(h.get().offers).toHaveLength(1);
  const observer=h.view('b');h.s=before;
  h.inputs=[{kind:'pathDeadline',ledger:'authority',data:{offerId:'path.0.p.a',sequence:2}}];
  h.run('C5',11);expect(h.get().offers[0]?.answer?.cardId).toBe('c');expect(h.view('b')).toEqual(observer);
  expect(canonical(h.view())).not.toContain('sourceEventId');expect(canonical(h.view())).not.toContain('rolls');
});

test('G42 新动作拒绝不锁；挂起不消费牌序、随机序号或默认项',()=>{
  const h=setup([player('a')]);h.run('M0',0);
  expect(h.run('C5',11,'choose',{cardId:'x'}).reject).toBe('invalidChoice');
  expect(h.run('C5',11,'choose',{cardId:'b',offerId:'foreign'}).reject).toBe('invalidChoice');
  h.run('C5',11,'choose',{cardId:'b'},'a',2);
  expect(h.run('C5',11,'choose',{cardId:'a'},'a',3).reject).toBe('invalidChoice');
  h.run('C5',11);expect(h.get().ranks.civil).toBe(1);
  h.world.randomProfile='full';h.get().deckIndex=7;h.domains.war={campaigns:[{seatId:'a',ended:false}]};
  expect(h.run('C5',23).events).toEqual([]);expect(h.get().deckIndex).toBe(7);expect(h.get().offers).toHaveLength(1);
  expect(canonical(h.view())).not.toContain('offers');
});

test('LIFE-002/003 政治挂起只拦截绑定人物，解除后下一季恢复发牌',()=>{
  const h=setup([player('a'),player('b')]);h.run('M0',0);
  h.domains.politics={suspended:[{seatId:'a',characterId:'p.a',factionId:'north'},{seatId:'b',characterId:'old',factionId:'north'}]};
  h.run('C5',11);
  expect(h.get('a').offers).toHaveLength(0);
  expect(h.get('b').offers).toHaveLength(1);
  h.domains.politics={suspended:[]};h.run('C5',23);
  expect(h.get('a').offers).toHaveLength(1);
});

test('LIFE-009 当季实证去重；武 24 封顶和名号上限，融合不升两派且不再供应',()=>{
  const h=setup([player('a')]);h.run('M0',0);const l=h.get();
  l.flags.push('heldWatch');l.ranks.martial=3;l.ranks.virtue=2;l.titles=['甲','乙','丙'];
  h.inputs=[confirm('one','martial'),confirm('one','martial'),confirm('two','martial')];
  h.orders=[choice('a',1)];h.run('C5',11);
  expect(h.get().offers[0]!.cards[0]!.weight).toBe(24);expect(h.get().ranks.martial).toBe(4);
  expect(h.get().titleBonusPermille).toBe(150);expect(h.get().titles).toContain('百战将');
  const ranks=h.get().ranks;h.run('C5',23,'choose',{cardId:'ab',optionId:'unite'});h.run('C5',23);
  expect(h.get().ranks).toEqual(ranks);expect(h.get().flags).toContain('jointRule');expect(h.notices('reliefClue')).toHaveLength(1);
  h.run('C5',35);expect(h.get().offers.at(-1)!.cards.map(c=>c.id)).not.toContain('ab');
  h.get().ranks={martial:4,civil:4,virtue:4,trade:4,risk:4};expect(h.run('C5',47).events).toEqual([]);
});

test('LIFE-002/003/004/009 选包权重、融合、名号与传承共用原牌表',()=>{
  const h=setup([player('a'),player('b')]);
  const cards=rules.gameplay!.paths!.cards.map(c=>c.path==='martial'?{...c,id:'z',flag:'patrol',title:'巡守'}:c);
  h.gameplay={paths:{cards,base:7,perFact:3,factCap:1,flagBonus:2}};
  h.run('M0',0);h.get().ranks.martial=3;h.get().ranks.virtue=2;
  h.get().flags.push('patrol','heldWatch');
  h.inputs=[confirm('first','martial'),confirm('second','martial')];
  expect(h.run('C5',11,'choose',{cardId:'a'}).reject).toBe('invalidChoice');
  expect(h.run('C5',11,'choose',{cardId:'z'}).reject).toBeUndefined();
  const original=h.get().offers[0]!.cards;
  expect(original.map(c=>[c.id,c.weight])).toEqual([['z',12],['ab',7],['b',7]]);
  h.inputs=[confirm('new','risk')];h.run('C5',11);
  expect(h.get().offers[0]!.cards).toEqual(original);
  expect(h.get().titles).toEqual(['巡守']);expect(h.get().ranks.martial).toBe(4);
  expect(h.run('W0',12,'bequeath',{heirId:'p.b',flagId:'heldWatch'}).reject).toBe('unavailable');
  expect(h.run('W0',12,'bequeath',{heirId:'p.b',flagId:'patrol'}).reject).toBeUndefined();
  h.run('C1',15,'trialDeath',{confirm:true});h.run('C1',15);
  expect(h.get('b').flags).toContain('patrol');expect(h.get('b').flags).not.toContain('heldWatch');
});

test('LIFE-002 缺少命途、非法权重或融合占名不回退、不发牌',()=>{
  const h=setup([player('a')]),paths=rules.gameplay!.paths!;
  h.run('M0',0);h.gameplay=undefined;
  expect(()=>h.run('C5',11)).toThrow('MISSING_HOOK:C5.paths');
  for(const patch of [{base:0},{perFact:-1},{factCap:1.5},{flagBonus:NaN},{cards:[]},
    {cards:paths.cards.map((c,i)=>i?c:{...c,id:'ab'})}]) {
    h.gameplay={paths:{...paths,...patch}};
    expect(()=>h.run('C5',11)).toThrow('INVALID_PATHS');
  }
  expect(h.get().deckIndex).toBe(0);expect(h.notices('pathsOffered')).toEqual([]);
});

test('LIFE-008 私有权衡 3/5/2 与 6/1/3；未知不猜测，不改变物资',()=>{
  const h=setup();h.run('M0',0);const before=life.totals!(h.s),view=h.view('b');
  h.run('M1',0,'interest',{requestId:'r',honor:3,home:5,gain:2});
  const terms={requestId:'s',honor:6,home:1,gain:3};
  expect(h.run('M1',0,'interest',terms).reject).toBe('ID_CONFLICT');
  h.run('M1',0,'interest',terms,'a',2);
  expect(h.run('M1',0,'interest',terms,'a',2).events).toEqual([]);
  expect(h.get().interests.map(r=>r.ranking.map(x=>[x.choiceId,x.interest]))).toEqual([[['stay',5],['transfer',0]],[['transfer',8],['stay',1]]]);
  expect(h.view('b')).toEqual(view);expect(life.totals!(h.s)).toEqual(before);
  expect(h.run('M1',0,'interest',{requestId:'bad',honor:-1,home:5,gain:6},'a',3).reject).toBe('invalidMotive');
  expect(weighInterest({honor:3,home:5,gain:2},[{choiceId:'x',honor:null,home:0,gain:-1}])[0]!.interest).toBe(-2);
});

test('LIFE-004/006 任职与受托分离；同分看支持，死者不复活，无授权目标不能死亡',()=>{
  const h=setup();h.run('M0',0);h.get().fame=83;h.get('c').familyFame=12;h.get().flags.push('heldWatch');
  h.run('W0',1,'bequeath',{heirId:'p.c',relicId:'token.p.a',flagId:'heldWatch'});
  expect(h.run('C1',3,'trialDeath',{confirm:true,characterId:'p.b'}).reject).toBe('outOfScope');
  expect(h.run('C1',3,'trialDeath',{confirm:false}).reject).toBe('outOfScope');
  h.run('C1',3,'trialDeath',{confirm:true});
  const ranked=rankSuccessors([{characterId:'p.c',kin:true,politicalMerit:40,supportWeight:3},
    {characterId:'p.b',kin:false,politicalMerit:200,supportWeight:10}]);
  expect(ranked.map(r=>[r.characterId,r.score])).toEqual([['p.b',40],['p.c',40]]);
  h.inputs=ranked.map(r=>({kind:'successionEligible',ledger:'authority',data:{officeId:'a',...r}}));
  h.get('b').politicalMerit=200;h.get('c').politicalMerit=40;
  h.run('C1',3);h.run('C1',3);expect(h.notices('lifeArchived')).toHaveLength(1);
  expect(h.get('c').fame).toBe(45);expect(h.get('c').relicIds).toEqual(['token.p.c','token.p.a']);
  expect(h.get().relicIds).toEqual([]);expect(h.get('b').relicIds).toEqual(['token.p.b']);
  expect(h.world.seats[1]?.role).toBe('general');h.run('M0',4);h.run('W0',4);expect(h.world.seats[1]?.role).toBe('ruler');
  expect(h.run('M0',8,'origin',{originId:'healer'}).reject).toBe('outOfScope');expect(h.notices('lifeOpened')).toHaveLength(3);
  expect(canonical(h.view())).not.toContain('heldWatch');
});

test('G23 无继承者入口，明确接手 AI 在野，竞争败者继续观战，旧席不留私情或赠兵',()=>{
  const h=setup([offices[0]!,{...free('b'),controller:'ai'},player('c')]);h.run('M0',0);
  h.get().politicalMerit=90;h.get().flags.push('secret');h.get('b').flags.push('sharedMeal');
  h.run('C1',3,'trialDeath',{confirm:true});h.run('C1',3,'trialDeath',{confirm:true},'c');h.run('C1',3);
  expect(h.view()).toMatchObject({mode:'observe',available:['p.b']});expect(h.world.remaining[0]?.points).toBe(0);
  expect(h.run('W0',4,'resume',{characterId:'p.a'}).reject).toBe('unavailable');
  h.run('W0',4,'resume',{characterId:'p.b'},'c');h.run('W0',4,'resume',{characterId:'p.b'});h.run('W0',4);
  expect(h.world.seats.filter(x=>x.characterId==='p.b').map(x=>x.id)).toEqual(['a']);
  expect(h.view()).toMatchObject({characterId:'p.b',relicIds:['token.p.b'],privateTroops:0});
  expect(canonical(h.view())).not.toContain('secret');expect(h.view('c')).toMatchObject({mode:'observe',available:[]});
  expect(h.world.remaining[0]!.points).toBe(2);expect(h.get('b').politicalMerit).toBe(0);
  expect(h.run('W0',5,'resume',{characterId:'p.b'},'c').reject).toBe('unavailable');
});

test('G40 联动 court C4 首次查实 45→53；待审 45，重放零增；C6 法理连续两月与势力目标',()=>{
  for(const review of [true,false]) {
    const h=setup(offices,Array.from({length:10},(_,n)=>city(`t${n}`,n<6?'north':n<8?'south':'neutral')));
    h.run('M0',0);h.get().politicalMerit=45;h.get().defenses=['guarded'];h.run('C6',3);
    expect(h.s.world?.status).toBe('continuing');
    const court=initCourt(h.world);court.merits=[{characterId:'p.a',politicalMerit:45}];
    court.scores.find(f=>f.factionId==='south')!.credibility=62;h.court=court;
    court.cases.push({kind:'incident',incidentId:'spy',weekIndex:4,actorId:'south',victimId:'north',loss:1,release:'private',
      proof:review?{holderId:'a',characterId:'p.a',establishedWeekIndex:5,responsibilityId:'hidden',grant:null,appliedMonthIndex:null,reviewed:false,publicFactId:null}:null});
    h.inputs=courtStep(court,'C4',7,h.world,[],[]).events;h.run('C4',7);h.run('C4',7);h.run('C6',7);h.run('C6',7);
    expect(h.get().politicalMerit).toBe(review?53:45);expect(h.get().achieved).toBe(review);
    expect(h.s.world).toEqual({monthId:2,status:'dominance',leaders:['north']});
    expect(h.s.outcomes).toContainEqual({factionId:'south',achieved:true});expect(h.notices('worldOutcome')).toHaveLength(2);
    expect(canonical(h.view('b'))).not.toContain('spy');
  }
});

test('LIFE-007 仅算合法归属，失去门槛清连续记录，截止并列不破平，死亡封存',()=>{
  const h=setup();h.run('M0',0);h.get().politicalMerit=55;h.get().defenses.push('once');
  h.run('C1',3,'trialDeath',{confirm:true});h.run('C1',3);expect(h.get().achieved).toBe(true);
  h.world.controls.forEach(c=>{c.militaryControlId='north';});h.s.deadlineMonth=36;h.run('C6',143);
  expect(h.s.world).toEqual({monthId:36,status:'deadline',leaders:['north','south']});
  expect(h.notices('personalOutcome')).toHaveLength(3);
});

function occupy() {
  const h=setup([free('a'),player('b')]);h.run('M0',0);
  const before=h.view('b');
  expect(h.run('W0',0,'recruit',{cityId:'A',batches:1}).delta).toEqual({gold:-30});
  expect(h.run('W0',0,'fort',{cityId:'A'}).delta).toEqual({gold:-20});
  expect(life.totals!(h.s)).toEqual({people:100,food:30,gold:10});
  expect(h.world.cities.find(x=>x.id==='A')).toMatchObject({populationPersons:257,grain:100,gold:80});
  h.run('W2',0);h.run('W5',0);h.run('W0',1,'occupy',{cityId:'X'});h.run('W1',1);
  expect(h.s.holdings).toHaveLength(0);h.run('W2',1);h.run('W5',1);
  expect(h.s.holdings[0]).toMatchObject({cityId:'X',interimHolderId:'p.a',since:1,retained:null});
  expect(h.view('b')).toEqual(before);
  expect(h.run('W0',2,'found',{cityId:'X'}).reject).toBe('foundingUnavailable');
  for(const w of [2,3]) {h.run('W2',w);h.run('W5',w);}
  h.run('C1',3);expect(h.s.holdings[0]?.retained).toBe(3);h.run('M0',4);
  expect(h.run('W0',4,'found',{cityId:'X'}).reject).toBeUndefined();
  expect(h.run('W0',4,'found',{cityId:'X'}).events).toEqual([]);
  expect(h.run('W0',4,'found',{cityId:'X'},'a',2).reject).toBe('foundingUnavailable');
  return h;
}

test('G37 一张凭单、原号军籍、无补发；核准后 M4 仍无权，W0 才换席',()=>{
  const h=occupy(),id=h.get().army!.unit.id,roster=h.get().army!.roster;
  expect(h.notices('independentOrdered')).toHaveLength(4);
  for(const w of [4,5,6,7]) {h.run('W2',w);h.run('W5',w);}
  h.run('C1',7);h.run('C1',7);expect(h.notices('factionFounded')).toHaveLength(1);
  expect(h.s.holdings).toEqual([]);expect(life.totals!(h.s)).toEqual({people:0,gold:10,food:6});
  expect(h.world.units[0]).toMatchObject({id,troopCount:100,cityId:'X'});expect(h.world.rosters).toEqual([roster]);
  verifyRosters(h.world.units,h.world.rosters);expect(h.world.letters).toEqual({});
  const factionId=h.get().foundedId!;
  expect(h.world.controls.find(c=>c.cityId==='X')).toMatchObject({militaryControlId:factionId,legalOwnerId:factionId,administrationId:factionId});
  h.run('M0',8);h.run('M4',8);expect(h.world.seats[0]?.role).toBeUndefined();h.run('W0',8);
  expect(h.world.seats[0]).toMatchObject({factionId,role:'ruler',cityId:'X'});
});

test('G37 失控重占须重保留，不能复用申请；99 人不建势力，不丢人口',()=>{
  for(const loss of ['contest','strength']) {
    const h=occupy();
    if(loss==='contest') {
      h.inputs=[{kind:'cityContested',ledger:'authority',data:{cityId:'X'}}];h.run('W5',4);h.inputs=[];h.run('W5',5);
      expect(h.s.holdings[0]).toMatchObject({since:5,retained:null,petition:null});
    } else {
      const a=h.get().army!;a.unit.troopCount=99;a.unit.deserted=1;a.roster.cohorts[0]!.troopCount=99;
    }
    h.run('C1',7);expect(h.notices('factionFounded')).toHaveLength(0);expect(h.world.units).toEqual([]);
    expect(h.s.holdings[0]).toMatchObject({retained:7,petition:null});expect(life.totals!(h.s).people).toBe(100);
  }
});

test('LIFE-010 同抵空城争夺与反序一致；守军撤走也不能追认空城',()=>{
  for(const guard of [true,false]) for(const reverse of [false,true]) {
    const h=setup([free('a'),free('b','B')]);h.run('M0',0);
    if(guard) h.world.units.push({id:'guard',ownerId:'neutral',rationLineId:'g',cityId:'X',troopCount:1,morale:60,routed:0,deserted:0});
    for(const id of reverse?['b','a']:['a','b']) {
      h.run('W0',0,'recruit',{cityId:id.toUpperCase(),batches:1},id);h.run('W0',0,'occupy',{cityId:'X'},id);
    }
    h.run('W1',0);h.world.units=[];h.run('W5',0);
    if(guard) expect(h.s.holdings).toEqual([]);
    else expect(h.s.holdings[0]).toMatchObject({interimHolderId:null,contested:true});
    expect(life.totals!(h.s).people).toBe(200);
  }
});

test('LIFE-010 不借城库、无粮/越权/超编零写；W2 只付一次，W5 损耗沿用原军籍',()=>{
  const h=setup([free('a'),player('b')]);h.run('M0',0);
  for(const [seat,batches] of [['b',1],['a',4]] as const) expect(h.run('W0',0,'recruit',{cityId:'A',batches},seat).reject).toBeDefined();
  h.get().food=2;expect(h.run('W0',0,'recruit',{cityId:'A',batches:1}).reject).toBe('recruitUnavailable');
  h.get().food=3;h.run('W0',0,'recruit',{cityId:'A',batches:1});h.run('W2',0);h.run('W2',0);
  expect(h.notices('privateFed')).toHaveLength(1);expect(h.get().food).toBe(0);
  h.run('W2',1);h.run('W5',1);expect(h.get().army!.unit.morale).toBe(44);expect(life.totals!(h.s).people).toBe(100);
});

test('LIFE-009 仅已结算实战按攻击凭单归因；未决、他席及重复不多计',()=>{
  const h=setup();h.run('M0',0);
  h.orders=[{kind:'attack',weekIndex:0,sequence:1,seatId:'a',intentId:'battle',attackerUnitId:'army',targetUnitId:'guard'}];
  h.run('W5',0);expect(h.get().facts).toHaveLength(0);
  h.inputs=[{kind:'battleResolved',ledger:'material',data:{battleId:canonical(['a','battle']),attackerUnitId:'army'}}];
  h.run('W5',0);h.run('W5',0);expect(h.get().facts).toHaveLength(1);expect(h.get('b').facts).toHaveLength(0);
  h.run('C5',11);expect(h.get().offers[0]?.cards[0]?.weight).toBe(15);
});

test('LIFE-007 连续两月不能跨过未达门槛的月份',()=>{
  const h=setup();h.run('M0',0);
  for(const c of h.world.controls) c.legalOwnerId='north';
  h.run('C6',3);
  for(const c of h.world.controls) c.legalOwnerId='neutral';
  h.run('C6',7);
  for(const c of h.world.controls) c.legalOwnerId='north';
  h.run('C6',11);expect(h.s.world?.status).toBe('continuing');
  h.run('C6',15);expect(h.s.world?.status).toBe('dominance');
});
