import type {Border,Road} from '../../protocol/model.ts';

type BorderMap = {
  readonly roads: readonly Road[];
  readonly borders?: readonly Border[];
  readonly controls?: readonly {cityId:string;militaryControlId:string;legalOwnerId:string}[];
};

// A contested city may expose an open road as a temporary line of contact.
export function borderOf(s:BorderMap,a:string,b:string):Border|undefined {
  const edge=s.borders?.find(x=>(x.fromCityId===a&&x.toCityId===b)||(x.fromCityId===b&&x.toCityId===a));
  if(edge||!s.controls)return edge;
  const side=(id:string)=>s.controls!.find(c=>c.cityId===id)?.militaryControlId;
  if(side(a)===side(b)||![a,b].some(id=>s.controls!.some(c=>c.cityId===id&&c.legalOwnerId!==c.militaryControlId)))return;
  const road=s.roads.find(r=>r.open&&((r.from===a&&r.to===b)||(r.from===b&&r.to===a)));
  if(road)return {id:road.id,fromCityId:a,toCityId:b,distance:1,terrain:'plain'};
}
