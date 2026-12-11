// The token radar's model, v8 (radar-8-tested): one snapshot in, one ranked board out.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a ceiling) and adds
// every other pre-token protocol the house's own watchlist rule would keep. Protocols whose token
// already trades are never ranked: their market caps are what the value is fitted on.
//
//   implied = TVL x base multiple x size x growth x age with no token
//
//   size     = (tvl / reference_tvl) ^ (slope - 1)      slope and base fitted on the live tokens
//   growth   = 1 + clamp(change_7d, -60, 120) / 100 x 0.5
//   age      = 0.6 + min(days since listing, 1095) / 1095 x 0.4   (no listing date: 365 days)
//
// Every candidate factor was put to a held-out test in lib/evidence.ts (5-fold cross-validation
// repeated 20 times, and a split by listing date). Size passed. Category multiples and chain count
// did not, and are not applied. Seven-day growth and age with no token did not pass either; they
// stay because the bounty's value model names both, and the page says plainly that they failed.
// No protocol name is ever special-cased: the same function scores every row.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them and the sandbox may change them. */
export interface ModelConstants {
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  shrink_weight: number;
  raw_median_cap: number;
  multiple_floor: number;
  multiple_cap: number;
  breadth_floor: number;
  breadth_range: number;
  breadth_chains: number;
}

export const MODEL: ModelConstants = {
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
  shrink_weight: 8,
  raw_median_cap: 1.0,
  multiple_floor: 0.05,
  multiple_cap: 0.6,
  breadth_floor: 0.92,
  breadth_range: 0.08,
  breadth_chains: 5,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-8-tested';

/** Which fixed-form multipliers a valuation applies; a dropped term is one. */
export interface Terms {
  growth: boolean;
  maturity: boolean;
  breadth: boolean;
}

/** All three fixed-form terms: the five-factor model the held-out test starts from. */
export const ALL_TERMS: Terms = { growth: true, maturity: true, breadth: true };

/** v8's terms: growth and age with no token kept (the bounty names both), chain count dropped (failed). */
export const V8_TERMS: Terms = { growth: true, maturity: true, breadth: false };

/** v7's terms, kept only to show how far each row moved from v7's rank. */
export const V7_TERMS: Terms = { growth: true, maturity: true, breadth: false };

/** The ridge penalty on the fitted slope (and on category dummies where the test fits them),
 * fixed before any result; the evidence also reports λ = 1 and 10. */
export const FIT_LAMBDA = 3;

/** The yield a farm's capital gives up: about 4.2%, the US 3-month Treasury bill yield in
 * mid-November 2026, a stated constant because the snapshot carries no rate and the run has no network. */
export const TBILL_RATE = 0.042;
export const TBILL_NOTE = 'about 4.2%, the US 3-month T-bill yield in mid-November 2026';

/** The farm reward assumption: 10% of the token's implied value goes to users, shared pro rata
 * by capital, and the drop happens. An optimistic upper bound, stated on the page. */
export const AIRDROP_SHARE = 0.1;

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** One row of the calibration table the snapshot produced. */
export interface CalibrationRow {
  category: string;
  live_n: number;
  raw_median: number | null;
  used_multiple: number;
}

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** A farm budget: the costed plan in numbers, so a reader can judge it before spending. */
export interface FarmBudget {
  primary_capital_usd: number;
  secondary_capital_usd: number;
  capital_at_risk_usd: number;
  gas_usd: number;
  /** T-bill interest the capital gives up over the hold, at TBILL_RATE. */
  opportunity_cost_usd: number;
  break_even_reward_usd: number;
  hold_days: number;
  active_minutes: number;
  review_only: boolean;
  /** AIRDROP_SHARE x implied value x capital / TVL: the reward if a drop happens. */
  expected_reward_usd: number;
  /** Expected reward minus gas minus T-bill interest forgone. */
  net_usd: number;
  /** net_usd per hands-on hour. */
  net_per_hour_usd: number;
  /** The capital at which the expected reward first beats gas plus T-bill interest, or null if none does. */
  min_capital_usd: number | null;
  verdict: 'worth doing' | 'not worth doing' | 'check only';
  stop_conditions: string[];
}

/** A row's stop conditions: the facts that end the plan, from the budget's own numbers,
 * so the detail view can print them on its first screen beside the first step and the cost. */
export function stopConditions(p: SnapshotProtocol, budget: FarmBudget): string[] {
  if (budget.review_only) {
    return [
      `Do not fund ${p.name}: this market is directional speculation or a cover purchase, not a deposit that earns farming points.`,
      `Stop if no points or rewards terms are published on ${p.name}'s own site — the snapshot proves neither a campaign nor that a wallet qualifies.`,
      `Stop if the exit path is unclear: never transact only to look active.`,
    ];
  }
  return [
    `Stop if the campaign is not verified on ${p.name}'s official domain before funding — the snapshot alone proves neither a campaign nor that a wallet qualifies.`,
    `Stop if the published rewards point below the $${budget.break_even_reward_usd} break-even (gas plus T-bill interest forgone): $${budget.capital_at_risk_usd} at risk and $${budget.gas_usd} of gas is already spent.`,
    `Stop if the hold passes ${budget.hold_days} days without a claim, or the protocol's terms change mid-plan: unwind in reverse order and leave gas for the last transaction.`,
  ];
}

/** A row's valuation range: the implied value moved by the held-out residuals' middle half
 * (half of live tokens the fit never saw landed inside this band), and the nearest live peers. */
export interface Pricing {
  implied: number;
  low: number;
  high: number;
  peers: { name: string; category: string; tvl: number; market_cap: number }[];
}

/** The held-out residual band: implied x low_factor .. implied x high_factor. */
export interface ResidualBand {
  low_factor: number;
  high_factor: number;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  legacy_rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  /** The 5th and 95th percentile rank over bootstrap refits of the live peers (lib/evidence.ts). */
  rank_low: number;
  rank_high: number;
  model: {
    base_multiple: number;
    size_multiplier: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
  /** The same plan as farm_steps, one object a step, for the page to lay out. */
  farm_plan: FarmStep[];
  farm_budget: FarmBudget;
  pricing: Pricing;
}

/** One protocol after scoring, before it is ranked: the rounded components the board
 * carries, so a recompute from them reproduces `implied` exactly. */
interface ScoredProtocol {
  p: SnapshotProtocol;
  multiple: number;
  size: number;
  implied: number;
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  age: number | null;
}

/** The dashboard's compact view of one row; its plan is the board's own farm_plan. */
export interface RadarRow {
  rank: number;
  legacy_rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  rank_low: number;
  rank_high: number;
  base_multiple: number;
  size_multiplier: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  plan: FarmStep[];
  farm_budget: FarmBudget;
  pricing: Pricing;
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  mcap_tvl: number | null;
  change_7d: number | null;
}

/** Everything the dashboard needs: the board, the live set and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  fit: ValueFit;
  tbill_note: string;
  airdrop_share: number;
  watchlist_size: number;
  watchlist: string[];
  board_size: number;
  early_size: number;
  live_size: number;
  total_implied_usd: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** The fitted size effect: the log-log slope and the reference TVL it pivots on. */
export interface FittedSize {
  slope: number;
  reference_tvl_usd: number;
  live_peers: number;
}

/** v8's value fit: log10 market cap = intercept + slope x log10 TVL, after the fixed growth and
 * age multipliers are taken out, so the fitted line is the one the board applies. */
export interface ValueFit extends FittedSize {
  intercept: number;
  lambda: number;
  /** The multiple of TVL at the reference TVL: 10^(intercept + (slope - 1) x log10 reference). */
  base_multiple: number;
}

/** The live-token protocols the fit and the calibration are built on, sorted by slug. */
export function livePeersForFit(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
    .slice()
    .sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
}

/** The growth multiplier: half the seven-day TVL change, clamped. */
export function growthMultOf(p: SnapshotProtocol, model: ModelConstants = MODEL): number {
  const g = Math.min(model.growth_cap, Math.max(model.growth_floor, finite(p.change_7d, 0)));
  return 1 + (g / 100) * model.growth_weight;
}

/** The age-with-no-token multiplier: 0.6 for a new listing up to 1.0 at three years. */
export function maturityMultOf(p: SnapshotProtocol, asOf: string, model: ModelConstants = MODEL): number {
  const age = ageDays(asOf, p.listed_at) ?? model.unknown_age_days;
  return model.maturity_floor + (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
}

/** The chain-count multiplier (tested, failed, not applied by v8). */
export function breadthMultOf(p: SnapshotProtocol, model: ModelConstants = MODEL): number {
  return model.breadth_floor + (Math.min(p.chains.length, model.breadth_chains) / model.breadth_chains) * model.breadth_range;
}

/** The fixed-form multipliers a term set applies, multiplied together. */
export function termsMult(p: SnapshotProtocol, asOf: string, terms: Terms, model: ModelConstants = MODEL): number {
  return (terms.growth ? growthMultOf(p, model) : 1) * (terms.maturity ? maturityMultOf(p, asOf, model) : 1) * (terms.breadth ? breadthMultOf(p, model) : 1);
}

/**
 * v8's value fit on a set of live tokens: log10 market cap, less the log of the fixed growth
 * and age multipliers, regressed on log10 TVL, with a ridge penalty `lambda` on the slope (never
 * on the intercept). The fit is recomputed on every run, so a new snapshot refits itself.
 */
export function fitValue(peers: SnapshotProtocol[], asOf: string, terms: Terms = V8_TERMS, lambda = FIT_LAMBDA): ValueFit {
  let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const p of peers) {
    const x = Math.log10(p.tvl_usd);
    const y = Math.log10(p.mcap_usd!) - Math.log10(termsMult(p, asOf, terms));
    n++; sx += x; sy += y; sxx += x * x; sxy += x * y;
  }
  // Normal equations for [intercept, slope] with lambda added to the slope's diagonal.
  const a11 = n, a12 = sx, a22 = sxx + lambda;
  const det = a11 * a22 - a12 * a12;
  const slope = det === 0 ? 1 : (a11 * sxy - a12 * sy) / det;
  const intercept = n === 0 ? 0 : (sy - slope * sx) / n;
  const ref = median(peers.map((p) => p.tvl_usd).sort((a, b) => a - b)) ?? 1;
  const base = Math.pow(10, intercept + (slope - 1) * Math.log10(ref));
  return { slope: round4(slope), intercept, lambda, reference_tvl_usd: ref, live_peers: n, base_multiple: Math.round(base * 1e6) / 1e6 };
}

/** log10 of a fit's predicted market cap for one protocol, unrounded: what the held-out test scores. */
export function predictLog(fit: { intercept: number; slope: number }, p: SnapshotProtocol, asOf: string, terms: Terms = V8_TERMS): number {
  return fit.intercept + fit.slope * Math.log10(p.tvl_usd) + Math.log10(termsMult(p, asOf, terms));
}

/** The size multiplier for a TVL: one at the reference TVL, smaller above it, larger below. */
export function sizeMultiplier(tvl: number, fit: FittedSize): number {
  if (!(tvl > 0) || !(fit.reference_tvl_usd > 0)) return 1;
  return Math.round(Math.pow(tvl / fit.reference_tvl_usd, fit.slope - 1) * 10000) / 10000;
}

/** Solve A x = b by Gaussian elimination with partial pivoting. A is n x n, b is n. */
function solveLinear(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r]![col]!) > Math.abs(M[pivot]![col]!)) pivot = r;
    if (pivot !== col) {
      const t = M[col]!;
      M[col] = M[pivot]!;
      M[pivot] = t;
    }
    const pv = M[col]![col]!;
    if (pv === 0) throw new Error('singular matrix in ridge fit');
    for (let r = col + 1; r < n; r++) {
      const f = M[r]![col]! / pv;
      for (let c = col; c <= n; c++) M[r]![c]! -= f * M[col]![c]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = M[i]![n]!;
    for (let j = i + 1; j < n; j++) s -= M[i]![j]! * x[j]!;
    x[i] = s / M[i]![i]!;
  }
  return x;
}

/** A ridge fit: log market cap on log TVL plus one dummy per live category, penalised
 * by lambda on the slope and the dummies but never on the intercept. The fitted slope
 * is the size effect (near one half, as the least-squares fit found) and each category's
 * implied multiple is the multiple the fit gives that category at the reference TVL,
 * capped at the same guardrails as the median calibration, so a category with one or
 * two live protocols cannot set the board on an outlier. */
export interface RidgeFit {
  lambda: number;
  slope: number;
  intercept: number;
  reference_tvl_usd: number;
  live_peers: number;
  multiples: Map<string, number>;
  globalMedian: number;
  table: CalibrationRow[];
}

/**
 * The ridge fit on a snapshot's live-token protocols: ridge regression of log market
 * cap on log TVL plus category dummies. The fit is recomputed from the snapshot on
 * every run, never hard-coded, so a future snapshot refits itself. The slope it
 * returns is the size multiplier's slope, exactly as fitSize's is, so the same
 * sizeMultiplier and the same board builder score the ridge model.
 */
export function fitRidge(snapshot: Snapshot, lambda: number, model: ModelConstants = MODEL): RidgeFit {
  const live = livePeersForFit(snapshot);
  const cats = [...new Set(live.map((p) => p.category ?? 'Uncategorised'))].sort();
  const cidx = new Map(cats.map((c, i) => [c, i]));
  const k = 2 + cats.length;
  const xtx: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const xty: number[] = new Array<number>(k).fill(0);
  for (const p of live) {
    const row = new Array<number>(k).fill(0);
    row[0] = 1;
    row[1] = Math.log10(p.tvl_usd);
    row[2 + cidx.get(p.category ?? 'Uncategorised')!] = 1;
    const y = Math.log10(p.mcap_usd!);
    for (let i = 0; i < k; i++) {
      if (row[i] === 0) continue;
      xty[i]! += row[i]! * y;
      for (let j = 0; j < k; j++) xtx[i]![j]! += row[i]! * row[j]!;
    }
  }
  for (let i = 1; i < k; i++) xtx[i]![i]! += lambda;
  const beta = solveLinear(xtx, xty);
  const a = beta[0]!;
  const b = beta[1]!;
  const tvls = live.map((p) => p.tvl_usd).sort((x, y) => x - y);
  const ref = median(tvls) ?? 1;
  const logRef = Math.log10(ref);
  const multiples = new Map<string, number>();
  const table: CalibrationRow[] = [];
  const impliedAll: number[] = [];
  for (const c of cats) {
    const d = beta[2 + cidx.get(c)!]!;
    const raw = Math.pow(10, a + (b - 1) * logRef + d);
    impliedAll.push(raw);
    const used = Math.max(model.multiple_floor, Math.min(model.multiple_cap, raw));
    multiples.set(c, used);
    const liveN = live.filter((p) => (p.category ?? 'Uncategorised') === c).length;
    table.push({
      category: c,
      live_n: liveN,
      raw_median: Math.round(raw * 10000) / 10000,
      used_multiple: Math.round(used * 10000) / 10000,
    });
  }
  const sortedImpl = impliedAll.slice().sort((x, y) => x - y);
  const fallbackRaw = median(sortedImpl) ?? 0.2;
  const fallback = Math.max(model.multiple_floor, Math.min(model.multiple_cap, fallbackRaw));
  const allCats = new Set<string>();
  for (const p of snapshot.protocols) allCats.add(p.category ?? 'Uncategorised');
  const fullTable: CalibrationRow[] = [];
  for (const c of [...allCats].sort()) {
    const row = table.find((t) => t.category === c);
    if (row !== undefined) fullTable.push(row);
    else fullTable.push({ category: c, live_n: 0, raw_median: null, used_multiple: Math.round(fallback * 10000) / 10000 });
  }
  return {
    lambda,
    slope: Math.round(b * 10000) / 10000,
    intercept: a,
    reference_tvl_usd: ref,
    live_peers: live.length,
    multiples,
    globalMedian: fallback,
    table: fullTable,
  };
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** The median of a sorted list, or null when it is empty. */
function median(sorted: number[]): number | null {
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The multipliers and the implied value one protocol gets: TVL x multiple x size x the terms. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  multiple: number,
  model: ModelConstants,
  sizeMult = 1,
  terms: Terms = V8_TERMS,
): { implied: number; growthPct: number; growthMult: number; maturityMult: number; breadthMult: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, finite(protocol.change_7d, 0)));
  const growthMult = terms.growth ? growthMultOf(protocol, model) : 1;
  const maturityMult = terms.maturity ? maturityMultOf(protocol, asOf, model) : 1;
  const breadthMult = terms.breadth ? breadthMultOf(protocol, model) : 1;
  const implied = Math.max(1, Math.round(protocol.tvl_usd * multiple * sizeMult * growthMult * maturityMult * breadthMult));
  return { implied, growthPct, growthMult, maturityMult, breadthMult, age };
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** A whole word, wrapped, staked or staking, anywhere in a name. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** Categories the watchlist rule leaves out: a product of a token that already trades. */
const EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

/** Exchange names a protocol may not begin with: it is that exchange's product, not its own launch. */
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/**
 * Whether a protocol is one the board may rank: pre-token, and not a wrapped, staked or bridged
 * product of a token that already trades, by the same observable parts of the house's watchlist
 * rule (category, name words, exchange prefix, version marker). The snapshot carries no
 * parentProtocol field, so the rule is applied on what it does carry.
 */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && exclusionReason(p) === null;
}

/** Which of the watchlist rule's exclusions keeps a pre-token protocol off the board, or null. */
export function exclusionReason(p: SnapshotProtocol): string | null {
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return `category ${p.category}`;
  if (VERSIONED.test(p.name)) return 'versioned name';
  if (WRAPPED_WORD.test(p.name)) return 'wrapped/staked name';
  if (EXCHANGE_PREFIXES.some((prefix) => p.name.startsWith(prefix))) return 'exchange product';
  return null;
}

/** Whether a protocol's farm plan is review-only: its market is directional speculation or a
 * cover purchase, not a deposit that earns farming points, so no capital is costed for it. */
export function isReviewOnly(p: SnapshotProtocol): boolean {
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('prediction')) return true;
  if (c === 'insurance') return true;
  return /\bperp\b/i.test(p.name);
}

/** One transaction's gas on a chain, in dollars: mainnet gas is an order above a rollup or Solana. */
function gasPerTx(chain: string): number {
  if (chain === 'Ethereum') return 10;
  if (chain === 'Bitcoin') return 3;
  return 1;
}

/** The first transaction's gas: a fresh wallet's first transaction is a cheap one. */
function firstTxGas(chain: string): number {
  if (chain === 'Ethereum') return 3;
  if (chain === 'Bitcoin') return 2;
  return 1;
}

/**
 * Every number a farm plan states, computed once. The steps print these figures and the
 * budget adds them up, so a step can never quote a cost the budget does not carry. Each
 * transaction is priced on the chain it runs on: the setup, the weekly actions and the
 * exit on the protocol's first chain, the second position on the second chain it lists.
 */
export interface PlanCosts {
  chain: string;
  secondChain: string;
  primary: number;
  secondary: number;
  hold: number;
  weeks: number;
  /** Capital the weekly action adds ($10 a week) where it is a deposit, else 0. */
  topUps: number;
  firstGas: number;
  setupGas: number;
  secondGas: number;
  weeklyGas: number;
  exitGas: number;
  totalGas: number;
}

export function planCosts(p: SnapshotProtocol, age: number | null): PlanCosts {
  const chain = chainOf(p);
  // Only a curator's second position opens on another chain (secondVaultAction); every
  // other category's second action runs where the first did.
  const secondChain = isCurator(p) ? (p.chains.find((c) => c !== chain) ?? chain) : chain;
  const primary = capitalFor(p);
  const hold = holdDaysFor(age);
  const weeks = Math.max(1, Math.ceil(hold / 7));
  const firstGas = firstTxGas(chain);
  const setupGas = gasPerTx(chain);
  const secondGas = gasPerTx(secondChain);
  const weeklyGas = gasPerTx(chain);
  // The exit unwinds both positions: one transaction on each chain the plan used.
  const exitGas = gasPerTx(chain) + (secondChain === chain ? 0 : gasPerTx(secondChain));
  return {
    chain,
    secondChain,
    primary,
    secondary: Math.max(10, Math.round(primary / 5)),
    hold,
    weeks,
    topUps: weeklyAddsCapital(p) ? 10 * weeks : 0,
    firstGas,
    setupGas,
    secondGas,
    weeklyGas,
    exitGas,
    totalGas: firstGas + setupGas + secondGas + weeklyGas * weeks + exitGas,
  };
}

/**
 * A protocol's farm budget in numbers: the sum of the plan's own costs (planCosts), then the
 * plan's economics. Gas is every transaction the steps name. The capital's opportunity cost is
 * T-bill interest (TBILL_RATE) over the hold. The expected reward is AIRDROP_SHARE of the
 * implied value, shared pro rata by capital (capital / TVL), assuming a drop happens at all, so
 * it is an upper bound. Net = reward - gas - T-bill interest; per hour divides by hands-on time.
 * A plan that does not beat T-bills (net <= 0) is "not worth doing", and the budget says from
 * what capital it would. Review-only rows cost nothing, risk nothing and are "check only".
 */
export function farmBudget(p: SnapshotProtocol, age: number | null, implied: number): FarmBudget {
  if (isReviewOnly(p)) {
    const budget: FarmBudget = {
      primary_capital_usd: 0,
      secondary_capital_usd: 0,
      capital_at_risk_usd: 0,
      gas_usd: 0,
      opportunity_cost_usd: 0,
      break_even_reward_usd: 0,
      hold_days: 0,
      active_minutes: 58,
      review_only: true,
      expected_reward_usd: 0,
      net_usd: 0,
      net_per_hour_usd: 0,
      min_capital_usd: null,
      verdict: 'check only',
      stop_conditions: [],
    };
    budget.stop_conditions = stopConditions(p, budget);
    return budget;
  }
  const k = planCosts(p, age);
  const capital = k.primary + k.secondary + k.topUps;
  const tbillPerDollar = TBILL_RATE * (k.hold / 365);
  const rewardPerDollar = p.tvl_usd > 0 ? (AIRDROP_SHARE * implied) / p.tvl_usd : 0;
  const opportunity = cents(capital * tbillPerDollar);
  const reward = cents(capital * rewardPerDollar);
  const net = cents(reward - k.totalGas - opportunity);
  // Verify 10, wallet 5, setup 15, second position 10, claim check 10, exit 10, the
  // numbers check 5, and 10 minutes for each week's action.
  const minutes = 65 + 10 * k.weeks;
  const edge = rewardPerDollar - tbillPerDollar;
  const budget: FarmBudget = {
    primary_capital_usd: k.primary,
    secondary_capital_usd: k.secondary,
    capital_at_risk_usd: capital,
    gas_usd: k.totalGas,
    opportunity_cost_usd: opportunity,
    break_even_reward_usd: cents(k.totalGas + opportunity),
    hold_days: k.hold,
    active_minutes: minutes,
    review_only: false,
    expected_reward_usd: reward,
    net_usd: net,
    net_per_hour_usd: cents(net / (minutes / 60)),
    min_capital_usd: edge > 0 ? Math.ceil(k.totalGas / edge / 10) * 10 : null,
    verdict: net > 0 ? 'worth doing' : 'not worth doing',
    stop_conditions: [],
  };
  budget.stop_conditions = stopConditions(p, budget);
  return budget;
}

const cents = (n: number): number => Math.round(n * 100) / 100;

/** A row's value range from the held-out residual band, and its nearest live peers by TVL. */
function pricingFor(p: SnapshotProtocol, snapshot: Snapshot, implied: number, band: ResidualBand): Pricing {
  const peers = livePeersForFit(snapshot)
    .map((q) => ({ q, d: Math.abs(Math.log10(q.tvl_usd) - Math.log10(p.tvl_usd)) }))
    .sort((a, b) => a.d - b.d || (a.q.slug < b.q.slug ? -1 : 1))
    .slice(0, 6)
    .map(({ q }) => ({ name: q.name, category: q.category ?? 'Uncategorised', tvl: q.tvl_usd, market_cap: q.mcap_usd! }));
  return {
    implied,
    low: Math.max(1, Math.round(implied * band.low_factor)),
    high: Math.max(1, Math.round(implied * band.high_factor)),
    peers,
  };
}

/** The protocols the board may rank: every watchlist slug (the floor), then every other
 * rankable pre-token protocol, below the floor or above it. */
export function boardProtocols(snapshot: Snapshot): SnapshotProtocol[] {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  }
  return [...chosen.values()];
}

/** The board, strongest first, with ranks 1..n: every row scored by one multiple (or a
 * category's, for v7's legacy ranks), the size fit and the terms. */
export function buildBoard(
  snapshot: Snapshot,
  fit: FittedSize,
  multipleOf: (p: SnapshotProtocol) => number,
  terms: Terms,
  band: ResidualBand,
  model: ModelConstants = MODEL,
): BoardRow[] {
  const scored = boardProtocols(snapshot).map((p): ScoredProtocol => {
    const multiple = multipleOf(p);
    const size = sizeMultiplier(p.tvl_usd, fit);
    const { growthPct, growthMult, maturityMult, age } = impliedValue(p, snapshot.as_of, multiple, model, size, { ...terms, breadth: false });
    // The board's implied value is computed from the rounded components it carries, so the
    // dashboard's recompute from those same numbers reproduces it exactly.
    const multiple6 = Math.round(multiple * 1e6) / 1e6;
    const size4 = round4(size);
    const gm4 = round4(growthMult);
    const mm4 = round4(maturityMult);
    const implied = Math.max(1, Math.round(p.tvl_usd * multiple6 * size4 * gm4 * mm4));
    return { p, multiple: multiple6, size: size4, implied, growthPct, growthMult: gm4, maturityMult: mm4, age };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => boardRowOf(s, i + 1, snapshot, band));
}

/** One scored protocol as a board row. The plan is derived once: farm_steps is the
 * gate's string form of farm_plan, so the page (which reads farm_plan) and board.json
 * always carry the same words. */
function boardRowOf(s: ScoredProtocol, rank: number, snapshot: Snapshot, band: ResidualBand): BoardRow {
  const budget = farmBudget(s.p, s.age, s.implied);
  const plan = farmSteps(s.p, s.age, budget);
  return {
    rank,
    legacy_rank: rank,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token' as const,
    age_days: s.age,
    implied_value_usd: s.implied,
    rank_low: rank,
    rank_high: rank,
    model: {
      base_multiple: s.multiple,
      size_multiplier: s.size,
      growth_pct: s.growthPct,
      growth_multiplier: s.growthMult,
      maturity_multiplier: s.maturityMult,
      age_days: s.age,
    },
    farm_steps: plan.map(stepText),
    farm_plan: plan,
    farm_budget: budget,
    pricing: pricingFor(s.p, snapshot, s.implied, band),
  };
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** v7's ranks, rebuilt the way v7 built them (ridge λ=1 with category multiples, growth and
 * age), only so the page can show how far each row moved. */
export function v7Ranks(snapshot: Snapshot): Map<string, number> {
  const ridge = fitRidge(snapshot, 1);
  const fit: FittedSize = { slope: ridge.slope, reference_tvl_usd: ridge.reference_tvl_usd, live_peers: ridge.live_peers };
  const board = buildBoard(snapshot, fit, (p) => ridge.multiples.get(p.category ?? 'Uncategorised') ?? ridge.globalMedian, V7_TERMS, { low_factor: 1, high_factor: 1 });
  return new Map(board.map((r) => [r.slug, r.rank]));
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's one action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name}.`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('risk')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  if (c.includes('payment')) return `Open a payment channel on ${name} with $${capital} and route one payment through it.`;
  if (c.includes('index')) return `Buy $${capital} of ${name}'s index token on ${chain} and hold it.`;
  if (c.includes('basis')) return `Deposit $${capital} into ${name}'s basis strategy on ${chain} and keep the position.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** A curator or allocator runs vaults, often one per chain, so its plan spreads across two. */
function isCurator(p: SnapshotProtocol): boolean {
  const c = (p.category ?? '').toLowerCase();
  return c.includes('curator') || c.includes('allocator') || c.includes('risk');
}

/** A curator's second vault. A second chain is named only when the snapshot lists one:
 * a single-chain curator is told to diversify by asset on the chain it runs on, never
 * sent to a chain its record does not carry. */
function secondVaultAction(p: SnapshotProtocol, small: number, chain: string): string {
  const other = p.chains.find((c) => c !== chain);
  if (other !== undefined) return `Deposit $${small} into a second ${p.name} vault on ${other} and keep both shares.`;
  return `Deposit $${small} into a second ${p.name} vault on ${chain} that holds a different asset, and keep both shares.`;
}

/** A second qualifying action, different in kind from the first, by category. */
function secondActionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  const small = Math.max(10, Math.round(capital / 5));
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Borrow $${small} against the supply on ${name}, then repay it in full within the week.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Swap $${small} through ${name}'s own pool on ${chain} so the wallet shows a trade as well as liquidity.`;
  if (c.includes('bridge')) return `Bridge $${small} back through ${name} and spend the returned funds in its destination app.`;
  if (c.includes('staking') || c.includes('restak')) return `Claim the staking rewards on ${name} and restake them instead of withdrawing.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Close the hedge on ${name} and open a fresh one half its size.`;
  if (c.includes('prediction')) return `Settle one market on ${name} and place a second position in a different market.`;
  if (isCurator(p)) return secondVaultAction(p, small, chain);
  if (c.includes('payment')) return `Send a second, smaller payment through ${name} to a different address.`;
  return `Use a second feature of ${name} on ${chain} — a swap, a borrow or a vote — so the wallet shows more than one action type.`;
}

/**
 * A protocol's farm plan: eight steps, each an action with a cost and a time. The plan is derived
 * from the protocol's own record (category, chains, TVL and age), never from a hand-written list
 * of names. The first step is verification — the snapshot alone proves neither that a campaign is
 * running nor that a wallet qualifies — then safety, the farming itself, the hold, the claim and
 * the exit. A review-only protocol gets six verification steps instead and no capital at all:
 * its market is directional, so the plan says what to check, not what to fund. A funded plan
 * opens with its own economics (decideStep): whether it beats T-bills at the plan's size.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null, budget: FarmBudget): FarmStep[] {
  const steps = baseSteps(p, age);
  return budget.review_only ? steps : [decideStep(budget), ...steps];
}

/** The plan's first step: the numbers, before any money moves. */
function decideStep(b: FarmBudget): FarmStep {
  const usd = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(n).toFixed(2)}`;
  const per = `${usd(b.net_per_hour_usd)} an hour`;
  const verdict =
    b.verdict === 'worth doing'
      ? `It beats T-bills at this size: worth doing if the campaign checks out.`
      : `Not worth doing at this size: it loses to simply holding T-bills${b.min_capital_usd === null ? ' at any size' : `, and only beats them from about $${b.min_capital_usd} of capital`}.`;
  return {
    text: `Run the numbers first. If a drop happens and gives users ${Math.round(AIRDROP_SHARE * 100)}% of the implied value pro rata, $${b.capital_at_risk_usd} earns about $${b.expected_reward_usd.toFixed(2)}, against $${b.gas_usd} of gas and $${b.opportunity_cost_usd.toFixed(2)} of T-bill interest forgone (${TBILL_NOTE}): net ${usd(b.net_usd)}, ${per} of hands-on time. ${verdict}`,
    cost: '$0',
    time: '5 minutes',
  };
}

function baseSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  if (isReviewOnly(p)) {
    return [
      {
        text: `Open ${p.name}'s own site and docs first and check the domain, the chain it runs on and whether it publishes any points or rewards terms. Nothing in this snapshot proves a campaign exists or that any wallet qualifies.`,
        cost: '$0',
        time: '10 minutes',
      },
      {
        text: `Read what the protocol actually asks for on ${chain} and do not fund a position to find out. If no low-risk route is documented, keep the entry as watch-only.`,
        cost: '$0',
        time: '15 minutes',
      },
      {
        text: `Work out how you would exit before you enter: check the withdrawal path and whether any program names this action as qualifying. Never transact only to look active.`,
        cost: '$0',
        time: '10 minutes',
      },
      {
        text: `Note the official announcement channel and write down which facts are still missing before this entry could be farmed.`,
        cost: '$0',
        time: '5 minutes',
      },
      {
        text: `Watch the official channel for a claim. Only if a real claim opens, confirm the domain, the network and the fee first; otherwise do nothing.`,
        cost: '$0',
        time: '10 minutes',
      },
      {
        text: `Leave the entry on the watchlist until the missing facts are on record. A protocol having no token yet is not evidence it will reward activity.`,
        cost: '$0',
        time: '8 minutes',
      },
    ];
  }
  const k = planCosts(p, age);
  const fee = (usd: number, on: string) => `$${usd} of ${on === 'Bitcoin' ? 'network fees' : 'gas'} on ${on}`;
  const two = k.secondChain !== k.chain;
  return [
    {
      text: `Find ${p.name}'s official app and docs and check the domain, the supported network and the rewards terms before funding anything: the snapshot alone proves neither that a campaign is running nor that a wallet qualifies.`,
      cost: 'no fee to check',
      time: '10 minutes',
    },
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm, keep its seed phrase offline, and fund it on ${chain}${two ? ` and ${k.secondChain}` : ''}.`,
      cost: `about ${fee(k.firstGas, chain)} for the first transaction`,
      time: '5 minutes',
    },
    {
      text: actionFor(p, k.primary, chain),
      cost: `$${k.primary} of capital and about ${fee(k.setupGas, chain)}`,
      time: '15 minutes to set up',
    },
    {
      text: secondActionFor(p, k.primary, chain),
      cost: `about ${fee(k.secondGas, k.secondChain)}`,
      time: '10 minutes',
    },
    {
      text: weeklyActionFor(p, chain),
      cost: `about ${fee(k.weeklyGas, chain)} a week for ${k.weeks} weeks: $${k.weeklyGas * k.weeks} in all`,
      time: '10 minutes a week',
    },
    {
      text: `Hold the positions for at least ${k.hold} days so the activity is counted in more than one snapshot.`,
      cost: `the $${k.primary + k.secondary + k.topUps} stays in the positions${k.topUps ? `, the weekly $10s included` : ''}`,
      time: `${k.hold} days`,
    },
    {
      text: `Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes; never pay anyone to claim for you.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: exitActionFor(p, k),
      cost: `about $${k.exitGas} of gas to unwind${two ? ' on both chains' : ''}`,
      time: '10 minutes',
    },
  ];
}

/** Whether weeklyActionFor deposits $10 (and so adds to the capital at risk) rather than
 * swapping, compounding, restaking or bridging money that is already in play. */
function weeklyAddsCapital(p: SnapshotProtocol): boolean {
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return false;
  if (c.includes('staking') || c.includes('restak') || c.includes('bridge')) return false;
  return true;
}

/** The weekly qualifying action, in the category's own terms: repeat the kind of thing
 * the plan set up, at a small size, so the wallet keeps a steady record of real use. */
function weeklyActionFor(p: SnapshotProtocol, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Each week, add $10 to the supply on ${name} or repay part of the borrow, one transaction on ${chain}.`;
  if (c.includes('dex')) return `Each week, make one $10 swap through ${name} on ${chain}, in either direction.`;
  if (c.includes('yield') || c.includes('leveraged farm')) return `Each week, compound or harvest the ${name} position on ${chain} instead of leaving rewards idle.`;
  if (c.includes('staking') || c.includes('restak')) return `Each week, restake the rewards ${name} has paid on ${chain}.`;
  if (isCurator(p)) return `Each week, top up the ${name} vault on ${chain} with $10.`;
  if (c.includes('rwa') || c.includes('basis') || c.includes('stable')) return `Each week, add $10 to the ${name} position on ${chain} or claim its accrued yield.`;
  if (c.includes('bridge')) return `Each week, bridge $10 through ${name} and spend it in a destination app.`;
  return `Each week, make one small qualifying action on ${name} on ${chain}: a $10 deposit or a governance vote.`;
}

/** The exit, named for what the plan opened: reverse order, with gas kept back for it. */
function exitActionFor(p: SnapshotProtocol, k: PlanCosts): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  const where = k.secondChain !== k.chain ? `on ${k.secondChain}, then on ${k.chain}` : `on ${k.chain}`;
  let unwind = `withdraw from ${name} ${where}`;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) unwind = `repay any open borrow on ${name} first, then withdraw the supply ${where}`;
  else if (c.includes('dex')) unwind = `remove the ${name} liquidity ${where}`;
  else if (c.includes('staking') || c.includes('restak')) unwind = `request the unstake on ${name} ${where} and allow for its unbonding wait`;
  else if (isCurator(p)) unwind = `redeem the ${name} vault shares ${where}`;
  return `Exit in reverse order: ${unwind}. Keep gas for the last transaction, and log the wallet, the dates and every transaction.`;
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      mcap_tvl:
        p.mcap_usd !== null && p.tvl_usd > 0 ? Math.round((p.mcap_usd / p.tvl_usd) * 10000) / 10000 : null,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact form for data.js, with the farm plan generated in the page. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    legacy_rank: row.legacy_rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    rank_low: row.rank_low,
    rank_high: row.rank_high,
    base_multiple: row.model.base_multiple,
    size_multiplier: row.model.size_multiplier,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    plan: row.farm_plan,
    farm_budget: row.farm_budget,
    pricing: row.pricing,
  };
}

/** v8's board from the snapshot: one value fit on every live token, the growth and age terms,
 * and the held-out residual band for each row's range. Each row also carries v7's rank. */
export function buildV8Board(snapshot: Snapshot, fit: ValueFit, band: ResidualBand, model: ModelConstants = MODEL): BoardRow[] {
  const board = buildBoard(snapshot, fit, () => fit.base_multiple, V8_TERMS, band, model);
  const legacy = v7Ranks(snapshot);
  for (const row of board) row.legacy_rank = legacy.get(row.slug) ?? row.rank;
  return board;
}

/** Everything the dashboard renders, from a built board. */
export function buildRadar(snapshot: Snapshot, board: BoardRow[], fit: ValueFit, model: ModelConstants = MODEL): RadarData {
  const live = liveRows(snapshot);
  const watch = new Set(snapshot.watchlist);
  return {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    fit,
    tbill_note: TBILL_NOTE,
    airdrop_share: AIRDROP_SHARE,
    watchlist_size: snapshot.watchlist.length,
    watchlist: snapshot.watchlist,
    board_size: board.length,
    early_size: board.filter((r) => !watch.has(r.slug)).length,
    live_size: live.length,
    total_implied_usd: board.reduce((sum, r) => sum + r.implied_value_usd, 0),
    rows: board.map(radarRow),
    live,
  };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
