import {posix} from 'node:path';

// The tool reads source strings, never imports the modules it is checking.
// Bun's TS parser ignores `import type` but includes re-exports and bare imports.
export function checkDependencies(sources:ReadonlyMap<string,string>){
  const parser=new Bun.Transpiler({loader:'ts'});
  const graph=new Map<string,string[]>();
  for(const [file,src] of sources){
    const deps=new Set<string>();
    for(const {path,kind} of parser.scanImports(src)){
      const target=posix.join(posix.dirname(file),path);
      const edge=`${file} -> ${target}`;
      if(kind!=='import-statement'||!path.startsWith('.')||!sources.has(target))throw Error('Not a static local dependency: '+edge);
      if(file.startsWith('protocol/')&&!target.startsWith('protocol/'))throw Error('Reverse protocol dependency: '+edge);
      if(/^engine\/(rules|domain)\//.test(file)&&/^engine\/core\/(kernel|front|room|modules|visibility|waves|transaction)\.ts$/.test(target)){
        throw Error('Domain imports orchestration: '+edge);
      }
      deps.add(target);
    }
    graph.set(file,[...deps].sort());
  }
  const done=new Set<string>(),path:string[]=[];
  function visit(file:string){
    if(done.has(file))return;
    const start=path.indexOf(file);
    if(start>=0)throw Error('Runtime cycle: '+[...path.slice(start),file].join(' -> '));
    path.push(file);
    for(const dep of graph.get(file)!)visit(dep);
    path.pop();done.add(file);
  }
  for(const file of [...graph.keys()].sort())visit(file);
  return done.size;
}
