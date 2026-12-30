import type {TroopType} from '../../protocol/model.ts';
import type {Grade} from '../rules/formation.ts';

// BTL-005/006. The movement table also accepts weapon crews and naval units;
// it does not add new types to the strategic roster protocol.
type Arm=TroopType|'sword'|'engine'|'navy';
export type Part={id:Arm;n:number;grade:Grade};
export interface Tile {terrain:'plain'|'forest'|'mountain'|'river'|'pass'|'port'|'street';bridge?:boolean;water?:boolean;road?:boolean;blocked?:boolean}
const foot={plain:1,forest:2,mountain:3,river:2,pass:2,port:2,street:1};
const costs={
  sword:{base:5,...foot},spear:{base:4,...foot},halberd:{base:4,...foot},crossbow:{base:4,...foot},
  cavalry:{base:7,...foot,forest:3,mountain:4,river:3,street:2},
  engine:{base:3,plain:2,forest:3,mountain:0,river:0,pass:3,port:3,street:2},
  navy:{base:5,plain:0,forest:0,mountain:0,river:1,pass:0,port:1,street:0},
};
const movement={recruit:850n,regular:1000n,veteran:1000n,elite:1100n};
export function movementBudget(parts:readonly Part[]){
  let total=0n,bows=0n,recruits=0n;
  const types=new Set<Arm>();
  for(const {id,n,grade} of parts){
    if(!Number.isSafeInteger(n)||n<0||!Object.hasOwn(costs,id)||!Object.hasOwn(movement,grade))throw Error('INVALID_COMPONENT');
    if(!n)continue;
    types.add(id);total+=BigInt(n);
    if(id==='crossbow')bows+=BigInt(n);
    if(grade==='recruit')recruits+=BigInt(n);
  }
  if(!total)throw Error('EMPTY_UNIT');
  if(types.size>(types.has('engine')?3:2))throw Error('TOO_MANY_TROOP_TYPES');
  const cavalryDrag=types.has('cavalry')&&5n*bows>2n*total,recruitDrag=10n*recruits>3n*total?1:0;
  const mass=parts.reduce((s,p)=>s+BigInt(p.n)*movement[p.grade]*BigInt(cavalryDrag&&p.id==='cavalry'?11:2*costs[p.id].base),0n);
  return {points:Math.max(0,Number(mass/(2000n*total))-recruitDrag),recruitDrag,cavalryDrag};
}
export function canDeployEngine(tile:Tile){return !tile.blocked&&!!costs.engine[tile.terrain]&&(tile.terrain==='plain'||!!tile.road);}
// A path is a trusted contiguous lane in entry order, never a list supplied by the player.
export function moveAlong(parts:readonly Part[],path:readonly Tile[],weather:'clear'|'snow'|'mud'='clear'){
  const budget=movementBudget(parts),steps:{spent:number;remaining:number}[]=[];
  let remaining=budget.points,stop:'impassable'|'insufficientMovement'|null=null;
  for(const tile of path){
    let spent=0;
    for(const {id,n} of parts){
      if(!n)continue;
      const cost=costs[id][tile.terrain];
      if(tile.blocked||!cost||(tile.terrain==='river'&&((id==='cavalry'&&!tile.bridge)||(id==='navy'&&!tile.water)))){
        stop='impassable';break;
      }
      spent=Math.max(spent,cost+(id==='cavalry'&&weather!=='clear'?1:0));
    }
    if(stop)break;
    if(spent>remaining){stop='insufficientMovement';break;}
    remaining-=spent;steps.push({spent,remaining});
  }
  return {...budget,steps,remaining,stop};
}
