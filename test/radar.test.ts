// Token Radar's checks, on Node's own test runner (no install):
//   node --test test/radar.test.ts
// The board tests read the sealed snapshot from SNAPSHOT, else from the kit beside this
// repository (../token-radar-01-kit/input/snapshot.json). The repository never commits a
// copy of the input data, so with neither present those tests are skipped, not faked.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ALL_TERMS,
  buildRadar,
  buildV8Board,
  farmBudget,
  farmSteps,
  impliedValue,
  MODEL,
  parseSnapshot,
  planCosts,
  stepText,
  TBILL_RATE,
  type Snapshot,
  type SnapshotProtocol,
} from '../lib/model.ts';
import { accounting, factorTests, rankIntervals } from '../lib/evidence.ts';

const repo = fileURLToPath(new URL('..', import.meta.url));
const snapshotPath = process.env.SNAPSHOT ?? join(repo, '..', 'token-radar-01-kit', 'input', 'snapshot.json');
const haveSnapshot = existsSync(snapshotPath);
const skip = haveSnapshot ? false : `no snapshot at ${snapshotPath}; set SNAPSHOT to run the board tests`;

/** The board exactly as main.ts builds it. */
function build(snapshot: Snapshot) {
  const evidence = factorTests(snapshot);
  const board = buildV8Board(snapshot, evidence.fit, evidence.band);
  rankIntervals(snapshot, board);
  return { evidence, board, ledger: accounting(snapshot, board), radar: buildRadar(snapshot, board, evidence.fit) };
}

let cached: { snapshot: Snapshot; built: ReturnType<typeof build> } | null = null;
function real() {
  if (cached === null) {
    const snapshot = parseSnapshot(readFileSync(snapshotPath, 'utf8'));
    cached = { snapshot, built: build(snapshot) };
  }
  return cached;
}

/** A made-up protocol for the unit tests: only the fields a test changes differ. */
function protocol(over: Partial<SnapshotProtocol>): SnapshotProtocol {
  return {
    slug: 'example', name: 'Example', category: 'Lending', chains: ['Ethereum'], tvl_usd: 100_000_000,
    change_7d: 0, mcap_usd: null, listed_at: '2025-01-01', gecko_id: null, symbol: null, ...over,
  };
}

test('the board has the shape the gate checks', { skip }, () => {
  const { snapshot, built } = real();
  const rows = built.board;
  assert.ok(rows.length >= 100 && rows.length <= 4000, `${rows.length} rows`);
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  rows.forEach((r, i) => {
    assert.equal(r.rank, i + 1);
    assert.ok(slugs.has(r.slug), `${r.slug} is not in the snapshot`);
    assert.ok(Number.isInteger(r.implied_value_usd) && r.implied_value_usd > 0 && r.implied_value_usd <= 1e14);
    if (i > 0) assert.ok(r.implied_value_usd <= rows[i - 1]!.implied_value_usd, `rank ${r.rank} outranks the row above`);
    assert.ok(r.farm_steps.length >= 3 && r.farm_steps.length <= 12);
    for (const s of r.farm_steps) assert.ok(s.trim().length >= 20 && s.trim().length <= 600, s);
  });
  assert.ok(new Set(rows.map((r) => r.implied_value_usd)).size > 1, 'a board of equal values ranks nothing');
  const onBoard = new Set(rows.map((r) => r.slug));
  for (const slug of snapshot.watchlist) assert.ok(onBoard.has(slug), `watchlist ${slug} is missing`);
});

test('no row on the board records a token', { skip }, () => {
  for (const r of real().built.board) {
    assert.equal(r.mcap_usd, null, r.slug);
    assert.equal(r.gecko_id, null, r.slug);
    assert.equal(r.symbol, null, r.slug);
  }
});

test('two builds from the same snapshot are identical, evidence and intervals included', { skip }, () => {
  const again = build(parseSnapshot(readFileSync(snapshotPath, 'utf8')));
  assert.equal(JSON.stringify(again.board), JSON.stringify(real().built.board));
  assert.equal(JSON.stringify(again.evidence), JSON.stringify(real().built.evidence));
});

test('each implied value is the product of the components the row carries', { skip }, () => {
  const { board, evidence } = real().built;
  for (const r of board) {
    const m = r.model;
    assert.equal(m.base_multiple, evidence.fit.base_multiple, `${r.slug}: one base multiple for every row`);
    const product = Math.max(1, Math.round(r.tvl_usd * m.base_multiple * m.size_multiplier * m.growth_multiplier * m.maturity_multiplier));
    assert.equal(product, r.implied_value_usd, r.slug);
  }
});

test('the factor tests decide what is applied: a failed factor is dropped unless the bounty names it', { skip }, () => {
  const { evidence, board } = real().built;
  const by = new Map(evidence.factors.map((f) => [f.factor, f]));
  assert.equal(evidence.factors.length, 5);
  for (const f of evidence.factors) {
    assert.equal(f.passed, f.cv.every((c) => c.lo > 0) && f.time.delta > 0, f.factor);
    if (f.passed) assert.equal(f.status, 'kept: passed');
    else if (f.factor === 'growth' || f.factor === 'age') assert.equal(f.status, 'kept: failed, named by the bounty');
    else assert.equal(f.status, 'dropped: failed');
  }
  assert.ok(by.get('size')!.passed, 'size is the factor the board rests on');
  // The board applies exactly growth and age as multipliers: both move rows.
  assert.ok(new Set(board.map((r) => r.model.growth_multiplier)).size > 10);
  assert.ok(new Set(board.map((r) => r.model.maturity_multiplier)).size > 10);
  assert.ok(evidence.noise.passed, 'the noise control must not help');
});

test('a protocol that has run longer with no token is worth more, all else equal', () => {
  const asOf = '2026-11-14';
  const young = impliedValue(protocol({ listed_at: '2026-10-14' }), asOf, 0.3, MODEL, 1, ALL_TERMS);
  const old = impliedValue(protocol({ listed_at: '2023-11-14' }), asOf, 0.3, MODEL, 1, ALL_TERMS);
  assert.ok(old.implied > young.implied);
  assert.equal(old.maturityMult, 1);
  assert.equal(young.age, 31);
  assert.ok(Math.abs(young.maturityMult - (MODEL.maturity_floor + (31 / MODEL.maturity_days) * MODEL.maturity_range)) < 1e-9);
});

test('an unlisted protocol uses the stated fallback age', () => {
  const unlisted = impliedValue(protocol({ listed_at: null }), '2026-11-14', 0.3, MODEL, 1, ALL_TERMS);
  assert.equal(unlisted.age, null);
  const expected = MODEL.maturity_floor + (MODEL.unknown_age_days / MODEL.maturity_days) * MODEL.maturity_range;
  assert.ok(Math.abs(unlisted.maturityMult - expected) < 1e-9);
});

test('every rank interval holds its rank, and every protocol is accounted for', { skip }, () => {
  const { snapshot, built } = real();
  for (const r of built.board) assert.ok(r.rank_low <= r.rank && r.rank <= r.rank_high, r.slug);
  assert.equal(built.ledger.buckets.reduce((s, b) => s + b.n, 0), snapshot.protocols.length);
  for (const c of built.ledger.checks) assert.ok(c.pass, `${c.name}: ${c.detail}`);
});

test('farm economics: net is reward minus gas minus T-bill interest, and the verdict follows it', () => {
  assert.equal(TBILL_RATE, 0.042);
  for (const tvl of [20_000_000, 300_000_000, 3_000_000_000]) {
    const p = protocol({ tvl_usd: tvl });
    const implied = Math.round(tvl * 0.3);
    const b = farmBudget(p, 400, implied);
    const tbill = b.capital_at_risk_usd * TBILL_RATE * (b.hold_days / 365);
    assert.ok(Math.abs(b.opportunity_cost_usd - tbill) < 0.01);
    assert.ok(Math.abs(b.expected_reward_usd - (0.1 * implied * b.capital_at_risk_usd) / tvl) < 0.01);
    assert.ok(Math.abs(b.net_usd - (b.expected_reward_usd - b.gas_usd - b.opportunity_cost_usd)) < 0.02);
    assert.equal(b.verdict, b.net_usd > 0 ? 'worth doing' : 'not worth doing');
    assert.ok(Math.abs(b.net_per_hour_usd - b.net_usd / (b.active_minutes / 60)) < 0.01);
    if (b.min_capital_usd !== null) {
      // At the stated minimum capital the reward covers gas and T-bill interest; $10 below it, it does not.
      const edge = (0.1 * implied) / tvl - TBILL_RATE * (b.hold_days / 365);
      assert.ok(b.min_capital_usd * edge >= b.gas_usd - 1e-9);
      assert.ok((b.min_capital_usd - 10) * edge < b.gas_usd);
    }
  }
});

test('a funded plan opens with its numbers; a review-only plan funds nothing', () => {
  const p = protocol({ name: 'Main Lend' });
  const b = farmBudget(p, 400, 30_000_000);
  const steps = farmSteps(p, 400, b);
  assert.match(steps[0]!.text, /T-bill/);
  assert.match(steps[0]!.text, new RegExp(`net -?\\$${Math.abs(b.net_usd).toFixed(2)}`));
  const perp = protocol({ name: 'Perp One', category: 'Derivatives' });
  const rb = farmBudget(perp, 400, 30_000_000);
  assert.equal(rb.verdict, 'check only');
  assert.equal(rb.capital_at_risk_usd, 0);
  assert.doesNotMatch(farmSteps(perp, 400, rb).map(stepText).join(' '), /T-bill/);
});

test('a single-chain curator is never sent to a chain it does not run on', () => {
  const p = protocol({ name: 'Solo Vaults', category: 'Risk Curators', chains: ['Monad'] });
  const text = farmSteps(p, 400, farmBudget(p, 400, 1e7)).map(stepText).join(' ');
  assert.doesNotMatch(text, /different chain/);
  assert.match(text, /second Solo Vaults vault on Monad/);
});

test('a multi-chain curator names its second chain', () => {
  const p = protocol({ name: 'Wide Vaults', category: 'Risk Curators', chains: ['Ethereum', 'Base'] });
  assert.match(farmSteps(p, 400, farmBudget(p, 400, 1e7)).map(stepText).join(' '), /second Wide Vaults vault on Base/);
});

test('the gas the steps quote adds up to the budget, priced on each step’s chain', () => {
  const cases = [
    protocol({ name: 'Main Lend', category: 'Lending', chains: ['Ethereum', 'Base'] }),
    protocol({ name: 'Two Vaults', category: 'Risk Curators', chains: ['Base', 'Ethereum'] }),
    protocol({ name: 'One Dex', category: 'Dexs', chains: ['Arbitrum'] }),
  ];
  for (const p of cases) {
    const k = planCosts(p, 400);
    const budget = farmBudget(p, 400, 1e7);
    const steps = farmSteps(p, 400, budget).slice(1); // after the numbers step
    assert.equal(budget.gas_usd, k.totalGas, p.name);
    const quoted = [steps[1]!.cost, steps[2]!.cost, steps[3]!.cost].map((c) => Number(/\$(\d+) of (?:gas|network fees)/.exec(c)![1]));
    const weekly = Number(/\$(\d+) in all/.exec(steps[4]!.cost)![1]);
    const exit = Number(/\$(\d+) of gas to unwind/.exec(steps[7]!.cost)![1]);
    assert.equal(quoted.reduce((a, b) => a + b, 0) + weekly + exit, budget.gas_usd, `${p.name}: ${steps.map((s) => s.cost).join(' | ')}`);
    assert.match(steps[5]!.cost, new RegExp(`^the \\$${budget.capital_at_risk_usd} stays`), p.name);
  }
  assert.equal(planCosts(cases[2]!, 400).topUps, 0, 'a weekly swap adds no capital');
  assert.equal(planCosts(cases[0]!, 400).topUps, 10 * planCosts(cases[0]!, 400).weeks, 'a weekly supply top-up does');
  assert.equal(planCosts(cases[0]!, 400).secondChain, 'Ethereum');
  assert.equal(planCosts(cases[1]!, 400).secondChain, 'Ethereum');
});

test('every step states a cost and a time', { skip }, () => {
  for (const r of real().built.board) {
    for (const s of r.farm_plan) assert.ok(s.cost.length > 0 && s.time.length > 0, `${r.slug}: ${s.text}`);
  }
});

test('the page plan and board.json plan are the same words', { skip }, () => {
  const { board, radar } = real().built;
  board.forEach((r, i) => {
    assert.deepEqual(r.farm_plan.map(stepText), r.farm_steps, r.slug);
    assert.deepEqual(radar.rows[i]!.plan, r.farm_plan, `${r.slug} in data.js`);
  });
});

test('the dashboard names no network address the gate refuses', () => {
  const dir = join(repo, 'dashboard');
  for (const name of readdirSync(dir)) {
    const text = readFileSync(join(dir, name), 'utf8');
    assert.doesNotMatch(text, /(?:href|src)\s*=\s*["']https?:/i, `${name} links out`);
    assert.doesNotMatch(text, /url\(\s*["']?https?:/i, `${name} loads a remote asset`);
    assert.doesNotMatch(text, /(?:import|require)\s*\(?\s*["']https?:/i, `${name} imports over the network`);
  }
});

test('the dashboard source stays well inside the dossier text cap', () => {
  const dir = join(repo, 'dashboard');
  const bytes = readdirSync(dir).reduce((n, f) => n + readFileSync(join(dir, f)).length, 0);
  assert.ok(bytes < 60_000, `${bytes} bytes of dashboard source; the dossier shows 65,536 at most`);
});
