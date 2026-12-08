// Step 5: export every APPROVED puzzle into the app.
// Usage: node export.mjs [--dry-run] [--include-drafts] [--local]
//   --include-drafts  also export unreviewed drafts (local play and playtest only – never the final upload)
//   --local           use the 1024 px copies already downloaded instead of fetching 2048 px
//
// The order of puzzles.json is the schedule: puzzle k runs on day `start` + k - 1 (UTC),
// then it wraps around. Puzzles already scheduled keep their place; new ones go at the end.
//
// For each approved draft: re-downloads the 5 chosen photos at 2048 px, resizes to
// 1280 px on the long edge, encodes WebP at ≤150 KB (metadata/EXIF dropped), and names
// each file after a hash of its bytes (todays-town/public/p/<hash>.webp) so nothing in the
// public files reveals the city. Answers, credits and difficulty go to a SERVER-ONLY file:
// todays-town/src/server/data/puzzles.json (bundled into the server, never served).
// Photos no longer referenced are deleted from public/p.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { fetchRetry, loadEnv, pool, ROOT, WORK } from './lib.mjs';

const DRY = process.argv.includes('--dry-run');
const INCLUDE_DRAFTS = process.argv.includes('--include-drafts');
const LOCAL = process.argv.includes('--local');
// Day 1 of the game (UTC). Once set in puzzles.json it is kept, so puzzle numbers don't move.
const DEFAULT_START = '2026-12-05';
const MAX_BYTES = 150 * 1024;
const LONG_EDGE = 1280;
const PUBLIC_DIR = path.join(ROOT, 'todays-town/public/p');
const DATA_FILE = path.join(ROOT, 'todays-town/src/server/data/puzzles.json');

const { MAPILLARY_TOKEN: TOKEN } = loadEnv();
const drafts = fs
  .readdirSync(WORK)
  .map((d) => path.join(WORK, d, 'draft.json'))
  .filter((f) => fs.existsSync(f))
  .map((f) => ({ dir: path.dirname(f), draft: JSON.parse(fs.readFileSync(f, 'utf8')) }))
  .filter(({ draft }) => draft.status === 'approved' || (INCLUDE_DRAFTS && draft.status === 'draft' && draft.slots.every((s) => s.chosen)));
console.log(`${drafts.length} puzzle(s)${INCLUDE_DRAFTS ? ' – unreviewed drafts included, not for the final upload' : ''}`);
if (!drafts.length) process.exit(0);

// slot.crop (0–0.5) cuts that share off the bottom: dashcam bonnets, timestamps, GPS overlays.
async function cropBottom(input, crop) {
  if (!crop) return input;
  const img = sharp(input).rotate();
  const { width, height } = await img.metadata();
  return img.extract({ left: 0, top: 0, width, height: Math.round(height * (1 - crop)) }).toBuffer();
}

async function encode(input) {
  const base = sharp(input).rotate().resize(LONG_EDGE, LONG_EDGE, { fit: 'inside', withoutEnlargement: true });
  for (const quality of [80, 74, 68, 62, 56, 50]) {
    const buf = await base.clone().webp({ quality, effort: 5 }).toBuffer(); // no withMetadata() → EXIF/GPS dropped
    if (buf.length <= MAX_BYTES) return { buf, quality };
  }
  const buf = await sharp(input).rotate().resize(1024, 1024, { fit: 'inside' }).webp({ quality: 50 }).toBuffer();
  return { buf, quality: 50 };
}

async function hiRes(photo, dir) {
  if (LOCAL) return fs.readFileSync(path.join(dir, photo.file));
  // Thumbnail URLs expire, so ask the Graph API again; fall back to the 1024 px copy.
  const res = await fetchRetry(`https://graph.mapillary.com/${photo.id}?fields=thumb_2048_url`, { headers: { Authorization: `OAuth ${TOKEN}` } });
  const j = res.ok ? await res.json() : {};
  if (j.thumb_2048_url) {
    const img = await fetchRetry(j.thumb_2048_url);
    if (img.ok) return Buffer.from(await img.arrayBuffer());
  }
  console.warn(`  ${photo.id}: using the 1024 px copy`);
  return fs.readFileSync(path.join(dir, photo.file));
}

if (!DRY) fs.mkdirSync(PUBLIC_DIR, { recursive: true });
const puzzles = [];
let totalBytes = 0;
for (const { dir, draft } of drafts) {
  const photos = await pool(draft.slots, 3, async (slot, i) => {
    const p = draft.photos[slot.chosen];
    if (!p) throw new Error(`${draft.city.name}: photo ${i + 1} missing`);
    const { buf, quality } = await encode(await cropBottom(await hiRes(p, dir), slot.crop));
    const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
    if (!DRY) fs.writeFileSync(path.join(PUBLIC_DIR, `${hash}.webp`), buf);
    totalBytes += buf.length;
    return {
      src: `p/${hash}.webp`,
      bytes: buf.length,
      quality,
      clue: p.clue,
      credit: { author: p.creator, license: p.license ?? 'CC BY-SA 4.0', url: p.url, source: 'Mapillary', taken: p.capturedAt },
    };
  });
  const firstClip = draft.slots.findIndex((s) => draft.photos[s.chosen]?.cityRank === 1) + 1;
  puzzles.push({
    key: draft.city.id,
    answer: { id: draft.city.id, name: draft.city.name, country: draft.city.country },
    photos,
    // Lower = harder. Mean clue of photos 1–3 plus how early CLIP gets it.
    ease: Math.round((photos.slice(0, 3).reduce((s, p) => s + p.clue, 0) / 3 + (firstClip ? (6 - firstClip) / 10 : 0)) * 1000) / 1000,
    reviewedAt: draft.reviewedAt ?? null,
    ...(draft.status === 'approved' ? {} : { unreviewed: true }),
  });
  console.log(`${draft.city.name}: ${photos.map((p) => `${Math.round(p.bytes / 1024)}KB`).join(' ')}`);
}

const prev = fs.existsSync(DATA_FILE) ? JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) : {};
const prevOrder = (prev.puzzles ?? []).map((p) => p.key);
const slot = (p) => (prevOrder.includes(p.key) ? prevOrder.indexOf(p.key) : Infinity);
const dropped = prevOrder.filter((k) => !puzzles.some((p) => p.key === k));
if (dropped.length) console.warn(`Dropped from the schedule (later days move up a day): ${dropped.join(', ')}`);
puzzles.sort((a, b) => slot(a) - slot(b) || b.ease - a.ease);
const start = prev.start ?? DEFAULT_START;
console.log(`Schedule from ${start}: ${puzzles.map((p, i) => `#${i + 1} ${p.answer.name}`).join(', ')}`);
if (!DRY) {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.writeFileSync(DATA_FILE, `${JSON.stringify({ generatedAt: new Date().toISOString(), start, puzzles }, null, 1)}\n`);
  const keep = new Set(puzzles.flatMap((p) => p.photos.map((ph) => path.basename(ph.src))));
  for (const f of fs.readdirSync(PUBLIC_DIR)) if (!keep.has(f)) fs.rmSync(path.join(PUBLIC_DIR, f));
}
console.log(`${DRY ? '[dry run] ' : ''}${puzzles.length} puzzles, ${Math.round(totalBytes / 1024 / 1024 * 10) / 10} MB of photos`);
