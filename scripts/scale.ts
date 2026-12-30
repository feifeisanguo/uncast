import {cpus,release,totalmem,version as osVersion} from 'node:os';
import {canonical,compare} from '../engine/core/canonical.ts';
import {advance,createWorld,restore,save,schedule,version,type Session} from '../engine/core/kernel.ts';
import {parseScript} from '../protocol/validate.ts';
import {digest} from '../simulator/cli.ts';
import {labScript,parseLabArgs} from '../simulator/lab.ts';
import {loadRuleset,parsePluginJson} from '../simulator/loader.ts';

const cases={
  lab700:{cities:50,factions:8,people:700,months:12},
  lab1448:{cities:50,factions:8,people:1448,months:12},
  full700:{cities:50,factions:8,people:700,months:3},
  full1448:{cities:50,factions:8,people:1448,months:3},
  smoke:{cities:12,factions:3,people:72,months:2},
  season:{cities:5,factions:2,people:3,months:3}
};
type Case=keyof typeof cases;
const modes=['forward','reverse','restore'] as const;
type Mode=typeof modes[number];
const preset='standard',seed='d4.test';
const domains=['economy','intel','life','politics','registry','tactics','treaties','war'];
const open=schedule.indexOf('W0'),week=schedule.indexOf('W6')-open+1,close=schedule.length-schedule.indexOf('C1');
const elapsed=(start:number)=>Math.round((performance.now()-start)*1000);
const sum=(values:number[])=>values.reduce((a,b)=>a+b,0);

async function fixture(id:Case,reverse:boolean){
  if(id==='season'){
    const script=parseScript(parsePluginJson(await Bun.file('scenarios/season.json').text()));
    if(reverse){script.domains?.reverse();script.genesis.seats.reverse();script.intents.reverse();}
    return script;
  }
  const args=Object.entries(cases[id]).flatMap(([key,value])=>['--'+key,String(value)]);
  const script=labScript(parseLabArgs([...args,'--seed',seed,'--preset',preset]),reverse);
  if(id.startsWith('full'))script.domains=reverse?domains.toReversed():[...domains];
  return script;
}

function monthRow(s:Session,index:number){
  const commits=s.commits.slice(index*5),last=commits.at(-1)!;
  if(s.candidate||s.state.weekIndex!==4*(index+1)||commits.length!==5||last.kind!=='month'||last.period!==index||
    last.weekRefs.length!==4||!commits.slice(0,4).every((c,i)=>c.kind==='week'&&c.period===4*index+i&&c.hash===last.weekRefs[i]))
    throw Error(`SCALE_MONTH_CHAIN: ${index}`);
  return {monthIndex:index,commits:commits.map(c=>c.hash),stateHash:last.stateHash,
    events:sum(commits.map(c=>c.events.length)),logBytes:sum(commits.map(c=>Buffer.byteLength(canonical(c)))),
    stateBytes:Buffer.byteLength(canonical(s.state))};
}

async function worker(id:Case,mode:Mode){
  const rules=await loadRuleset('.',preset,digest);
  let s=createWorld(await fixture(id,mode==='reverse'),rules,digest);
  const {cities,seats,units,worldSeed,randomProfile}=s.state;
  const size=cases[id],enabledDomains=Object.keys(s.state.domains).sort(compare);
  const aiSeats=seats.filter(a=>a.controller==='ai').length;
  if(cities.length!==size.cities||new Set(cities.map(c=>c.ownerId)).size!==size.factions||seats.length!==size.people||
    new Set(seats.map(a=>a.characterId)).size!==size.people||randomProfile!=='zero'||
    canonical(enabledDomains)!==canonical(id==='season'||id.startsWith('full')?domains:[])||
    (id!=='season'&&(aiSeats!==size.people||worldSeed!==seed||units.length!==size.cities)))
    throw Error(`SCALE_FIXTURE: ${id}`);
  const months:ReturnType<typeof monthRow>[]=[],timings=[];
  const checkpointMonth=Math.floor(size.months/2);
  let checkpointUs=0;
  function measure(steps:number){
    const start=performance.now();
    for(let i=0;i<steps;i++)s=advance(s,digest,mode==='reverse'?'reverse':'forward');
    return elapsed(start);
  }
  for(let m=0;m<size.months;m++){
    if(mode==='restore'&&m===checkpointMonth){
      const start=performance.now();
      s=restore(JSON.parse(canonical(save(s,digest))),rules,digest);
      checkpointUs=elapsed(start);
    }
    const openUs=measure(open),weekUs=Array.from({length:4},()=>measure(week)),closeUs=measure(close);
    const advanceUs=openUs+sum(weekUs)+closeUs;
    timings.push({openUs,weekUs,closeUs,advanceUs,peakSoFarKiB:process.resourceUsage().maxRSS});
    months.push(monthRow(s,m));
  }
  const summary={id,cities:cities.length,factions:size.factions,people:seats.length,seed:worldSeed,randomProfile,preset,aiSeats,units:units.length,enabledDomains,
    version,plugins:rules.orderedPlugins,manifestHash:rules.manifestHash,scriptHash:digest(canonical(s.script)),
    genesisHash:s.genesisHash,monthsCount:size.months,months,steps:s.steps,commitCount:s.commits.length,head:s.commits.at(-1)!.hash};
  return {summary,performance:{mode,checkpointAfterMonths:mode==='restore'?checkpointMonth:null,checkpointUs,
    advanceUs:sum(timings.map(t=>t.advanceUs)),months:timings}};
}

type Result=Awaited<ReturnType<typeof worker>>;
function isolated(id:Case,mode:Mode){
  const start=performance.now();
  const child=Bun.spawnSync([process.execPath,import.meta.path,'--worker',id,mode]);
  const wallUs=elapsed(start);
  if(child.exitCode!==0||child.stderr.length)throw Error(`${id}/${mode}: ${child.stderr.toString()||child.exitCode}`);
  const {summary,performance:metrics}:Result=JSON.parse(child.stdout.toString());
  // Bun 1.5.0: spawnSync reports lifetime maxRSS in bytes, process.resourceUsage in KiB.
  const peakRssBytes=child.resourceUsage.maxRSS,last=metrics.months.at(-1)!.peakSoFarKiB;
  if(!Number.isSafeInteger(peakRssBytes)||!(last>0)||peakRssBytes<last*1024)throw Error(`SCALE_RSS: ${id}/${mode}`);
  return {summary,performance:{...metrics,wallUs,peakRssBytes}};
}

function growth(values:number[]){
  const windowMonths=Math.min(3,Math.floor(values.length/2));
  const mean=(rows:number[])=>Math.round(sum(rows)/windowMonths);
  const early=mean(values.slice(0,windowMonths)),late=mean(values.slice(-windowMonths));
  return {windowMonths,early,late,delta:late-early};
}

function group(id:Case){
  const first=isolated(id,'forward'),expected=canonical(first.summary);
  const checks=[{mode:'forward',summaryHash:digest(expected)}],runs=[first.performance];
  for(const mode of ['reverse','restore'] as const){
    const result=isolated(id,mode),actual=canonical(result.summary);
    if(actual!==expected){
      const month=first.summary.months.findIndex((row,i)=>canonical(row)!==canonical(result.summary.months[i]));
      throw Error(`SCALE_DIFFERENCE: ${id}/${mode} monthIndex=${month} expected=${checks[0]!.summaryHash} actual=${digest(actual)}`);
    }
    checks.push({mode,summaryHash:digest(actual)});
    runs.push(result.performance);
  }
  const {months}=first.summary,times=first.performance.months;
  return {summary:{baseline:first.summary,checks,growth:{logBytes:growth(months.map(m=>m.logBytes)),stateBytes:growth(months.map(m=>m.stateBytes))}},
    performance:{id,runs,growth:{advanceUs:growth(times.map(t=>t.advanceUs)),peakSoFarKiB:growth(times.map(t=>t.peakSoFarKiB))}}};
}

async function main(args:string[]){
  if(Bun.version!=='1.5.0')throw Error('SCALE_REQUIRES_BUN_1.5.0');
  const [flag,id,mode]=args;
  if(args.length===3&&flag==='--worker'&&id&&Object.hasOwn(cases,id)&&mode&&modes.includes(mode as Mode))
    return worker(id as Case,mode as Mode);
  if(args.length>1||args.length===1&&flag!=='--smoke'&&flag!=='--season'&&flag!=='--full')throw Error('USAGE: bun scripts/scale.ts [--smoke | --season | --full]');
  const ids:Case[]=flag==='--smoke'?['smoke']:flag==='--season'?['season']:flag==='--full'?['full700','full1448']:['lab700','lab1448'];
  const groups=ids.map(group);
  if(new Set(groups.map(g=>g.summary.baseline.manifestHash)).size!==1)throw Error('SCALE_RULESET_CHANGED');
  const cpu=cpus();
  return {summary:groups.map(g=>g.summary),performance:{environment:{bun:Bun.version,arch:process.arch,platform:process.platform,
    os:osVersion(),release:release(),cpu:cpu[0]!.model,logicalCpus:cpu.length,totalMemoryBytes:totalmem(),
    parallelism:1,build:'bun-ts',powerMode:'unknown'},clock:'performance.now() -> us',
    peakSource:'Bun.spawnSync().resourceUsage.maxRSS (bytes)',monthlySource:'process.resourceUsage().maxRSS (KiB)',
    groups:groups.map(g=>g.performance)}};
}
if(import.meta.main){
  try{console.log(canonical(await main(process.argv.slice(2))));}
  catch(e){console.error(JSON.stringify({error:e instanceof Error?e.message:String(e)}));process.exitCode=1;}
}
