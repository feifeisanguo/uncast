import { join } from 'node:path';
import type { CampaignRequest, CampaignResponse, CareerCandidate, Front, Gazette, PickOrder, Table } from '../web/campaign.ts';
import { maxSaveBytes, savePath, saveVersion, type SaveRequest } from '../web/campaign.ts';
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
export async function postJson(request: Request, limit = 4096): Promise<Body | null> {
  const h = request.headers, size = h.get('content-length');
  if (!size || !/^\d{1,8}$/.test(size) || Number(size) > limit || h.has('transfer-encoding') || h.has('content-encoding') ||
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
  // Optional for non-persistent hosts; missing capabilities fail closed.
  save?(name: string): unknown;
}
export interface Dynasty {
  restore?(file: unknown): Game;
  atlas: Gazette;
  people?: import('../web/person.ts').Person[];
  careers?: CareerCandidate[];
  start(seats: string[], multiplayer: boolean, now: number): Game;
}
export interface CommonsOptions {
  load?: (root: string) => Promise<Dynasty>;
  loadHistorical?: (root: string) => Promise<Dynasty>;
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
    case 'register': case 'catalog': case 'careers': case 'view': case 'start': return exact(body, 'op') ? { op } : null;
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

type SaveFile = { historical: boolean; seat: string; name: string };
type SaveInput = SaveRequest<SaveFile>;
function parseSave(body: Body, bytes: number): SaveInput | null {
  const { op, code, window, replace, file } = body;
  if (op === 'export' && bytes <= 4096 && exact(body, 'op', 'code', 'window') &&
    typeof code === 'string' && codePattern.test(code) && text(window, 128)) return { op, code, window };
  if (op !== 'import' || !exact(body, 'op', 'replace', 'file') ||
    !(replace === null || (typeof replace === 'string' && codePattern.test(replace))) || !record(file) ||
    !exact(file, 'version', 'historical', 'seat', 'name', 'archive', 'turns', 'checksum') ||
    file.version !== saveVersion || typeof file.historical !== 'boolean' || !text(file.seat, 128) ||
    !text(file.name, 20) || file.name.trim() !== file.name) return null;
  return { op, replace, file: file as SaveFile };
}

export const campaignPath = '/api/campaign';
function reply(data: CampaignResponse, status = 200, cookie?: string) {
  return Response.json(data, { status, headers: cookie ? { ...headers, 'set-cookie': cookie } : headers });
}
export const campaignError = (status: number) => reply({ error: '请求未完成，请检查房间和席位后重试。' }, status);

async function loadCampaign(root: string, preset = 'yellow'): Promise<Dynasty> {
  const { loadDynasty } = await import('./dynasty.ts');
  return loadDynasty(root, preset);
}

const careerSeat = /^p[0-9]+$/;
function playable(dynasty: Dynasty, seat: string, allowCareer: boolean) {
  if (careerSeat.test(seat)) return allowCareer && dynasty.careers?.some(c => c.seat === seat);
  return dynasty.atlas.factions.some(f => f.id === seat && f.playable !== false);
}

// A listener owns the loader promise, all room state and its clock. No dependency
// on campaign data or the older room service during dev server startup.
export function createCommons({ load = loadCampaign, loadHistorical, clock = Date.now, maxRooms = 32, ttl = 3600_000 }: CommonsOptions = {}) {
  if (!Number.isSafeInteger(maxRooms) || maxRooms < 1 || maxRooms > 1024 || !Number.isSafeInteger(ttl) || ttl < 1)
    throw Error('房间配置无效。');
  const rooms = new Map<string, Room>();
  let loading: Promise<Dynasty> | undefined, historical: Promise<Dynasty> | undefined, lastTime = 0;

  function apply(dynasty: Dynasty, input: CampaignRequest | SaveInput, cookie: string, token: string | undefined) {
    const now = lastTime = Math.max(lastTime, Math.floor(clock()));
    const { atlas } = dynasty;
    let binding: { room: Room; player: Player } | undefined;
    for (const [code, room] of rooms) {
      if (now - room.last >= ttl) { rooms.delete(code); continue; }
      const player = token && room.players.find(p => p.token === token);
      if (player) binding = { room, player };
    }
    if (input.op === 'catalog') return reply({ atlas });
    if (input.op === 'careers') {
      const careers = (dynasty.careers ?? []).filter(c => careerSeat.test(c.seat))
        .map(({ seat, name, city, role }) => ({ seat, name, city, role }));
      return reply({ careers });
    }
    if (input.op === 'register') return binding?.room.historical ? campaignError(403) : reply({ people: dynasty.people ?? [] });
    if (input.op === 'peek') {
      const room = rooms.get(input.code);
      if (!room?.multiplayer || room.game) return campaignError(404);
      return reply({ seats: room.players.map(p => p.seat) });
    }

    function table(room: Room, player: Player, game: Front | null, fresh = false) {
      if (careerSeat.test(player.seat) !== !!game?.career) throw Error('INVALID_SEAT');
      const data: Table = {
        code: room.code, host: room.players[0] === player, seat: player.seat, multiplayer: room.multiplayer,
        players: room.players.map(({ seat, name }) => ({ seat, name })), atlas:room.dynasty.atlas, game,
        ...(room.historical ? {historical:true} : {}),
      };
      return reply({ table: data }, 200, fresh ? `${cookie}=${player.token}; Path=${campaignPath}; HttpOnly; SameSite=Strict` : undefined);
    }
    if (input.op === 'export') {
      if (!binding || binding.room.multiplayer || binding.room.code !== input.code) return campaignError(403);
      const { room, player } = binding, game = room.game;
      if (!game?.save || room.players.length !== 1) return campaignError(403);
      const front = game.view(player.seat, now);
      if (front.window !== input.window || (front.locked && front.phase !== 'end') ||
        front.phase === 'paused' || front.phase === 'waiting')
        return reply({ error: '进度尚未确认，请同步原局后再导出。' }, 409);
      const data = JSON.stringify(game.save(player.name));
      if (Buffer.byteLength(data) > maxSaveBytes) return reply({ error: '存档已超过可恢复的大小上限。' }, 413);
      const filename = `uncast-${room.historical ? 'historical' : 'yellow'}-${saveVersion}-w${front.week}.json`;
      const response = new Response(data, { headers: { ...headers, 'content-type': 'application/json',
        'content-disposition': `attachment; filename="${filename}"` } });
      room.last = now;
      return response;
    }
    if (input.op === 'import') {
      if (binding?.room.multiplayer) return reply({ error: '无法替换联机席位。' }, 403);
      if ((binding?.room.code ?? null) !== input.replace)
        return reply({ error: '当前绑定已变化，请同步后再确认替换。' }, 409);
      if (!binding && rooms.size >= maxRooms) return reply({ error: '房间已满，请稍后重试。' }, 503);
      const { seat, name, historical } = input.file;
      if (!dynasty.restore || !playable(dynasty, seat, historical)) return campaignError(400);
      const code = crypto.getRandomValues(new Uint8Array(16)).toHex().toUpperCase();
      if (rooms.has(code)) return campaignError(503);
      const player = { seat, name, token: crypto.randomUUID() };
      let room: Room, response: Response;
      try {
        const game = dynasty.restore(input.file);
        room = { code, multiplayer: false, players: [player], game, last: now, dynasty, historical };
        response = table(room, player, game.view(seat, now), true);
      } catch (error) {
        return reply({ error: error instanceof Error && error.message === 'RULESET_MISMATCH'
          ? '存档版本、模式或规则锁不匹配。' : '存档校验失败，文件损坏或进度无效。' }, 400);
      }
      // Publish only after restore, seat projection and response serialization all succeeded.
      if (binding) rooms.delete(binding.room.code);
      rooms.set(code, room);
      return response;
    }
    if (input.op === 'create' || input.op === 'join') {
      const { seat, name } = input;
      const target = input.op === 'join' ? rooms.get(input.code)?.dynasty ?? dynasty : dynasty;
      const allowCareer = input.op === 'create' && input.historical === true && !input.multiplayer;
      if (!playable(target, seat, allowCareer)) return campaignError(400);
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
    const saving = request.url === base + savePath;
    if (saving && (new URL(base).hostname !== '127.0.0.1' || !sameOrigin(request, base))) return campaignError(403);
    const body = await postJson(request, saving ? maxSaveBytes + 4096 : 4096);
    const input = body && (saving ? parseSave(body, Number(request.headers.get('content-length'))) : parse(body));
    if (!input) return saving ? reply({ error: '存档格式、版本或大小不正确。' }, 400) : campaignError(400);
    try {
      const root = join(import.meta.dir, '..');
      if (input.op === 'careers' || (input.op === 'create' && input.historical) || (input.op === 'import' && input.file.historical)) {
        if (!loadHistorical && load !== loadCampaign) return campaignError(400);
        historical ??= (loadHistorical ? loadHistorical(root) : loadCampaign(root, 'historical'))
          .catch(error => { historical = undefined; throw error; });
        return apply(await historical, input, cookie, token);
      }
      loading ??= load(root).catch(error => { loading = undefined; throw error; });
      // Finish all I/O before resolving the binding, checking the window and
      // calling the synchronous game. No await between validation and publication.
      return apply(await loading, input, cookie, token);
    } catch { return campaignError(500); }
  };
}
