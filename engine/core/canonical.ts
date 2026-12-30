// One portable byte order. JSON object enumeration would reorder numeric-looking keys.
const encoder=new TextEncoder();
export function compare(a:string,b:string):number {
  if(a===b)return 0;
  // UTF-8 respects scalar order. Compare common BMP keys without allocating
  // two byte arrays per sort comparison; preserve encoder semantics for surrogates.
  const n=Math.min(a.length,b.length);
  for(let i=0;i<n;i++){
    const left=a.charCodeAt(i),right=b.charCodeAt(i);
    if((left>=0xd800&&left<=0xdfff)||(right>=0xd800&&right<=0xdfff))break;
    if(left!==right)return left-right;
    if(i===n-1)return a.length-b.length;
  }
  const x=encoder.encode(a),y=encoder.encode(b);
  for(let i=0;i<Math.min(x.length,y.length);i++)if(x[i]!==y[i])return x[i]!-y[i]!;
  return x.length-y.length;
}
export function canonical(value:unknown):string {
  const path=new Set<object>();
  function encode(v:unknown):string {
    if(v===null||typeof v==='boolean')return JSON.stringify(v);
    if(typeof v==='string'&&!/[\uD800-\uDFFF]/u.test(v))return JSON.stringify(v);
    if(typeof v==='number'&&Number.isSafeInteger(v)&&!Object.is(v,-0))return String(v);
    if(!v||typeof v!=='object'||path.has(v))throw Error('NON_CANONICAL');
    path.add(v);
    let out:string;
    if(Array.isArray(v)){
      if(Object.keys(v).length!==v.length)throw Error('SPARSE_ARRAY');
      out='['+Array.from(v,encode).join(',')+']';
    }else{
      if(Object.getPrototypeOf(v)!==Object.prototype&&Object.getPrototypeOf(v)!==null)throw Error('NON_RECORD');
      const r=v as Record<string,unknown>,keys=Object.keys(r).sort(compare);
      if(Reflect.ownKeys(r).length!==keys.length)throw Error('NON_DATA_KEY');
      out='{'+keys.map(k=>encode(k)+':'+encode(r[k])).join(',')+'}';
    }
    path.delete(v);return out;
  }
  return encode(value);
}
export function deepFreeze<T>(v:T):T {
  if(v!==null&&typeof v==='object'&&!Object.isFrozen(v)) {
    Object.freeze(v);
    for(const x of Object.values(v))deepFreeze(x);
  }
  return v;
}
