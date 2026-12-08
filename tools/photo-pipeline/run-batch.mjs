// Runs collect → score → assemble for every city in batch.json, one city at a time.
// Usage: node run-batch.mjs [--reserves] [--redo] [--rescore] [--force] [--skip "City,City"]
// Cities that already have a draft are skipped (unless --redo). A failure in one city is
// logged and the batch moves on. Summary: work/batch-log.txt
// --rescore: score + assemble again for every city that already has photos (no downloads).
// Reviewed drafts keep their photo choices and only get the new scores.
// A city with an empty photo slot (or a draft rejected in review) is swapped for the next
// reserve; see work/puzzle-cities.json for the final list.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { cityDir, findCity, HERE, loadCities, WORK } from './lib.mjs';

const args = process.argv.slice(2);
const RESCORE = args.includes('--rescore');
const batch = JSON.parse(fs.readFileSync(path.join(HERE, 'batch.json'), 'utf8'));
// --skip "Lisbon,Porto": leave these cities as they are (e.g. ones already checked by hand).
const skipArg = args[args.indexOf('--skip') + 1];
const SKIP = new Set(args.includes('--skip') && skipArg ? skipArg.split(',').map((s) => s.trim()) : []);
// --force: assemble also overwrites drafts that were already reviewed (approved ones included).
const FORCE = args.includes('--force');
const list = (RESCORE ? [...batch.cities, ...batch.reserves] : args.includes('--reserves') ? batch.reserves : batch.cities).filter(
  (c) => !SKIP.has(c),
);
const cities = loadCities();
fs.mkdirSync(WORK, { recursive: true });
const logFile = path.join(WORK, 'batch-log.txt');
const log = (s) => {
  console.log(s);
  fs.appendFileSync(logFile, `${new Date().toISOString().slice(11, 19)} ${s}\n`);
};

// A reviewed draft keeps its chosen photos; copy the new scores into it.
function refreshReviewed(dir) {
  const file = path.join(dir, 'draft.json');
  if (!fs.existsSync(file)) return;
  const draft = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!draft.reviewedAt) return;
  const { scores } = JSON.parse(fs.readFileSync(path.join(dir, 'scores.json'), 'utf8'));
  const byId = new Map(scores.map((s) => [s.id, s]));
  for (const [id, p] of Object.entries(draft.photos)) if (byId.has(id)) Object.assign(p, byId.get(id));
  fs.writeFileSync(file, JSON.stringify(draft, null, 1));
}

// Why a draft can't become a puzzle: an empty photo slot, or rejected on the review page.
function unusable(dir) {
  const file = path.join(dir, 'draft.json');
  if (!fs.existsSync(file)) return null;
  const draft = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (draft.status === 'rejected') return 'rejected in review';
  const gaps = draft.slots.filter((s) => !s.chosen).map((s) => s.photo);
  return gaps.length ? `no photo for slot ${gaps.join(', ')}` : null;
}

// A main-list city whose draft is unusable is swapped for the next reserve (in batch.json
// order), which is then run the same way. Final list: work/puzzle-cities.json
const SWAP = !RESCORE && !args.includes('--reserves');
const queue = [...list];
const spare = batch.reserves.filter((r) => !list.includes(r));
const final = [];
const swappedOut = [];
const swapFor = (name, why) => {
  const next = spare.shift();
  log(`${name}: ${why} – ${next ? `SWAPPED for ${next}` : 'NO RESERVES LEFT, add some to batch.json'}`);
  swappedOut.push({ city: name, reason: why, replacedBy: next ?? null });
  if (next) queue.push(next);
};

log(`--- batch start${RESCORE ? ' (rescore)' : ''}: ${list.length} cities ---`);
while (queue.length) {
  const name = queue.shift();
  const city = findCity(cities, name);
  if (!city) {
    log(`${name}: NOT IN CITY LIST`);
    if (SWAP) swapFor(name, 'not in city list');
    continue;
  }
  const dir = cityDir(city);
  if (RESCORE && !fs.existsSync(path.join(dir, 'candidates.json'))) continue;
  if (!RESCORE && !args.includes('--redo') && fs.existsSync(path.join(dir, 'draft.json'))) {
    const why = unusable(dir);
    log(`${name}: draft exists, skipped${why ? ` (${why})` : ''}`);
    if (why && SWAP) swapFor(name, why);
    else final.push(name);
    continue;
  }
  const t0 = Date.now();
  let ok = true;
  for (const step of RESCORE ? ['score.mjs', 'assemble.mjs'] : ['collect.mjs', 'score.mjs', 'assemble.mjs']) {
    const r = spawnSync(process.execPath, [step, city.id, ...(FORCE && step === 'assemble.mjs' ? ['--force'] : [])], { cwd: HERE, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const out = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim().split('\n').filter((l) => !/special-words|scored \d|downloaded$/.test(l));
    fs.appendFileSync(path.join(WORK, `${path.basename(dir)}.log`), `== ${step}\n${out.join('\n')}\n`);
    if (r.status !== 0) {
      log(`${name}: ${step} FAILED – ${out.slice(-2).join(' | ')}`);
      ok = false;
      break;
    }
    if (step === 'collect.mjs') {
      const saved = out.find((l) => l.startsWith('Saved'));
      if (saved) log(`${name}: ${saved.replace(/ to .*/, '')}`);
    }
    if (step === 'score.mjs' && RESCORE) refreshReviewed(dir);
    if (step === 'assemble.mjs') for (const l of out.filter((l) => /^Photo \d|CLIP itself|not overwritten/.test(l))) log(`${name}:   ${l}`);
  }
  if (!ok) continue; // a crash is not a reason to drop the city: fix and rerun
  log(`${name}: done in ${Math.round((Date.now() - t0) / 60000)} min`);
  const why = unusable(dir);
  if (why && SWAP) swapFor(name, why);
  else final.push(name);
}
if (SWAP) {
  fs.writeFileSync(path.join(WORK, 'puzzle-cities.json'), JSON.stringify({ updatedAt: new Date().toISOString(), cities: final, swappedOut }, null, 1));
  log(`${final.length} usable cities${swappedOut.length ? `; swapped out: ${swappedOut.map((s) => s.city).join(', ')}` : ''}`);
}
log('--- batch end ---');
