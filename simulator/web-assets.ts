import { watch } from 'node:fs';
import { build } from 'vite';
import { webConfig } from '../vite.config.ts';

// The browser can only read this build's output. No publicDir, source serving,
// filesystem fallback, Vite network listener, or proxy to the room endpoint.
async function compile() {
  const config = webConfig();
  const result = await build({
    ...config, configFile: false, logLevel: 'error',
    build: { ...config.build, write: false, watch: null },
  });
  if (Array.isArray(result) || !('output' in result)) throw Error('UNEXPECTED_WEB_OUTPUT');
  const files = new Map<string, Blob>();
  for (const output of result.output) {
    const name = output.fileName;
    const type = name === 'index.html' ? 'text/html' : name === 'style.css' ? 'text/css' :
      name === 'landscape.svg' ? 'image/svg+xml' :
      name === 'app.js' || /^assets\/[\w.-]+\.js$/.test(name) ? 'text/javascript' : null;
    if (!type) throw Error(`UNEXPECTED_WEB_ASSET: ${name}`);
    const source = output.type === 'chunk' ? output.code : output.source;
    files.set(name === 'index.html' ? '/' : '/' + name,
      new Blob([typeof source === 'string' ? source : new Uint8Array(source)], { type: type + '; charset=utf-8' }));
  }
  for (const path of ['/', '/app.js', '/style.css', '/landscape.svg']) {
    if (!files.has(path)) throw Error(`MISSING_WEB_ASSET: ${path}`);
  }
  return files;
}

// One immutable build per process, shared by independent local test listeners.
let cached: ReturnType<typeof compile> | undefined;
export function webAssets() {
  return cached ??= compile().catch(error => { cached = undefined; throw error; });
}

// Only the interactive CLI watches files. Rebuild on the next page load without
// restarting the host or discarding the current teaching session.
export function watchWeb(root: string) {
  return watch(root, { recursive: true, persistent: false }, (_event, name) => {
    if (!name || /\.(?:vue|ts|html|css|svg)$/.test(name)) cached = undefined;
  });
}
