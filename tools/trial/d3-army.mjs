// Draft 3: one target component, fixed BTL-010 receipts. Individual IDs are audit witnesses.
import assert from 'node:assert/strict';

const sum = xs => xs.reduce((a, b) => a + b, 0);
const div = (n, d) => Number(BigInt(n) / BigInt(d));
const round = (n, d) => div(2 * n + d, 2 * d);
const mass = xs => sum(xs.map(p => p.history.size));
const mean = (xs, field) => div(sum(xs.map(p => p[field])), xs.length);
const pool = (s, name = 'active') => s.people.filter(p => p.pool === name);
const counts = s => Object.fromEntries(['active', 'wounded', 'captured', 'dead', 'routed', 'deserted', 'civil'].map(k => [k, pool(s, k).length]));
const params = {firstMorale:50, train:5, trainGold:2, rest:8, restCap:70, restGold:1,
  weeks:2, healBase:2, index:1300, rallyGold:1, rallyMorale:10, ransom:7, muster:3};
const P = params;

// Inputs in stable key order; weights also serve as capacities on batch rows.
function split(n, weights) {
  if (!n) return weights.map(() => 0);
  const d = sum(weights);
  assert(d > 0);
  const out = weights.map(w => div(n * w, d));
  const order = weights.map((w, i) => ({i, r:n * w % d})).sort((a,b) => b.r - a.r || a.i - b.i);
  for (const {i} of order.slice(0, n - sum(out))) out[i]++;
  assert.equal(sum(out), n);
  return out;
}
function army(...rows) {
  const people = rows.flatMap(([batch, n, morale, training = 50, battles = 0, status = 'active']) =>
    Array.from({length:n}, (_, i) => ({id:`${batch}:${i}`, batch, morale, training, pool:status,
      history:new Set(Array.from({length:battles}, (_, j) => `${batch}:old${j}`)), flags:new Set(), progress:0, since:-1})));
  return {people, ids:people.map(p => p.id), initial:mass(people), credits:0, gold:1000, spent:0, enemy:0,
    paid:new Map(), receipts:new Map(), custody:new Set(), state:'active', checks:0};
}
function audit(s) {
  assert.deepEqual(s.people.map(p => p.id), s.ids);
  assert.equal(new Set(s.ids).size, s.ids.length);
  assert.equal(sum(Object.values(counts(s))), s.ids.length);
  const locations = new Map();
  for (const p of s.people) {
    if (locations.has(p.batch)) assert.equal(locations.get(p.batch), p.pool);
    locations.set(p.batch, p.pool);
  }
  assert.deepEqual(s.custody, new Set(pool(s,'captured').map(p => p.id)));
  assert.equal(mass(s.people), s.initial + s.credits); // includes frozen dead archives
  assert.equal(s.gold + s.spent + s.enemy, 1000);
  assert.equal(sum([...s.paid.values()]), 1000 - s.gold);
  assert(s.gold >= 0);
  for (const p of s.people) assert(p.morale >= 0 && p.morale <= 100 && p.training >= 0 && p.training <= 100);
}
function once(s, key, fn) {
  if (!s.receipts.has(key)) s.receipts.set(key, fn());
  audit(s);
  return s.receipts.get(key);
}
function pay(s, key, cost, dest = 'spent') {
  assert(!s.paid.has(key) && cost >= 0 && cost <= s.gold);
  s.paid.set(key, cost);
  s.gold -= cost;
  s[dest] += cost;
}
function hit(s, battle, key, loss, capture = false) {
  return once(s, `hit:${battle}:${key}`, () => {
    const active = pool(s);
    assert(loss <= active.length && (!capture || s.state === 'routing'));
    const ids = [...new Set(active.map(p => p.batch))].sort();
    const groups = ids.map(id => active.filter(p => p.batch === id));
    const losses = split(loss, groups.map(g => g.length));
    const [d, w, c] = split(loss, capture ? [300,500,200] : [300,700,0]);
    const dead = split(d, losses);
    const prisoners = split(c, losses.map((v,i) => v - dead[i]));
    const rows = groups.map((g,i) => {
      const serviceBatchId = ids[i];
      const wounded = losses[i] - dead[i] - prisoners[i];
      assert(wounded >= 0 && losses[i] <= g.length);
      if (losses[i]) for (const [j,p] of g.entries()) {
        p.flags.add(battle);
        p.pool = j < dead[i] ? 'dead' : j < dead[i] + prisoners[i] ? 'captured' : j < losses[i] ? 'wounded' : 'active';
        if (p.pool === 'captured') s.custody.add(p.id);
        if (p.pool !== 'active') { p.since = s.week; p.progress = 0; }
        if (Math.max(dead[i], prisoners[i], wounded) < g.length)
          p.batch = `${serviceBatchId}/${battle}:${key}/${p.pool}`;
      }
      return {serviceBatchId, loss:losses[i], dead:dead[i], wounded, captured:prisoners[i], remaining:g.length-losses[i]};
    });
    assert.equal(sum(rows.map(r => r.wounded)), w);
    return rows;
  });
}
function finish(s, battle) {
  for (const p of s.people) if (p.pool !== 'dead' && p.flags.has(battle) && !p.history.has(battle)) {
    p.history.add(battle);
    s.credits++;
  }
  audit(s);
}
function mix(xs) {
  const m = mean(xs, 'morale');
  assert(xs.every(p => p.morale > 0));
  for (const p of xs) p.morale = m;
  return m;
}
// W5: eligibility is a frozen W0 assignment + W2 and safety facts. No W4 retry.
function progress(s, week, eligible = true) {
  return once(s, `care:${week}`, () => {
    for (const p of s.people) if (eligible && ['routed','wounded'].includes(p.pool) && p.since < week) {
      p.progress = Math.min(p.progress + 1, P.weeks * (p.pool === 'wounded' && !p.morale ? 2 : 1));
      p.last = week;
    }
  });
}
// One whole homogeneous pool per order in these fixtures. W0 failure consumes no people or money.
function admit(s, week, from, order, approved = true) {
  return once(s, `W0:${order}`, () => {
    const xs = pool(s, from), n = xs.length;
    if (!approved || !n || xs.some(p => p.since >= week)) return 0;
    const wounded = from === 'wounded', captive = from === 'captured';
    const rally = !xs[0].morale && !captive && from !== 'civil';
    if ((wounded || rally) && xs.some(p => p.last >= week || p.progress < P.weeks * (Number(wounded) + Number(rally)))) return 0;
    const cost = from === 'civil' ? n * P.muster : captive ? P.ransom :
      (wounded ? round(n * P.healBase * P.index, 1000) : 0) + (rally ? n * P.rallyGold : 0);
    if (s.gold < cost) return 0;
    pay(s, order, cost, captive ? 'enemy' : 'spent');
    for (const p of xs) {
      if (captive) assert(s.custody.delete(p.id));
      if (from === 'civil' && !p.retired) p.morale = P.firstMorale;
      if (rally) p.morale = P.rallyMorale;
      p.pool = p.morale ? 'active' : 'routed';
      p.since = week;
      p.progress = 0;
    }
    if (pool(s).length) { mix(pool(s)); s.state = 'active'; }
    return n;
  });
}
function upkeep(s, week, mode, safe = true, fed = true) {
  return once(s, `upkeep:${week}`, () => {
    const xs = pool(s), train = mode === 'train';
    const cost = xs.length * (train ? P.trainGold : P.restGold);
    if (!safe || !fed || !xs.length || cost > s.gold || xs.every(p => train ? p.training === 100 : p.morale >= P.restCap)) return 0;
    pay(s, `upkeep:${week}`, cost);
    for (const p of xs) {
      if (train) p.training = Math.min(100, p.training + P.train);
      else p.morale += Math.min(P.rest, Math.max(0, P.restCap - p.morale));
    }
    return cost;
  });
}

function case11() {
  const s = army(['b',10,40,50,1], ['a',10,40,50,1]);
  s.week = 0;
  const rows = hit(s,'A','one',1);
  assert.deepEqual(rows.map(r => [r.serviceBatchId,r.wounded]), [['a',1],['b',0]]);
  finish(s,'A');
  hit(s,'A','one',1); finish(s,'A');
  const active = pool(s), battleMass = mass(active), wrong = 2 * active.length;
  const before = {active:active.length, wounded:pool(s,'wounded').length, battleMass, woundMass:mass(pool(s,'wounded'))};
  assert.deepEqual(before, {active:19,wounded:1,battleMass:28,woundMass:2});
  assert.deepEqual([div(wrong,19),div(battleMass,19)], [2,1]);
  progress(s,1); progress(s,1);
  assert.equal(admit(s,2,'wounded','early'),0);
  progress(s,2);
  for (let i=0;i<2;i++) { admit(s,3,'wounded','heal'); finish(s,'A'); }
  assert.deepEqual([pool(s).length,mass(pool(s)),s.credits,s.spent],[20,30,10,3]);
  return {wrongComponentMass:wrong, rows, before, afterMass:mass(pool(s)), paid:s.spent};
}
function route(phase, enabled, receiver) {
  const s = army(['a',100,phase === 'W5' ? 6 : 8]);
  s.week = 0;
  if (phase === 'W5') for (const [i,p] of pool(s).entries()) {
    if (i < round(100*40,1000)) p.pool = 'deserted';
    p.batch += '/siege/' + p.pool;
  }
  for (const p of pool(s)) p.morale -= phase === 'W5' ? 6 : 8;
  assert(pool(s).every(p => !p.morale));
  s.state = 'routing';
  const window = phase === 'W4' && enabled;
  const pursuers = new Set();
  function intent(kind, actor) {
    if (!window || s.state !== 'routing' || kind !== 'pursue' || pursuers.has(actor)) return 0;
    pursuers.add(actor);
    return hit(s,'R',actor,11,receiver)[0].loss;
  }
  assert.equal(intent('normal','x'),0);
  const loss = intent('pursue','y');
  assert.equal(intent('pursue','y'),0);
  const close = () => once(s,'exit:R', () => {
    s.state = 'exited';
    for (const p of pool(s)) { p.pool = 'routed'; p.since = 0; }
    if (receiver) s.checks++;
    return Number(receiver && 600 - 3*80 + 100*pursuers.size >= 500);
  });
  const commander = close(); close();
  assert.equal(intent('pursue','z'),0);
  assert.equal(s.checks,Number(receiver));
  if (phase === 'W4') finish(s,'R');
  return {s, result:{...counts(s),loss,commander,checks:s.checks,credits:s.credits}};
}
function case12() {
  const off = route('W4',false,true).result, noCaptor = route('W4',true,false).result;
  const siege = route('W5',true,false).result;
  const {s,result:on} = route('W4',true,true);
  assert.deepEqual([off.routed,off.loss,off.captured],[100,0,0]);
  assert.deepEqual([on.routed,on.dead,on.wounded,on.captured,on.credits],[89,3,6,2,97]);
  assert.deepEqual([noCaptor.wounded,noCaptor.captured,noCaptor.checks],[8,0,0]);
  assert.deepEqual([siege.deserted,siege.routed,siege.loss,siege.credits],[4,96,0,0]);
  progress(s,0);
  assert.equal(admit(s,1,'captured','unsigned',false),0);
  for (let i=0;i<2;i++) admit(s,1,'captured','ransom');
  assert.deepEqual([s.enemy,s.custody.size,pool(s,'routed').length],[7,0,91]);
  progress(s,1,false); progress(s,2);
  assert.equal(admit(s,3,'routed','short'),0);
  assert.equal(pool(s).length,0);
  progress(s,3);
  for (let i=0;i<2;i++) assert.equal(admit(s,4,'routed','rally'),91);
  assert.equal(admit(s,4,'routed','again'),0);
  assert.equal(admit(s,4,'wounded','healOnly'),0);
  progress(s,4); progress(s,5);
  admit(s,6,'wounded','healRally'); finish(s,'R'); audit(s); audit(s);
  assert.deepEqual([pool(s).length,mean(pool(s),'morale'),mass(pool(s)),s.spent,s.enemy,s.gold],[97,10,97,113,7,880]);
  return {off,on,noCaptor,siege,returned:{people:pool(s).length,morale:mean(pool(s),'morale'),mass:mass(pool(s)),spent:s.spent,ransom:s.enemy,gold:s.gold}};
}
function campaigns(rest, gap = 1) {
  const s = army(['a',100,60]);
  const trace = [];
  for (const [week,battle] of [[0,'A'],[gap+1,'B']]) {
    s.week = week;
    for (const p of pool(s)) p.morale -= 8; // one ordinary flanking fact per war
    hit(s,battle,'one',10); finish(s,battle); finish(s,battle);
    assert.equal(upkeep(s,week,'rest',false),0);
    trace.push([pool(s).length,mean(pool(s),'morale'),mass(pool(s))]);
    if (rest && !week) { upkeep(s,1,'rest'); upkeep(s,1,'rest'); }
  }
  assert.deepEqual(trace,[[90,52,90],[80,rest ? 52 : 44,160]]);
  assert.deepEqual([mass(pool(s,'wounded')),s.credits,s.spent],[21,184,rest ? 90 : 0]);
  return {gap,trace,woundedMass:mass(pool(s,'wounded')),paid:s.spent};
}
function reform() {
  const poor = army(['new',334,0,20,0,'civil']);
  assert.equal(admit(poor,0,'civil','shortGold'),0);
  assert.deepEqual([pool(poor,'civil').length,poor.gold],[334,1000]);
  const s = army(['old',60,20,80,3],['new',40,0,20,0,'civil']);
  for (let i=0;i<2;i++) admit(s,0,'civil','new');
  const xs = pool(s), morale = mean(xs,'morale');
  assert.deepEqual([morale,mean(xs,'training'),mass(xs),s.spent],[32,56,180,120]);
  const left = xs.filter((_, i) => i % 10 < 3), right = xs.filter((_, i) => i % 10 >= 3);
  assert.equal(mix(left),32); assert.equal(mix(right),32); assert.equal(mix(xs),32);
  const v = army(['v',10,20,80,3]);
  for (const p of pool(v)) { p.pool='civil'; p.retired=true; p.since=0; }
  audit(v);
  assert.equal(admit(v,0,'civil','same'),0);
  admit(v,4,'civil','remuster'); admit(v,4,'civil','remuster');
  assert.deepEqual([mean(pool(v),'morale'),mass(pool(v)),v.spent],[20,30,30]);
  const training = army(['t',10,68,65]), rest = army(['r',10,68,65]);
  upkeep(training,0,'train'); upkeep(training,0,'rest');
  upkeep(rest,0,'rest',true,false); assert.equal(rest.spent,0);
  upkeep(rest,1,'rest'); upkeep(rest,2,'rest');
  const row = a => [mean(pool(a),'training'),mean(pool(a),'morale'),a.spent];
  assert.deepEqual([row(training),row(rest)],[[70,68,20],[65,70,10]]);
  return {morale,mass:mass(xs),paid:s.spent,remuster:row(v),train:row(training),rest:row(rest)};
}
const result = {params,case11:case11(),case12:case12(),continuous:campaigns(false,0),idle:campaigns(false),rested:campaigns(true),reform:reform()};
console.log(JSON.stringify(result, (_, v) => { if (typeof v === 'number') assert(Number.isSafeInteger(v)); return v; }));
