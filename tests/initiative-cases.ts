// JSON fixtures shared by the script tests and independent draft 2020-12 Schema checks.
const a={unitId:'A',recon:2,terrainPrep:2,commandPrep:3};
const b={unitId:'B',recon:3,terrainPrep:2,commandPrep:2};
export const invalidInitiatives:unknown[]=[
  null,false,{},[],[null,b],[a,a,b],[{...a,unitId:'not an id'},b],
  [{...a,price:40},b],[{...a,order:'attacker'},b],
];
for(const key of Object.keys(a)){
  invalidInitiatives.push([Object.fromEntries(Object.entries(a).filter(([k])=>k!==key)),b]);
}
for(const key of ['recon','terrainPrep','commandPrep']){
  for(const value of [-1,101,2.5,'2',null,true])invalidInitiatives.push([{...a,[key]:value},b]);
}
