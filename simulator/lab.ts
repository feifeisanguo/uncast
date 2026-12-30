import {canonical} from '../engine/core/canonical.ts';
import {advanceBy,createWorld,restore,save,schedule,version,type Session} from '../engine/core/kernel.ts';
import type {Control} from '../engine/rules/conquest.ts';
import type {Border,City,Road,Roster,Script,Seat,Unit} from '../protocol/model.ts';
import {digest} from './cli.ts';
import {loadRuleset} from './loader.ts';

const limits={cities:[12,30,50],people:[72,300,700,1448],factions:[3,8,12]};
export function parseLabArgs(args:string[]){
  const options={cities:12,people:72,factions:3,months:12,repeat:1,seed:'lab',preset:'standard',timing:false,reverse:false};
  const seen=new Set<string>();
  for(let i=0;i<args.length;i++){
    const flag=args[i]!;
    if(seen.has(flag))throw Error(`DUPLICATE_OPTION: ${flag}`);
    seen.add(flag);
    if(flag==='--timing'||flag==='--reverse'){options[flag==='--timing'?'timing':'reverse']=true;continue;}
    const key=flag.slice(2);
    if(!flag.startsWith('--')||!Object.hasOwn(options,key))throw Error(`UNKNOWN_OPTION: ${flag}`);
    const value=args[++i];
    if(!value||value.startsWith('--'))throw Error(`MISSING_VALUE: ${flag}`);
    if(key==='seed'){
      if(!/^[a-zA-Z0-9_.-]{1,64}$/.test(value)||['__proto__','prototype','constructor'].includes(value))throw Error('INVALID_SEED');
      options.seed=value;
    }else if(key==='preset'){
      if(value!=='standard'&&value!=='heavy')throw Error('INVALID_PRESET: standard | heavy');
      options.preset=value;
    }else if(key==='cities'||key==='people'||key==='factions'||key==='months'||key==='repeat'){
      const n=Number(value);
      if(!/^[1-9][0-9]*$/.test(value))throw Error(`INVALID_INTEGER: ${flag}`);
      if(key==='months'||key==='repeat'){
        const max=key==='months'?60:5;
        if(n>max)throw Error(`OUT_OF_RANGE: ${flag} 1..${max}`);
      }else if(!limits[key].includes(n))throw Error(`OUT_OF_RANGE: ${flag} ${limits[key].join('|')}`);
      options[key]=n;
    }
  }
  return options;
}

type Options=ReturnType<typeof parseLabArgs>;
const id=(prefix:string,i:number)=>prefix+String(i).padStart(4,'0');
export function labScript(o:Options,reverse=o.reverse):Script {
  // Seed affects fixture data only. No simulation-time rolls, orders or facts.
  const sample=(key:string,span:number)=>parseInt(digest(`${o.seed}:${key}`).slice(0,8),16)%span;
  const cities:City[]=[],units:Unit[]=[],roads:Road[]=[],borders:Border[]=[],seats:Seat[]=[],rosters:Roster[]=[];
  for(let i=0;i<o.cities;i++){
    const f=i%o.factions,ownerId=id('f',f),cityId=id('c',i),unitId=id('u',i);
    cities.push({id:cityId,ownerId,capitalId:id('c',f),populationPersons:40000+sample(cityId+'pop',80001),
      agriculture:25+sample(cityId+'ag',66),commerce:20+sample(cityId+'trade',71),
      grain:80+sample(cityId+'grain',801),gold:200+sample(cityId+'gold',801),
      cityMorale:45+sample(cityId+'morale',46),citySecurity:40+sample(cityId+'security',51),
      cityDefense:10+sample(cityId+'defense',51),alienation:sample(cityId+'alienation',31),shortage:false});
    if(i>=o.factions)roads.push({id:id('r',i),from:id('c',i-o.factions),to:cityId,cost:1+sample(cityId+'cost',3),penalty:0,open:true});
    if(i<o.factions)borders.push({id:id('b',i),fromCityId:cityId,toCityId:id('c',(i+1)%o.factions),
      terrain:(['plain','forest','mountain','street'] as const)[i%4]!,distance:i%3===2?2:1});
    const troopCount=(i===0?1600:i===1?300:600)+sample(unitId,401);
    units.push({id:unitId,cityId,ownerId,rationLineId:id('l',i),troopCount,morale:65+sample(unitId+'morale',31),deserted:0,routed:0});
    rosters.push({unitId,troopType:(['spear','cavalry','halberd'] as const)[i%3]!,dead:0,
      cohorts:[{id:id('batch',i),status:'active',troopCount,training:45+sample(unitId+'training',46),battleCount:0}]});
  }
  for(let i=0;i<o.people;i++){
    const extra=i-o.factions-o.cities;
    const role=i<o.factions?'ruler':extra<0?'governor':extra%2===0?'general':'minister';
    const city=role==='governor'?i-o.factions:role==='general'?(extra/2)%o.cities:null;
    const faction=city??(role==='minister'?Math.floor(extra/2):i);
    seats.push({id:id('s',i),characterId:id('p',i),controller:'ai',role,factionId:id('f',faction%o.factions),
      ...(city===null?{}:{cityId:id('c',city)}),politics:sample(id('p',i),101),
      weeklyActionLimit:role==='ruler'?6:role==='general'?2:3});
  }
  if(reverse)for(const rows of [cities,units,roads,borders,seats,rosters])rows.reverse();
  return {genesis:{worldId:`lab-${o.cities}-${o.people}-${o.factions}`,worldSeed:o.seed,randomProfile:'zero',
    cities,units,roads,borders,seats},rosters,intents:[],facts:[]};
}

function count(table:Record<string,number>,key:string){table[key]=(table[key]??0)+1;}
function counts(keys:string[]){
  const result:Record<string,number>=Object.create(null);
  for(const key of keys)count(result,key);
  return result;
}
function snapshot(state:Session['state'] & {controls?:readonly Control[];court?:unknown}){
  const {cities,units,controls}=state;
  const troops={active:0,deserted:0,routed:0,dead:0,wounded:0,captured:0};
  for(const u of units){troops.active+=u.troopCount;troops.deserted+=u.deserted;troops.routed+=u.routed;}
  for(const r of state.rosters){
    troops.dead+=r.dead;
    for(const c of r.cohorts)if(c.status==='wounded'||c.status==='captured')troops[c.status]+=c.troopCount;
  }
  const range=(values:number[])=>({min:Math.min(...values),max:Math.max(...values)});
  return {troops,balances:state.balances,activeUnits:units.filter(u=>u.troopCount>0).length,
    populationPersons:cities.reduce((n,c)=>n+c.populationPersons!,0),shortageCities:cities.filter(c=>c.shortage).length,
    cityRanges:{grain:range(cities.map(c=>c.grain)),gold:range(cities.map(c=>c.gold)),
      alienation:range(cities.map(c=>c.alienation)),morale:range(cities.map(c=>c.cityMorale))},
    grainInTransit:state.shipments.reduce((n,l)=>n+l.amount,0),encounters:state.encounters.length,careOrders:state.careOrders.length,
    cityOwners:counts(cities.map(c=>c.ownerId)),controls:controls?{
      military:counts(controls.map(c=>c.militaryControlId)),administration:counts(controls.map(c=>c.administrationId)),
      legal:counts(controls.map(c=>c.legalOwnerId))}:null,courtPresent:state.court!==undefined};
}
function monthly(s:Session,offset:number){
  const commits=s.commits.slice(offset),last=commits.at(-1)!;
  if(commits.length!==5||last.kind!=='month'||last.weekRefs.length!==4||s.candidate||
    !commits.slice(0,4).every((c,i)=>c.kind==='week'&&c.hash===last.weekRefs[i]))throw Error('LAB_MONTH_CHAIN');
  const events:Record<string,number>=Object.create(null),rejections:Record<string,number>=Object.create(null);
  const accepted=new Set<string>();
  for(const commit of commits)for(const {kind,data} of commit.events){
    count(events,kind);
    if(!data||typeof data!=='object')continue;
    if(kind==='accepted'&&'seatId' in data&&typeof data.seatId==='string')accepted.add(data.seatId);
    if(kind==='rejected'&&'reason' in data&&typeof data.reason==='string')count(rejections,data.reason);
  }
  return {monthIndex:last.period,weekIndex:s.state.weekIndex,events,rejections,acceptedSeats:accepted.size,
    commits:commits.map(({hash,stateHash})=>({hash,stateHash})),...snapshot(s.state)};
}

const weekStart=schedule.indexOf('W0'),weekLength=schedule.indexOf('W6')-weekStart+1,closeStart=schedule.indexOf('C1');
function run(o:Options,rules:Session['rules'],reverse:boolean,checkpoint:boolean){
  let s=createWorld(labScript(o,reverse),rules,digest);
  const {seats,borders}=s.state;
  const initial={...snapshot(s.state),roles:counts(seats.map(a=>a.role!)),aiSeats:seats.filter(a=>a.controller==='ai').length,
    directBorders:borders!.filter(b=>b.distance===1).length,roads:s.state.roads.length,rosters:s.state.rosters.length};
  const months:ReturnType<typeof monthly>[]=[];
  const weekUs:number[]=[],closeUs:number[]=[];
  function advance(steps:number,times?:number[]){
    const start=o.timing&&times?performance.now():0;
    s=advanceBy(s,steps,digest);
    if(o.timing&&times)times.push(Math.round((performance.now()-start)*1000));
  }
  for(let m=0;m<o.months;m++){
    const offset=s.commits.length;
    advance(weekStart);
    for(let w=0;w<4;w++){
      advance(weekLength,weekUs);
      // Restore once, near the start: replaying the entire archive each month is quadratic.
      if(checkpoint&&m===0&&w===0)s=restore(JSON.parse(canonical(save(s,digest))),rules,digest);
    }
    advance(schedule.length-closeStart,closeUs);
    months.push(monthly(s,offset));
  }
  const summary={version,manifestHash:rules.manifestHash,genesisHash:s.genesisHash,scriptHash:digest(canonical(s.script)),
    initial,months,steps:s.steps,commitCount:s.commits.length,head:s.commits.at(-1)!.hash};
  return {summary,weekUs,closeUs};
}

export async function lab(args:string[],root=process.cwd()){
  const {repeat,timing,reverse,...config}=parseLabArgs(args);
  const rules=await loadRuleset(root,config.preset,digest);
  const options={...config,repeat,timing,reverse};
  const first=run(options,rules,reverse,false),expected=canonical(first.summary);
  const summaryHash=digest(expected);
  const checks=[];
  for(let i=1;i<=repeat;i++){
    const reversed=i===repeat;
    const result=run(options,rules,reversed?!reverse:reverse,reversed);
    const actual=canonical(result.summary);
    if(expected!==actual){
      const month=first.summary.months.findIndex((row,j)=>canonical(row)!==canonical(result.summary.months[j]));
      throw Error(`LAB_DIFFERENCE: run=${i+1} reversed=${reversed} monthIndex=${month} expected=${summaryHash} actual=${digest(actual)}`);
    }
    checks.push({reversed,restored:reversed,summaryHash:digest(actual)});
  }
  return {config,repeat,reverse,summaryHash,checks,summary:first.summary,
    ...(timing?{timing:{weekUs:first.weekUs,closeUs:first.closeUs}}:{})};
}
if(import.meta.main){
  try{console.log(canonical(await lab(process.argv.slice(2))));}
  catch(e){console.error(e instanceof Error?e.message:String(e));process.exitCode=1;}
}
