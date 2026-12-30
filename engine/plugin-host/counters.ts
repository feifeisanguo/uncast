import type {CompiledRuleset,CounterDecl} from '../../protocol/plugin.ts';
import {check,record} from './validation.ts';

export type PluginState=Record<string,Record<string,number>>;

// Commit windows, not emit phases. In particular C6 never revisits the four week journals.
export const counterWindows=Object.freeze({
  battleRound:'W6',battleResolved:'W6',battleEnded:'W6',careProgress:'W6',rejoined:'W6',rested:'W6',
  produced:'W6',fed:'W6',attrition:'W6',cityTaken:'W6',alienation:'C6',controlSettled:'C6',
} satisfies Record<string,CounterDecl['phase']>);

export function initialPluginState(rules:CompiledRuleset):PluginState {
  const state:PluginState={};
  for(const [id,declarations] of Object.entries(rules.counters)) {
    state[id]=Object.fromEntries(declarations.map(({field})=>[field,0]));
  }
  return state;
}

// Called once per candidate from the last published snapshot. A retry uses the same prior,
// not the discarded result. Only event kinds are inspected; no payload or ledger access.
export function updatePluginState(rules:CompiledRuleset,prior:PluginState,phase:'W6'|'C6',events:readonly {kind:string}[]):PluginState {
  check(phase==='W6' || phase==='C6','INVALID_COUNTER_PHASE');
  record(prior);
  const namespaces=Object.entries(rules.counters);
  check(Object.keys(prior).length===namespaces.length,'PLUGIN_STATE_MISMATCH');
  const next:PluginState={};
  if(!namespaces.length)return next;
  const counts=new Map<string,number>();
  for(const {kind} of events) {
    if(Object.hasOwn(counterWindows,kind) && counterWindows[kind as keyof typeof counterWindows]===phase) {
      counts.set(kind,(counts.get(kind)??0)+1);
    }
  }
  for(const [id,declarations] of namespaces) {
    check(Object.hasOwn(prior,id),'PLUGIN_STATE_MISMATCH');
    const before=prior[id];
    record(before);
    check(Object.keys(before).length===declarations.length,'PLUGIN_STATE_MISMATCH');
    const after:Record<string,number>={};
    for(const counter of declarations) {
      const {field,event}=counter;
      check(Object.hasOwn(before,field),'PLUGIN_STATE_MISMATCH');
      const value=before[field];
      check(typeof value==='number' && Number.isSafeInteger(value) && value>=0 && !Object.is(value,-0),'INVALID_COUNTER');
      const sum=value+(counter.phase===phase ? counts.get(event)??0 : 0);
      check(Number.isSafeInteger(sum),'COUNTER_OVERFLOW');
      after[field]=sum;
    }
    next[id]=after;
  }
  return next;
}
