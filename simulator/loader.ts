import {lstat,readFile,readdir,realpath} from 'node:fs/promises';
import {join} from 'node:path';
import type {CompiledRuleset,Digest,PluginPack} from '../protocol/plugin.ts';
import {compileRuleset} from '../engine/plugin-host/compiler.ts';
import {check,presetName,validateManifest,validatePreset} from '../engine/plugin-host/validation.ts';

// JSON.parse checks the grammar, but loses duplicate keys and rounds numeric tokens.
// Scan whole string tokens (including escapes), not apparent braces or keys inside them.
export function parsePluginJson(text:string):unknown {
  const value:unknown=JSON.parse(text);
  const objects:Set<string>[]=[];
  const tokens=/"(?:[^"\\]|\\.)*"(\s*:)?|[{}]|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
  for(const [token,colon] of text.matchAll(tokens)) {
    if(token==='{')objects.push(new Set());
    else if(token==='}')objects.pop();
    else if(colon) {
      const key:string=JSON.parse(token.slice(0,-colon.length));
      const keys=objects[objects.length-1]!;
      check(!keys.has(key),`DUPLICATE_JSON_KEY: ${key}`);
      keys.add(key);
    }else if(token[0]!=='"') {
      const n=Number(token);
      check(Number.isSafeInteger(n) && String(n)===token,'INVALID_JSON_INTEGER');
    }
  }
  return value;
}

// The root is supplied by the host. Inspect each component below it, not only the leaf.
async function directory(parent:string,name:string):Promise<string> {
  const path=join(parent,name), stat=await lstat(path);
  check(!stat.isSymbolicLink() && stat.isDirectory(),`INVALID_DIRECTORY: ${path}`);
  return path;
}

async function json(base:string,entry:string):Promise<unknown> {
  const parts=entry.split('/'), name=parts.pop()!;
  for(const part of parts)base=await directory(base,part);
  const path=join(base,name), stat=await lstat(path);
  check(!stat.isSymbolicLink() && stat.isFile(),`INVALID_FILE: ${path}`);
  const text=new TextDecoder('utf-8',{fatal:true}).decode(await readFile(path));
  try { return parsePluginJson(text); }
  catch(error) { throw Error(`${path}: ${String(error)}`,{cause:error}); }
}

export async function loadRuleset(root:string,presetId:string,digest:Digest):Promise<CompiledRuleset> {
  presetName(presetId);
  const base=await realpath(root);
  const preset=await json(await directory(base,'presets'),`${presetId}.json`);
  validatePreset(preset);
  check(preset.id===presetId,'PRESET_ID_MISMATCH');
  const plugins=await directory(base,'plugins'), packs:PluginPack[]=[];
  for(const dir of await readdir(plugins,{withFileTypes:true})) {
    check(!dir.isSymbolicLink(),`PLUGIN_LINK: ${dir.name}`);
    if(!dir.isDirectory())continue;
    const path=await directory(plugins,dir.name);
    if(!(await readdir(path)).includes('manifest.json'))continue;
    const manifest=await json(path,'manifest.json');
    validateManifest(manifest);
    const files:PluginPack['files']={};
    for(const {entry} of Object.values(manifest.modules))files[entry]=await json(path,entry);
    packs.push({manifest,files});
  }
  return compileRuleset(packs,preset,digest);
}
