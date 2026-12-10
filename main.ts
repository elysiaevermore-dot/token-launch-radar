// Token Radar v7, model radar-5-age-prior (Node 22, standard library only).
//
// The program reads the sealed snapshot from /input/snapshot.json (or --input <file|dir>), scores
// every rankable pre-token protocol with the ridge model in lib/model.ts, writes the ranked
// board to /output/board.json, and copies this repository's dashboard/ and screenshots/ to /output.
// Last, it writes /output/dossier.json, the summary the judge reads, with the vendored make.fun
// library.
//
// The model is chosen, not assumed: lib/analysis.ts runs a nested selection first — the
// lambdas and the terms are picked on the inner rounds alone, and the outer test on the
// untouched largest protocols is the proof — and this program builds the board from the
// selected model. The dashboard is a static page, no framework and no network:
// dashboard/index.html, dashboard/app.css and dashboard/app.js read /output/data.js, which
// this program writes from the same board.
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, fitRidge, parseSnapshot, stepText, type BoardRow, type BoardSelection } from './lib/model.ts';
import { analyseSnapshot, extraScript, selectModel } from './lib/analysis.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own caps (reference/gate.json): the text cap shapes the bytes, the rest refuse. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** --name <value> out of the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
// The model is selected before the board is built: the lambdas and the terms are
// picked on the inner rounds alone, and the outer test is the proof. The board is
// then fitted on all live peers with the selected model.
const selection = selectModel(snapshot);
const boardSelection: BoardSelection | null =
  selection.lambda === null ? null : { ridge: fitRidge(snapshot, selection.lambda), terms: selection.terms };
const { board, radar } = buildRadar(snapshot, undefined, boardSelection);
// The selection and its held-out check, shipped beside the board so the page can
// print how the fit was chosen and how far it misses live tokens it never saw.
const analysis = analyseSnapshot(snapshot, selection);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

// A second gate, stricter than boardIssue: ranks must sit in array order, every TVL must be
// positive, implied values must strictly decrease (boardIssue only forbids an increase), and
// every stored implied value must equal the page's own recompute from the rounded multipliers
// board.json carries. A board that fails any of these never reaches /output.
function boardSound(board: BoardRow[]): string | null {
  for (let i = 0; i < board.length; i++) {
    const row = board[i]!;
    if (row.rank !== i + 1) return `row ${i + 1} carries rank ${row.rank}: the board is not in rank order`;
    if (!(row.tvl_usd > 0)) return `${row.slug} has TVL ${row.tvl_usd}`;
    const recomputed = Math.max(1, Math.round(row.tvl_usd * row.model.category_multiple * row.model.size_multiplier * row.model.growth_multiplier * row.model.maturity_multiplier * row.model.breadth_multiplier));
    if (recomputed !== row.implied_value_usd) return `${row.slug} recomputes to $${recomputed}, not the board's $${row.implied_value_usd}`;
    if (i > 0 && row.implied_value_usd >= board[i - 1]!.implied_value_usd) return `row ${i + 1} ties or outranks row ${i} on implied value`;
    const planIssue = planMismatch(row);
    if (planIssue !== null) return planIssue;
  }
  const ages = new Set(board.map((r) => r.model.maturity_multiplier));
  if (ages.size < 2) return 'every row has the same maturity multiplier: age with no token is not reaching the valuation';
  return null;
}

// The page draws each plan from farm_plan and the gate reads farm_steps: they must be
// one plan in two shapes, step for step and word for word, or the screenshots would
// show a plan board.json does not carry.
function planMismatch(row: BoardRow): string | null {
  if (row.farm_plan.length !== row.farm_steps.length) {
    return `${row.slug} has ${row.farm_plan.length} plan steps for the page but ${row.farm_steps.length} in farm_steps`;
  }
  for (let s = 0; s < row.farm_plan.length; s++) {
    if (stepText(row.farm_plan[s]!) !== row.farm_steps[s]) return `${row.slug} step ${s + 1} reads differently on the page and in board.json`;
    if (!row.farm_plan[s]!.cost || !row.farm_plan[s]!.time) return `${row.slug} step ${s + 1} states no cost or no time`;
  }
  return null;
}

const sound = boardSound(board);
if (sound !== null) {
  process.stderr.write(`token radar: the board fails the strict gate: ${sound}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar) + extraScript(analysis));

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));

process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live set aside)\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} (3 files), ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n` +
    `token radar: strict gate passed: ${board.length} rows strictly decreasing, all ${snapshot.watchlist.length} watchlist slugs covered, page recompute matches\n`,
);
process.stdout.write(
  `token radar: held-out check on ${analysis.validation.live_n} live peers: median error ${analysis.validation.median_abs_pct_error}% (log r ${analysis.validation.log_correlation}); fitted slope ${radar.fit.slope}\n` +
    `token radar: age with no token: ${ageSpread(board)}; every plan on the page matches board.json step for step\n`,
);

/** How widely the age prior spreads the board: its lowest and highest multiplier, and
 * how many rows it holds below 0.8 (listed for less than about 18 months). */
function ageSpread(rows: BoardRow[]): string {
  const m = rows.map((r) => r.model.maturity_multiplier);
  const young = m.filter((x) => x < 0.8).length;
  return `multiplier ${Math.min(...m)} to ${Math.max(...m)}, ${young} of ${rows.length} rows below 0.8`;
}
process.stdout.write(
  `token radar: selection: ${selection.selected} (λ=${selection.lambda ?? '—'}, terms kept: ` +
    `${Object.entries(selection.terms)
      .filter(([, v]) => v)
      .map(([k]) => k)
      .join(', ') || 'none'}); ` +
    selection.candidates
      .map((c) => `${c.name}: ${c.round1.median_abs_pct_error}%/${c.round2.median_abs_pct_error}% (worst ${c.worst_error}%)`)
      .join('; ') +
    `\n` +
    `token radar: outer test on ${selection.outer_test.eval_n} untouched largest: v4 ${selection.outer_test.v4_error}% (r ${selection.outer_test.v4_correlation}) vs v5 ${selection.outer_test.v5_error}% (r ${selection.outer_test.v5_correlation}), delta ${selection.outer_test.delta} points; ` +
    `reverse parity: v4 ${selection.reverse_parity.v4_error}% vs v5 ${selection.reverse_parity.v5_error}%; ` +
    `noise controls fail: ${selection.noise_controls.map((n) => `${n.name} ${n.fails ? 'fails' : 'PASSES'}`).join(', ')}\n`,
);
