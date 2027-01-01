import type { Action, Context, Domain, Frame, Notice, Result } from '../../protocol/domain.ts';
import type { Roster, Seat, Unit } from '../../protocol/model.ts';
import { specs } from '../../protocol/domains/life.ts';
import { careerStep,type CareerState } from './career.ts';
import { householdStep,type HouseholdState } from './household.ts';
import { bondsStep,type BondsState } from './bonds.ts';
import { canonical, compare } from '../core/canonical.ts';
import { attrition, feed } from './domain.ts';
import { applyAttritionToRoster, verifyRoster } from './roster.ts';
import {mentor,type MentorshipState} from './mentorship.ts';
import {appoint} from './appointments.ts';
import { eraView, nextEraMonth, planEraClose, initializeEraLife as initialize } from './era-life.ts';
import {appointMinister,generalPool,registerMinisters,successionReservations,vacateMinisters,type MinisterEra} from './era-ministers.ts';

export function initializeEraLife(...args:Parameters<typeof initialize>){
  initialize(...args);
  registerMinisters(args[0].era!,args[3]);
}

// LIFE trial profile. neutral is reserved for cities without any of the three powers.
// A roleless seat there starts with its own genesis stores, never a share of the city.
const neutral = 'neutral';
type Paths = NonNullable<Context['states']['paths']>;
type Path = Paths['cards'][number]['path'];
const ranks = {martial:0,civil:0,virtue:0,trade:0,risk:0} satisfies Record<Path,number>;
const fusionId='ab',fusionFlag='jointRule';
function pathRules(ctx:Context):Paths {
  const config=ctx.states.paths;
  if(!config) throw Error('MISSING_HOOK:C5.paths');
  const {base,perFact,factCap,flagBonus,cards}=config;
  if(![base,perFact,factCap,flagBonus].every(n=>Number.isSafeInteger(n)&&n>=0&&!Object.is(n,-0)&&n<=100)||
    !base||!factCap||factCap>12||!Array.isArray(cards)||cards.length!==Object.keys(ranks).length) throw Error('INVALID_PATHS');
  const names=new Set([fusionId,fusionFlag]),seen=new Set<Path>();
  for(const card of cards) {
    if(!card||!Object.hasOwn(ranks,card.path)||seen.has(card.path)||typeof card.title!=='string'||!card.title.trim())
      throw Error('INVALID_PATHS');
    seen.add(card.path);
    for(const name of [card.id,card.flag]) {
      if(typeof name!=='string'||!name.trim()||name.startsWith('origin.')||names.has(name)) throw Error('INVALID_PATHS');
      names.add(name);
    }
  }
  return config;
}
const origins = specs.origin.fields.originId;
const byId = (a:{id:string},b:{id:string})=>compare(a.id,b.id);
const add = (xs:string[],x:string)=>xs.includes(x)?xs:[...xs,x];
const month = (week:number)=>Math.floor(week/4);
const season = (week:number)=>Math.floor(week/12);
const emit = (events:Notice[],ledger:Notice['ledger'],kind:string,data:unknown)=>events.push({ledger,kind,data});
const priority = (a:{sequence:number;intentId:string},b:{sequence:number;intentId:string})=>a.sequence-b.sequence||compare(a.intentId,b.intentId);

type Factor = -1|0|1|null;
type Motive = {honor:number;home:number;gain:number};
type Choice = {choiceId:string;honor:Factor;home:Factor;gain:Factor};
export function weighInterest(weights:Motive, choices:readonly Choice[]) {
  const keys = ['honor','home','gain'] as const;
  if(keys.some(k=>!Number.isSafeInteger(weights[k])||weights[k]<0)||weights.honor+weights.home+weights.gain!==10) throw Error('invalidMotive');
  return choices.map(choice=>({choiceId:choice.choiceId,reasons:{honor:choice.honor,home:choice.home,gain:choice.gain},
    interest:keys.reduce((sum,k)=>sum+weights[k]*(choice[k]??0),0)}))
    .sort((a,b)=>b.interest-a.interest||compare(a.choiceId,b.choiceId));
}
// Both alternatives are public trial terms, not an inference about hidden loyalty.
const alternatives:Choice[] = [{choiceId:'transfer',honor:1,home:-1,gain:1},{choiceId:'stay',honor:0,home:1,gain:0}];

type Candidate = {characterId:string;kin:boolean;politicalMerit:number;supportWeight:number};
export function rankSuccessors(candidates:readonly Candidate[]) {
  return candidates.map(c=>({...c,score:(c.kin?30:0)+Math.max(0,Math.min(30,Math.floor(c.politicalMerit/10)))+2*c.supportWeight}))
    .sort((a,b)=>b.score-a.score||b.supportWeight-a.supportWeight||b.politicalMerit-a.politicalMerit||compare(a.characterId,b.characterId));
}

type Preview = {id:string;weight:number;path:Path|'fusion';requires:string[];options:string[];defaultId:string|null};
type Reply = {intentId:string;sequence:number;cardId:string;optionId:string};
type Offer = {offerId:string;seasonId:number;seatId:string;characterId:string;cards:Preview[];preset:string[];deckIndex:number;
  rolls:number[];deadline:number;answer:Reply|null;settled:boolean};
type PrivateArmy = {unit:Unit;roster:Roster;hungry:boolean};
type Life = {
  id:string;originId:string|null;flags:string[];relicIds:string[];titles:string[];ranks:Record<Path,number>;titleBonusPermille:number;
  deckIndex:number;preset:string[];offers:Offer[];clues:string[];facts:{seasonId:number;path:Path;sourceEventId:string}[];
  interests:{monthId:number;requestId:string;seatId:string;ranking:ReturnType<typeof weighInterest>}[];
  fame:number;familyFame:number;politicalMerit:number;defenses:string[];suspended:boolean;deathEventId:string|null;
  bequest:{heirId:string;relicId:string|null;flagId:string|null}|null;
  ambition?:{title:string;path:Path};
  goalId:'defend'|'independent'|'aspiration';achieved:boolean|null;independent:boolean;fortId:string|null;foundedId:string|null;
  cityId:string|null;gold:number;food:number;army:PrivateArmy|null;entryId:string|null;
};
type Holding = {cityId:string;interimHolderId:string|null;contested:boolean;since:number;retained:number|null;
  petition:{seatId:string;intentId:string;weekIndex:number;since:number}|null};
type Outcome = {monthId:number;leaders:string[];status:'continuing'|'dominance'|'deadline'};
export type LifeState = {
  era?:MinisterEra;
  career?:CareerState;
  household?:HouseholdState;
  bonds?:BondsState;
  mentorship?:MentorshipState;
  lives:Life[];holdings:Holding[];moves:{characterId:string;cityId:string}[];
  deaths:{characterId:string;deathEventId:string}[];claims:{seatId:string;characterId:string}[];
  observers:{seatId:string;previousId:string;heirId:string|null}[];
  appointments:{characterId:string;factionId:string;role:NonNullable<Seat['role']>;cityId:string|null;weekIndex:number}[];
  outcomes:{factionId:string;achieved:boolean}[];world:Outcome|null;dominant:string|null;cityIds:string[];deadlineMonth:number;
  receipts:{seatId:string;intentId:string;payload:string}[];credits:string[];lastFed:number;lastAttrition:number;lastClose:number;
};
function initial(seat:Seat):Life {
  const independent = seat.factionId===neutral && !seat.role;
  return {id:seat.characterId!,originId:null,flags:[],relicIds:[],titles:[],ranks:{...ranks},
    titleBonusPermille:0,deckIndex:0,preset:[],offers:[],clues:[],facts:[],interests:[],fame:0,familyFame:0,politicalMerit:0,
    defenses:[],suspended:false,deathEventId:null,bequest:null,goalId:independent?'independent':'defend',achieved:null,
    independent,fortId:null,foundedId:null,cityId:seat.cityId??null,gold:independent?60:0,food:independent?30:0,army:null,entryId:null};
}
function init(world:Frame):LifeState {
  const lives = world.seats.filter(s=>s.characterId).map(initial).sort(byId);
  if(new Set(lives.map(l=>l.id)).size!==lives.length) throw Error('duplicateCharacter');
  return {lives,holdings:[],moves:[],deaths:[],claims:[],observers:[],appointments:[],outcomes:[],world:null,dominant:null,
    cityIds:world.cities.map(c=>c.id).sort(compare),deadlineMonth:36,receipts:[],credits:[],lastFed:-1,lastAttrition:-1,lastClose:-1};
}
// One leaf owns its root, not the previous rows (which can also belong to a
// sibling candidate). Split the table on first write; replace nested values.
function draftLife(previous:LifeState) {
  const s={...previous};
  function edit(l:Life,index=s.lives.indexOf(l)):Life {
    if(index<0||s.lives[index]!==l) throw Error('STALE_LIFE_ROW');
    if(s.lives===previous.lives) s.lives=s.lives.slice();
    if(l===previous.lives[index]) s.lives[index]={...l};
    return s.lives[index]!;
  }
  return {s,edit};
}
type EditLife=ReturnType<typeof draftLife>['edit'];
const person = (s:LifeState,id:string|undefined)=>s.lives.find(l=>l.id===id);
const alive = (l:Life)=>!l.deathEventId&&!l.suspended;
const seatOf = (world:Frame,id:string)=>world.seats.find(x=>x.characterId===id);
function openLife(l:Life,originId:string,{cards}:Paths,events:Notice[]) {
  if(l.originId) return;
  // Preserve the initial virtue preference without assuming its provider's card ID.
  if(!l.preset.length) l.preset=[cards.find(c=>c.path==='virtue')!.id];
  l.originId=originId;
  // Closed content table: no arbitrary effects, stats, offices, resources or budget grants.
  l.flags=[...l.flags,`origin.${originId}`];
  l.relicIds=[...l.relicIds,`token.${l.id}`];
  emit(events,'relationship','lifeOpened',{characterId:l.id,originId,flags:[...l.flags],paths:cards.map(c=>c.path),relicIds:[...l.relicIds]});
}

// LIFE-002/009. The sampler accepts only positive, already eligible entries. A full
// draw consumes a registered, bounded strategic roll, never a fallback PRNG.
export function sampleCards<T extends {id:string;weight:number}>(entries:readonly T[],profile:Frame['randomProfile'],
  roll?:(index:number,total:number)=>number):T[] {
  const sorted=entries.filter(c=>c.weight>0).sort((a,b)=>b.weight-a.weight||byId(a,b));
  const pool=sorted.filter((c,i)=>sorted.findIndex(x=>x.id===c.id)===i);
  if(profile!=='full') return pool.slice(0,3);
  const result:T[]=[];
  while(pool.length && result.length<3) {
    if(!roll) throw Error('ROLL_UNREGISTERED');
    const total=pool.reduce((n,c)=>n+c.weight,0);
    let value=roll(result.length,total);
    if(!Number.isSafeInteger(value)||value<0||value>=total) throw Error('ROLL_RANGE');
    const index=pool.findIndex(c=>(value-=c.weight)<0);
    result.push(pool.splice(index,1)[0]!);
  }
  return result;
}
function eligible(l:Life,seasonId:number,{cards:deck,base,perFact,factCap,flagBonus}:Paths):Preview[] {
  const cards:Preview[]=[];
  for(const card of deck) {
    if(l.ranks[card.path]>=4) continue;
    const matched=new Set(l.facts.filter(f=>f.seasonId===seasonId&&f.path===card.path).map(f=>f.sourceEventId)).size;
    const pursuit=l.ambition?.path===card.path&&l.ranks[card.path]<3;
    const weight=base+perFact*Math.min(factCap,matched)+(l.flags.includes(card.flag)?flagBonus:0)+
      (pursuit?perFact*factCap+flagBonus+1:0);
    if(!Number.isSafeInteger(weight)) throw Error('INVALID_PATHS');
    cards.push({id:card.id,path:card.path,weight,requires:[],options:['advance'],defaultId:'advance'});
  }
  if(l.ranks.martial>=2&&l.ranks.virtue>=2&&!l.flags.includes(fusionFlag)) {
    cards.push({id:fusionId,path:'fusion',weight:base,requires:['martial.2','virtue.2'],options:['unite'],defaultId:'unite'});
  }
  return cards;
}
function offerPaths(l:Life,seatId:string,ctx:Context,events:Notice[],rules:Paths,edit:EditLife,row?:number) {
  const seasonId=season(ctx.weekIndex);
  const index=l.offers.findIndex(x=>x.seasonId===seasonId);
  const old=l.offers[index];
  if(old) {
    if(old.seatId!==seatId||old.settled) return null;
    // A prior leaf may have locked an answer. Only answer and settled are
    // replaced; never edit the retained preview, preset, rolls or reply.
    const offer={...old};
    const owner=edit(l,row);
    owner.offers=l.offers.with(index,offer);
    return {l:owner,offer};
  }
  if(!alive(l)||!l.originId||ctx.weekIndex%12!==11) return null;
  const offerId=`path.${seasonId}.${l.id}`,rolls:number[]=[];
  const cards=sampleCards(eligible(l,seasonId,rules),ctx.world.randomProfile,(index,total)=>{
    let value:number;
    if(ctx.draw) value=ctx.draw('life.paths',offerId,index,total);
    else {
      const point=ctx.events.find(e=>{
        const d=e.data as Record<string,unknown>;
        return e.kind==='strategyRoll'&&e.ledger==='information'&&d?.rollPointId==='life.paths'&&d.offerId===offerId&&d.rollIndex===index&&d.total===total;
      });
      if(!point) throw Error('ROLL_UNREGISTERED');
      value=(point.data as {value:number}).value;
    }
    rolls.push(value);return value;
  });
  if(!cards.length) return null;
  // The offline script is a closed window. The adapter may record an earlier
  // cutoff; a receipt at exactly that sequence loses to the deadline.
  const cutoff=ctx.events.find(e=>e.kind==='pathDeadline'&&e.ledger==='authority'&&(e.data as {offerId:string})?.offerId===offerId);
  const deadline=cutoff?(cutoff.data as {sequence:number}).sequence:Number.MAX_SAFE_INTEGER;
  const offer:Offer={seasonId,seatId,characterId:l.id,offerId,cards,preset:[...l.preset],rolls,deadline,
    deckIndex:l.deckIndex,answer:null,settled:false};
  const owner=edit(l,row);
  owner.deckIndex+=cards.length;owner.offers=[...l.offers,offer];
  emit(events,'relationship','pathsOffered',{offerId,seatId,characterId:l.id,cardIds:cards.map(c=>c.id),
    options:cards.map(({id,options,requires})=>({id,options:[...options],requires:[...requires],cost:0})),deadline});
  return {l:owner,offer};
}
function lock(offer:Offer,reply:Reply) {
  if(offer.settled||offer.answer||reply.sequence>=offer.deadline) return false;
  const card=offer.cards.find(c=>c.id===reply.cardId);
  if(!card||!card.options.includes(reply.optionId)) return false;
  offer.answer=reply;return true;
}
export function defaultReply(offer:Pick<Offer,'cards'|'preset'|'deadline'>):Reply|null {
  const legal=(c:Preview)=>!!c.defaultId&&c.options.includes(c.defaultId);
  const card=offer.preset.map(id=>offer.cards.find(c=>c.id===id&&legal(c))).find(Boolean)??offer.cards[0]!;
  return legal(card)?{intentId:'deadline',sequence:offer.deadline,cardId:card.id,optionId:card.defaultId!}:null;
}
function closePaths(s:LifeState,ctx:Context,events:Notice[],edit:EditLife) {
  if(ctx.weekIndex%12!==11) return;
  const rules=pathRules(ctx);
  const windows:{l:Life;offer:Offer}[]=[];
  for(const [index,row] of s.lives.entries()) {
    const seat=seatOf(ctx.world,row.id);
    if(!seat||!alive(row)) continue;
    const window=offerPaths(row,seat.id,ctx,events,rules,edit,index);
    if(window) windows.push(window);
  }
  for(const {offer} of windows) {
    const {seatId,offerId}=offer;
    const replies=ctx.orders.filter(i=>i.kind==='choose').filter(i=>i.weekIndex===ctx.weekIndex&&i.seatId===seatId).sort(priority);
    // A legacy intent can precede a domain answer in the same frozen stream.
    for(const i of replies) {
      const card=offer.cards.find(c=>c.id===i.cardId);
      if(card&&i.sequence<offer.deadline&&(!offer.answer||priority(i,offer.answer)<0)) {
        offer.answer={intentId:i.intentId,sequence:i.sequence,cardId:i.cardId,optionId:card.options[0]!};
      } else emit(events,'information','invalidChoice',{seatId,offerId,intentId:i.intentId});
    }
    const timeout=!offer.answer;
    offer.answer??=defaultReply(offer);
    emit(events,'information','pathLocked',{seatId,offerId,timeout,cardId:offer.answer?.cardId??null});
  }
  for(const {l,offer} of windows) {
    offer.settled=true;
    if(!offer.answer) continue;
    const {cardId,optionId}=offer.answer,{characterId,seatId,offerId}=offer;
    const preview=offer.cards.find(c=>c.id===cardId);
    if(!preview?.options.includes(optionId)) throw Error('INVALID_PATH_CHOICE');
    let pathRank:number|null=null;
    if(preview.path!=='fusion') {
      const card=rules.cards.find(c=>c.id===cardId&&c.path===preview.path);
      if(!card) throw Error('INVALID_PATH_CHOICE');
      pathRank=l.ranks[card.path]+1;
      l.ranks={...l.ranks,[card.path]:pathRank};l.flags=add(l.flags,card.flag);
      if(pathRank===4) l.titles=add(l.titles,card.title);
      if(l.ambition?.path===card.path && pathRank===3){
        l.titles=add(l.titles,l.ambition.title);
        personal(l,events);
      }
      l.titleBonusPermille=Math.min(150,l.titles.length*50);
      emit(events,'relationship','pathAdvanced',{characterId,pathId:card.path,rank:pathRank,titleId:pathRank===4?card.title:null,flags:[...l.flags]});
    } else {
      if(cardId!==fusionId) throw Error('INVALID_PATH_CHOICE');
      l.flags=add(l.flags,fusionFlag);l.clues=add(l.clues,'publicRelief');
      emit(events,'information','reliefClue',{seatId,characterId,cityId:l.cityId,clueId:'publicRelief'});
    }
    emit(events,'relationship','pathChosen',{characterId,offerId,seatId,seasonIndex:offer.seasonId,cardId,optionId,flags:[...l.flags],pathRank});
  }
}

// LIFE-004/006. Death, transfer of a unique object, appointment and acceptance
// of a character are four distinct operations. Never read this month's C4 here.
function personal(l:Life,events:Notice[]) {
  if(l.achieved!==null) return;
  l.achieved=l.ambition?l.ranks[l.ambition.path]>=3:l.goalId==='defend'?l.politicalMerit>=50&&l.defenses.length>0:!!l.fortId&&!!l.foundedId;
  emit(events,'relationship','personalOutcome',{characterId:l.id,goalId:l.goalId,achieved:l.achieved});
}
function observe(seat:Seat,world:Frame) {
  delete seat.role;delete seat.characterId;delete seat.cityId;delete seat.politics;
  seat.factionId=`@observer:${seat.id}`;seat.weeklyActionLimit=0;
  const wallet=world.remaining.find(r=>r.seatId===seat.id);
  if(wallet) wallet.points=0;
}
function settleDeaths(s:LifeState,ctx:Context,events:Notice[],edit:EditLife) {
  const {world,weekIndex}=ctx;
  const batch=s.era&&planEraClose(s.era,successionReservations(s.era,s),world,weekIndex);
  if(s.era&&!batch) return;
  const dying=batch?.dying??new Set(s.deaths.map(d=>d.characterId));
  const deaths=batch?Array.from(dying,characterId=>({characterId,deathEventId:`era.${characterId}`})):
    s.deaths.toSorted((a,b)=>compare(a.characterId,b.characterId));
  for(const {characterId,deathEventId} of deaths) {
    const row=person(s,characterId),seat=seatOf(world,characterId);
    // The historical deadline is unconditional, even during suspension.
    // Unseated register entries without a personal journal use era.records.
    if(!row||row.deathEventId||!batch&&(!seat||row.suspended)) continue;
    const l=edit(row);
    l.deathEventId=deathEventId;personal(l,events);
    const gift=l.bequest,target=person(s,gift?.heirId);
    // Spreading the year's deaths over several closes must not let an earlier
    // member pass a unique object to a later member of the same cohort.
    const heir=target&&alive(target)&&!(batch?.excluded??dying).has(target.id)?edit(target):null;
    const relicIds:string[]=[],inheritedFlags:string[]=[];
    if(heir&&gift) {
      heir.fame=Number((400n*BigInt(l.fame)+500n)/1000n)+heir.familyFame;
      if(gift.relicId&&l.relicIds.includes(gift.relicId)) {
        l.relicIds=l.relicIds.toSpliced(l.relicIds.indexOf(gift.relicId),1);
        heir.relicIds=add(heir.relicIds,gift.relicId);relicIds.push(gift.relicId);
      }
      if(gift.flagId&&l.flags.includes(gift.flagId)&&pathRules(ctx).cards.some(c=>c.flag===gift.flagId)) {
        heir.flags=add(heir.flags,gift.flagId);inheritedFlags.push(gift.flagId);
      }
    }
    const heirId=heir?.id??null;
    emit(events,'relationship','lifeArchived',{deathEventId,characterId,heirId,relicIds,inheritedFlags,fame:heir?.fame??null});
    if(batch||!seat) continue;
    const {role,factionId}=seat;
    if(role==='ruler'||role==='governor') {
      const candidates:Candidate[]=[];
      for(const candidate of s.lives) {
        const other=seatOf(world,candidate.id);
        if(!alive(candidate)||dying.has(candidate.id)||other?.factionId!==factionId||other.role==='ruler'||
          s.appointments.some(a=>a.characterId===candidate.id)) continue;
        const eligibility=ctx.events.find(e=>{
          const d=e.data as Record<string,unknown>;
          return e.kind==='successionEligible'&&e.ledger==='authority'&&d?.officeId===seat.id&&d.characterId===candidate.id;
        });
        if(!eligibility) continue;
        const {kin,supportWeight}=eligibility.data as {kin:boolean;supportWeight:number};
        if(typeof kin!=='boolean'||!Number.isSafeInteger(supportWeight)||supportWeight<0||supportWeight>1_000_000_000) throw Error('invalidSuccession');
        candidates.push({characterId:candidate.id,politicalMerit:candidate.politicalMerit,kin,supportWeight});
      }
      const rankedIds=rankSuccessors(candidates).map(c=>c.characterId),successorId=rankedIds[0]??null;
      if(successorId) s.appointments.push({characterId:successorId,factionId,role,cityId:seat.cityId??null,weekIndex:weekIndex+1});
      emit(events,'authority','successionRanked',{vacancyId:seat.id,rankedIds});
      emit(events,'authority','successionResolved',{officeId:seat.id,successorId,vacancy:!successorId});
    }
    s.observers.push({seatId:seat.id,previousId:characterId,heirId});
    observe(seat,world);
    emit(events,'authority','participationChanged',{seatId:seat.id,previousId:characterId,characterId:null,mode:'observe',weekIndex});
  }
  if(batch) {
    s.era=vacateMinisters(batch.era,batch.dying);
    s.appointments=s.appointments.filter(a=>!dying.has(a.characterId));
    for(const {seat,previousId,successor} of batch.replacements) {
      // The office, controller and faction survive even an interregnum.
      // No inherited wallet, personal attributes or C5 answer for a prior life.
      const wallet=world.remaining.find(r=>r.seatId===seat.id);
      if(wallet) wallet.points=0;
      if(successor) {
        seat.characterId=successor.id;seat.politics=successor.politics;
        if(!person(s,successor.id)){
          const next=initial(seat);
          if(successor.ambition){next.ambition={...successor.ambition};next.goalId='aspiration';}
          s.lives=[...s.lives,next];
        }
      } else {
        delete seat.characterId;delete seat.politics;
      }
      const successorId=successor?.id??null;
      emit(events,'authority','successionResolved',{officeId:seat.id,successorId,vacancy:!successor});
      emit(events,'authority','participationChanged',{seatId:seat.id,previousId,characterId:successorId,
        mode:successor?'succeed':'acting',weekIndex});
    }
    return;
  }
  s.deaths=s.deaths.filter(d=>person(s,d.characterId)?.suspended);
}
function available(s:LifeState,world:Frame,seatId:string,id:string) {
  const observer=s.observers.find(o=>o.seatId===seatId),l=person(s,id),other=seatOf(world,id);
  return !!observer&&!!l&&alive(l)&&other?.controller==='ai'&&(l.independent||observer.heirId===id)&&!s.deaths.some(d=>d.characterId===id);
}
function changeSeats(s:LifeState,ctx:Context,events:Notice[]) {
  const {world,weekIndex}=ctx;
  if(!s.claims.length&&!s.appointments.length) return;
  const entrusted=(seatId:string,id:string)=>Number(s.observers.some(o=>o.seatId===seatId&&o.heirId===id));
  for(const {seatId,characterId} of s.claims.toSorted((a,b)=>compare(a.characterId,b.characterId)||
    entrusted(b.seatId,b.characterId)-entrusted(a.seatId,a.characterId)||compare(a.seatId,b.seatId))) {
    const seat=world.seats.find(x=>x.id===seatId),other=seatOf(world,characterId);
    if(!seat||seat.characterId||!other||!available(s,world,seatId,characterId)) continue;
    const {previousId}=s.observers.find(o=>o.seatId===seatId)!;
    const {id,controller,...binding}=other;
    Object.assign(seat,binding);observe(other,world);
    const wallet=world.remaining.find(r=>r.seatId===seatId);
    if(wallet) wallet.points=seat.weeklyActionLimit;
    s.observers=s.observers.filter(o=>o.seatId!==seatId);
    emit(events,'authority','participationChanged',{seatId,previousId,characterId,mode:'accept',weekIndex});
  }
  s.claims=[];
  for(const a of s.appointments) {
    if(weekIndex<a.weekIndex) continue;
    const seat=seatOf(world,a.characterId),l=person(s,a.characterId);
    if(!seat||!l||!alive(l)) continue;
    seat.role=a.role;seat.factionId=a.factionId;
    if(a.cityId) seat.cityId=a.cityId;
    seat.weeklyActionLimit=a.role==='ruler'?6:3;
    emit(events,'authority','officeActivated',{seatId:seat.id,...a});
  }
  s.appointments=s.appointments.filter(a=>weekIndex<a.weekIndex);
}

// Only confirmed ledger entries carry source IDs. Merit belongs to ROLE-007:
// consume its posted balance, never award anything for a rumour or a life card.
function facts(s:LifeState,ctx:Context,edit:EditLife) {
  const {suspended}=ctx.states,credits=s.credits;
  if(suspended) {
    // Resolve the current binding on every leaf, including non-actors and
    // characters that lost their seat. Notices below still take precedence.
    const seats=new Map<string,Seat>();
    for(const seat of ctx.world.seats) if(seat.characterId!==undefined&&!seats.has(seat.characterId)) seats.set(seat.characterId,seat);
    for(const [index,l] of s.lives.entries()) {
      const seat=seats.get(l.id),next=!!seat&&suspended(seat.id,l.id);
      if(l.suspended!==next) edit(l,index).suspended=next;
    }
  }
  const record=(l:Life,path:Path,sourceEventId:string)=>{
    if(!l.facts.some(f=>f.sourceEventId===sourceEventId&&f.path===path)) {
      edit(l).facts=[...l.facts,{seasonId:season(ctx.weekIndex),path,sourceEventId}];
    }
  };
  for(const {kind,ledger,data} of ctx.events) {
    const d=data as Record<string,unknown>;
    // An attack order by itself is not a battle. Link the material resolution
    // to the kernel's canonical attacking seat/intent key before crediting it.
    if(ctx.phase==='W5'&&ledger==='material'&&(kind==='battleRound'||kind==='battleResolved')) {
      const order=ctx.orders.find(i=>i.kind==='attack'&&i.weekIndex===ctx.weekIndex&&
        i.attackerUnitId===d?.attackerUnitId&&canonical([i.seatId,i.intentId])===d.battleId);
      const owner=order&&ctx.world.seats.find(x=>x.id===order.seatId);
      const participant=person(s,owner?.characterId);
      if(participant&&alive(participant)) record(participant,'martial',String(d.battleId));
    }
    if(typeof d?.characterId!=='string') continue;
    let l=person(s,d.characterId);
    if(!l||l.deathEventId) continue;
    if(kind==='lifeSuspensionChanged'&&ledger==='authority'&&typeof d.suspended==='boolean'&&l.suspended!==d.suspended) {
      l=edit(l);l.suspended=d.suspended;
    }
    if(typeof d.sourceEventId!=='string') continue;
    if(ctx.phase==='C4'&&kind==='meritPosted'&&ledger==='authority'&&typeof d.meritKind==='string'&&Number.isSafeInteger(d.politicalMerit)) {
      const key=canonical([l.id,d.sourceEventId,d.meritKind,d.revisionId??null]);
      if(s.credits.includes(key)) continue;
      if(s.credits===credits) s.credits=credits.slice();
      s.credits.push(key);l=edit(l);l.politicalMerit=d.politicalMerit as number;
      if(d.meritKind==='cityDefended') {
        if((d.delta as number)>0) l.defenses=add(l.defenses,d.sourceEventId);
        else if((d.delta as number)<0) l.defenses=l.defenses.filter(x=>x!==d.sourceEventId);
      }
    }
    if(kind==='seasonFactConfirmed'&&ledger==='relationship'&&d.seasonId===season(ctx.weekIndex)&&typeof d.pathId==='string'&&Object.hasOwn(ranks,d.pathId)) {
      record(l,d.pathId as Path,d.sourceEventId);
    }
  }
}
function goals(s:LifeState,ctx:Context,events:Notice[],edit:EditLife) {
  const monthId=month(ctx.weekIndex)+1;
  if(!s.cityIds.length||!s.deadlineMonth||s.world&&(s.world.monthId>=monthId||s.world.status!=='continuing')) return;
  const counts=new Map<string,number>();
  for(const id of s.cityIds) {
    const owner=ctx.world.controls.find(c=>c.cityId===id)?.legalOwnerId;
    if(owner&&owner!==neutral) counts.set(owner,(counts.get(owner)??0)+1);
  }
  const best=Math.max(0,...counts.values()),leaders=[...counts.keys()].filter(k=>counts.get(k)===best).sort(compare);
  const dominant=10*best>=6*s.cityIds.length?leaders[0]!:null;
  const consecutive=dominant&&dominant===s.dominant&&s.world?.monthId===monthId-1;
  s.dominant=dominant;
  const status=consecutive?'dominance':monthId>=s.deadlineMonth?'deadline':'continuing';
  s.world={monthId,status,leaders};
  emit(events,'authority','worldOutcome',{...s.world});
  if(status==='continuing') return;
  for(const [index,l] of s.lives.entries()) if(l.achieved===null) personal(edit(l,index),events);
  s.outcomes=s.outcomes.slice();
  const scores=ctx.states.credibility??[];
  const ids=new Set([...counts.keys(),...scores.map(c=>c.factionId)]);
  ids.delete(neutral);
  for(const factionId of [...ids].sort(compare)) {
    const credibility=scores.find(c=>c.factionId===factionId)?.credibility;
    const achieved=(counts.get(factionId)??0)>=2&&credibility!==undefined&&credibility>=60;
    s.outcomes.push({factionId,achieved});emit(events,'authority','factionOutcome',{factionId,achieved});
  }
}

// LIFE-010 / WAR-007. Only the opt-in neutral trial sites have open recruitment,
// an existing empty fort and passage along open one-week roads.
const unowned = (world:Frame,id:string)=>world.controls.some(c=>c.cityId===id&&c.legalOwnerId===neutral&&
  c.administrationId===neutral&&c.militaryControlId===neutral);
const garrison = (world:Frame,id:string)=>world.units.some(u=>u.cityId===id&&u.troopCount>0);
const fielded = (l:Life)=>l.independent&&!l.deathEventId&&!!l.army&&l.army.unit.troopCount>0&&l.army.unit.morale>0;
const present = (s:LifeState,id:string)=>s.lives.filter(l=>fielded(l)&&l.army!.unit.cityId===id);
const freeId = (l:Life)=>`@free:${l.id}`;
const freelance = (world:Frame,l:Life)=>{
  const seat=seatOf(world,l.id);
  return l.independent&&!!seat&&!seat.role&&(seat.factionId===neutral||seat.factionId===freeId(l));
};
const canFound = (s:LifeState,ctx:Context,l:Life,id:string)=>alive(l)&&freelance(ctx.world,l)&&fielded(l)&&
  !!l.fortId&&unowned(ctx.world,l.fortId)&&l.entryId===id&&l.army!.unit.cityId===id&&l.army!.unit.troopCount>=100&&
  present(s,id).length===1&&unowned(ctx.world,id)&&!garrison(ctx.world,id)&&!ctx.besiegedIds.includes(id);
const rates = (ctx:Context)=>ctx.states.supplyRates??{grain:30,desertion:40,hunger:6};
function independent(s:LifeState,l:Life,ctx:Context,i:Action,out:Result<LifeState>) {
  const {world,weekIndex}=ctx,cityId=String(i.args.cityId),city=world.cities.find(c=>c.id===cityId);
  if(!city||!l.cityId||!freelance(world,l)||!unowned(world,l.cityId)||s.moves.some(m=>m.characterId===l.id)) return 'outOfScope';
  const army=l.army,unitId=army?.unit.id??`@life:${l.id}`;
  const holding=s.holdings.find(h=>h.cityId===cityId);
  const local=l.cityId===cityId&&!ctx.besiegedIds.includes(cityId)&&!garrison(world,cityId)&&
    !holding?.contested&&(!holding?.interimHolderId||holding.interimHolderId===l.id);
  const funded=(n:number)=>feed([{id:unitId,rationLineId:unitId,cityId,ownerId:freeId(l),troopCount:n,morale:50,
    deserted:0,routed:0}],l.food,rates(ctx).grain).shares.every(x=>!x.hungry);
  let cost=0;
  switch(i.action) {
    case 'recruit': {
      const batches=Number(i.args.batches),n=100*batches;
      if(!local||!Number.isSafeInteger(batches)||batches<1||n+(army?.unit.troopCount??0)+(army?.unit.routed??0)>300||
        (city.populationPersons??0)<n||l.gold<30*batches||!funded(n+(army?.unit.troopCount??0))) return 'recruitUnavailable';
      cost=30*batches;
      const a:PrivateArmy=army?structuredClone(army):{unit:{id:unitId,rationLineId:unitId,cityId,ownerId:freeId(l),troopCount:0,morale:50,deserted:0,routed:0},
        roster:{unitId,troopType:'spear',dead:0,cohorts:[]},hungry:false};
      l.army=a;
      const count=a.unit.troopCount+n;
      a.unit.morale=Math.floor((a.unit.troopCount*a.unit.morale+50*n+Math.floor(count/2))/count);
      a.unit.troopCount=count;
      a.roster.cohorts.push({id:`${unitId}:${i.seatId}:${i.intentId}`,status:'active',troopCount:n,training:0,battleCount:0});
      verifyRoster(a.unit,a.roster);
      world.cities[world.cities.indexOf(city)]={...city,populationPersons:city.populationPersons!-n};
      emit(out.events,'material','privateRecruited',{characterId:l.id,cityId,persons:n,unitId});
      break;
    }
    case 'fort':
      if(!local||l.gold<20||l.fortId||s.lives.some(x=>x.fortId===cityId&&!x.deathEventId)) return 'fortUnavailable';
      cost=20;l.fortId=cityId;break;
    case 'occupy':
      if(!army||!fielded(l)||!funded(army.unit.troopCount)||!world.roads.some(r=>r.open&&r.cost===1&&
        ((r.from===l.cityId&&r.to===cityId)||(r.to===l.cityId&&r.from===cityId)))) return 'marchUnavailable';
      s.moves=[...s.moves,{characterId:l.id,cityId}];break;
    case 'found':
      if(!holding||holding.interimHolderId!==l.id||holding.contested||holding.retained===null||holding.retained>=weekIndex||
        holding.petition||!canFound(s,ctx,l,cityId)) return 'foundingUnavailable';
      s.holdings=s.holdings.with(s.holdings.indexOf(holding),{...holding,
        petition:{seatId:i.seatId,intentId:i.intentId,weekIndex,since:holding.since}});break;
    default:return 'outOfScope';
  }
  l.gold-=cost;
  if(cost) {
    out.delta={gold:-cost};
    emit(out.events,'material','privateSpent',{characterId:l.id,amount:cost,purpose:i.action});
  }
  emit(out.events,'authority','independentOrdered',{seatId:i.seatId,intentId:i.intentId,kind:i.action,targetId:cityId});
}
function arrive(s:LifeState,ctx:Context,events:Notice[],edit:EditLife) {
  if(!s.moves.length) return;
  // Snapshot before moving the first army. Two arrivals at an empty site both
  // have legal provenance; neither wins by priority or by receiving order.
  const admitted=s.moves.filter(m=>unowned(ctx.world,m.cityId)&&!garrison(ctx.world,m.cityId)&&
    !present(s,m.cityId).length&&!ctx.besiegedIds.includes(m.cityId)&&!s.holdings.some(h=>h.cityId===m.cityId));
  for(const m of s.moves) {
    const l=person(s,m.characterId)!;
    if(!admitted.includes(m)||!fielded(l)||!alive(l)||!freelance(ctx.world,l)) {
      emit(events,'authority','privateContact',{characterId:l.id,cityId:m.cityId});continue;
    }
    const moved=edit(l);
    moved.entryId=moved.cityId=m.cityId;
    moved.army={...l.army!,unit:{...l.army!.unit,cityId:m.cityId}};
    seatOf(ctx.world,l.id)!.cityId=m.cityId;
    emit(events,'authority','privateArrived',{characterId:l.id,cityId:m.cityId});
  }
  s.moves=[];
}
function supply(s:LifeState,ctx:Context,out:Result<LifeState>,edit:EditLife) {
  if(s.lastFed===ctx.weekIndex) return;
  s.lastFed=ctx.weekIndex;
  let total=0;
  for(const l of s.lives) if(l.army&&!l.deathEventId) {
    const bill=feed([l.army.unit],l.food,rates(ctx).grain);
    const fed=edit(l);
    fed.army={...l.army,hungry:bill.paid<bill.need};
    fed.food-=bill.paid;total+=bill.paid;
    emit(out.events,'material','privateFed',{characterId:l.id,...bill});
  }
  if(total) out.delta={food:-total};
}
function reconcile(s:LifeState,ctx:Context,events:Notice[],edit:EditLife) {
  const {world,weekIndex}=ctx;
  if(ctx.phase==='W5'&&s.lastAttrition!==weekIndex) {
    const rate=rates(ctx);s.lastAttrition=weekIndex;
    for(const l of s.lives) if(l.army?.hungry&&!l.deathEventId) {
      const a=l.army,bill=feed([a.unit],0,rate.grain);
      const after=attrition([a.unit],bill,ctx.besiegedIds.includes(a.unit.cityId),rate.desertion,rate.hunger)[0]!;
      edit(l).army={...a,roster:applyAttritionToRoster(a.unit,after,a.roster),unit:after};
    }
  }
  const next:Holding[]=[];
  for(const cityId of s.cityIds) {
    const prev=s.holdings.find(h=>h.cityId===cityId);
    const here=present(s,cityId).filter(l=>l.entryId===cityId&&freelance(world,l));
    const neutralCity=unowned(world,cityId);
    const contested=neutralCity&&here.length>0&&(here.length>1||garrison(world,cityId)||ctx.besiegedIds.includes(cityId)||
      ctx.events.some(e=>e.kind==='cityContested'&&e.ledger==='authority'&&(e.data as {cityId:string})?.cityId===cityId));
    const interimHolderId=neutralCity&&!contested&&here.length===1?here[0]!.id:null;
    if(!neutralCity) for(const l of here) edit(l).entryId=null;
    if((prev?.interimHolderId??null)===interimHolderId&&(prev?.contested??false)===contested) {
      if(prev) next.push(prev);continue;
    }
    if(prev?.petition) emit(events,'authority','petitionVoided',{...prev.petition,cityId});
    if(interimHolderId||contested) next.push({cityId,interimHolderId,contested,since:weekIndex,retained:null,petition:null});
    emit(events,'authority','interimControlChanged',{cityId,interimHolderId,weekIndex,contested});
  }
  s.holdings=next;
}
function settleHoldings(s:LifeState,ctx:Context,events:Notice[],edit:EditLife) {
  const {world,weekIndex}=ctx;
  reconcile(s,ctx,events,edit);
  for(const [index,row] of s.holdings.entries()) {
    if(!row.interimHolderId) continue;
    const h=s.holdings[index]={...row};
    const {cityId,petition}=h;
    const l=person(s,row.interimHolderId)!,seat=seatOf(world,l.id)!;
    h.petition=null;
    if(!petition||h.retained===null||petition.since!==h.since||petition.seatId!==seat.id||month(petition.weekIndex)!==month(weekIndex)||
      petition.weekIndex<=h.retained||!canFound(s,ctx,l,cityId)) {
      h.retained=weekIndex;
      if(petition) emit(events,'authority','petitionVoided',{cityId,...petition});
      continue;
    }
    const factionId=`@realm:${cityId}:${weekIndex}`;
    const city=world.cities.find(c=>c.id===cityId)!,control=world.controls.find(c=>c.cityId===cityId)!;
    const {unit,roster}=structuredClone(l.army!);
    verifyRoster(unit,roster);
    if(world.units.some(u=>u.id===unit.id)||world.cities.some(c=>c.ownerId===factionId)) throw Error('foundingConflict');
    control.legalOwnerId=control.administrationId=control.militaryControlId=city.ownerId=factionId;
    city.capitalId=cityId;
    unit.ownerId=factionId;world.units.push(unit);world.rosters.push(roster);
    const founder=edit(l);
    founder.army=null;founder.independent=false;founder.entryId=null;founder.foundedId=factionId;
    s.appointments.push({characterId:l.id,role:'ruler',cityId,factionId,weekIndex:weekIndex+1});
    emit(events,'material','privateTransferred',{characterId:l.id,unitId:unit.id,factionId,persons:unit.troopCount});
    emit(events,'authority','factionFounded',{characterId:l.id,cityId,factionId,weekIndex});
    emit(events,'authority','controlSettled',{...control});
  }
  s.holdings=s.holdings.filter(h=>unowned(world,h.cityId));
}
function issue(s:LifeState,ctx:Context,i:Action,out:Result<LifeState>,edit:EditLife):string|undefined {
  const {actor,world,weekIndex}=ctx,a=i.args;
  if(!actor||actor.id!==i.seatId||!world.seats.some(x=>x.id===actor.id&&x.characterId===actor.characterId&&x.factionId===actor.factionId)||
    i.domain!=='life'||i.weekIndex!==weekIndex||!Object.hasOwn(specs,i.action)||specs[i.action as keyof typeof specs].phase!==ctx.phase) return 'outOfScope';
  if(i.action==='resume') {
    const characterId=String(a.characterId);
    if(actor.characterId||!available(s,world,actor.id,characterId)||s.claims.some(c=>c.seatId===actor.id)) return 'unavailable';
    s.claims=[...s.claims,{seatId:actor.id,characterId}];return;
  }
  const l=person(s,actor.characterId);
  if(!l||!alive(l)) return 'outOfScope';
  switch(i.action) {
    case 'appointMinister':case 'dismissMinister':case 'appointGeneral': {
      if(!s.era)return 'outOfScope';
      const result=i.action==='appointGeneral'?appoint(generalPool(s.era),ctx,i):appointMinister(s.era,ctx,i,s);
      if(result.reject)return result.reject;
      s.era={...result.era,pool:s.era.pool};out.events.push(...result.events);return;
    }
    case 'mentor': {
      if(!s.era||!s.mentorship)return 'outOfScope';
      const result=mentor(s.mentorship,ctx,i,s.era);
      if(result.reject)return result.reject;
      s.mentorship=result.state;out.events.push(...result.events);return;
    }
    case 'origin': {
      const id=String(a.originId);
      if(!origins.includes(id)) return 'lifeEffectForbidden';
      if(l.originId&&l.originId!==id) return 'originLocked';
      openLife(edit(l),id,pathRules(ctx),out.events);return;
    }
    case 'interest': {
      const weights={honor:Number(a.honor),home:Number(a.home),gain:Number(a.gain)},requestId=String(a.requestId),monthId=month(weekIndex);
      if(Object.values(weights).some(v=>!Number.isSafeInteger(v)||v<0)||weights.honor+weights.home+weights.gain!==10) return 'invalidMotive';
      if(l.interests.some(x=>x.monthId===monthId&&x.requestId===requestId)) return 'requestLocked';
      const ranking=weighInterest(weights,alternatives);
      edit(l).interests=[...l.interests,{monthId,requestId,seatId:i.seatId,ranking}];
      emit(out.events,'information','interestRanked',{requestId,seatId:i.seatId,choiceIds:ranking.map(x=>x.choiceId),reasons:ranking});return;
    }
    case 'bequeath': {
      const heir=person(s,String(a.heirId));
      if(!heir||heir===l||!alive(heir)||!seatOf(world,heir.id)||a.relicId&&!l.relicIds.includes(String(a.relicId))||
        a.flagId&&(!l.flags.includes(String(a.flagId))||!pathRules(ctx).cards.some(c=>c.flag===a.flagId))) return 'unavailable';
      edit(l).bequest={heirId:heir.id,relicId:a.relicId?String(a.relicId):null,flagId:a.flagId?String(a.flagId):null};return;
    }
    case 'trialDeath':
      // Deliberately no target field, no rumour/campaign result as a substitute.
      if(s.era||a.confirm!==true||Object.keys(a).length!==1||i.batchId||actor.controller==='ai'||s.deaths.some(d=>d.characterId===l.id)) return 'outOfScope';
      s.deaths=[...s.deaths,{characterId:l.id,deathEventId:i.intentId}];return;
    case 'preset':edit(l).preset=[a.first,a.second,a.third].filter((v):v is string=>typeof v==='string');return;
    case 'choose': {
      if(i.batchId||weekIndex%12!==11) return 'invalidChoice';
      const offer=offerPaths(l,actor.id,ctx,out.events,pathRules(ctx),edit)?.offer;
      if(!offer||a.offerId!==undefined&&a.offerId!==offer.offerId) return 'invalidChoice';
      const card=offer.cards.find(c=>c.id===a.cardId);
      const earlier=ctx.orders.some(j=>j.kind==='choose'&&j.seatId===actor.id&&j.weekIndex===weekIndex&&priority(j,i)<0&&
        j.sequence<offer.deadline&&offer.cards.some(c=>c.id===j.cardId));
      if(earlier||!card||!lock(offer,{intentId:i.intentId,sequence:i.sequence,cardId:card.id,optionId:String(a.optionId??card.options[0])})) return 'invalidChoice';
      return;
    }
    default:return independent(s,edit(l),ctx,i,out);
  }
}
function apply(previous:LifeState,ctx:Context,i:Action|null):Result<LifeState> {
  const {s,edit}=draftLife(previous),events:Notice[]=[],out:Result<LifeState>={state:s,events};
  facts(s,ctx,edit);
  if(i) {
    const prior=previous.receipts.find(r=>r.seatId===i.seatId&&r.intentId===i.intentId);
    if(prior&&ctx.actor?.id===i.seatId) return prior.payload===canonical(i)?{state:previous,events:[]}: {state:previous,events:[],reject:'ID_CONFLICT'};
    const special=i.action==='career'||i.action==='household'||i.action==='story';
    if(special&&(!s.era||ctx.phase!=='W0'||ctx.actor?.id!==i.seatId||ctx.weekIndex!==i.weekIndex||i.domain!=='life'))
      return {state:previous,events:[],reject:'outOfScope'};
    const reject=i.action==='career'?careerStep(s,ctx,i,out):i.action==='household'?householdStep(s,ctx,i,out):
      i.action==='story'?bondsStep(s,ctx,i,out):issue(s,ctx,i,out,edit);
    if(reject) return {state:previous,events:[],reject};
    s.receipts=[...s.receipts,{seatId:i.seatId,intentId:i.intentId,payload:canonical(i)}];
    return out;
  }
  switch(ctx.phase) {
    case 'M0': {
      const rules=pathRules(ctx);
      for(const [index,l] of s.lives.entries()) {
        const seat=seatOf(ctx.world,l.id);
        if(!seat||l.deathEventId) continue;
        if(!l.originId) openLife(edit(l,index),seat.role==='minister'||seat.role==='governor'?'scribe':'watch',rules,events);
        if(l.independent&&seat.factionId===neutral) {
          seat.factionId=freeId(l);seat.weeklyActionLimit=Math.max(2,Math.min(4,seat.weeklyActionLimit));
        }
      }
      break;
    }
    case 'W0':changeSeats(s,ctx,events);break;
    case 'W1':arrive(s,ctx,events,edit);break;
    case 'W2':supply(s,ctx,out,edit);break;
    case 'W5':
      reconcile(s,ctx,events,edit);
      if(s.era&&s.mentorship){
        const result=mentor(s.mentorship,ctx,null,s.era);
        s.mentorship=result.state;events.push(...result.events);
      }
      break;
    case 'C1':
      if(s.lastClose!==ctx.weekIndex) {
        s.appointments=s.appointments.slice();s.observers=s.observers.slice();
        if(s.household)householdStep(s,ctx,null,out);
        settleDeaths(s,ctx,events,edit);settleHoldings(s,ctx,events,edit);s.lastClose=ctx.weekIndex;
      }
      break;
    case 'C5':closePaths(s,ctx,events,edit);break;
    case 'C6':
      goals(s,ctx,events,edit);
      if(s.era) s.era=nextEraMonth(s.era,ctx.weekIndex);
      break;
  }
  if(s.career)careerStep(s,ctx,null,out,initial);
  if(s.household&&ctx.phase==='C6')householdStep(s,ctx,null,out);
  if(s.bonds&&['W5','C1','C6'].includes(ctx.phase)){
    bondsStep(s,{...ctx,events:[...ctx.events,...events]},null,out);
  }
  return out;
}
// Closed offers are needed for the owner's journal, not for future decisions.
// Retain the original group through C6 (including room validation), then detach
// it at the first successful weekly seal of the next season. Replay rebuilds it.
export type PathArchive=Readonly<Record<string,readonly Offer[]>>;
export function archiveClosedPaths(previous:LifeState,archive:PathArchive,weekIndex:number){
  if(weekIndex<=12||weekIndex%12!==1)return {state:previous,archive};
  const current=season(weekIndex-1);
  const {s,edit}=draftLife(previous);
  let next:Record<string,readonly Offer[]>|undefined;
  for(const [index,row] of previous.lives.entries()){
    if(!row.offers.length)continue;
    const closed=row.offers.filter(o=>o.seasonId<current);
    if(!closed.length)continue;
    if(closed.some(o=>!o.settled||o.characterId!==row.id))throw Error('UNSETTLED_OFFER');
    next??={...archive};
    const key='@'+row.id;
    next[key]=[...archive[key]??[],...closed];
    edit(row,index).offers=row.offers.filter(o=>o.seasonId>=current);
  }
  return next?{state:s,archive:next}:{state:previous,archive};
}
export function lifeView(s:LifeState,seat:Seat,world:Frame,archive:PathArchive={}) {
  const current=world.seats.find(x=>x.id===seat.id&&x.characterId===seat.characterId&&x.factionId===seat.factionId);
  const view=journal(s,seat,world,archive,current);
  return s.era?{...structuredClone(view),era:eraView(s.era,current)}:view;
}
function journal(s:LifeState,seat:Seat,world:Frame,archive:PathArchive,current:Seat|undefined) {
  const publicView={world:s.world,biographies:s.lives.filter(l=>l.titles.length||l.deathEventId).map(l=>({characterId:l.id,
    titles:[...l.titles],archived:!!l.deathEventId}))};
  if(!current) return publicView;
  if(s.era&&current.role==='ruler'&&!current.characterId) return {...publicView,mode:'acting'};
  const l=person(s,current.characterId);
  if(!l||l.deathEventId) return {...publicView,mode:'observe',available:s.lives.filter(x=>available(s,world,seat.id,x.id)).map(x=>x.id)};
  if(l.suspended) return publicView;
  return {...publicView,mode:'active',characterId:l.id,originId:l.originId,flags:l.flags,relicIds:l.relicIds,titles:l.titles,ranks:l.ranks,
    titleBonusPermille:l.titleBonusPermille,clues:l.clues,preset:l.preset,goalId:l.goalId,achieved:l.achieved,
    ...(l.ambition?{ambition:{...l.ambition,rank:l.ranks[l.ambition.path],required:3}}:{}),
    faction:s.outcomes.find(x=>x.factionId===seat.factionId)??null,
    interests:l.interests.filter(x=>x.seatId===seat.id),
    offers:[...archive['@'+l.id]??[],...l.offers].filter(o=>o.characterId===l.id&&o.seatId===seat.id).map(o=>({offerId:o.offerId,deadline:o.deadline,
      cards:o.cards.map(c=>({id:c.id,path:c.path,requires:c.requires,options:c.options,cost:0})),
      choice:o.answer?{cardId:o.answer.cardId,optionId:o.answer.optionId}:null})),
    privateGold:l.gold,carriedFood:l.food,privateTroops:l.army?.unit.troopCount??0,fortId:l.fortId,
    interim:s.holdings.filter(h=>h.interimHolderId===l.id).map(h=>({cityId:h.cityId,since:h.since,retained:h.retained!==null,
      pending:h.petition?.seatId===seat.id}))};
}
export const life:Domain<LifeState>={
  id:'life',specs,phases:['M0','W0','W1','W2','W5','C1','C4','C5','C6'],init,apply,
  view:(s,seat,world)=>structuredClone(lifeView(s,seat,world)),
  totals:s=>s.lives.reduce((balance,l)=>{
    balance.gold+=l.gold;balance.food+=l.food;
    if(l.army) {
      verifyRoster(l.army.unit,l.army.roster);
      balance.people+=l.army.unit.deserted+l.army.roster.dead+l.army.roster.cohorts.reduce((n,c)=>n+c.troopCount,0);
    }
    return balance;
  },{food:0,gold:0,people:0}),
};
