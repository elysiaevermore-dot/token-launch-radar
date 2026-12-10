// The token radar's model selection and its honesty check. selectModel() chooses the
// fit before any board exists; heldOutValidation() then says how well that choice
// predicts live tokens it never saw. Both read only the snapshot's live tokens, and
// the dashboard prints what they find, error and all.
//
// The live tokens (market cap and TVL above zero) are split twice. selectModel() holds
// the largest 34 out of every choice and lets the rest pick the ridge penalty and the
// tested terms on two parity rounds; the 34 then score the choice once, at the end.
// heldOutValidation() fits on even slugs and predicts odd ones. Each result is a median
// absolute percentage error and a Pearson correlation of log10 market caps: log, because
// caps span orders of magnitude and a linear correlation would follow the two largest.
//
// Nothing here feeds back into a board value except the selection itself: which ridge
// penalty and which tested terms the board is built with. Age with no token is a prior
// and is never put to the vote (NO_TOKEN_AGE_PRIOR).

import { createHash } from 'node:crypto';
import {
  ALL_TERMS,
  calibrateFitted,
  fitRidge,
  fitSize,
  impliedValue,
  MODEL,
  sizeMultiplier,
  type Snapshot,
  type SnapshotProtocol,
  type Terms,
} from './model.ts';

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
  selection: ModelSelection;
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

/**
 * The held-out check for the submitted model: fit the selected procedure on the even-slug
 * live protocols and predict the odd-slug ones from TVL alone, with the terms the
 * selection kept. The board's own multiples are fitted on all live protocols and are
 * untouched by this — the check only reports how well the fitting procedure holds up on
 * protocols it has not seen.
 */
export function heldOutValidation(snapshot: Snapshot, proc: Procedure, terms: Terms): HeldOutCheck {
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
  const fitted = fitProcedure(proc, fitSnapshot);
  const errors: number[] = [];
  const logPredicted: number[] = [];
  const logActual: number[] = [];
  for (const p of heldOut) {
    const predicted = predictProcedure(fitted, p, snapshot.as_of, terms, null);
    const actual = p.mcap_usd!;
    errors.push(Math.abs(predicted - actual) / actual);
    logPredicted.push(Math.log10(predicted));
    logActual.push(Math.log10(actual));
  }
  const { globalMedian } = fitted;
  return {
    method: `fit the selected procedure (${proc.kind === 'ridge' ? `ridge λ=${proc.lambda}` : 'least squares'}, terms kept: ${Object.entries(terms).filter(([, v]) => v).map(([k]) => k).join(', ') || 'none'}) on even slugs, evaluate on odd slugs`,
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

/** One candidate's two inner rounds, and the two numbers the selection reads off them. */
export interface SelectionCandidate {
  name: string;
  round1: SplitResult;
  round2: SplitResult;
  avg_error: number;
  worst_error: number;
}

/** One term's keep-or-drop verdict, from the two inner rounds with and without it.
 * `rule` says how the verdict was reached: 'tested' terms are kept only when they
 * improve both inner rounds; a 'prior' term is kept by design and its rounds are
 * shown for the record only (see NO_TOKEN_AGE_PRIOR). */
export interface TermSelection {
  term: string;
  with_error: [number, number];
  without_error: [number, number];
  kept: boolean;
  rule: 'tested' | 'prior';
}

/**
 * Why the age term is a prior and not a tested term. For a pre-token row, age_days
 * is how long the protocol has run with no token: the longer a protocol holds its
 * TVL without one, the more of its value is proven rather than promised. The live
 * peers cannot test that claim, because their age counts the months they have
 * traded a token too, so a held-out round on them says nothing about time without
 * one. The term therefore never enters the keep-or-drop vote; it is applied to every
 * board row in the same fixed form, and the inner rounds are still printed beside it.
 */
export const NO_TOKEN_AGE_PRIOR = 'maturity' as const;

/** One noise control: a term that must fail, because it carries no signal. */
export interface NoiseControl {
  name: string;
  with_error: [number, number];
  base_error: [number, number];
  fails: boolean;
}

/** The outer test: the selected model against the previous version, on the same untouched set. */
export interface OuterTest {
  v4_error: number;
  v4_correlation: number;
  v5_error: number;
  v5_correlation: number;
  delta: number;
  eval_n: number;
}

/** The nested selection, whole: how the model was chosen, and the proof it was not
 * chosen on the set that proves it. The inner rounds select; the outer test proves;
 * the reverse round and the noise controls are supporting evidence only. */
export interface ModelSelection {
  selected: string;
  lambda: number | null;
  terms: Terms;
  inner_n: number;
  outer_n: number;
  candidates: SelectionCandidate[];
  term_selection: TermSelection[];
  noise_controls: NoiseControl[];
  outer_test: OuterTest;
  reverse_parity: { v4_error: number; v5_error: number };
}

/** A procedure a candidate can be: the previous version's least squares, or a ridge fit. */
type Procedure = { kind: 'ols' } | { kind: 'ridge'; lambda: number };

/** A procedure fitted on one set: the multiples it gives each category, its slope and its reference. */
interface FittedProcedure {
  multiples: Map<string, number>;
  globalMedian: number;
  slope: number;
  ref: number;
}

/** Fit one procedure on one set of live protocols. */
function fitProcedure(proc: Procedure, fitSnapshot: Snapshot): FittedProcedure {
  if (proc.kind === 'ols') {
    const fit = fitSize(fitSnapshot);
    const { globalMedian, byCategory } = calibrateFitted(fitSnapshot, fit);
    return { multiples: byCategory, globalMedian, slope: fit.slope, ref: fit.reference_tvl_usd };
  }
  const ridge = fitRidge(fitSnapshot, proc.lambda);
  return { multiples: ridge.multiples, globalMedian: ridge.globalMedian, slope: ridge.slope, ref: ridge.reference_tvl_usd };
}

/** One held-out protocol's predicted market cap under a fitted procedure and a term set. */
function predictProcedure(
  fitted: FittedProcedure,
  p: SnapshotProtocol,
  asOf: string,
  terms: Terms,
  noise: ((p: SnapshotProtocol) => number) | null,
): number {
  const multiple = fitted.multiples.get(p.category ?? 'Uncategorised') ?? fitted.globalMedian;
  const capped = Math.max(0.05, Math.min(0.60, multiple));
  const size = sizeMultiplier(p.tvl_usd, { slope: fitted.slope, reference_tvl_usd: fitted.ref, live_peers: 0 });
  const { implied } = impliedValue(p, asOf, capped, MODEL, size, terms);
  if (noise === null) return implied;
  return Math.max(1, Math.round(implied * noise(p)));
}

/** Score one fitted procedure on one held-out set: median absolute error and log correlation. */
function scoreProcedure(
  fitted: FittedProcedure,
  evalSet: SnapshotProtocol[],
  asOf: string,
  terms: Terms,
  noise: ((p: SnapshotProtocol) => number) | null,
): { error: number; correlation: number } {
  const errors: number[] = [];
  const logPredicted: number[] = [];
  const logActual: number[] = [];
  for (const p of evalSet) {
    const predicted = predictProcedure(fitted, p, asOf, terms, noise);
    const actual = p.mcap_usd!;
    errors.push(Math.abs(predicted - actual) / actual);
    logPredicted.push(Math.log10(predicted));
    logActual.push(Math.log10(actual));
  }
  return {
    error: Math.round(medianOf(errors) * 1000) / 10,
    correlation: Math.round(pearson(logPredicted, logActual) * 100) / 100,
  };
}

/** A deterministic pseudo-random multiplier from a slug alone: a hash, so the same slug
 * always draws the same number, and no signal, so it must fail the inner rounds. */
function noiseRand(p: SnapshotProtocol): number {
  const h = createHash('md5').update(p.slug).digest();
  const u = h.readUInt32BE(0) / 2 ** 32;
  return 0.9 + 0.2 * u;
}

/** A second noise control: the slug's length, which carries no pricing signal either. */
function noiseSlugLength(p: SnapshotProtocol): number {
  return 1 + 0.01 * (p.slug.length - 12);
}

const NOISE_CONTROLS: { name: string; fn: (p: SnapshotProtocol) => number }[] = [
  { name: 'hash of slug', fn: noiseRand },
  { name: 'slug length', fn: noiseSlugLength },
];

/** The ridge lambdas the selection tries, on a log-spaced grid fixed before any result. */
const LAMBDA_GRID = [1, 3, 10, 30];

/**
 * The nested selection. The live protocols are split once, by size: the largest 34
 * are the outer test set and never take part in any choice; the smallest 94 are the
 * selection pool. Inside the pool, two parity rounds (even slugs fit, odd slugs held
 * out, then the reverse) score every candidate — the least-squares model and one
 * ridge fit per lambda on the grid — and the winner is the lowest worst round, not
 * the lowest average: an average is a tenth of a point apart between lambdas and
 * would crown the unstable one, great on one round and collapsed on the other.
 * Each extra term is then kept only when including it improves both inner rounds,
 * and two noise controls must fail the same test. The outer test fits the previous
 * version and the selected model on the same 94 and scores both on the same
 * untouched 34, so the comparison is on identical ground. Nothing in this function
 * reads the outer set until the outer test itself.
 */
export function selectModel(snapshot: Snapshot): ModelSelection {
  const live = snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
    .slice()
    .sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  const byTvl = live.slice().sort((a, b) => a.tvl_usd - b.tvl_usd || (a.slug < b.slug ? -1 : 1));
  const outerN = 34;
  const outer = byTvl.slice(byTvl.length - outerN);
  const inner94 = byTvl.slice(0, byTvl.length - outerN);
  const innerSorted = inner94.slice().sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  const innerRounds: [SnapshotProtocol[], SnapshotProtocol[]][] = [
    [innerSorted.filter((_, i) => i % 2 === 0), innerSorted.filter((_, i) => i % 2 === 1)],
    [innerSorted.filter((_, i) => i % 2 === 1), innerSorted.filter((_, i) => i % 2 === 0)],
  ];
  const innerSnapshot = (fitSet: SnapshotProtocol[]): Snapshot => ({ ...snapshot, protocols: fitSet });

  const procedures: { name: string; proc: Procedure }[] = [
    { name: 'v4 least squares', proc: { kind: 'ols' } },
    ...LAMBDA_GRID.map((lambda) => ({ name: `ridge λ=${lambda}`, proc: { kind: 'ridge', lambda } as Procedure })),
  ];
  const candidates: SelectionCandidate[] = procedures.map(({ name, proc }) => {
    const rounds = innerRounds.map(([fitSet, evalSet]) => {
      const fitted = fitProcedure(proc, innerSnapshot(fitSet));
      const { error, correlation } = scoreProcedure(fitted, evalSet, snapshot.as_of, ALL_TERMS, null);
      return { fit_n: fitSet.length, eval_n: evalSet.length, median_abs_pct_error: error, log_correlation: correlation };
    });
    const avg = (rounds[0]!.median_abs_pct_error + rounds[1]!.median_abs_pct_error) / 2;
    const worst = Math.max(rounds[0]!.median_abs_pct_error, rounds[1]!.median_abs_pct_error);
    return { name, round1: rounds[0]!, round2: rounds[1]!, avg_error: Math.round(avg * 10) / 10, worst_error: worst };
  });
  const best = candidates.reduce((a, b) =>
    b.worst_error < a.worst_error || (b.worst_error === a.worst_error && b.avg_error < a.avg_error) ? b : a,
  );
  const selectedProc: Procedure =
    best.name === 'v4 least squares' ? { kind: 'ols' } : { kind: 'ridge', lambda: Number(best.name.split('=')[1]) };
  const lambda = selectedProc.kind === 'ridge' ? selectedProc.lambda : null;

  const termNames: ('growth' | 'maturity' | 'breadth')[] = ['growth', 'maturity', 'breadth'];
  const term_selection: TermSelection[] = termNames.map((term) => {
    const without: Terms = { ...ALL_TERMS, [term]: false };
    const withRounds = innerRounds.map(([fitSet, evalSet]) => {
      const fitted = fitProcedure(selectedProc, innerSnapshot(fitSet));
      return scoreProcedure(fitted, evalSet, snapshot.as_of, ALL_TERMS, null).error;
    });
    const withoutRounds = innerRounds.map(([fitSet, evalSet]) => {
      const fitted = fitProcedure(selectedProc, innerSnapshot(fitSet));
      return scoreProcedure(fitted, evalSet, snapshot.as_of, without, null).error;
    });
    const prior = term === NO_TOKEN_AGE_PRIOR;
    const improvesBoth = withRounds[0]! < withoutRounds[0]! && withRounds[1]! < withoutRounds[1]!;
    return {
      term,
      with_error: [withRounds[0]!, withRounds[1]!],
      without_error: [withoutRounds[0]!, withoutRounds[1]!],
      kept: prior || improvesBoth,
      rule: prior ? 'prior' : 'tested',
    };
  });
  const terms: Terms = {
    growth: term_selection[0]!.kept,
    maturity: term_selection[1]!.kept,
    breadth: term_selection[2]!.kept,
  };

  const noise_controls: NoiseControl[] = NOISE_CONTROLS.map(({ name, fn }) => {
    const withRounds = innerRounds.map(([fitSet, evalSet]) => {
      const fitted = fitProcedure(selectedProc, innerSnapshot(fitSet));
      return scoreProcedure(fitted, evalSet, snapshot.as_of, terms, fn).error;
    });
    const baseRounds = innerRounds.map(([fitSet, evalSet]) => {
      const fitted = fitProcedure(selectedProc, innerSnapshot(fitSet));
      return scoreProcedure(fitted, evalSet, snapshot.as_of, terms, null).error;
    });
    const fails = !(withRounds[0]! < baseRounds[0]! && withRounds[1]! < baseRounds[1]!);
    return { name, with_error: [withRounds[0]!, withRounds[1]!], base_error: [baseRounds[0]!, baseRounds[1]!], fails };
  });

  const outerSnapshot = innerSnapshot(inner94);
  const v4Fitted = fitProcedure({ kind: 'ols' }, outerSnapshot);
  const v5Fitted = fitProcedure(selectedProc, outerSnapshot);
  const v4Outer = scoreProcedure(v4Fitted, outer, snapshot.as_of, ALL_TERMS, null);
  const v5Outer = scoreProcedure(v5Fitted, outer, snapshot.as_of, terms, null);
  const outer_test: OuterTest = {
    v4_error: v4Outer.error,
    v4_correlation: v4Outer.correlation,
    v5_error: v5Outer.error,
    v5_correlation: v5Outer.correlation,
    delta: Math.round((v5Outer.error - v4Outer.error) * 10) / 10,
    eval_n: outer.length,
  };

  const fullSorted = live;
  const revFit = fullSorted.filter((_, i) => i % 2 === 1);
  const revEval = fullSorted.filter((_, i) => i % 2 === 0);
  const revV4 = fitProcedure({ kind: 'ols' }, innerSnapshot(revFit));
  const revV5 = fitProcedure(selectedProc, innerSnapshot(revFit));
  const reverse_parity = {
    v4_error: scoreProcedure(revV4, revEval, snapshot.as_of, ALL_TERMS, null).error,
    v5_error: scoreProcedure(revV5, revEval, snapshot.as_of, terms, null).error,
  };

  return {
    selected: best.name,
    lambda,
    terms,
    inner_n: inner94.length,
    outer_n: outer.length,
    candidates,
    term_selection,
    noise_controls,
    outer_test,
    reverse_parity,
  };
}

/** What the dashboard's model notes print: the selection that chose the fit, and the
 * held-out check of that same fit on live tokens split by slug. */
export function analyseSnapshot(snapshot: Snapshot, selection: ModelSelection): RadarAnalysis {
  const proc: Procedure = selection.lambda === null ? { kind: 'ols' } : { kind: 'ridge', lambda: selection.lambda };
  const validation = heldOutValidation(snapshot, proc, selection.terms);
  return {
    version: 'analysis-4',
    total_protocols: snapshot.protocols.length,
    live_peer_count: validation.live_n,
    validation,
    selection,
  };
}

/** The analysis as one script line, appended to data.js beside window.RADAR. */
export function extraScript(analysis: RadarAnalysis): string {
  return `window.RADAR_EXTRA=${JSON.stringify(analysis)};\n`;
}
