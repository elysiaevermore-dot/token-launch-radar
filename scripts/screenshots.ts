// Re-take the three screenshots the dossier carries, from a built output directory:
//   node main.ts --input <snapshot.json> --output out
//   node scripts/screenshots.ts out
// Each shot is one dashboard link opened in headless Chrome (or Edge) at 1440×900, so a
// screenshot always shows what that link renders from this build's data. The browser is
// $CHROME, else the first standard install found. Node 22, standard library only; this is
// a development tool and the graded program never runs it.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** What each screenshot shows: the page's own link for it. */
export const SHOTS: { file: string; hash: string; shows: string }[] = [
  { file: '1-board.png', hash: '', shows: 'the board, ranked by implied value' },
  { file: '2-detail.png', hash: '#p=steakhouse-financial', shows: "rank 1's valuation and farm plan" },
  { file: '3-filtered.png', hash: '#chain=Base&grow=1', shows: 'Base protocols whose TVL grew this week' },
];

const CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
];

function browser(): string {
  const named = process.env.CHROME;
  if (named) return named;
  const found = CANDIDATES.find((p) => existsSync(p));
  if (!found) throw new Error('no Chrome or Edge found: set CHROME to the browser binary');
  return found;
}

/** A PNG's pixel size, read from its IHDR chunk. */
function pngSize(file: string): { width: number; height: number } {
  const b = readFileSync(file);
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

function main(outDir: string): void {
  const page = join(resolve(outDir), 'dashboard', 'index.html');
  if (!existsSync(page)) throw new Error(`no dashboard at ${page}: run main.ts with --output ${outDir} first`);
  const repo = fileURLToPath(new URL('..', import.meta.url));
  const profile = mkdtempSync(join(tmpdir(), 'radar-shots-'));
  try {
    for (const shot of SHOTS) {
      const target = join(repo, 'screenshots', shot.file);
      const run = spawnSync(browser(), [
        '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
        '--window-size=1440,900', '--virtual-time-budget=4000', `--user-data-dir=${profile}`,
        `--screenshot=${target}`, pathToFileURL(page).href + shot.hash,
      ], { stdio: 'ignore', timeout: 60_000 });
      if (run.status !== 0 || !existsSync(target)) throw new Error(`the browser did not write ${shot.file}`);
      const { width, height } = pngSize(target);
      const bytes = statSync(target).size;
      if (width > 1440 || height < 800 || bytes > 524_288) throw new Error(`${shot.file} is ${width}×${height}, ${bytes} bytes: outside the gate's limits`);
      process.stdout.write(`${shot.file}: ${width}×${height}, ${bytes} bytes, ${shot.shows}\n`);
    }
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv[2] ?? 'out');
}
