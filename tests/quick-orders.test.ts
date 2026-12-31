import { expect, test } from 'bun:test';
import type { CampaignRequest, Choice, Front, Table } from '../web/campaign.ts';
import { quickAmounts, validAmount } from '../web/campaign/orders.ts';
import { useCampaign } from '../web/campaign/useCampaign.ts';

const rest:Choice = { id:'rest', group:'军务', city:'a', unit:'u', name:'休整', hint:'' };
const train = { ...rest, id:'train', name:'训练' };
const grain:Choice = { id:'grain', group:'调运', city:'a', target:'b', name:'运粮', hint:'', min:2, max:13, step:2, amount:6 };
const farm:Choice = { id:'farm', group:'内政', city:'a', name:'发展', hint:'' };
const base:Front = { week:0, seq:1, window:'w', phase:'week', locked:false, seconds:0, limit:2,
  prompt:'', objective:'', outcome:'', cities:[], units:[], reports:[], choices:[rest,train,grain,{ ...rest, id:'other', unit:'v' }] };
async function desk(patch:Partial<Front> = {}, multiplayer=false, rejection='') {
  const calls:CampaignRequest[] = [];
  const table:Table = { code:'room', seat:'s', host:true, multiplayer, players:[], game:{...base,...patch},
    atlas:{ title:'', year:184, month:2, cities:[], roads:[], factions:[{id:'s',name:'',leader:'',capital:'',color:'',brief:''}] } };
  const ui = useCampaign(async body => {
    calls.push(body);
    if (body.op === 'lock' && rejection) return {error:rejection};
    return { table:{...table, game:body.op === 'lock' ? {...table.game!,locked:true} : table.game} };
  });
  await ui.restore();
  return { ...ui, calls, async update(changes:Partial<Front>) {
    table.game = {...table.game!,...changes};
    await ui.refresh(true);
  } };
}

test('UI-CMD-001：满额仍能原位换军务、撤销，旧 add 不替换，操作不送交', async () => {
  const d = await desk();
  d.choose('rest'); d.choose('grain'); d.choose('other'); d.add('train');
  expect(d.draft.value).toEqual([{id:'rest'},{id:'grain',amount:6}]);
  d.choose('train',1); d.choose('unknown');
  expect(d.draft.value[0]).toEqual({id:'rest'});
  d.choose('train');
  expect(d.draft.value).toEqual([{id:'train'},{id:'grain',amount:6}]);
  d.choose('train'); d.choose('grain');
  expect(d.draft.value).toEqual([]);
  expect(d.calls).toEqual([{op:'view'}]);
});

test('INTENT-001：同城只换方针，其他城市与调运不变', async () => {
  const d = await desk({phase:'month',limit:3,choices:[farm,{...farm,id:'defend',name:'固守'},{...farm,id:'b',city:'b'},grain]});
  d.choose('farm'); d.choose('b'); d.choose('grain',4); d.choose('defend');
  expect(d.draft.value).toEqual([{id:'defend'},{id:'b'},{id:'grain',amount:4}]);
  expect(d.calls).toHaveLength(1);
});

test('快捷数量按步长取值，改量不追加，越界不覆盖，同值再点取消', async () => {
  expect(quickAmounts(grain)).toEqual([2,6,12]);
  expect(quickAmounts({...grain,step:0})).toEqual([]);
  expect(validAmount({...grain,step:1.5},2)).toBeFalse();
  const d = await desk({limit:1});
  d.choose('grain'); d.choose('grain',10);
  for (const n of [-1,0,3,4.5,14,NaN,Infinity,Number.MAX_SAFE_INTEGER+1]) d.choose('grain',n);
  expect(d.draft.value).toEqual([{id:'grain',amount:10}]);
  d.choose('grain',10);
  expect(d.draft.value).toEqual([]);
  d.choose('grain',8);
  await d.update({choices:[{...grain,max:6}]});
  expect(d.draft.value).toEqual([]);
  expect(d.calls.map(c => c.op)).toEqual(['view','view']);
});

test('命途必须恰选一项，替换、撤销后仅最终确认提交一次', async () => {
  const d = await desk({phase:'choice',limit:1,choices:['a','b'].map(id=>({id,group:'命途',name:id,hint:''}))});
  d.choose('a'); d.choose('b');
  expect(d.draft.value).toEqual([{id:'b'}]);
  d.choose('b'); await d.lock('w');
  expect(d.ready.value).toBeFalse();
  d.choose('a');
  expect(d.calls).toEqual([{op:'view'}]);
  await Promise.all([d.lock('w'),d.lock('w')]);
  expect(d.calls[1]).toEqual({op:'lock',window:'w',orders:[{id:'a'}]});
  expect(d.calls).toHaveLength(2);
});

test('UI-CMD-008：联机战术过期禁改禁交，同编号换窗后旧确认无效', async () => {
  const d = await desk({phase:'battle', seconds:4, choices:[rest,train].map(c=>({...c,group:'战术'}))},true);
  d.choose('rest'); d.choose('train');
  d.tick(Date.now()+5000);
  d.choose('train'); d.remove('train'); await d.lock('w');
  expect(d.draft.value).toEqual([{id:'train'}]);
  expect(d.editable.value).toBeFalse();
  await d.update({window:'new',seconds:15});
  expect(d.draft.value).toEqual([]);
  d.choose('rest'); await d.lock('w');
  expect(d.calls.map(c=>c.op)).toEqual(['view','view']);
  await d.lock('new');
  expect(d.calls[2]).toEqual({op:'lock',window:'new',orders:[{id:'rest'}]});
});

test('拒绝后必须重新同步，不能在可能已关闭的窗口再次提交', async () => {
  const d = await desk({},false,'命令冲突或窗口已关闭');
  d.choose('train'); await d.lock('w');
  d.choose('rest'); await d.lock('w');
  expect(d.editable.value).toBeFalse();
  expect(d.draft.value).toEqual([{id:'train'}]);
  await d.update({});
  expect(d.editable.value).toBeTrue();
  expect(d.calls.map(c=>c.op)).toEqual(['view','lock','view']);
});

test('失效窗口、失效额度不提交；零额度周令只允许明确维持', async () => {
  for (const patch of [{window:' '},{limit:-1},{limit:1.5},{locked:true},{phase:'paused' as const}]) {
    const d = await desk(patch);
    d.choose('rest'); await d.lock(d.game.value!.window);
    expect(d.draft.value).toEqual([]);
    expect(d.calls).toHaveLength(1);
  }
  const d = await desk({limit:0});
  d.choose('rest');
  expect(d.calls).toHaveLength(1);
  await d.lock('w');
  expect(d.calls[1]).toEqual({op:'lock',window:'w',orders:[]});
});
