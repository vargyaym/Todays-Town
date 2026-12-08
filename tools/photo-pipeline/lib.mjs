// Shared helpers for the photo pipeline.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '../..');
export const WORK = path.join(HERE, 'work');

export function loadEnv() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) throw new Error('Missing .env in the project root (needs MAPILLARY_TOKEN=...)');
  const env = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const i = line.indexOf('=');
    if (i > 0) env[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  if (!env.MAPILLARY_TOKEN) throw new Error('MAPILLARY_TOKEN is not set in .env');
  return env;
}

export function loadCities() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'todays-town/src/shared/cities.json'), 'utf8'));
}

export const normalize = (s) =>
  s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export const slugify = (s) => normalize(s).replace(/ /g, '-');

/** Find a city by Wikidata id, name or alias. */
export function findCity(cities, query) {
  const q = normalize(query);
  return (
    cities.find((c) => c.id.toLowerCase() === query.toLowerCase()) ??
    cities.find((c) => normalize(c.name) === q) ??
    cities.find((c) => c.aliases.some((a) => normalize(a) === q))
  );
}

export function cityDir(city) {
  return path.join(WORK, `${slugify(city.name)}-${city.id}`);
}

/** Run async tasks with limited concurrency. */
export async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

export async function fetchRetry(url, opts = {}, tries = 4) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, opts);
      if (res.ok || (res.status < 500 && res.status !== 429) || i >= tries) return res;
    } catch (e) {
      if (i >= tries) throw e;
    }
    await new Promise((r) => setTimeout(r, 1000 * 2 ** i));
  }
}

// Web-Mercator tile helpers.
export const lon2tile = (lon, z) => Math.floor(((lon + 180) / 360) * 2 ** z);
export const lat2tile = (lat, z) =>
  Math.floor(((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** z);

/** Distance in metres between two lat/lon points. */
export function haversine(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const a =
    Math.sin(toRad(lat2 - lat1) / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(toRad(lon2 - lon1) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
