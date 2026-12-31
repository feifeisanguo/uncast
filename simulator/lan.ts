import { isIPv4 } from 'node:net';
import { parseArgs } from 'node:util';
import { campaignError, campaignPath, createCommons, headers, sameOrigin, type CommonsOptions } from './commons.ts';
import { webAssets } from './web-assets.ts';

function privateAddress(host: string) {
  if (!isIPv4(host)) return false;
  const [first, second] = host.split('.').map(Number);
  return first === 10 || (first === 172 && second! >= 16 && second! <= 31) || (first === 192 && second === 168);
}

function validate(host: string, port: number) {
  if (!privateAddress(host) || !Number.isSafeInteger(port) || port < 1 || port > 65535) throw Error('地址或端口无效。');
}

export function parseLanArgs(args: string[]) {
  const { values } = parseArgs({ args, strict: true, allowPositionals: false, options: {
    host: { type: 'string', multiple: true }, port: { type: 'string', multiple: true },
  } });
  const host = values.host?.[0] ?? '', raw = values.port?.[0] ?? '5180';
  if (values.host?.length !== 1 || (values.port?.length ?? 0) > 1 || !/^[1-9]\d{0,4}$/.test(raw)) throw Error('参数无效。');
  const port = Number(raw);
  validate(host, port);
  return { host, port };
}

// Separate router, not a filtered proxy to the teaching or room server.
export async function createLanApp(host: string, port: number, options: CommonsOptions = {}) {
  validate(host, port);
  const base = port === 80 ? `http://${host}` : `http://${host}:${port}`;
  const campaign = createCommons(options), assets = await webAssets();
  const home = assets.get('/')!, html = await home.text();
  if (!html.includes('<head>')) throw Error('页面不可用。');
  const page = new Blob([html.replace('<head>', '<head><meta name="campaign-only" content="true">')], { type: home.type });
  return (request: Request, remote: string | null) => {
    if (!remote || !privateAddress(remote) || !sameOrigin(request, base)) return campaignError(403);
    const path = request.url.slice(base.length);
    if (path === campaignPath) return campaign(request, base, port);
    const file = path === '/' ? page : assets.get(path);
    if (!file) return campaignError(404);
    return request.method === 'GET' ? new Response(file, { headers }) : campaignError(405);
  };
}

export async function startLanServer(host: string, port = 5180) {
  const handle = await createLanApp(host, port);
  return Bun.serve({
    hostname: host, port, development: false, maxRequestBodySize: 1024 * 1024, idleTimeout: 10,
    fetch(request, server) { return handle(request, server.requestIP(request)?.address ?? null); },
    error: () => campaignError(500),
  });
}

if (import.meta.main) {
  try {
    const { host, port } = parseLanArgs(process.argv.slice(2));
    await startLanServer(host, port);
    console.log(`主剧本：http://${host}:${port}（仅限可信局域网）`);
  } catch {
    console.error('无法启动。请指定本机内网 IPv4 和可用端口：bun run lan --host 局域网IP --port 5180');
    process.exitCode = 1;
  }
}
