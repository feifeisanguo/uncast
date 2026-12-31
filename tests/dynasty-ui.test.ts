import { expect, test } from 'bun:test';
import { nextTick } from 'vue';
import type { CampaignRequest, CampaignResponse, Choice, Front, Gazette, Table } from '../web/campaign.ts';
import { useCampaign } from '../web/campaign/useCampaign.ts';
import { useSelection } from '../web/campaign/selection.ts';
import { clockLabel, conflict, dateLabel, describe, reportsFor, supply } from '../web/campaign/orders.ts';
import { camera, zoomAt } from '../web/campaign/camera.ts';

const code = 'ABCDEF0123456789'.repeat(2);
const cities = ['巨鹿','邺'].map((name,i) => ({ name, region:'冀州', id:'c'+i, x:i*1200, y:i*800, owner:'a', administration:'a', military:'b' }));
const atlas: Gazette = { title:'六十城', year:184, month:2, cities, roads:[['c0','c1']],
  factions:['a','b'].map(id => ({id, name:id, leader:id, capital:'c0', color:'#aaa', brief:''})) };
const unit = { id:'u', city:'c0', name:'前军', type:'步', troops:100, morale:50, wounded:0, routed:0, dead:0, status:'驻' };
const march:Choice = { id:'march', group:'出征', city:'c0', unit:'u', target:'c1', name:'攻城', hint:'' };
const grain:Choice = { id:'grain', group:'调运', city:'c0', target:'c1', name:'运粮', hint:'', min:2, max:20, step:2, amount:4 };
const base: Front = { week:0, seq:1, window:'w', phase:'week', locked:false, seconds:0, limit:3, prompt:'请下令', cities, units:[unit],
  choices:[march,grain,{ ...march, id:'rest', group:'军务', name:'休整' }], reports:[], objective:'守城', outcome:'' };
function response(patch:Partial<Front> = {}, room:Partial<Table> = {}):CampaignResponse {
  return { table:{ code, host:true, seat:'a', multiplayer:false, players:[{seat:'a',name:'主公'}], atlas, game:{...base,...patch}, ...room } };
}
function desk(...queue:(CampaignResponse | Error | Promise<CampaignResponse>)[]) {
  const calls:CampaignRequest[]=[];
  const ui=useCampaign(async body => {
    calls.push(body);
    const reply=queue.shift();
    if (!reply || reply instanceof Error) throw reply;
    return reply;
  });
  return { ...ui, calls };
}
const view = { op:'view' } as const;
const fresh = {error:'无席位'};

test('无凭据只查目录；单机 create 直接进入，不额外 start；限制昵称', async () => {
  const blocked = { ...atlas.factions[0]!, id:'observer', playable:false };
  const d=desk(fresh,{atlas:{...atlas,factions:[...atlas.factions,blocked]}},response());
  await d.restore();
  await d.enter('solo','a','  ');
  await d.enter('solo','a','长'.repeat(21));
  await d.enter('solo','unknown','玩家');
  await d.enter('solo','observer','玩家');
  await d.enter('host','observer','玩家');
  await Promise.all([d.enter('solo','a',' 主公 '),d.enter('solo','a','主公')]);
  await d.start();
  expect(d.calls).toEqual([view,{op:'catalog'},{op:'create',multiplayer:false,seat:'a',name:'主公'}]);
  expect(d.game.value?.window).toBe('w');
});

test('联机 peek 只回席位，保留完整 32 位码，禁止已占、未查或更换房码后加入', async () => {
  const d=desk(fresh,{atlas},{seats:['b']},response({}, {game:null,host:false,multiplayer:true}),response());
  await d.restore();
  await d.enter('join','a','甲',code);
  await d.peek(' '+code+' ');
  await d.enter('join','b','甲',code);
  await d.enter('join','a','甲','1'.repeat(32));
  await d.enter('join','a','甲',code);
  await d.start();
  expect(d.game.value).toBeNull();
  await d.refresh(true);
  expect(d.calls).toEqual([view,{op:'catalog'},{op:'peek',code},{op:'join',code,seat:'a',name:'甲'},view]);
  expect(d.game.value?.phase).toBe('week');
});

test('仅等待中的房主可开始一次；恢复原局不创建新房', async () => {
  const d=desk(fresh,{atlas},response({}, {game:null,multiplayer:true}),response());
  await d.restore();
  await d.enter('host','a','乙');
  await Promise.all([d.start(),d.start()]);
  expect(d.calls.slice(2)).toEqual([{op:'create',seat:'a',name:'乙',multiplayer:true},{op:'start'}]);
  const back=desk(response());
  await back.restore();
  expect(back.calls).toEqual([view]);
});

test('UI-MAP-010：选城选军与目标仅预览，起讫可读，换窗清选区',async () => {
  const d=desk(response(),response({seconds:10}),response({window:'b',phase:'battle'}));
  await d.restore();
  const s=useSelection(()=>d.game.value!,'a');
  s.selectCity('c0'); s.selectUnit('u'); s.selectCity('c1');
  expect(s.city.value?.id).toBe('c0');
  expect(s.target.value).toBe('c1');
  expect(s.visible.value).toEqual([march]);
  expect(describe(base,march)).toContain('巨鹿 → 邺');
  expect(d.draft.value).toEqual([]);
  expect(d.calls).toEqual([view]);
  await d.refresh(true); await nextTick();
  expect(s.target.value).toBe('c1');
  await d.refresh(true); await nextTick();
  expect(s.target.value).toBe('');
  expect(s.tab.value).toBe('军令');
});

test('INTENT-001：同单位互斥、金额范围步长与限额；同窗保留，换窗清单，旧确认无效',async () => {
  const d=desk(response({limit:2}),response({seconds:19,limit:2}),response({window:'next'}));
  await d.restore();
  for(const n of [0,3,22,2.5,NaN]) d.add('grain',n);
  d.add('ghost'); d.add('march',4);
  expect(d.draft.value).toEqual([]);
  d.add('march'); d.add('rest'); d.add('grain',6); d.add('grain',8);
  await d.refresh(true);
  expect(d.draft.value).toEqual([{id:'march'},{id:'grain',amount:6}]);
  d.remove('march'); d.add('rest');
  expect(d.draft.value[1]).toEqual({id:'rest'});
  await d.refresh(true);
  expect(d.draft.value).toEqual([]);
  await d.lock('w');
  expect(d.calls).toEqual([view,view,view]);
});

test('月令同城内政互斥，不误伤跨城内政或同城调运',async () => {
  const policy:Choice={id:'farm',name:'农',city:'c0',group:'内政',hint:''};
  const market={...policy,id:'market',name:'商'};
  const d=desk(response({phase:'month',choices:[policy,market,{...policy,id:'next',city:'c1'},grain]}));
  await d.restore(); d.add('farm');
  expect(conflict(d.game.value!,d.draft.value,market)).toContain('该城已有内政令');
  d.add('market'); d.add('next'); d.add('grain');
  expect(d.draft.value).toEqual([{id:'farm'},{id:'next'},{id:'grain',amount:4}]);
});

test('UI-CMD-008：锁令丢回执先查证，不自动补单，拒绝连点与迟到轮询',async () => {
  const slow=Promise.withResolvers<CampaignResponse>();
  const d=desk(response(),slow.promise,Error('lost'),Error('offline'),response({locked:true}));
  await d.restore(); d.add('grain',8);
  const reading=d.refresh(true);
  await Promise.all([d.lock('w'),d.lock('w')]);
  expect(d.error.value).toContain('不会自动重发');
  slow.resolve(response()); await reading;
  await d.lock('w'); d.remove('grain');
  expect(d.draft.value).toEqual([{id:'grain',amount:8}]);
  await d.refresh(true); await d.lock('w');
  await d.refresh(true); await d.lock('w');
  expect(d.editable.value).toBeFalse();
  expect(d.calls).toEqual([view,view,{op:'lock',window:'w',orders:[{id:'grain',amount:8}]},view,view]);
});

test('查证仍为原窗保留草稿，失权或切席清除；拒绝后不自动重发',async () => {
  const d=desk(response(),Error('lost'),response(),{error:'拒绝'},response({choices:[grain]}),response({}, {seat:'b'}));
  await d.restore(); d.add('march'); await d.lock('w'); await d.refresh(true);
  expect(d.draft.value).toEqual([{id:'march'}]);
  await d.lock('w'); expect(d.error.value).toBe('拒绝');
  await d.refresh(true); expect(d.draft.value).toEqual([]);
  d.add('grain'); await d.refresh(true); expect(d.draft.value).toEqual([]);
  expect(d.calls.map(c=>c.op)).toEqual(['view','lock','view','lock','view','view']);
});

test('战术同队互斥；UI-BTL-009：空方窗不合成命令，月令和周令也能空过', async () => {
  for (const phase of ['battle','week','month'] as const) {
    const d=desk(response({phase,choices:[{...march,group:'战术'},{...march,id:'hold',group:'战术'}]}),response({locked:true}));
    await d.restore(); d.add('march'); d.add('hold');
    expect(d.draft.value).toEqual([{id:'march'}]);
    d.remove('march'); await d.lock('w');
    expect(d.calls).toEqual([view,{op:'lock',window:'w',orders:[]}]);
  }
});

test('命途恰选一；等待、暂停、终局与锁定均不可写',async () => {
  const d=desk(response({phase:'choice',choices:['a','b'].map(id=>({id,group:'命途',name:id,hint:''}))}),response({locked:true}));
  await d.restore(); await d.lock('w'); d.add('b'); d.add('a'); await d.lock('w');
  expect(d.calls).toEqual([view,{op:'lock',window:'w',orders:[{id:'b'}]}]);
  for (const phase of ['waiting','paused','end'] as const) {
    const frozen=desk(response({phase})); await frozen.restore(); frozen.add('march'); await frozen.lock('w');
    expect(frozen.calls).toEqual([view]);
  }
});

test('UI-MAP-008：空库不等于欠付；时间按剧本首月零周，倒计时不产生锁令', async () => {
  const details={grain:0,shortage:false,gold:0,population:0,morale:0,defense:0,agriculture:0,commerce:0,security:0,policy:''};
  expect(supply(details).title).toBe('空仓');
  expect(supply({...details,grain:2,shortage:true}).title).toBe('欠付');
  expect(supply(undefined).title).toBe('未获情报');
  expect(dateLabel(atlas,0)).toBe('184 年 2 月 · 第 1 周');
  expect(dateLabel(atlas,44)).toBe('185 年 1 月 · 第 1 周');
  expect(clockLabel(0,false)).toBe('不限时');
  expect(clockLabel(0,true)).toBe('00:00');
  expect(clockLabel(62,true)).toBe('01:02');
  const d=desk(response({seconds:5},{multiplayer:true}));
  await d.restore(); d.tick(Date.now()+6000);
  expect(d.seconds.value).toBe(0); expect(d.calls).toEqual([view]);
});

test('相机缩放锚点、边界与重置；战报按分类与文字取交集',()=>{
  expect(zoomAt(camera(),2,400,200)).toEqual({x:500,y:300,zoom:2});
  expect(camera(-100,1200,9)).toEqual({x:100,y:800-400/6,zoom:6});
  expect(zoomAt(camera(1100,600,5),0.1)).toEqual(camera());
  const reports=[{week:0,category:'军情',text:'巨鹿守军'},{week:1,category:'城情',text:'巨鹿粮仓'},{week:2,category:'军情',text:'邺守军'}];
  expect(reportsFor({...base,reports},'军情','巨鹿')).toEqual([reports[0]!]);
});
