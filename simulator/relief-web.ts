import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { watchWeb, webAssets } from './web-assets.ts';
import { parseArgs } from 'node:util';
import { parseScript } from '../protocol/validate.ts';
import type { ReliefOrder, ReliefRestart } from '../web/contract.ts';
import { maxSaveBytes, savePath } from '../web/campaign.ts';
import { createReplayCatalog } from './atlas.ts';
import { campaignError, campaignPath, createCommons, headers, postJson, sameOrigin, sessionToken, type CommonsOptions } from './commons.ts';
import { createMandateDesk } from './mandate-desk.ts';
import { digest } from './cli.ts';
import { loadRuleset, parsePluginJson } from './loader.ts';
import { ReliefFailure, ReliefSession, type ReliefEngine } from './relief-session.ts';

const host = '127.0.0.1', root = join(import.meta.dir, '..'), web = join(root, 'web');
const ttl = 3600_000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const failure = (error: string, status: number) => Response.json({ error }, { status, headers });
const denied = () => failure('denied', 403);
const invalid = (status = 400) => failure('invalid', status);
const unavailable = () => failure('INTERNAL_ERROR', 500);

function command(body: Record<string, unknown>): ReliefOrder | ReliefRestart | null {
  const { id, windowId, amount } = body;
  if (!Object.hasOwn(body, 'windowId') || typeof windowId !== 'string' || !uuid.test(windowId)) return null;
  const size = Object.keys(body).length;
  if (size === 1) return { windowId };
  if (size !== 3 || !Object.hasOwn(body, 'id') || !Object.hasOwn(body, 'amount') || typeof id !== 'string' || !uuid.test(id) ||
    (amount !== null && (typeof amount !== 'number' || !Number.isSafeInteger(amount)))) return null;
  return { id, windowId, amount };
}

interface StoredSession { relief: ReliefSession; last: number }
interface Options { maxSessions?: number; engine?: ReliefEngine; commons?: CommonsOptions }

// Each listener owns its own bounded set of one-month worlds. Imports never listen.
export async function createReliefApp({ maxSessions = 128, engine, commons }: Options = {}) {
  const campaign = createCommons(commons);
  if (!Number.isSafeInteger(maxSessions) || maxSessions < 1 || maxSessions > 1024) throw Error('INVALID_SESSION_LIMIT');
  const [rules, source] = await Promise.all([
    loadRuleset(root, 'standard', digest),
    readFile(join(root, 'scenarios', 'relief.json'), 'utf8').then(raw => parseScript(parsePluginJson(raw))),
    webAssets(),
  ]);
  const replays = createReplayCatalog(root);
  const mandate = createMandateDesk(rules, maxSessions, ttl);
  function bindMandate(cookie: string) {
    const { key, view } = mandate.bind();
    return Response.json(view, { headers: {
      ...headers, 'set-cookie': `${cookie}=${key}; Path=/api/mandate; HttpOnly; SameSite=Strict`,
    } });
  }
  const sessions = new Map<string, StoredSession>();
  function lookup(token: string) {
    const stored = sessions.get(token);
    return stored && Date.now() - stored.last < ttl ? stored : undefined;
  }
  function touch(token: string, relief: ReliefSession) {
    sessions.delete(token);
    if (sessions.size >= maxSessions) sessions.delete(sessions.keys().next().value!);
    sessions.set(token, { relief, last: Date.now() });
  }

  function bind(cookie: string) {
    const fresh = crypto.randomUUID(), relief = new ReliefSession(rules, source, engine);
    const response = Response.json(relief.view(), {
      headers: { ...headers, 'set-cookie': `${cookie}=${fresh}; Path=/; HttpOnly; SameSite=Strict` }
    });
    touch(fresh, relief);
    return response;
  }

  return async (request: Request, port: number, remote: string | null): Promise<Response> => {
    const authority = `${host}:${port}`, base = port === 80 ? `http://${host}` : `http://${authority}`;
    const origin = request.headers.get('origin'), path = request.url.slice(base.length), method = request.method;
    if (remote !== host || !sameOrigin(request, base)) {
      return new URL(request.url).pathname === campaignPath ? campaignError(403) : denied();
    }
    if (path === campaignPath || path === savePath) return campaign(request, base, port);
    if (!path.startsWith('/api/')) {
      const file = (await webAssets()).get(path);
      if (!file) return invalid(404);
      return method === 'GET' ? new Response(file, { headers }) : invalid(405);
    }
    try {
      const replay = replays.get(path);
      if (replay) return method === 'GET' ? Response.json(await replay(), { headers }) : invalid(405);
      if (path.startsWith('/api/mandate/')) {
        const cookie = `mandate_session_${port}`, key = sessionToken(request, cookie);
        if (path === '/api/mandate/view') {
          if (method !== 'GET') return invalid(405);
          if (key === undefined) return bindMandate(cookie);
          const view = mandate.current(key);
          return view ? Response.json(view, { headers }) : failure('SESSION_EXPIRED', 410);
        }
        if (!['/api/mandate/answer', '/api/mandate/restart', '/api/mandate/new'].includes(path)) return invalid(404);
        if (method !== 'POST') return invalid(405);
        if (origin !== base || !key || !uuid.test(key)) return denied();
        const body = await postJson(request);
        if (!body) return invalid();
        if (path === '/api/mandate/new') {
          if (Object.keys(body).length) return invalid();
          return mandate.current(key) ? denied() : bindMandate(cookie);
        }
        const result = mandate.apply(key, path === '/api/mandate/answer' ? 'answer' : 'restart', body);
        if (result === 'expired') return failure('SESSION_EXPIRED', 410);
        if (result === 'invalid') return invalid();
        if (result === 'closed') return failure('WINDOW_CLOSED', 409);
        return Response.json(result, { headers });
      }
      if (!['/api/view', '/api/order', '/api/restart', '/api/receipt', '/api/new'].includes(path)) return invalid(404);
      const cookie = `relief_session_${port}`, token = sessionToken(request, cookie);
      if (path === '/api/view') {
        if (method !== 'GET') return invalid(405);
        if (token === undefined) return bind(cookie);
        const found = lookup(token);
        if (!found) return failure('SESSION_EXPIRED', 410);
        touch(token, found.relief);
        return Response.json(found.relief.view(), { headers });
      }
      if (method !== 'POST') return invalid(405);
      if (origin !== base || !token || !uuid.test(token)) return denied();
      const opening = path === '/api/new';
      const active = lookup(token);
      if (opening ? active : !active) return denied();
      const body = await postJson(request);
      // Recheck the binding after the asynchronous body read. Only /new can
      // replace a missing binding, and it must never reset a live session.
      const stored = lookup(token);
      if (opening) {
        if (stored) return denied();
        return body && Object.keys(body).length === 0 ? bind(cookie) : invalid();
      }
      if (!stored) return denied();
      const decision = body && command(body);
      if (!decision) return invalid();
      if (path === '/api/receipt') {
        if ('id' in decision && decision.amount !== null && decision.amount < 1) return invalid();
        return Response.json(stored.relief.receipt(decision), { headers });
      }
      const order = 'id' in decision;
      if (order !== (path === '/api/order')) return invalid();
      const view = order ? stored.relief.order(decision) : stored.relief.restart(decision.windowId);
      touch(token, stored.relief);
      return Response.json(view, { headers });
    } catch (error) {
      return error instanceof ReliefFailure ? failure(error.code, error.status) : unavailable();
    }
  };
}

export async function startReliefServer(port = 5173, options: Options = {}) {
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw Error('INVALID_PORT');
  const handle = await createReliefApp(options);
  return Bun.serve({
    // Only the local import envelope may exceed the normal 4 KiB JSON limit.
    hostname: host, port, development: false, maxRequestBodySize: maxSaveBytes + 8192, idleTimeout: 10,
    fetch(request, server) {
      if (request.method === 'POST' && new URL(request.url).pathname === savePath) server.timeout(request, 255);
      return handle(request, server.port!, server.requestIP(request)?.address ?? null);
    },
    error: unavailable,
  });
}

if (import.meta.main) {
  let portLabel = '5173';
  try {
    const { values } = parseArgs({
      args: process.argv.slice(2), strict: true, allowPositionals: false,
      options: { port: { type: 'string' } }
    });
    const raw = values.port ?? process.env.PORT ?? '5173';
    portLabel = raw;
    if (!/^(0|[1-9]\d{0,4})$/.test(raw)) throw Error('INVALID_PORT');
    const server = await startReliefServer(Number(raw));
    watchWeb(web);
    console.log(`http://${host}:${server.port}`);
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === 'EADDRINUSE') {
      console.error(`端口 ${portLabel} 已被占用。请关闭占用它的程序，或换一个端口：bun run dev --port 5174`);
    } else {
      console.error(`RELIEF_UNAVAILABLE: ${error instanceof Error ? error.message : String(error)}`);
    }
    process.exitCode = 1;
  }
}
