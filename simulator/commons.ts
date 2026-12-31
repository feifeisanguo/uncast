import { join } from 'node:path';
import type { CampaignRequest, CampaignResponse, Front, Gazette, PickOrder, Table } from '../web/campaign.ts';
import { parsePluginJson } from './loader.ts';

export const headers = {
  'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
  'cross-origin-resource-policy': 'same-origin',
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

export function sameOrigin(request: Request, base: string) {
  const h = request.headers, origin = h.get('origin'), site = h.get('sec-fetch-site');
  return h.get('host') === base.slice('http://'.length) && request.url.startsWith(base + '/') &&
    !h.has('forwarded') && !h.has('x-forwarded-for') && !h.has('x-forwarded-host') && !h.has('x-forwarded-proto') &&
    (origin === null || origin === base) && (site === null || site === 'same-origin' || site === 'none');
}

export function sessionToken(request: Request, cookie: string): string | undefined {
  const parts = request.headers.get('cookie')?.split(';').map(p => p.trim()).filter(p => p.startsWith(cookie + '='));
  if (!parts?.length) return;
  // An ambiguous binding is neither a first visit nor authority to start over.
  return parts.length === 1 ? parts[0]!.slice(cookie.length + 1) : '';
}

type Body = Record<string, unknown>;
const record = (value: unknown): value is Body => !!value && typeof value === 'object' && !Array.isArray(value);
export async function postJson(request: Request): Promise<Body | null> {
  const h = request.headers, size = h.get('content-length');
  if (!size || !/^\d{1,5}$/.test(size) || Number(size) > 4096 || h.has('transfer-encoding') || h.has('content-encoding') ||
    !/^application\/json(?:;\s*charset=utf-8)?$/i.test(h.get('content-type') ?? '')) return null;
  try {
    const data = await request.arrayBuffer();
    if (data.byteLength !== Number(size)) return null;
    const raw = parsePluginJson(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data));
    return record(raw) ? raw : null;
  } catch { return null; }
}

interface Game {
  view(seat: string, now: number): Front;
  lock(seat: string, window: string, orders: PickOrder[], now: number): Front;
}
export interface Dynasty {
  atlas: Gazette;
  people?: import('../web/person.ts').Person[];
  start(seats: string[], multiplayer: boolean, now: number): Game;
}
export interface CommonsOptions {
  load?: (root: string) => Promise<Dynasty>;
  clock?: () => number;
  maxRooms?: number;
  ttl?: number;
}
interface Player { seat: string; name: string; token: string }
interface Room {
  code: string; multiplayer: boolean; players: Player[]; game: Game | null; last: number;
  dynasty: Dynasty; historical: boolean;
}

const exact = (body: Body, ...keys: string[]) => Object.keys(body).length === keys.length && keys.every(k => Object.hasOwn(body, k));
const text = (s: unknown, max: number): s is string => typeof s === 'string' && s.length <= max && !!s.trim() &&
  !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(s);
const codePattern = /^[0-9A-F]{32}$/;
function order(value: unknown): value is PickOrder {
  if (!record(value) || !text(value.id, 128)) return false;
  return exact(value, 'id') || (exact(value, 'id', 'amount') && typeof value.amount === 'number' &&
    Number.isSafeInteger(value.amount) && value.amount >= 0);
}
function parse(body: Body): CampaignRequest | null {
  const { op, seat, name, multiplayer, window, orders } = body;
  const code = typeof body.code === 'string' && codePattern.test(body.code.toUpperCase()) ? body.code.toUpperCase() : null;
  switch (op) {
    case 'register': case 'catalog': case 'view': case 'start': return exact(body, 'op') ? { op } : null;
    case 'peek': return exact(body, 'op', 'code') && code ? { op, code } : null;
    case 'create': case 'join':
      if (!text(seat, 128) || !text(name, 20)) return null;
      if (op === 'create') {
        if (typeof multiplayer !== 'boolean') return null;
        const fields = ['op', 'seat', 'name', 'multiplayer'];
        if (exact(body, ...fields)) return { op, seat, name: name.trim(), multiplayer };
        return exact(body, ...fields, 'historical') && body.historical === true
          ? { op, seat, name: name.trim(), multiplayer, historical:true } : null;
      }
      return exact(body, 'op', 'seat', 'name', 'code') && code ? { op, seat, name: name.trim(), code } : null;
    case 'lock':
      if (!exact(body, 'op', 'window', 'orders') || !text(window, 128) || !Array.isArray(orders) ||
        orders.length > 32 || !orders.every(order) || new Set(orders.map(o => o.id)).size !== orders.length) return null;
      return { op, window, orders };
    default: return null;
  }
}

export const campaignPath = '/api/campaign';
function reply(data: CampaignResponse, status = 200, cookie?: string) {
  return Response.json(data, { status, headers: cookie ? { ...headers, 'set-cookie': cookie } : headers });
}
export const campaignError = (status: number) => reply({ error: '请求未完成，请检查房间和席位后重试。' }, status);

async function loadCampaign(root: string): Promise<Dynasty> {
  const { loadDynasty } = await import('./dynasty.ts');
  return loadDynasty(root);
}

// A listener owns the loader promise, all room state and its clock. No dependency
// on campaign data or the older room service during dev server startup.
export function createCommons({ load = loadCampaign, clock = Date.now, maxRooms = 32, ttl = 3600_000 }: CommonsOptions = {}) {
  if (!Number.isSafeInteger(maxRooms) || maxRooms < 1 || maxRooms > 1024 || !Number.isSafeInteger(ttl) || ttl < 1)
    throw Error('房间配置无效。');
  const rooms = new Map<string, Room>();
  let loading: Promise<Dynasty> | undefined, historical: Promise<Dynasty> | undefined, lastTime = 0;

  function apply(dynasty: Dynasty, input: CampaignRequest, cookie: string, token: string | undefined) {
    const now = lastTime = Math.max(lastTime, Math.floor(clock()));
    const { atlas } = dynasty;
    let binding: { room: Room; player: Player } | undefined;
    for (const [code, room] of rooms) {
      if (now - room.last >= ttl) { rooms.delete(code); continue; }
      const player = token && room.players.find(p => p.token === token);
      if (player) binding = { room, player };
    }
    if (input.op === 'catalog') return reply({ atlas });
    if (input.op === 'register') return binding?.room.historical ? campaignError(403) : reply({ people: dynasty.people ?? [] });
    if (input.op === 'peek') {
      const room = rooms.get(input.code);
      if (!room?.multiplayer || room.game) return campaignError(404);
      return reply({ seats: room.players.map(p => p.seat) });
    }

    function table(room: Room, player: Player, game: Front | null, fresh = false) {
      const data: Table = {
        code: room.code, host: room.players[0] === player, seat: player.seat, multiplayer: room.multiplayer,
        players: room.players.map(({ seat, name }) => ({ seat, name })), atlas:room.dynasty.atlas, game,
        ...(room.historical ? {historical:true} : {}),
      };
      return reply({ table: data }, 200, fresh ? `${cookie}=${player.token}; Path=${campaignPath}; HttpOnly; SameSite=Strict` : undefined);
    }
    if (input.op === 'create' || input.op === 'join') {
      const { seat, name } = input;
      if (!atlas.factions.some(f => f.id === seat && f.playable !== false)) return campaignError(400);
      const player = { seat, name, token: crypto.randomUUID() };
      let room: Room;
      if (input.op === 'create') {
        if (rooms.size >= maxRooms) return campaignError(503);
        const code = crypto.getRandomValues(new Uint8Array(16)).toHex().toUpperCase();
        if (rooms.has(code)) return campaignError(503);
        const game = input.multiplayer ? null : dynasty.start([seat], false, now);
        room = { code, multiplayer: input.multiplayer, players: [player], game, last: now, dynasty, historical:!!input.historical };
      } else {
        const lobby = rooms.get(input.code);
        if (!lobby?.multiplayer || lobby.game) return campaignError(404);
        if (binding?.room === lobby || lobby.players.some(p => p.seat === seat)) return campaignError(409);
        room = { ...lobby, players: [...lobby.players, player], last: now };
      }
      const response = table(room, player, room.game?.view(seat, now) ?? null, true);
      // An explicit change of rooms replaces the credential, never transfers a seat.
      if (binding) binding.player.token = '';
      rooms.set(room.code, room);
      return response;
    }
    if (!binding) return campaignError(403);
    const { room, player } = binding;
    let game = room.game, front: Front | null;
    if (input.op === 'start') {
      if (room.players[0] !== player) return campaignError(403);
      if (game || !room.multiplayer) return campaignError(409);
      const seats = room.dynasty.atlas.factions.map(f => f.id).filter(id => room.players.some(p => p.seat === id));
      game = room.dynasty.start(seats, true, now);
    }
    if (input.op === 'lock') {
      if (!game) return campaignError(409);
      try { front = game.lock(player.seat, input.window, input.orders, now); }
      catch (error) {
        if (error instanceof Error && ['INVALID_ORDER','INVALID_AMOUNT','CONFLICT','ID_CONFLICT','INVALID_CHOICE','WINDOW_CLOSED'].includes(error.message))
          return reply({ error: '令笺冲突或窗口已关闭，请同步并复核数量和目标。' },409);
        throw error;
      }
    } else front = game?.view(player.seat, now) ?? null;
    const response = table(room, player, front);
    room.game = game;
    room.last = now;
    return response;
  }

  return async (request: Request, base: string, port: number) => {
    if (request.method !== 'POST') return campaignError(405);
    if (request.headers.get('origin') !== base) return campaignError(403);
    const cookie = `campaign_session_${port}`, token = sessionToken(request, cookie);
    if (token !== undefined && !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(token)) return campaignError(403);
    const body = await postJson(request), input = body && parse(body);
    if (!input) return campaignError(400);
    try {
      const root=join(import.meta.dir,'..');
      if(input.op==='create' && input.historical){
        if(load!==loadCampaign)return campaignError(400);
        historical ??= import('./dynasty.ts').then(m=>m.loadDynasty(root,'historical'))
          .catch(error=>{historical=undefined;throw error;});
        return apply(await historical,input,cookie,token);
      }
      loading ??= load(root).catch(error => { loading = undefined; throw error; });
      // Finish all I/O before resolving the binding, checking the window and
      // calling the synchronous game. No await between validation and publication.
      return apply(await loading, input, cookie, token);
    } catch { return campaignError(500); }
  };
}
