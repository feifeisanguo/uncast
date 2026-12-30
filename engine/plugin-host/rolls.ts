import type {CompiledRuleset,Digest,PluginManifest,RollPointDecl} from '../../protocol/plugin.ts';
import {canonical,compare} from '../core/canonical.ts';
import {check,id,list,record,version} from './validation.ts';

// Range is inclusive. A calendar is one TIME-001 year in absolute week order.
const weather=['clear','cloudy','rain','snow'] as const;

export function parseRolls(raw:unknown,manifest:PluginManifest):RollPointDecl[] {
  list(raw);
  check(raw.length>0,'EMPTY_ROLLS');
  const points:RollPointDecl[]=[],ids=new Set<string>();
  for(const item of raw) {
    record(item,['id','version','owner','domain','phase','event','zeroPolicy','lowPolicy','fullPolicy','visibility','range','calendar']);
    const {id:pointId,version:pointVersion,owner,domain,phase,event,zeroPolicy,lowPolicy,fullPolicy,visibility,range,calendar}=item;
    id(pointId);
    version(pointVersion);
    check(!ids.has(pointId),`ROLL_CONFLICT: ${pointId}`);
    ids.add(pointId);
    check(owner===manifest.id,'ROLL_OWNER');
    check(domain==='strategy','ROLL_DOMAIN');
    check(phase==='W5' && event==='weatherObserved','ROLL_SLOT');
    check(visibility==='private','ROLL_VISIBILITY');
    check(zeroPolicy==='calendar' && lowPolicy==='calendar' && fullPolicy==='digestUniform','ROLL_POLICY');
    list(range);
    check(range.length===2 && Object.is(range[0],0) && range[1]===3,'ROLL_RANGE');
    list(calendar);
    check(calendar.length===48 && calendar.every((n):n is number=>typeof n==='number' && Number.isSafeInteger(n) &&
      !Object.is(n,-0) && n>=0 && n<weather.length),'ROLL_CALENDAR');
    points.push({id:pointId,version:pointVersion,owner,domain,phase,event,zeroPolicy,lowPolicy,fullPolicy,visibility,
      range:[0,3],calendar:[...calendar]});
  }
  return points.sort((a,b)=>compare(a.id,b.id));
}

export function observations(rules:CompiledRuleset,seed:string,profile:'zero'|'low'|'full',weekIndex:number,digest:Digest):{source:string;data:unknown}[] {
  check(Number.isSafeInteger(weekIndex) && weekIndex>=0 && !Object.is(weekIndex,-0),'INVALID_WEEK');
  check(profile==='zero' || profile==='low' || profile==='full','INVALID_PROFILE');
  return rules.rolls.map(point=>{
    // World-scoped W5 event, one local index per registered point. No shared draw cursor.
    const {owner,domain,phase,event,visibility}=point;
    const key={phase,event,weekIndex,targetId:'world',rollPointId:point.id,rollIndex:0};
    const policy=profile==='full'?point.fullPolicy:profile==='low'?point.lowPolicy:point.zeroPolicy;
    let value:number;
    if(policy==='calendar')value=point.calendar[weekIndex%48]!;
    else {
      // Only this point's behavior/version participates, not the aggregate manifest or other points.
      const hash=digest(canonical({seed,point,key,battleId:null,unitId:null,year:1+Math.floor(weekIndex/48),
        month:1+Math.floor(weekIndex%48/4),weekOfMonth:1+weekIndex%4}));
      check(typeof hash==='string' && /^[0-9a-f]{64}$/.test(hash),'INVALID_DIGEST');
      value=Number.parseInt(hash[0]!,16)>>>2; // High two bits: four equal buckets, no retry.
    }
    return {source:owner,data:{...key,dedupKey:canonical(key),domain,version:point.version,visibility,policy,value,weather:weather[value]}};
  });
}
