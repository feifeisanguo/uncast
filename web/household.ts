type Member={personId:string;name:string;age:number;gender:'男'|'女'};
export interface HouseholdView {
  self:Member;
  spouse:Member|null;
  parents:{name:string;adoptive:boolean}[];
  dueMonths:number|null;
  canConceive:boolean;
  matches:Member[];
  adoptees:Member[];
  children:(Member & {
    adopted:boolean;adult:boolean;alive:boolean;designated:boolean;
    lessons:number;canTeach:boolean;canDesignate:boolean;score:number|null;
  })[];
  favoriteId:string|null;
}
