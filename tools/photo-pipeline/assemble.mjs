// Step 3: assemble a 5-photo puzzle draft from scored candidates.
// Usage: node assemble.mjs "<city name | Wikidata id>" [--alternates 6]
//
// Photo n is picked from clue band n (weak → strong), at least MIN_APART metres from the
// photos already picked, avoiding flagged photos. Photos 1–4 must not show the city's
// name in any photo, photo 5 included (checked with OCR). Photos 1–2 must not give the country away: no readable
// writing (Latin words or the country's own script, OCR) and, in left-driving countries,
// no view along a road with cars (CLIP roadView tag). Photo 5 must be one CLIP gets
// right. Each slot keeps a few alternates so the review page can swap photos.
// Output: work/<city>/draft.json (earlyRejects lists what the photo 1–2 rules kept out)
import fs from 'node:fs';
import path from 'node:path';
import { createWorker } from 'tesseract.js';
import { cityDir, findCity, haversine, loadCities, normalize, WORK } from './lib.mjs';

const args = process.argv.slice(2);
const query = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
const ai = args.indexOf('--alternates');
const ALTERNATES = ai >= 0 ? Number(args[ai + 1]) : 6;
if (!query) {
  console.log('Usage: node assemble.mjs "<city>" [--alternates 6]');
  process.exit(1);
}

// Clue bands per photo slot: [min, max] clue score, plus extra conditions.
const BANDS = [
  { min: 0, max: 0.04, maxCountryP: 0.15 }, // photo 1: almost nothing; country not obvious
  { min: 0.02, max: 0.12 },
  { min: 0.1, max: 0.3 },
  { min: 0.28, max: 0.6 },
  { min: 0.6, max: 1, cityRankOne: true }, // photo 5: CLIP must name the city
];
// Fallback when a slot's fixed band is empty: the same slot as a share of THIS city's own
// clue scores (quantiles). Some cities are so recognisable to CLIP that nothing reaches the
// low bands (London: median clue 0.65), others never get a high one. Relative bands keep the
// order weak → strong but are easier than intended, so the draft marks them for review.
const RELATIVE = [
  [0, 0.1],
  [0.08, 0.3],
  [0.28, 0.55],
  [0.5, 0.85],
  [0.85, 1],
];
const MIN_APART = 500; // metres between photos of one puzzle
const FLAG_LIMITS = { people: 0.9, dark: 0.85, dashcam: 0.985 };

// Photos 1–2 must not give the country away (decided 4 Dec):
// - no readable writing: Latin words (≥ EARLY_MAX_WORDS confident words) or any confident
//   non-Latin script (Japanese, Greek, … counts as a country clue);
// - in left-driving countries, no view along a road with cars (driving side).
// "Readable" = what a player could read on a phone: OCR confidence ≥ 80 and letters at
// least MIN_TEXT_PX tall in the 1024 px photo. (Tried 4 Dec: Japanese/Greek OCR invents
// single kana and stray letters out of textures at 60–90 % confidence; whole words of 2+
// letters at this size are almost always real signs.)
const EARLY_SLOTS = 2;
const EARLY_MAX_WORDS = 2; // readable Latin words (4+ letters) allowed in photos 1–2
const EARLY_MAX_SCRIPT_WORDS = 0; // readable non-Latin words (2+ letters) allowed in photos 1–2
const EARLY_MAX_ROADVIEW = 0.2; // 0.4 let a Tokyo multi-lane road with traffic (0.21) through
const MIN_TEXT_PX = 20;
const MIN_TEXT_CONF = 80;
const LEFT_DRIVING = new Set(['United Kingdom', 'Ireland', 'Japan', 'Australia', 'New Zealand', 'South Africa', 'Singapore', 'Thailand', 'India', 'Indonesia', 'Malaysia', 'Sri Lanka', 'Kenya', 'Cyprus', 'Malta']);
const LEFT_DRIVING_CITIES = new Set(['Q8646' /* Hong Kong */, 'Q14773' /* Macau */]);
// Tesseract model for the country's own non-Latin script.
const SCRIPT_LANG = { Japan: 'jpn', 'South Korea': 'kor', Greece: 'ell', Thailand: 'tha', Morocco: 'ara', "People's Republic of China": 'chi_tra+chi_sim', Russia: 'rus', Ukraine: 'ukr', Israel: 'heb', Egypt: 'ara', 'United Arab Emirates': 'ara', Taiwan: 'chi_tra' };
const NON_LATIN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Greek}\p{Script=Thai}\p{Script=Arabic}\p{Script=Cyrillic}\p{Script=Hebrew}]/gu; // letters only: punctuation like 、。ー is "Common" script and doesn't match

const cities = loadCities();
const city = findCity(cities, query);
if (!city) throw new Error(`City not found: ${query}`);
const dir = cityDir(city);
// Never overwrite a draft someone has reviewed (approved, rejected or saved) unless --force.
const draftFile = path.join(dir, 'draft.json');
if (!process.argv.includes('--force') && fs.existsSync(draftFile) && JSON.parse(fs.readFileSync(draftFile, 'utf8')).reviewedAt) {
  console.log(`${city.name}: draft already reviewed – not overwritten (use --force)`);
  process.exit(0);
}
const { candidates } = JSON.parse(fs.readFileSync(path.join(dir, 'candidates.json'), 'utf8'));
const { scores } = JSON.parse(fs.readFileSync(path.join(dir, 'scores.json'), 'utf8'));
const byId = new Map(candidates.map((c) => [c.id, c]));
const photos = scores.map((s) => ({ ...byId.get(s.id), ...s })).filter((p) => p.file);

// Words that would spoil the answer: the name, its aliases, and long-enough pieces of them.
const spoilerWords = new Set(
  [city.name, ...city.aliases]
    .map(normalize)
    .flatMap((n) => [n, ...n.split(' ')])
    .filter((w) => w.length >= 4),
);

const ocrOpts = { cachePath: path.join(WORK, 'ocr-cache') };
const worker = await createWorker('eng+por+spa+fra+deu+ita', 1, ocrOpts);
const scriptLang = SCRIPT_LANG[city.country];
const scriptWorker = scriptLang ? await createWorker(scriptLang, 1, ocrOpts) : null;
const leftDriving = LEFT_DRIVING.has(city.country) || LEFT_DRIVING_CITIES.has(city.id);
const readableWords = (data) =>
  (data.blocks ?? [])
    .flatMap((b) => b.paragraphs.flatMap((pa) => pa.lines.flatMap((l) => l.words)))
    .filter((w) => w.confidence >= MIN_TEXT_CONF && w.bbox.y1 - w.bbox.y0 >= MIN_TEXT_PX)
    .map((w) => w.text);

// OCR once per photo: spoiler word (city name), confident Latin words, confident non-Latin characters.
const ocrCache = new Map();
async function textInfo(p) {
  if (ocrCache.has(p.id)) return ocrCache.get(p.id);
  const file = path.join(dir, p.file);
  const { data } = await worker.recognize(file, {}, { text: true, blocks: true });
  const words = normalize(data.text).split(' ');
  const info = {
    spoiler: words.find((w) => spoilerWords.has(w)) ?? null,
    latinWords: readableWords(data).filter((w) => /^\p{Script=Latin}{4,}$/u.test(w.replace(/[^\p{L}]/gu, ''))).length,
    scriptWords: [],
  };
  if (scriptWorker) {
    const { data: sd } = await scriptWorker.recognize(file, {}, { blocks: true });
    info.scriptWords = readableWords(sd).filter((w) => (w.match(NON_LATIN)?.length ?? 0) >= 2);
  }
  ocrCache.set(p.id, info);
  return info;
}

// Why a photo can't be photo 1 or 2 (null = fine).
async function earlyClue(p) {
  if (leftDriving && (p.tags?.roadView ?? 0) > EARLY_MAX_ROADVIEW) return 'driving side';
  const t = await textInfo(p);
  if (t.scriptWords.length > EARLY_MAX_SCRIPT_WORDS) return 'script';
  if (t.latinWords > EARLY_MAX_WORDS) return 'words';
  return null;
}

const flagged = (p) => Object.entries(FLAG_LIMITS).filter(([k, lim]) => (p.flags?.[k] ?? 0) > lim).map(([k]) => k);
const fits = (p, b) =>
  p.clue >= b.min && p.clue <= b.max && (b.maxCountryP === undefined || p.pCountry <= b.maxCountryP) && (!b.cityRankOne || p.cityRank === 1);

const picked = [];
const slots = [];
const earlyRejects = {};
const usableClues = photos.filter((p) => !flagged(p).length).map((p) => p.clue).sort((a, b) => a - b);
const quantile = (f) => usableClues[Math.min(usableClues.length - 1, Math.floor(f * usableClues.length))] ?? 0;

// relative: a fallback band is wide and already easier than intended, so photos 1–4 take
// the weakest clue in it instead of the middle (London photo 1 took 0.21 from 0.03–0.41).
async function fill(i, band, relative = false) {
  const slot = { photo: i + 1, band: [band.min, band.max], chosen: null, alternates: [] };
  // Middle of the band first, so the difficulty curve is smooth. The last photo instead
  // takes the strongest clue available: it must make the city clearly identifiable to a
  // person, and CLIP's "sure" is weaker than a human's "obviously Lisbon".
  const mid = (band.min + band.max) / 2;
  const last = i === BANDS.length - 1;
  const pool = photos
    .filter((p) => fits(p, band) && !picked.some((q) => q.id === p.id))
    .sort((a, b) => (last ? b.clue - a.clue : relative ? a.clue - b.clue : Math.abs(a.clue - mid) - Math.abs(b.clue - mid)) || b.quality - a.quality);
  for (const p of pool) {
    if (slot.alternates.length >= ALTERNATES + 1) break;
    if (flagged(p).length) continue;
    // Photos taken near a famous landmark only as photo 5: CLIP underrates them (Athens got the
    // Parthenon as photo 4 at clue 0.45 and again as photo 5), and two from one spot repeat.
    if (i < 4 && p.landmark) continue;
    if ((await textInfo(p)).spoiler) continue; // city name visible → never, not even photo 5 (user, 4 Dec)
    if (i < EARLY_SLOTS) {
      const why = await earlyClue(p);
      if (why) {
        (earlyRejects[why] ??= []).push(p.id);
        continue;
      }
    }
    const far = picked.every((q) => haversine(p.lat, p.lon, q.lat, q.lon) >= MIN_APART);
    if (!slot.chosen && far) {
      slot.chosen = p.id;
      picked.push(p);
    } else slot.alternates.push(p.id);
  }
  if (!slot.chosen && slot.alternates.length) {
    // Nothing far enough away: take the best alternate rather than leave a gap.
    slot.chosen = slot.alternates.shift();
    picked.push(photos.find((p) => p.id === slot.chosen));
  }
  return slot;
}

for (const [i, band] of BANDS.entries()) {
  let slot = await fill(i, band);
  if (!slot.chosen) {
    // Relative fallback; never weaker than the photo before it (keep the curve rising).
    const [qa, qb] = RELATIVE[i];
    const prev = photos.find((p) => p.id === slots.at(-1)?.chosen)?.clue ?? 0;
    const rel = { min: Math.max(quantile(qa), prev), max: Math.max(quantile(qb), prev), cityRankOne: band.cityRankOne };
    slot = await fill(i, rel, true);
    slot.relative = true; // easier than the fixed band: check in review
  }
  slots.push(slot);
  const c = photos.find((p) => p.id === slot.chosen);
  const tag = [c?.landmark && `near ${c.landmark}`, c?.foot && 'on foot', slot.relative && `RELATIVE band ${slot.band.map((x) => x.toFixed(2)).join('–')}`].filter(Boolean).join(', ');
  console.log(
    `Photo ${i + 1}: ${c ? `clue ${c.clue.toFixed(2)}, CLIP guess ${c.top[0].city}${tag ? ` (${tag})` : ''}` : 'NO PHOTO FITS – widen the band or collect more'} (+${slot.alternates.length} alternates)`,
  );
}
await worker.terminate();
await scriptWorker?.terminate();
const rej = Object.entries(earlyRejects).map(([k, ids]) => `${ids.length} ${k}`).join(', ');
if (rej) console.log(`Kept out of photos 1–2: ${rej}${leftDriving ? ' (left-driving country)' : ''}${scriptLang ? ` (OCR script: ${scriptLang})` : ''}`);

const draft = {
  city: { id: city.id, name: city.name, country: city.country },
  createdAt: new Date().toISOString(),
  status: 'draft',
  slots,
  earlyRejects, // photos kept out of slots 1–2, by reason (for checking the rules)
  photos: Object.fromEntries(
    photos
      .filter((p) => slots.some((s) => s.chosen === p.id || s.alternates.includes(p.id)))
      .map((p) => [p.id, { ...p, spoiler: ocrCache.get(p.id)?.spoiler ?? null, text: ocrCache.get(p.id) ?? null, flagged: flagged(p) }]),
  ),
};
fs.writeFileSync(path.join(dir, 'draft.json'), JSON.stringify(draft, null, 1));
// Difficulty of the whole puzzle: how early CLIP would get it.
const firstSolved = slots.findIndex((s) => draft.photos[s.chosen]?.cityRank === 1) + 1;
console.log(`Draft saved. CLIP itself would first name the city on photo ${firstSolved || 'never'}.`);
