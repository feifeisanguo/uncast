import type {Genesis} from '../../protocol/model.ts';
import type {GameplayRules} from '../../protocol/plugin.ts';

// W4 reads the frozen Genesis preparations, not the current command balance or calendar week.
export function battleOrder(world:Pick<Genesis,'initiative'>,attackerUnitId:string,targetUnitId:string,round:number,weights:GameplayRules['initiative']):'attacker'|'defender'|'simultaneous' {
  const {initiative}=world;
  if(initiative===undefined)return 'attacker';
  if(!Number.isSafeInteger(round)||round<1||round>30)throw Error('ENCOUNTER_ROUND_LIMIT');
  if(attackerUnitId===targetUnitId)throw Error('INVALID_INITIATIVE_PAIR');
  const score=(unitId:string):number=>{
    const row=initiative.find(p=>p.unitId===unitId);
    if(!row)throw Error('MISSING_INITIATIVE:'+unitId);
    if(!weights)throw Error('MISSING_HOOK:W4.initiative');
    return weights.recon*row.recon+weights.terrainPrep*row.terrainPrep+weights.commandPrep*row.commandPrep;
  };
  const attacker=score(attackerUnitId),defender=score(targetUnitId);
  if(attacker===defender)return 'simultaneous';
  const attackerFirst=round%2===1?attacker>defender:attacker<defender;
  return attackerFirst?'attacker':'defender';
}
