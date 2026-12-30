import {expect,test} from 'bun:test';
import type {Intent,Script} from '../protocol/model.ts';
import {canonical} from '../engine/core/canonical.ts';
import {advanceBy,createWorld,enqueue,enqueueC5,restore,save} from '../engine/core/kernel.ts';
import {Room} from '../engine/core/room.ts';
import type {LifeState} from '../engine/rules/life.ts';
import {digest} from '../simulator/cli.ts';
import {loadRuleset} from '../simulator/loader.ts';

const seatId='commander',characterId='actor.commander',offerId='path.0.actor.commander';
const header={seatId,weekIndex:11,intentId:'answer',sequence:0};
for(const [scenario,preset,alternative] of [['court','standard','b'],['almanac','weather','d']] as const){
  const choice=(cardId:string):Intent=>scenario==='court'?{...header,kind:'choose',cardId}:
    {...header,kind:'act',domain:'life',action:'choose',args:{offerId,cardId,optionId:'advance'}};

  test(`CLOCK-001 ${scenario}/${preset}: offline and post-W6 replies have the same weekly seal, distinct C6 effects`,async()=>{
    const rules=await loadRuleset('.',preset,digest),script:Script=await Bun.file(`scenarios/${scenario}.json`).json();
    script.intents=script.intents.filter(i=>i.kind!=='choose');
    const start=advanceBy(createWorld(script,rules,digest),104,digest); // W0.11
    const head=advanceBy(start,7,digest),week=head.commits.at(-1)!;
    expect(week).toMatchObject({kind:'week',period:11,inputHash:digest(canonical({intents:[],facts:[]}))});
    const run=(cardId:string)=>{
      const reply=choice(cardId);
      const frozen=advanceBy(createWorld({...script,intents:[reply,...script.intents]},rules,digest),111,digest);
      expect(frozen.state).toEqual(head.state);
      const last=frozen.commits.at(-1)!;
      expect(last.events).toEqual(week.events);expect(last.inputHash).toBe(week.inputHash);expect(last.hash).toBe(week.hash);
      const collected=enqueueC5(head,[reply,reply],digest);
      expect(collected.commits).toBe(head.commits);expect(collected.state).toBe(head.state);
      const branch=advanceBy(collected,5,digest);
      expect(branch.commits).toBe(head.commits);expect(branch.state).toBe(head.state);
      const result=advanceBy(branch,1,digest),month=result.commits.at(-1)!;
      expect(month).toMatchObject({kind:'month',prevHash:week.hash,inputHash:digest(canonical([reply])),
        weekRefs:head.commits.slice(-4).map(w=>w.hash)});
      expect(month.events.filter(e=>e.kind==='pathChosen'&&(e.data as {offerId:string}).offerId===offerId))
        .toMatchObject([{data:{cardId,seatId,characterId}}]);
      if(scenario==='court')expect(result.state.court.paths.find(p=>p.seatId===seatId)?.cardId).toBe(cardId);
      else expect((result.state.domains.life as LifeState).lives.find(l=>l.id===characterId)?.ranks)
        .toMatchObject(cardId==='a'?{martial:1,trade:0}:{martial:0,trade:1});
      expect(restore(save(result,digest),rules,digest).commits).toEqual(result.commits);
      return month;
    };
    const a=run('a'),b=run(alternative);
    expect(a.inputHash).not.toBe(b.inputHash);expect(a.stateHash).not.toBe(b.stateHash);expect(a.hash).not.toBe(b.hash);
    expect(head.script.intents).toEqual(start.script.intents);
  });

  test(`INTENT-001 ${scenario}: neither collector can rewrite the other window`,async()=>{
    const rules=await loadRuleset('.',preset,digest),script:Script=await Bun.file(`scenarios/${scenario}.json`).json();
    script.intents=[];
    const start=advanceBy(createWorld(script,rules,digest),104,digest),head=advanceBy(start,7,digest);
    const order:Intent={...header,kind:'hold',unitId:'garrison',intentId:'week'},reply=choice('a');
    expect(()=>enqueue(start,[reply],digest)).toThrow('WINDOW_CLOSED');
    expect(()=>enqueueC5(start,[reply],digest)).toThrow('WINDOW_CLOSED');
    expect(()=>enqueue(head,[order],digest)).toThrow('WINDOW_CLOSED');
    expect(()=>enqueueC5(head,[reply,order],digest)).toThrow('WINDOW_CLOSED');
    expect(()=>enqueueC5(head,[{...reply,weekIndex:12}],digest)).toThrow('WINDOW_CLOSED');
    if(reply.kind==='act')expect(()=>enqueueC5(head,[{...reply,batchId:'batch'}],digest)).toThrow('invalidChoice');
    const collected=enqueueC5(head,[reply],digest);
    expect(()=>enqueueC5(collected,[choice(alternative)],digest)).toThrow('ID_CONFLICT');
    expect(()=>enqueueC5(collected,[{...choice(alternative),intentId:'second'}],digest)).toThrow('invalidChoice');
    for(const steps of [1,5,6])expect(()=>enqueueC5(advanceBy(collected,steps,digest),[reply],digest)).toThrow('WINDOW_CLOSED');
    expect(collected.script.intents).toEqual([reply]);expect(head.script.intents).toEqual([]);
  });

  test(`NET-001 ${scenario}: fork the same private offer, publish the answer only at C6`,async()=>{
    const rules=await loadRuleset('.',preset,digest),script:Script=await Bun.file(`scenarios/${scenario}.json`).json();
    script.intents=[];
    const room=Room.create(script,rules,digest,0,{durationMs:10});
    for(let n=0;n<15;n++)room.tick(room.deadline!); // Three M2 deadlines, twelve W0 deadlines.
    const open=room.close();
    expect(open.journal.window.windowId).toBe('C5.11');expect(open.world.commits).toHaveLength(14);
    expect(open.world.state.weekIndex).toBe(12);expect(open.world.steps).toBe(111);
    const run=(cardId:string)=>{
      const branch=Room.restore(open,rules,digest),now=branch.deadline!-1;
      const packet={op:'answer',windowId:'C5.11',offerId,id:header.intentId,order:choice(cardId)};
      expect(branch.receive(seatId,packet,now)).toMatchObject({status:'locked'});
      expect(branch.checkpoint().world).toEqual(open.world);
      const retry=Room.restore(branch.close(),rules,digest);
      expect(retry.receive(seatId,packet,now)).toMatchObject({status:'locked'});
      retry.tick(retry.deadline!);
      const end=retry.close();expect(end.world.commits).toHaveLength(15);
      expect(end.world.commits.slice(0,14)).toEqual([...open.world.commits]);
      expect(end.world.script.intents).toEqual([packet.order]);expect(end.journal.pending).toEqual([]);
      const month=end.world.commits[14]!;
      expect(month.events.find(e=>e.kind==='pathChosen'&&(e.data as {seatId:string}).seatId===seatId)?.data).toMatchObject({cardId});
      expect(Room.restore(end,rules,digest).checkpoint()).toEqual(end);
      return month;
    };
    const a=run('a'),b=run(alternative);
    expect(a.prevHash).toBe(b.prevHash);expect(a.inputHash).not.toBe(b.inputHash);expect(a.stateHash).not.toBe(b.stateHash);
  });
}
