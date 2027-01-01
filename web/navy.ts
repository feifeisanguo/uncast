import type { Choice } from './campaign.ts';

// Only the W0 desk publishes selectable orders, never the situation report.
export interface NavyView {
  fleets:{id:string;name:string;city:string;strength:number;food:number;status:string;target?:string}[];
  ports:{city:string;blocked:boolean}[];
  choices:{operation:string;fleetId:string;targetId?:string;name:string;hint:string;city:string}[];
  reports:{week:number;text:string}[];
}

interface Station {
  city:string;
  blocked?:boolean;
  fleets:NavyView['fleets'];
  orders:Choice[];
}

export function navyStations(navy:NavyView|undefined,choices:Choice[]=[]){
  const stations=new Map<string,Station>();
  if(!navy)return stations;
  function at(city:string):Station{
    const found=stations.get(city);
    if(found)return found;
    const station={city,fleets:[],orders:[]};
    stations.set(city,station);
    return station;
  }
  for(const port of navy.ports)at(port.city).blocked=port.blocked;
  for(const fleet of navy.fleets)at(fleet.city).fleets.push(fleet);
  for(const choice of choices){
    if(choice.group==='水军'&&choice.city)at(choice.city).orders.push(choice);
  }
  return stations;
}
