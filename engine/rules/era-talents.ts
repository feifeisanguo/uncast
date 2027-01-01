import type {Context,DomainInputs,TacticalLock,TacticalProfile} from '../../protocol/domain.ts';
import type {Roster} from '../../protocol/model.ts';
import type {EraWorks} from './era-works.ts';
import type {LifeState} from './life.ts';
import {activeHeadcount,gradeOf} from './formation.ts';
import {ministerEconomy} from './era-ministers.ts';

// A course conveys one additional word, even when the two tactics have the
// same name. A former teacher's current office is irrelevant to the graduate.
export function currentTalents(life:LifeState,id:string) {
  const {era,mentorship}=life;
  if(!era||!mentorship||!Object.hasOwn(mentorship.native,id)||
    !era.pool.some(p=>p.id===id&&p.entry<=era.year&&p.end>=era.year)||era.records.some(r=>r.personId===id)||
    life.lives.some(l=>l.id===id&&(l.deathEventId||l.suspended)))return;
  const learned=mentorship.trained[id];
  return new Set([mentorship.native[id]!.skill,...(learned?[learned.skill]:[])]);
}

// Internal economy capability. Neither person IDs nor the register cross the
// query boundary. The host checks the live seat, controls and pending transfers.
type Office=Pick<Context,'world'|'lockedIds'|'besiegedIds'|'weekIndex'>;
export type TalentInputs=DomainInputs & {eraTalents?:(office:Office)=>ReturnType<typeof localTalents>};
export function localTalents(life:LifeState,{world,lockedIds,besiegedIds,weekIndex}:Office,
  scope:(seat:Office['world']['seats'][number])=>{cities:Set<string>;units:Set<string>},
  truce:(faction:string,week:number)=>boolean) {
  const cities=new Map<string,Set<string>>(),drills=new Set<string>(),scholars=new Set<string>();
  const posts=new Map(life.era!.commanders.map(p=>[p.unitId,p.personId]));
  for(const seat of world.seats){
    if(seat.role!=='ruler'||!seat.characterId||seat.weeklyActionLimit<=0||seat.factionId==='neutral')continue;
    const ruler=currentTalents(life,seat.characterId);
    if(!ruler)continue;
    const grant=scope(seat);
    for(const cityId of grant.cities){
      if(besiegedIds.includes(cityId))continue;
      const skills=new Set(cityId===seat.cityId?ruler:[]);
      for(const u of world.units){
        if(u.cityId!==cityId||u.ownerId!==seat.factionId||!grant.units.has(u.id)||u.troopCount<=0||u.morale<=0)continue;
        const person=posts.get(u.id),roster=world.rosters.find(r=>r.unitId===u.id);
        if(!person||!roster||activeHeadcount(roster)!==u.troopCount)continue;
        const words=currentTalents(life,person);
        // Successful full-week service itself locks the trainee. Only the
        // corresponding paid receipt can use this separate eligibility set.
        if(words?.has('训练'))drills.add(u.id);
        if(words&&!lockedIds.includes(u.id))for(const word of words)skills.add(word);
      }
      if(skills.has('文化'))scholars.add(seat.factionId);
      if(!truce(seat.factionId,weekIndex)){
        skills.delete('交涉');skills.delete('弁舌');
      }
      cities.set(cityId,skills);
    }
  }
  return ministerEconomy(life.era!,world,{
    study:(faction:string)=>scholars.has(faction)?5:0,
    refund:(unitId:string,paid:number)=>drills.has(unitId)?Math.floor(paid/10):0,
    exposes:(cityId:string)=>cities.get(cityId)?.has('说破')===true,
    harvest:(cityId:string)=>{
      const s=cities.get(cityId);
      return {gold:(s?.has('商业')?24:0)+(s?.has('交涉')?16:0),grain:s?.has('农业')?32:0,
        security:s?.has('巡察')?2:0,morale:(s?.has('人德')?3:0)+(s?.has('弁舌')?4:0)};
    }
  },id=>cities.has(id),id=>truce(id,weekIndex));
}

// Only actual, locked field participants get a panel. This modifies the
// acting component's fit, not the power or cost printed on a technique.
export function fieldTalents(skills:ReadonlySet<string>,own:Roster,enemy:Roster,
  lock:TacticalLock & {assault?:boolean},continuing:boolean,works:EraWorks):Partial<TacticalProfile> {
  const n=activeHeadcount(own),other=activeHeadcount(enemy);
  if(!n||!other)return {};
  const attacking=own.unitId===lock.attackerUnitId;
  const first=attacking?'attacker':'defender',second=attacking?'defender':'attacker';
  const gear=(kind:'fleet'|'special')=>works.equipped.some(row=>row.unitId===own.unitId&&
    works.gear.some(g=>g.id===row.gearId&&g.kind===kind));
  const hits=[
    skills.has('坚守')&&!attacking,
    skills.has('连战')&&continuing,
    skills.has('神速')&&lock.order===first,
    skills.has('一骑')&&own.troopType==='cavalry',
    skills.has('威风')&&gradeOf(own)==='elite',
    skills.has('攻城')&&attacking&&lock.assault,
    skills.has('鬼谋')&&lock.order===second,
    skills.has('奋战')&&own.cohorts.some(c=>c.status==='wounded'&&c.troopCount>0),
    skills.has('豪杰')&&n<other,
    skills.has('水练')&&gear('fleet'),
    skills.has('兵器')&&gear('special'),
  ].filter(Boolean).length;
  return hits?{aptitude:Object.freeze({[own.troopType]:hits===1?'A':'S'})}:{};
}
