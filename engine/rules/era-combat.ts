import type {EraGear} from '../../protocol/era.ts';
import type {RoadKind} from '../../protocol/plugin.ts';
import type {TacticalSide} from './formation.ts';
import {fightBattle, type BattleCoefficients} from './battle.ts';
import type {Roster,Unit} from '../../protocol/model.ts';

type Equipment={fleet?:EraGear;special?:EraGear};

// BTL-008 trial: eligibility follows the actual contact, not the gear's issue city.
export function eraStrength(road:RoadKind,{fleet,special}:Equipment):number {
  const naval=road==='water'||road==='ford'?fleet?.training??0:0;
  return naval+(special?.terrain===road?special.training:0);
}

// Convert the opposed equipment dimension into one integer action power. The
// resolver still owns reach, grades, terrain, loss rounding and directional carry.
export function eraSide(side:TacticalSide,own:number,enemy:number):TacticalSide {
  const power=side.powerPermille??1000;
  const n=BigInt(power)*BigInt(100+own),d=BigInt(100+enemy);
  return {...side,powerPermille:Number((2n*n+d)/(2n*d))};
}

// Adapter only: the contact's active counts represent hull integrity, not
// mobilized people. No temporary unit, cohort or credit enters the army ledger.
type Vessel={id:string;factionId:string;city:string;strength:number;gear:EraGear};
export function navalContact(battleId:string,a:Vessel,b:Vessel,coefficients:BattleCoefficients) {
  function side(v:Vessel) {
    const unit:Unit={id:v.id,cityId:v.city,ownerId:v.factionId,rationLineId:v.id,troopCount:v.strength,
      morale:70,deserted:0,routed:0};
    const roster:Roster={unitId:v.id,troopType:'spear',dead:0,cohorts:[{id:v.id,status:'active',
      troopCount:v.strength,training:40,battleCount:0}]};
    return {unit,roster,power:eraStrength('water',{fleet:v.gear})};
  }
  const x=side(a),y=side(b);
  const result=fightBattle({battleId,coefficients,order:'simultaneous',attacker:x.unit,attackerRoster:x.roster,
    defender:y.unit,defenderRoster:y.roster,tactical:{distance:1,attacker:eraSide({},x.power,y.power),
      defender:eraSide({},y.power,x.power)}});
  return {attacker:result.attackerTroopsAfter,defender:result.defenderTroopsAfter};
}
