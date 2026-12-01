// Token Launch Radar — entrypoint.
//
// Reads the sealed DefiLlama snapshot, fits the launch-value and launch-odds
// models in lib/model.ts against the snapshot's own figures, and writes:
//   board.json    the ranked board of pre-token protocols
//   dashboard/    the static page, with data.js written beside index.html
//   screenshots/  the three hand-in images, copied from this repository
//   dossier.json  buildDossier's summary of the dashboard and screenshots
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const repoDir = fileURLToPath(new URL('.', import.meta.url));

/** Read `--name value` or `--name=value` from the arguments, else the fallback. */
function option(name: string, fallback: string): string {
  const args = process.argv.slice(2);
  const at = args.indexOf(`--${name}`);
  if (at >= 0 && args[at + 1] !== undefined) return args[at + 1]!;
  const inline = args.find((a) => a.startsWith(`--${name}=`));
  return inline === undefined ? fallback : inline.slice(name.length + 3);
}

const inputOption = option('input', '/input');
const snapshotPath = inputOption.endsWith('.json') ? inputOption : join(inputOption, 'snapshot.json');
if (!existsSync(snapshotPath)) {
  process.stderr.write(`radar: no snapshot at ${snapshotPath} (pass --input <snapshot.json|directory>)\n`);
  process.exit(2);
}
const outputDir = option('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(snapshotPath, 'utf8'));
const radar = buildRadar(snapshot);
const issue = boardIssue(radar.rows, snapshot);
if (issue !== null) {
  process.stderr.write(`radar: refusing to write a board the gate would refuse: ${issue}\n`);
  process.exit(1);
}

mkdirSync(outputDir, { recursive: true });
writeFileSync(join(outputDir, 'board.json'), `${JSON.stringify({ rows: radar.rows })}\n`);

/** Copy a flat directory of regular files, skipping dot-names; returns the names copied. */
function copyFlat(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const names: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    names.push(name);
  }
  return names;
}

const dashOut = join(outputDir, 'dashboard');
copyFlat(join(repoDir, 'dashboard'), dashOut);
writeFileSync(join(dashOut, 'data.js'), dataScript(radar));

const shotNames = copyFlat(join(repoDir, 'screenshots'), join(outputDir, 'screenshots'));
if (shotNames.length < 3 || shotNames.length > 4) {
  process.stderr.write(`radar: screenshots/ holds ${shotNames.length} images; the hand-in needs 3 or 4\n`);
  process.exit(1);
}

// The dossier is written last: the scorer rebuilds it from this same output
// directory and compares the bytes.
writeFileSync(
  join(outputDir, 'dossier.json'),
  buildDossier(outputDir, {
    text_max_bytes: 65_536,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

process.stdout.write(
  `radar: ${snapshot.protocols.length} protocols as of ${snapshot.as_of}; ` +
    `${radar.rows.length} pre-token rows ranked (${radar.watch_size} watchlist, ${radar.early_size} early), ` +
    `${radar.live_size} already trading and set aside as calibration peers\n`,
);
