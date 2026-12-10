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
  farmBudget,
  farmSteps,
  planCosts,
  fitRidge,
  impliedValue,
  MODEL,
  parseSnapshot,
  stepText,
  type BoardSelection,
  type Snapshot,
  type SnapshotProtocol,
} from '../lib/model.ts';
import { selectModel, NO_TOKEN_AGE_PRIOR } from '../lib/analysis.ts';

const repo = fileURLToPath(new URL('..', import.meta.url));
const snapshotPath = process.env.SNAPSHOT ?? join(repo, '..', 'token-radar-01-kit', 'input', 'snapshot.json');
const haveSnapshot = existsSync(snapshotPath);
const skip = haveSnapshot ? false : `no snapshot at ${snapshotPath}; set SNAPSHOT to run the board tests`;

/** The board exactly as main.ts builds it. */
function build(snapshot: Snapshot) {
  const selection = selectModel(snapshot);
  const boardSelection: BoardSelection | null =
    selection.lambda === null ? null : { ridge: fitRidge(snapshot, selection.lambda), terms: selection.terms };
  return { selection, ...buildRadar(snapshot, undefined, boardSelection) };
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

test('two builds from the same snapshot are identical', { skip }, () => {
  const again = build(parseSnapshot(readFileSync(snapshotPath, 'utf8')));
  assert.equal(JSON.stringify(again.board), JSON.stringify(real().built.board));
});

test('each implied value is the product of the components the row carries', { skip }, () => {
  for (const r of real().built.board) {
    const m = r.model;
    const product = Math.max(1, Math.round(r.tvl_usd * m.category_multiple * m.size_multiplier * m.growth_multiplier * m.maturity_multiplier * m.breadth_multiplier));
    assert.equal(product, r.implied_value_usd, r.slug);
  }
});

test('age with no token is a prior: always kept, never put to the vote', { skip }, () => {
  const { selection, board } = real().built;
  const row = selection.term_selection.find((t) => t.term === NO_TOKEN_AGE_PRIOR);
  assert.ok(row, 'the selection reports the age term');
  assert.equal(row.rule, 'prior');
  assert.equal(row.kept, true);
  assert.equal(selection.terms.maturity, true);
  for (const t of selection.term_selection) if (t.term !== NO_TOKEN_AGE_PRIOR) assert.equal(t.rule, 'tested');
  assert.ok(new Set(board.map((r) => r.model.maturity_multiplier)).size > 10, 'age moves the board');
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

test('a single-chain curator is never sent to a chain it does not run on', () => {
  const steps = farmSteps(protocol({ name: 'Solo Vaults', category: 'Risk Curators', chains: ['Monad'] }), 400);
  const text = steps.map(stepText).join(' ');
  assert.doesNotMatch(text, /different chain/);
  assert.match(text, /second Solo Vaults vault on Monad/);
});

test('a multi-chain curator names its second chain', () => {
  const steps = farmSteps(protocol({ name: 'Wide Vaults', category: 'Risk Curators', chains: ['Ethereum', 'Base'] }), 400);
  assert.match(steps.map(stepText).join(' '), /second Wide Vaults vault on Base/);
});

test('the gas the steps quote adds up to the budget, priced on each step’s chain', () => {
  const cases = [
    protocol({ name: 'Main Lend', category: 'Lending', chains: ['Ethereum', 'Base'] }),
    protocol({ name: 'Two Vaults', category: 'Risk Curators', chains: ['Base', 'Ethereum'] }),
    protocol({ name: 'One Dex', category: 'Dexs', chains: ['Arbitrum'] }),
  ];
  for (const p of cases) {
    const k = planCosts(p, 400);
    const budget = farmBudget(p, 400);
    const steps = farmSteps(p, 400);
    assert.equal(budget.gas_usd, k.totalGas, p.name);
    const quoted = [steps[1]!.cost, steps[2]!.cost, steps[3]!.cost].map((c) => Number(/\$(\d+) of (?:gas|network fees)/.exec(c)![1]));
    const weekly = Number(/\$(\d+) in all/.exec(steps[4]!.cost)![1]);
    const exit = Number(/\$(\d+) of gas to unwind/.exec(steps[7]!.cost)![1]);
    assert.equal(quoted.reduce((a, b) => a + b, 0) + weekly + exit, budget.gas_usd, `${p.name}: ${steps.map((s) => s.cost).join(' | ')}`);
    // The capital the hold step says stays in play is the budget's capital at risk, weekly deposits included.
    assert.match(steps[5]!.cost, new RegExp(`^the \\$${budget.capital_at_risk_usd} stays`), p.name);
  }
  assert.equal(planCosts(cases[2]!, 400).topUps, 0, 'a weekly swap adds no capital');
  assert.equal(planCosts(cases[0]!, 400).topUps, 10 * planCosts(cases[0]!, 400).weeks, 'a weekly supply top-up does');
  // Only the curator opens a position on its second chain; the lender's second action stays on Ethereum.
  assert.equal(planCosts(cases[0]!, 400).secondChain, 'Ethereum');
  assert.equal(planCosts(cases[1]!, 400).secondChain, 'Ethereum');
  assert.match(farmSteps(cases[1]!, 400)[3]!.cost, /on Ethereum/);
});

test('every step states a cost and a time', { skip }, () => {
  for (const r of real().built.board) {
    for (const s of r.farm_plan) {
      assert.ok(s.cost.length > 0 && s.time.length > 0, `${r.slug}: ${s.text}`);
    }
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
