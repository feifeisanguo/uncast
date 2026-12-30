import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const baseDamagePermille = 100n;
const roundLimit = 30;
const counters = { spear: 'cavalry', cavalry: 'halberd', halberd: 'spear' };
const sum = xs => xs.reduce((a, b) => a + b, 0n);
const range = (lo, hi) => Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
const halfUp = (n, d) => (2n * n + d) / (2n * d);
const other = side => side === 'a' ? 'b' : 'a';
const sides = ['a', 'b'];
const army = (count, options = {}) => ({ counts: [count].flat().map(BigInt), kind: 'spear', morale: 60, ...options });

function fraction(n, d) {
  let a = n < 0n ? -n : n, b = d;
  while (b) [a, b] = [b, a % b];
  return [n / a, d / a];
}

// One ledger per battle. Neither the round nor the individual shooter is a key.
function ledger(battleId, carry) {
  const targets = new Map();
  return {
    hit(faction, targetId, pool, n, d, cap) {
      assert(n >= 0n && d > 0n && cap > 0n);
      const entries = targets.get(targetId) ?? new Map();
      const key = JSON.stringify([battleId, faction, pool]);
      const [p, q] = entries.get(key) ?? [0n, 1n];
      const num = n * q + p * d, den = d * q;
      assert(2n * num >= -den);
      // The only possible negative tie is -1/2, which must round to zero.
      const rounded = num < 0n ? 0n : halfUp(num, den);
      if (carry && rounded < cap) {
        const rem = fraction(num - rounded * den, den);
        assert(-rem[1] <= 2n * rem[0] && 2n * rem[0] < rem[1]);
        entries.set(key, rem);
        targets.set(targetId, entries);
      }
      if (rounded >= cap) {
        targets.delete(targetId);
        return cap;
      }
      return rounded;
    },
    exit: id => targets.delete(id),
    end: () => targets.clear(),
    size: () => targets.size,
  };
}

// Trial inputs are fixed for both legs, independent of who is attacking.
const score = ([scouting, ground, command]) => 2 * scouting + ground + command;
const neutral = [2, 2, 2];
function first(order, attacker, round, initiative) {
  switch (order) {
    case 'fixed': return attacker;
    case 'alternate': return round % 2 ? attacker : other(attacker);
    case 'simultaneous': return null;
    case 'opening':
    case 'earned': {
      if (order === 'opening' && round > 1) return null;
      const [a, b] = initiative.map(score);
      return a === b ? null : a > b ? 'a' : 'b';
    }
    default: assert.fail(order);
  }
}

// BTL-010 reduced to one regular B component per unit, melee on the plain.
function strike(actor, target, bonus) {
  const counter = counters[actor.kind] === target.kind ? bonus : 0n;
  const high = u => u.morale >= 80 ? 150n : 0n;
  const attack = halfUp(100n * (1000n + high(actor) + counter), 1000n);
  const defense = halfUp(100n * (1000n + high(target)), 1000n);
  return [baseDamagePermille * actor.count * attack, 1000n * defense];
}

function exitStatus(morale, retreat, pursuers) {
  const after = Math.max(0, morale - (retreat ? 15 : 0));
  const routed = after === 0;
  const capturePermille = Math.min(1000, 600 - 3 * 80 + 100 * pursuers);
  return { morale: after, reason: routed ? 'rout' : 'retreat',
    baggageLost: retreat ? halfUp(50n * 300n, 1000n) : 0n,
    capturePermille: routed ? capturePermille : null, commanderCaptured: routed && capturePermille >= 500 };
}

let battleId = 0;
function fight(a, b, attacker, { order = 'fixed', carry = true, bonus = 200n, initiative = [neutral, neutral],
  targeting = 'focus', spirit = false } = {}) {
  const damage = ledger(++battleId, carry);
  const roster = (side, army) => army.counts.map((count, slot) => ({ ...army, side, slot, count, id: side + slot }));
  const teams = { a: roster('a', a), b: roster('b', b) };
  const all = [...teams.a, ...teams.b];
  const active = u => u.count > 0n && !u.exit;
  const exits = [];
  function leave(u, retreat) {
    const status = exitStatus(u.morale, retreat, teams[other(u.side)].filter(active).length);
    exits.push({ id: u.id, count: u.count, ...status });
    u.exit = true;
    damage.exit(u.id);
  }
  const opener = first(order, attacker, 1, initiative);
  let total = sum(all.map(u => u.count)), initial = total;
  for (let rounds = 1; rounds <= roundLimit; rounds++) {
    if (spirit) {
      for (const u of all.filter(active)) {
        u.morale = Math.max(0, u.morale - (u.pressure ?? 0));
        if (u.morale === 0) leave(u, false);
      }
    }
    const lead = first(order, attacker, rounds, initiative);
    const sequence = lead ? [lead, other(lead)] : sides;
    // Bind before either side fires. A dead target wastes the order, never redirects it.
    const orders = [];
    for (const side of sequence) {
      const enemies = teams[other(side)].filter(active);
      if (!enemies.length) continue;
      for (const actor of teams[side].filter(active)) {
        const target = enemies[targeting === 'focus' ? 0 : actor.slot % enemies.length];
        const snapshot = lead ? null : strike(actor, target, bonus);
        orders.push({ actor, target, snapshot });
      }
    }
    for (const { actor, target, snapshot } of orders) {
      if (lead && !active(actor)) continue;
      if (spirit && actor.morale <= actor.withdrawAt) {
        assert(lead); // Withdrawal fixtures use sequential actions only.
        leave(actor, true);
        continue;
      }
      if (!active(target)) continue;
      const [n, d] = snapshot ?? strike(actor, target, bonus);
      target.count -= damage.hit(actor.side, target.id, 'troops', n, d, target.count);
      assert(target.count >= 0n);
      if (spirit && !target.count) actor.morale = Math.min(100, actor.morale + 12);
    }
    const before = total;
    total = sum(all.map(u => u.count));
    const left = side => sum(teams[side].filter(active).map(u => u.count));
    const aLeft = left('a'), bLeft = left('b');
    const winner = !aLeft && !bLeft ? 'mutual' : !aLeft ? 'b' : !bLeft ? 'a' : 'stalemate';
    if (winner === 'stalemate' && rounds < roundLimit) continue;
    const loss = side => sum(teams[side].map(u => u.counts[u.slot] - u.count));
    const aLoss = loss('a'), bLoss = loss('b');
    assert.equal(initial, aLeft + bLeft + aLoss + bLoss + sum(exits.map(x => x.count)));
    damage.end();
    assert.equal(damage.size(), 0);
    return { attacker, opener, winner, rounds, aLeft, bLeft, aLoss, bLoss,
      noProgress: before === total, untouched: initial === total, ...(spirit ? { exits } : {}) };
  }
}

function pair(a, b, config) {
  return sides.map(side => fight(a, b, side, config));
}

function summary(pairs) {
  const row = { pairs: pairs.length, battles: 2 * pairs.length, attackerBoth: 0, defenderBoth: 0,
    aBoth: 0, bBoth: 0, unresolved: 0, attackerWins: 0, withOpener: 0, openerWins: 0,
    stalemate: 0, mutual: 0, lastQuiet: 0, untouched: 0, weeks: 0, aLoss: 0n, bLoss: 0n };
  for (const [x, y] of pairs) {
    const results = [x, y];
    if (results.some(r => !sides.includes(r.winner))) row.unresolved++;
    else if (x.winner === y.winner) row[x.winner + 'Both']++;
    else if (x.winner === 'a') row.attackerBoth++;
    else row.defenderBoth++;
    for (const r of results) {
      if (r.winner === r.attacker) row.attackerWins++;
      if (r.opener) row.withOpener++;
      if (r.winner === r.opener) row.openerWins++;
      if (!sides.includes(r.winner)) row[r.winner]++;
      if (r.noProgress) row.lastQuiet++;
      if (r.untouched) row.untouched++;
      row.weeks += r.rounds;
      row.aLoss += r.aLoss;
      row.bLoss += r.bLoss;
    }
  }
  assert.equal(row.attackerBoth + row.defenderBoth + row.aBoth + row.bBoth + row.unresolved, pairs.length);
  return row;
}

const gradient = range(900, 1100);
function scan(config) {
  const pairs = gradient.map(n => pair(army(n), army(1000), config));
  const equal = range(1, 100).map(n => fight(army(n), army(n), 'a', config));
  if (!config.carry && config.order === 'fixed') {
    pairs.forEach((legs, i) => legs.forEach(r => checkLegacyLeg(r, BigInt(gradient[i]))));
  }
  if (config.order === 'simultaneous' || config.initiative) {
    for (const [x, y] of pairs) assert.deepEqual({ ...x, attacker: 'b' }, y);
  }
  const count = winner => equal.filter(r => r.winner === winner).length;
  return { ...config, gradient: summary(pairs), equal: { battles: equal.length, a: count('a'), b: count('b'),
    stalemate: count('stalemate'), mutual: count('mutual'), untouched: equal.filter(r => r.untouched).length,
    lastQuiet: equal.filter(r => r.noProgress).length }, mirror: pairs[100][0],
    samples: gradient.flatMap((n, i) => n % 25 ? [] : [{ n, legs: pairs[i] }]) };
}

// Independent legacy oracle in tenths, without panels, ledger or shared turn code.
function checkLegacyLeg(r, n) {
  let [u, v] = r.attacker === 'a' ? [n, 1000n] : [1000n, n];
  let t = 0;
  while (u > 0n && v > 0n && t < 30) {
    v -= (u + 5n) / 10n;
    if (v > 0n) u -= (v + 5n) / 10n;
    t++;
  }
  assert.deepEqual([r.rounds, r[r.attacker + 'Left'], r[other(r.attacker) + 'Left']],
    [t, u > 0n ? u : 0n, v > 0n ? v : 0n]);
}

function crossCheck({ gradient: g, equal, samples }) {
  const original = JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL('./combat.mjs', import.meta.url))],
    { encoding: 'utf8' }));
  const rate = original.rates.find(r => r.baseDamagePermille === Number(baseDamagePermille));
  assert.deepEqual([g.pairs, g.battles, g.attackerBoth, g.stalemate], [201, 402, 89, 20]);
  assert.deepEqual(rate.gradient, { pairs: g.pairs, attacker: g.attackerBoth, defender: g.defenderBoth,
    aSweeps: g.aBoth, bSweeps: g.bBoth, unresolved: g.unresolved, stalemateBattles: g.stalemate });
  assert.deepEqual(rate.equal, { battles: equal.battles, attacker: equal.a, defender: equal.b,
    stalemate: equal.stalemate, stalled: equal.lastQuiet });
  function legacy(r) {
    return { winner: r.winner === 'stalemate' ? r.winner : r.winner === r.attacker ? 'attacker' : 'defender',
      rounds: r.rounds, attackerLeft: Number(r[r.attacker + 'Left']), defenderLeft: Number(r[other(r.attacker) + 'Left']),
      noProgress: r.noProgress };
  }
  for (const { n, legs } of samples) {
    const old = rate.samples.find(s => s.count === n);
    assert.deepEqual(legs.map(legacy), [old.aFirst, old.bFirst]);
  }
  assert.deepEqual(legacy(fight(army(956), army(1000), 'a', { carry: false })), original.lastRoundWin);
  assert.deepEqual(legacy(fight(army(4), army(4), 'a', { carry: false })), original.locked);
  return { original: original.profileId, gradient: rate.gradient, sampleLegs: 2 * samples.length };
}

function checkLedger() {
  const x = ledger('x', true), y = ledger('y', true);
  const hit = (book = x, target = 't', side = 'a', pool = 'troops') => book.hit(side, target, pool, 2n, 5n, 100n);
  assert.deepEqual([hit(), hit(y), hit(x, 'u'), hit(x, 't', 'b'), hit(x, 't', 'a', 'gate'), hit()],
    [0n, 0n, 0n, 0n, 0n, 1n]);
  x.exit('t');
  assert.deepEqual([hit(x, 't', 'b'), hit(x, 'u')], [0n, 1n]);
  x.end();
  assert.equal(hit(x, 't', 'b'), 0n);
  const step = (n, d, cap = 100n) => x.hit('a', 'z', 'troops', n, d, cap);
  const halves = [step(1n, 2n), step(0n, 1n), step(1n, 2n), step(1n, 3n), step(1n, 6n)];
  assert.deepEqual(halves, [1n, 0n, 0n, 0n, 1n]);
  assert.deepEqual([step(1000n, 3n, 2n), step(2n, 5n)], [2n, 0n]);
  // Independent prefix oracle: ex ante units of 1/77, no recursive rounding.
  let paid = 0n, exact = 0n;
  for (let i = 1n; i <= 100n; i++) {
    const d = i % 2n ? 7n : 11n;
    exact += i * (77n / d);
    paid += y.hit('a', 'v', 'troops', i, d, 100n);
    assert.equal(paid, (exact + 38n) / 77n);
  }
  return { halves, prefixes: 100, paid };
}

const orders = ['fixed', 'alternate', 'simultaneous'];
const rounding = [false, true].flatMap(carry => orders.map(order => scan({ order, carry })));
const baseline = crossCheck(rounding[0]);

function initiativeTrials() {
  const scenarios = { equal: neutral, scout: [3, 2, 2], ground: [2, 3, 2], command: [2, 2, 3], offset: [3, 1, 1] };
  const rows = [];
  for (const order of ['earned', 'opening']) {
    for (const [factor, values] of Object.entries(scenarios)) {
      for (const owner of factor === 'equal' ? ['a'] : sides) {
        const initiative = owner === 'a' ? [values, neutral] : [neutral, values];
        const scores = initiative.map(score);
        const result = scan({ order, carry: true, initiative });
        const tied = scores[0] === scores[1];
        assert.equal(result.mirror.opener, tied ? null : owner);
        if (tied) assert.deepEqual(result.gradient, rounding[5].gradient);
        assert.equal(result.gradient.attackerBoth + result.gradient.defenderBoth, 0);
        rows.push({ factor, scores, ...result });
      }
    }
  }
  return rows;
}

function counterTrials() {
  const rows = [];
  for (const order of orders) {
    for (const bonus of [100n, 150n, 200n, 250n]) {
      const grid = range(16, 22).map(i => {
        const n = 50 * i;
        const legs = Object.entries(counters).map(([kind, target]) =>
          pair(army(n, { kind }), army(1000, { kind: target }), { order, bonus }));
        // Rotating all troop labels must not change any numerical outcome.
        assert.deepEqual(legs[0], legs[1]);
        assert.deepEqual(legs[1], legs[2]);
        const battles = legs.flat();
        return { n, battles: battles.length, counterWins: battles.filter(r => r.winner === 'a').length,
          stalemate: battles.filter(r => r.winner === 'stalemate').length,
          legs: legs[0].map(r => [r.winner, r.rounds, r.aLeft, r.bLeft]) };
      });
      rows.push({ order, bonus, grid });
    }
  }
  return rows;
}

function formationTrials() {
  const rows = [];
  for (const order of orders) {
    for (const [a, b] of [[[1000], [1000]], [[500, 500], [1000]], [[500, 500], [500, 500]],
      [[250, 250, 250, 250], [500, 500]], [[100, 900], [500, 500]], [[900, 100], [500, 500]]]) {
      for (const targeting of ['focus', 'lanes']) {
        rows.push({ order, a, b, targeting, legs: pair(army(a), army(b), { order, targeting }) });
      }
    }
  }
  return rows;
}

function moraleTrials() {
  const rows = [];
  for (const [morale, pressure, withdrawAt] of [[79, 0], [80, 0], [80, 5], [60, 0], [60, 5],
    [60, 5, 20], [60, 5, 15], [60, 6, 20], [60, 6, 30]]) {
    const legs = pair(army(1000, { morale, pressure, withdrawAt }), army([500, 500]), { spirit: true });
    rows.push({ morale, pressure, withdrawAt: withdrawAt ?? null, legs });
  }
  assert.deepEqual(exitStatus(15, true, 2), { morale: 0, reason: 'rout', baggageLost: 15n,
    capturePermille: 560, commanderCaptured: true });
  assert.equal(exitStatus(16, true, 2).reason, 'retreat');
  assert.equal(exitStatus(15, true, 1).commanderCaptured, false);
  return rows;
}

// Same target, enough capacity, one volley; no order-dependent suppression.
function volley(counts, carry) {
  const book = ledger('volley', carry);
  let left = 1000n;
  for (const count of counts) {
    const [n, d] = strike({ count, kind: 'spear', morale: 60 }, { kind: 'spear', morale: 60 }, 0n);
    left -= book.hit('a', 'b0', 'troops', n, d, left);
  }
  book.end();
  return 1000n - left;
}

function minimumTrials() {
  const thresholds = [1n, 5n, 10n, 20n, 50n].map(min => ({ min, admitted: 0, higher: 0, lower: 0, carryChanged: 0 }));
  for (let n = 2n; n <= 200n; n++) {
    const intact = (n + 5n) / 10n;
    for (let i = 1n; 2n * i <= n; i++) {
      const parts = [i, n - i];
      const old = volley(parts, false), next = volley(parts, true);
      assert.equal(next, intact);
      for (const row of thresholds) {
        if (i < row.min) continue;
        row.admitted++;
        if (old > intact) row.higher++;
        if (old < intact) row.lower++;
        if (next !== intact) row.carryChanged++;
      }
    }
  }
  const [all] = thresholds;
  assert.deepEqual([all.admitted, all.higher + all.lower], [10000, 2510]);
  const examples = [1, 2, 4, 5, 10, 20, 25].map(teams => {
    const size = 100n / BigInt(teams), parts = Array(teams).fill(size);
    return { teams, size, old: volley(parts, false), carry: volley(parts, true),
      admittedAt: thresholds.filter(t => size >= t.min).map(t => t.min) };
  });
  assert.deepEqual(examples.slice(-2).map(r => [r.old, r.carry]), [[20n, 10n], [0n, 10n]]);
  return { thresholds, examples };
}

function checkTurns() {
  const tiny = orders.map(order => fight(army(1), army(1), 'a', { order }));
  // Five tenths across five rounds. A sequential casualty cannot shoot back.
  assert.deepEqual(tiny.map(r => [r.winner, r.rounds]), [['a', 5], ['a', 5], ['mutual', 5]]);
  const alternating = fight(army(1000), army(1000), 'a', { order: 'alternate' });
  assert.equal(first('alternate', 'a', 2), 'b');
  assert.deepEqual([alternating.winner, alternating.rounds, alternating.aLeft], ['a', 30, 100n]);
  const simultaneous = fight(army(100), army(3), 'a', { order: 'simultaneous' });
  assert.equal(simultaneous.bLoss, 3n);
  const returnFire = fight(army(100), army(5), 'a', { order: 'simultaneous' });
  assert.deepEqual([returnFire.aLoss, returnFire.bLoss, returnFire.rounds], [1n, 5n, 1]);
  assert.equal(fight(army(100), army(5), 'a').aLoss, 0n);
  const overkill = fight(army([100, 100]), army([1, 1]), 'a');
  assert.equal(overkill.rounds, 2);
  const forced = fight(army(1000, { morale: 15, withdrawAt: 15 }), army([500, 500]), 'a', { spirit: true });
  assert.deepEqual([forced.exits[0].count, forced.exits[0].commanderCaptured, forced.aLoss], [1000n, true, 0n]);
  assert.deepEqual(rounding.map(r => [r.gradient.attackerBoth, r.gradient.stalemate]),
    [[89, 20], [0, 24], [0, 20], [89, 21], [1, 20], [0, 18]]);
  return { tiny, alternating, returnFire, overkill, forced };
}

const output = { profileId: 'd2-combat', baseDamagePermille, roundLimit, ledger: checkLedger(), turns: checkTurns(),
  baseline, rounding, initiative: initiativeTrials(), counters: counterTrials(), formations: formationTrials(),
  morale: moraleTrials(), minimum: minimumTrials() };
console.log(JSON.stringify(output, (_, value) => {
  if (typeof value !== 'bigint') return value;
  assert(Number.isSafeInteger(Number(value)));
  return Number(value);
}, 2));
