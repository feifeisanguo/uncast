// Draft2 pressure fixture, not a world reducer. All amounts are nonnegative integers.
import assert from 'node:assert/strict';

function div(n, d) {
  assert(Number.isSafeInteger(n) && n >= 0 && Number.isSafeInteger(d) && d > 0);
  return Number(BigInt(n) / BigInt(d));
}
const round = (n, d) => div(2 * n + d, 2 * d);
const ceil = (n, d) => div(n + d - 1, d);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const sum = xs => xs.reduce((a, b) => a + b, 0);
const months = [12, 36, 60, 120, 240];
const policies = { develop: [1200, 1200, 900], attack: [1000, 900, 1300], manual: [1000, 1000, 1000] };
const trial = {
  residents: 50500, publicMorale: 80, security: 70, politics: 90, morale: 72, gold: 400,
  rationRate: 30, desertionRate: 40, goldPerRecruit: 1, wageRates: [12, 24], targets: [1500, 4500],
  birthRate: 2, deathRate: 1, frontDeathRate: 1, retirementRate: 5, serviceDeathRate: 6,
  shipmentLimit: 34, bufferWeeks: 6, freightLoss: 50, farmFloor: 4, raidDamage: 3, repair: 1,
  cutWeeks: [4, 5, 6], siegeWeeks: [5, 6], policies
};
// Unique spokes from A. One terrain segment on each spoke, no other hazards.
const map = [
  ['A', 0, 0, 95, 45, 300, 300], ['B', 2, 0, 68, 35, 300, 100],
  ['C', 3, 30, 50, 25, 300, 100], ['D', 4, 40, 34, 22, 1400, 100],
  ['E', 6, 50, 24, 18, 1900, 100], ['F', 9, 40, 18, 15, 2400, 100]
].map(([id, weeks, penalty, farm, commerce, troops, grain]) => ({ id, weeks, penalty, farm, commerce, troops, grain }));
const scenarios = [
  ['peace', '', 'BDF'], ['war', 'F', 'BDF'], ['multi', 'DEF', 'BDF'],
  ['central', 'DEF', '', 80, 40, 2], ['local', 'DEF', 'BCDEF'], ['vacant', 'DEF', ''],
  ['warNoFreight', 'F', 'BDF', 60, 0, 1, false], ['warOpen', 'F', 'BDF', 60, 0, 1, true, false]
].map(([name, fronts, governors, clarity = 60, road = 0, commandSpeed = 1, freight = true, cuts = true]) =>
  ({ name, fronts, governors, clarity, road, commandSpeed, freight, cuts }));

// GOV-001/002. Static seats. Risk is counted only in a vacuum week.
function combine(factors) {
  const n = factors.reduce((p, x) => p * BigInt(x), 1n);
  assert(n <= 2n ** 63n - 1n);
  return clamp(Number((n + 500000000000n) / 1000000000000n), 250, 1000);
}
function govern(c, config, open, siege) {
  const local = round(6 * c.publicMorale + 4 * trial.security, 10);
  const ability = c.id === 'A' ? trial.politics : c.remote ? local : round(8 * trial.politics + 2 * local, 10);
  const attitude = (c.remote ? -50 : 0) - 50 * Number(c.alienation >= 40);
  const execution = clamp(600 + 4 * ability + attitude + (config.clarity >= 80 ? 30 : 0), 300, 1100);
  const distance = c.remote ? [1000,950,920,890,860,830,830,790,790,790,750,750,750][c.commandWeeks] : 1000;
  const factors = !open || !distance ? null : [distance, clamp(1000 - c.penalty + config.road, 600, 1000),
    1000 - 150 * c.front, execution,
    clamp(1000 - 100 * c.front - 150 * siege - 80 * c.short - 50 * (c.publicMorale < 30), 550, 1000)];
  const efficiency = factors ? combine(factors) : 250;
  const action = efficiency < 400 ? 0 : efficiency >= 850 ? 1000 : efficiency;
  const base = efficiency < 400 ? 6 : !c.remote || efficiency >= 850 ? 0 : efficiency < 650 ? 3 : 1;
  return { ability, factors, efficiency, action, base };
}
function pressure(base, risk) { return base ? 2 * (base + risk) : 0; }
function increase(samples) {
  assert.equal(samples.length, 4);
  return ceil(sum(samples), 8);
}
const quota = ability => Math.min(3, 1 + div(ability, 40));
const production = (stat, rate) => round(stat * 8 * rate, 1000);
function deposit(plan, w) {
  const q = div(plan, 4);
  return w === 3 ? plan - 3 * q : q;
}
function cap(c) {
  const base = div(c.residents * c.publicMorale, 50000);
  return Math.min(c.residents, round(base * policies[c.policy][2] * c.gov.action, 1000000));
}

// One request per city-month. The lock has no effect on posted balances.
function reserve(c) {
  const persons = Math.min(cap(c), Math.max(0, trial.targets[+c.front] - c.troops));
  if (!persons || !c.orders) return null;
  const price = persons * trial.goldPerRecruit;
  if (price > c.gold) { c.unfunded++; return null; }
  assert(c.residents >= persons && c.gold - price >= 0 && c.orders >= 1);
  return { persons, price, orders: 1 };
}
function muster(c, lock) {
  if (!lock) return;
  if (lock.persons > cap(c) || lock.price > c.gold || lock.orders > c.orders) {
    c.released++;
    return;
  }
  if (!c.troops) c.morale = trial.morale;
  c.residents -= lock.persons;
  c.troops += lock.persons;
  c.recruited += lock.persons;
  c.gold -= lock.price;
  c.recruitGold += lock.price;
  c.orders -= lock.orders;
  c.used += lock.orders;
}
function plan(c, month, week) {
  if (month % 3 === 0) {
    c.expired += c.orders;
    c.orders = quota(c.gov.ability);
    c.issued += c.orders;
  }
  c.grainPlan = production(c.farm, policies[c.policy][0]);
  c.goldPlan = production(c.commerce, policies[c.policy][1]);
  // Monthly remote requests travel before becoming eligible for the next M4.
  if (c.remote && c.gov.action) c.requests.push(week + c.commandWeeks + Number(c.gov.efficiency < 650));
  const eligibleOrders = c.gov.action && (!c.remote || c.delivered) ? c.orders : 0;
  if (eligibleOrders) c.readyMonths++;
  c.lock = eligibleOrders ? reserve(c) : null;
  if (c.lock) c.reservedOrders++;
  c.lastM4 = { orders: c.orders, eligibleOrders, freeOrders: c.orders - (c.lock?.orders ?? 0),
    reservedPersons: c.lock?.persons ?? 0, reservedGold: c.lock?.price ?? 0, freeGold: c.gold - (c.lock?.price ?? 0) };
  c.delivered = false;
  c.samples = [];
  c.raided = false;
}
function freeze(c, config, w, week) {
  const phase = week % 12;
  c.open = !(config.cuts && c.front && trial.cutWeeks.includes(phase));
  c.siege = c.front && trial.siegeWeeks.includes(phase);
  c.gov = govern(c, config, c.open, c.siege);
  if (!w) {
    muster(c, c.lock);
    c.lock = null;
  }
  if (!c.open) {
    c.cut++;
    c.requests = [];
    c.delivered = false;
  } else {
    if (c.requests.includes(week) && c.gov.action) c.delivered = true;
    c.requests = c.requests.filter(eta => eta > week);
  }
}

// W1: a shipment launched after W2 of t arrives no earlier than W1 of t+weeks.
function advance(c, week) {
  for (const lot of c.cargo) {
    if (!c.open) { c.stalledLotWeeks++; continue; }
    if (--lot.left) continue;
    assert(week - lot.sentAt >= c.weeks);
    const loss = round(lot.amount * trial.freightLoss, 1000);
    c.lost += loss;
    c.received += lot.amount - loss;
    c.grain += lot.amount - loss;
  }
  c.cargo = c.cargo.filter(l => l.left);
}
const aboard = c => sum(c.cargo.map(l => l.amount));
const need = troops => ceil(troops * trial.rationRate, 1000);
function dispatch(hub, c, week) {
  if (!c.open) return;
  const gap = trial.bufferWeeks * need(c.troops) - c.grain - aboard(c);
  const amount = Math.min(gap, trial.shipmentLimit, hub.grain - trial.bufferWeeks * need(hub.troops));
  if (amount <= 0) return;
  c.cargo.push({ sentAt: week, amount, left: c.weeks });
  hub.grain -= amount;
  hub.sent += amount;
  c.dispatchedTo += amount;
}
function produce(c, w) {
  const grain = deposit(c.grainPlan, w), gold = deposit(c.goldPlan, w);
  c.grain += grain;
  c.grainMade += grain;
  c.gold += gold;
  c.goldMade += gold;
}
function pay(c, week) {
  const due = need(c.troops), paid = Math.min(c.grain, due);
  c.grain -= paid;
  c.demand += due;
  c.eaten += paid;
  c.missing += due - paid;
  c.short = paid < due;
  if (c.short) {
    c.firstShortWeek ??= week + 1;
    c.shortWeeks++;
  }
  const wages = ceil(c.troops * trial.wageRates[+c.front], 1000);
  const cash = Math.min(wages, c.gold);
  c.wageDue += wages;
  c.wagePaid += cash;
  c.unpaid += wages - cash;
  c.gold -= cash;
}

// A single same-risk group, ascending unit IDs. Round once, then largest remainder.
function desert(sizes) {
  const n = sum(sizes), total = round(n * trial.desertionRate, 1000);
  if (!total) return sizes.map(() => 0);
  const parts = sizes.map(x => div(x * total, n));
  const order = sizes.map((x, i) => ({ i, rem: x * total % n })).sort((a,b) => b.rem - a.rem || a.i - b.i);
  for (const { i } of order.slice(0, total - sum(parts))) parts[i]++;
  assert.equal(sum(parts), total);
  return parts;
}
function hunger(c, alreadyApplied = 0) {
  if (!c.short) return;
  if (c.siege) {
    const [lost] = desert([c.troops]);
    c.troops -= lost;
    c.deserted += lost;
    c.publicMorale = Math.max(0, c.publicMorale - 2);
  }
  c.morale = Math.max(0, c.morale - Math.max(0, 6 - alreadyApplied));
  if (!c.morale) {
    c.routed += c.troops;
    c.troops = 0;
  }
}
function sample(c) {
  hunger(c);
  if (c.siege && !c.raided) {
    const damage = Math.min(c.farm - trial.farmFloor, trial.raidDamage);
    c.farm -= damage;
    c.damaged += damage;
    c.raided = true;
  }
  const risk = 2 * c.front + 2 * c.short + 2 * (c.publicMorale < 30) + Number(c.siege);
  c.samples.push(pressure(c.gov.base, risk));
  if (c.gov.base) c.vacuum++;
}
function close(c) {
  const births = round(c.residents * trial.birthRate, 1000);
  const deaths = round(c.residents * (trial.deathRate + trial.frontDeathRate * c.front), 1000);
  const falls = c.front ? round(c.troops * trial.serviceDeathRate, 1000) : 0;
  const retired = round((c.troops - falls) * trial.retirementRate, 1000);
  c.births += births;
  c.deaths += deaths;
  c.fallen += falls;
  c.retired += retired;
  c.residents += births - deaths + retired;
  c.troops -= falls + retired;
  if (!c.raided) {
    const repair = Math.min(c.initial.farm - c.farm, trial.repair);
    c.farm += repair;
    c.repaired += repair;
  }
  c.alienation = Math.min(100, c.alienation + increase(c.samples));
}

const counters = `births deaths fallen retired recruited deserted routed grainMade demand eaten missing shortWeeks
  goldMade wageDue wagePaid unpaid recruitGold unfunded released sent dispatchedTo received lost stalledLotWeeks
  cut damaged repaired issued used expired vacuum readyMonths reservedOrders`.split(/\s+/);
function create(initial, config) {
  const front = config.fronts.includes(initial.id);
  const c = { ...initial, initial, front, commandWeeks: ceil(initial.weeks, config.commandSpeed),
    remote: initial.id !== 'A' && !config.governors.includes(initial.id),
    residents: trial.residents, publicMorale: trial.publicMorale, morale: trial.morale, gold: trial.gold,
    policy: front ? 'attack' : 'develop', alienation: 0, short: false, firstShortWeek: null,
    requests: [], delivered: false, orders: 0, cargo: [] };
  for (const key of counters) c[key] = 0;
  c.gov = govern(c, config, true, false);
  return c;
}
const balances = ['grain', 'gold', 'residents', 'troops', 'orders', 'farm', 'alienation'];
function audit(cities) {
  let stock = 0, shipped = 0, counted = 0, expected = 0;
  for (const c of cities) {
    const i = c.initial;
    for (const k of [...balances, ...counters, 'morale', 'publicMorale']) assert(Number.isSafeInteger(c[k]) && c[k] >= 0, `${c.id}:${k}`);
    assert.equal(c.lock, null);
    assert.equal(c.orders + c.used + c.expired, c.issued);
    assert.equal(c.reservedOrders, c.used + c.released);
    assert.equal(c.recruitGold, c.recruited * trial.goldPerRecruit);
    assert(c.lastM4.freeGold >= 0 && c.lastM4.freeOrders >= 0);
    assert(c.cargo.every(l => l.left > 0 && l.left <= c.weeks && l.amount > 0));
    assert.equal(c.farm, i.farm - c.damaged + c.repaired);
    assert.equal(c.gold + c.recruitGold + c.wagePaid, trial.gold + c.goldMade);
    assert.equal(c.wageDue, c.wagePaid + c.unpaid);
    assert.equal(c.grain + c.sent + c.eaten, i.grain + c.grainMade + c.received);
    assert.equal(c.demand, c.eaten + c.missing);
    assert.equal(c.dispatchedTo, c.received + c.lost + aboard(c));
    assert.equal(c.residents, trial.residents + c.births - c.deaths - c.recruited + c.retired);
    assert.equal(c.troops + c.retired + c.fallen + c.deserted + c.routed, i.troops + c.recruited);
    stock += c.grain + aboard(c) + c.lost + c.eaten;
    expected += i.grain + c.grainMade;
    shipped += c.sent;
    counted += c.dispatchedTo;
  }
  assert.equal(shipped, counted);
  assert.equal(stock, expected);
}
function snapshot(cities, month) {
  const rows = cities.map(c => ({ id: c.id, ...Object.fromEntries([...balances, ...counters].map(k => [k, c[k]])),
    publicMorale: c.publicMorale, morale: c.morale, firstShortWeek: c.firstShortWeek,
    lastM4: c.lastM4, lastW0: c.gov, eligibleOrders: c.lastM4.eligibleOrders,
    militaryGold: c.recruitGold + c.wagePaid,
    inTransit: aboard(c), cargo: structuredClone(c.cargo) }));
  const totals = {};
  for (const k of [...balances, ...counters, 'inTransit', 'eligibleOrders', 'militaryGold']) totals[k] = sum(rows.map(c => c[k]));
  totals.atLeast80 = rows.filter(c => c.alienation >= 80).length;
  const first = rows.filter(c => c.shortWeeks).map(c => c.firstShortWeek);
  totals.firstShortWeek = first.length ? Math.min(...first) : null;
  return { month, totals, cities: rows };
}
function run(config) {
  const cities = map.map(i => create(i, config));
  const snapshots = [];
  for (let m = 0; m < months.at(-1); m++) {
    for (const c of cities) plan(c, m, m * 4);
    for (let w = 0; w < 4; w++) {
      const week = 4 * m + w;
      for (const c of cities) freeze(c, config, w, week);
      for (const c of cities) advance(c, week);
      for (const c of cities) produce(c, w);
      for (const c of cities) pay(c, week);
      if (config.freight) for (const c of cities.slice(1)) dispatch(cities[0], c, week);
      for (const c of cities) sample(c);
      audit(cities);
    }
    for (const c of cities) close(c);
    audit(cities);
    if (months.includes(m + 1)) snapshots.push(snapshot(cities, m + 1));
  }
  return { config, snapshots };
}

// First trial: unlimited finance, no other flows, penalties or delivery, 30/1000.
function baseline(policy) {
  const c = { policy, residents: 50500, publicMorale: 80, troops: 300, gov: { action: 1000 } };
  let stock = 0, demand = 0, eaten = 0, firstShortWeek = null;
  const snapshots = [];
  for (let m = 1; m <= 120; m++) {
    const n = cap(c);
    c.troops += n;
    c.residents -= n;
    for (let w = 0; w < 4; w++) {
      stock += deposit(production(50, policies[policy][0]), w);
      const due = need(c.troops), paid = Math.min(stock, due);
      demand += due;
      eaten += paid;
      stock -= paid;
      if (due > paid) firstShortWeek ??= 4 * (m - 1) + w + 1;
    }
    assert.equal(c.troops + c.residents, 50800);
    if ([12, 36, 120].includes(m)) snapshots.push({ month: m, troops: c.troops, stock, demand, eaten, missing: demand - eaten });
  }
  return { policy, firstShortWeek, snapshots };
}

function checkEdges() {
  assert.equal(combine([920,900,1000,900,1000]), 745);
  assert.equal(increase([12,6,2,0]), 3);
  assert.equal(increase(Array(4).fill(pressure(6, 10))), 16);
  assert.deepEqual([39,40,100].map(quota), [1,2,3]);
  assert.deepEqual([0,1,2,3].map(w => deposit(103, w)), [25,25,25,28]);
  const c = create(map[0], scenarios[0]);
  c.orders = 1;
  const lock = reserve(c);
  assert(lock && lock.persons > 0);
  assert.deepEqual([c.residents,c.troops,c.gold,c.orders], [50500,300,400,1]);
  c.gov.action = 0;
  muster(c, lock);
  assert.deepEqual([c.residents,c.troops,c.gold,c.orders,c.released], [50500,300,400,1,1]);
  const group = Array(10).fill(10);
  assert.equal(need(sum(group)), 3);
  assert.deepEqual(desert(group), [1,1,1,1,0,0,0,0,0,0]);
  Object.assign(c, { troops: 100, grain: 3, siege: true, morale: 12 });
  pay(c, 0); hunger(c);
  assert.deepEqual([c.grain,c.short,c.morale,c.deserted], [0,false,12,0]);
  pay(c, 1); hunger(c, 6);
  assert.deepEqual([c.morale,c.troops,c.deserted], [12,96,4]);
  c.siege = false;
  pay(c, 2); hunger(c);
  assert.deepEqual([c.morale,c.deserted], [6,4]);
  c.siege = true;
  pay(c, 3); hunger(c);
  assert.deepEqual([c.morale,c.deserted,c.routed,c.troops], [0,8,92,0]);
  const b = create(map[1], scenarios[0]);
  b.cargo.push({ sentAt: 0, amount: 30, left: 2 });
  b.open = true; advance(b, 1);
  b.open = false; advance(b, 2);
  assert.deepEqual([b.grain, aboard(b), b.cargo[0].left], [100,30,1]);
  b.open = true; advance(b, 3);
  assert.deepEqual([b.grain, aboard(b), b.lost], [128,0,2]);
}
checkEdges();
const firstTrial = ['manual','develop','attack'].map(baseline);
assert.deepEqual(firstTrial.map(b => [b.firstShortWeek, b.snapshots.at(-1).missing]), [[309,22300],[425,6464],[237,40480]]);
const worlds = scenarios.map(run);
for (const { snapshots } of worlds) assert.deepEqual(snapshots.map(s => s.month), months);
const war = worlds.find(w => w.config.name === 'war').snapshots.at(-1).totals;
assert(war.received && war.stalledLotWeeks && war.lost && war.missing && war.deserted && war.routed);
console.log(JSON.stringify({ months, trial, map, firstTrial, worlds }));
