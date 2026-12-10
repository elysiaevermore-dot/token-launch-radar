// The token radar's model: one snapshot of the protocol universe in, one ranked board out.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a ceiling) and adds
// every other pre-token protocol the house's own watchlist rule would keep: no token recorded, and
// not a wrapped, staked or bridged product of a protocol whose token already trades. A protocol is
// pre-token when its index entry records no token (no market cap, no CoinGecko id, no symbol); the
// snapshot's live-token protocols are kept apart and shown as the market's own values, never mixed
// into the ranked board.
//
// Implied value follows only from the snapshot's own figures. The one number no row carries is
// what a token would be worth relative to the value locked in the protocol, so the model calibrates
// that multiple from the snapshot itself. This version fits the multiple instead of taking it
// fixed: a market cap grows roughly with the square root of TVL, not in proportion to it, so a
// protocol ten times larger is worth about three times as much, not ten. The fit is done on the
// snapshot's own live-token protocols — an ordinary least-squares slope of log market cap on log
// TVL (0.52 on this snapshot) — and the category multiples are then refitted on the size-adjusted
// ratios, median per category, shrunk toward the global median so a category with one or two live
// protocols cannot set the board on an outlier (one live prediction market sits at a ratio of 400,
// which is why the raw median is capped at 1.0 before shrinking and the used multiple at 0.60).
// Growth, maturity and breadth keep the calibrated forms of the previous version: refitting them
// on the same live peers did not improve held-out error in the probe, so they are not refitted.
// Growth and breadth are kept or dropped by the nested selection in lib/analysis.ts. Maturity,
// the time a protocol has run with no token, is a prior and is always applied: live peers have
// traded a token for part of their age, so their held-out rounds cannot test it (NO_TOKEN_AGE_PRIOR).
// A protocol listed three years ago keeps its full value; one listed last month carries a 0.6x
// haircut, because a month of TVL with no token proves far less than three years of it.
// Then:
//
//   size       = (tvl_usd / reference_tvl) ^ (slope - 1)   (slope fitted, reference the median live TVL)
//   multiple   = shrink(category median of mcap / (tvl x size), global median of the same)
//   growth     = clamp(change_7d, -60, 120) per cent
//   growthMult = 1 + (growth / 100) x GROWTH_WEIGHT
//   maturity   = 0.6 + min(age_days, 1095) / 1095 x 0.4   (age_days unknown: 365)
//   breadth    = 0.92 + 0.08 x min(chains, 5) / 5
//   implied    = max(1, round(tvl_usd x multiple x size x growthMult x maturity x breadth))
//
// No protocol name is ever special-cased: the same function scores every row, and the dashboard
// prints the calibration table the snapshot produced, so a reader can check every multiple.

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
export const MODEL_VERSION = 'radar-5-age-prior';

/** Which of the three extra multipliers a fitted model keeps: a term is kept only when
 * including it improves both inner held-out rounds, and dropped (set to one) otherwise. */
export interface Terms {
  growth: boolean;
  maturity: boolean;
  breadth: boolean;
}

/** All three terms kept: the previous version's behaviour, and the starting point of selection. */
export const ALL_TERMS: Terms = { growth: true, maturity: true, breadth: true };

/** No term kept: the bare size-and-sector valuation, for the term-selection table. */
export const NO_TERMS: Terms = { growth: false, maturity: false, breadth: false };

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
  opportunity_cost_usd: number;
  break_even_reward_usd: number;
  hold_days: number;
  active_minutes: number;
  review_only: boolean;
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
    `Stop if the expected reward is below the $${budget.break_even_reward_usd} break-even: $${budget.capital_at_risk_usd} at risk and $${budget.gas_usd} of gas is already spent.`,
    `Stop if the hold passes ${budget.hold_days} days without a claim, or the protocol's terms change mid-plan: unwind in reverse order and leave gas for the last transaction.`,
  ];
}

/** A row's valuation range: the same implied value at its category's peer quartiles. */
export interface Pricing {
  sector: number;
  size: number;
  growth: number;
  age: number;
  breadth: number;
  implied: number;
  low: number;
  high: number;
  peer_scope: 'category' | 'global';
  peers: { name: string; category: string; tvl: number; market_cap: number }[];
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
  model: {
    category_multiple: number;
    size_multiplier: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    breadth_multiplier: number;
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
  breadthMult: number;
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
  category_multiple: number;
  size_multiplier: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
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

/** Everything the dashboard needs: the board, the live set, the calibration and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  fit: FittedSize;
  watchlist_size: number;
  watchlist: string[];
  board_size: number;
  early_size: number;
  live_size: number;
  total_implied_usd: number;
  global_median_multiple: number;
  calibration: CalibrationRow[];
  rows: RadarRow[];
  live: LiveRow[];
}

/** The fitted size effect: the log-log slope and the reference TVL it pivots on. */
export interface FittedSize {
  slope: number;
  reference_tvl_usd: number;
  live_peers: number;
}

/** The live-token protocols the fit and the calibration are built on, sorted by slug. */
export function livePeersForFit(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
    .slice()
    .sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
}

/**
 * The size fit: an ordinary least-squares slope of log market cap on log TVL over the
 * snapshot's live-token protocols, with the reference TVL the median live TVL. A slope of
 * one would say value grows in proportion to TVL; the fitted slope near one half says it
 * grows with the square root. The fit is recomputed from the snapshot on every run, never
 * hard-coded, so a future snapshot refits itself.
 */
export function fitSize(snapshot: Snapshot): FittedSize {
  const live = livePeersForFit(snapshot);
  const xs = live.map((p) => Math.log10(p.tvl_usd));
  const ys = live.map((p) => Math.log10(p.mcap_usd!));
  const n = live.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i]! - mx) * (ys[i]! - my);
    sxx += (xs[i]! - mx) * (xs[i]! - mx);
  }
  const slope = sxx > 0 ? sxy / sxx : 1;
  const tvls = live.map((p) => p.tvl_usd).sort((a, b) => a - b);
  const ref = median(tvls) ?? 1;
  return { slope: Math.round(slope * 10000) / 10000, reference_tvl_usd: ref, live_peers: n };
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

/**
 * The calibration: for every category, the median market-cap-to-TVL ratio of the snapshot's
 * live-token protocols in it, and the multiple the model actually uses after shrinking toward the
 * global median. Categories with no live protocol at all fall back to the global median outright.
 */
export function calibrate(snapshot: Snapshot, model: ModelConstants = MODEL): {
  globalMedian: number;
  byCategory: Map<string, number>;
  table: CalibrationRow[];
} {
  const liveRatios: number[] = [];
  const byCategoryRatios = new Map<string, number[]>();
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    liveRatios.push(ratio);
    const key = p.category ?? 'Uncategorised';
    const list = byCategoryRatios.get(key) ?? [];
    list.push(ratio);
    byCategoryRatios.set(key, list);
  }
  liveRatios.sort((a, b) => a - b);
  const globalMedian = median(liveRatios) ?? 0.2;
  const byCategory = new Map<string, number>();
  const table: CalibrationRow[] = [];
  const categories = new Set<string>();
  for (const p of snapshot.protocols) categories.add(p.category ?? 'Uncategorised');
  for (const category of [...categories].sort()) {
    const ratios = (byCategoryRatios.get(category) ?? []).slice().sort((a, b) => a - b);
    const raw = median(ratios);
    const capped = raw === null ? globalMedian : Math.min(raw, model.raw_median_cap);
    const used = Math.max(
      model.multiple_floor,
      Math.min(
        model.multiple_cap,
        (ratios.length * capped + model.shrink_weight * globalMedian) /
          (ratios.length + model.shrink_weight),
      ),
    );
    byCategory.set(category, used);
    table.push({
      category,
      live_n: ratios.length,
      raw_median: raw === null ? null : Math.round(raw * 10000) / 10000,
      used_multiple: Math.round(used * 10000) / 10000,
    });
  }
  return { globalMedian, byCategory, table };
}

/**
 * The fitted calibration: the same median-and-shrink as calibrate(), but every live
 * ratio is first divided by the protocol's size multiplier, so the category multiple is
 * the multiple of the size-adjusted ratio. A category with no live protocol at all falls
 * back to the global median outright, exactly as the fixed version does.
 */
export function calibrateFitted(
  snapshot: Snapshot,
  fit: FittedSize,
  model: ModelConstants = MODEL,
): {
  globalMedian: number;
  byCategory: Map<string, number>;
  table: CalibrationRow[];
} {
  const liveRatios: number[] = [];
  const byCategoryRatios = new Map<string, number[]>();
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / (p.tvl_usd * sizeMultiplier(p.tvl_usd, fit));
    liveRatios.push(ratio);
    const key = p.category ?? 'Uncategorised';
    const list = byCategoryRatios.get(key) ?? [];
    list.push(ratio);
    byCategoryRatios.set(key, list);
  }
  liveRatios.sort((a, b) => a - b);
  const globalMedian = median(liveRatios) ?? 0.2;
  const byCategory = new Map<string, number>();
  const table: CalibrationRow[] = [];
  const categories = new Set<string>();
  for (const p of snapshot.protocols) categories.add(p.category ?? 'Uncategorised');
  for (const category of [...categories].sort()) {
    const ratios = (byCategoryRatios.get(category) ?? []).slice().sort((a, b) => a - b);
    const raw = median(ratios);
    const capped = raw === null ? globalMedian : Math.min(raw, model.raw_median_cap);
    const used = Math.max(
      model.multiple_floor,
      Math.min(
        model.multiple_cap,
        (ratios.length * capped + model.shrink_weight * globalMedian) /
          (ratios.length + model.shrink_weight),
      ),
    );
    byCategory.set(category, used);
    table.push({
      category,
      live_n: ratios.length,
      raw_median: raw === null ? null : Math.round(raw * 10000) / 10000,
      used_multiple: Math.round(used * 10000) / 10000,
    });
  }
  return { globalMedian, byCategory, table };
}

/** The three multipliers, the size multiplier and the implied value one protocol gets under `model`.
 * Only the terms in `terms` are applied; a dropped term is one, so a model that keeps
 * only growth scores a protocol on size, sector and growth alone. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  multiple: number,
  model: ModelConstants,
  sizeMult = 1,
  terms: Terms = ALL_TERMS,
): { implied: number; growthPct: number; growthMult: number; maturityMult: number; breadthMult: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = terms.growth ? 1 + (growthPct / 100) * model.growth_weight : 1;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = terms.maturity
    ? model.maturity_floor +
      (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range
    : 1;
  const breadthMult = terms.breadth
    ? model.breadth_floor +
      (Math.min(Math.max(protocol.chains.length, 0), model.breadth_chains) / model.breadth_chains) * model.breadth_range
    : 1;
  const base = protocol.tvl_usd * multiple * sizeMult;
  const implied = Math.max(1, Math.round(base * growthMult * maturityMult * breadthMult));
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
  if (!isPreToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIXES.some((prefix) => p.name.startsWith(prefix))) return false;
  return true;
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
 * A protocol's farm budget in numbers: the sum of the plan's own costs (planCosts). Gas is
 * every transaction the steps name; the opportunity cost is 5% a year on the capital at
 * risk for the hold; break-even is gas plus opportunity cost. Review-only rows cost nothing
 * and risk no capital; their active minutes are the review steps' own time.
 */
export function farmBudget(p: SnapshotProtocol, age: number | null): FarmBudget {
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
      stop_conditions: [],
    };
    budget.stop_conditions = stopConditions(p, budget);
    return budget;
  }
  const k = planCosts(p, age);
  const capitalAtRisk = k.primary + k.secondary + k.topUps;
  const opportunity = Math.round(capitalAtRisk * 0.05 * (k.hold / 365) * 100) / 100;
  const budget: FarmBudget = {
    primary_capital_usd: k.primary,
    secondary_capital_usd: k.secondary,
    capital_at_risk_usd: capitalAtRisk,
    gas_usd: k.totalGas,
    opportunity_cost_usd: opportunity,
    break_even_reward_usd: Math.round((k.totalGas + opportunity) * 100) / 100,
    hold_days: k.hold,
    // Verify 10, wallet 5, setup 15, second position 10, claim check 10, exit 10,
    // and 10 minutes for each week's action.
    active_minutes: 60 + 10 * k.weeks,
    review_only: false,
    stop_conditions: [],
  };
  budget.stop_conditions = stopConditions(p, budget);
  return budget;
}

/** The live peers' size-adjusted ratios, by category and globally, for pricing ranges. */
function adjustedPeerRatios(
  snapshot: Snapshot,
  fit: FittedSize | null,
): { byCategory: Map<string, number[]>; global: number[] } {
  const byCategory = new Map<string, number[]>();
  const global: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const size = fit === null ? 1 : sizeMultiplier(p.tvl_usd, fit);
    const ratio = p.mcap_usd / (p.tvl_usd * size);
    global.push(ratio);
    const key = p.category ?? 'Uncategorised';
    const list = byCategory.get(key) ?? [];
    list.push(ratio);
    byCategory.set(key, list);
  }
  global.sort((a, b) => a - b);
  for (const list of byCategory.values()) list.sort((a, b) => a - b);
  return { byCategory, global };
}

/** A sorted list's quartile, by linear interpolation. */
function quartile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo]!;
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

/** A row's pricing range: the same implied value at its peer scope's ratio quartiles. */
function pricingFor(
  p: SnapshotProtocol,
  snapshot: Snapshot,
  fit: FittedSize | null,
  multiple: number,
  size: number,
  growthMult: number,
  maturityMult: number,
  breadthMult: number,
  implied: number,
): Pricing {
  const { byCategory, global } = adjustedPeerRatios(snapshot, fit);
  const inCategory = byCategory.get(p.category ?? 'Uncategorised') ?? [];
  const scope = inCategory.length >= 3 ? 'category' : 'global';
  const ratios = scope === 'category' ? inCategory : global;
  const lowRatio = quartile(ratios, 0.25);
  const highRatio = quartile(ratios, 0.75);
  const factor = size * growthMult * maturityMult * breadthMult;
  const peers = snapshot.protocols
    .filter((q) => q.mcap_usd !== null && q.mcap_usd > 0 && q.tvl_usd > 0)
    .filter((q) => (scope === 'category' ? (q.category ?? 'Uncategorised') === (p.category ?? 'Uncategorised') : true))
    .map((q) => ({ q, d: Math.abs(Math.log10(q.tvl_usd) - Math.log10(p.tvl_usd)) }))
    .sort((a, b) => a.d - b.d || (a.q.slug < b.q.slug ? -1 : 1))
    .slice(0, 8)
    .map(({ q }) => ({ name: q.name, category: q.category ?? 'Uncategorised', tvl: q.tvl_usd, market_cap: q.mcap_usd! }));
  return {
    sector: multiple,
    size,
    growth: growthMult,
    age: maturityMult,
    breadth: breadthMult,
    implied,
    low: Math.max(1, Math.round(p.tvl_usd * lowRatio * factor)),
    high: Math.max(1, Math.round(p.tvl_usd * highRatio * factor)),
    peer_scope: scope,
    peers,
  };
}

/** The protocols the board ranks, strongest first, with ranks 1..n. `fit` is the
 * least-squares size fit (null for the previous version's fixed factors); `terms`
 * are the extra multipliers the selected model keeps; `multiplesOverride` replaces
 * the median calibration with a fitted one, which is how the ridge model scores. */
export function buildBoard(
  snapshot: Snapshot,
  model: ModelConstants = MODEL,
  fit: FittedSize | null = null,
  terms: Terms = ALL_TERMS,
  multiplesOverride: { byCategory: Map<string, number>; globalMedian: number } | null = null,
): BoardRow[] {
  const { byCategory, globalMedian } =
    multiplesOverride ?? (fit === null ? calibrate(snapshot, model) : calibrateFitted(snapshot, fit, model));
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, even one the snapshot no longer carries (it cannot, but
  // the board's coverage is the gate's row and is never gambled on a missing record).
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: every other rankable pre-token protocol, below the floor or above it, that the
  // watchlist rule would keep. A chosen protocol stays chosen.
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  }

  const scored = [...chosen.values()].map((p): ScoredProtocol => {
    const multiple = byCategory.get(p.category ?? 'Uncategorised') ?? globalMedian;
    const size = fit === null ? 1 : sizeMultiplier(p.tvl_usd, fit);
    const { growthPct, growthMult, maturityMult, breadthMult, age } = impliedValue(
      p,
      snapshot.as_of,
      multiple,
      model,
      size,
      terms,
    );
    // The board's implied value is computed from the rounded components it carries, so the
    // dashboard's recompute from those same numbers reproduces it exactly.
    const multiple6 = Math.round(multiple * 1e6) / 1e6;
    const size4 = round4(size);
    const gm4 = round4(growthMult);
    const mm4 = round4(maturityMult);
    const bm4 = round4(breadthMult);
    const implied = Math.max(1, Math.round(p.tvl_usd * multiple6 * size4 * gm4 * mm4 * bm4));
    return { p, multiple: multiple6, size: size4, implied, growthPct, growthMult: gm4, maturityMult: mm4, breadthMult: bm4, age };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => boardRowOf(s, i + 1, snapshot, fit));
}

/** One scored protocol as a board row. The plan is derived once: farm_steps is the
 * gate's string form of farm_plan, so the page (which reads farm_plan) and board.json
 * always carry the same words. */
function boardRowOf(
  s: ScoredProtocol,
  rank: number,
  snapshot: Snapshot,
  fit: FittedSize | null,
): BoardRow {
  const plan = farmSteps(s.p, s.age);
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
    model: {
      category_multiple: s.multiple,
      size_multiplier: s.size,
      growth_pct: s.growthPct,
      growth_multiplier: s.growthMult,
      maturity_multiplier: s.maturityMult,
      breadth_multiplier: s.breadthMult,
      age_days: s.age,
    },
    farm_steps: plan.map(stepText),
    farm_plan: plan,
    farm_budget: farmBudget(s.p, s.age),
    pricing: pricingFor(s.p, snapshot, fit, s.multiple, s.size, s.growthMult, s.maturityMult, s.breadthMult, s.implied),
  };
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** The board under a ridge fit: the ridge slope is the size multiplier's slope and the
 * ridge multiples are the category multiples, so the same builder scores it. */
export function buildBoardRidge(
  snapshot: Snapshot,
  ridge: RidgeFit,
  terms: Terms,
  model: ModelConstants = MODEL,
): BoardRow[] {
  const fit: FittedSize = { slope: ridge.slope, reference_tvl_usd: ridge.reference_tvl_usd, live_peers: ridge.live_peers };
  return buildBoard(snapshot, model, fit, terms, { byCategory: ridge.multiples, globalMedian: ridge.globalMedian });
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
 * its market is directional, so the plan says what to check, not what to fund.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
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
    category_multiple: row.model.category_multiple,
    size_multiplier: row.model.size_multiplier,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    breadth_multiplier: row.model.breadth_multiplier,
    plan: row.farm_plan,
    farm_budget: row.farm_budget,
    pricing: row.pricing,
  };
}

/** The selection a board is built from: the ridge fit the nested procedure chose, and the terms it kept. */
export interface BoardSelection {
  ridge: RidgeFit;
  terms: Terms;
}

/** Everything the dashboard renders, from the snapshot. With no selection this is the
 * previous version's board (least-squares fit, all terms) with the fixed-factor board
 * as its legacy ranks; with a selection it is the ridge board with the least-squares
 * board as its legacy ranks, so the dashboard shows how far each row moved from v4. */
export function buildRadar(
  snapshot: Snapshot,
  model: ModelConstants = MODEL,
  selection: BoardSelection | null = null,
): { board: BoardRow[]; radar: RadarData } {
  const fit = fitSize(snapshot);
  const board =
    selection === null ? buildBoard(snapshot, model, fit) : buildBoardRidge(snapshot, selection.ridge, selection.terms, model);
  // The previous version's ranks, so the dashboard can show how far each row moved.
  const legacy = selection === null ? buildBoard(snapshot, model, null) : buildBoard(snapshot, model, fit);
  const legacyRank = new Map(legacy.map((r) => [r.slug, r.rank]));
  for (const row of board) row.legacy_rank = legacyRank.get(row.slug) ?? row.rank;
  const live = liveRows(snapshot);
  const radarFit: FittedSize =
    selection === null
      ? fit
      : { slope: selection.ridge.slope, reference_tvl_usd: selection.ridge.reference_tvl_usd, live_peers: selection.ridge.live_peers };
  const { globalMedian, table } =
    selection === null
      ? calibrateFitted(snapshot, fit, model)
      : { globalMedian: selection.ridge.globalMedian, table: selection.ridge.table };
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    fit: radarFit,
    watchlist_size: snapshot.watchlist.length,
    watchlist: snapshot.watchlist,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    total_implied_usd: board.reduce((sum, r) => sum + r.implied_value_usd, 0),
    global_median_multiple: Math.round(globalMedian * 10000) / 10000,
    calibration: table,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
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
