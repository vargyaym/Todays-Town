// Checks the country hints in todays-town/src/server/country-facts.json.
// Usage: node check-facts.mjs
//
// - every country of a batch.json city (incl. reserves) has at least MIN facts
// - no fact names its own country, its people, or any of its cities from cities.json
import fs from 'node:fs';
import path from 'node:path';
import { findCity, HERE, loadCities, normalize, ROOT } from './lib.mjs';

const MIN = 4;
const { facts } = JSON.parse(fs.readFileSync(path.join(ROOT, 'todays-town/src/server/country-facts.json'), 'utf8'));
const cities = loadCities();
const batch = JSON.parse(fs.readFileSync(path.join(HERE, 'batch.json'), 'utf8'));

// Words for a country's people/language that give it away (the country name is checked anyway).
const PEOPLE = {
  Portugal: ['portuguese'], France: ['french'], 'United Kingdom': ['british', 'britain', 'english', 'england', 'scotland', 'scottish', 'wales', 'welsh'],
  Italy: ['italian'], Spain: ['spanish'], Netherlands: ['dutch', 'holland'], 'Czech Republic': ['czech', 'czechia', 'bohemia'],
  Austria: ['austrian'], Turkey: ['turkish', 'turk', 'ottoman'], Greece: ['greek'], Poland: ['polish', 'pole'],
  'United States': ['american', 'usa', 'america'], Brazil: ['brazilian'], Mexico: ['mexican'], Argentina: ['argentine', 'argentinian'],
  Canada: ['canadian'], Japan: ['japanese'], Singapore: ['singaporean'], Australia: ['australian'], 'South Africa': ['afrikaans'],
  Morocco: ['moroccan'], 'South Korea': ['korea', 'korean'], Germany: ['german'], Denmark: ['danish', 'dane'],
  Ireland: ['irish'], "People's Republic of China": ['china', 'chinese'], Thailand: ['thai'],
};
const GENERIC = new Set(['people', 'republic', 'south', 'north', 'united', 'of', 'the']);

let problems = 0;
const fail = (s) => { problems++; console.log(`✗ ${s}`); };

const needed = new Set([...batch.cities, ...batch.reserves].map((n) => findCity(cities, n)?.country).filter(Boolean));
for (const country of needed) if ((facts[country]?.length ?? 0) < MIN) fail(`${country}: ${facts[country]?.length ?? 0} facts, need ${MIN}`);

for (const [country, list] of Object.entries(facts)) {
  const banned = new Set([...normalize(country).split(' ').filter((w) => w.length >= 3 && !GENERIC.has(w)), ...(PEOPLE[country] ?? [])]);
  const cityNames = cities.filter((c) => c.country === country).flatMap((c) => [c.name, ...c.aliases]).map(normalize).filter((n) => n.length >= 4);
  for (const fact of list) {
    const text = ` ${normalize(fact)} `;
    const words = text.trim().split(' ');
    const word = words.find((w) => banned.has(w) || [...banned].some((b) => b.length >= 5 && w.startsWith(b)));
    if (word) fail(`${country}: names the country/people ("${word}"): ${fact}`);
    const city = cityNames.find((n) => text.includes(` ${n} `));
    if (city) fail(`${country}: names a city ("${city}"): ${fact}`);
  }
}
console.log(problems ? `${problems} problem(s)` : `OK: ${Object.keys(facts).length} countries, ${Object.values(facts).flat().length} facts`);
process.exit(problems ? 1 : 0);
