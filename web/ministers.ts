import type {Choice,PickOrder} from './campaign.ts';
export const officeNames={chancellor:'丞相',marshal:'军师'} as const;
export type Office=keyof typeof officeNames;
export interface Minister {
  personId:string;name:string;politics:number;leadership:number;trait:string;effect:string;
}
export interface MinistersView {
  cityId:string;
  slots:{office:Office;current:Minister|null;candidates:Minister[]}[];
}

// Keep the queued option visible for cancellation in both order lists.
export function availableOffice(c:Choice,choices:Choice[],draft:PickOrder[]){
  return !c.office||!draft.some(o=>o.id!==c.id&&choices.find(a=>a.id===o.id)?.office===c.office);
}
