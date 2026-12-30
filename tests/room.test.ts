import {beforeAll,expect,test} from 'bun:test';
import {readFileSync} from 'node:fs';
import type {Script} from '../protocol/model.ts';
import type {CompiledRuleset} from '../protocol/plugin.ts';
import {Room,monthCommitment} from '../engine/core/room.ts';
import {digest} from '../simulator/cli.ts';
import {roomHandler} from '../simulator/room.ts';
import {loadRuleset} from '../simulator/loader.ts';
import {canonical} from '../engine/core/canonical.ts';
let rules:CompiledRuleset;
beforeAll(async()=>{rules=await loadRuleset('.','standard',digest);});
function source():Script{
  const d:Script=JSON.parse(readFileSync('scenarios/court.json','utf8'));d.intents=[];d.facts=[];d.domains=['tactics'];return d;
}
const north='commander',south='observer';
const ask={op:'view',after:0};
function query(room:Room,seatId:string,now:number){const v=room.receive(seatId,ask,now);if(!('view'in v))throw Error('missing view');return v;}

test('NET-001: commit and reveal preserve a single authorized choice and retry receipt',()=>{
  const room=Room.create(source(),rules,digest,0,{durationMs:10});
  for(const id of room.seatIds){
    const prefix='salt'.repeat(6);
    const hash=monthCommitment('court',0,id,prefix,[],digest);
    const msg={id:'one',op:'commit',windowId:'M2.0',hash};
    const locked=room.receive(id,msg,1);expect(locked).toMatchObject({status:'locked'});
    expect(room.receive(id,msg,1)).toEqual(locked);
  }
  expect(query(room,north,1).window?.phase).toBe('M3');
  for(const id of room.seatIds){
    const msg={id:'two',op:'reveal',windowId:'M3.0',nonce:(id===north?'salt':'else').repeat(6),orders:[]};
    expect(room.receive(id,msg,2)).toMatchObject({status:id===north?'locked':'ignored'});
  }
  expect(query(room,north,2).window?.phase).toBe('W0');
  room.tick(12);expect(query(room,north,12).seq).toBe(1);
  expect(room.close().journal.pending).toEqual([]);
});

test('side waves use the same authority; one disconnect grace and no early commitment',()=>{
  const room=Room.create(source(),rules,digest,0,{durationMs:10});room.tick(10);
  const attack={kind:'attack',seatId:north,weekIndex:0,sequence:0,intentId:'sortie',attackerUnitId:'garrison',targetUnitId:'raiders'};
  room.receive(north,{op:'submit',windowId:'W0.0',id:'north',orders:[attack]},11);
  room.receive(south,{op:'submit',windowId:'W0.0',id:'south',orders:[]},11);
  expect(query(room,north,11).window?.windowId).toBe('W4.0.1');
  for(const [i,op] of ['disconnect','return','disconnect'].entries())room.receive(north,{op,id:'disc'+i,windowId:'W4.0.1'},12);
  expect(room.deadline).toBe(60021);room.tick(60021);
  expect(query(room,south,60021).window?.windowId).toBe('W4.0.2');
  expect(room.checkpoint().world.commits).toHaveLength(0);
  room.tick(60031);const end=room.close();expect(end.world.commits).toHaveLength(1);
  expect(end.journal.facts.filter(e=>e.kind==='grace')).toHaveLength(1);
  expect(end.world.commits[0]!.events.filter(e=>e.kind==='battleResolved')).toHaveLength(1);
});

test('SAVE-001: publishing failure freezes, checkpoint retry seals once, same deadline beats a late answer',()=>{
  const room=Room.create(source(),rules,digest,0,{durationMs:10},()=>{throw Error('disk');});
  room.tick(10);room.tick(20);expect(room.paused).toBeTrue();
  const stopped=room.close();expect(stopped.world.commits).toHaveLength(0);
  const resumed=Room.restore(stopped,rules,digest);expect(resumed.checkpoint().world.commits).toHaveLength(1);
  for(let i=0;i<20&&resumed.checkpoint().journal.window.phase!=='C5';i++)resumed.tick(resumed.deadline!);
  const late=resumed.deadline!;
  expect(resumed.receive(north,{op:'answer',windowId:'C5.11',id:'pick',offerId:'path.0.actor.commander',order:{kind:'choose',seatId:north,intentId:'pick',sequence:0,weekIndex:11,cardId:'a'}},late)).toMatchObject({status:'invalidChoice'});
  const end=resumed.close();expect(end.world.commits).toHaveLength(15);
  expect(end.world.state.court.paths.map(p=>p.cardId)).toEqual(['c','c']);
  expect(()=>Room.restore({...end,checksum:'bad'},rules,digest)).toThrow('ROOM_ARCHIVE_MISMATCH');
});

test('loopback: two authorized seats receive only their own projected views; import never starts listening',async()=>{
  const room=Room.create(source(),rules,digest,0);
  const bindings=Object.fromEntries(room.seatIds.map(id=>[id,crypto.randomUUID()]));
  const handle=roomHandler(room,bindings,()=>1);
  const server=Bun.serve({hostname:'127.0.0.1',port:0,development:false,fetch:(req,s)=>handle(req,s.port!)});
  try{
    for(const id of room.seatIds){
      const response=await fetch(`http://127.0.0.1:${server.port}/room`,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+bindings[id]},body:JSON.stringify(ask)});
      expect(response.status).toBe(200);const data=await response.json() as {view:{seatId:string;units:{id:string}[]}};
      expect(data.view.seatId).toBe(id);expect(data.view.units.map(u=>u.id)).toEqual([id===north?'garrison':'raiders']);
      expect(canonical(data)).not.toContain('genesisHash');
    }
  }finally{await server.stop(true);room.close();}
});
