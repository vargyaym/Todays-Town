// Step 1: collect candidate street photos for one city from Mapillary.
// Usage: node collect.mjs "<city name | Wikidata id>" [--radius 3500] [--count 150] [--min-quality 0.5]
//          [--landmarks 10] [--per-landmark 8] [--landmark-radius 250] [--walking 80]
//
// Reads Mapillary coverage tiles (z14) around the city centre, filters out panoramas,
// old and low-quality photos, keeps at most one photo per ~250 m grid cell and per
// camera sequence (spread across neighbourhoods, no near-duplicates), then downloads
// 1024 px thumbnails and records credits. Output: work/<city>/candidates.json + raw/*.jpg
//
// A random spread rarely hits the famous sights, so photos 4–5 (strong clues) often had
// nothing to choose from. On top of the spread, the city's best-known landmarks are looked
// up on Wikidata (cached in work/<city>/landmarks.json; edit that file to change them) and
// a few photos near each are added, preferring ones whose camera faces the landmark.
// --landmarks 0 turns this off.
//
// Mapillary is mostly shot from cars, so the spread is mostly roads, which show the driving
// side and rarely make a quiet "hard but fair" photo 1–2. So WALKING extra photos are
// taken from photos the tiles mark as shot on foot (`foot`: pavements, parks, squares).
import fs from 'node:fs';
import path from 'node:path';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { cityDir, fetchRetry, findCity, haversine, lat2tile, loadCities, loadEnv, lon2tile, pool, WORK } from './lib.mjs';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? Number(args[i + 1]) : def;
};
const query = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
if (!query) {
  console.log('Usage: node collect.mjs "<city>" [--radius 3500] [--count 150] [--min-quality 0.5]');
  process.exit(1);
}
const RADIUS = opt('radius', 3500); // metres from the city centre
const COUNT = opt('count', 150);
const MIN_QUALITY = opt('min-quality', 0.5);
const MIN_YEAR = opt('min-year', 2016);
const CELL = 250; // metres per diversity grid cell
const LANDMARKS = opt('landmarks', 10);
const WALKING = opt('walking', 80); // extra photos shot on foot
const PER_LANDMARK = opt('per-landmark', 8);
const LANDMARK_RADIUS = opt('landmark-radius', 250); // metres around a landmark
const LANDMARK_CELL = 40; // diversity grid near a landmark
const FACING = 45; // camera within ± this many degrees of the landmark's bearing
const Z = 14;

const { MAPILLARY_TOKEN: TOKEN } = loadEnv();
const city = findCity(loadCities(), query);
if (!city) throw new Error(`City not found: ${query}`);
if (city.lat === undefined) throw new Error(`No coordinates for ${city.name}`);
const dir = cityDir(city);
fs.mkdirSync(path.join(dir, 'raw'), { recursive: true });
const tileCache = path.join(WORK, 'tiles');
fs.mkdirSync(tileCache, { recursive: true });
console.log(`${city.name}, ${city.country} (${city.id}) – radius ${RADIUS} m`);

// 0. Landmarks: physical places (structures, squares, bridges, monuments, parks, tourist
// attractions) with the most Wikipedia articles, within the radius + 2 km.
async function findLandmarks() {
  const file = path.join(dir, 'landmarks.json');
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  const query = `SELECT ?item ?itemLabel ?coord ?links WHERE {
    SERVICE wikibase:around { ?item wdt:P625 ?coord . bd:serviceParam wikibase:center "Point(${city.lon} ${city.lat})"^^geo:wktLiteral . bd:serviceParam wikibase:radius "${(RADIUS + 2000) / 1000}" . }
    ?item wikibase:sitelinks ?links . FILTER(?links >= 15)
    FILTER EXISTS { VALUES ?kind { wd:Q811979 wd:Q174782 wd:Q12280 wd:Q4989906 wd:Q22698 wd:Q570116 wd:Q2319498 } ?item wdt:P31/wdt:P279* ?kind }
    SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
  } ORDER BY DESC(?links) LIMIT 60`;
  const res = await fetchRetry('https://query.wikidata.org/sparql', {
    method: 'POST',
    headers: { 'User-Agent': 'TodaysTownPipeline/0.1 (hackathon game data build)', Accept: 'application/sparql-results+json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ query }),
  });
  if (!res.ok) throw new Error(`Wikidata HTTP ${res.status}`);
  const found = [];
  for (const b of (await res.json()).results.bindings) {
    const [lon, lat] = b.coord.value.match(/-?[\d.]+/g).map(Number);
    if (found.some((f) => f.name === b.itemLabel.value)) continue; // same item, two coordinates
    found.push({ id: b.item.value.split('/').pop(), name: b.itemLabel.value, lat, lon, sitelinks: Number(b.links.value) });
  }
  fs.writeFileSync(file, JSON.stringify(found, null, 1));
  return found;
}
let landmarks = [];
if (LANDMARKS > 0) {
  try {
    // Skip landmarks right next to a more famous one (Hagia Sophia / Hagia Irene): same photos.
    for (const l of await findLandmarks()) {
      if (landmarks.length >= LANDMARKS) break;
      if (landmarks.every((k) => haversine(k.lat, k.lon, l.lat, l.lon) >= 2 * LANDMARK_RADIUS)) landmarks.push(l);
    }
    console.log(`Landmarks: ${landmarks.map((l) => l.name).join(', ') || 'none found'}`);
  } catch (e) {
    console.log(`Landmark lookup failed (${e.message}) – continuing without landmarks`);
  }
}

// 1. Tiles covering the radius, plus each landmark's surroundings.
const tileSet = new Set();
function addBox(lat, lon, r) {
  const dLat = r / 111320;
  const dLon = r / (111320 * Math.cos((lat * Math.PI) / 180));
  for (let x = lon2tile(lon - dLon, Z); x <= lon2tile(lon + dLon, Z); x++)
    for (let y = lat2tile(lat + dLat, Z); y <= lat2tile(lat - dLat, Z); y++) tileSet.add(`${x},${y}`);
}
addBox(city.lat, city.lon, RADIUS);
for (const l of landmarks) addBox(l.lat, l.lon, LANDMARK_RADIUS);
const tiles = [...tileSet].map((t) => t.split(',').map(Number));
console.log(`Reading ${tiles.length} coverage tiles...`);

const points = [];
await pool(tiles, 4, async ([x, y]) => {
  const cached = path.join(tileCache, `${Z}-${x}-${y}.mvt`);
  let buf;
  if (fs.existsSync(cached)) buf = fs.readFileSync(cached);
  else {
    const res = await fetchRetry(`https://tiles.mapillary.com/maps/vtp/mly1_public/2/${Z}/${x}/${y}?access_token=${encodeURIComponent(TOKEN)}`);
    if (!res.ok) throw new Error(`Tile ${x},${y}: HTTP ${res.status}`);
    buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(cached, buf);
  }
  const layer = new VectorTile(new PbfReader(buf)).layers.image;
  if (!layer) return;
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    const p = f.properties;
    if (p.is_pano) continue;
    const [lon, lat] = f.toGeoJSON(x, y, Z).geometry.coordinates;
    points.push({ id: String(p.id), lat, lon, quality: p.quality_score ?? 0, capturedAt: p.captured_at, sequence: p.sequence_id, creatorId: p.creator_id, compass: p.compass_angle, foot: p.foot === true });
  }
});
console.log(`${points.length} non-panorama photos in the tiles`);
// Tiles are large (5–10 MB each) and only needed once: free the disk unless asked to keep them.
if (!args.includes('--keep-tiles'))
  for (const [x, y] of tiles) fs.rmSync(path.join(tileCache, `${Z}-${x}-${y}.mvt`), { force: true });

// 2. Filter and spread out.
const minTime = Date.UTC(MIN_YEAR, 0, 1);
const usable = points.filter((p) => p.quality >= MIN_QUALITY && p.capturedAt >= minTime);
const good = usable.filter((p) => haversine(city.lat, city.lon, p.lat, p.lon) <= RADIUS);
console.log(`${good.length} within ${RADIUS} m, quality ≥ ${MIN_QUALITY}, taken ${MIN_YEAR} or later`);
good.sort((a, b) => b.quality - a.quality);
const cells = new Set();
const sequences = new Set();
const picked = [];
const mPerDegLon = 111320 * Math.cos((city.lat * Math.PI) / 180);
for (const p of good) {
  const cell = `${Math.floor((p.lat * 111320) / CELL)}:${Math.floor((p.lon * mPerDegLon) / CELL)}`;
  if (cells.has(cell) || sequences.has(p.sequence)) continue;
  cells.add(cell);
  sequences.add(p.sequence);
  picked.push(p);
}
// Keep the best COUNT, but don't let one district dominate: shuffle within quality tiers.
const chosen = picked.slice(0, COUNT);
console.log(`${picked.length} spread-out candidates; taking ${chosen.length}`);

// Landmark photos: 30 m–LANDMARK_RADIUS away, camera facing the landmark first (compass 0
// usually means "unknown"), then quality; one per sequence and per small grid cell.
const bearing = (lat1, lon1, lat2, lon2) => {
  const toRad = (d) => (d * Math.PI) / 180;
  const y = Math.sin(toRad(lon2 - lon1)) * Math.cos(toRad(lat2));
  const x = Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) - Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lon2 - lon1));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
};
const taken = new Set(chosen.map((p) => p.id));

// Walking photos: same spread rules (one per cell and sequence), among photos shot on foot.
{
  const wCells = new Set();
  const wSeqs = new Set();
  let n = 0;
  for (const p of good) {
    if (n >= WALKING) break;
    if (!p.foot || taken.has(p.id)) continue;
    const cell = `${Math.floor((p.lat * 111320) / CELL)}:${Math.floor((p.lon * mPerDegLon) / CELL)}`;
    if (wCells.has(cell) || wSeqs.has(p.sequence)) continue;
    wCells.add(cell);
    wSeqs.add(p.sequence);
    taken.add(p.id);
    chosen.push({ ...p, walking: true });
    n++;
  }
  console.log(`Walking: ${n} extra photos shot on foot (${chosen.filter((p) => p.foot).length} of ${chosen.length} so far are on foot)`);
}
for (const l of landmarks) {
  const near = usable
    .map((p) => {
      const d = haversine(l.lat, l.lon, p.lat, p.lon);
      const off = p.compass ? Math.abs(((bearing(p.lat, p.lon, l.lat, l.lon) - p.compass + 540) % 360) - 180) : null;
      return { ...p, d, facing: off !== null && off <= FACING ? 2 : off === null ? 1 : 0 };
    })
    .filter((p) => p.d >= 30 && p.d <= LANDMARK_RADIUS && p.facing > 0 && !taken.has(p.id))
    .sort((a, b) => b.facing - a.facing || b.quality - a.quality);
  const lCells = new Set();
  const lSeqs = new Set();
  let n = 0;
  for (const p of near) {
    if (n >= PER_LANDMARK) break;
    const cell = `${Math.floor((p.lat * 111320) / LANDMARK_CELL)}:${Math.floor((p.lon * mPerDegLon) / LANDMARK_CELL)}`;
    if (lCells.has(cell) || lSeqs.has(p.sequence)) continue;
    lCells.add(cell);
    lSeqs.add(p.sequence);
    taken.add(p.id);
    chosen.push({ ...p, landmark: l.name });
    n++;
  }
  console.log(`  ${l.name}: ${n} photos (${near.filter((p) => p.facing === 2).length} facing it nearby)`);
}

// 3. Details + thumbnails.
const FIELDS = 'id,captured_at,creator,thumb_1024_url,computed_compass_angle,width,height,make,model';
let done = 0;
const results = await pool(chosen, 8, async (p) => {
  const res = await fetchRetry(`https://graph.mapillary.com/${p.id}?fields=${FIELDS}`, { headers: { Authorization: `OAuth ${TOKEN}` } });
  const d = await res.json();
  if (!res.ok || !d.thumb_1024_url) return null;
  const file = path.join(dir, 'raw', `${p.id}.jpg`);
  if (!fs.existsSync(file)) {
    const img = await fetchRetry(d.thumb_1024_url);
    if (!img.ok) return null;
    fs.writeFileSync(file, Buffer.from(await img.arrayBuffer()));
  }
  if (++done % 25 === 0) console.log(`  ${done}/${chosen.length} downloaded`);
  return {
    id: p.id,
    lat: Math.round(p.lat * 1e5) / 1e5,
    lon: Math.round(p.lon * 1e5) / 1e5,
    distanceM: Math.round(haversine(city.lat, city.lon, p.lat, p.lon)),
    quality: p.quality,
    capturedAt: new Date(d.captured_at ?? p.capturedAt).toISOString().slice(0, 10),
    creator: d.creator?.username ?? 'unknown',
    width: d.width,
    height: d.height,
    camera: [d.make, d.model].filter(Boolean).join(' '),
    ...(p.landmark && { landmark: p.landmark }),
    foot: p.foot,
    file: `raw/${p.id}.jpg`,
    source: 'mapillary',
    url: `https://www.mapillary.com/app/?pKey=${p.id}`,
    license: 'CC BY-SA 4.0',
  };
});
const candidates = results.filter(Boolean);
fs.writeFileSync(
  path.join(dir, 'candidates.json'),
  JSON.stringify({ city: { id: city.id, name: city.name, country: city.country, lat: city.lat, lon: city.lon }, radius: RADIUS, collectedAt: new Date().toISOString(), candidates }, null, 1),
);
console.log(`Saved ${candidates.length} candidates to ${path.relative(process.cwd(), dir)}`);
