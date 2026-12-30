import {cpus,release,totalmem,version as osVersion} from 'node:os';
import {canonical,compare} from '../engine/core/canonical.ts';
import {advance,createWorld,schedule,version,type Session} from '../engine/core/kernel.ts';
import type {Visibility} from '../engine/core/visibility.ts';
import {digest} from '../simulator/cli.ts';
import {labScript,parseLabArgs} from '../simulator/lab.ts';
import {loadRuleset} from '../simulator/loader.ts';

const domains=['economy','intel','life','politics','registry','tactics','treaties','war'];
const preset='standard',seed='d4.test';
const bytes=(value:unknown)=>Buffer.byteLength(JSON.stringify(value));
const sum=(values:number[])=>values.reduce((a,b)=>a+b,0);

export function profileOptions(args:string[]){
  const fixed=['--seed',seed,'--preset',preset];
  if(args.length===1&&args[0]==='--smoke')return parseLabArgs([...fixed,'--cities','12','--factions','3','--people','72','--months','2']);
  if(args.length!==4||![args[0],args[2]].includes('--people')||![args[0],args[2]].includes('--months'))
    throw Error('USAGE: bun scripts/profile.ts (--people 700|1448 --months 1|3|12|36|60 | --smoke)');
  const options=parseLabArgs([...fixed,'--cities','50','--factions','8',...args]);
  if(![700,1448].includes(options.people)||![1,3,12,36,60].includes(options.months))throw Error('PROFILE_OUT_OF_RANGE');
  return options;
}

// Pages are immutable and shared across commits. Count every occurrence (including
// inherited public pages) but encode each page only once, never the whole archive.
function historyMeter(){
  const sizes=new WeakMap<object,number>();
  return (history:Visibility)=>{
    let extra=0;
    function shell(stream:Visibility['public']){
      extra+=Math.max(0,stream.pages.length-1); // commas inside []
      for(const page of stream.pages){
        let n=sizes.get(page);
        if(n===undefined){n=bytes(page);sizes.set(page,n);}
        extra+=n;
      }
      return {...stream,pages:[]};
    }
    const metadata={public:shell(history.public),inboxes:history.inboxes.map(shell)};
    return bytes(metadata)+extra;
  };
}

function footprint(s:Session,measure:ReturnType<typeof historyMeter>){
  const {visibility,...rest}=s.state;
  const historyBytes=measure(s.history);
  const visibilityBytes=bytes(visibility);
  const stateWithoutVisibilityBytes=bytes(rest);
  // Add the comma, quoted key, colon and value back without serializing old inline pages.
  const activeStateBytes=stateWithoutVisibilityBytes+Buffer.byteLength(',"visibility":')+visibilityBytes;
  const domainBytes=Object.fromEntries(Object.entries(s.state.domains).map(([id,value])=>[id,bytes(value)]));
  return {activeStateBytes,stateWithoutVisibilityBytes,visibilityBytes,historyBytes,pathArchiveBytes:bytes(s.pathArchive),domainBytes,
    logBytes:sum(s.commits.slice(-5).map(bytes))};
}

function chain(s:Session,monthIndex:number){
  const commits=s.commits.slice(monthIndex*5),last=commits.at(-1);
  if(s.candidate||s.steps!==(monthIndex+1)*39||s.state.weekIndex!==4*(monthIndex+1)||commits.length!==5||
    last?.kind!=='month'||last.period!==monthIndex||last.weekRefs.length!==4||
    !commits.slice(0,4).every((c,i)=>c.kind==='week'&&c.period===4*monthIndex+i&&c.hash===last.weekRefs[i]))
    throw Error(`PROFILE_MONTH_CHAIN: ${monthIndex}`);
  return {monthIndex,commits:commits.map(c=>c.hash),stateHash:last.stateHash};
}

// Only the probe child enters here. No awaits, reporting or setup inside the hook.
function probe(s:Session){
  const original=globalThis.structuredClone;
  let cloneCount=0,cloneBytes=0;
  try{
    globalThis.structuredClone=(value,options)=>{
      cloneCount++;
      cloneBytes+=bytes(value);
      return original(value,options);
    };
    const next=advance(s,digest);
    return {next,cloneCount,cloneBytes};
  }finally{globalThis.structuredClone=original;}
}

type Mode='timing'|'probe';
function replay(s:Session,options:ReturnType<typeof profileOptions>,mode:Mode){
  const {cities,seats,units,worldSeed,randomProfile}=s.state;
  const factions=new Set(cities.map(c=>c.ownerId)).size,aiSeats=seats.filter(a=>a.controller==='ai').length;
  const enabledDomains=Object.keys(s.state.domains).sort(compare);
  if(cities.length!==options.cities||units.length!==cities.length||factions!==options.factions||
    seats.length!==options.people||aiSeats!==seats.length||new Set(seats.map(a=>a.characterId)).size!==seats.length||
    worldSeed!==seed||randomProfile!=='zero'||canonical(enabledDomains)!==canonical(domains))throw Error('PROFILE_FIXTURE');
  const months=[],timings=[],copies=[],measure=historyMeter();
  let cumulativeLogBytes=0;
  for(let monthIndex=0;monthIndex<options.months;monthIndex++){
    const stepUs=[],stepCloneCounts=[],stepCloneBytes=[];
    for(let i=0;i<schedule.length;i++){
      if(mode==='timing'){
        const start=performance.now();
        s=advance(s,digest);
        stepUs.push(Math.round((performance.now()-start)*1000));
      }else{
        const row=probe(s);
        s=row.next;
        stepCloneCounts.push(row.cloneCount);
        stepCloneBytes.push(row.cloneBytes);
      }
    }
    months.push(chain(s,monthIndex));
    if(mode==='timing')timings.push({monthIndex,stepUs,advanceUs:sum(stepUs)});
    else{
      const sizes=footprint(s,measure);
      cumulativeLogBytes+=sizes.logBytes;
      copies.push({monthIndex,...sizes,cumulativeLogBytes,stepCloneCounts,stepCloneBytes,
        cloneCount:sum(stepCloneCounts),cloneBytes:sum(stepCloneBytes)});
    }
  }
  const summary={version,preset,seed:worldSeed,randomProfile,cities:cities.length,factions,units:units.length,people:seats.length,
    aiSeats,enabledDomains,plugins:s.rules.orderedPlugins,manifestHash:s.rules.manifestHash,scriptHash:digest(canonical(s.script)),
    genesisHash:s.genesisHash,historyInState:!('history' in s),schedule,months,steps:s.steps,commitCount:s.commits.length,head:s.commits.at(-1)!.hash};
  return {summary,timings,copies};
}

function isolated(args:string[],mode:Mode){
  const child=Bun.spawnSync([process.execPath,import.meta.path,'--worker',mode,...args]);
  if(child.exitCode!==0||child.stderr.length)throw Error(`${mode}: ${child.stderr.toString()||child.exitCode}`);
  const result:ReturnType<typeof replay>=JSON.parse(child.stdout.toString());
  const peakRssBytes=child.resourceUsage.maxRSS;
  if(!Number.isSafeInteger(peakRssBytes)||peakRssBytes<=0)throw Error(`PROFILE_RSS: ${mode}`);
  return {...result,peakRssBytes};
}

function report(args:string[]){
  const timing=isolated(args,'timing'),probe=isolated(args,'probe');
  const {summary,timings}=timing,expected=canonical(summary),actual=canonical(probe.summary);
  if(expected!==actual){
    const m=summary.months.findIndex((row,i)=>canonical(row)!==canonical(probe.summary.months[i]));
    throw Error(`PROFILE_DIFFERENCE: monthIndex=${m} expected=${digest(expected)} actual=${digest(actual)}`);
  }
  // Per-month arrays are indexed by schedule, including all four occurrences of each W phase.
  const totals=new Map([...new Set(schedule)].map(phase=>[phase,{phase,steps:0,advanceUs:0,cloneCount:0,cloneBytes:0}]));
  for(const [m,t] of timings.entries()){
    const c=probe.copies[m]!;
    for(const [i,phase] of schedule.entries()){
      const row=totals.get(phase)!;
      row.steps++;row.advanceUs+=t.stepUs[i]!;row.cloneCount+=c.stepCloneCounts[i]!;row.cloneBytes+=c.stepCloneBytes[i]!;
    }
  }
  const phases=[...totals.values()],cpu=cpus();
  return {summary,checks:{timing:digest(expected),probe:digest(actual)},copies:probe.copies,
    performance:{environment:{bun:Bun.version,platform:process.platform,arch:process.arch,os:osVersion(),release:release(),cpu:cpu[0]!.model,
      logicalCpus:cpu.length,totalMemoryBytes:totalmem(),parallelism:1,build:'bun-ts',powerMode:'unknown'},
      clock:'performance.now() -> us',peakSource:'Bun.spawnSync().resourceUsage.maxRSS (bytes)',
      cloneSource:'structuredClone inputs during advance only; UTF-8 JSON bytes',
      logSource:'sum of individual commit UTF-8 JSON bytes, no array punctuation',
      timing:{peakRssBytes:timing.peakRssBytes,months:timings,advanceUs:sum(timings.map(t=>t.advanceUs))},
      probe:{peakRssBytes:probe.peakRssBytes,cloneCount:sum(phases.map(p=>p.cloneCount)),cloneBytes:sum(phases.map(p=>p.cloneBytes))},phases}};
}

async function main(args:string[]){
  if(Bun.version!=='1.5.0')throw Error('PROFILE_REQUIRES_BUN_1.5.0');
  if(args[0]!=='--worker'){
    profileOptions(args);
    return report(args);
  }
  const mode=args[1];
  if(mode!=='timing'&&mode!=='probe')throw Error('PROFILE_MODE');
  const options=profileOptions(args.slice(2));
  const rules=await loadRuleset('.',preset,digest),script=labScript(options);
  script.domains=[...domains];
  return replay(createWorld(script,rules,digest),options,mode);
}
if(import.meta.main){
  try{console.log(canonical(await main(process.argv.slice(2))));}
  catch(e){console.error(JSON.stringify({error:e instanceof Error?e.message:String(e)}));process.exitCode=1;}
}
