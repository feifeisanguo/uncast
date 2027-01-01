import type {Context,DomainInputs,Notice,TacticalLock,TacticalProfile,Technique} from '../../protocol/domain.ts';
import type {Roster,Shipment} from '../../protocol/model.ts';
import type {GameplayRules} from '../../protocol/plugin.ts';
import {rewardPayment} from '../ledgers/receipts.ts';
import {atPeace,type CourtState} from '../rules/court.ts';
import type {EconomyState} from '../rules/economy.ts';
import type {LifeState} from '../rules/life.ts';
import {currentTalents,fieldTalents,localTalents,type TalentInputs} from '../rules/era-talents.ts';
import {officeScope} from './visibility.ts';
import {officerArts,trainedTalent} from '../rules/mentorship.ts';
import type {PoliticsState} from '../rules/politics.ts';
import {blocksAttack,canPass,tradeRight} from '../rules/treaties.ts';
import {onCampaign} from '../rules/war.ts';
import {canonical} from './canonical.ts';

type Inputs=Readonly<Record<string,unknown>>;
type Lot=Shipment & {seatId?:string;ownerId:string};
type CombatPair=Pick<TacticalLock,'attackerUnitId'|'targetUnitId'> & {formationIds?:readonly string[]};

// Pick only the facts needed by this consumer. Never return a row from a producer,
// even for temporary host data: a reducer may retain a query result in its draft.
function tacticalInputs(extras:Inputs,domains:Inputs):DomainInputs{
  const life=domains.life as LifeState|undefined,works=(domains.economy as EconomyState|undefined)?.works;
  const rows=(extras.attacks??extras.encounters??[]) as readonly (TacticalLock & {assault?:boolean})[];
  const reports=(domains.tactics as {reports:{battleId:string;result:string}[]}|undefined)?.reports;
  const catalog=extras.catalog as GameplayRules['tactics'];
  const rosters=extras.rosters as readonly Roster[]|undefined;
  const cache=new Map<string,TacticalProfile>();
  const wave=extras.sideWave;
  return {
    ...(wave===1||wave===2?{sideWave:wave}:{}),
    battleLocks:Object.freeze(rows.map(({battleId,attackerUnitId,targetUnitId,order})=>
      Object.freeze({battleId,attackerUnitId,targetUnitId,...(order?{order}:{})}))),
    tacticalProfile:id=>{
      const existing=cache.get(id);
      if(existing)return existing;
      const own=rosters?.find(r=>r.unitId===id);
      if(!catalog||!own)return;
      const {troopType}=own;
      const techniques:Technique[]=catalog.techniques.map(({id,slot,commandCost,powerPermille,range})=>Object.freeze({
        id,slot,commandCost,powerPermille,troopType,atom:'damage' as const,
        distance:range==='weapon'?(troopType==='crossbow'?2 as const:1 as const):range}));
      const posted=life?.era?.commanders.find(c=>c.unitId===id)?.personId;
      const skills=posted&&life?currentTalents(life,posted):undefined;
      const person=skills?posted:null;
      const lock=rows.find(r=>r.attackerUnitId===id||r.targetUnitId===id);
      const enemy=lock&&rosters?.find(r=>r.unitId===(lock.attackerUnitId===id?lock.targetUnitId:lock.attackerUnitId));
      const field=works&&skills&&lock&&enemy?fieldTalents(skills,own,enemy,lock,
        !!reports?.some(r=>r.battleId===lock.battleId&&r.result==='continues'),works):undefined;
      const talent=person&&life?.mentorship?trainedTalent(life.mentorship,person):undefined;
      if(person&&life?.mentorship)for(const art of officerArts(life.mentorship,person,troopType)){
        if(techniques.some(t=>t.id===art.id))throw Error('DUPLICATE_TECHNIQUE');
        techniques.push(Object.freeze({id:art.id,slot:art.slot,commandCost:art.commandCost,powerPermille:art.powerPermille,
          troopType,atom:'damage' as const,distance:art.distance,effect:art.effect,name:art.name,
          hint:art.hint,phases:Object.freeze(art.phases)}));
      }
      const profile=Object.freeze({unitId:id,command:catalog.command,...(talent?{leadership:talent.leadership}:{}),
        aptitude:field?.aptitude??Object.freeze({}),techniques:Object.freeze(techniques)});
      cache.set(id,profile);
      return profile;
    }
  };
}

function grants(id:string,domains:Inputs,extras:Inputs,receipts:readonly Notice[]):DomainInputs{
  const gameplay=extras.gameplay as GameplayRules|undefined;
  switch(id){
    case 'economy':{
      const treaties=domains.treaties,pending=extras.pendingAccess,lots=extras.shipments as readonly Lot[]|undefined;
      const life=domains.life as LifeState|undefined,court=extras.court as CourtState|undefined;
      const talents:Pick<TalentInputs,'eraTalents'>={};
      if(life?.era&&life.mentorship&&(domains.economy as EconomyState|undefined)?.works){
        talents.eraTalents=office=>localTalents(life,office,seat=>officeScope({...office.world,domains,
          pendingAccess:Array.isArray(pending)?pending:[]},seat),(id,week)=>!!court?.agreements.some(a=>
            a.monthIndex===Math.floor(week/4)&&(a.a===id||a.b===id)));
      }
      return {
        ...talents,
        ...((domains.economy as EconomyState|undefined)?.works?{
          attackBlocked:(a:string,b:string,week:number)=>blocksAttack(treaties,a,b,week)||!!court&&atPeace(court,a,b,week),
          ...(extras.coefficients?{navalCoefficients:extras.coefficients}:{})
        }:{}),
        ...(gameplay?.policy?{policy:gameplay.policy}:{}),
        tradeRight:(a,b,week,roads,alliance)=>tradeRight(treaties,a,b,week,roads,alliance),
        accessPending:cityId=>pending!==undefined&&(!Array.isArray(pending)||pending.includes(cityId)),
        ...(lots?{shipmentManifest:Object.freeze(lots.map(({seatId,ownerId,intentId,amount,fromCityId,toCityId})=>
          Object.freeze({id:canonical([seatId??ownerId,intentId]),amount,fromCityId,toCityId})))}:{})
      };
    }
    case 'intel':{
      const politics=domains.politics as PoliticsState|undefined,economy=domains.economy as EconomyState|undefined;
      return {
        sharedBudget:true,
        ...(politics?.pools?{factionQuota:faction=>politics.pools.find(p=>p.factionId===faction)?.factionQuota}:{}),
        hasTechNode:(faction,node)=>!!economy?.tech?.some(t=>t.factionId===faction&&t.nodeId===node)
      };
    }
    case 'life':{
      const war=domains.war,politics=domains.politics as PoliticsState|undefined,court=extras.court as CourtState|undefined;
      const rates=extras.coefficients as Record<string,number>|undefined;
      return {
        ...(gameplay?.paths?{paths:gameplay.paths}:{}),
        ...(war||politics?{suspended:(seat,character)=>onCampaign(war,seat)||
          !!politics?.suspended.some(b=>b.seatId===seat&&b.characterId===character)}:{}),
        credibility:Object.freeze((court?.scores??[]).map(({factionId,credibility})=>Object.freeze({factionId,credibility}))),
        supplyRates:Object.freeze({grain:rates?.grainPerThousand??30,desertion:rates?.desertionPermille??40,hunger:rates?.hungerLoss??6})
      };
    }
    case 'politics':{
      const treaties=domains.treaties,life=domains.life as LifeState|undefined;
      return {
        canPass:(a,b,week)=>canPass(treaties,a,b,week),
        ...(gameplay?.regimes?{regimes:gameplay.regimes}:{}),
        voteModifiers:character=>{
          const l=life?.lives.find(l=>l.id===character);
          return l&&Object.freeze({fame:l.fame,titleBonusPermille:l.titleBonusPermille});
        },
        rewardPaymentId:(seat,city,charge)=>rewardPayment(receipts,seat,city,charge)?.paymentId
      };
    }
    case 'war':{
      const treaties=domains.treaties,court=extras.court as CourtState|undefined;
      const combatIds:string[]=[];
      for(const rows of [extras.attacks,extras.encounters])for(const p of (rows??[]) as readonly CombatPair[])
        combatIds.push(p.attackerUnitId,p.targetUnitId,...(p.formationIds??[]));
      return {
        canPass:(a,b,week)=>canPass(treaties,a,b,week),
        ...(gameplay?.siege?{siege:gameplay.siege}:{}),
        attackBlocked:(a,b,week)=>blocksAttack(treaties,a,b,week)||!!court&&atPeace(court,a,b,week),
        combatIds:Object.freeze(combatIds)
      };
    }
    case 'treaties':{
      const economy=domains.economy as EconomyState|undefined,court=extras.court as CourtState|undefined;
      return {
        inTheater:(theater,city)=>!!economy?.zones?.some(z=>z.theaterId===theater&&(city===undefined||z.cityId===city)),
        publicCause:(id,target,month)=>!!court?.cases.some(c=>c.actorId===target&&c.proof?.publicFactId===id&&
          c.proof.grant&&c.proof.grant.releaseMonthIndex<month),
        heldProof:(seat,id,week,target)=>{
          const file=court?.cases.find(c=>c.incidentId===id&&(target===undefined||c.actorId===target)&&
            c.victimId===seat.factionId&&c.proof?.holderId===seat.id&&c.proof.characterId===(seat.characterId??null)&&
            c.proof.establishedWeekIndex<week);
          if(!file?.proof)return;
          const {responsibilityId,establishedWeekIndex}=file.proof;
          return Object.freeze({actorId:file.actorId,responsibilityId,establishedWeekIndex});
        }
      };
    }
    case 'tactics':return tacticalInputs(extras,domains);
    default:return {};
  }
}

// Rebind on each leaf so queries see earlier accepted leaves of this batch only.
export function domainInputs(id:string,domains:Inputs,extras:Inputs,receipts:readonly Notice[]):Context['states']{
  return Object.freeze(grants(id,domains,extras,receipts));
}
