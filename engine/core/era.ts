import type { CompiledRuleset } from '../../protocol/plugin.ts';
import type { Snapshot } from './transaction.ts';
import { initializeEraLife, type LifeState } from '../rules/life.ts';
import { initializeEraWorks, type EconomyState } from '../rules/economy.ts';
import { beginMentorship } from '../rules/mentorship.ts';
import { domainFrame } from './slices.ts';

// Explicit genesis adapters only. No rule data goes into user orders, nor is the
// register handed to a generic hook. A mismatched script must not inherit this preset.
export function initializeEra(state:Snapshot,rules:CompiledRuleset){
  const {era,scenario,register}=rules;
  if(!era||!scenario?.roadKinds||!register||!state.domains.life||!state.domains.economy||
    state.worldId!==scenario.id||state.cities.length!==scenario.cities.length||
    state.roads.length!==scenario.roads.length||state.units.length!==scenario.cities.length||
    !scenario.cities.every(c=>state.cities.some(x=>x.id===c.id&&x.ownerId===(c.ownerId??'neutral'))&&
      state.units.some(u=>u.id===`army.${c.id}`&&u.cityId===c.id&&u.ownerId===(c.ownerId??'neutral')))||
    !scenario.roads.every(([a,b])=>state.roads.some(r=>r.from===a&&r.to===b||r.from===b&&r.to===a))||
    !scenario.factions.filter(f=>f.playable).every(f=>state.seats.some(s=>s.id===f.id&&s.factionId===f.id&&s.role==='ruler'&&
      s.characterId===String(scenario.cities.find(c=>c.id===f.capital)?.generalId))))throw Error('ERA_GENESIS_MISMATCH');
  initializeEraLife(state.domains.life as LifeState,domainFrame(state,'life'),scenario,register,era.months);
  (state.domains.life as LifeState).mentorship=beginMentorship(register);
  initializeEraWorks(state.domains.economy as EconomyState,domainFrame(state,'economy'),scenario,era);
}
