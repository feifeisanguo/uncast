// Only the player's journal and legal order handles cross the campaign boundary.
export interface CareerView {
  name:string;role:string;city:string;ruling:boolean;employer:string|null;
  gold:number;fame:number;friends:string[];merit:number;charter:boolean;
  actions:{operation:string;targetId?:string;name:string;hint:string}[];
  log:{week:number;text:string}[];
}
