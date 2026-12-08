// Builds the guessable city list for Today's Town from Wikidata.
// Usage: node tools/city-list/build-cities.mjs
// Output: todays-town/src/shared/cities.json  (sorted by fame = Wikipedia sitelinks)
//
// Fame = number of Wikipedia language editions (sitelinks). Population and a GeoNames ID
// are required so only real, mapped settlements get in. Wikidata licence: CC0.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(here, '../../todays-town/src/shared/cities.json');
const overrides = JSON.parse(fs.readFileSync(path.join(here, 'overrides.json'), 'utf8'));

const ENDPOINT = 'https://query.wikidata.org/sparql';
const UA = 'TodaysTownCityList/0.1 (hackathon game data build)';
const MIN_SITELINKS = 70;
const MIN_POPULATION = 40000;
// Root classes. Each is queried on its own: a single UNION query times out on Wikidata.
const ROOT_TYPES = ['Q515' /* city */, 'Q15284' /* municipality */];
// Extra languages whose labels become aliases (Wien, Lisboa, Köln, Praha...).
const ALIAS_LANGS = ['de', 'fr', 'es', 'it', 'pt', 'nl', 'pl', 'hu', 'cs', 'sv', 'tr', 'ro', 'hr', 'fi', 'da', 'no'];

async function sparql(query, tries = 4) {
  for (let i = 1; i <= tries; i++) {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'User-Agent': UA, Accept: 'application/sparql-results+json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ query }),
    });
    if (res.ok) return (await res.json()).results.bindings;
    console.warn(`  query failed (${res.status}), attempt ${i}/${tries}`);
    await new Promise((r) => setTimeout(r, 5000 * i));
  }
  throw new Error('Wikidata query kept failing');
}

const qid = (uri) => uri?.split('/').pop();
const val = (b, k) => b[k]?.value;

function baseQuery(rootType) {
  return `SELECT ?city (SAMPLE(?en) AS ?name) (MAX(?links) AS ?sl) (MAX(?pop) AS ?population)
  (SAMPLE(?c) AS ?country) (SAMPLE(?coord) AS ?coords) WHERE {
  ?city wdt:P31/wdt:P279* wd:${rootType} .
  ?city wikibase:sitelinks ?links . FILTER(?links >= ${MIN_SITELINKS})
  ?city wdt:P1566 ?gn ; wdt:P1082 ?pop . FILTER(?pop >= ${MIN_POPULATION})
  ?city rdfs:label ?en . FILTER(LANG(?en) = "en")
  OPTIONAL { ?city wdt:P17 ?c } OPTIONAL { ?city wdt:P625 ?coord }
} GROUP BY ?city`;
}

function byIdQuery(ids) {
  return `SELECT ?city (SAMPLE(?en) AS ?name) (MAX(?links) AS ?sl) (MAX(?pop) AS ?population)
  (SAMPLE(?c) AS ?country) (SAMPLE(?coord) AS ?coords) WHERE {
  VALUES ?city { ${ids.map((i) => `wd:${i}`).join(' ')} }
  ?city wikibase:sitelinks ?links .
  OPTIONAL { ?city rdfs:label ?en . FILTER(LANG(?en) = "en") }
  OPTIONAL { ?city wdt:P1082 ?pop } OPTIONAL { ?city wdt:P17 ?c } OPTIONAL { ?city wdt:P625 ?coord }
} GROUP BY ?city`;
}

function aliasQuery(ids) {
  const langs = ALIAS_LANGS.map((l) => `"${l}"`).join(',');
  return `SELECT ?city ?alias WHERE {
  VALUES ?city { ${ids.map((i) => `wd:${i}`).join(' ')} }
  { ?city skos:altLabel ?alias . FILTER(LANG(?alias) = "en") }
  UNION { ?city wdt:P1705 ?alias }
  UNION { ?city rdfs:label ?alias . FILTER(LANG(?alias) IN (${langs})) }
}`;
}

function countryQuery(ids) {
  return `SELECT ?c ?name ?iso WHERE {
  VALUES ?c { ${ids.map((i) => `wd:${i}`).join(' ')} }
  ?c rdfs:label ?name . FILTER(LANG(?name) = "en")
  OPTIONAL { ?c wdt:P297 ?iso }
}`;
}

// Lower-case, strip diacritics and punctuation: "São Paulo" -> "sao paulo".
export function normalize(s) {
  return s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
const isLatin = (s) => /^[\p{Script=Latin}\p{N}\s.,'’()\-]+$/u.test(s);

const chunk = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

function toRow(b) {
  const [lon, lat] = (val(b, 'coords') ?? '').match(/-?[\d.]+/g)?.map(Number) ?? [];
  return {
    id: qid(val(b, 'city')),
    name: val(b, 'name'),
    sitelinks: Number(val(b, 'sl')),
    population: Math.round(Number(val(b, 'population') ?? 0)),
    countryId: qid(val(b, 'country')),
    lat,
    lon,
  };
}

async function main() {
  const cities = new Map();
  for (const t of ROOT_TYPES) {
    console.log(`Querying type ${t}...`);
    for (const b of await sparql(baseQuery(t))) cities.set(qid(val(b, 'city')), toRow(b));
  }
  const extra = overrides.add.map((a) => a.id).filter((id) => !cities.has(id));
  if (extra.length) for (const b of await sparql(byIdQuery(extra))) cities.set(qid(val(b, 'city')), toRow(b));
  // Override names win (e.g. Oslo's English label was missing from the query service on 3 Dec 2026).
  for (const a of overrides.add) if (a.name && cities.has(a.id)) cities.get(a.id).name = a.name;
  for (const [id, c] of cities) if (!c.name) {
    console.warn(`  dropping ${id}: no English name`);
    cities.delete(id);
  }
  for (const id of overrides.remove.map((r) => r.id)) cities.delete(id);
  console.log(`${cities.size} cities`);

  const countryIds = [...new Set([...cities.values()].map((c) => c.countryId).filter(Boolean))];
  const countries = new Map();
  for (const ids of chunk(countryIds, 200))
    for (const b of await sparql(countryQuery(ids)))
      countries.set(qid(val(b, 'c')), { name: val(b, 'name'), iso: val(b, 'iso') ?? countries.get(qid(val(b, 'c')))?.iso });

  const aliases = new Map();
  const ids = [...cities.keys()];
  for (const [i, part] of chunk(ids, 150).entries()) {
    console.log(`Aliases ${i * 150 + part.length}/${ids.length}`);
    for (const b of await sparql(aliasQuery(part))) {
      const id = qid(val(b, 'city'));
      if (!aliases.has(id)) aliases.set(id, new Set());
      aliases.get(id).add(val(b, 'alias'));
    }
  }
  for (const a of overrides.aliases) aliases.get(a.id)?.add(a.alias) ?? aliases.set(a.id, new Set([a.alias]));
  // Districts that are listed on their own (Manhattan, Shibuya): partOf = the city they belong
  // to. A guess for a district counts for its city, and CLIP scores add them together.
  // Hand-picked from Wikidata P131 (most P131 hits are cities inside a county, not districts).
  const partOf = new Map(overrides.partOf.map((p) => [p.id, p.of]));
  // Some Wikidata coordinates are the middle of a whole region (Mexico City's sits in the southern
  // suburbs); the photo pipeline collects around this point, so use the historic centre instead.
  for (const c of overrides.centres ?? []) if (cities.has(c.id)) Object.assign(cities.get(c.id), { lat: c.lat, lon: c.lon });

  const out = [...cities.values()]
    .map((c) => {
      const nameKey = normalize(c.name);
      const seen = new Set([nameKey]);
      const al = [];
      for (const a of aliases.get(c.id) ?? []) {
        const k = normalize(a);
        // Keep short Latin-script names only; skip ones that merely repeat the name and
        // descriptive nicknames ("Vienna, Austria", "Capital of Malta", "City of New York").
        if (!k || seen.has(k) || !isLatin(a) || a.length > 28) continue;
        if (/[,()]/.test(a) || a.trim().split(/\s+/).length > 3) continue;
        if (/^[A-Z]{4,}$/.test(a)) continue; // UN/LOCODE-style codes like "NOOSL"
        if (/\b(capital|city of|royal|center of|centre of|the world|kreisfreie|municipality)\b/i.test(a)) continue;
        seen.add(k);
        al.push(a);
      }
      const country = countries.get(c.countryId);
      if (country && !country.iso) country.iso = overrides.countryCodes[c.countryId] ?? '';
      return {
        id: c.id,
        name: c.name,
        country: country?.name ?? '',
        cc: country?.iso ?? '',
        aliases: al,
        fame: c.sitelinks,
        pop: c.population,
        lat: c.lat === undefined ? undefined : Math.round(c.lat * 1000) / 1000,
        lon: c.lon === undefined ? undefined : Math.round(c.lon * 1000) / 1000,
        ...(partOf.has(c.id) && cities.has(partOf.get(c.id)) ? { partOf: partOf.get(c.id) } : {}),
      };
    })
    .sort((a, b) => b.fame - a.fame || b.pop - a.pop);

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, `${JSON.stringify(out, null, 0).replace(/\},\{/g, '},\n{')}\n`);
  const kb = Math.round(fs.statSync(OUT).size / 1024);
  console.log(`Wrote ${out.length} cities to ${path.relative(process.cwd(), OUT)} (${kb} KB)`);
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}` || process.argv[1].endsWith('build-cities.mjs')) {
  await main();
}
