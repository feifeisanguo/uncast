import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {parseArgs} from 'node:util';
import {join} from 'node:path';
import {loadRuleset,parsePluginJson} from './loader.ts';
import {advanceBy,createWorld,project,restore,save,schedule,version} from '../engine/core/kernel.ts';
import {canonical} from '../engine/core/canonical.ts';

export const digest=(s:string)=>createHash('sha256').update(s,'utf8').digest('hex');
export async function simulate(args:string[],root=process.cwd()){
  const {values:o}=parseArgs({args,strict:true,allowPositionals:false,options:{
    preset:{type:'string',default:'standard'},scenario:{type:'string'},input:{type:'string'},
    months:{type:'string'},steps:{type:'string'},save:{type:'string'},resume:{type:'string'},
    trace:{type:'boolean'},seat:{type:'string'},lock:{type:'boolean'}
  }});
  if([o.input,o.scenario,o.resume].filter(x=>x!==undefined).length>1||
     (o.steps!==undefined&&o.months!==undefined)||o.seat!==undefined&&(o.trace||o.save||o.lock))throw Error('CONFLICTING_OPTIONS');
  const rules=await loadRuleset(root,o.preset,digest);
  if(o.lock)return {manifestHash:rules.manifestHash,lock:rules.lock};
  const scenario=o.scenario??'ford';if(!/^[a-z][a-z0-9-]*$/.test(scenario))throw Error('INVALID_SCENARIO');
  const path=o.resume??o.input??join(root,'scenarios',scenario+'.json');
  const data=parsePluginJson(new TextDecoder('utf-8',{fatal:true}).decode(await readFile(path)));
  const start=o.resume!==undefined?restore(data,rules,digest):createWorld(data,rules,digest);
  const count=o.steps??o.months??(o.resume!==undefined?'0':'1');
  if(!/^(0|[1-9][0-9]*)$/.test(count))throw Error('INVALID_COUNT');
  const steps=Number(count)*(o.steps!==undefined?1:schedule.length);
  if(start.steps+steps>39000)throw Error('STEP_LIMIT');
  const end=advanceBy(start,steps,digest);
  if(o.seat!==undefined)return project(end,o.seat);
  if(o.save!==undefined)await writeFile(o.save,canonical(save(end,digest))+'\n',{encoding:'utf8',flag:'wx'});
  if(o.trace)return save(end,digest);
  return {version,worldId:end.state.worldId,manifestHash:rules.manifestHash,plugins:rules.orderedPlugins,
    steps:end.steps,next:schedule[end.steps%schedule.length],weekIndex:end.state.weekIndex,
    head:end.commits.at(-1)?.hash??end.genesisHash,commitCount:end.commits.length,
    balances:end.state.balances,domains:end.state.domains,controls:end.state.controls,pluginState:end.state.pluginState,court:end.state.court,assaults:end.state.assaults,custody:end.state.custody,letters:end.state.letters,cities:end.state.cities,units:end.state.units,rosters:end.state.rosters,encounters:end.state.encounters,careOrders:end.state.careOrders,shipments:end.state.shipments};
}
if(import.meta.main){
  try{console.log(canonical(await simulate(process.argv.slice(2))));}
  catch(e){console.error(e instanceof Error?e.message:String(e));process.exitCode=1;}
}
