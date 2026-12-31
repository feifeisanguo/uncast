import {expect,test} from 'bun:test';
import {canonical} from '../engine/core/canonical.ts';
import {compileRuleset} from '../engine/plugin-host/compiler.ts';
import {recompile} from '../engine/plugin-host/era.ts';
import {registerOf} from '../engine/plugin-host/register.ts';
import type {PluginManifest,PluginPack} from '../protocol/plugin.ts';
import {loadRuleset,parsePluginJson} from '../simulator/loader.ts';
import {appearance,filterPeople,type Person} from '../web/person.ts';

const digest=(text:string)=>Bun.SHA256.hash(text,'hex');
const read=async(name:string)=>parsePluginJson(await Bun.file(`plugins/han-register/${name}.json`).text());
const manifest=await read('manifest') as PluginManifest;
const rows=await read('register') as Person[];
function pack(data:unknown=rows,id='han-register'):PluginPack {
  return {manifest:{...structuredClone(manifest),id},files:{'register.json':data}};
}
const binding={'content.register':'han-register'};
function compile(packs:PluginPack[],bindings:Record<string,string>=binding,plugins=packs.map(p=>p.manifest.id)) {
  return compileRuleset(packs,{id:'book',plugins,bindings},digest);
}
const book=compile([pack()]);
const people:Person[]=registerOf(book);

test('PLUGIN-001: original register preserves all 857 records, sparse IDs, namesakes and nulls',async()=>{
  // Computed from the supplied generals.json, not the compiled package.
  expect(people).toHaveLength(857);
  expect(digest(canonical(people))).toBe('b5bcb22c0ae840dbec60289e24bbbec126027f792a82d5f15ab4d20246689b71');
  expect(people).toEqual(rows);
  expect(new Set(people.map(p=>p.id)).size).toBe(857);
  expect(people.at(-1)?.id).toBe(10069);
  expect(people.filter(p=>p.compatibility===null)).toHaveLength(108);
  expect(book.scenario).toBeUndefined();
  expect(book.hooks).toEqual({});
  expect(book.lock).toMatchObject({hostVersion:'1.11.0',registerAdapter:'1.0.0',bindings:binding});
  const schema=await Bun.file('protocol/schema/register.schema.json').json();
  expect(schema.items.required.sort()).toEqual(Object.keys(rows[0]!).sort());
  expect(schema.items.additionalProperties).toBeFalse();
  const plugin=await Bun.file('protocol/schema/plugin.schema.json').json();
  expect(plugin.properties.modules.properties.register.required).toEqual(['entry']);
});

test('PLUGIN-001: opt-in only, no change to existing locks, normalized order and detached reads',async()=>{
  const old=await loadRuleset('.','standard',digest);
  expect(registerOf(old)).toEqual([]);
  expect(old.lock).not.toHaveProperty('registerAdapter');
  const base=[...old.packs],ids=[...old.orderedPlugins];
  expect(compile(base,old.bindings)).toEqual(old);
  expect(compile([pack(),...base],old.bindings,ids)).toEqual(old);
  const bindings={...old.bindings,...binding};
  const a=compile([...base,pack()],bindings);
  const b=compile([pack(rows.toReversed()),...base.reverse()],bindings);
  expect(a.manifestHash).toBe(b.manifestHash);
  expect(a.hooks).toEqual(old.hooks);
  expect(a.coefficients).toEqual(old.coefficients);
  expect(Object.isFrozen(a.register?.[0]?.stats)).toBeTrue();
  const local=registerOf(a);
  local[0]!.stats.might--;
  local[0]!.stats.total--;
  local[0]!.aptitude.bow='S';
  expect(registerOf(a)).toEqual(people);
  expect(recompile(book,digest).manifestHash).toBe(book.manifestHash);
  expect(()=>recompile({...book,register:local},digest)).toThrow('RULESET_MISMATCH');
  expect(compile([pack(local)]).manifestHash).not.toBe(book.manifestHash);
  expect(registerOf(compile([pack(rows.slice(0,1),'other')],{'content.register':'other'}))).toEqual(rows.slice(0,1));
});

test('PLUGIN-001: refuse missing files, wrong or duplicate providers, extra authority and false offers',()=>{
  const p=pack(rows.slice(0,1));
  expect(()=>compile([p],{})).toThrow('MISSING_BINDING: content.register');
  expect(()=>compile([p],{'content.register':'absent'})).toThrow('INVALID_BINDING');
  expect(()=>compile([p,pack(rows.slice(0,1),'other')])).toThrow('DUPLICATE_REGISTER');
  expect(()=>compile([{...p,files:{}}])).toThrow('MISSING_FILE');
  for(const patch of [{state:{tier:'L1'}},{provides:{}},{provides:{'content.register':'2.0.0'}},
    {capabilities:{read:['city'],propose:[]}},{modules:{content:{entry:'register.json'}}},
    {modules:{...manifest.modules,content:{entry:'extra.json'}}},{modules:{register:{entry:'register.json',runtime:'javascript'}}}]) {
    const sample=structuredClone(p);
    Object.assign(sample.manifest,patch);
    expect(()=>compile([sample])).toThrow();
  }
});

test('PLUGIN-001: refuse invalid reference records without repairing or replacing the frozen input',()=>{
  const p=rows[0]!;
  for(const data of [null,[],{},[p,p],[{}]])expect(()=>compile([pack(data)])).toThrow();
  for(const patch of [{id:0},{id:1.1},{name:' '},{gender:null},{surname:'甲'},{appearYear:-1},{birthYear:9999},
    {stats:{...p.stats,might:101}},{stats:{...p.stats,total:0}},{compatibility:150},{aptitude:{...p.aptitude,bow:'X'}},
    {retainerTrait:2},{idealTitle:''},{currentCity:'secret'},{tactic:'行\n军'}]) {
    expect(()=>compile([pack([{...p,...patch}])])).toThrow();
  }
  const missing={...p};
  Reflect.deleteProperty(missing,'idealTitle');
  expect(()=>compile([pack([missing])])).toThrow();
  expect(registerOf(book)).toEqual(rows);
});

test('人物志: current CE year, exact ID, namesakes, original factions and compound filters',()=>{
  const find=(query:string)=>filterPeople(people,184,'全部','',query);
  expect(find('')).toHaveLength(857);
  expect(filterPeople(people,184,'已登场','','')).toHaveLength(291);
  expect(filterPeople(people,184,'未登场','','')).toHaveLength(566);
  expect(filterPeople(people,184,'已登场','魏','')).toHaveLength(51);
  expect(find(' 李丰 ').map(p=>p.id)).toEqual([917,918,919]);
  expect(filterPeople(people,184,'未登场','蜀','马忠').map(p=>p.id)).toEqual([770]);
  expect(find('948')[0]).toMatchObject({name:'刘胄',birthYear:189,appearYear:184});
  expect(appearance(find('948')[0]!,184)).toBe('已登场');
  const zhuge=find('441')[0]!;
  expect(appearance(zhuge,208)).toBe('未登场');
  expect(appearance(zhuge,209)).toBe('已登场');
  expect(appearance(zhuge,235)).toBe('已登场');
  for(const query of ['诸葛亮','卧龙','鬼谋','神算阵法','神算鬼谋'])expect(find(query)).toContain(zhuge);
  expect(find('无此人物')).toEqual([]);
  expect(filterPeople([],184,'全部','','')).toEqual([]);
});
