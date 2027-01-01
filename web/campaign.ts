// Presentation contract. No kernel state, pending commands or credentials in these DTOs.
export interface Banner { playable?:boolean; id:string; name:string; leader:string; capital:string; color:string; brief:string }
export interface Province { id:string; name:string; region:string; x:number; y:number }
export type RoadKind='land'|'water'|'pass'|'ford';
export interface Gazette {
  title:string; year:number; month:number; factions:Banner[]; cities:Province[]; roads:[string,string][];
  roadKinds?:[string,string,RoadKind][];
}
export interface CityIntel extends Province {
  owner:string; military:string; administration:string;
  details?:{ grain:number; gold:number; population:number; morale:number; defense:number; shortage:boolean; agriculture:number; commerce:number; security:number; policy:string };
}
export interface Force {id:string; city:string; name:string; troops:number; morale:number; type:string; wounded:number; routed:number; dead:number; status:string}
export interface Choice {
  id:string; group:string; name:string; hint:string; city?:string; target?:string; unit?:string; min?:number; max?:number; step?:number; amount?:number;
  fleet?:string;
  recipient?:string; teacher?:string; nominee?:string; office?:import('./ministers.ts').Office;
  // Ordered city IDs including both endpoints. Base route cost, not a unit's speed-adjusted ETA.
  itinerary?:{cities:string[]; weeks:number};
}
export interface PickOrder {id:string; amount?:number}
export interface Engagement {unit:string; opponent:string; strengthBand?:number; target?:string; command:number; attack?:string}
export interface CareerCandidate {seat:string; name:string; city:string; role:string}
export interface Front {
  career?:import('./career.ts').CareerView;
  household?:import('./household.ts').HouseholdView;
  bonds?:import('./bonds.ts').BondsView;
  navy?:import('./navy.ts').NavyView;
  works?:import('./works.ts').WorksView;
  mentorship?:import('./mentorship.ts').MentorshipView;
  ministers?:import('./ministers.ts').MinistersView;
  history?:import('./history.ts').HistoryView;
  battles?:Engagement[];
  week:number; seq:number; window:string; phase:'month'|'week'|'battle'|'choice'|'waiting'|'end'|'paused';
  locked:boolean; seconds:number; limit:number; prompt:string; cities:CityIntel[]; units:Force[]; choices:Choice[];
  reports:{week:number; category:string; text:string}[]; objective:string; outcome:string;
}
export interface Table {historical?:true;code:string; host:boolean; seat:string; multiplayer:boolean; players:{seat:string; name:string}[]; atlas:Gazette; game:Front|null}
export type CampaignRequest = {op:'catalog'|'register'|'careers'} | {op:'create'; seat:string; name:string; multiplayer:boolean; historical?:true} | {op:'join'; code:string; seat:string; name:string} | {op:'peek'; code:string} | {op:'view'|'start'} | {op:'lock'; window:string; orders:PickOrder[]};
export interface CampaignResponse { careers?:CareerCandidate[]; people?:import('./person.ts').Person[]; atlas?:Gazette; seats?:string[]; table?:Table; error?:string }

// Separate local-only attachment endpoint. Never expose a checkpoint in a Table.
export const savePath = '/api/campaign/save';
export const saveVersion = 'campaign.1';
export const maxSaveBytes = 64 * 1024 * 1024;
export type SaveRequest<File = unknown> = { op:'export'; code:string; window:string } | { op:'import'; replace:string|null; file:File };
