import {expect,test} from 'bun:test';
import {canonical} from '../engine/core/canonical.ts';
import {digest} from '../simulator/cli.ts';
import {lab} from '../simulator/lab.ts';

const cli=(flag:string)=>Bun.spawnSync([process.execPath,'scripts/scale.ts',flag]);
function report(flag:string){
  const result=cli(flag);
  expect(result.stderr.toString()).toBe('');expect(result.exitCode).toBe(0);
  const text=result.stdout.toString().trim(),data=JSON.parse(text);
  expect(text).toBe(canonical(data));
  const [{baseline,checks}]=data.summary,[{runs,growth}]=data.performance.groups;
  expect(checks).toEqual(['forward','reverse','restore'].map(mode=>({mode,summaryHash:digest(canonical(baseline))})));
  expect(canonical(data.summary)).not.toMatch(/wallUs|advanceUs|peakRssBytes|peakSoFarKiB|checkpointUs/);
  expect(runs).toHaveLength(3);
  for(const [i,run] of runs.entries()){
    expect(run.mode).toBe(checks[i].mode);expect(run.months).toHaveLength(baseline.months.length);
    expect(run.checkpointAfterMonths).toBe(i===2?1:null);
    if(i===2)expect(run.checkpointUs).toBeGreaterThan(0);
    let us=0,peak=0;
    for(const month of run.months){
      expect(month.weekUs).toHaveLength(4);
      expect(month.advanceUs).toBe(month.openUs+month.closeUs+month.weekUs.reduce((a:number,b:number)=>a+b));
      us+=month.advanceUs;
      expect(month.peakSoFarKiB).toBeGreaterThanOrEqual(peak);peak=month.peakSoFarKiB;
    }
    expect(peak).toBeGreaterThan(0);expect(run.peakRssBytes).toBeGreaterThanOrEqual(peak*1024);
    expect(run.advanceUs).toBe(us);expect(run.wallUs).toBeGreaterThanOrEqual(us+run.checkpointUs);
  }
  const times=runs[0].months,early=times[0].advanceUs,late=times.at(-1).advanceUs;
  expect(growth.advanceUs).toEqual({windowMonths:1,early,late,delta:late-early});
  return baseline;
}

test('scale: smoke agrees with lab on each weekly and monthly commit, including replay',async()=>{
  const baseline=report('--smoke');
  expect(baseline).toMatchObject({cities:12,factions:3,people:72,aiSeats:72,enabledDomains:[],commitCount:10});
  const {summary}=await lab(['--months','2','--seed','d4.test']);
  expect(baseline.manifestHash).toBe(summary.manifestHash);expect(baseline.scriptHash).toBe(summary.scriptHash);
  for(const [i,row] of summary.months.entries()){
    expect(baseline.months[i].commits).toEqual(row.commits.map(c=>c.hash));
    expect(baseline.months[i].stateHash).toBe(row.commits.at(-1)!.stateHash);
  }
},15000);

test('scale: the small season control has eight actual domains, not 1448 seats',()=>{
  expect(report('--season')).toMatchObject({cities:5,factions:2,people:3,commitCount:15,
    enabledDomains:['economy','intel','life','politics','registry','tactics','treaties','war']});
},15000);

test('scale: invalid options fail with JSON on stderr only',()=>{
  const bad=cli('--months');
  expect(bad.exitCode).not.toBe(0);expect(bad.stdout.length).toBe(0);
  expect(JSON.parse(bad.stderr.toString()).error).toContain('USAGE');
});
