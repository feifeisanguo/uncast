import type {CompiledRuleset,Person} from '../../protocol/plugin.ts';
import {check,list,record} from './validation.ts';

function integer(value:unknown,min:number,max:number):asserts value is number {
  check(typeof value==='number' && Number.isSafeInteger(value) && !Object.is(value,-0) &&
    value>=min && value<=max,'INVALID_REGISTER_INTEGER');
}

function text(value:unknown):asserts value is string {
  check(typeof value==='string' && value.length>0 && [...value].length<=64 &&
    !/^\s|\s$|[\u0000-\u001f\u007f\u2028\u2029\uD800-\uDFFF]/u.test(value),'INVALID_REGISTER_TEXT');
}

function grade(value:unknown):asserts value is Person['aptitude']['spear'] {
  check(value==='S' || value==='A' || value==='B' || value==='C','INVALID_REGISTER_GRADE');
}

export function parseRegister(raw:unknown):Person[] {
  list(raw);
  check(raw.length>0 && raw.length<=10000,'INVALID_REGISTER_SIZE');
  const ids=new Set<number>();
  const people=raw.map(item=>{
    record(item,['id','surname','givenName','name','gender','birthYear','deathYear','faction','category',
      'stats','compatibility','aptitude','appearYear','teachableSkill','tactic','idealTitle','retainerTrait']);
    const {id,surname,givenName,name,gender,birthYear,deathYear,faction,category,stats,compatibility,
      aptitude,appearYear,teachableSkill,tactic,idealTitle,retainerTrait}=item;
    integer(id,1,Number.MAX_SAFE_INTEGER);
    check(!ids.has(id),'DUPLICATE_REGISTER_ID');
    ids.add(id);
    text(surname); text(givenName); text(name); text(faction); text(category);
    check(name===surname+givenName,'INVALID_REGISTER_NAME');
    check(gender==='男' || gender==='女','INVALID_REGISTER_GENDER');
    // Appearance is a source-table game year, not inferred from lifespan (e.g. ID 948).
    integer(birthYear,1,9999); integer(deathYear,birthYear,9999); integer(appearYear,1,9999);
    record(stats,['leadership','might','intelligence','politics','total']);
    const {leadership,might,intelligence,politics,total}=stats;
    integer(leadership,1,100); integer(might,1,100); integer(intelligence,1,100); integer(politics,1,100);
    check(total===leadership+might+intelligence+politics,'INVALID_REGISTER_TOTAL');
    if(compatibility!==null)integer(compatibility,0,149);
    record(aptitude,['spear','cavalry','bow']);
    const {spear,cavalry,bow}=aptitude;
    grade(spear); grade(cavalry); grade(bow);
    text(teachableSkill); text(tactic);
    if(idealTitle!==null)text(idealTitle);
    if(retainerTrait!==null)text(retainerTrait);
    return {id,surname,givenName,name,gender,birthYear,deathYear,faction,category,
      stats:{leadership,might,intelligence,politics,total},compatibility,aptitude:{spear,cavalry,bow},
      appearYear,teachableSkill,tactic,idealTitle,retainerTrait} satisfies Person;
  });
  return people.sort((a,b)=>a.id-b.id);
}

export function registerOf(rules:CompiledRuleset):Person[] {
  return (rules.register??[]).map(p=>({...p,stats:{...p.stats},aptitude:{...p.aptitude}}));
}
