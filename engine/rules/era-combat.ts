import type {EraGear} from '../../protocol/era.ts';
import type {RoadKind} from '../../protocol/plugin.ts';
import type {TacticalSide} from './formation.ts';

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
