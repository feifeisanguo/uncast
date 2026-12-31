import {expect,test} from 'bun:test';
import {canonical} from '../engine/core/canonical.ts';
import {advanceBy,createWorld,restore,save} from '../engine/core/kernel.ts';
import {compileRuleset} from '../engine/plugin-host/compiler.ts';
import raw from '../plugins/yellow-turbans/scenario.json';
import schema from '../protocol/schema/plugin.schema.json';
import {chronicle} from '../simulator/chronicle.ts';
import {digest} from '../simulator/cli.ts';
import {loadRuleset} from '../simulator/loader.ts';
import type {RoadKind} from '../web/campaign.ts';

const rules=await loadRuleset('.','yellow',digest);
const source=rules.packs.find(p=>p.manifest.modules.scenario)!;
const entry=source.manifest.modules.scenario!.entry;
const {roadKinds,...original}=raw;
function compile(data:unknown,manifest=source.manifest){
  const packs=rules.packs.map(p=>p===source?{manifest,files:{[entry]:data}}:p).reverse();
  return compileRuleset(packs,{id:'trial',plugins:packs.map(p=>p.manifest.id),bindings:rules.bindings},digest);
}

test('UI-MAP-001: public trial symbols cover exactly the existing 116 undirected roads',()=>{
  const {atlas,script}=chronicle(rules,[]);
  const rows=atlas.roadKinds!;
  expect(digest(canonical(raw.roads))).toBe('c6dc385cc110c2709561aa8e4b4068e3b78f181fb6005111f30bde540889d847');
  expect(rows).toHaveLength(116);
  expect(rows.map(([a,b])=>[a,b])).toEqual(atlas.roads);
  expect(rules.scenario!.roadKinds!).toEqual(rows);
  expect(rows[0]).not.toBe(rules.scenario!.roadKinds![0]);
  expect(Object.isFrozen(rules.scenario!.roadKinds![0])).toBe(true);
  const counts={land:0,water:0,pass:0,ford:0};
  for(const [,,kind] of rows)counts[kind]++;
  expect(counts).toEqual({land:37,water:24,pass:42,ford:13});
  const ids=new Map(atlas.cities.map(c=>[c.name,c.id]));
  function corridor(kind:RoadKind,...cities:string[]){
    for(let i=1;i<cities.length;i++){
      const a=ids.get(cities[i-1]!),b=ids.get(cities[i]!);
      expect(rows.find(([x,y])=>x===a&&y===b||x===b&&y===a)?.[2]).toBe(kind);
    }
  }
  corridor('water','江州','永安','江陵','江夏','庐江','建业');
  corridor('water','汉中','上庸','襄阳','江夏');
  corridor('water','小沛','下邳','广陵');
  corridor('pass','长安','汉中','梓潼');
  corridor('ford','河内','洛阳');
  corridor('ford','广陵','建业');
  corridor('land','中山','巨鹿','邺');
  expect(script.genesis.roads.every(r=>r.cost===1&&r.penalty===0&&r.open)).toBe(true);
  expect(script.genesis.borders!.every(b=>b.distance===1&&b.terrain==='plain')).toBe(true);
});

test('PLUGIN-001: road and symbol order and direction are independently immaterial',()=>{
  const reversed=compile({...raw,roads:raw.roads.map(([a,b])=>[b,a]),
    roadKinds:roadKinds.map(([a,b,k])=>[b,a,k]).reverse()});
  expect(reversed.lock).toEqual(rules.lock);
  expect(chronicle(reversed,[])).toEqual(chronicle(rules,[]));
  expect(rules.lock).toMatchObject({scenarioAdapter:'1.0.0',plugins:expect.arrayContaining([
    expect.objectContaining({id:'yellow-turbans',version:'1.1.0',contentHash:'00e1c5d991f8eefa9057747eb49dc72f6f6506361e644140d92bcd209cfc386d'}),
  ])});
});

test('PLUGIN-001: optional but complete; malformed, duplicate, missing and invented edges fail before genesis',()=>{
  const spec=schema.$defs.scenario;
  expect(spec.required).not.toContain('roadKinds');
  expect(spec.properties.roadKinds.items).toMatchObject({minItems:3,maxItems:3,
    prefixItems:[{$ref:'#/$defs/id'},{$ref:'#/$defs/id'},{enum:['land','water','pass','ford']}]});
  const [a,b,k]=roadKinds[0]!;
  const rest=roadKinds.slice(1);
  const before=chronicle(rules,[]);
  for(const invalid of [null,{},[],rest,[...roadKinds,[b,a,k]],
    ...[[a,b],[a,b,k,0],[a,b,'sea'],[a,b,1],[a,b,null],[a,a,k],[a,'unknown',k],['c1','c3',k],
      roadKinds[1],['c3','c2','water']].map(row=>[row,...rest]),
  ])expect(()=>compile({...raw,roadKinds:invalid})).toThrow();
  expect(chronicle(rules,[])).toEqual(before);
});

test('VIEW-001/SAVE-001: legacy lock survives; swapping a symbol changes the lock and atlas but not play',()=>{
  // Original 1.0.0 manifest, lock and all-AI script captured before the atlas extension.
  const legacy=compile(original,{...source.manifest,version:'1.0.0',
    description:'黄巾之乱 · 184 年 2 月。原表六十城、九势力各自争雄，无归属城由地方守军 AI 值守。驻地、初始资源、战力、坐标与道路为试玩设定。'});
  expect(legacy.manifestHash).toBe('b23b71aad5999c0760a67eb28e9a1ff9e1011827c2e47d768f2e701e6a204860');
  expect(legacy.scenario).not.toHaveProperty('roadKinds');
  const old=chronicle(legacy,[]),current=chronicle(rules,[]);
  expect(old.atlas).not.toHaveProperty('roadKinds');
  const {roadKinds:labels,...base}=current.atlas;
  expect(labels).toHaveLength(116);
  expect(base).toEqual(old.atlas);
  expect(digest(canonical(current.script))).toBe('ae66ff1a49194ba59b0ade1a3fa44b8dd01c48c662aa89baeca2dd4a16c40833');
  expect(current.script).toEqual(old.script);
  const changed=compile({...raw,roadKinds:[['c2','c1','land'],...roadKinds.slice(1)]});
  const replacement=chronicle(changed,[]);
  expect(changed.manifestHash).not.toBe(rules.manifestHash);
  expect(replacement.atlas.roadKinds![0]).toEqual(['c1','c2','land']);
  expect(current.atlas.roadKinds![0]).toEqual(['c1','c2','pass']);
  expect(replacement.script).toEqual(current.script);
  const game=createWorld(current.script,rules,digest);
  const archive=save(game,digest);
  expect(()=>restore(archive,changed,digest)).toThrow('RULESET_MISMATCH');
  expect(()=>restore(archive,legacy,digest)).toThrow('RULESET_MISMATCH');
  const first=advanceBy(restore(archive,rules,digest),14,digest);
  const other=advanceBy(createWorld(replacement.script,changed,digest),14,digest);
  expect(first.commits).toHaveLength(1);
  expect(other.commits[0]!.events).toEqual(first.commits[0]!.events);
});
