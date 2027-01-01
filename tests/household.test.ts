import {expect,test} from 'bun:test';
import {canonical,deepFreeze} from '../engine/core/canonical.ts';
import type {Briefing} from '../engine/core/briefing.ts';
import {initializeEraLife,planEraClose} from '../engine/rules/era-life.ts';
import {householdHeirs,householdPeople,householdStep,householdView,initializeHousehold} from '../engine/rules/household.ts';
import type {LifeState} from '../engine/rules/life.ts';
import type {Action,Context,Frame,Result} from '../protocol/domain.ts';
import type {Seat} from '../protocol/model.ts';
import type {Person,ScenarioData} from '../protocol/plugin.ts';
import {householdOrders} from '../simulator/dynasty/household.ts';
import type {HouseholdView} from '../web/household.ts';

function person(id:number,gender:Person['gender'],birthYear:number,politics=60,changes:Partial<Person>={}):Person {
  return {id,gender,birthYear,appearYear:birthYear+16,deathYear:250,surname:`姓${id}`,givenName:'甲',name:`姓${id}甲`,
    category:'史实',faction:'甲',compatibility:10,aptitude:{spear:'B',cavalry:'B',bow:'B'},stats:{leadership:50,
      politics,might:60,intelligence:70,total:180+politics},teachableSkill:'农业',tactic:'鼓舞',idealTitle:null,retainerTrait:null,...changes};
}
const people=[person(1,'男',140,80,{deathYear:210}),person(2,'女',150),person(3,'男',165,40),person(4,'男',166,60),
  person(5,'女',167),person(6,'女',156,60,{appearYear:185}),person(7,'女',150,60,{surname:'姓1',name:'姓1乙'}),
  person(8,'女',150,60,{faction:'乙',compatibility:85}),person(9,'女',150,60,{deathYear:183}),
  person(10,'女',150),person(11,'女',150),person(12,'女',150),person(13,'女',150),person(14,'男',144),
  person(1_000_000_000,'男',120,40,{deathYear:160})];
function setup(register=people,personal=false){
  const seat:Seat={id:personal?'p1':'f1',controller:'human',characterId:'1',factionId:'f1',weeklyActionLimit:3,
    role:personal?'general':'ruler',cityId:'c1'};
  const other:Seat={...seat,id:'f2',factionId:'f2',characterId:'14'};
  const world:Frame={worldId:'home',worldSeed:'test',randomProfile:'zero',seats:[seat,other],units:[],roads:[],cities:[],
    weekIndex:0,controls:[],rosters:[],remaining:[],letters:{}};
  const state={lives:[{id:'1'},{id:'14'}],deaths:[],appointments:[{characterId:'10'}]} as unknown as LifeState;
  initializeEraLife(state,world,{year:184,month:2,cities:[]} as unknown as ScenarioData,register,360);
  state.era!.ministers=['11'];state.era!.commanders=[{unitId:'army',personId:'12'}];
  state.era!.records=[{personId:'13',year:184,month:2,cause:'病故',successorId:null}];
  initializeHousehold(state,world,register);
  const h={seat,other,world,state,
    view(who=seat):HouseholdView{return householdView(h.state,world,who)!;},
    step(phase:Context['phase'],weekIndex:number,operation?:string,personId?:string,actor=seat){
      world.weekIndex=weekIndex;
      const ctx:Context={actor,phase,weekIndex,orders:[],events:[],lockedIds:[],hungryIds:[],besiegedIds:[],states:{},world};
      const i:Action|null=operation?{domain:'life',action:'household',kind:'act',args:personId?{personId,operation}:{operation},
        seatId:actor.id,intentId:'order',sequence:1,weekIndex}:null;
      const before=canonical([world,h.state]);deepFreeze(h.state);
      const draft={...h.state},out:Result<LifeState>={state:draft,events:[]};
      const reject=householdStep(draft,ctx,i,out);
      expect(canonical([world,h.state])).toBe(before);
      if(reject){expect(draft).toEqual(h.state);expect(out.events).toEqual([]);}
      else h.state=draft;
      return reject;
    },
    close(month:number){
      expect(h.step('C1',4*month+3)).toBeUndefined();
      expect(h.step('C6',4*month+3)).toBeUndefined();
      h.state={...h.state,era:{...h.state.era!,year:184+Math.floor((month+2)/12)}};
    },
    heirs(excluded=['1'],week=3){return householdHeirs(h.state,world,week,new Set(excluded));},
  };
  return h;
}

test('VIEW-001 · 仅本人能见，非主公可成家，拒同姓、未成年、早登场、拒婚、死者、占职和重婚',()=>{
  const h=setup(people,true),{state,world,seat,other}=h;
  expect(h.view().matches.map(p=>p.personId)).toEqual(['2']);
  expect(h.view().children).toEqual([]);
  expect(h.heirs().size).toBe(0);
  expect(setup([...people].reverse(),true).state.household).toEqual(state.household);
  for(const wrong of [{...seat,characterId:'14'},{...seat,factionId:'f2'},{...seat,controller:'ai' as const}]){
    expect(householdView(state,world,wrong)).toBeUndefined();
    expect(h.step('W0',0,'marry','2',wrong)).toBeTruthy();
  }
  for(const id of ['1','3','5','6','7','8','9','10','11','12','13','14','999'])expect(h.step('W0',0,'marry',id)).toBeTruthy();
  expect(h.step('C1',3,'marry','2')).toBeTruthy();
  expect(h.step('W0',0,'conceive')).toBeTruthy();
  expect(h.step('W0',0,'marry','2')).toBeUndefined();
  expect(h.step('W0',1,'marry','2',other)).toBeTruthy();
  expect(h.step('W0',1,'marry','2')).toBeTruthy();
  expect(h.view(other).spouse).toBeNull();
  expect(h.view().spouse?.personId).toBe('2');
  h.view().spouse!.name='伪造';expect(h.view().spouse!.name).toBe('姓2甲');
  expect(canonical(h.view())).not.toContain('deathYear');
  const legacy={...state};delete legacy.household;
  expect(householdView(legacy,world,seat)).toBeUndefined();
});

test('LIFE-006 · 养子不改原名册；改立、教习改变顺位，空缺与同批、既任复核',()=>{
  const h=setup(),initial=h.state.era;
  for(const id of ['5','6','10','11','12','13'])expect(h.step('W0',0,'adopt',id)).toBeTruthy();
  expect(h.step('W0',0,'adopt','3')).toBeUndefined();
  expect(h.step('W0',1,'adopt','3')).toBeTruthy();
  expect(h.step('W0',1,'adopt','4')).toBeUndefined();
  expect(h.state.era).toBe(initial);
  expect(h.view().children.map(c=>c.score)).toEqual([34,36]);
  expect(h.heirs().get('f1')).toBe('4');
  expect(h.step('W0',2,'designate','3')).toBeUndefined();
  expect(h.heirs().get('f1')).toBe('3');
  expect(h.step('W0',3,'teach','4')).toBeUndefined();
  expect(h.step('W0',3,'teach','4')).toBeTruthy();
  for(const week of [12,24,36])expect(h.step('W0',week,'teach','4')).toBeUndefined();
  expect(h.view().children.map(c=>c.score)).toEqual([42,44]);
  expect(h.heirs().get('f1')).toBe('4');
  expect(h.heirs(['1','4']).get('f1')).toBe('3');
  expect(h.heirs(['1','3','4']).size).toBe(0);
  const live=h.state;
  for(const personId of ['3','4']){
    const era=live.era!,other=personId==='3'?'4':'3';
    for(const variant of [{...live,era:{...era,ministers:[personId]}},
      {...live,era:{...era,commanders:[{unitId:'army',personId}]}},
      {...live,appointments:[{...live.appointments[0]!,characterId:personId}]},
      {...live,era:{...era,pool:era.pool.map(p=>p.id===personId?{...p,entry:185}:p)}},
      {...live,era:{...era,pool:era.pool.map(p=>p.id===personId?{...p,end:184}:p)}}]){
      h.state=variant;expect(h.heirs(['1',other]).size).toBe(0);
    }
  }
});

test('LIFE-004 · 亲生女儿十月出生，满十八前不入将池，成长后可在 C1 真正承接',()=>{
  const h=setup();
  expect(h.step('W0',0,'marry','2')).toBeUndefined();
  expect(h.step('W0',1,'conceive','2')).toBeTruthy();
  expect(h.step('W0',1,'conceive')).toBeUndefined();
  expect(h.step('W0',2,'conceive')).toBeTruthy();
  h.close(8);expect(h.view().children).toEqual([]);
  h.close(9);h.close(9);
  const id='1000000001';
  expect(h.view().children).toMatchObject([{personId:id,age:0,gender:'女',adopted:false,adult:false,score:null}]);
  expect(h.step('W0',40,'designate',id)).toBeTruthy();
  expect(h.step('W0',40,'teach',id)).toBeUndefined();
  h.close(224);
  expect(h.view().children[0]).toMatchObject({age:17,adult:false});
  expect(h.state.era!.pool.some(p=>p.id===id)).toBeFalse();
  expect(householdPeople(h.state)).toEqual([]);
  expect(h.heirs(['1'],899).size).toBe(0);
  h.close(225);h.close(225);
  expect(h.state.era!.pool.filter(p=>p.id===id)).toMatchObject([{entry:202,politics:72,leadership:51}]);
  expect(householdPeople(h.state)).toMatchObject([{id:Number(id),category:'局内虚构',birthYear:184,appearYear:202}]);
  expect(householdPeople(h.state)[0]).not.toHaveProperty('deathYear');
  expect(h.view().children[0]).toMatchObject({age:18,adult:true,canDesignate:true});
  expect(h.heirs(['1'],903).get('f1')).toBe(id);
  const week=4*((210-184)*12+10)+3;
  const result=planEraClose(h.state.era!,h.state,h.world,week)!;
  expect(result.replacements.find(r=>r.seat.id==='f1')?.successor?.id).toBe(id);
  expect(result.era.records.find(r=>r.personId==='1')?.successorId).toBe(id);
});

test('LIFE-004 · 母亲先故不再生育；养亲关系禁止婚配；旧预设零令',()=>{
  const h=setup();h.step('W0',0,'marry','2');h.step('W0',1,'conceive');
  const era=h.state.era!;
  h.state={...h.state,era:{...era,records:[...era.records,{personId:'2',year:184,month:5,cause:'病故',successorId:null}]}};
  h.close(9);expect(h.view()).toMatchObject({spouse:null,dueMonths:null,children:[]});
  const adopted=setup(people.map(p=>p.id===3?{...p,gender:'女' as const}:p));
  expect(adopted.step('W0',0,'adopt','3')).toBeUndefined();
  expect(adopted.step('W0',1,'marry','3')).toBeTruthy();
  const choices:Action[]=[];
  function orders(life:object){householdOrders({limit:3,view:{domains:{life}}} as unknown as Briefing,(choice,issue)=>{
    expect(choice.group).toBe('家门');
    choices.push(issue({intentId:'test',seatId:'f1',weekIndex:1,sequence:1},0) as Action);
  });}
  orders({});expect(choices).toEqual([]);
  orders({household:adopted.view()});
  expect(choices).toContainEqual(expect.objectContaining({domain:'life',action:'household',args:{operation:'designate',personId:'3'}}));
});
