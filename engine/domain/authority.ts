import type {City,Genesis} from '../../protocol/model.ts';
import {compare} from '../core/canonical.ts';

// INF-006: the same quote is used at issuance and when verifying the receipt.
export function inquiryThreshold(letters:number):number {
  if(!Number.isSafeInteger(letters)||letters<1||letters>3)throw Error('INVALID_INQUIRY_COST');
  return [35,65,90][letters-1]!;
}

type Offices=Pick<Genesis,'cities'|'seats'>;
export function capital(w:Offices,f:string){
  return w.seats.find(a=>a.factionId===f&&a.role==='ruler')?.cityId??
    w.cities.filter(c=>c.ownerId===f&&c.id===c.capitalId).map(c=>c.id).sort(compare)[0];
}

// ROLE-002 uses the M0 office snapshot, not W0's route-adjusted efficiency.
// A seat with no politics stat retains the legacy office profile (90).
export function executionAbility(w:Offices,city:City):number {
  const valid=(n:number)=>Number.isSafeInteger(n)&&n>=0&&n<=100;
  const {ownerId,cityMorale,citySecurity}=city;
  if(!valid(cityMorale)||!valid(citySecurity))throw Error('invalidPoolInput');
  const local=Math.floor((6*cityMorale+4*citySecurity+5)/10);
  const ruler=w.seats.find(a=>a.factionId===ownerId&&a.role==='ruler');
  const direct=ruler&&city.id===capital(w,ownerId);
  const officer=direct?ruler:w.seats.find(a=>a.factionId===ownerId&&a.role==='governor'&&a.cityId===city.id);
  if(!officer)return local;
  const politics=officer.politics??90;
  if(!valid(politics))throw Error('invalidPoolInput');
  return direct?politics:Math.floor((8*politics+2*local+5)/10);
}

export function openWorkOrders(w:Offices):Record<string,number>{
  return Object.fromEntries(w.cities.map(city=>[city.id,Math.min(3,1+Math.floor(executionAbility(w,city)/40))]));
}
