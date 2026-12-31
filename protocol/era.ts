// Opt-in content.era v1. Immutable instructions for initializing a campaign;
// callers cannot submit these costs, dates or grants in an order.
export interface EraNode {
  id:string; name:string; chain:string; requires:string|null; cost:number; rate:number;
}
export interface EraGear {
  id:string; name:string; node:string; kind:'fleet'|'special';
  terrain:'water'|'pass'|'land'|'ford'; cities:string[]; gold:number; training:number;
}
export interface EraData {
  months:number;
  nodes:EraNode[];
  gear:EraGear[];
}
