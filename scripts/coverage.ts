// Read-only audit. The two tables in d46-coverage.md are the reviewed inventory,
// not a list of passing tests. No historical trial code or generated baselines.
import assert from 'node:assert/strict';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Script, Unit, Roster } from '../protocol/model.ts';

const root = resolve(import.meta.dir, '..');
const reportPath = 'docs/validation/d46-coverage.md';
const goldenPath = 'docs/validation/golden-cases.md';
const cache = new Map<string, string>();
function read(path: string): string {
  if (!cache.has(path)) {
    let dir = root;
    for (const name of path.split('/')) {
      assert(/^[\w.-]+$/.test(name) && name !== '.' && name !== '..' && readdirSync(dir).includes(name), `Missing or invalid path: ${path}`);
      dir = resolve(dir, name);
      assert(!lstatSync(dir).isSymbolicLink(), `Unexpected link: ${path}`);
    }
    assert(lstatSync(dir).isFile(), path);
    cache.set(path, readFileSync(dir, 'utf8').replaceAll('\r\n', '\n'));
  }
  return cache.get(path)!;
}
function markdown(path: string) {
  return read(path).replace(/^```[^\n]*\n[\s\S]*?^```[ \t]*$/gm, '');
}
function documents(dir: string): string[] {
  return readdirSync(resolve(root, dir), {withFileTypes:true}).flatMap(f => {
    const path = `${dir}/${f.name}`;
    if (f.isDirectory()) return f.name === 'archive' ? [] : documents(path);
    return f.name.endsWith('.md') ? [path] : [];
  }).sort();
}
// Validate the live specification and the G43 mutations with the same parser.
const requiredStages: Record<string,string[]> = {
  'GOV-002':['W5','C3','C5'], 'GOV-003':['M4','W1','W0','W5','C3'], 'LIFE-003':['C5b','C5c'],
  'BTL-017':['W0','W2','W5'], 'BTL-018':['W0','W2','W5'], 'BTL-019':['W4','W5','W0','C2'],
};
function validType(type:string) {
  return type.split('|').every(t=>/^[A-Z]\w*(?:\[\d*\])?\??$/.test(t.trim()));
}
function validateRule(id:string, part:string) {
  assert.deepEqual([...part.matchAll(/^- (阶段|输入|前置|执行|输出|异常|验收)：\S/gm)].map(m=>m[1]),
    ['阶段','输入','前置','执行','输出','异常','验收'], id);
  const stages = /^- 阶段：(.+)$/m.exec(part)![1]!;
  for (const stage of requiredStages[id]??[]) {
    // A reference such as “C5 读 C3 输出” is not the C3 settlement step.
    const pattern = id==='GOV-002' ? `(?:^|；)\\s*${stage}\\b` : `\\b${stage}\\b`;
    assert(new RegExp(pattern).test(stages), `${id}: missing ${stage}`);
  }
  const signature = /^- 输入：`\w+\(([^()`\n]+)\) -> ([^`\n]+)`/m.exec(part);
  assert(signature && validType(signature[2]!), `${id}: signature`);
  for (const arg of signature[1]!.split(',')) {
    const parameter = /^([a-z]\w*):\s*(.*)$/.exec(arg.trim());
    assert(parameter && validType(parameter[2]!), `${id}: invalid parameter ${arg.trim()}`);
  }
}
const blocks = new Map<string,string>();
const definitions = new Map<string, {path:string; title:string}>();
const refs = new Set<string>();
for (const path of documents('docs')) {
  const text = markdown(path);
  for (const [id] of text.matchAll(/\b[A-Z]{2,}-\d{3}\b/g)) refs.add(id);
  for (const part of text.split(/^### /m).slice(1)) {
    const header = /^([A-Z]+-\d{3}) 【(?:修正|沿用|提案|待定)】(.+)/.exec(part);
    assert(header && /^docs\/(rules|contracts|balance)\//.test(path), `${path}: ${part.split('\n')[0]}`);
    const id = header[1]!;
    assert(!definitions.has(id), `Duplicate rule ${id}`);
    validateRule(id,part);
    blocks.set(id,part);
    definitions.set(id, {path, title:header[2]!.trim()});
  }
}
assert.equal(definitions.size, 117, 'rule definitions');
for (const id of refs) assert(definitions.has(id), `Unknown rule ${id}`);
const cases = new Set<string>();
for (const line of markdown(goldenPath).split('\n')) {
  if (!/^\s*\|\s*G/.test(line)) continue;
  const row = /^\|\s*(G\d{2})\s*\|([^|]+)\|([^|]+)\|\s*$/.exec(line);
  assert(row && row[2]!.trim() && row[3]!.trim(), `Malformed case: ${line}`);
  const id = row[1]!;
  assert(!cases.has(id), `Duplicate case ${id}`);
  cases.add(id);
}
const expectedCases = Array.from({length:44}, (_,i)=>`G${String(i+1).padStart(2,'0')}`);
assert.deepEqual([...cases].sort(), expectedCases, goldenPath);
const report = markdown(reportPath);
assert(!/^#{3}(?!#)|^#{5}/m.test(report), 'report heading level');
for (const [id] of report.matchAll(/\bG\d{2,}\b/g)) assert(cases.has(id), `Unknown case ${id}`);

// Anchors are navigation checks, never proof of behavior. Only runtime sources
// can be cited in the implementation column; a test name or comment cannot.
const tests = new Set<string>();
function checkAnchor(ref: string, test: boolean) {
  if (test) {
    const m = /^(tests\/(?:[\w-]+\/)*[\w.-]+\.test\.ts):([1-9]\d*)$/.exec(ref);
    assert(m, `Invalid test reference ${ref}`);
    const source = read(m[1]!).replace(/\/\*[\s\S]*?\*\//g,comment=>comment.replace(/[^\n]/g,''));
    const lines = source.split('\n').slice(Number(m[2])-1);
    const start = /^\s*(?:test|it)\s*\(/;
    assert(start.test(lines[0]??''), `No active test at ${ref}`);
    const indent = /^\s*/.exec(lines[0]!)![0];
    const end = lines.findIndex((s,i)=>i>0 && (start.test(s) || s.startsWith(indent+'});')));
    const body = lines.slice(0,end<0?undefined:end).join('\n').replace(/^\s*\/\/.*$/gm,'').replace(/^\s*(?:test|it)\s*\(.*?=>/,'');
    assert(/\b(?:expect|assert)\s*[.(]/.test(body), 'Inspect assertions: '+ref);
    tests.add(m[1]!);
  } else {
    const m = /^((?:engine|protocol|simulator)\/(?:[\w-]+\/)*[\w-]+\.ts)#([a-zA-Z_]\w*)$/.exec(ref);
    assert(m, `Invalid source reference ${ref}`);
    const source = read(m[1]!).replace(/\/\*[\s\S]*?\*\//g,'');
    assert(new RegExp(`^\\s*(?:export\\s+)?(?:async\\s+)?(?:function|const|class)\\s+${m[2]}\\b`, 'm').test(source), `No declaration: ${ref}`);
  }
}
for (const [,ref] of report.matchAll(/`(tests\/[\w.-]+\.test\.ts:\d+)`/g)) checkAnchor(ref!,true);
const rules = new Map<string,string>();
const vectors = new Map<string,string>();
const levels = ['有实现','部分','缺口','仅规格'];
const scopes = ['提交','算子','规格','集成','领域','局部','未验证'];
const direct = new Map<string,string>();
for (const [,id,scope] of read('scripts/coverage.ts').matchAll(/^probe\('(G\d{2})','(算子|提交|局部|规格)',/gm)) {
  assert(id && scope && cases.has(id) && !direct.has(id), 'Invalid or duplicate probe '+id);
  direct.set(id,scope);
}
let spec = '';
for (const line of report.split('\n')) {
  if (line.startsWith('#### ')) {
    const m = /^#### \[.+?\]\(\.\.\/((?:rules|balance|contracts)\/[\w-]+\.md)\)$/.exec(line);
    assert(m, line);
    spec = `docs/${m[1]}`;
    read(spec);
  }
  if (!line.startsWith('|') || /^\|(?:-| 编号 )/.test(line)) continue;
  const row = line.slice(1,-1).split('|').map(s=>s.trim());
  assert(line.endsWith('|') && row.length===5 && row.every(Boolean), line);
  const [id,label,status,evidence,note] = row as [string,string,string,string,string];
  const golden = cases.has(id);
  const table = golden ? vectors : rules;
  assert(!table.has(id) && (golden?scopes:levels).includes(status) && note.length>=6, line);
  if (golden) {
    for (const rule of label.split('、')) assert(definitions.has(rule), `${id}: ${rule}`);
    if (status==='未验证') assert.equal(evidence,'—',line);
    if (direct.has(id)) assert.equal(direct.get(id),status,line);
    if (['提交','算子','规格'].includes(status)) assert(direct.has(id),line);
    if (!direct.has(id) && status!=='未验证') assert.notEqual(evidence,'—',line);
  } else {
    assert.deepEqual(definitions.get(id), {path:spec,title:label}, id);
    assert((status==='仅规格') === (evidence==='—'), line);
  }
  if (evidence!=='—') for (const ref of evidence.split('、')) checkAnchor(ref,golden);
  table.set(id,status);
}
assert.deepEqual([...rules.keys()].sort(), [...definitions.keys()].sort(), 'rule inventory');
assert.deepEqual([...vectors.keys()].sort(), expectedCases, 'case inventory');

const mode=Bun.argv.slice(2);
assert(mode.length===0 || (mode.length===1 && ['--probe','--operators'].includes(mode[0]!)), 'Expected --operators or --probe');
if (mode.length===0) {
  console.log(JSON.stringify({rules:rules.size,review:counts(rules,levels),golden:vectors.size,scope:counts(vectors,scopes),referencedTestFiles:tests.size,executed:false}));
  process.exit(0);
}
const { computeEfficiency, executionPermille, produce, attrition, feed } = await import('../engine/rules/domain.ts');
const { gradeOf } = await import('../engine/rules/formation.ts');
const { moveAlong } = await import('../engine/rules/tactics.ts');
const { receiveLoss, strikeDamage, zeroCarry } = await import('../engine/rules/roster.ts');
const { fulfillMuster } = await import('../engine/rules/muster.ts');
// Fixed expectations from golden-cases.md. G43 checks the scanner itself;
// matching an adjacent test (or passing this inventory check) never runs it.
const checked = new Map<string,string>();
function probe(id:string, scope:'算子'|'提交'|'局部'|'规格', check:()=>void) {
  assert.equal(vectors.get(id),scope,id);
  assert(!checked.has(id),id);
  try { check(); } catch (cause) { throw new Error(`Golden probe ${id}`, {cause}); }
  checked.set(id,scope);
}
const unit = (n:number, morale=70, id='u'):Unit=>({id,cityId:'C',ownerId:'north',rationLineId:id,troopCount:n,morale,deserted:0,routed:0});
const roster = (n:number,training=50,battleCount=1):Roster=>({unitId:'u',troopType:'spear',dead:0,
  cohorts:[{id:'a',status:'active',troopCount:n,training,battleCount}]});
const gov = (a:number,b:number,c:number,d:number,e:number,open=true)=>computeEfficiency(a,b,c,d,e,open,open?0:null,false);
probe('G01','算子',()=>assert.deepEqual(gov(1000,1000,1000,1000,1000),{governanceEfficiencyPermille:1000,tier:'畅通',autonomous:false}));
probe('G02','算子',()=>assert.deepEqual(gov(920,900,1000,900,1000),{governanceEfficiencyPermille:745,tier:'折损',autonomous:false}));
probe('G03','算子',()=>{
  assert.equal(gov(700,600,350,300,550).governanceEfficiencyPermille,250);
  assert.deepEqual(gov(1000,1000,1000,1000,1000,false),{governanceEfficiencyPermille:250,tier:'隔绝',autonomous:true});
});
probe('G04','算子',()=>assert.deepEqual([399,400,649,650,849,850].map(x=>gov(1000,1000,1000,x,1000).tier),['隔绝','迟滞','迟滞','折损','折损','畅通']));
assert.deepEqual([1,2,3,4].map(w=>produce(1,103,w)),[25,25,25,28]);
probe('G08','算子',()=>{
  const parts = [{id:'cavalry',grade:'regular',n:75},{id:'crossbow',grade:'regular',n:25}] as const;
  const result = moveAlong(parts,Array(7).fill({terrain:'plain'}));
  assert.equal(result.points,6);
  assert.deepEqual(result.steps.map(x=>x.spent),[1,1,1,1,1,1]);
  const blocked = moveAlong([...parts,{id:'engine',n:1,grade:'regular'}],[{terrain:'mountain'}]);
  assert.equal(blocked.stop,'impassable'); assert.equal(blocked.steps.length,0);
});
probe('G09','算子',()=>assert.deepEqual(([[20,3],[50,2],[95,0],[95,3]] as const).map(([t,b])=>gradeOf(roster(100,t,b))),['veteran','veteran','veteran','elite']));
probe('G14','算子',()=>{
  const troops=[unit(100,64)];
  assert.deepEqual(attrition(troops,feed(troops,0,30),true,40,0),[{...unit(96,64),deserted:4}]);
});
{
  const z=unit(100,70,'z'), a=unit(100,70,'a');
  for (const pair of [[z,a],[a,z]]) {
    const bill=feed(pair,1,10);
    assert.equal(bill.paid,1);
    assert.deepEqual(bill.shares.map(s=>[s.id,s.paidMilli,s.hungry]),[['a',1000,false],['z',0,true]]);
  }
}
probe('G38','算子',()=>{
  const army=roster(10); army.cohorts.push({...army.cohorts[0]!,id:'b'});
  const out=receiveLoss(unit(20),army,1,'hit',300,700);
  assert.equal(out.unit.troopCount,19); assert.equal(gradeOf(out.roster),'regular');
  const rows=out.roster.cohorts;
  assert.equal(rows.filter(c=>c.status==='active').reduce((v,c)=>v+c.battleCount*c.troopCount,0),28);
  assert.deepEqual(rows.filter(c=>c.status==='wounded').map(c=>[c.id,c.troopCount,c.battleCount]),[['a.whit',1,2]]);
});
{
  const factor=executionPermille(100,50,80);
  assert.equal(factor,1080); assert.equal(gov(1000,800,1000,factor,1000).governanceEfficiencyPermille,864);
}
const ford=JSON.parse(read('scenarios/ford.json')) as Script;
{
  const city={...ford.genesis.cities.find(c=>c.id==='C')!,gold:100,populationPersons:50500};
  const result=fulfillMuster({unitId:'u',cityId:'C',factionId:'north',seatId:'commander',intentId:'add',amount:40},city,unit(60,20),roster(60),1,false);
  assert.equal(result?.unit.morale,32);
}
probe('G43','规格',()=>{
  const governance=blocks.get('GOV-002')!, upkeep=blocks.get('BTL-017')!;
  validateRule('GOV-002',governance);
  assert(upkeep.includes('mode: Train | Rest'));
  validateRule('BTL-017',upkeep);
  assert.throws(()=>validateRule('GOV-002',governance.replaceAll('C3','')),/GOV-002: missing C3/);
  assert.throws(()=>validateRule('GOV-002',governance.replace('alienation: Int','alienation')),/GOV-002: invalid parameter alienation/);
  for (const invalid of ['mode','mode:','mode: Train |']) {
    const mutated=upkeep.replace('mode: Train | Rest',invalid);
    assert.throws(()=>validateRule('BTL-017',mutated),/BTL-017: invalid parameter mode/);
  }
});
if (mode[0]==='--operators') {
  console.log(JSON.stringify({directProbes:Object.fromEntries(checked),kernelExecuted:false}));
  process.exit(0);
}
const { advanceBy, createWorld, schedule } = await import('../engine/core/kernel.ts');
const { loadRuleset } = await import('../simulator/loader.ts');
const { digest } = await import('../simulator/cli.ts');
const standard=await loadRuleset(root,'standard',digest);
const run=(data:Script)=>advanceBy(createWorld(data,standard,digest),schedule.length,digest);
const events=(s:ReturnType<typeof run>,kind:string)=>s.commits.flatMap(c=>c.events).filter(e=>e.kind===kind);
function month(data:Script) {
  let s=createWorld(data,standard,digest);
  const weeks=[];
  for (const phase of schedule) {
    s=advanceBy(s,1,digest);
    if (phase==='W6') {
      const city=s.state.cities.find(c=>c.id==='C')!, u=s.state.units.find(x=>x.id==='garrison')!;
      weeks.push([city.grain,city.shortage,u.troopCount,u.deserted,u.morale]);
    }
  }
  assert.deepEqual(s.commits.map(c=>c.kind),['week','week','week','week','month']);
  return {s,weeks};
}
const heavy=await loadRuleset(root,'heavy',digest);
const {compileRuleset}=await import('../engine/plugin-host/compiler.ts');
const packs=structuredClone(standard.packs);
const harvest=packs.find(p=>p.manifest.id==='harvest')!;
harvest.files['coefficients.json']={yieldRate:6};
const trial=compileRuleset(packs,{id:'g07',plugins:[...standard.orderedPlugins],bindings:standard.bindings},digest);
probe('G07','提交',()=>{
  // Explicit trial coefficient: 19 × 6 × 900‰ rounds once to 103.
  const d=JSON.parse(read('scenarios/passes.json')) as Script;
  d.domains=['economy'];d.genesis.units=[];
  const city=d.genesis.cities[0]!;city.agriculture=19;city.grain=0;
  d.intents=[{kind:'act',domain:'economy',action:'policy',seatId:'ruler',intentId:'transport',weekIndex:0,sequence:0,args:{cityId:city.id,policy:'transport'}}];
  const s=advanceBy(createWorld(d,trial,digest),39,digest);
  const deposits=events(s,'produced').map(e=>e.data as {cityId:string;grain:number}).filter(x=>x.cityId===city.id);
  assert.deepEqual(deposits.map(x=>x.grain),[25,25,25,28]);
  assert.equal(s.state.cities.find(c=>c.id===city.id)!.grain,103);
});
probe('G44','提交',()=>{
  const d=JSON.parse(read('scenarios/recapture.json')) as Script;
  d.domains=['registry','treaties'];d.genesis.units=[unit(60,20,'u'),unit(0,0,'v')];
  d.rosters=[roster(60,80,3),{...roster(0),unitId:'v',cohorts:[]}];
  Object.assign(d.genesis.cities.find(c=>c.id==='C')!,{populationPersons:50500,gold:100,grain:100,cityMorale:100,
    trainingSite:{ownerId:'north',technology:true,region:true,level:1,damaged:false}});
  const h={seatId:'n',sequence:0},move={...h,kind:'act',domain:'registry'} as const;
  d.intents=[{...h,kind:'recruit',unitId:'u',amount:40,weekIndex:0,intentId:'add'},
    {...move,action:'split',args:{unitId:'u',targetUnitId:'v',amount:40},weekIndex:1,intentId:'split'},
    {...move,action:'merge',args:{unitId:'v',targetUnitId:'u'},weekIndex:2,intentId:'merge'},
    {...move,action:'retire',args:{unitId:'u',amount:10},weekIndex:3,intentId:'retire'},
    {...h,kind:'recruit',unitId:'u',amount:10,weekIndex:4,intentId:'recall'}];
  const s=advanceBy(createWorld(d,standard,digest),26,digest);
  assert.equal(events(s,'rosterReformed').length,2);assert.equal(s.state.units[0]!.morale,32);
  const after=advanceBy(s,25,digest);
  assert.equal(events(after,'rejected').length,0);assert.equal(after.state.units[0]!.morale,32);
  assert.equal(after.state.rosters[0]!.cohorts.reduce((n,b)=>n+b.troopCount*b.battleCount,0),180);
});
probe('G12','提交',()=>{
  const s=run(JSON.parse(read('scenarios/recapture.json')));
  assert.deepEqual(events(s,'cityTaken').map(e=>(e.data as {militaryControlId:string}).militaryControlId),['south','north']);
  assert.deepEqual(events(s,'delivered').map(e=>(e.data as {amount:number}).amount),[7]);
  assert.equal(s.state.cities.find(c=>c.id==='C')!.ownerId,'north');
  assert.equal(events(s,'controlSettled').length,0);assert.equal(events(s,'meritPosted').length,0);
});
probe('G27','提交',()=>{
  const d=JSON.parse(read('scenarios/recapture.json')) as Script;
  d.intents=[];d.rosters=[];d.genesis.cities[0]!.grain=1;
  d.genesis.units=['a','z'].map((id,i)=>({...d.genesis.units[0]!,id,forceId:i?'A':'B',rationLineId:id,troopCount:25}));
  const first=advanceBy(createWorld(d,heavy,digest),12,digest);
  const bill=events(first,'supplySummary').find(e=>(e.data as {cityId:string}).cityId==='B')!.data as {corps:{forceId:string;paidMilli:number}[]};
  assert.deepEqual(bill.corps.map(x=>[x.forceId,x.paidMilli]),[['A',0],['B',1000]]);
  assert.equal(first.state.balances.food,105);
});
probe('G41','提交',()=>{
  const s=run(JSON.parse(read('scenarios/passes.json')));
  const row=events(s,'governed').find(e=>(e.data as {cityId:string}).cityId==='X')!.data as {efficiency:number;factors:{executionPermille:number;pathPermille:number}};
  assert.deepEqual([row.factors.executionPermille,row.factors.pathPermille,row.efficiency],[1080,800,864]);
});
probe('G25','提交',()=>{
  const {s,weeks}=month(ford);
  const lanes=events(s,'governed').map(e=>e.data as {cityId:string;route:{path:string[];cost:number}|null}).filter(e=>e.cityId==='C');
  assert.deepEqual(lanes.map(e=>e.route && [e.route.path.join('/'),e.route.cost]),[['A/B/C',2],['A/D/C',4],null,['A/B/C',2]]);
  assert.deepEqual(weeks,[[0,true,100,0,64],[0,true,100,0,58],[0,true,96,4,52],[0,true,96,4,46]]);
});
probe('G34','提交',()=>{
  const data=structuredClone(ford); data.genesis.units[0]!.morale=18;
  const {s,weeks}=month(data);
  assert.equal(weeks[1]![4],6);assert.deepEqual(weeks[2],[0,true,0,4,0]);
  assert.equal(s.state.units[0]!.routed,96);
  for(const kind of ['cityTaken','battleRound','battleResolved','unitExited'])assert.equal(events(s,kind).length,0,kind);
  assert.equal(s.state.controls.find(c=>c.cityId==='C')!.militaryControlId,'north');
});
probe('G35','提交',()=>{
  const volley=run(JSON.parse(read('scenarios/volley.json')));
  const [combat]=events(volley,'battleResolved');
  const receipt=combat!.data as {strikes:{loss:number}[];defenderLoss:number;attackerLoss:number};
  assert.deepEqual(receipt.strikes.map(x=>x.loss),Array.from({length:20},(_,i)=>1-i%2));
  assert.equal(receipt.defenderLoss,10);assert.equal(receipt.attackerLoss,5);
  const split=JSON.parse(read('scenarios/volley.json')) as Script;
  split.genesis.units=split.genesis.units.filter(u=>u.id.startsWith('u')).slice(0,10);
  split.rosters=split.rosters!.filter(r=>split.genesis.units.some(u=>u.id===r.unitId));
  for(const u of split.genesis.units)u.troopCount=10;
  for(const r of split.rosters)r.cohorts[0]!.troopCount=10;
  split.genesis.cities.find(c=>c.id==='C')!.grain=0;split.intents=[];
  split.facts=[{kind:'siege',weekIndex:0,cityId:'C',encirclement:60}];
  const first=advanceBy(createWorld(split,standard,digest),12,digest);
  assert.equal(first.state.units.reduce((n,u)=>n+u.deserted,0),4);
  assert.equal((events(first,'fed').find(e=>(e.data as {cityId:string}).cityId==='C')!.data as {need:number}).need,3);
  const parts=Array.from({length:10},(_,i)=>({...unit(10,70,`u${i}`),rationLineId:'one'}));
  const bill=feed(parts,0,30); assert.equal(bill.need,3);
  assert.equal(attrition(parts,bill,true,40,6).reduce((v,u)=>v+u.deserted,0),4);
  let carry=zeroCarry(),total=0;
  for(let i=0;i<20;i++) {
    const hit=strikeDamage(roster(5),roster(100),70,70,100,carry);
    total+=hit.loss; carry=hit.carry;
  }
  assert.equal(total,10);
});
probe('G36','提交',()=>{
  const data=structuredClone(ford); data.genesis.cities.find(c=>c.id==='C')!.grain=9;
  assert.deepEqual(month(data).weeks,[[6,false,100,0,70],[3,false,100,0,70],[0,false,100,0,70],[0,true,100,0,64]]);
});
probe('G39','提交',()=>{
  const s=run(JSON.parse(read('scenarios/exchange.json')));
  const exits=events(s,'unitExited'); assert.equal(exits.length,1);
  assert.equal(exits[0]!.phase,'W4');
  const {routed,dead,wounded,captured}=exits[0]!.data as Record<string,number>;
  assert.deepEqual([routed,dead,wounded,captured],[89,3,6,2]);
  const direct=JSON.parse(read('scenarios/skirmish.json')) as Script;
  for(const u of direct.genesis.units) u.morale=6;
  const noChase=run(direct); assert.equal(events(noChase,'unitExited').length,0);
  assert.deepEqual(noChase.state.units.map(u=>u.routed),[91,88]);assert.equal(noChase.state.custody.length,0);
});
assert.deepEqual(checked,direct,'All declared probes must run');
function counts(rows:Map<string,string>, labels:string[]) {
  return Object.fromEntries(labels.map(label=>[label,[...rows.values()].filter(v=>v===label).length]));
}
console.log(JSON.stringify({rules:rules.size,review:counts(rules,levels),golden:vectors.size,scope:counts(vectors,scopes),
  referencedTestFiles:tests.size, directProbes:Object.fromEntries([...checked].sort()),
  note:'人工分级与脚本断言分列；未执行引用测试，局部断言不表示整例通过。'},null,2));
