import type { Briefing } from '../../engine/core/briefing.ts';
import type { Front, Force, CityIntel } from '../../web/campaign.ts';
import { card, policies, tacticsView, warView, type Catalog } from './orders.ts';
import { standingView } from './standing.ts';

type Life={world:null|{status:'continuing'|'deadline'|'dominance';monthId:number;leaders:string[]};
  achieved:boolean|null; faction:null|{achieved:boolean}; titles:string[]};
export function finished(b:Briefing){
  const {world}=b.view.domains.life as Life;
  return !!world && world.status!=='continuing';
}
const troop={spear:'枪兵',cavalry:'骑兵',halberd:'戟兵',crossbow:'弩兵'};
const verdict:Record<string,string>={withdrawal:'撤离',mutualExit:'双方退场',attacker:'攻方胜',defender:'守方胜',stalemate:'僵局',resolved:'战斗结束',continues:'交战中'};
export function report(b:Briefing,c:Catalog){
  const faction=(id:string)=>c.atlas.factions.find(f=>f.id===id)?.name??'未知势力';
  const name=(id:string)=>c.atlas.cities.find(a=>a.id===id)?.name??'异地';
  const force=(id:string)=>c.names.get(id)??'守军';
  const life=b.view.domains.life as Life,war=warView(b),tactics=tacticsView(b);
  const economy=b.view.domains.economy as {policies:{cityId:string;policy:keyof typeof policies}[]};
  const cities:CityIntel[]=c.atlas.cities.map(base=>{
    const {owner,military,administration}=b.controls.find(a=>a.cityId===base.id)!;
    const city:CityIntel={...base,owner,military,administration};
    const v=b.view.cities.find(a=>a.id===base.id);
    if(v){
      const {grain,gold,agriculture,commerce,shortage,cityDefense,citySecurity,cityMorale,populationPersons}=v;
      if(cityDefense===undefined||populationPersons===undefined)throw Error('MISSING_CITY_FIELDS');
      const p=economy.policies.find(x=>x.cityId===v.id);
      city.details={grain,gold,population:populationPersons,morale:cityMorale,defense:cityDefense,shortage,agriculture,commerce,security:citySecurity,policy:p?policies[p.policy]:'尚未下达'};
    }
    return city;
  });
  const standing=standingView(b);
  const units:Force[]=b.units.map(({unit:u,active,assault,dead,wounded,type})=>{
    const trip=war.transits.find(x=>x.unitId===u.id),siege=war.fronts.find(x=>x.unitId===u.id);
    const duty=assault?`攻${name(assault.cityId)} · 破门巷战 ${assault.round} 轮`:active?'交战中':trip?`行军至${name(trip.toCityId)}`:
      siege?`围困${name(siege.cityId)}`:u.troopCount?'驻防':'离队';
    const status=standing?.templates.has(u.id)?`${duty} · 方针：${standing.label(u.id)}`:duty;
    return {id:u.id,city:u.cityId,name:force(u.id),troops:u.troopCount,morale:u.morale,type:troop[type],wounded,routed:u.routed,dead,status};
  });
  const reports:Front['reports']=[];
  const note=(week:number,category:string,text:string)=>reports.push({week,category,text});
  for(const item of b.events){
    const {kind,data:d,weekIndex:w}=item as {kind:string;weekIndex:number;data:Record<string,unknown>};
    const city=name(String(d.cityId)),u=force(String(d.unitId));
    switch(kind){
      case 'controlSettled':note(w,'天下',`${city}归属${faction(String(d.legalOwnerId))}，已封账。`);break;
      case 'battleRound':case 'battleResolved':note(w,'战报',`${u}第 ${d.round} 轮损失 ${d.loss}，阵亡 ${d.dead}，负伤 ${d.wounded}。`);break;
      case 'unitExited':note(w,'战报',`${u}退场，溃走 ${d.routed}，被俘 ${d.captured}。`);break;
      case 'assaultRound':note(w,'战报',`${city}第 ${d.round} 轮，城门耐久 ${d.gate}。`);break;
      case 'fed':if(Number(d.paid)<Number(d.need))note(w,'后勤',`${city}欠粮：应付 ${d.need}，实领 ${d.paid}。`);break;
      case 'dispatched':case 'delivered':note(w,'后勤',`${name(String(d.fromCityId))} → ${name(String(d.toCityId))}，${kind==='dispatched'?'发运':'送达'} ${d.amount} 粮。`);break;
      case 'mustered':note(w,'军务',`${u}补入 ${d.amount??d.persons} 人。`);break;
      case 'musterReleased':note(w,'军务',`${u}征募未执行，预留释放。`);break;
      case 'trained':case 'rested':note(w,'军务',`${u}${kind==='trained'?'训练':'休整'}完成，耗 ${d.paid} 金。`);break;
      case 'careStarted':case 'rejoined':note(w,'军务',`${u}${kind==='careStarted'?'开始照护':'有兵员归队'}。`);break;
      case 'marchOrdered':note(w,'军务',`${u}已奉令开拔。`);break;
      case 'pathChosen':note(w,'命途',`选择「${card(c,String(d.cardId))}」，进阶 ${d.pathRank}。`);break;
      case 'rejected':note(w,'军令',`有命令未通过复核，请检查权限、冲突与余额。`);break;
    }
  }
  for(const t of tactics.reports)note(t.weekIndex,'战报',`${force(t.attackerUnitId)} 对 ${force(t.targetUnitId)} · 第 ${t.round} 轮 · ${verdict[t.result]??'交战'}，双方损失 ${t.attackerLoss} / ${t.defenderLoss}。`);
  for(const a of (b.view.court as {agreements:{a:string;b:string;monthIndex:number}[]}).agreements)
    note(a.monthIndex*4,'外交',`${faction(a.a)}与${faction(a.b)}本月停战。`);
  const owned=cities.filter(x=>x.owner===b.view.seatId).length;
  const world=life.world;
  const objective=`法理 ${owned}/${cities.length} 城 · 连续两月占六成即胜，否则第 36 月按城数定局。${life.titles.length?'称号：'+life.titles.join('、'):''}`;
  const outcome=world&&finished(b)?`${world.status==='dominance'?'天下归一':'三年期满'} · ${world.leaders.length?world.leaders.map(faction).join('、')+'领先':'无胜者'}。本势力目标${life.faction?.achieved?'达成':'未达成'}，个人志愿${life.achieved?'达成':'未达成'}。`:'';
  return {cities,units,objective,outcome,reports:reports.reverse().sort((a,b)=>b.week-a.week).slice(0,80)};
}
