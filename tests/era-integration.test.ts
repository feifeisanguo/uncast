import {expect,test} from 'bun:test';
import {loadDynasty} from '../simulator/dynasty.ts';
import {loadRuleset} from '../simulator/loader.ts';
import {digest} from '../simulator/cli.ts';
import {chronicle} from '../simulator/chronicle.ts';
import {advanceBy,createWorld,project,save,restore} from '../engine/core/kernel.ts';
import {validateLedgers} from '../engine/core/ledgers.ts';
import {domainInputs} from '../engine/core/queries.ts';
import {resolveTechnique} from '../engine/rules/tactics.ts';
import {components} from '../engine/rules/formation.ts';
import type {LifeState} from '../engine/rules/life.ts';
import type {Choice} from '../web/campaign.ts';

const seat='f609',unit='army.c6',student='army.c8';
const rules=await loadRuleset('.','historical',digest);
const host=await loadDynasty('.','historical');
function setup(){
  const game=host.start([seat],false,0);
  let v=game.view(seat,0);
  function send(choice?:Choice){ v=game.lock(seat,v.window,choice?[{id:choice.id}]:[],0);return v; }
  return {send,get v(){return v;}};
}

test('LIFE-007: personal pursuit is earned at the third choice; it never transfers to the successor',()=>{
  const h=setup();
  expect(h.v.history?.goal).toMatchObject({title:'大贤良师',rank:0,required:3});
  let decisions=0;
  for(let i=0;i<140&&h.v.week<44;i++){
    if(h.v.phase==='choice'){
      const goal=h.v.choices.find(c=>c.hint.includes('大贤良师'));
      expect(goal).toBeDefined();h.send(goal);decisions++;
    }else h.send();
    if(h.v.week===36){
      expect(h.v.history?.results.personal).toBeTrue();
      expect(h.v.history?.people.find(p=>p.id===609)?.titles).toContain('大贤良师');
    }
  }
  expect(decisions).toBe(3);
  expect(h.v.history).toMatchObject({ruler:'严政',year:185,goal:{title:'武术师范',rank:0},results:{personal:null}});
  const prior=h.v.history!.people.find(p=>p.id===609)!;
  expect(prior.death?.cause).toBe('演义 · 任内病故');
  expect(prior.titles).toContain('大贤良师');
  expect(h.v.reports.some(r=>r.category==='人物'&&r.text.includes('严政接任'))).toBeTrue();
},60000);

test('VIEW-001: personal arts appear only on the posted force, spend command and report the unit rather than the new officer',()=>{
  const h=setup();h.send();
  const march=h.v.choices.find(c=>c.unit===unit&&c.target==='c5'&&c.name.startsWith('攻城'))!;
  h.send(march);
  const art=h.v.choices.find(c=>c.name==='本领 · 太平要术'&&c.unit===unit);
  expect(art).toBeDefined();expect(art!.hint).toContain('消耗 20');
  h.send(art);while(h.v.phase==='battle')h.send();
  expect(h.v.reports.some(r=>r.category==='战报'&&r.text.includes('巨鹿军'))).toBeTrue();
  expect(h.v.reports.some(r=>r.category==='战报'&&r.text.includes('张角'))).toBeFalse();
});

test('W5 / BTL-008: a taught technique exists only after completion and activation survives archive restoration',()=>{
  const {script}=chronicle(rules,[seat]);
  script.intents.push({kind:'act',domain:'war',action:'march',args:{unitId:student,toCityId:'c6'},
    seatId:seat,weekIndex:0,sequence:0,intentId:'relocate'});
  script.intents.push({kind:'act',domain:'life',action:'mentor',args:{teacherUnitId:unit,studentUnitId:student},
    seatId:seat,weekIndex:2,sequence:0,intentId:'teach'});
  const first=advanceBy(createWorld(script,rules,digest),26,digest);
  expect(first.state.units.find(u=>u.id===student)?.cityId).toBe('c6');
  function stats(s:typeof first){
    return domainInputs('tactics',s.state.domains,{catalog:rules.gameplay!.tactics,rosters:s.state.rosters},[]).tacticalProfile!(student)!;
  }
  expect(stats(first).techniques.some(t=>t.id.endsWith('.learned'))).toBeFalse();
  const completed=advanceBy(first,7,digest);
  const studentLife=(completed.state.domains.life as LifeState).mentorship!.trained['666'];
  expect(studentLife?.technique).toBe('太平要术');
  const profile=stats(completed);
  expect(profile.leadership).toBe(81);
  const art=profile.techniques.find(t=>t.id==='era.666.learned')!;
  expect(art).toBeDefined();
  const roster=completed.state.rosters.find(r=>r.unitId===student)!;
  expect(resolveTechnique(profile,art.id,components(roster),1)).toMatchObject({commandCost:20,command:20});
  expect(resolveTechnique(stats(first),art.id,components(roster),1)).toBe('UNKNOWN_TECHNIQUE');
  const replay=restore(JSON.parse(JSON.stringify(save(completed,digest))),rules,digest);
  expect(stats(replay)).toEqual(profile);
  expect(project(replay,seat)).toEqual(project(completed,seat));
  const events=first.commits.at(-1)!.events;
  expect(events.some(e=>e.kind==='mentorshipStarted')).toBeTrue();
  expect(()=>validateLedgers(first.state,events.filter(e=>e.kind!=='mentorshipStarted'))).toThrow('UNMATCHED_DOMAIN_RECEIPT');
});
