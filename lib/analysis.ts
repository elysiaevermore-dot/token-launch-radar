// The token radar's second opinion: a held-out check of the fitted valuation, the odds
// each row's implied value beats its category's live peers, and the counts the
// dashboard's integrity strip prints. Everything here is diagnostic: it reads the
// snapshot and the board the model already scored, and it never feeds back into a
// board value, a multiple or a rank. The dashboard shows it; the board does not
// depend on it.
//
// Held-out check, two splits: the live-token protocols (market cap above zero, TVL above
// zero) are split twice. First by slug parity — even positions fit, odd positions are
// predicted — the same split the previous version reported, so the two versions compare.
// Second by size — the smallest protocols fit, the largest 34 are predicted — the hard
// test, because the size effect matters most where the held-out protocols are largest.
// On each split the fitted procedure (log-log slope and size-adjusted category multiples
// from the fit half alone) predicts each held-out protocol's market cap from its TVL and
// its other multipliers. Two numbers report each result: the median absolute percentage
// error, and the Pearson correlation between predicted and actual market caps on a log10
// scale — log, because market caps span orders of magnitude and a linear correlation
// would be set by the two largest protocols alone. The fit report also runs the same two
// splits for the previous version's fixed factors and for the size-plus-sector fit alone,
// so the dashboard can show what the fitting actually bought and on which split.
//
// Peer odds: for one board row, the share of live-token protocols in its own
// category whose market-cap-to-TVL ratio sits below the row's implied ratio
// (its implied value divided by its TVL). A row at 0.80 beats four in five of
// its live peers on the multiple the market actually pays. A category with
// fewer than three live peers is too thin a distribution to rank against, so
// such a row is ranked against every live token instead; the peer count the
// odds rest on travels with the odds.

import { calibrate, calibrateFitted, fitSize, impliedValue, MODEL, sizeMultiplier, type BoardRow, type Snapshot, type SnapshotProtocol } from './model.ts';

/** One live-token protocol, reduced to the ratio the calibration is built on. */
export interface LivePeer {
  slug: string;
  category: string;
  ratio: number;
  mcap_usd: number;
  tvl_usd: number;
}

/** The held-out check's headline numbers. */
export interface HeldOutCheck {
  method: string;
  live_n: number;
  fit_n: number;
  eval_n: number;
  fit_global_median: number;
  median_abs_pct_error: number;
  log_correlation: number;
}

/** Everything the dashboard's second opinion needs, as one JSON object. */
export interface RadarAnalysis {
  version: string;
  total_protocols: number;
  live_peer_count: number;
  validation: HeldOutCheck;
  fit_report: FitReport;
  odds: Record<string, number>;
  odds_peers: Record<string, number>;
}

/** The median of a list, or NaN when it is empty. */
function medianOf(values: number[]): number {
  if (values.length === 0) return NaN;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Pearson's r for two equal-length lists, or 0 when either has no spread. */
function pearson(xs: number[], ys: number[]): number {
  const n = xs.length;
  if (n < 2) return 0;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i]! - mx;
    const dy = ys[i]! - my;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  if (sxx <= 0 || syy <= 0) return 0;
  return sxy / Math.sqrt(sxx * syy);
}

/** Every live-token protocol in the snapshot, sorted by slug for a stable split. */
export function livePeers(snapshot: Snapshot): LivePeer[] {
  const peers: LivePeer[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    peers.push({
      slug: p.slug,
      category: p.category ?? 'Uncategorised',
      ratio: p.mcap_usd / p.tvl_usd,
      mcap_usd: p.mcap_usd,
      tvl_usd: p.tvl_usd,
    });
  }
  peers.sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  return peers;
}

/**
 * The held-out check for the submitted model: fit the fitted procedure on the even-slug
 * live protocols and predict the odd-slug ones from TVL alone, with every multiplier the
 * board itself uses. The board's own multiples are fitted on all live protocols and are
 * untouched by this — the check only reports how well the fitting procedure holds up on
 * protocols it has not seen.
 */
export function heldOutValidation(snapshot: Snapshot): HeldOutCheck {
  const live = snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
    .slice()
    .sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  const fit: SnapshotProtocol[] = [];
  const heldOut: SnapshotProtocol[] = [];
  live.forEach((p, i) => {
    if (i % 2 === 0) fit.push(p);
    else heldOut.push(p);
  });
  const fitSnapshot: Snapshot = { ...snapshot, protocols: fit };
  const fitSizeResult = fitSize(fitSnapshot);
  const { globalMedian, table } = calibrateFitted(fitSnapshot, fitSizeResult);
  const multiples = new Map(table.map((c) => [c.category, c.used_multiple]));
  const errors: number[] = [];
  const logPredicted: number[] = [];
  const logActual: number[] = [];
  for (const p of heldOut) {
    const multiple = multiples.get(p.category ?? 'Uncategorised') ?? globalMedian;
    const size = sizeMultiplier(p.tvl_usd, fitSizeResult);
    const { implied } = impliedValue(p, snapshot.as_of, multiple, MODEL, size);
    const actual = p.mcap_usd!;
    errors.push(Math.abs(implied - actual) / actual);
    logPredicted.push(Math.log10(implied));
    logActual.push(Math.log10(actual));
  }
  return {
    method: 'fit the size slope and size-adjusted multiples on even slugs, evaluate on odd slugs, all multipliers the board uses',
    live_n: live.length,
    fit_n: fit.length,
    eval_n: heldOut.length,
    fit_global_median: Math.round(globalMedian * 10000) / 10000,
    median_abs_pct_error: Math.round(medianOf(errors) * 1000) / 10,
    log_correlation: Math.round(pearson(logPredicted, logActual) * 100) / 100,
  };
}

/** One split's headline numbers for one variant. */
export interface SplitResult {
  fit_n: number;
  eval_n: number;
  median_abs_pct_error: number;
  log_correlation: number;
}

/** One variant's two splits. */
export interface FitVariant {
  name: string;
  parity: SplitResult;
  ordered: SplitResult;
}

/** The fit report: every variant on both splits, so the dashboard shows what fitting bought. */
export interface FitReport {
  selected: string;
  peers: number;
  ordered_holdout: number;
  variants: FitVariant[];
}

/** Predict one held-out protocol's market cap under one variant, from the fit half's fit. */
function predictForVariant(
  p: SnapshotProtocol,
  asOf: string,
  variant: 'fixed' | 'size' | 'full',
  fitSnapshot: Snapshot,
): number {
  if (variant === 'fixed') {
    const { globalMedian, table } = calibrate(fitSnapshot);
    const multiples = new Map(table.map((c) => [c.category, c.used_multiple]));
    const multiple = multiples.get(p.category ?? 'Uncategorised') ?? globalMedian;
    return Math.max(1, p.tvl_usd * multiple);
  }
  const fitSizeResult = fitSize(fitSnapshot);
  const { globalMedian, table } = calibrateFitted(fitSnapshot, fitSizeResult);
  const multiples = new Map(table.map((c) => [c.category, c.used_multiple]));
  const multiple = multiples.get(p.category ?? 'Uncategorised') ?? globalMedian;
  const size = sizeMultiplier(p.tvl_usd, fitSizeResult);
  if (variant === 'size') return Math.max(1, p.tvl_usd * multiple * size);
  const { implied } = impliedValue(p, asOf, multiple, MODEL, size);
  return implied;
}

/** Run one variant on one split and score it. */
function runSplit(
  live: SnapshotProtocol[],
  fitHalf: SnapshotProtocol[],
  heldOut: SnapshotProtocol[],
  snapshot: Snapshot,
  variant: 'fixed' | 'size' | 'full',
): SplitResult {
  const fitSnapshot: Snapshot = { ...snapshot, protocols: fitHalf };
  const errors: number[] = [];
  const logPredicted: number[] = [];
  const logActual: number[] = [];
  for (const p of heldOut) {
    const predicted = predictForVariant(p, snapshot.as_of, variant, fitSnapshot);
    const actual = p.mcap_usd!;
    errors.push(Math.abs(predicted - actual) / actual);
    logPredicted.push(Math.log10(predicted));
    logActual.push(Math.log10(actual));
  }
  return {
    fit_n: fitHalf.length,
    eval_n: heldOut.length,
    median_abs_pct_error: Math.round(medianOf(errors) * 1000) / 10,
    log_correlation: Math.round(pearson(logPredicted, logActual) * 100) / 100,
  };
}

/**
 * The fit report: three variants — the previous version's fixed factors, the size-plus-sector
 * fit alone, and the submitted model — each run on both splits. The parity split sorts by slug
 * and takes even positions to fit; the ordered split sorts by TVL and fits the smallest
 * protocols, holding out the largest 34.
 */
export function fitReport(snapshot: Snapshot): FitReport {
  const live = snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
    .slice()
    .sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  const parityFit: SnapshotProtocol[] = [];
  const parityHeld: SnapshotProtocol[] = [];
  live.forEach((p, i) => {
    if (i % 2 === 0) parityFit.push(p);
    else parityHeld.push(p);
  });
  const byTvl = live.slice().sort((a, b) => a.tvl_usd - b.tvl_usd || (a.slug < b.slug ? -1 : 1));
  const orderedHoldout = 34;
  const orderedFit = byTvl.slice(0, byTvl.length - orderedHoldout);
  const orderedHeld = byTvl.slice(byTvl.length - orderedHoldout);
  const variants: FitVariant[] = (
    [
      ['v3 fixed factors', 'fixed'],
      ['Fitted size + sector', 'size'],
      ['Fitted size, sector, growth, age + breadth', 'full'],
    ] as const
  ).map(([name, variant]) => ({
    name,
    parity: runSplit(live, parityFit, parityHeld, snapshot, variant),
    ordered: runSplit(live, orderedFit, orderedHeld, snapshot, variant),
  }));
  return {
    selected: 'Fitted size, sector, growth, age + breadth',
    peers: live.length,
    ordered_holdout: orderedHoldout,
    variants,
  };
}

/**
 * Each board row's odds against its live peers: the share of the live-token
 * protocols in the row's category whose market-cap-to-TVL ratio sits below
 * the row's implied ratio. Categories with fewer than three live peers fall
 * back to the global peer set, and the peer count is reported per row.
 */
export function peerOdds(
  snapshot: Snapshot,
  board: BoardRow[],
): { odds: Record<string, number>; odds_peers: Record<string, number> } {
  const peers = livePeers(snapshot);
  const byCategory = new Map<string, number[]>();
  const global: number[] = [];
  for (const peer of peers) {
    global.push(peer.ratio);
    const list = byCategory.get(peer.category) ?? [];
    list.push(peer.ratio);
    byCategory.set(peer.category, list);
  }
  global.sort((a, b) => a - b);
  for (const list of byCategory.values()) list.sort((a, b) => a - b);
  const odds: Record<string, number> = {};
  const oddsPeers: Record<string, number> = {};
  for (const row of board) {
    const ratios = byCategory.get(row.category ?? 'Uncategorised') ?? [];
    const pool = ratios.length >= 3 ? ratios : global;
    const rowRatio = row.implied_value_usd / row.tvl_usd;
    let below = 0;
    for (const r of pool) if (r < rowRatio) below++;
    odds[row.slug] = Math.round((below / pool.length) * 1000) / 1000;
    oddsPeers[row.slug] = pool.length;
  }
  return { odds, odds_peers: oddsPeers };
}

/** The whole second opinion, from the snapshot and the board it already scored. */
export function analyseSnapshot(snapshot: Snapshot, board: BoardRow[]): RadarAnalysis {
  const validation = heldOutValidation(snapshot);
  const fit_report = fitReport(snapshot);
  const { odds, odds_peers } = peerOdds(snapshot, board);
  return {
    version: 'analysis-2',
    total_protocols: snapshot.protocols.length,
    live_peer_count: validation.live_n,
    validation,
    fit_report,
    odds,
    odds_peers,
  };
}

/** The analysis as one script line, appended to data.js beside window.RADAR. */
export function extraScript(analysis: RadarAnalysis): string {
  return `window.RADAR_EXTRA=${JSON.stringify(analysis)};\n`;
}

/** The fit report as one script line, so the dashboard can print the variant table. */
export function fitScript(report: FitReport): string {
  return `window.RADAR_FIT=${JSON.stringify(report)};\n`;
}
