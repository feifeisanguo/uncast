import type { Notice } from '../../protocol/domain.ts';
import type { Phase } from '../../protocol/model.ts';
import type { Digest } from '../../protocol/plugin.ts';
import { canonical, deepFreeze } from './canonical.ts';

// RNG-001. Only built-in strategic points; plugin observations have their own registry.
// range bounds the *size* of [0, range), not the final one-based dice/months.
const strategy={domain:'strategy',version:'1.0.0',visibility:'private',fullPolicy:'sha256UniformV1'} as const;
export const drawRegistry=deepFreeze([
  {...strategy,id:'economy.market',owner:'economy',phase:'C2',event:'marketQuoted',count:2,
    range:{min:6,max:6},zeroPolicy:'noNoise',lowPolicy:'noNoise'},
  {...strategy,id:'intel.covert',owner:'intel',phase:'W5',event:'covertChecked',count:20,
    range:{min:1,max:Number.MAX_SAFE_INTEGER},zeroPolicy:'cyclePages',lowPolicy:'cyclePages'},
  {...strategy,id:'intel.decoyLimit',owner:'intel',phase:'M4',event:'decoyApplied',count:1,
    range:{min:1,max:2},zeroPolicy:'bureauLimit',lowPolicy:'bureauLimit'},
  {...strategy,id:'intel.spyDelay',owner:'intel',phase:'W5',event:'spyResolved',count:1,
    range:{min:3,max:3},zeroPolicy:'declaredDelay',lowPolicy:'declaredDelay'},
  {...strategy,id:'life.paths',owner:'life',phase:'C5',event:'pathsOffered',count:3,
    range:{min:1,max:Number.MAX_SAFE_INTEGER},zeroPolicy:'rankWeights',lowPolicy:'rankWeights'},
] as const);

const natural=(n:number)=>Number.isSafeInteger(n)&&!Object.is(n,-0)&&n>=0;
const space=1n<<256n;
export function drawFor(seed:string,weekIndex:number,phase:Phase,digest:Digest,events:Notice[]):
  (point:string,scope:string,index:number,range:number)=>number {
  if(!natural(weekIndex)) throw Error('INVALID_WEEK');
  const used=new Map<string,{range:number;value:number}>();
  return (rollPointId,scope,rollIndex,range)=>{
    const point=drawRegistry.find(p=>p.id===rollPointId);
    if(!point) throw Error('ROLL_UNREGISTERED');
    if(point.phase!==phase) throw Error('ROLL_DOMAIN');
    if(typeof scope!=='string'||!scope.trim()) throw Error('ROLL_SCOPE');
    if(!natural(rollIndex)||rollIndex>=point.count||!natural(range)||range<point.range.min||range>point.range.max)
      throw Error('ROLL_RANGE');
    const key={phase,event:point.event,weekIndex,targetId:scope,rollPointId,rollIndex};
    const dedupKey=canonical(key),prior=used.get(dedupKey);
    if(prior) {
      if(prior.range!==range) throw Error('ROLL_CONFLICT');
      return prior.value;
    }
    // Interpret the injected SHA-256 as unsigned big-endian. Reject the short
    // final bucket; a retry belongs to this key alone, never another rollIndex.
    const size=BigInt(range),limit=space-space%size;
    const input={seed,point,key,range,battleId:null,unitId:null,year:1+Math.floor(weekIndex/48),
      month:1+Math.floor(weekIndex%48/4),weekOfMonth:1+weekIndex%4};
    for(let retry=0;retry<32;retry++) {
      const hash=digest(canonical({...input,retry}));
      if(typeof hash!=='string'||!(/^[0-9a-f]{64}$/).test(hash)) throw Error('INVALID_DIGEST');
      const n=BigInt('0x'+hash);
      if(n>=limit) continue;
      const value=Number(n%size);
      const {domain,owner,version,visibility,fullPolicy:policy}=point;
      events.push({kind:'strategyRoll',ledger:'information',data:{...key,dedupKey,domain,owner,version,visibility,policy,range,retry,value}});
      used.set(dedupKey,{range,value});
      return value;
    }
    throw Error('INVALID_DIGEST');
  };
}
