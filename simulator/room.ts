import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {Room} from '../engine/core/room.ts';
import {parseScript} from '../protocol/validate.ts';
import {digest} from './cli.ts';
import {loadRuleset,parsePluginJson} from './loader.ts';

const host='127.0.0.1',maxBytes=16384;
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}});
const denied=()=>reply({error:'denied'},403);

// Only the host populates this binding. No seat, clock, archive, control endpoint
// or credential is accepted in a URL. A room object never receives a bearer.
export function roomHandler(room:Room,bindings:unknown,clock:()=>number=Date.now){
  if(!bindings||typeof bindings!=='object'||Array.isArray(bindings))throw Error('INVALID_BINDINGS');
  const seats=room.seatIds,keys=Object.keys(bindings),mapping=new Map<string,string>();
  for(const id of keys){
    const token=(bindings as Record<string,unknown>)[id];
    if(!seats.includes(id)||typeof token!=='string'||!/^[A-Za-z0-9_-]{32,128}$/.test(token)||mapping.has(token))throw Error('INVALID_BINDINGS');
    mapping.set(token,id);
  }
  if(!mapping.size||mapping.size!==seats.length)throw Error('INVALID_BINDINGS');
  return async (request:Request,port:number)=>{
    const authority=`${host}:${port}`,h=request.headers;
    if(!Number.isInteger(port)||port<1||port>65535||h.get('host')!==authority||request.url!==`http://${authority}/room`||
      request.method!=='POST'||h.has('origin')||h.has('forwarded')||h.has('x-forwarded-for')||h.has('x-forwarded-host'))return denied();
    const token=/^Bearer ([a-zA-Z0-9_-]{32,128})$/.exec(h.get('authorization')??'')?.[1];
    const seatId=token&&mapping.get(token);
    if(!seatId)return denied();
    const size=h.get('content-length');
    if(!size||!/^\d{1,5}$/.test(size)||Number(size)>maxBytes||h.has('transfer-encoding')||h.has('content-encoding')||
      !/^application\/json(?:;\s*charset=utf-8)?$/i.test(h.get('content-type')??''))return reply({error:'invalid'},400);
    try{
      const data=await request.arrayBuffer();
      if(data.byteLength!==Number(size))throw Error('INVALID_SIZE');
      const raw=parsePluginJson(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(data));
      return reply(room.receive(seatId,raw,clock()));
    }catch(error){
      if(error instanceof Error&&error.message==='ID_CONFLICT')return reply({error:'ID_CONFLICT'},409);
      return reply({error:'invalid'},400);
    }
  };
}

// Deliberately finite, explicit CLI only. Imports (including tests) never listen.
if(import.meta.main){
  try{
    const args=process.argv.slice(2);
    if(args.length!==1||!/^\d{1,5}$/.test(args[0]!)||Number(args[0])<100||Number(args[0])>60000)throw Error('DURATION_REQUIRED');
    const bindings=parsePluginJson(process.env.UNCAST_ROOM_SESSIONS??'null');
    const rules=await loadRuleset(process.cwd(),'standard',digest);
    const script=parseScript(parsePluginJson(await readFile(join(process.cwd(),'scenarios','court.json'),'utf8')));
    const room=Room.create({...script,intents:[],domains:['tactics']},rules,digest,Date.now());
    const handle=roomHandler(room,bindings);
    const server=Bun.serve({hostname:host,port:0,development:false,maxRequestBodySize:maxBytes,idleTimeout:5,
      fetch(request,server){
        if(server.requestIP(request)?.address!==host)return denied();
        return handle(request,server.port!);
      },error:()=>reply({error:'invalid'},400)});
    const timer=setInterval(()=>{if(!room.paused)room.tick(Date.now());},250);
    try{
      console.log(JSON.stringify({port:server.port}));
      await Bun.sleep(Number(args[0]));
    }finally{clearInterval(timer);await server.stop(true);room.close();}
  }catch{console.error('ROOM_UNAVAILABLE');process.exitCode=1;}
}
