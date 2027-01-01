// Only a character's own evidence and decisions. No internal receipt IDs or other journals.
export interface BondOption {
  optionId:string; label:string; effect:string;
}
export interface BondEvent {
  eventId:string; title:string; source:string; week:number; options:BondOption[];
}
export interface BondsView {
  fame:number;
  ties:{name:string; score:number; week:number; source:string; cityId?:string}[];
  events:BondEvent[];
  decisions:{week:number; title:string; source:string; label:string; effect:string}[];
}
