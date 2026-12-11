// Token Radar v8, model radar-8-tested (Node 22, standard library only).
//
// Reads the sealed snapshot from /input/snapshot.json (or --input <file|dir>), tests every
// candidate value factor on held-out live tokens (lib/evidence.ts), builds the ranked board from
// the factors that stay (lib/model.ts), adds each row's bootstrap rank interval and accounts for
// every protocol in the snapshot. Writes /output/board.json and /output/data.js, copies
// dashboard/ and screenshots/ to /output, and writes /output/dossier.json with the vendored
// make.fun library, last.
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, buildV8Board, parseSnapshot, stepText, type BoardRow } from './lib/model.ts';
import { accounting, factorTests, rankIntervals } from './lib/evidence.ts';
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

function fail(message: string): never {
  process.stderr.write(`token radar: ${message}\n`);
  process.exit(1);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const evidence = factorTests(snapshot);
const board = buildV8Board(snapshot, evidence.fit, evidence.band);
rankIntervals(snapshot, board);
const ledger = accounting(snapshot, board);
const radar = buildRadar(snapshot, board, evidence.fit);

const issue = boardIssue(board, snapshot);
if (issue !== null) fail(`the model wrote a board the gate refuses: ${issue}`);
const broken = ledger.checks.find((c) => !c.pass);
if (broken) fail(`integrity check failed: ${broken.name} (${broken.detail})`);

// A second gate, stricter than boardIssue: ranks sit in array order, implied values strictly
// decrease, every stored value equals the page's own recompute from the rounded components,
// every rank interval contains its rank, and the page's plan is board.json's plan word for word.
function boardSound(rows: BoardRow[]): string | null {
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    const m = row.model;
    if (row.rank !== i + 1) return `row ${i + 1} carries rank ${row.rank}`;
    const recomputed = Math.max(1, Math.round(row.tvl_usd * m.base_multiple * m.size_multiplier * m.growth_multiplier * m.maturity_multiplier));
    if (recomputed !== row.implied_value_usd) return `${row.slug} recomputes to $${recomputed}, not $${row.implied_value_usd}`;
    if (i > 0 && row.implied_value_usd >= rows[i - 1]!.implied_value_usd) return `row ${i + 1} ties or outranks row ${i}`;
    if (!(row.rank_low <= row.rank && row.rank <= row.rank_high)) return `${row.slug}'s rank interval misses its rank`;
    if (row.farm_plan.length !== row.farm_steps.length) return `${row.slug}'s page plan and farm_steps differ in length`;
    for (let s = 0; s < row.farm_plan.length; s++) {
      if (stepText(row.farm_plan[s]!) !== row.farm_steps[s]) return `${row.slug} step ${s + 1} reads differently on the page`;
      if (!row.farm_plan[s]!.cost || !row.farm_plan[s]!.time) return `${row.slug} step ${s + 1} states no cost or time`;
    }
  }
  if (new Set(rows.map((r) => r.model.maturity_multiplier)).size < 2) return 'age with no token is not reaching the valuation';
  if (new Set(rows.map((r) => r.model.growth_multiplier)).size < 2) return '7-day growth is not reaching the valuation';
  return null;
}
const sound = boardSound(board);
if (sound !== null) fail(`the board fails the strict gate: ${sound}`);

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), `window.RADAR=${JSON.stringify(radar)};\nwindow.EVIDENCE=${JSON.stringify({ ...evidence, ledger })};\n`);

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
if (shots.length < 3) fail(`screenshots/ holds ${shots.length} images: hand in 3, the board, a detail view and a filtered view`);
for (const name of shots) if (!IMAGE_NAME.test(name)) fail(`screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters`);

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));

const v8 = evidence.models[0]!;
const worth = board.filter((r) => r.farm_budget.verdict === 'worth doing').length;
const funded = board.filter((r) => !r.farm_budget.review_only).length;
process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols accounted for; ${board.length} ranked (${radar.early_size} below the watchlist), all ${snapshot.watchlist.length} watchlist slugs covered\n` +
    `token radar: factors: ${evidence.factors.map((f) => `${f.factor} ${f.status}`).join('; ')}; noise ${evidence.noise.passed ? 'does not help' : 'HELPS'}\n` +
    `token radar: held-out typical miss ${v8.typical_miss}x (${v8.within_3x_pct}% within 3x) on ${evidence.live_n} live tokens; slope ${evidence.fit.slope}\n` +
    `token radar: farm plans beating T-bills at plan size: ${worth} of ${funded} funded plans\n` +
    `token radar: wrote board.json, data.js, dashboard/, screenshots/ (${shots.length}) and dossier.json to ${out}\n`,
);
