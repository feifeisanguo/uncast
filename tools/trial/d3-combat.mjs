import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const baseDamagePermille = 100, roundLimit = 30;
const sides = ['a', 'b'];
const other = s => s === 'a' ? 'b' : 'a';
const sum = xs => xs.reduce((a, b) => a + b, 0);
const neutral = [2, 2, 2], scout = [3, 2, 2], command = [2, 2, 3];
const score = ([s, g, c]) => 2 * s + g + c;
const prep = v => 10 * (sum(v) - sum(neutral));
const split = n => [n >> 1, n - (n >> 1)];
function lead(order, attacker, high, week) {
  if (order === 'fixed') return attacker;
  if (order === 'opening') return week === 1 ? high : null;
  assert(order === 'alternate' || order === 'contest');
  const first = order === 'alternate' ? attacker : high;
  return !first || week % 2 ? first : other(first);
}

// One enemy faction and one damage pool per target. Exact in sixtieths
// for both 100/100 and 100/120 panels; no cross-target transfer.
function hit(target, count) {
  const ticks = count * baseDamagePermille * 100 * 60 / (1000 * target.defense);
  assert(Number.isSafeInteger(ticks));
  const due = ticks + target.rem;
  const loss = Math.min(target.n, Math.floor((due + 30) / 60));
  target.n -= loss;
  target.rem = target.n ? due - 60 * loss : 0;
  assert(target.n >= 0 && target.rem >= -30 && target.rem < 30);
}

function fight(n, attacker, { order = 'contest', bids = [neutral, neutral], buy = 0, price = 40,
  leadership = 80, multi = false, lanes = '', gap = 1, sight = 3, forest = false,
  join = 1, route = 0 }) {
  const [a, b] = bids.map(score);
  const high = a === b ? null : a > b ? 'a' : 'b';
  const opener = lead(order, attacker, high, 1);
  const roster = (s, total) => (multi ? split(total) : [total]).map((size, slot) => ({
    s, slot, size, n: size, rem: 0, defense: forest && s === 'a' ? 120 : 100,
    ready: s === 'a' && slot === 1 ? join : 1, steps: 0, out: false,
  }));
  const teams = { a: roster('a', n), b: roster('b', 1000) };
  const live = u => u.n > 0 && !u.out;
  const cp = { a: 30 - prep(bids[0]), b: 30 - prep(bids[1]) };
  assert(cp.a >= 0 && cp.b >= 0);
  const stats = { actions: 0, aHits: 0, bHits: 0, cancelled: 0, wasted: 0, approach: 0,
    blind: 0, held: 0, retreat: 0, blocked: 0, saved: 0, buys: 0, denied: 0, spent: 0 };
  let sequence = '', firstStrike = null;
  for (let week = 1; week <= roundLimit; week++) {
    let first = lead(order, attacker, high, week);
    if (week > 1) for (const s of sides) {
      cp[s] = Math.min(100, cp[s] + Math.floor((leadership + 5) / 10) + 2);
    }
    // One predeclared challenge by the scheduled second side. Never reset parity.
    if (week === buy) {
      assert(first && week > 1);
      const challenger = other(first);
      if (cp[challenger] >= price) {
        first = challenger;
        cp[first] -= price;
        stats.spent += price;
        stats.buys++;
      } else stats.denied++;
    }
    if (week <= 6) sequence += first ?? '-';
    const active = u => live(u) && u.ready <= week;
    const actions = [];
    for (const s of first ? [first, other(first)] : sides) {
      const enemies = teams[other(s)].filter(active);
      for (const u of teams[s].filter(live)) {
        if (!active(u)) { stats.held++; continue; }
        const visible = gap <= (s === 'a' ? sight : 3);
        const target = visible && enemies.length ? enemies[lanes.includes(s) ? u.slot % enemies.length : 0] : null;
        actions.push({ u, target, start: u.n });
      }
    }
    // A approaches a stationary line. Orders bind before movement, range checks after.
    gap = Math.max(1, gap - 1);
    stats.actions += actions.length;
    for (const { u, target, start } of actions) {
      if (first && !live(u)) { stats.cancelled++; continue; }
      if (gap > 1) { stats.approach++; continue; }
      if (!target) { stats.blind++; continue; }
      if (route && u.s === 'a' && !u.slot && 2 * u.n <= u.size) {
        assert(first);
        if (route < 0) stats.blocked++;
        else {
          stats.retreat++;
          if (++u.steps === route) {
            stats.saved += u.n;
            u.out = true;
            u.rem = 0;
          }
          continue;
        }
      }
      if (!live(target)) { stats.wasted++; continue; }
      if (first) firstStrike ??= u.s;
      stats[u.s + 'Hits']++;
      hit(target, first ? u.n : start);
    }
    const left = s => sum(teams[s].filter(live).map(u => u.n));
    const aLeft = left('a'), bLeft = left('b');
    if (aLeft && bLeft && week < roundLimit) continue;
    const winner = aLeft ? (bLeft ? 'stalemate' : 'a') : bLeft ? 'b' : 'mutual';
    const losses = s => sum(teams[s].map(u => u.size - u.n));
    const aLoss = losses('a'), bLoss = losses('b');
    assert.equal(aLoss + aLeft + stats.saved, n);
    assert.equal(bLoss + bLeft, 1000);
    assert.equal(stats.actions, stats.aHits + stats.bHits + stats.cancelled + stats.wasted +
      stats.approach + stats.blind + stats.retreat);
    assert.equal(stats.spent, price * stats.buys);
    return { attacker, opener, firstStrike, winner, weeks: week, aLeft, bLeft, sequence, aLoss, bLoss, ...stats };
  }
}

function scan(config, reference) {
  const pairs = Array.from({ length: 201 }, (_, i) => sides.map(s => fight(900 + i, s, config)));
  const battles = pairs.flat();
  const totals = { attackerBoth: 0, defenderBoth: 0, aBoth: 0, bBoth: 0, unresolved: 0,
    attackerWins: 0, withOpener: 0, openerWins: 0, aWins: 0, bWins: 0, stalemate: 0, mutual: 0,
    aStrikesFirst: 0, bStrikesFirst: 0, firstStrikeWins: 0 };
  for (const [x, y] of pairs) {
    if (x.opener === y.opener) assert.deepEqual({ ...x, attacker: 'b' }, y);
    if (![x, y].every(r => sides.includes(r.winner))) totals.unresolved++;
    else if (x.winner === y.winner) totals[x.winner + 'Both']++;
    else totals[x.winner === 'a' ? 'attackerBoth' : 'defenderBoth']++;
  }
  const changed = { outcomes: 0, gained: 0, lost: 0 };
  for (const [i, r] of battles.entries()) {
    totals[sides.includes(r.winner) ? r.winner + 'Wins' : r.winner]++;
    if (r.winner === r.attacker) totals.attackerWins++;
    if (r.opener) totals.withOpener++;
    if (r.winner === r.opener) totals.openerWins++;
    if (r.firstStrike) totals[r.firstStrike + 'StrikesFirst']++;
    if (r.winner === r.firstStrike) totals.firstStrikeWins++;
    for (const [key, v] of Object.entries(r)) {
      if (typeof v === 'number' && !key.endsWith('Left')) totals[key] = (totals[key] ?? 0) + v;
    }
    if (reference && r.winner !== reference.battles[i].winner) {
      changed.outcomes++;
      const challenger = other(r.opener);
      if (r.winner === challenger) changed.gained++;
      if (reference.battles[i].winner === challenger) changed.lost++;
    }
  }
  assert.equal(totals.aWins + totals.bWins + totals.mutual + totals.stalemate, 402);
  assert.equal(totals.attackerBoth + totals.defenderBoth + totals.aBoth + totals.bBoth + totals.unresolved, 201);
  const bids = config.bids ?? [neutral, neutral];
  const row = { config, scores: bids.map(score), prepPerBattle: bids.map(prep), pairs: pairs.length,
    battles: battles.length, ...totals, ...(reference ? { changed } : {}), mirror: pairs[100][0] };
  return { row, battles };
}

const d2 = JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL('./d2-combat.mjs', import.meta.url))],
  { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }));
assert.equal(d2.baseDamagePermille, baseDamagePermille);
assert.equal(d2.roundLimit, roundLimit);
const controls = {};
for (const trial of [...d2.rounding.filter(r => r.carry && r.order !== 'simultaneous'),
  ...d2.initiative.filter(r => r.order === 'opening' && ['equal', 'scout'].includes(r.factor))]) {
  const { order, initiative: bids } = trial;
  const { row, battles } = scan({ order, bids });
  for (const key of ['pairs', 'battles', 'attackerBoth', 'defenderBoth', 'aBoth', 'bBoth', 'unresolved',
    'attackerWins', 'withOpener', 'openerWins', 'stalemate', 'mutual', 'weeks', 'aLoss', 'bLoss']) {
    assert.equal(row[key], trial.gradient[key]);
  }
  for (const { n, legs } of trial.samples) legs.forEach((leg, i) => {
    const r = battles[2 * (n - 900) + i];
    assert.deepEqual([r.winner, r.weeks, r.aLeft, r.bLeft], [leg.winner, leg.rounds, leg.aLeft, leg.bLeft]);
  });
  controls[order === 'opening' ? 'opening_' + (row.mirror.opener ?? 'tie') : order] = row;
}
assert.equal(Object.keys(controls).length, 5);
const a = scan({ bids: [scout, command] }), b = scan({ bids: [command, scout] });
const tie = scan({ bids: [scout, [2, 3, 3]] });
assert.equal(tie.row.withOpener, 0);
assert.equal(tie.row.weeks, controls.opening_tie.weeks);
assert.deepEqual([a.row.mirror.sequence, b.row.mirror.sequence], ['ababab', 'bababa']);
const challenge = (ref, extra = {}) => scan({ ...ref.row.config, buy: 3, ...extra }, ref).row;
const paid = { bBuys: challenge(a), aBuys: challenge(b), low: challenge(a, { leadership: 40 }),
  delayed: challenge(a, { leadership: 40, buy: 5 }) };
assert.deepEqual([paid.bBuys.mirror.sequence, paid.aBuys.mirror.sequence], ['abbbab', 'baaaba']);
assert.deepEqual([paid.bBuys.buys, paid.low.denied, paid.delayed.buys], [402, 402, 402]);
assert.equal(paid.low.changed.outcomes, 0);
assert(paid.bBuys.changed.gained > 0 && paid.aBuys.changed.gained > 0);

const tactics = {};
for (const [name, variation] of Object.entries({ focus: {}, splitA: { lanes: 'a' }, splitBoth: { lanes: 'ab' },
  approach: { gap: 3 }, fog: { gap: 3, sight: 1 }, forest: { forest: true }, reserve: { join: 4 },
  short: { route: 1 }, long: { route: 3 }, blocked: { route: -1 } })) {
  tactics[name] = scan({ ...a.row.config, multi: true, ...variation }).row;
}
assert.deepEqual([tactics.focus.aStrikesFirst, tactics.approach.bStrikesFirst, tactics.fog.bStrikesFirst], [402, 402, 402]);
assert(tactics.focus.wasted > 0 && tactics.splitBoth.weeks !== tactics.focus.weeks);
assert(tactics.approach.approach > 0 && tactics.fog.blind > 0 && tactics.fog.aLoss !== tactics.approach.aLoss);
assert(tactics.forest.aLoss < tactics.focus.aLoss && tactics.reserve.held === 3 * 402);
assert(tactics.short.saved > tactics.long.saved && tactics.long.saved > 0 && tactics.blocked.blocked > 0);
assert.equal(tactics.blocked.aLoss, tactics.focus.aLoss);
const output = { profileId: 'd3-combat', baseDamagePermille, roundLimit, controls,
  contest: { a: a.row, b: b.row, tie: tie.row }, paid, tactics };
console.log(JSON.stringify(output, (_, v) => {
  if (typeof v === 'number') assert(Number.isSafeInteger(v));
  return v;
}, 2));
