import type {Action,Argument,Signature,Signatures} from './domain.ts';
import {specs as economy} from './domains/economy.ts';
import {specs as intel} from './domains/intel.ts';
import {specs as life} from './domains/life.ts';
import {specs as politics} from './domains/politics.ts';
import {specs as registry} from './domains/registry.ts';
import {specs as tactics} from './domains/tactics.ts';
import {specs as treaties} from './domains/treaties.ts';
import {specs as war} from './domains/war.ts';

export const signatures:Readonly<Record<string,Signatures>>={economy,intel,life,politics,registry,tactics,treaties,war};
export function signature(cmd:Pick<Action,'domain'|'action'>):Signature {
  if(!Object.hasOwn(signatures,cmd.domain)||!Object.hasOwn(signatures[cmd.domain]!,cmd.action))throw Error('UNKNOWN_DOMAIN_ACTION');
  return signatures[cmd.domain]![cmd.action]!;
}
// One closed Schema branch per signature. The checked-in JSON must equal this projection.
const ref=(name:string)=>({$ref:`#/$defs/${name}`});
function describe(input:Argument){
  switch(input){
    case 'int':return {type:'integer',minimum:-1000000000,maximum:1000000000};
    case 'positive':return {type:'integer',minimum:1,maximum:1000000000};
    case 'score':return ref('score');
    case 'flag':return {type:'boolean'};
    default:return typeof input==='string'?ref('id'):{enum:[...input]};
  }
}
export function actionSchema(){
  return {type:'object',additionalProperties:false,required:['kind','intentId','seatId','weekIndex','sequence','domain','action','args'],
    properties:{kind:{const:'act'},intentId:ref('id'),seatId:ref('id'),weekIndex:ref('count'),sequence:ref('count'),domain:ref('id'),action:ref('id'),batchId:ref('id'),args:{type:'object'}},
    oneOf:Object.entries(signatures).flatMap(([domain,specs])=>Object.entries(specs).map(([action,spec])=>({properties:{
      domain:{const:domain},action:{const:action},args:{type:'object',additionalProperties:false,required:Object.keys(spec.fields),
        properties:Object.fromEntries(Object.entries({...spec.fields,...spec.optional}).map(([k,v])=>[k,describe(v)]))}
    }})))};
}
