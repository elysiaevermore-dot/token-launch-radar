import type { fitLaunch } from './fitted.ts';

type FittedLaunch = ReturnType<typeof fitLaunch>;
type PricingEvidence = ReturnType<FittedLaunch['predict']>;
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
// that multiple from the snapshot itself: for every category, the median market-cap-to-TVL ratio of
// the live-token protocols in that category, shrunk toward the global median so a category with one
// or two live protocols cannot set the board on an outlier (one live prediction market sits at a
// ratio of 400, which is why the raw median is capped at 1.0 before shrinking and the used multiple
// at 0.60). Then:
//
//   multiple   = shrink(category median mcap/TVL, global median mcap/TVL)
//   growth     = clamp(change_7d, -60, 120) per cent
//   growthMult = 1 + (growth / 100) x GROWTH_WEIGHT
//   maturity   = 0.6 + min(age_days, 1095) / 1095 x 0.4   (age_days unknown: 365)
//   breadth    = 0.92 + 0.08 x min(chains, 5) / 5
//   implied    = max(1, round(tvl_usd x multiple x growthMult x maturity x breadth))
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
export const MODEL_VERSION = 'radar-2-calibrated';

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

/** A cost scenario, not a forecast or proof of campaign eligibility. */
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
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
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
  farm_budget: FarmBudget;
  pricing?: PricingEvidence;
  legacy_rank?: number;
}

/** The dashboard reads the exact same plan and budget as board.json. */
export interface RadarRow {
  rank: number;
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
  farm_steps: string[];
  farm_budget: FarmBudget;
  pricing?: PricingEvidence;
  legacy_rank?: number;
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
  watchlist_size: number;
  watchlist: string[];
  board_size: number;
  early_size: number;
  live_size: number;
  total_implied_usd: number;
  audit: {watchlist: number; additional: number; recorded: number; screened: number};
  global_median_multiple: number;
  calibration: CalibrationRow[];
  rows: RadarRow[];
  live: LiveRow[];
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

/** The three multipliers and the implied value one protocol gets under `model`. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  multiple: number,
  model: ModelConstants,
): { implied: number; growthPct: number; growthMult: number; maturityMult: number; breadthMult: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult =
    model.maturity_floor +
    (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const breadthMult =
    model.breadth_floor +
    (Math.min(Math.max(protocol.chains.length, 0), model.breadth_chains) / model.breadth_chains) * model.breadth_range;
  const base = protocol.tvl_usd * multiple;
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

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL, fit?: FittedLaunch): BoardRow[] {
  const { byCategory } = calibrate(snapshot, model);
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

  const scored = [...chosen.values()].map((p) => {
    const multiple = byCategory.get(p.category ?? 'Uncategorised') ?? 0.2;
    const { growthPct, growthMult, maturityMult, breadthMult, age } = impliedValue(
      p,
      snapshot.as_of,
      multiple,
      model,
    );
    // The board's implied value is computed from the rounded components it carries, so the
    // dashboard's recompute from those same numbers reproduces it exactly.
    const multiple6 = Math.round(multiple * 1e6) / 1e6;
    const gm4 = round4(growthMult);
    const mm4 = round4(maturityMult);
    const bm4 = round4(breadthMult);
    const implied = Math.max(1, Math.round(p.tvl_usd * multiple6 * gm4 * mm4 * bm4));
    const pricing = fit?.predict(p);
    return { p, multiple: pricing?.sector ?? multiple6, implied: pricing?.implied ?? implied,
      growthPct, size: pricing?.size ?? 1, growthMult: pricing?.growth ?? gm4,
      maturityMult: pricing?.age ?? mm4, breadthMult: pricing?.breadth ?? bm4, age, pricing };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => {
    const plan = farmPlan(s.p, s.age);
    return {
      rank: i + 1,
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
      farm_steps: plan.steps.map(stepText),
      farm_budget: plan.budget,
      pricing: s.pricing,
    };
  });
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

const annualOpportunityRate = 0.05;
const cents = (value: number): number => Math.round(value * 100) / 100;

/** Illustrative per-transaction fees; validate quotes on the actual chain before spending. */
function gasUsdFor(chain: string): number {
  if (chain === 'Ethereum') return 10;
  if (chain === 'Bitcoin') return 3;
  return 1;
}

function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (/lend|cdp|collateral/.test(c)) return `If the app lists an unleveraged supply market on ${chain}, price a $${capital} supply position on ${name}; check the asset and withdrawal rules first.`;
  if (/dex|yield|leveraged farm/.test(c)) return `If supported on ${chain}, price a $${capital} position in an unleveraged pool on ${name}; confirm both assets, fees and exit liquidity.`;
  if (/curator|allocator|risk/.test(c)) return `If a vault is open, price a $${capital} position in a ${name} vault on ${chain}; confirm the underlying asset, deposit cap and withdrawal queue.`;
  if (/stable|rwa|basis/.test(c)) return `Check ${name}'s documented mint, deposit and redemption route on ${chain}. Use $${capital} only as the budget to model, not as a minimum.`;
  if (/stak/.test(c)) return `Check the supported asset, reward terms and unbonding window for ${name} on ${chain}. Model a $${capital} position only if the documented route is open.`;
  return `Find the primary documented product for ${name} on ${chain} and verify the supported asset, deposit cap and exit rules before modeling up to $${capital}.`;
}

/** The sealed snapshot cannot verify campaigns or available products. The
 * plan models one primary position and, for multi-chain curators, a second
 * concurrent vault funded independently. Every fee is counted once. */
export function farmPlan(p: SnapshotProtocol, age: number | null): { steps: FarmStep[]; budget: FarmBudget } {
  const chains = Array.from(new Set(p.chains)).filter(Boolean);
  const chain = chains[0] ?? 'the documented chain';
  const secondChain = chains[1];
  const category = (p.category ?? '').toLowerCase();
  const reviewOnly = chains.length === 0 || /prediction|perpetual|derivative|insurance/.test(category);
  const primary = reviewOnly ? 0 : capitalFor(p);
  const secondary = !reviewOnly && secondChain && /curator|allocator|risk/.test(category)
    ? Math.max(10, Math.round(primary / 5)) : 0;
  const hold = reviewOnly ? 0 : age === null || age >= 365 ? 30 : age < 180 ? 60 : 45;
  const primaryGas = primary ? gasUsdFor(chain) : 0;
  const secondaryGas = secondary ? gasUsdFor(secondChain!) : 0;
  // One approval, one deposit, one exit per position; one conditional claim on the primary chain.
  const gas = 4 * primaryGas + 3 * secondaryGas;
  const committed = primary + secondary;
  const opportunity = cents(committed * hold / 365 * annualOpportunityRate);
  const steps: FarmStep[] = [
    { text: `Find ${p.name}'s official app and docs. Verify the domain, supported network and any rewards terms; the snapshot does not confirm a campaign or eligibility.`, cost: '$0 to check', time: '8 min' },
    { text: reviewOnly ? `Review the documented activity on ${chain} without funding a position. If eligibility or a low-risk route is unclear, leave this as a watch-only entry.` : actionFor(p, primary, chain), cost: reviewOnly ? '$0; no funded scenario' : `$${primary} principal + about $${2 * primaryGas} for approval and entry`, time: '12 min' },
    { text: secondary ? `Only if independently justified, verify a ${p.name} vault on ${secondChain}; the two-vault scenario keeps a second $${secondary} position open alongside the first.` : `Check ${p.name}'s exit route and whether an incentive program explicitly credits the action. Do not add transactions just to generate activity.`, cost: secondary ? `$${secondary} additional principal + about $${2 * secondaryGas} for approval and entry` : '$0 to check', time: '8 min' },
    { text: reviewOnly ? 'Set a watch-only note with the official announcement channel and record what information would make the route assessable.' : `If the route is verified, use ${hold} days only as a review horizon. Record receipts, caps and withdrawal terms; it is not a qualifying holding period.`, cost: reviewOnly ? '$0' : `$${committed} principal exposed in this scenario; no recurring transactions assumed`, time: reviewOnly ? '5 min' : '5 min to log' },
    { text: 'Check official announcements for a claim. If a qualifying claim actually opens, confirm the domain, network and fee; otherwise skip this transaction.', cost: reviewOnly ? '$0; monitoring only' : `about $${primaryGas} if claimed on ${chain}`, time: '5 min' },
    { text: reviewOnly ? 'Keep the entry on the watchlist until the missing facts are documented; do not infer rewards from token status.' : 'Review the position at the chosen horizon and budget for any queue. If exiting, redeem each position separately and leave enough gas.', cost: reviewOnly ? '$0' : `about $${primaryGas + secondaryGas} exit gas; excludes losses, slippage and bridge fees`, time: '8 min' }
  ];
  return {
    steps,
    budget: {
      primary_capital_usd: primary, secondary_capital_usd: secondary, capital_at_risk_usd: committed,
      gas_usd: gas, opportunity_cost_usd: opportunity, break_even_reward_usd: cents(gas + opportunity),
      hold_days: hold, active_minutes: 46, review_only: reviewOnly,
    },
  };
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

/** A board row's compact form for data.js, including the canonical farm plan. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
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
    farm_steps: row.farm_steps,
    farm_budget: row.farm_budget,
    pricing: row.pricing,
    legacy_rank: row.legacy_rank,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL, fit?: FittedLaunch): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model, fit);
  if (fit) {
    const ranks = new Map(buildBoard(snapshot, model).map(r => [r.slug, r.rank]));
    for (const row of board) row.legacy_rank = ranks.get(row.slug);
  }
  const live = liveRows(snapshot);
  const { globalMedian, table } = calibrate(snapshot, model);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const ranked = new Set(board.map(r=>r.slug));
  const recorded = snapshot.protocols.filter(p=>!ranked.has(p.slug)&&!isPreToken(p)).length;
  const screened = snapshot.protocols.length-ranked.size-recorded;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: fit?.info.selected ?? MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    watchlist: snapshot.watchlist,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    audit: {watchlist: board.length-early,additional: early,recorded,screened},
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
