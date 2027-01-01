import { computed, ref, shallowRef } from 'vue';
import type { CampaignRequest, CampaignResponse, CareerCandidate, Gazette, PickOrder, Table } from '../campaign.ts';
import { canEdit, conflict, initialAmount, orderIndex, orderLimit, retainOrders, validAmount } from './orders.ts';
import { downloadSave, readSave, uploadSave } from './save.ts';

const absentSeat='本浏览器暂无可恢复的席位，请新开或加入房间。';
const careerSeat = (seat: string) => typeof seat === 'string' && /^p[0-9]+$/.test(seat);
const label = (value: unknown) => typeof value === 'string' && !!value.trim();
function identity(person: Omit<CareerCandidate, 'seat'>) {
  return person && label(person.name) && label(person.role) && label(person.city);
}
function validSeat(next: Table) {
  const career = next.game?.career;
  if (!careerSeat(next.seat)) return career === undefined && next.atlas.factions.some(f => f.id === next.seat && f.playable !== false);
  // A bound session can be restored without ever opening the public picker.
  return next.historical === true && next.multiplayer === false && next.host === true && next.players.length === 1
    && next.players[0]?.seat === next.seat && !!career && identity(career) && typeof career.ruling === 'boolean';
}
type Send = (body: CampaignRequest) => Promise<CampaignResponse>;
export const postCampaign: Send = async body => {
  const res = await fetch('/api/campaign', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin', body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  const result: CampaignResponse = await res.json();
  if (body.op === 'view' && res.status === 403) return { error: absentSeat };
  if (res.status >= 500 || (!res.ok && !result?.error)) throw Error();
  return result;
};

export function useCampaign(send: Send = postCampaign) {
  const table = shallowRef<Table>();
  const atlas = shallowRef<Gazette>();
  const careers = shallowRef<CareerCandidate[]>();
  const game = computed(() => table.value?.game);
  const busy = ref(false);
  const uncertain = ref(false);
  const error = ref('');
  const draft = ref<PickOrder[]>([]);
  const seconds = ref(0);
  const peeked = shallowRef<{code: string; seats: string[]}>();
  const editable = computed(() => !!game.value && canEdit(game.value) && !busy.value && !uncertain.value
    && (!table.value?.multiplayer || (Number.isSafeInteger(seconds.value) && seconds.value > 0)));
  const ready = computed(() => {
    const g = game.value;
    return !!g && editable.value && (g.phase !== 'choice' || draft.value.length === 1)
      && retainOrders(g, draft.value).length === draft.value.length;
  });
  // Leaving for the lobby does not clear the HttpOnly binding.
  const binding = shallowRef<Pick<Table, 'code' | 'multiplayer'> & { window?: string }>();
  const canExport = computed(() => !!binding.value?.window && !busy.value && !uncertain.value && !draft.value.length);
  let epoch = 0;
  let reading = false;
  let received = 0;

  function accept(next: Table) {
    const old = table.value;
    const g = next.game;
    if (!Array.isArray(next.atlas?.factions) || !Array.isArray(next.players) || !validSeat(next)
        || (g !== null && (!g || ![g.cities, g.choices, g.units, g.reports].every(Array.isArray)))) throw Error();
    const same = old && old.code === next.code && old.seat === next.seat;
    if (same && old.game && (!g || g.seq < old.game.seq)) throw Error();
    if (!same || !g || old.game?.window !== g.window || old.game.phase !== g.phase || !canEdit(g)) draft.value = [];
    else {
      const kept = retainOrders(g, draft.value);
      if (kept.length !== draft.value.length) {
        draft.value = kept;
        error.value = '可用命令有变，已移除失效项，请重新核对。';
      }
    }
    binding.value = { code: next.code, multiplayer: next.multiplayer,
      ...(!next.multiplayer && g && (!g.locked || g.phase === 'end') ? { window: g.window } : {}) };
    table.value = next;
    atlas.value = next.atlas;
    received = Date.now();
    seconds.value = g?.seconds ?? 0;
    uncertain.value = false;
  }

  function tick(now = Date.now()) {
    if (game.value) {
      const elapsed = Math.max(0, Math.floor((now - received) / 1000));
      seconds.value = Math.min(seconds.value, Math.max(0, game.value.seconds - elapsed));
    }
  }

  function lobby() {
    if (busy.value) return;
    ++epoch;
    reading = false;
    if (uncertain.value && binding.value) {
      const { code, multiplayer } = binding.value;
      binding.value = { code, multiplayer };
    }
    table.value = undefined;
    peeked.value = undefined;
    draft.value = [];
    uncertain.value = false;
    error.value = '';
  }

  // Manual actions supersede an in-flight poll, never the other way around.
  async function refresh(poll = false) {
    if (busy.value || reading || (poll && (!table.value || game.value?.phase === 'end'))) return;
    const ticket = ++epoch;
    reading = true;
    if (!poll) busy.value = true;
    try {
      const result = await send({ op: 'view' });
      if (ticket !== epoch) return;
      if (!poll || uncertain.value || result.table?.game?.window !== game.value?.window) error.value = '';
      if (result.error) {
        error.value = result.error;
        if (result.error === absentSeat) binding.value = undefined;
        if (table.value) uncertain.value = true;
        else uncertain.value = false;
      } else if (result.table) accept(result.table);
      else throw Error();
    } catch {
      if (ticket !== epoch) return;
      uncertain.value = true;
      error.value = '暂时无法同步，请重试恢复。';
    } finally {
      if (ticket === epoch) {
        reading = false;
        busy.value = false;
      }
    }
  }

  async function perform(request: CampaignRequest) {
    if (busy.value) return;
    const writes = request.op !== 'catalog' && request.op !== 'peek' && request.op !== 'careers';
    const ticket = ++epoch;
    reading = false;
    busy.value = true;
    if (request.op !== 'catalog') error.value = '';
    try {
      const result = await send(request);
      if (ticket !== epoch) return;
      if (result.error) {
        // The server can report a conflict and a closed window with the same rejection.
        if (request.op === 'lock') uncertain.value = true;
        error.value = result.error.replaceAll('令笺', '命令');
        return;
      }
      if (request.op === 'catalog' && result.atlas) atlas.value = result.atlas;
      else if (request.op === 'careers' && Array.isArray(result.careers)) {
        const list = result.careers;
        if (!list.every(c => identity(c) && careerSeat(c.seat) && Object.keys(c).length === 4)
          || new Set(list.map(c => c.seat)).size !== list.length) throw Error();
        careers.value = list;
      } else if (request.op === 'peek' && Array.isArray(result.seats)) {
        peeked.value = { code: request.code, seats: result.seats };
      } else if (writes && result.table) {
        const g = result.table.game;
        if ((request.op === 'create' || request.op === 'join') && request.seat !== result.table.seat) throw Error();
        if (request.op === 'create' && (request.historical !== result.table.historical || request.multiplayer !== result.table.multiplayer)) throw Error();
        if (request.op === 'lock' && (!g || (g.window === request.window && canEdit(g)))) throw Error();
        accept(result.table);
      } else throw Error();
    } catch {
      if (ticket !== epoch) return;
      if (writes) uncertain.value = true;
      error.value = writes ? '回执未确认，不会自动重发。请同步原局后再操作。' : '无法读取房间或剧本，请重试。';
    } finally {
      if (ticket === epoch) busy.value = false;
    }
  }

  async function restore() {
    if (busy.value) return;
    const firstVisit=!table.value && !atlas.value;
    await refresh();
    if (firstVisit && error.value === absentSeat) error.value='';
    if (!table.value && !atlas.value) await perform({ op: 'catalog' });
  }
  function peek(code: string) {
    if (busy.value || !code.trim()) return;
    peeked.value = undefined;
    return perform({ op: 'peek', code: code.trim() });
  }
  function loadCareers() {
    if (!table.value && !careers.value) return perform({ op: 'careers' });
  }
  function enter(mode: 'solo' | 'host' | 'join', seat: string, name: string, code = '', historical = false) {
    if (table.value || uncertain.value || !name.trim() || name.trim().length > 20 || !atlas.value) return;
    if (careerSeat(seat)) {
      if (mode !== 'solo' || historical !== true || !careers.value?.some(c => c.seat === seat)) return;
    } else if (!atlas.value.factions.some(f => f.id === seat && f.playable !== false)) return;
    if (mode === 'join') {
      if (peeked.value?.code !== code.trim() || peeked.value.seats.includes(seat)) return;
      return perform({ op: 'join', code: code.trim(), seat, name: name.trim() });
    }
    return perform({ op: 'create', seat, name: name.trim(), multiplayer: mode === 'host', ...(historical ? {historical:true as const} : {}) });
  }
  function start() {
    if (table.value?.host && !game.value && !uncertain.value) return perform({ op: 'start' });
  }
  function select(id: string, amount: number | undefined, toggle: boolean) {
    tick(); // A background tab may not have run its countdown interval.
    const g = game.value;
    const c = g?.choices.find(a => a.id === id);
    if (!editable.value || !g || !c || (!toggle && conflict(g, draft.value, c))) return;
    const index = orderIndex(g, draft.value, c);
    const previous = draft.value[index];
    if (previous?.id === id && (amount === undefined || amount === previous.amount)) {
      remove(id);
      return;
    }
    const value = amount === undefined ? initialAmount(c) : amount;
    if (!validAmount(c, value)) return;
    const order = value === undefined ? { id } : { id, amount: value };
    if (previous && conflict(g, draft.value.filter((_,i)=>i!==index), c)) {
      error.value='这项操作还占用另一道军令中的部队或人选，请先撤销冲突项。';
      return;
    }
    if (previous) draft.value.splice(index, 1, order);
    else if (draft.value.length < orderLimit(g)) draft.value.push(order);
  }
  function add(id: string, amount?: number) {
    select(id, amount, false);
  }
  function choose(id: string, amount?: number) {
    select(id, amount, true);
  }
  function remove(id: string) {
    tick();
    if (editable.value) draft.value = draft.value.filter(o => o.id !== id);
  }
  function lock(expected: string) {
    tick();
    const g = game.value;
    if (!g || !ready.value || g.window !== expected) return;
    return perform({ op: 'lock', window: expected, orders: draft.value.slice() });
  }
  async function transfer(file?: File) {
    const old = binding.value;
    if (busy.value || old?.multiplayer || (file ? uncertain.value : !canExport.value)) return;
    ++epoch;
    busy.value = true;
    reading = false;
    error.value = '';
    let submitted = false;
    try {
      if (!file) {
        const result = await downloadSave(old!.code, old!.window!);
        error.value = result.error ?? '';
        return;
      }
      const raw = await readSave(file);
      if (!window.confirm(old ? '导入成功将替换本浏览器的单机席位，旧局和未确认操作将丢失。请先导出需要保留的进度。确认替换？'
        : '将从文件恢复原剧本与原席位，建立新的单机房间。确认导入？')) return;
      submitted = true;
      const result = await uploadSave(raw, old?.code ?? null);
      if (result.error) { error.value = result.error; return; }
      if (!result.table?.game || result.table.multiplayer || result.table.code === old?.code) throw Error();
      accept(result.table);
      peeked.value = undefined;
    } catch (reason) {
      if (submitted) uncertain.value = true;
      error.value = submitted ? '导入回执未确认，请同步后再操作。' : file && reason instanceof Error
        ? reason.message : '导出失败，请同步本机单机进度后再试。';
    } finally { busy.value = false; }
  }
  return { table, atlas, careers, loadCareers, game, busy, uncertain, error, draft, seconds, peeked, editable, ready, binding, canExport, transfer,
    tick, lobby, refresh, restore, peek, enter, start, add, choose, remove, lock };
}
export type CampaignUI = ReturnType<typeof useCampaign>;
