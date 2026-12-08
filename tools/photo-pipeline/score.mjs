// Step 2: score how much each candidate photo gives away, with OpenAI CLIP (MIT licence)
// run locally through Transformers.js / ONNX.
// Usage: node score.mjs "<city name | Wikidata id>" [--labels 600]
//
// For every photo CLIP is asked "which of these ~600 famous cities is this?" and "which
// country?". Its probability for the correct answer is the clue score (0 = no idea,
// 1 = obvious). It also flags photos that look like dashcam shots, are dark or blurry,
// or have people up close. Output: work/<city>/scores.json
import fs from 'node:fs';
import path from 'node:path';
import {
  AutoProcessor,
  AutoTokenizer,
  CLIPTextModelWithProjection,
  CLIPVisionModelWithProjection,
  env,
  RawImage,
} from '@huggingface/transformers';
import { cityDir, findCity, loadCities, WORK } from './lib.mjs';

const args = process.argv.slice(2);
const query = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
const li = args.indexOf('--labels');
const N_LABELS = li >= 0 ? Number(args[li + 1]) : 600;
if (!query) {
  console.log('Usage: node score.mjs "<city>" [--labels 600]');
  process.exit(1);
}

env.cacheDir = path.join(WORK, 'models');
const MODEL = 'Xenova/clip-vit-base-patch16';

const cities = loadCities();
const city = findCity(cities, query);
if (!city) throw new Error(`City not found: ${query}`);
const dir = cityDir(city);
const { candidates } = JSON.parse(fs.readFileSync(path.join(dir, 'candidates.json'), 'utf8'));

// Label set: the most famous cities (+ the target), and their countries.
const labelCities = cities.slice(0, N_LABELS);
if (!labelCities.some((c) => c.id === city.id)) labelCities.push(city);
const countries = [...new Set(labelCities.map((c) => c.country).filter(Boolean))];

// Photo-quality checks: each is a pair [bad, good]; flagged when "bad" wins clearly.
const CHECKS = {
  dashcam: ['a photo taken through a car windshield with the dashboard or car hood visible', 'a street photo with nothing in the foreground'],
  people: ['a photo with a person close to the camera', 'a street photo with no people nearby'],
  dark: ['a dark, blurry or overexposed photo', 'a sharp, well-lit photo'],
  boring: ['a photo of an empty road, a wall or a car park', 'a photo of a city street with buildings'],
};

// Clue-type tags: which kinds of clue a photo shows, so early slots can stay free of
// country-level clues. Each tag is a set of prompts; the tag value is the summed
// probability of the "hit" prompts. (Script on signs is NOT a CLIP tag: tried 4 Dec, CLIP
// scored "Greek letters" 0.8–0.97 on Athens streets with no writing at all, so text is
// checked with OCR in assemble.mjs instead.)
const TAGS = {
  // A view along a road with traffic or parked cars shows which side people drive on.
  roadView: {
    hit: ['a photo taken from a car driving along a road with other cars', 'a view along a street with cars parked or driving'],
    miss: ['a photo taken by a pedestrian on a sidewalk or footpath', 'a pedestrian street, square or park with no cars', 'a close view of a building facade'],
  },
};

console.log(`Loading ${MODEL} (first run downloads it once)...`);
const tokenizer = await AutoTokenizer.from_pretrained(MODEL);
const textModel = await CLIPTextModelWithProjection.from_pretrained(MODEL, { dtype: 'fp32' });
const processor = await AutoProcessor.from_pretrained(MODEL);
const visionModel = await CLIPVisionModelWithProjection.from_pretrained(MODEL, { dtype: 'fp32' });

const unit = (v) => {
  const n = Math.hypot(...v);
  return v.map((x) => x / n);
};

async function embedTexts(texts, cacheName) {
  const cacheFile = path.join(WORK, 'text-cache', `${cacheName}.json`);
  if (fs.existsSync(cacheFile)) {
    const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    if (cached.model === MODEL && cached.texts.join('\n') === texts.join('\n')) return cached.vectors;
  }
  const vectors = [];
  for (let i = 0; i < texts.length; i += 64) {
    const batch = texts.slice(i, i + 64);
    const inputs = tokenizer(batch, { padding: true, truncation: true });
    const { text_embeds } = await textModel(inputs);
    const dim = text_embeds.dims[1];
    for (let j = 0; j < batch.length; j++) vectors.push(unit(Array.from(text_embeds.data.slice(j * dim, (j + 1) * dim))));
  }
  fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
  fs.writeFileSync(cacheFile, JSON.stringify({ model: MODEL, texts, vectors }));
  return vectors;
}

// Average two phrasings per label: more robust than a single prompt.
async function labelVectors(names, prompts, cacheName) {
  const per = await Promise.all(prompts.map((p, k) => embedTexts(names.map(p), `${cacheName}-${k}`)));
  return names.map((_, i) => unit(per[0][i].map((x, d) => per.reduce((s, v) => s + v[i][d], 0))));
}

const cityVecs = await labelVectors(
  labelCities.map((c) => `${c.name}, ${c.country}`),
  [(n) => `a street photo taken in ${n}`, (n) => `a photo of a street in the city of ${n}`],
  `cities-${labelCities.length}`,
);
const countryVecs = await labelVectors(
  countries,
  [(n) => `a street photo taken in ${n}`, (n) => `a photo of a street in ${n}`],
  `countries-${countries.length}`,
);
const checkVecs = Object.fromEntries(
  await Promise.all(Object.entries(CHECKS).map(async ([k, pair]) => [k, await embedTexts(pair, `check-${k}`)])),
);

const tagVecs = Object.fromEntries(
  await Promise.all(Object.entries(TAGS).map(async ([k, t]) => [k, { n: t.hit.length, vecs: await embedTexts([...t.hit, ...t.miss], `tag-${k}`) }])),
);

const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
function softmax(vec, vectors, scale = 100) {
  const logits = vectors.map((v) => scale * dot(vec, v));
  const m = Math.max(...logits);
  const e = logits.map((l) => Math.exp(l - m));
  const s = e.reduce((a, b) => a + b, 0);
  return e.map((x) => x / s);
}
const rankOf = (probs, i) => probs.filter((p) => p > probs[i]).length + 1;

// Districts count for their city: "Manhattan" + "Brooklyn" + "New York City" = New York.
// Without this a skyline CLIP is 83% sure is New York scored only its 15% for "New York City".
const byId = new Map(cities.map((c) => [c.id, c]));
const groupIds = [...new Set(labelCities.map((c) => c.partOf ?? c.id))];
const groupOf = labelCities.map((c) => groupIds.indexOf(c.partOf ?? c.id));
const groupName = (g) => byId.get(groupIds[g])?.name ?? labelCities[groupOf.indexOf(g)].name;
const grouped = (probs) => {
  const out = new Array(groupIds.length).fill(0);
  probs.forEach((p, i) => (out[groupOf[i]] += p));
  return out;
};

// Image embeddings are cached per city (work/<city>/embeds.json), so re-scoring after a
// label or formula change takes seconds instead of re-running the vision model.
const embedFile = path.join(dir, 'embeds.json');
const embedCache = fs.existsSync(embedFile) ? JSON.parse(fs.readFileSync(embedFile, 'utf8')) : null;
const embeds = embedCache?.model === MODEL ? embedCache.vectors : {};

const targetCity = groupIds.indexOf(city.id);
const targetCountry = countries.indexOf(city.country);
const scores = [];
let n = 0;
for (const c of candidates) {
  if (!embeds[c.id]) {
    const image = await RawImage.read(path.join(dir, c.file));
    const { image_embeds } = await visionModel(await processor(image));
    embeds[c.id] = unit(Array.from(image_embeds.data)).map((x) => Math.round(x * 1e6) / 1e6);
  }
  const v = embeds[c.id];

  const pc = grouped(softmax(v, cityVecs));
  const pk = softmax(v, countryVecs);
  const top = pc
    .map((p, i) => [p, i])
    .sort((a, b) => b[0] - a[0])
    .slice(0, 3)
    .map(([p, i]) => ({ city: groupName(i), p: Math.round(p * 1000) / 1000 }));
  const flags = {};
  for (const [k, vecs] of Object.entries(checkVecs)) flags[k] = Math.round(softmax(v, vecs)[0] * 100) / 100;
  const tags = {};
  for (const [k, { n: nHit, vecs }] of Object.entries(tagVecs))
    tags[k] = Math.round(softmax(v, vecs).slice(0, nHit).reduce((a, b) => a + b, 0) * 100) / 100;

  const pCity = pc[targetCity];
  const pCountry = targetCountry >= 0 ? pk[targetCountry] : 0;
  scores.push({
    id: c.id,
    pCity: Math.round(pCity * 1000) / 1000,
    cityRank: rankOf(pc, targetCity),
    pCountry: Math.round(pCountry * 1000) / 1000,
    countryRank: targetCountry >= 0 ? rankOf(pk, targetCountry) : null,
    // Clue score: how much the photo gives away. Country-level clues (language, cars,
    // architecture) count half, city-level clues the other half.
    clue: Math.round(((pCity + pCountry) / 2) * 1000) / 1000,
    top,
    flags,
    tags,
  });
  if (++n % 20 === 0) console.log(`  scored ${n}/${candidates.length}`);
}

fs.writeFileSync(embedFile, JSON.stringify({ model: MODEL, vectors: embeds }));
scores.sort((a, b) => a.clue - b.clue);
fs.writeFileSync(path.join(dir, 'scores.json'), JSON.stringify({ model: MODEL, labels: labelCities.length, scores }, null, 1));
const q = (f) => scores[Math.floor(f * (scores.length - 1))].clue;
console.log(`Scored ${scores.length} photos. Clue score quantiles: min ${q(0)}, 25% ${q(0.25)}, median ${q(0.5)}, 75% ${q(0.75)}, max ${q(1)}`);
console.log(`Correct city ranked #1 in ${scores.filter((s) => s.cityRank === 1).length} photos, correct country #1 in ${scores.filter((s) => s.countryRank === 1).length}`);
