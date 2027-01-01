import { expect, test } from 'bun:test';
import { canonical } from '../engine/core/canonical.ts';
import { digest } from '../simulator/cli.ts';
import { loadDynasty } from '../simulator/dynasty.ts';
import { startReliefServer } from '../simulator/relief-web.ts';
import { createLanApp } from '../simulator/lan.ts';
import { savePath, type CampaignResponse, type Table } from '../web/campaign.ts';
import { useCampaign } from '../web/campaign/useCampaign.ts';
import { readSave } from '../web/campaign/save.ts';

const seat = 'f609', other = 'f132';
const create = { op: 'create', seat, name: '甲', multiplayer: false };
const cookie = (res: Response) => res.headers.get('set-cookie')!.split(';')[0]!;
async function table(res: Response) {
  expect(res.status).toBe(200);
  const body = await res.text();
  expect(body).not.toMatch(/worldSeed|genesisHash|manifestHash|journal|checksum|privateGold/);
  return (JSON.parse(body) as CampaignResponse).table!;
}
async function listen(maxRooms = 4) {
  const server = await startReliefServer(0, { commons: { maxRooms } });
  const origin = `http://127.0.0.1:${server.port}`;
  function send(body: unknown, cookie = '', path = '/api/campaign', from = origin) {
    return fetch(origin + path, { method: 'POST', headers: { origin: from, cookie, 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body) });
  }
  return { send, [Symbol.asyncDispose]: async () => { await server.stop(true); } };
}
const download = (t: Table) => ({ op: 'export', code: t.code, window: t.game!.window });
function checksum<T extends {checksum: string}>(file: T) {
  const {checksum: _, ...body} = file;
  file.checksum = digest(canonical(body));
  return file;
}

for (const preset of ['yellow', 'historical']) {
  test(`SAVE-001 / LIFE-003: ${preset} original C5 offer and C6 survive a fresh Bun process`, async () => {
    const d = await loadDynasty('.', preset), g = d.start([seat], false, 0);
    let front = g.view(seat, 0);
    for (let n = 0; n < 60 && front.phase !== 'choice'; n++) front = g.lock(seat, front.window, [], 0);
    expect(front.window).toBe('C5.11');
    const file = g.save();
    expect(file.archive.journal.window.phase).toBe('C5');
    expect(file.archive.world.commits).toHaveLength(14);
    const encoded = JSON.stringify(file);
    const forged = structuredClone(file);
    forged.archive.journal.window.offers[0]!.cardIds[0] = 'forged';
    checksum(forged.archive);
    expect(() => d.restore(checksum(forged))).toThrow();
    const resumed = (await loadDynasty('.', preset)).restore(JSON.parse(encoded));
    expect(resumed.view(seat, 0)).toEqual(front);
    expect(() => resumed.view(other, 0)).toThrow();
    const picks = [{id:front.choices[0]!.id}];
    const next = g.lock(seat, front.window, picks, 0);
    expect(next.seq).toBe(15);
    expect(resumed.lock(seat, front.window, picks, 0)).toEqual(next);
    expect(resumed.save()).toEqual(g.save());
    const published = d.restore(JSON.parse(JSON.stringify(g.save())));
    expect(published.lock(seat, front.window, picks, 0)).toEqual(next);
    expect(() => published.lock(seat, front.window, [], 0)).toThrow('ID_CONFLICT');
    const revoked = structuredClone(g.save());
    revoked.archive.world.state.revoked = [seat];
    checksum(revoked.archive);
    expect(() => d.restore(checksum(revoked))).toThrow();
    const proc = Bun.spawn([process.execPath, '-e', `
      import {loadDynasty} from './simulator/dynasty.ts';
      const file=await Bun.stdin.json();
      const d=await loadDynasty('.',file.historical?'historical':'yellow');
      const game=d.restore(file),v=game.view(file.seat,0);
      game.lock(file.seat,v.window,[{id:v.choices[0].id}],0);
      console.log(game.save().checksum);
    `], {stdin:new Blob([encoded]),stdout:'pipe',stderr:'inherit'});
    const output = await new Response(proc.stdout).text();
    expect(await proc.exited).toBe(0);
    expect(output.trim()).toBe(g.save().checksum);
  }, 60000);

  test(`VIEW-001: ${preset} HTTP attachment, replacement, strict rejections and zero writes`, async () => {
    await using app = await listen(1);
    const { send } = app;
    const res = await send({ ...create, ...(preset === 'historical' ? {historical:true} : {}) });
    const key = cookie(res), first = await table(res);
    const city = first.game!.choices.find(c=>c.city==='c6' && c.name==='发展')!;
    const current = await table(await send({op:'lock',window:first.game!.window,orders:[{id:city.id}]},key));
    const request = download(current);
    const saved = await send(request,key,savePath);
    expect(saved.status).toBe(200);
    expect(saved.headers.get('cache-control')).toBe('no-store');
    expect(saved.headers.get('content-disposition')).toContain(`attachment; filename="uncast-${preset}-campaign.1-`);
    const raw = await saved.text();
    expect(raw).not.toContain(key.split('=')[1]!);
    expect(raw).not.toContain(current.code);
    expect(raw).not.toMatch(/"(?:nonce|token|cookie|sealed)":/);
    expect(await readSave(new File([raw],'save.json'))).toBe(raw);
    const original = JSON.parse(raw);
    expect(original.archive.journal.pending).toHaveLength(1);
    const load = (file: unknown) => ({op:'import',replace:current.code,file});
    const fail = async (body: unknown, session = key, origin?: string) => {
      const r = await send(body, session, savePath, origin);
      expect(r.ok).toBeFalse();
      expect(r.headers.has('set-cookie')).toBeFalse();
      expect(Object.keys(await r.json() as object)).toEqual(['error']);
      expect(await table(await send({op:'view'},key))).toEqual(current);
      expect(await (await send(request,key,savePath)).text()).toBe(raw);
    };
    await fail(request,'');
    await fail(request,key,'http://localhost');
    await fail(download(first));
    await fail({...request,seat:other});
    await fail(JSON.stringify(request)+' '.repeat(4096));
    await fail({...load(original),replace:null});
    await fail({...load(original),seat:other});
    await fail(load({...original,checksum:'0'.repeat(64)}));
    await fail(load({...original,extra:true}));
    await fail(JSON.stringify(load(original)).replace('{','{"op":"import",'));
    await fail(load({...original,version:'campaign.0'}));
    await fail(load(checksum({...original,seat:other})));
    await fail(load(checksum({...original,historical:!original.historical})));
    for (const change of [
      (a: typeof original.archive) => { a.checksum = '0'.repeat(64); },
      (a: typeof original.archive) => { a.world.lock = {}; checksum(a); },
      (a: typeof original.archive) => { a.journal.window.extra = true; checksum(a); },
      (a: typeof original.archive) => { a.journal.pending[0].seatId = other; checksum(a); },
      (a: typeof original.archive) => { a.world.state.revoked = [seat]; checksum(a); },
      (a: typeof original.archive) => { a.journal.paused = true; checksum(a); },
    ]) {
      const copy = structuredClone(original);
      change(copy.archive);
      await fail(load(checksum(copy)));
    }
    const ui = useCampaign(async () => ({table:current}));
    await ui.restore();
    expect(ui.canExport.value).toBeTrue();
    ui.add(current.game!.choices.find(c=>c.name==='休整')?.id ?? current.game!.choices[0]!.id);
    expect(ui.canExport.value).toBeFalse();
    const before = ui.draft.value.slice();
    await ui.transfer(new File(['{'],'bad.json'));
    expect(ui.error.value).toContain('JSON');
    expect(ui.table.value).toEqual(current);
    expect(ui.draft.value).toEqual(before);
    const restored = await send(JSON.stringify(load(original))+' '.repeat(8*1024*1024), key,savePath);
    const fresh = cookie(restored), after = await table(restored);
    expect(fresh).not.toBe(key);
    expect(after.code).not.toBe(current.code);
    expect(after).toEqual({...current,code:after.code});
    expect((await send(request,key,savePath)).status).toBe(403);
    expect((await send({op:'view'},key)).status).toBe(403);
    expect((await send({op:'register'},fresh)).status).toBe(preset==='historical'?403:200);
    const published = await table(await send({op:'lock',window:after.game!.window,orders:[]},fresh));
    expect(published.game!.seq).toBe(1);
    expect(published.game!.cities.find(c=>c.id==='c6')!.details!.policy).toBe('发展');
    expect(published.game!.cities.find(c=>c.id==='c24')!.details).toBeUndefined();
  }, 60000);
}

test('NET-001: no cross-session exports, no multiplayer saves or imports, no LAN route', async () => {
  await using app = await listen();
  const {send} = app;
  const solo = await send(create), owner = cookie(solo), single = await table(solo);
  const second = await send({...create,seat:other});
  expect((await send(download(single),cookie(second),savePath)).status).toBe(403);
  const file = await (await send(download(single),owner,savePath)).json();
  const host = await send({...create,multiplayer:true}), key = cookie(host), lobby = await table(host);
  const guest = cookie(await send({op:'join',name:'乙',seat:other,code:lobby.code}));
  const started = await table(await send({op:'start'},key));
  for (const session of [key,guest]) {
    expect((await send(download(started),session,savePath)).status).toBe(403);
    expect((await send({op:'import',file,replace:lobby.code},session,savePath)).status).toBe(403);
    expect((await table(await send({op:'view'},session))).code).toBe(lobby.code);
  }
  await using cold = await listen();
  const loaded = await table(await cold.send({op:'import',file,replace:null},'',savePath));
  expect(loaded).toEqual({...single,code:loaded.code});
  const lan = await createLanApp('192.168.0.10',5180);
  const hostName='192.168.0.10:5180',origin=`http://${hostName}`;
  const denied=await lan(new Request(origin+savePath,{method:'POST',headers:{host:hostName,origin}}),'192.168.0.11');
  expect(denied.status).toBe(404);
},30000);
