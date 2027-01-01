import type {Script} from '../protocol/model.ts';
import type {CompiledRuleset} from '../protocol/plugin.ts';
import {parseScript} from '../protocol/validate.ts';
import type {Gazette} from '../web/campaign.ts';
import {careerSeat} from './dynasty/career.ts';

/** Only the public gazette and unit labels may leave the genesis adapter. */
export function chronicle(rules:CompiledRuleset,humanSeatIds:readonly string[]):{
  atlas:Gazette;script:Script;units:{id:string;name:string}[];
} {
  const data=rules.scenario;
  if(!data)throw Error('MISSING_BINDING: content.scenario');
  const {id,title,year,month,factions}=data;
  const cities=data.cities.map(c=>({...c,...c.trial,ownerId:c.ownerId??'neutral'}));
  const capitals=new Map(factions.map(f=>[f.id,f.capital]));
  const humans=new Set(humanSeatIds);
  const career=humanSeatIds.length===1&&/^p\d+$/.test(humanSeatIds[0]!)?careerSeat(rules,humanSeatIds[0]!):undefined;
  if(!Array.isArray(humanSeatIds)||humans.size!==humanSeatIds.length||!career&&[...humans].some(s=>!factions.some(f=>f.playable&&f.id===s)))
    throw Error('INVALID_HUMAN_SEATS');
  const unit=(city:string)=>`army.${city}`;
  const atlas:Gazette={title,year,month,
    factions:factions.map(({id,name,leader,capital,color,brief,playable})=>({id,name,leader,capital,color,brief,playable})),
    cities:cities.map(({id,name,region,x,y})=>({id,name,region,x,y})),
    roads:data.roads.map(([a,b])=>[a,b]),
  };
  // UI-MAP-001: public cartography only; neither route costs nor battle terrain read these labels.
  if(data.roadKinds)atlas.roadKinds=data.roadKinds.map(([a,b,kind])=>[a,b,kind]);
  // DIP-003 permits cross-front roads, not automatic passage. A border covers both directions.
  const roads=data.roads.map(([from,to])=>({id:`road.${from}.${to}`,from,to,cost:1,penalty:0,open:true}));
  const script:Script={domains:['economy','war','tactics','life','treaties'],intents:[],facts:[],
    genesis:{worldId:id,worldSeed:id,randomProfile:'zero',roads,
      borders:roads.map(({from,to})=>
        ({id:`front.${from}.${to}`,fromCityId:from,toCityId:to,distance:1,terrain:'plain'})),
      seats:factions.map(({id,capital,politics,playable})=>playable?{
        id,factionId:id,characterId:String(cities.find(c=>c.id===capital)!.generalId),cityId:capital,politics,
        role:'ruler',weeklyActionLimit:8,controller:humans.has(id)?'human':'ai',
      }:{id,factionId:id,controller:'ai',weeklyActionLimit:8}),
      cities:cities.map(({id,ownerId,agriculture,commerce,grain,gold,cityMorale,citySecurity,cityDefense,populationPersons})=>
        ({id,ownerId,capitalId:capitals.get(ownerId)!,agriculture,commerce,grain,gold,cityMorale,citySecurity,
          cityDefense,populationPersons,alienation:0,shortage:false,
          trainingSite:{ownerId,technology:true,region:true,level:1,damaged:false}})),
      units:cities.map(({id,ownerId,troops,morale})=>({id:unit(id),cityId:id,ownerId,rationLineId:unit(id),
        troopCount:troops,morale,deserted:0,routed:0})),
      initiative:cities.map(({id,recon,terrainPrep,commandPrep})=>({unitId:unit(id),recon,terrainPrep,commandPrep})),
    },
    rosters:cities.map(({id,troopType,troops,training,battleCount})=>({unitId:unit(id),troopType,dead:0,
      cohorts:[{id:`guard.${id}`,status:'active',troopCount:troops,training,battleCount}]})),
  };
  if(career)script.genesis.seats.push(career);
  return {atlas,script:parseScript(script),units:cities.map(c=>({id:unit(c.id),name:c.general}))};
}
