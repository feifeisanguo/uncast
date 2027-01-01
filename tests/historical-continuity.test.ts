import { expect, test } from 'bun:test';
import { logisticsRoute } from '../engine/core/front.ts';
import { loadDynasty } from '../simulator/dynasty.ts';
import type { Choice } from '../web/campaign.ts';

const dynasty=await loadDynasty('.','historical');
function play(seat:string){
  let game=dynasty.start([seat],false,0),front=game.view(seat,0);
  return {
    get front(){return front;},
    step(match?:(choice:Choice)=>boolean){
      const pick=match?front.choices.find(match):front.phase==='choice'?front.choices[0]:undefined;
      if(match&&!pick)throw Error(`Missing choice at ${front.window}`);
      front=game.lock(seat,front.window,pick?[{id:pick.id}]:[],0);
      expect(front.phase).not.toBe('paused');
    },
    restore(){
      const file=JSON.parse(JSON.stringify(game.save()));
      game=dynasty.restore(file);
      expect(game.view(seat,0)).toEqual(front);
    },
    grainPath(){
      const state=game.save().archive.world.state;
      const holder=state.controls.find(c=>c.cityId==='c51')!.militaryControlId;
      return logisticsRoute(state,holder,'c51','c22')?.path;
    },
  };
}

test('LIFE-010 / SAVE-001: an unaffiliated player can govern after founding and resume with only that city',()=>{
  const h=play('p18');
  const sequence:Record<number,string>={0:'经营',1:'结交',2:'结交',3:'投效',4:'协训',5:'协训',8:'请任',12:'巡察',16:'拥众'};
  const milestones:Record<number,string>={0:'在野',4:'部将',12:'太守'};
  for(let i=0;i<70&&h.front.week<22;i++){
    const {week,phase,career,cities}=h.front;
    if(phase==='month'&&milestones[week])expect(career?.role).toBe(milestones[week]!);
    if(!career?.ruling)expect(cities.filter(c=>c.details)).toHaveLength(0);
    const name=phase==='week'?sequence[week]:undefined;
    h.step(name?c=>c.group==='生涯'&&c.name.includes(name):undefined);
  }
  expect(h.front.week).toBe(22);
  expect(h.front.career).toMatchObject({ruling:true,city:'c43',gold:56});
  expect(h.front.cities.filter(c=>c.details).map(c=>c.id)).toEqual(['c43']);
  h.restore();h.step();
},60000);

test('WAR-003 / LIFE-006: the chosen heir and an active port blockade survive the same restored room',()=>{
  const h=play('f609');
  const commands:Record<number,(c:Choice)=>boolean>={
    0:c=>c.name==='收养韩暹',1:c=>c.name==='立韩暹为嗣',
    4:c=>c.city==='c20'&&c.name==='建造走舸',
    5:c=>c.group==='水军'&&c.name.includes('驶向 c51'),
    6:c=>c.name.includes('封锁此港'),7:c=>c.name.includes('撤封'),
  };
  h.step(c=>c.name.includes('轻舟操桨'));
  let checked=false;
  for(let i=0;i<140&&h.front.week<44;i++){
    const {week,phase,choices}=h.front;
    if(phase==='week'&&week===6)expect(h.grainPath()).toEqual(['c51','c22']);
    if(phase==='week'&&week===7){
      expect(h.front.navy?.fleets[0]).toMatchObject({city:'c51',status:'封锁',food:20});
      h.restore();
      expect(h.grainPath()).toEqual(['c51','c52','c44','c22']);
      checked=true;
    }
    if(phase==='month'&&week===8)expect(h.grainPath()).toEqual(['c51','c22']);
    const retreat=choices.find(c=>c.unit==='army.c20'&&c.name==='撤离');
    h.step(phase==='week'?commands[week]:phase==='battle'&&retreat?c=>c.id===retreat.id:undefined);
  }
  expect(checked).toBeTrue();
  expect(h.front.week).toBe(44);
  expect(h.front.history?.ruler).toBe('韩暹');
  expect(h.front.household?.parents).toContainEqual({name:'张角',adoptive:true});
  expect(h.front.history?.people.find(p=>p.id===609)?.death?.successor?.id).toBe(170);
},60000);
