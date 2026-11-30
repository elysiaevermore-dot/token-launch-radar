// The token radar's second opinion: a held-out check of the calibration, the odds
// each row's implied value beats its category's live peers, and the counts the
// dashboard's integrity strip prints. Everything here is diagnostic: it reads the
// snapshot and the board the model already scored, and it never feeds back into a
// board value, a multiple or a rank. The dashboard shows it; the board does not
// depend on it.
//
// Held-out check: the live-token protocols (market cap above zero, TVL above
// zero) are sorted by slug and split by parity — even positions fit, odd
// positions are predicted. The multiples are fitted on the fit half alone with
// the model's own calibrate(), then each held-out protocol's market cap is
// predicted from its TVL and its category's fitted multiple (the calibration
// table's rounded used multiple, the same number the dashboard prints; a
// category the fit half never saw falls back to the fit half's global median,
// the same fallback the model uses). Two numbers report the result: the median
// absolute percentage error, and the Pearson correlation between predicted and
// actual market caps on a log10 scale — log, because market caps span orders
// of magnitude and a linear correlation would be set by the two largest
// protocols alone.
//
// Peer odds: for one board row, the share of live-token protocols in its own
// category whose market-cap-to-TVL ratio sits below the row's implied ratio
// (its implied value divided by its TVL). A row at 0.80 beats four in five of
// its live peers on the multiple the market actually pays. A category with
// fewer than three live peers is too thin a distribution to rank against, so
// such a row is ranked against every live token instead; the peer count the
// odds rest on travels with the odds.

import { calibrate, type BoardRow, type Snapshot, type SnapshotProtocol } from './model.ts';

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
 * The held-out check: fit the calibration on the even-slug live protocols and
 * predict the odd-slug ones from TVL alone. The board's own multiples are
 * fitted on all live protocols and are untouched by this — the check only
 * reports how well the fitting procedure holds up on protocols it has not
 * seen.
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
  const { globalMedian, table } = calibrate(fitSnapshot);
  const multiples = new Map(table.map((c) => [c.category, c.used_multiple]));
  const errors: number[] = [];
  const logPredicted: number[] = [];
  const logActual: number[] = [];
  for (const p of heldOut) {
    const multiple = multiples.get(p.category ?? 'Uncategorised') ?? globalMedian;
    const predicted = p.tvl_usd * multiple;
    const actual = p.mcap_usd!;
    errors.push(Math.abs(predicted - actual) / actual);
    logPredicted.push(Math.log10(predicted));
    logActual.push(Math.log10(actual));
  }
  return {
    method: 'fit on even slugs, evaluate on odd slugs, multiples from the calibration table',
    live_n: live.length,
    fit_n: fit.length,
    eval_n: heldOut.length,
    fit_global_median: Math.round(globalMedian * 10000) / 10000,
    median_abs_pct_error: Math.round(medianOf(errors) * 1000) / 10,
    log_correlation: Math.round(pearson(logPredicted, logActual) * 100) / 100,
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
  const { odds, odds_peers } = peerOdds(snapshot, board);
  return {
    version: 'analysis-1',
    total_protocols: snapshot.protocols.length,
    live_peer_count: validation.live_n,
    validation,
    odds,
    odds_peers,
  };
}

/** The analysis as one script line, appended to data.js beside window.RADAR. */
export function extraScript(analysis: RadarAnalysis): string {
  return `window.RADAR_EXTRA=${JSON.stringify(analysis)};\n`;
}
