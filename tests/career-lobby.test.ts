import { expect, test } from 'bun:test';
import { campaignPath, createCommons, type Dynasty } from '../simulator/commons.ts';
import { savePath, saveVersion, type CampaignRequest, type CampaignResponse, type Front, type Gazette, type Table } from '../web/campaign.ts';
import { useCampaign } from '../web/campaign/useCampaign.ts';

const candidate = { seat:'p42', name:'甲', city:'巨鹿', role:'在野' };
const atlas: Gazette = { title:'试局', year:184, month:2, cities:[], roads:[],
  factions:['a','b'].map(id => ({ id, name:id, leader:id, capital:'c6', brief:'', color:'' })) };
const create = { op:'create', name:'玩家', seat:candidate.seat, historical:true, multiplayer:false } as const;
const front: Front = { week:0, seq:0, window:'M2.0', phase:'month', locked:false, seconds:0, limit:1,
  prompt:'', cities:[], units:[], choices:[], reports:[], objective:'', outcome:'',
  career:{ name:'甲', role:'在野', city:'巨鹿', ruling:false, employer:null, gold:0, fame:0, friends:[], merit:0,
    charter:false, actions:[], log:[] } };
const table: Table = { code:'A'.repeat(32), seat:candidate.seat, historical:true, host:true, multiplayer:false,
  players:[{seat:candidate.seat,name:create.name}], atlas, game:front };

function lobby() {
  const calls: string[] = [];
  const file = { version:saveVersion, historical:true, seat:candidate.seat, name:create.name, archive:{}, turns:[], checksum:'ok' };
  const game = { view(seat:string) { if (seat !== candidate.seat) throw Error(); return front; },
    lock(seat:string) { calls.push(seat); return front; }, save() { return file; } };
  const careers = [{...candidate, deathYear:200}];
  const historical: Dynasty = { atlas, careers,
    start(seats, multiplayer) { calls.push(`start:${seats.join(',')}:${multiplayer}`); return game; },
    restore() { calls.push('restore'); return game; } };
  const api = createCommons({ load:async () => ({ atlas, start:historical.start }), loadHistorical:async () => historical });
  const port = 5111, base = `http://127.0.0.1:${port}`;
  async function post<T = CampaignResponse>(input:unknown, cookie = '', status = 200, path = campaignPath) {
    const body = JSON.stringify(input);
    const res = await api(new Request(base+path, { method:'POST', body, headers:{ cookie, host:`127.0.0.1:${port}`,
      origin:base, 'content-type':'application/json', 'content-length':String(Buffer.byteLength(body)) } }), base, port);
    expect(res.status).toBe(status);
    if (status !== 200) expect(res.headers.has('set-cookie')).toBeFalse();
    return { cookie:res.headers.get('set-cookie')?.split(';')[0] ?? '', data:await res.json() as T };
  }
  return { calls, post, file };
}

test('VIEW-001 / NET-001: only opening labels are public; career seats require historical solo', async () => {
  const { post, calls } = lobby();
  expect(await post({op:'careers'})).toEqual({cookie:'',data:{careers:[candidate]}});
  expect((await post({op:'catalog'})).data).toEqual({atlas});
  const host = await post({...create, multiplayer:true, seat:'a'});
  const code = host.data.table!.code;
  for (const input of [{op:'careers',seat:'p42'}, {...create,role:'主公'}, {...create,seat:'p43'}, {...create,seat:'p042'},
    {...create,multiplayer:true}, {...create,historical:undefined}, {op:'join',code,name:'客',seat:'p42'}]) await post(input,'',400);
  expect(calls).toEqual([]);
  expect((await post({op:'peek',code})).data).toEqual({seats:['a']});
  expect((await post({op:'join',code,name:'客',seat:'b'})).data.table?.seat).toBe('b');
});

test('SAVE-001 / ROLE-001: career export, replacement and recovery preserve the bound seat', async () => {
  const { post, calls, file } = lobby();
  const { cookie, data } = await post(create);
  const original = data.table!;
  expect(original).toEqual({...table,code:original.code});
  await post({op:'register'},cookie,403);
  await post({op:'view',seat:'a'},cookie,400);
  const download = {op:'export',code:original.code,window:front.window};
  await post(download,'',403,savePath);
  const saved = (await post<typeof file>(download,cookie,200,savePath)).data;
  expect(saved).toEqual(file);
  const load = {op:'import',replace:original.code,file:saved};
  for (const bad of [{...file,seat:'p99'}, {...file,historical:false}, {...file,role:'主公'}]) {
    await post({...load,file:bad},cookie,400,savePath);
    expect((await post({op:'view'},cookie)).data).toEqual(data);
  }
  expect(calls).toEqual(['start:p42:false']);
  const restored = await post(load,cookie,200,savePath);
  expect(restored.cookie).not.toBe(cookie);
  expect(restored.data.table?.code).not.toBe(original.code);
  expect(restored.data.table).toEqual({...original,code:restored.data.table!.code});
  await post({op:'view'},cookie,403);
  expect((await post({op:'view'},restored.cookie)).data).toEqual(restored.data);
  await post({op:'lock',window:front.window,orders:[]},restored.cookie);
  expect(calls).toEqual(['start:p42:false','restore','p42']);
});

test('ROLE-001: lazy career list gates new games but is not needed for a bound restore', async () => {
  const calls: CampaignRequest[] = [];
  const ui = useCampaign(async input => {
    calls.push(input);
    if (input.op === 'view') return {error:'无席位'};
    if (input.op === 'catalog') return {atlas};
    if (input.op === 'careers') return {careers:[candidate]};
    return {table};
  });
  await ui.restore();
  await ui.enter('solo','p42','玩家','',true);
  await ui.loadCareers();
  await ui.enter('solo','p42','玩家');
  await ui.enter('host','p42','玩家','',true);
  await ui.enter('solo','p99','玩家','',true);
  await ui.enter('solo','p42','玩家','',true);
  expect(calls).toEqual([{op:'view'},{op:'catalog'},{op:'careers'},create]);
  expect(ui.game.value?.career?.name).toBe('甲');
  expect(ui.canExport.value).toBeTrue();
  const back = useCampaign(async () => ({table}));
  await back.restore();
  expect(back.table.value).toEqual(table);
  expect(back.careers.value).toBeUndefined();
  const { career, ...ordinary } = front;
  for (const invalid of [{...table,multiplayer:true}, {...table,host:false}, {...table,seat:'a'}, {...table,players:[]},
    {...table,historical:undefined}, {...table,game:ordinary}, {...table,game:{...front,career:{...career!,role:''}}}]) {
    const bad = useCampaign(async input => input.op === 'catalog' ? {atlas} : {table:invalid as Table});
    await bad.restore();
    expect(bad.table.value).toBeUndefined();
    expect(bad.canExport.value).toBeFalse();
    expect(bad.uncertain.value).toBeTrue();
  }
});
