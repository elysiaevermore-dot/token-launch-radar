// The radar's evidence, computed before the board and printed at the top of the page, good
// news or bad. Three parts:
//
//   factorTests()   every candidate value factor, tested on live tokens the fit never saw:
//                   5-fold cross-validation repeated 20 times, and a split by listing date
//                   (fit on tokens listed before 2024, test on those listed since).
//   rankIntervals() how much each board rank moves when the live tokens are resampled
//                   (1000 bootstrap refits).
//   accounting()    where each of the snapshot's protocols went, so none is silently dropped.
//
// The error measure is the absolute log10 miss: 0.3 is a factor of two either way. A factor
// "helps" only if dropping it makes held-out error worse with the 90% bootstrap interval of the
// difference above zero at λ = 1, 3 and 10, and the date split agrees in sign. Nothing here reads
// a protocol's name. All randomness is seeded, so two runs write the same bytes.

import {
  ageDays,
  exclusionReason,
  FIT_LAMBDA,
  fitValue,
  isPreToken,
  livePeersForFit,
  predictLog,
  termsMult,
  V8_TERMS,
  type BoardRow,
  type ResidualBand,
  type Snapshot,
  type SnapshotProtocol,
  type Terms,
  type ValueFit,
} from './model.ts';

export type Factor = 'size' | 'growth' | 'age' | 'category' | 'chains';

/** One factor's test result, as the page prints it. */
export interface FactorTest {
  factor: Factor;
  /** Mean held-out error increase when the factor is dropped (positive: the factor helps), by λ. */
  cv: { lambda: number; delta: number; lo: number; hi: number }[];
  /** The same on the listing-date split, at FIT_LAMBDA. */
  time: { delta: number; lo: number; hi: number };
  passed: boolean;
  status: 'kept: passed' | 'dropped: failed' | 'kept: failed, named by the bounty';
}

/** A model's held-out error, on the same folds. */
export interface ModelError {
  label: string;
  median_log_error: number;
  /** 10^median: the typical factor by which a held-out market cap is missed. */
  typical_miss: number;
  within_3x_pct: number;
}

export interface Evidence {
  live_n: number;
  time_fit_n: number;
  time_test_n: number;
  folds: string;
  factors: FactorTest[];
  noise: { name: string; delta: number; lo: number; hi: number; passed: boolean };
  models: ModelError[];
  band: ResidualBand;
  fit: ValueFit;
}

const LAMBDAS = [1, FIT_LAMBDA, 10];
const REPEATS = 20;
const K = 5;
const TIME_CUT = '2024-01-01';

/** A seeded uniform generator (LCG), so every run draws the same folds and resamples. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** A candidate model: which factors it fits or applies. */
interface Spec {
  size: boolean;
  category: boolean;
  terms: Terms;
  noise?: boolean;
}

const FULL: Spec = { size: true, category: true, terms: { growth: true, maturity: true, breadth: true } };
const V8: Spec = { size: true, category: false, terms: V8_TERMS };

function without(spec: Spec, f: Factor): Spec {
  if (f === 'size') return { ...spec, size: false };
  if (f === 'category') return { ...spec, category: false };
  if (f === 'growth') return { ...spec, terms: { ...spec.terms, growth: false } };
  if (f === 'age') return { ...spec, terms: { ...spec.terms, maturity: false } };
  return { ...spec, terms: { ...spec.terms, breadth: false } };
}

/** A noise multiplier from the slug's characters alone, in 0.9..1.1: it carries no signal. */
function noiseMult(p: SnapshotProtocol): number {
  let h = 2166136261;
  for (let i = 0; i < p.slug.length; i++) h = Math.imul(h ^ p.slug.charCodeAt(i), 16777619) >>> 0;
  return 0.9 + 0.2 * (h / 2 ** 32);
}

/** Solve A x = b (small, symmetric positive definite) by Gaussian elimination. */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[piv]![c]!)) piv = r;
    [M[c], M[piv]] = [M[piv]!, M[c]!];
    for (let r = c + 1; r < n; r++) {
      const f = M[r]![c]! / M[c]![c]!;
      for (let k = c; k <= n; k++) M[r]![k]! -= f * M[c]![k]!;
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

/** Fit a spec on `train` and return the signed log10 miss (predicted - actual) for each of `test`.
 * Fitted: the intercept, the size slope (or a fixed slope of one) and category dummies, ridge-
 * penalised by lambda except the intercept. Applied: the fixed-form growth, age and chain terms. */
function heldOut(train: SnapshotProtocol[], test: SnapshotProtocol[], spec: Spec, lambda: number, asOf: string): number[] {
  const cats = spec.category ? [...new Set(train.map((p) => p.category ?? 'Uncategorised'))].sort() : [];
  const cols = (p: SnapshotProtocol): number[] => {
    const r = [1];
    if (spec.size) r.push(Math.log10(p.tvl_usd));
    for (const c of cats) r.push((p.category ?? 'Uncategorised') === c ? 1 : 0);
    return r;
  };
  const offset = (p: SnapshotProtocol): number =>
    (spec.size ? 0 : Math.log10(p.tvl_usd)) + Math.log10(termsMult(p, asOf, spec.terms)) + (spec.noise ? Math.log10(noiseMult(p)) : 0);
  const k = cols(train[0]!).length;
  const A = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const b = new Array<number>(k).fill(0);
  for (const p of train) {
    const r = cols(p);
    const y = Math.log10(p.mcap_usd!) - offset(p);
    for (let i = 0; i < k; i++) {
      b[i]! += r[i]! * y;
      for (let j = 0; j < k; j++) A[i]![j]! += r[i]! * r[j]!;
    }
  }
  for (let i = 1; i < k; i++) A[i]![i]! += lambda;
  const beta = solve(A, b);
  return test.map((p) => {
    const r = cols(p);
    let s = offset(p);
    for (let i = 0; i < k; i++) s += r[i]! * beta[i]!;
    return s - Math.log10(p.mcap_usd!);
  });
}

/** Repeated k-fold: each live token's signed miss, averaged over the repeats it was held out in. */
function crossValidate(live: SnapshotProtocol[], spec: Spec, lambda: number, asOf: string): Map<string, number[]> {
  const misses = new Map<string, number[]>(live.map((p) => [p.slug, []]));
  for (let r = 0; r < REPEATS; r++) {
    const draw = rng(1000 + r);
    const order = live.map((p) => ({ p, u: draw() })).sort((a, b) => a.u - b.u).map((x) => x.p);
    for (let f = 0; f < K; f++) {
      const test = order.filter((_, i) => i % K === f);
      const train = order.filter((_, i) => i % K !== f);
      heldOut(train, test, spec, lambda, asOf).forEach((m, i) => misses.get(test[i]!.slug)!.push(m));
    }
  }
  return misses;
}

const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
function quantile(sorted: number[], q: number): number {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}
const r4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** The 90% bootstrap interval of a mean, over the items (2000 resamples, seeded). */
function bootMean(d: number[], seed: number): { delta: number; lo: number; hi: number } {
  const draw = rng(seed);
  const means: number[] = [];
  for (let b = 0; b < 2000; b++) {
    let s = 0;
    for (let i = 0; i < d.length; i++) s += d[Math.floor(draw() * d.length)]!;
    means.push(s / d.length);
  }
  means.sort((a, b) => a - b);
  return { delta: r4(mean(d)), lo: r4(quantile(means, 0.05)), hi: r4(quantile(means, 0.95)) };
}

/** Per-token mean absolute miss from the cross-validation. */
function absErr(m: Map<string, number[]>, live: SnapshotProtocol[]): number[] {
  return live.map((p) => mean(m.get(p.slug)!.map(Math.abs)));
}

function modelError(label: string, errs: number[]): ModelError {
  const sorted = errs.slice().sort((a, b) => a - b);
  const med = quantile(sorted, 0.5);
  return {
    label,
    median_log_error: Math.round(med * 1000) / 1000,
    typical_miss: Math.round(Math.pow(10, med) * 10) / 10,
    within_3x_pct: Math.round((100 * errs.filter((e) => e < Math.log10(3)).length) / errs.length),
  };
}

/** Every factor tested, the noise control, the models compared, and v8's fit and residual band. */
export function factorTests(snapshot: Snapshot): Evidence {
  const asOf = snapshot.as_of;
  const live = livePeersForFit(snapshot);
  const dated = live.filter((p) => p.listed_at !== null);
  const early = dated.filter((p) => p.listed_at! < TIME_CUT);
  const late = dated.filter((p) => p.listed_at! >= TIME_CUT);

  const factorsInOrder: Factor[] = ['size', 'growth', 'age', 'category', 'chains'];
  const fullByLambda = new Map(LAMBDAS.map((l) => [l, absErr(crossValidate(live, FULL, l, asOf), live)]));
  const fullTime = heldOut(early, late, FULL, FIT_LAMBDA, asOf).map(Math.abs);

  const factors = factorsInOrder.map((factor, fi): FactorTest => {
    const spec = without(FULL, factor);
    const cv = LAMBDAS.map((lambda) => {
      const w = absErr(crossValidate(live, spec, lambda, asOf), live);
      const full = fullByLambda.get(lambda)!;
      return { lambda, ...bootMean(w.map((e, i) => e - full[i]!), 100 + fi * 10 + lambda) };
    });
    const tw = heldOut(early, late, spec, FIT_LAMBDA, asOf).map(Math.abs);
    const time = bootMean(tw.map((e, i) => e - fullTime[i]!), 500 + fi);
    const passed = cv.every((c) => c.lo > 0) && time.delta > 0;
    const named = factor === 'growth' || factor === 'age';
    return { factor, cv, time, passed, status: passed ? 'kept: passed' : named ? 'kept: failed, named by the bounty' : 'dropped: failed' };
  });

  // The noise control: a multiplier from the slug's hash must not "help".
  const withNoise = absErr(crossValidate(live, { ...FULL, noise: true }, FIT_LAMBDA, asOf), live);
  const base = fullByLambda.get(FIT_LAMBDA)!;
  const noiseBoot = bootMean(base.map((e, i) => withNoise[i]! - e), 900);
  // Here a negative delta would mean the noise helped; it passes the check when it does not.
  const noise = { name: 'hash of slug', ...noiseBoot, passed: !(noiseBoot.hi < 0) };

  // The models on the same folds.
  const v8Cv = crossValidate(live, V8, FIT_LAMBDA, asOf);
  const sizeOnly = absErr(crossValidate(live, { size: true, category: false, terms: { growth: false, maturity: false, breadth: false } }, FIT_LAMBDA, asOf), live);
  const v7Like = absErr(crossValidate(live, { size: true, category: true, terms: { growth: true, maturity: true, breadth: false } }, 1, asOf), live);
  const v8Abs = absErr(v8Cv, live);
  const models = [
    modelError('v8: TVL size + 7-day growth + age', v8Abs),
    modelError('TVL size alone', sizeOnly),
    modelError("v7's factors (+ category, λ=1)", v7Like),
  ];

  // The band: the middle half of v8's held-out signed misses. A miss m = log(pred / actual),
  // so the actual value sits at implied x 10^-m.
  const signed = live.map((p) => mean(v8Cv.get(p.slug)!)).sort((a, b) => a - b);
  const band: ResidualBand = {
    low_factor: r4(Math.pow(10, -quantile(signed, 0.75))),
    high_factor: r4(Math.pow(10, -quantile(signed, 0.25))),
  };

  return {
    live_n: live.length,
    time_fit_n: early.length,
    time_test_n: late.length,
    folds: `${K}-fold x ${REPEATS} repeats`,
    factors,
    noise,
    models,
    band,
    fit: fitValue(live, asOf),
  };
}

/** Each board row's 5th..95th percentile rank over 1000 bootstrap refits of the value line. The
 * growth and age terms are fixed, so this is the fit's uncertainty, not the whole model's. */
export function rankIntervals(snapshot: Snapshot, board: BoardRow[], draws = 1000): void {
  const live = livePeersForFit(snapshot);
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const rows = board.map((r) => index.get(r.slug)!);
  const ranks: number[][] = rows.map(() => []);
  const draw = rng(4242);
  for (let b = 0; b < draws; b++) {
    const sample = live.map(() => live[Math.floor(draw() * live.length)]!);
    const fit = fitValue(sample, snapshot.as_of);
    const scores = rows.map((p, i) => ({ i, s: predictLog(fit, p, snapshot.as_of) }));
    scores.sort((a, b2) => b2.s - a.s || a.i - b2.i);
    scores.forEach((x, pos) => ranks[x.i]!.push(pos + 1));
  }
  board.forEach((row, i) => {
    const sorted = ranks[i]!.sort((a, b) => a - b);
    row.rank_low = Math.min(row.rank, Math.round(quantile(sorted, 0.05)));
    row.rank_high = Math.max(row.rank, Math.round(quantile(sorted, 0.95)));
  });
}

/** Where every protocol in the snapshot went, and the checks that must hold. */
export interface Accounting {
  total: number;
  buckets: { label: string; n: number }[];
  checks: { name: string; pass: boolean; detail: string }[];
}

export function accounting(snapshot: Snapshot, board: BoardRow[]): Accounting {
  const onBoard = new Set(board.map((r) => r.slug));
  const fitSet = new Set(livePeersForFit(snapshot).map((p) => p.slug));
  const counts = new Map<string, number>();
  const seen = new Set<string>();
  const bump = (k: string) => counts.set(k, (counts.get(k) ?? 0) + 1);
  for (const p of snapshot.protocols) {
    seen.add(p.slug);
    if (onBoard.has(p.slug)) bump('ranked on the board');
    else if (fitSet.has(p.slug)) bump('token trades: fits the value');
    else if (!isPreToken(p)) bump('token on record, no market cap');
    else bump(`no token, left off: ${exclusionReason(p) ?? 'other'}`);
  }
  const buckets = [...counts.entries()].map(([label, n]) => ({ label, n })).sort((a, b) => b.n - a.n);
  const sum = buckets.reduce((s, b) => s + b.n, 0);
  const missing = snapshot.watchlist.filter((s) => !onBoard.has(s));
  const tokenOnBoard = board.filter((r) => r.mcap_usd !== null || r.gecko_id !== null || r.symbol !== null);
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const unknownAge = board.filter((r) => ageDays(snapshot.as_of, index.get(r.slug)!.listed_at) === null).length;
  return {
    total: snapshot.protocols.length,
    buckets,
    checks: [
      { name: 'every protocol accounted for', pass: sum === snapshot.protocols.length && seen.size === sum, detail: `${sum} of ${snapshot.protocols.length}` },
      { name: 'watchlist covered', pass: missing.length === 0, detail: `${snapshot.watchlist.length - missing.length} of ${snapshot.watchlist.length}` },
      { name: 'no traded token ranked', pass: tokenOnBoard.length === 0, detail: `${tokenOnBoard.length} on the board` },
      { name: 'rows with no listing date (age set to 365 d)', pass: true, detail: String(unknownAge) },
    ],
  };
}
