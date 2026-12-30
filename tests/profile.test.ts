import {expect,test} from 'bun:test';
import {canonical} from '../engine/core/canonical.ts';
import {advanceBy,createWorld,schedule} from '../engine/core/kernel.ts';
import {profileOptions} from '../scripts/profile.ts';
import {digest} from '../simulator/cli.ts';
import {labScript,parseLabArgs} from '../simulator/lab.ts';
import {loadRuleset} from '../simulator/loader.ts';

const domains=['economy','intel','life','politics','registry','tactics','treaties','war'];
const cli=(...args:string[])=>Bun.spawnSync([process.execPath,'scripts/profile.ts',...args]);
const bytes=(value:unknown)=>Buffer.byteLength(JSON.stringify(value));
const sum=(values:number[])=>values.reduce((a,b)=>a+b,0);
function smoke(){
  const result=cli('--smoke');
  expect(result.stderr.toString()).toBe('');expect(result.exitCode).toBe(0);
  const text=result.stdout.toString().trim(),data=JSON.parse(text);
  expect(text).toBe(canonical(data));
  const hash=digest(canonical(data.summary));
  expect(data.checks).toEqual({timing:hash,probe:hash});
  return data;
}

test('profile: only the two full lab sizes and explicit horizons, or smoke',()=>{
  for(const people of [700,1448])for(const months of [1,3,12,36,60]){
    expect(profileOptions(['--months',String(months),'--people',String(people)])).toMatchObject({
      cities:50,factions:8,people,months,seed:'d4.test',preset:'standard',reverse:false});
  }
  for(const args of [[],['--smoke','--months','1'],['--people','700','--people','1448'],['--people','300','--months','3'],
    ['--people','1448','--months','2'],['--people','700','--months','01'],['--people','700','--months','61']])
    expect(()=>profileOptions(args)).toThrow();
  const bad=cli('--people','700','--months','4');
  expect(bad.exitCode).not.toBe(0);expect(bad.stdout.length).toBe(0);
  expect(JSON.parse(bad.stderr.toString()).error).toBe('PROFILE_OUT_OF_RANGE');
});

test('profile: both isolated passes match uninstrumented lab commits and exact month-end JSON sizes',async()=>{
  const original=globalThis.structuredClone;
  const {summary,copies,performance}=smoke();
  expect(globalThis.structuredClone).toBe(original);
  expect(summary).toMatchObject({people:72,aiSeats:72,cities:12,factions:3,units:12,enabledDomains:domains,
    randomProfile:'zero',steps:78,commitCount:10,schedule:[...schedule]});
  expect(summary.months).toHaveLength(2);expect(copies).toHaveLength(2);
  const script=labScript(parseLabArgs(['--seed','d4.test','--months','2']));
  script.domains=[...domains];
  let s=createWorld(script,await loadRuleset('.','standard',digest),digest);
  expect(summary.genesisHash).toBe(s.genesisHash);expect(summary.scriptHash).toBe(digest(canonical(s.script)));
  for(let m=0;m<2;m++){
    s=advanceBy(s,39,digest);
    const commits=s.commits.slice(m*5),{visibility,...rest}=s.state;
    expect(summary.months[m]).toEqual({monthIndex:m,commits:commits.map(c=>c.hash),stateHash:commits.at(-1)!.stateHash});
    // Full re-encoding is cheap here and independent of the page-size cache.
    expect(copies[m]).toMatchObject({activeStateBytes:bytes(s.state),stateWithoutVisibilityBytes:bytes(rest),
      visibilityBytes:bytes(visibility),historyBytes:bytes('history' in s?s.history:visibility),
      monthIndex:m,logBytes:sum(commits.map(bytes)),cumulativeLogBytes:sum(s.commits.map(bytes)),
      domainBytes:Object.fromEntries(domains.map(id=>[id,bytes(s.state.domains[id])]))});
  }
  expect(summary.head).toBe(s.commits.at(-1)!.hash);
  const {timing,probe,phases}=performance;
  expect(timing.peakRssBytes).toBeGreaterThan(0);expect(probe.peakRssBytes).toBeGreaterThan(0);
  expect(timing.months).toHaveLength(2);
  let elapsed=0,count=0,size=0;
  for(let m=0;m<2;m++){
    const {stepUs}=timing.months[m],{stepCloneCounts,stepCloneBytes}=copies[m];
    for(const values of [stepUs,stepCloneCounts,stepCloneBytes])expect(values).toHaveLength(39);
    expect(timing.months[m]).toMatchObject({monthIndex:m,advanceUs:sum(stepUs)});
    expect(copies[m]).toMatchObject({cloneCount:sum(stepCloneCounts),cloneBytes:sum(stepCloneBytes)});
    elapsed+=sum(stepUs);count+=sum(stepCloneCounts);size+=sum(stepCloneBytes);
  }
  expect(phases).toHaveLength(18);
  for(const [j,phase] of [...new Set(schedule)].entries()){
    const indices=schedule.flatMap((p,i)=>p===phase?[i]:[]);
    const grouped=(a:number[],b:number[])=>sum(indices.map(i=>a[i]!+b[i]!));
    expect(phases[j]).toEqual({phase,steps:phase.startsWith('W')?8:2,
      advanceUs:grouped(timing.months[0].stepUs,timing.months[1].stepUs),
      cloneCount:grouped(copies[0].stepCloneCounts,copies[1].stepCloneCounts),
      cloneBytes:grouped(copies[0].stepCloneBytes,copies[1].stepCloneBytes)});
  }
  expect(elapsed).toBeGreaterThan(0);expect(timing.advanceUs).toBe(elapsed);
  expect(count).toBeGreaterThan(0);expect(size).toBeGreaterThan(count);
  expect(probe).toMatchObject({cloneCount:count,cloneBytes:size});
  const repeated=smoke();
  expect(repeated.summary).toEqual(summary);expect(repeated.copies).toEqual(copies);
  expect(globalThis.structuredClone).toBe(original);
},15000);
