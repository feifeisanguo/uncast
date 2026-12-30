// Repository checks; can run from the project root without network or persistent output.
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {join,resolve,dirname,sep} from 'node:path';
import {advanceBy,createWorld,restore,save,schedule} from '../engine/core/kernel.ts';
import {canonical} from '../engine/core/canonical.ts';
import {digest,simulate} from '../simulator/cli.ts';
import {loadRuleset,parsePluginJson} from '../simulator/loader.ts';
import {parseScript} from '../protocol/validate.ts';
import {checkDependencies} from './dependencies.ts';
const list=(root:string):string[]=>readdirSync(root,{withFileTypes:true}).flatMap(f=>f.isDirectory()?list(join(root,f.name)):[join(root,f.name)]).sort();
const read=(path:string)=>readFileSync(path,'utf8');
if(process.argv.length>2)throw Error('BUN_ONLY_VERIFY');
assert.equal(JSON.parse(read('tsconfig.json')).compilerOptions.target,'ES2026','unexpected compiler target');
const sources=new Map<string,string>();
for(const file of [...list('protocol'),...list('engine')].filter(x=>x.endsWith('.ts'))){
  const src=read(file);
  sources.set(file.split(sep).join('/'),src);
  assert(!/\b(?:Bun\.|Deno\.|process\.|Date\.|Math\.random|performance\.now|fetch\(|eval\(|import\s*\()|["'](?:node:|bun:)/.test(src),`non-portable: ${file}`);
  for(const m of src.matchAll(/from\s+['"]([^'"]+)['"]/g)){
    assert(m[1]!.startsWith('.'),file);
    const to=resolve(dirname(file),m[1]!);
    assert(to.startsWith(resolve('protocol')+sep)||(file.startsWith('engine')&&to.startsWith(resolve('engine')+sep)),`reverse dependency: ${file}`);
  }
}
const checkedModules=checkDependencies(sources);
const names=readdirSync('plugins',{withFileTypes:true}).filter(d=>d.isDirectory()).map(d=>d.name);
for(const name of names){
  assert(!['official','community','content','ai'].includes(name),`category directory: ${name}`);
  assert(readdirSync(join('plugins',name)).includes('manifest.json'),`missing manifest: ${name}`);
}
const active=await loadRuleset('.','standard',digest);
const ford=parseScript(parsePluginJson(read('scenarios/ford.json')));
const reference=advanceBy(createWorld(ford,active,digest),schedule.length,digest);
const calendar=schedule.join(',');assert.equal(calendar,['M0,M1,M2,M3,M4',...Array(4).fill('W0,W1,W2,W3,W4,W5,W6'),'C1,C2,C3,C4,C5,C6'].join(','));
const initial=reference.commits.map(c=>c.hash);
// Independent mirror vector: higher defensive preparation, 30 rounds, 100 survivors.
const initiative=await simulate(['--scenario','initiative','--months','8','--trace']);
assert('state' in initiative);
assert.deepEqual(initiative.state.units.map(u=>[u.id,u.troopCount]),[['A',0],['B',100]]);
const replacement=await simulate(['--preset','fieldcraft','--scenario','initiative','--steps','19','--trace']);
assert('state' in replacement);
assert.deepEqual(replacement.state.units.map(u=>[u.id,u.troopCount]),[['A',900],['B',900]]);
// ECO-001: one script, two explicit providers. Only the agriculture modifier differs here.
for(const [preset,grain] of [['standard',480],['reform',520]] as const){
  const trial=await simulate(['--scenario','policy-trial','--preset',preset,'--trace']);
  assert('state' in trial);
  assert.deepEqual(trial.state.cities.map(c=>[c.grain,c.gold]),[[grain,240]]);
}
let states=0;
const regular=['ford','reserve','relief','skirmish','veteran','campaign','field-care','conquest','court','frontier','exchange','season','dockyard','recapture','volley','passes'];
for(const preset of ['standard','heavy','chronicled','weather','anchored'])for(const name of preset==='weather'?['weather','ford','almanac']:preset==='anchored'?['season','court','founding']:regular){
  // Cross both the month boundary and the actual end of the sustained battle.
  const args=['--preset',preset,'--scenario',name,'--months',name==='campaign'?'4':['court','season','almanac','founding'].includes(name)?'3':'1','--trace'];
  const a=canonical(await simulate(args)),b=canonical(await simulate(args));assert.equal(a,b);states++;
}
// Same manifest and script: instant continuation vs replay-backed checkpoint, including all past commits.
const long=advanceBy(reference,39*11,digest);
assert.equal(long.commits.length,60);assert.equal(long.state.weekIndex,48);
assert.deepEqual(long.commits.slice(0,5).map(c=>c.hash),initial);
const loaded=restore(JSON.parse(canonical(save(long,digest))),active,digest);
assert.equal(canonical(save(loaded,digest)),canonical(save(long,digest)));
for(const p of ['README.md','AGENTS.md','plugins/AGENTS.md','docs/architecture.md']){
  for(const [,link] of read(p).matchAll(/\]\(([^)#]+)\)/g))if(!link!.includes('://'))read(resolve(dirname(p),link!));
}
console.log(JSON.stringify({runtime:'bun',bunVersion:Bun.version,checkedModules,scenarios:states,months:12,commits:long.commits.length,plugins:names.length,fordHead:initial.at(-1)}));
