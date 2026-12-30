import assert from 'node:assert/strict';

const baseDamagePermille = 100n;
const roundLimit = 30;
const combat = { recruit: 800n, regular: 1000n, veteran: 1100n, elite: 1200n };
const counters = { spear: 'cavalry', cavalry: 'halberd', halberd: 'spear' };
const sum = values => values.reduce((a, b) => a + b, 0n);
const unit = (count, kind = 'spear', grade = 'regular', aptitude = 1000n) =>
  ({ count: BigInt(count), kind, grade, aptitude });

function roundDiv(n, d) {
  assert(d > 0n);
  return n < 0n ? -roundDiv(-n, d) : (2n * n + d) / (2n * d);
}

// BTL-010: fixed non-exalted morale; fit, extra factors and adversity are unity.
// Distance two is only used by the legal crossbow fixture.
function hit(attackers, defenders, defenseBonus = 0n, base = baseDamagePermille, distance = 1) {
  const counts = defenders.map(d => d.count);
  const target = sum(counts);
  assert(target > 0n);
  const defense = defenders.map(d => roundDiv(100n * combat[d.grade] * (1000n + defenseBonus), 1000n ** 2n));
  const attack = attackers.map(a => defenders.map(d => {
    if (distance === 2 && a.kind !== 'crossbow') return 0n;
    assert(a.kind !== 'crossbow' || distance === 2);
    const bonus = counters[a.kind] === d.kind || a.kind === 'crossbow' ? 200n : 0n;
    return roundDiv(100n * combat[a.grade] * a.aptitude * (1000n + bonus), 1000n ** 3n);
  }));
  // A common denominator, not rounded per-column contributions.
  const denominator = defense.reduce((a, b) => a * b, 1n);
  const weights = counts.map((n, j) => n * (denominator / defense[j]) *
    sum(attackers.map((a, i) => a.count * attack[i][j])));
  const raw = roundDiv(base * 1000n * sum(weights), 1000n ** 2n * target * denominator);
  return { attack, defense, counts, weights, denominator, loss: raw > target ? target : raw };
}

// BTL-011: input order is ascending componentId (or dead, wounded, captured).
function split(total, weights, caps = weights.map(() => total)) {
  const out = weights.map(() => 0n);
  let ids = weights.map((_, i) => i).filter(i => weights[i] > 0n);
  while (total > 0n) {
    const scale = sum(ids.map(i => weights[i]));
    assert(scale > 0n);
    const full = ids.find(i => total * weights[i] > caps[i] * scale);
    if (full !== undefined) {
      out[full] = caps[full];
      total -= caps[full];
      ids = ids.filter(i => i !== full);
      continue;
    }
    const remainder = i => total * weights[i] % scale;
    ids.sort((i, j) => remainder(i) === remainder(j) ? i - j : remainder(i) > remainder(j) ? -1 : 1);
    for (const i of ids) out[i] = total * weights[i] / scale;
    const left = total - sum(ids.map(i => out[i]));
    assert(left < BigInt(ids.length));
    for (let k = 0; k < left; k++) out[ids[k]]++;
    break;
  }
  return out;
}

function transfer({ loss, counts, weights }, pursuit = false) {
  const losses = split(loss, weights, counts);
  const totals = split(loss, pursuit ? [300n, 500n, 200n] : [300n, 700n, 0n]);
  const dead = split(totals[0], losses, losses);
  const alive = losses.map((n, i) => n - dead[i]);
  const captured = split(totals[2], alive, alive);
  const wounded = alive.map((n, i) => n - captured[i]);
  const remaining = counts.map((n, i) => n - losses[i]);
  assert.deepEqual([sum(dead), sum(wounded), sum(captured)], totals);
  assert.equal(sum(losses), loss);
  counts.forEach((n, i) => {
    assert([remaining, dead, wounded, captured].every(pool => pool[i] >= 0n));
    assert.equal(remaining[i] + dead[i] + wounded[i] + captured[i], n);
  });
  return { losses, remaining, totals, dead, wounded, captured };
}

function examples() {
  const basic = [[100, 100], [4, 100], [5, 100], [100, 3]].map(([a, b]) => hit([unit(a)], [unit(b)]).loss);
  assert.deepEqual(basic, [10n, 0n, 1n, 3n]);
  const mixed = n => hit([unit(70), unit(30, 'cavalry')], [unit(n, 'cavalry'), unit(100 - n, 'halberd')]);
  const half = mixed(50), skew = mixed(75);
  assert.deepEqual(half.attack, [[120n, 100n], [100n, 120n]]);
  const weights = [half, skew].map(h => h.weights.map(w => {
    assert.equal(w % h.denominator, 0n);
    return w / h.denominator;
  }));
  assert.deepEqual(weights, [[5700n, 5300n], [8550n, 2650n]]);
  const mixedLoss = [half.loss, skew.loss];
  assert.deepEqual(mixedLoss, [11n, 11n]);
  const wrongColumnSum = sum(weights[1].map(w => roundDiv(w, 1000n)));
  assert.equal(wrongColumnSum, 12n);
  const ranged = hit([unit(70), unit(30, 'crossbow')], [unit(100)], 0n, baseDamagePermille, 2).loss;
  assert.equal(ranged, 4n);
  const forest = hit([unit(100, 'spear', 'elite', 1100n)], [unit(100, 'cavalry')], 200n);
  assert.deepEqual([forest.attack[0][0], forest.defense[0], forest.loss], [158n, 120n, 13n]);
  const ordinary = transfer(half), pursuit = transfer(half, true);
  assert.deepEqual([ordinary.losses, ordinary.remaining, ordinary.totals], [[6n, 5n], [44n, 45n], [3n, 8n, 0n]]);
  assert.deepEqual([pursuit.totals, pursuit.dead, pursuit.wounded, pursuit.captured],
    [[3n, 6n, 2n], [2n, 1n], [3n, 3n], [1n, 1n]]);
  assert.deepEqual(split(5n, [99n, 1n], [1n, 9n]), [1n, 4n]);
  assert.deepEqual(split(1n, [1n, 1n]), [1n, 0n]);
  assert.deepEqual(transfer(hit([unit(5)], [unit(100)])).totals, [0n, 1n, 0n]);
  assert.deepEqual(transfer(hit([unit(50)], [unit(100)])).totals, [2n, 3n, 0n]);
  return { basic, weights, mixedLoss, wrongColumnSum, ranged, forestLoss: forest.loss, ordinary, pursuit };
}

// BTL-001/013: pure units only. No pool re-enters play, so just subtract loss once.
function duel(first, second, terrain = 'plain', base = baseDamagePermille) {
  const a = { ...first }, b = { ...second };
  const cover = terrain === 'forest' || terrain === 'mountain' ? 200n : 0n;
  for (let rounds = 1; rounds <= roundLimit; rounds++) {
    const before = a.count + b.count;
    b.count -= hit([a], [b], terrain === 'street' ? 200n : cover, base).loss;
    if (b.count) a.count -= hit([b], [a], cover, base).loss;
    const winner = !b.count ? 'attacker' : !a.count ? 'defender' : 'stalemate';
    if (winner !== 'stalemate' || rounds === roundLimit) {
      return { winner, rounds, attackerLeft: a.count, defenderLeft: b.count, noProgress: before === a.count + b.count };
    }
  }
}

function pair(a, b, terrain, base) {
  const aFirst = duel(a, b, terrain, base), bFirst = duel(b, a, terrain, base);
  const x = aFirst.winner, y = bFirst.winner;
  const outcome = [x, y].includes('stalemate') ? 'unresolved' : x === y ? x : x === 'attacker' ? 'aSweeps' : 'bSweeps';
  return { outcome, aFirst, bFirst };
}

function sensitivity(base) {
  const equal = { battles: 0, attacker: 0, defender: 0, stalemate: 0, stalled: 0 };
  for (let n = 1; n <= 100; n++) {
    const result = duel(unit(n), unit(n), 'plain', base);
    equal.battles++;
    equal[result.winner]++;
    if (result.noProgress) equal.stalled++;
  }
  const gradient = { pairs: 0, attacker: 0, defender: 0, aSweeps: 0, bSweeps: 0, unresolved: 0, stalemateBattles: 0 };
  const samples = [];
  for (let n = 900; n <= 1100; n++) {
    const result = pair(unit(n), unit(1000), 'plain', base);
    gradient.pairs++;
    gradient[result.outcome]++;
    for (const battle of [result.aFirst, result.bFirst]) {
      if (battle.winner === 'stalemate') gradient.stalemateBattles++;
    }
    if (base === baseDamagePermille && n % 25 === 0) samples.push({ count: n, ...result });
  }
  assert.equal(equal.attacker + equal.defender + equal.stalemate, equal.battles);
  assert.equal(gradient.attacker + gradient.defender + gradient.aSweeps + gradient.bSweeps + gradient.unresolved, 201);
  return { baseDamagePermille: base, equal, gradient, mirror: duel(unit(1000), unit(1000), 'plain', base), samples };
}

const fixtures = examples();
const rates = [50n, 75n, 100n, 125n, 150n].map(sensitivity);
const terrainPairs = [];
for (const terrain of ['plain', 'forest', 'mountain', 'street']) {
  for (const [kind, target] of Object.entries(counters)) {
    terrainPairs.push({ terrain, kind, target, ...pair(unit(1000, kind), unit(1000, target), terrain) });
  }
  terrainPairs.push({ terrain, kind: 'spear', target: 'spear', ...pair(unit(1000), unit(1000), terrain) });
}
const qualityPairs = Object.keys(combat).map(grade => ({ grade, ...pair(unit(1000, 'spear', grade), unit(1000), 'plain') }));
const locked = duel(unit(4), unit(4));
assert.deepEqual(locked, { winner: 'stalemate', rounds: 30, attackerLeft: 4n, defenderLeft: 4n, noProgress: true });
const lastRoundWin = duel(unit(956), unit(1000));
assert.deepEqual(lastRoundWin, { winner: 'attacker', rounds: 30, attackerLeft: 102n, defenderLeft: 0n, noProgress: false });
const output = { profileId: 'trial-v21', baseDamagePermille, roundLimit, fixtures, locked, lastRoundWin, rates, terrainPairs, qualityPairs };
console.log(JSON.stringify(output, (_, v) => {
  if (typeof v !== 'bigint') return v;
  assert(Number.isSafeInteger(Number(v)));
  return Number(v);
}, 2));
