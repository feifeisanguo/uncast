// Deterministic sensitivity screen, not a world simulation. All divisions here are nonnegative.
import assert from 'node:assert/strict';

const floorDiv = (n,d) => Number(BigInt(n)/BigInt(d));
const round = (n, d) => floorDiv(2*n+d,2*d);
const ceil = (n, d) => floorDiv(n+d-1,d);
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const sum = xs => xs.reduce((a, b) => a + b, 0);
const months = [12, 36, 120];
const city = { populationPersons: 50500, troopCount: 300, morale: 80, security: 80,
  agriculture: 50, commerce: 25, clarity: 60, politics: 90 };

// GOV-001: route inputs are already legal, one cost unit per week; null means no route.
function combine(factors) {
  const n = factors.reduce((p, x) => p * BigInt(x), 1n);
  assert(n <= 2n ** 63n - 1n);
  return clamp(Number((n + 500000000000n) / 1000000000000n), 250, 1000);
}
function classify(e) {
  return { efficiencyPermille: e, tier: e >= 850 ? 'full' : e >= 650 ? 'reduced' : e >= 400 ? 'slow' : 'isolated',
    mandateAllowed: e >= 650, actionPermille: e < 400 ? null : e >= 850 ? 1000 : e };
}
function govern({ routeWeeks, security = city.security, morale = city.morale, ford = false,
  rain = false, pass = false, road = false, threats = 0, contact = false }, alienation, seated) {
  const distance = seated ? 1000 : [1000,950,920,890,860,830,830,790,790,790,750,750,750][routeWeeks];
  if (routeWeeks === null || !distance) return { factors: null, ...classify(250) };
  // At most one featured segment. Rain includes weather AND the extra ford penalty.
  const path = clamp(1000 - 40*ford - 30*(ford && rain) - 30*rain - 50*pass + 40*road, 600, 1000);
  const safety = clamp(1000 - 150*Math.min(threats, 3), 350, 1000);
  const localBase = round(6*morale + 4*security, 10);
  const ability = seated ? round(8*city.politics + 2*localBase, 10) : localBase;
  const attitude = (seated ? 1 : 2) + Number(alienation >= 40); // settled / watching
  const execution = clamp(600 + 4*ability + [50,0,-50,-100,-200][attitude], 300, 1100); // clarity 60
  const local = 1000 - 100*contact;
  const factors = [distance, path, safety, execution, local];
  return { factors, ...classify(combine(factors)) };
}

// GOV-002/003: weekly samples use the last closed month, not a running weekly score.
function sample(tier, seated, risk = 0, inTransit = false) {
  assert(!(seated && inTransit));
  const base = tier === 'isolated' ? 6 : seated ? 0 : { slow: 3, reduced: 1, full: 0 }[tier];
  return base ? base * (inTransit ? 1 : 2) + 2*risk : 0;
}
function closeMonth(score, samples, arrived, recovery) {
  assert.equal(samples.length, 4);
  const relief = arrived ? 5 : samples.every(x => x === 0) ? recovery : 0;
  return clamp(score + ceil(sum(samples), 8) - relief, 0, 100);
}

// ECO-001/002: independent execution multiplier, no second discount on city output.
const policies = { manual: [1000,1000,1000], develop: [1200,1200,900], attack: [1000,900,1300] };
function cap(persons, morale, action, policy = 'manual') {
  if (action === null) return null; // no ordinary central order
  const base = floorDiv(persons * morale,50000);
  const rate = round(policies[policy][2] * action, 1000);
  return Math.min(persons, round(base * rate, 1000));
}
function probe(input) {
  const g = govern(input, 0, false);
  return { input, ...g, delayWeeks: g.actionPermille === null ? null : input.routeWeeks + Number(g.tier === 'slow'),
    monthlyGain: floorDiv(sample(g.tier, false, input.contact ? 2 : 0),2),
    capPersons: cap(city.populationPersons, city.morale, g.actionPermille) };
}
const thresholds = [
  { routeWeeks: 4, ford: true, threats: 3, security: 86 },
  { routeWeeks: 4, pass: true, contact: true, security: 88 },
  { routeWeeks: 1, security: 96 }
].flatMap(x => [probe(x), probe({ ...x, security: x.security + 1 })]);

function trace(input, score = 0, arrivalWeekIndex = null, natural = false) {
  const firstMonth = { at40: null, at80: null };
  const snapshots = [];
  for (let month = 1; month <= months.at(-1); month++) {
    const samples = [];
    let arrived = false, seated = false;
    for (let w = 0; w < 4; w++) {
      const week = 4*(month-1) + w;
      seated = arrivalWeekIndex !== null && week >= arrivalWeekIndex;
      arrived ||= week === arrivalWeekIndex;
      const inTransit = arrivalWeekIndex !== null && week < arrivalWeekIndex;
      samples.push(sample(govern(input, score, seated).tier, seated, input.contact ? 2 : 0, inTransit));
    }
    const high = Math.min(input.morale ?? city.morale, input.security ?? city.security) >= 80;
    const recovery = natural && seated ? (high ? 3 : 2) : 0;
    score = closeMonth(score, samples, arrived, recovery);
    if (score >= 40) firstMonth.at40 ??= month;
    if (score >= 80) firstMonth.at80 ??= month;
    if (months.includes(month)) {
      const next = govern(input, score, seated);
      snapshots.push({ month, alienation: score, nextEfficiencyPermille: next.efficiencyPermille,
        nextCapPersons: cap(city.populationPersons, input.morale ?? city.morale, next.actionPermille) });
    }
  }
  return { firstMonth, snapshots };
}
const routes = [1,2,4,6,9,10,12,13,null].map(routeWeeks => ({ routeWeeks })).concat([
  { routeWeeks: 4, ford: true }, { routeWeeks: 4, ford: true, rain: true },
  { routeWeeks: 4, ford: true, rain: true, road: true }, { routeWeeks: 4, threats: 1 }
]).map(input => ({ ...probe(input), ...trace(input) }));

const recovery = [false,true].map(natural => {
  const cases = [];
  for (const level of [60,80]) for (const start of [39,60,80,90,100]) {
    for (const arrivalWeekIndex of [null,2,-1]) { // never, W0 of third week, already seated
      const input = { routeWeeks: 2, security: level, morale: level };
      const { snapshots } = trace(input, start, arrivalWeekIndex, natural);
      cases.push({ level, start, arrivalWeekIndex, scores: snapshots.map(s => s.alienation) });
    }
  }
  const counts = months.map((month, i) => ({ month, cities: cases.length,
    atLeast40: cases.filter(c => c.scores[i] >= 40).length, atLeast80: cases.filter(c => c.scores[i] >= 80).length }));
  return { natural, counts, cases };
});

// ECO-003–005: no external population flows. A single unit draws from one city.
function split(plan) {
  const q = floorDiv(plan,4);
  return [q,q,q,plan - 3*q];
}
function feed(troops, rate, carried, available) {
  const need = ceil(troops * rate, 1000);
  const fromPack = Math.min(need, carried);
  const fromCity = Math.min(need - fromPack, available);
  return { need, paid: fromPack + fromCity, shortfall: need - fromPack - fromCity, fromCity };
}
function supply(policy, grainPerThousand) {
  const [farm, trade] = policies[policy];
  const grain = split(round(city.agriculture * 8 * farm, 1000));
  const gold = split(round(city.commerce * 8 * trade, 1000));
  let residents = city.populationPersons, troops = city.troopCount, stock = 0;
  let need = 0, paid = 0, shortWeeks = 0, firstShortWeek = null;
  const snapshots = [];
  for (let month = 1; month <= months.at(-1); month++) {
    const hired = cap(residents, city.morale, 1000, policy);
    residents -= hired;
    troops += hired;
    assert.equal(residents + troops, city.populationPersons + city.troopCount);
    for (const [w, deposit] of grain.entries()) {
      stock += deposit;
      const bill = feed(troops, grainPerThousand, 0, stock);
      stock -= bill.fromCity;
      need += bill.need;
      paid += bill.paid;
      if (bill.shortfall) {
        firstShortWeek ??= 4*(month-1) + w + 1;
        shortWeeks++;
      }
      assert(stock >= 0 && bill.paid + bill.shortfall === bill.need);
    }
    assert.equal(stock + paid, month * sum(grain));
    if (months.includes(month)) snapshots.push({ month, residents, troops, produced: month * sum(grain),
      need, paid, shortfall: need - paid, stock, shortWeeks });
  }
  return { policy, grainPerThousand, grain, gold, firstShortWeek, snapshots };
}
const supplies = Object.keys(policies).flatMap(p => [20,30,40].map(rate => supply(p, rate)));

// Rule witnesses and cross-run invariants. No stdout until every check passes.
assert.equal(combine([920,900,1000,900,1000]), 745);
assert.equal(combine([700,600,350,300,550]), 250);
assert.deepEqual([399,400,649,650,849,850].map(e => classify(e).tier),
  ['isolated','slow','slow','reduced','reduced','full']);
assert.deepEqual(thresholds.map(x => x.efficiencyPermille), [399,400,649,651,849,853]);
assert.deepEqual(thresholds.map(x => x.capPersons), [null,32,52,52,68,80]);
assert.deepEqual(routes.slice(6,9).map(x => x.efficiencyPermille), [653,250,250]);
assert.equal(closeMonth(0, [12,6,2,0], false, 0), 3);
assert.equal(closeMonth(0, Array(4).fill(sample('isolated', false, 10)), false, 0), 16);
assert.equal(closeMonth(0, Array(4).fill(sample('isolated', false, 0, true)), false, 0), 3);
assert.equal(closeMonth(0, Array(4).fill(sample('isolated', true)), false, 0), 6);
assert.equal(closeMonth(50, [0,0,0,0], false, 3), 47);
assert.equal(closeMonth(50, [2,2,0,0], true, 3), 46);
assert.equal(closeMonth(50, [0,0,0,0], true, 3), 45);
assert.deepEqual(recovery.map(r => r.counts.map(c => c.atLeast80)), [[16,18,20],[6,8,10]]);
assert.deepEqual(routes.slice(9,12).map(r => r.firstMonth.at80), [80,54,80]);
assert.equal(cap(50500,60,1000), 60);
assert.deepEqual(split(103), [25,25,25,28]);
assert.deepEqual(split(3), [0,0,0,3]);
assert.deepEqual(feed(1001,30,4,25), { need: 31, paid: 29, shortfall: 2, fromCity: 25 });
assert.equal(feed(1001,30,4,0).shortfall, 27);
assert.deepEqual([sum(supplies[3].grain),sum(supplies[3].gold)], [480,240]);
assert.deepEqual(supplies.map(s => s.firstShortWeek), [null,309,221,null,425,305,379,237,169]);
assert(supplies.every(s => s.snapshots[1].shortfall === 0));
assert.equal(supplies.filter(s => s.snapshots[2].shortfall > 0).length, 7);
console.log(JSON.stringify({ months, city, policies, thresholds, routes, recovery, supplies }));
