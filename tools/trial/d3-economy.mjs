// Standalone Draft3 stress fixture. D2 clock, governance, accounts and rout sinks retained.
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
  cutWeeks: [4, 5, 6], siegeWeeks: [5, 6], policies,
  civilianPer10000: 2, horizon: 12, warStart: 13, warEnd: 120, demobRate: 500, standDownMonths: 12
};
// Unique spokes from A. One terrain segment on each spoke, no other hazards.
const map = [
  ['A', 0, 0, 95, 45, 300, 300], ['B', 2, 0, 68, 35, 300, 100],
  ['C', 3, 30, 50, 25, 300, 100], ['D', 4, 40, 34, 22, 1400, 100],
  ['E', 6, 50, 24, 18, 1900, 100], ['F', 9, 40, 18, 15, 2400, 100]
].map(([id, weeks, penalty, farm, commerce, troops, grain]) => ({ id, weeks, penalty, farm, commerce, troops, grain }));
const common = { governors: 'BDF', clarity: 60, road: 0, commandSpeed: 1, cuts: true,
  fronts: '', opening: 'original', civilian: false, adaptive: false, cycle: false, demob: false };
const civil = { civilian: true, opening: 'lead' };
const cycle = { ...civil, fronts: 'DEF', cycle: true };
const cases = {
  peace: {}, war: { fronts: 'F' }, multi: { fronts: 'DEF' },
  lead: { opening: 'lead' }, pipe: { opening: 'pipe' }, gift: { opening: 'gift' },
  giftHub: { opening: 'giftHub' },
  civilRaw: { civilian: true }, civilLead: civil, civilPipe: { ...civil, opening: 'pipe' },
  civilSmart: { ...civil, adaptive: true },
  fixed: cycle, smart: { ...cycle, adaptive: true },
  fixedOpen: { ...cycle, cuts: false }, smartOpen: { ...cycle, cuts: false, adaptive: true },
  fixedLong: { ...cycle, ongoing: true }, smartLong: { ...cycle, ongoing: true, adaptive: true },
  fixedReturn: { ...cycle, demob: true }, smartReturn: { ...cycle, adaptive: true, demob: true }
};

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

const peopleNeed = (c, n = c.residents) => c.civilian ? ceil(n * trial.civilianPer10000, 10000) : 0;
const wage = (c, n) => ceil(n * trial.wageRates[+c.front], 1000);
const net = amount => amount - round(amount * trial.freightLoss, 1000);

// No credit for unlaunched shipments. Forecast a horizon total, not weekly solvency.
function affordable(c, n) {
  const h = trial.horizon, periods = div(h, 4), troops = c.troops + n;
  assert.equal(4 * periods, h);
  const cash = Math.min(c.gold + periods * c.goldPlan, c.allowance) >= n * trial.goldPerRecruit + h * wage(c, troops);
  const food = c.grain + periods * c.grainPlan + sum(c.cargo.filter(l => l.left <= h).map(l => net(l.amount)))
    >= h * (need(troops) + peopleNeed(c, c.residents - n));
  return { cash, food };
}
function reserve(c, config) {
  let persons = Math.min(cap(c), Math.max(0, trial.targets[+c.front] - c.troops));
  if (c.front && config.recruitCaps) persons = Math.min(persons, config.recruitCaps[c.id] - c.warRecruits);
  persons = Math.min(persons, div(c.allowance, trial.goldPerRecruit));
  if (!persons || !c.orders) return null;
  if (config.adaptive) {
    const { cash, food } = affordable(c, persons);
    if (!cash) c.cashFlags++;
    if (!food) c.foodFlags++;
    // Civilian rounding can make total demand non-monotone at a boundary.
    while (persons) {
      const ok = affordable(c, persons);
      if (ok.cash && ok.food && persons * trial.goldPerRecruit <= c.gold) break;
      persons--;
    }
    if (!persons) return null;
  }
  const price = persons * trial.goldPerRecruit;
  if (price > c.gold) { c.unfunded++; return null; }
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
  if (c.front) {
    c.warRecruits += lock.persons;
    c.frontCost += lock.price;
    c.allowance -= lock.price;
  }
  c.gold -= lock.price;
  c.recruitGold += lock.price;
  c.orders -= lock.orders;
  c.used += lock.orders;
}
function plan(c, month, week, config) {
  const theater = config.fronts.includes(c.id);
  c.front = theater && (!config.cycle || (month + 1 >= trial.warStart && (config.ongoing || month < trial.warEnd)));
  c.allowance = c.front && config.budget ? config.budget[c.id] - c.frontCost : Number.MAX_SAFE_INTEGER;
  c.policy = c.front ? 'attack' : 'develop';
  if (config.demob && theater && month === trial.warEnd) {
    const back = div(c.troops * trial.demobRate, 1000);
    c.demobilized += back;
    c.troops -= back;
    c.residents += back;
  }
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
  const paused = config.demob && theater && month >= trial.warEnd && month < trial.warEnd + trial.standDownMonths;
  c.lock = eligibleOrders && !paused ? reserve(c, config) : null;
  if (c.lock) c.reservedOrders++;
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
  const gap = trial.bufferWeeks * (need(c.troops) + peopleNeed(c)) - c.grain - aboard(c);
  const amount = Math.min(gap, trial.shipmentLimit, hub.grain - trial.bufferWeeks * (need(hub.troops) + peopleNeed(hub)));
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
  const basic = peopleNeed(c), consumed = Math.min(c.grain, basic);
  c.civilDue += basic;
  c.civilEaten += consumed;
  c.civilMissing += basic - consumed;
  c.grain -= consumed;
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
  const wages = wage(c, c.troops);
  const cash = Math.min(wages, c.gold, c.allowance);
  c.wageDue += wages;
  c.wagePaid += cash;
  c.unpaid += wages - cash;
  c.gold -= cash;
  c.troopWeeks += c.troops;
  if (c.front) {
    c.frontMissing += due - paid;
    c.frontCost += cash;
    c.allowance -= cash;
    c.frontWeeks += c.troops;
    c.frontTarget += trial.targets[1];
    c.frontDue += due;
    c.frontUnpaid += wages - cash;
    if (!c.short && wages === cash) c.supported += c.troops;
  }
}

// Exactly one unit per city: D2 group rounding, no remainder split needed.
function hunger(c) {
  if (!c.short) return;
  if (c.siege) {
    const lost = round(c.troops * trial.desertionRate, 1000);
    c.troops -= lost;
    c.deserted += lost;
    c.publicMorale = Math.max(0, c.publicMorale - 2);
  }
  c.morale = Math.max(0, c.morale - 6);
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
  cut damaged repaired issued used expired vacuum reservedOrders demobilized civilDue civilEaten civilMissing cashFlags foodFlags
  frontCost warRecruits troopWeeks frontWeeks frontDue frontTarget frontMissing frontUnpaid supported`.split(/\s+/);
function create(initial, config) {
  const front = !config.cycle && config.fronts.includes(initial.id);
  const c = { ...initial, initial, front, civilian: config.civilian, gift: 0, transfer: 0, commandWeeks: ceil(initial.weeks, config.commandSpeed),
    remote: initial.id !== 'A' && !config.governors.includes(initial.id),
    residents: trial.residents, publicMorale: trial.publicMorale, morale: trial.morale, gold: trial.gold,
    policy: front ? 'attack' : 'develop', alienation: 0, short: false, firstShortWeek: null,
    requests: [], delivered: false, orders: 0, cargo: [] };
  for (const key of counters) c[key] = 0;
  c.gov = govern(c, config, true, false);
  return c;
}
const balances = ['grain', 'gold', 'residents', 'troops', 'orders', 'farm', 'alienation'];
// Largest cumulative deficit before the first new arrival. Ignore future changes in headcount.
function genesis(cities, config) {
  const hub = cities[0], rows = [];
  for (const c of cities.slice(1)) {
    let balance = c.grain, gap = 0;
    for (let t = 0; t < c.weeks; t++) {
      balance += deposit(production(c.farm, policies[c.policy][0]), t % 4) - need(c.troops) - peopleNeed(c);
      gap = Math.max(gap, -balance);
    }
    if (!gap) continue;
    rows.push({ id: c.id, gap });
    const mode = config.opening;
    if (mode === 'original') continue;
    if (mode.startsWith('gift')) {
      const recipient = mode === 'gift' ? c : hub;
      recipient.grain += gap;
      recipient.gift += gap;
      continue;
    }
    assert(hub.grain >= gap);
    hub.grain -= gap;
    if (mode === 'lead') {
      hub.transfer -= gap;
      c.transfer += gap;
      c.grain += gap;
    } else {
      assert.equal(mode, 'pipe');
      hub.sent += gap;
      c.dispatchedTo += gap;
      for (let left = 1; gap; left++) {
        assert(left < c.weeks);
        const amount = Math.min(gap, trial.shipmentLimit);
        c.cargo.push({ sentAt: left - 1 - c.weeks, left, amount });
        gap -= amount;
      }
    }
  }
  assert.equal(sum(cities.map(c => c.transfer)), 0);
  const stock = sum(cities.map(c => c.grain)), inTransit = sum(cities.map(aboard));
  const gift = sum(cities.map(c => c.gift));
  assert.equal(stock + inTransit, sum(map.map(i => i.grain)) + gift);
  return { gaps: rows, stock, inTransit, gift, grain: cities.map(c => c.grain), cargo: structuredClone(cities.map(c => c.cargo)) };
}
function audit(cities) {
  let stock = 0, shipped = 0, counted = 0, expected = 0;
  for (const c of cities) {
    const i = c.initial;
    for (const k of [...balances, ...counters, 'morale', 'publicMorale']) assert(Number.isSafeInteger(c[k]) && c[k] >= 0, `${c.id}:${k}`);
    assert.equal(c.lock, null);
    assert.equal(c.orders + c.used + c.expired, c.issued);
    assert.equal(c.reservedOrders, c.used + c.released);
    assert.equal(c.recruitGold, c.recruited * trial.goldPerRecruit);
    assert.equal(c.civilDue, c.civilEaten + c.civilMissing);
    assert(c.allowance >= 0 && c.frontCost <= c.recruitGold + c.wagePaid);
    assert(c.supported <= c.frontWeeks && c.frontWeeks <= c.troopWeeks);
    assert(c.cargo.every(l => l.left > 0 && l.left <= c.weeks && l.amount > 0));
    assert.equal(c.farm, i.farm - c.damaged + c.repaired);
    assert.equal(c.gold + c.recruitGold + c.wagePaid, trial.gold + c.goldMade);
    assert.equal(c.wageDue, c.wagePaid + c.unpaid);
    assert.equal(c.grain + c.sent + c.eaten + c.civilEaten, i.grain + c.gift + c.transfer + c.grainMade + c.received);
    assert.equal(c.demand, c.eaten + c.missing);
    assert.equal(c.dispatchedTo, c.received + c.lost + aboard(c));
    assert.equal(c.residents, trial.residents + c.births - c.deaths - c.recruited + c.retired + c.demobilized);
    assert.equal(c.troops + c.retired + c.demobilized + c.fallen + c.deserted + c.routed, i.troops + c.recruited);
    stock += c.grain + aboard(c) + c.lost + c.eaten + c.civilEaten;
    expected += i.grain + c.gift + c.grainMade;
    shipped += c.sent;
    counted += c.dispatchedTo;
  }
  assert.equal(shipped, counted);
  assert.equal(stock, expected);
}
function snapshot(cities, month) {
  const rows = cities.map(c => ({ id: c.id, ...Object.fromEntries([...balances, ...counters].map(k => [k, c[k]])),
    publicMorale: c.publicMorale, morale: c.morale, firstShortWeek: c.firstShortWeek,
    frontTroops: c.front ? c.troops : 0,
    militaryGold: c.recruitGold + c.wagePaid,
    inTransit: aboard(c) }));
  const totals = {};
  for (const k of [...balances, ...counters, 'inTransit', 'frontTroops', 'militaryGold']) totals[k] = sum(rows.map(c => c[k]));
  totals.atLeast80 = rows.filter(c => c.alienation >= 80).length;
  const first = rows.filter(c => c.shortWeeks).map(c => c.firstShortWeek);
  totals.firstShortWeek = first.length ? Math.min(...first) : null;
  return { month, totals, cities: rows };
}
function run(config) {
  const cities = map.map(i => create(i, config));
  const opening = genesis(cities, config);
  const snapshots = [], recovery = [];
  for (let m = 0; m < months.at(-1); m++) {
    for (const c of cities) plan(c, m, m * 4, config);
    for (let w = 0; w < 4; w++) {
      const week = 4 * m + w;
      for (const c of cities) freeze(c, config, w, week);
      for (const c of cities) advance(c, week);
      for (const c of cities) produce(c, w);
      for (const c of cities) pay(c, week);
      for (const c of cities.slice(1)) dispatch(cities[0], c, week);
      for (const c of cities) sample(c);
      audit(cities);
    }
    for (const c of cities) close(c);
    audit(cities);
    if (months.includes(m + 1)) snapshots.push(snapshot(cities, m + 1));
    if (config.cycle && !config.ongoing && [trial.warEnd + 1, trial.warEnd + trial.standDownMonths].includes(m + 1)) recovery.push(snapshot(cities, m + 1));
  }
  return { config, opening, snapshots, recovery };
}

const worlds = Object.fromEntries(Object.entries(cases).map(([name, options]) => [name, run({ ...common, ...options })]));
const at = (name, month) => worlds[name].snapshots.find(s => s.month === month);
// Ex post matching, not a policy with foresight: cap each city's war intake at the smaller realized bill.
for (const [suffix, field, key] of [['Matched', 'warRecruits', 'recruitCaps'], ['Budget', 'frontCost', 'budget']]) {
  const limits = Object.fromEntries(map.map(({ id }, i) => [id, Math.min(...['fixed', 'smart'].map(name =>
    at(name, trial.warEnd).cities[i][field]))]));
  // Round military envelopes down to whole 500-gold tranches. No transfers or artificial spending.
  if (key === 'budget') for (const id in limits) limits[id] = div(limits[id], 500) * 500;
  for (const name of ['fixed', 'smart']) {
    const matched = name + suffix;
    worlds[matched] = run({ ...worlds[name].config, [key]: limits });
    for (const c of at(matched, trial.warEnd).cities) assert.equal(c[field], limits[c.id]);
  }
}
for (const [name, missing, troops] of [['peace',159,8938], ['war',923,7557], ['multi',1246,5250]]) {
  assert.deepEqual(at(name, 240).totals.missing, missing);
  assert.equal(at(name, 240).totals.troops, troops);
}
assert.equal(Object.keys(worlds).length,23);
for(const world of Object.values(worlds))assert.deepEqual(world.snapshots.map(x=>x.month),months);
assert.deepEqual(['peace','lead','pipe','gift','giftHub','civilRaw','civilLead','civilPipe'].map(id=>at(id,12).totals.missing),[159,0,9,0,159,295,84,92]);
for(const id of ['peace','lead','pipe','civilLead','civilPipe'])assert.equal(worlds[id].opening.stock+worlds[id].opening.inTransit,800);
const counts=(id)=>{const t=at(id,120).totals;return [t.warRecruits,t.frontCost,t.supported,t.frontMissing,t.frontUnpaid]};
assert.deepEqual(counts('fixedBudget'),[4949,30500,890290,762,1615]);
assert.deepEqual(counts('smartBudget'),[2947,30500,981822,547,976]);
assert.deepEqual(counts('fixedMatched'),[3053,30345,972085,634,439]);
assert.deepEqual(counts('smartMatched'),[3053,31092,1000865,551,439]);
console.log(JSON.stringify({ months, trial, map, worlds }));
