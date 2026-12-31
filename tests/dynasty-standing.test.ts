import {expect,test} from 'bun:test';
import type {Briefing} from '../engine/core/briefing.ts';
import {Room} from '../engine/core/room.ts';
import type {Intent} from '../protocol/model.ts';
import {chronicle} from '../simulator/chronicle.ts';
import {digest} from '../simulator/cli.ts';
import {loadRuleset} from '../simulator/loader.ts';
import {desk,tacticsView} from '../simulator/dynasty/orders.ts';
import {report} from '../simulator/dynasty/report.ts';
import {standingOrders} from '../simulator/dynasty/standing.ts';

const rules=await loadRuleset('.','yellow',digest);
const yellow='f609',han='f132',julu='army.c6';
const {atlas,units}=chronicle(rules,[]);
const catalog={atlas,names:new Map(units.map(x=>[x.id,x.name])),gameplay:rules.gameplay!};
function start(seats=[yellow]){
  const room=Room.create(chronicle(rules,seats).script,rules,digest,0,{durationMs:1});
  room.tick(1); // Empty month commitments, then explicit W0 and W4 submissions.
  return room;
}
function offers(b:Briefing){
  const rows:{unit:string;name:string;hint:string;issue:(n:number)=>Intent}[]=[];
  standingOrders(b,({unit,name,hint},issue)=>rows.push({unit:unit!,name,hint,issue:sequence=>issue({
    seatId:b.view.seatId,weekIndex:b.view.weekIndex,sequence,intentId:`policy.${b.view.weekIndex}.${sequence}`,
  })}));
  return rows;
}
function submit(room:Room,orders:Intent[],seat=yellow){
  const {windowId}=room.current(seat).window!;
  room.receive(seat,{op:'submit',id:`lock.${windowId}`,windowId,orders},1);
}
function round(room:Room,policy?:string,manual?:string){
  const before=room.briefing(yellow),week=before.view.weekIndex;
  const w=room.current(yellow).window!;
  expect(w.phase).toBe('W0');
  const weekly=desk(before,catalog,w);
  const orders=week===0?weekly.compile([{id:weekly.choices.find(c=>c.unit===julu&&c.target==='c5'&&c.name.startsWith('攻城'))!.id}]):[];
  if(policy)orders.push(offers(before).find(c=>c.unit===julu&&c.name===policy)!.issue(orders.length));
  submit(room,orders);
  let commanded=false;
  while(room.current(yellow).window?.phase==='W4'){
    const window=room.current(yellow).window!,b=room.briefing(yellow);
    // W0 binds this week, but it is not a published template until W6.
    expect(b.view.domains.tactics).toEqual(before.view.domains.tactics);
    const battle=desk(b,catalog,window);
    const pick=manual&&battle.choices.find(c=>c.unit===julu&&c.name===manual);
    const hand=battle.compile(pick?[{id:pick.id}]:[]);
    if(pick)commanded=true;
    else expect(hand).toEqual([]);
    submit(room,hand);
  }
  expect(commanded).toBe(!!manual);
  const after=room.briefing(yellow);
  expect(after.view.weekIndex).toBe(week+1);
  const unit=report(after,catalog).units.find(u=>u.id===julu)!;
  const result=tacticsView(after).reports.find(r=>r.attackerUnitId===julu)!;
  return {unit,result,remaining:after.view.remaining};
}

test('BTL-002: 巨鹿攻中山，空手令沿用进攻方针与逐周手令战果相同，扣点不同',()=>{
  const standing=start(),manual=start();
  for(const week of [0,1]){
    const a=round(standing,week===0?'持续进攻':undefined),b=round(manual,undefined,'进攻');
    expect(a.result).toEqual(b.result);
    expect(a.result).toMatchObject({attackerLoss:27,defenderLoss:week===0?880:470});
    expect(a.unit.troops).toBe(b.unit.troops);
    expect([a.remaining,b.remaining]).toEqual(week===0?[6,6]:[8,7]);
    expect(a.unit.status).toContain('方针：持续进攻');
    expect(b.unit.status).not.toContain('持续进攻');
  }
});

test('BTL-002: 本轮手令优先，不改下轮方针；交战中可修改、停用并恢复默认',()=>{
  const room=start();
  const held=round(room,'持续进攻','坚守');
  expect(held.remaining).toBe(5);
  expect(held.result.defenderLoss).toBe(0);
  expect(held.unit.status).toBe('交战中 · 方针：持续进攻');
  const resumed=round(room);
  expect(resumed.remaining).toBe(8);
  expect(resumed.result.defenderLoss).toBeGreaterThan(0);
  const changed=round(room,'持续坚守');
  expect(changed.remaining).toBe(7);
  expect(changed.result.defenderLoss).toBe(0);
  expect(changed.unit.status).toContain('方针：持续坚守');
  const disabled=round(room,'恢复默认');
  expect(disabled.remaining).toBe(7);
  expect(disabled.result.defenderLoss).toBe(0);
  expect(disabled.unit.status).toBe('交战中');
  expect(room.briefing(yellow).view.domains.tactics).toMatchObject({mode:'manual',templates:[]});
});

test('VIEW-001 / ROLE-005: 双人席不读对方方针，超额和越权均不扣点',()=>{
  const room=start([yellow,han]);
  const own=offers(room.briefing(yellow)).filter(c=>c.name==='持续进攻');
  expect(offers(room.briefing(han)).some(c=>c.unit===julu)).toBeFalse();
  const orders=own.slice(0,5).map((c,i)=>c.issue(i));
  submit(room,orders);
  const forged=own.find(c=>c.unit===julu)!.issue(0);
  submit(room,[{...forged,seatId:han}],han);
  const a=room.briefing(yellow),b=room.briefing(han);
  expect([a.view.remaining,b.view.remaining]).toEqual([4,8]);
  expect(a.events).toContainEqual(expect.objectContaining({kind:'rejected',data:expect.objectContaining({id:orders[4]!.intentId})}));
  expect(b.events).toContainEqual(expect.objectContaining({kind:'rejected',data:{id:forged.intentId,reason:'NOT_AUTHORIZED'}}));
  expect(b.view.domains.tactics).toMatchObject({templates:[]});
  expect(JSON.stringify(report(b,catalog))).not.toContain('持续进攻');
  const full=offers(a);
  expect(full.filter(c=>c.name==='恢复默认')).toHaveLength(4);
  expect(full.every(c=>c.name!=='持续进攻'&&c.hint.includes('当前：持续进攻'))).toBeTrue();
  expect(offers({...a,view:{...a.view,domains:{}}})).toEqual([]);
});
