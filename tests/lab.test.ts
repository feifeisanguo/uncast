import {expect,test} from 'bun:test';
import {canonical} from '../engine/core/canonical.ts';
import {advanceBy,createWorld,schedule} from '../engine/core/kernel.ts';
import {digest} from '../simulator/cli.ts';
import {lab,labScript,parseLabArgs} from '../simulator/lab.ts';
import {loadRuleset} from '../simulator/loader.ts';

const args=['--cities','12','--people','72','--months','2','--factions','3','--seed','d4.test','--repeat','2','--preset','standard'];

test('lab: only explicit, bounded options, no retries or silent overrides',()=>{
  for(const invalid of [['--seed'],['--seed','--timing'],['--seed','../x'],['--seed','constructor'],['--seed','x'.repeat(65)],
    ['--months','0'],['--months','61'],['--months','02'],['--months','1e1'],['--months','1.5'],['--months','+1'],
    ['--people','71'],['--cities','13'],['--factions','4'],['--repeat','6'],['--repeat','-1'],['--preset','../heavy'],
    ['--preset','new'],['--reverse','false'],['--trace'],['extra'],['--timing','--timing'],['--cities','12','--cities','30']]){
    expect(()=>parseLabArgs(invalid)).toThrow();
  }
});

test('WORLD-001: every size combination enters the real kernel with seated AI and no orders',async()=>{
  const rules=await loadRuleset('.','standard',digest);
  for(const cities of [12,30,50])for(const factions of [3,8,12])for(const people of [72,300,700,1448]){
    const options=parseLabArgs(['--cities',String(cities),'--factions',String(factions),'--people',String(people)]);
    const {script,state:g}=createWorld(labScript(options),rules,digest);
    expect(script.intents).toEqual([]);expect(script.facts).toEqual([]);
    expect(g.cities).toHaveLength(cities);expect(g.units).toHaveLength(cities);expect(g.rosters).toHaveLength(cities);
    expect(g.seats).toHaveLength(people);
    const owners=new Set(g.cities.map(c=>c.ownerId)),rulers=g.seats.filter(s=>s.role==='ruler');
    expect(owners.size).toBe(factions);expect(rulers).toHaveLength(factions);
    expect(new Set(rulers.map(s=>s.factionId))).toEqual(owners);
    const ids=[g.worldId,...owners,...[g.cities,g.units,g.roads,g.seats,g.borders!].flatMap(rows=>rows.map(x=>x.id)),
      ...g.units.map(u=>u.rationLineId),...g.rosters.flatMap(r=>r.cohorts.map(c=>c.id)),...g.seats.map(s=>s.characterId)];
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(g.seats.map(s=>s.politics)).size).toBeGreaterThan(1);
    expect(g.seats.every(s=>s.controller==='ai'&&s.characterId&&s.politics!==undefined&&
      (s.role==='governor'||s.role==='general'?g.cities.some(c=>c.id===s.cityId&&c.ownerId===s.factionId):
        s.cityId===undefined&&(s.role==='minister'||s.role==='ruler')))).toBe(true);
    expect(new Set(g.seats.filter(s=>s.role==='governor').map(s=>s.cityId)).size).toBe(cities);
    expect(new Set(g.seats.map(s=>s.role)).size).toBe(4);
    expect(g.cities.every(c=>c.populationPersons!>0&&c.cityDefense!==undefined&&g.units.filter(u=>u.cityId===c.id&&u.troopCount>0).length===1)).toBe(true);
    expect(g.borders!.every(b=>b.terrain&&b.distance)).toBe(true);
    expect(g.borders!.some(b=>b.distance===1&&b.terrain==='plain'&&
      g.units.find(u=>u.cityId===b.fromCityId)!.ownerId!==g.units.find(u=>u.cityId===b.toCityId)!.ownerId)).toBe(true);
  }
},20000);

test('lab: changing the seed changes initial inputs, reverse reorders real input tables',()=>{
  const o=parseLabArgs(args),a=labScript(o),b=labScript(o,true);
  expect(labScript({...o,seed:'other'}).genesis.cities).not.toEqual(a.genesis.cities);
  for(const key of ['cities','seats','units','roads','borders'] as const)expect(b.genesis[key]).toEqual(a.genesis[key]!.toReversed());
  expect(b.rosters).toEqual(a.rosters!.toReversed());
});

test('CLOCK-001 / SAVE-001: check actual monthly commits, event counts, replay and reversal',async()=>{
  const {summary,checks,summaryHash}=await lab(args);
  expect(summaryHash).toBe(digest(canonical(summary)));
  expect(checks).toEqual([{reversed:false,restored:false,summaryHash},{reversed:true,restored:true,summaryHash}]);
  expect(summary.months).toHaveLength(2);expect(summary.commitCount).toBe(10);
  const rules=await loadRuleset('.','standard',digest);
  let s=createWorld(labScript(parseLabArgs(args)),rules,digest);
  for(const [index,row] of summary.months.entries()){
    s=advanceBy(s,schedule.length,digest);
    const entries=s.commits.slice(index*5),events=entries.flatMap(c=>c.events);
    expect(row.monthIndex).toBe(index);expect(row.weekIndex).toBe((index+1)*4);
    expect(row.commits).toEqual(entries.map(c=>({hash:c.hash,stateHash:c.stateHash})));
    expect(row.events).toEqual(Object.fromEntries([...new Set(events.map(e=>e.kind))].map(k=>[k,events.filter(e=>e.kind===k).length])));
    expect(row.events.fed).toBe(48);expect(row.balances).toEqual(s.state.balances);
    expect(row.troops.active).toBe(s.state.units.reduce((n,u)=>n+u.troopCount,0));
    expect(row.balances.food).toBe(row.grainInTransit+s.state.cities.reduce((n,c)=>n+c.grain,0));
    expect(row.balances.gold).toBe(s.state.cities.reduce((n,c)=>n+c.gold,0));
  }
  expect(summary.head).toBe(s.commits.at(-1)!.hash);
  const reversed=await lab([...args,'--reverse','--timing']);
  expect(reversed.summary).toEqual(summary);expect(reversed.timing?.weekUs).toHaveLength(8);
  expect(reversed.timing?.closeUs).toHaveLength(2);
},20000);

test('lab CLI: canonical JSON only on success; invalid request exits without stdout',()=>{
  const cli=(...params:string[])=>Bun.spawnSync([process.execPath,'simulator/lab.ts',...params]);
  const good=cli('--preset','heavy','--months','1');
  expect(good.exitCode).toBe(0);expect(good.stderr.length).toBe(0);
  const text=good.stdout.toString().trim(),report=JSON.parse(text);
  expect(text).toBe(canonical(report));expect(report.config.preset).toBe('heavy');expect(report.timing).toBeUndefined();
  expect(report.summaryHash).toBe(digest(canonical(report.summary)));
  const bad=cli('--months','1foo');
  expect(bad.exitCode).not.toBe(0);expect(bad.stdout.length).toBe(0);expect(bad.stderr.toString()).toContain('--months');
},10000);
