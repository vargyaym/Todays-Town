// Local game simulator for testing puzzles: http://localhost:5177/play
// Works like the real game: the answer stays on this server; the browser gets photo n
// only after n-1 wrong guesses, through opaque URLs that don't contain the city.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { HERE, loadCities, ROOT, WORK } from './lib.mjs';

const MAX_TRIES = 5;
// After this many guesses with none in the right country, the player gets a fun fact
// about the country. Facts live server-side (they'd give the answer away).
const COUNTRY_HINT_AFTER = 3;
const FACTS_FILE = path.join(ROOT, 'todays-town/src/server/country-facts.json');
const games = new Map(); // gameId -> state
const playedThisSession = new Set();
let cityList = null;

const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
function send(res, status, body, type = 'application/json') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
async function readBody(req) {
  let body = '';
  for await (const chunk of req) body += chunk;
  return body ? JSON.parse(body) : {};
}

function playableDrafts({ includeReviewed }) {
  if (!fs.existsSync(WORK)) return [];
  return fs
    .readdirSync(WORK)
    .map((d) => ({ dir: path.join(WORK, d), file: path.join(WORK, d, 'draft.json') }))
    .filter(({ file }) => fs.existsSync(file))
    .map(({ dir, file }) => ({ dir, draft: readJson(file) }))
    .filter(({ draft }) => draft.status !== 'rejected' && draft.slots.every((s) => s.chosen))
    .filter(({ draft }) => includeReviewed || !draft.reviewedAt);
}

function publicState(g) {
  return {
    gameId: g.id,
    revealed: g.revealed,
    maxTries: MAX_TRIES,
    // sameCountry: wrong city, right country (shown in yellow).
    guesses: g.guesses.map((x) => ({ name: x.name, country: x.country, correct: x.correct, sameCountry: x.sameCountry })),
    done: g.done,
    solvedOn: g.solvedOn,
    // The hint is offered (hintAvailable) but its text is only sent once the player asks.
    hintAvailable: !!g.countryHint,
    countryHint: g.hintRevealed ? g.countryHint : null,
    // Only once the game is over: the answer, credits and what CLIP guessed per photo.
    ...(g.done
      ? {
          answer: { name: g.draft.city.name, country: g.draft.city.country },
          photos: g.draft.slots.map((s) => {
            const p = g.draft.photos[s.chosen];
            return { credit: { author: p.creator, url: p.url, license: p.license ?? 'CC BY-SA 4.0', taken: p.capturedAt }, clue: p.clue, clipGuess: p.top?.[0]?.city };
          }),
        }
      : {}),
  };
}

export async function handlePlay(req, res, parts) {
  // GET /play → page (re-read each time so edits show on reload)
  if (parts[0] === 'play' && parts.length === 1) return send(res, 200, fs.readFileSync(path.join(HERE, 'play.html'), 'utf8'), 'text/html; charset=utf-8');

  // GET /api/play/cities → guessable cities for autocomplete (no answer info)
  if (parts[2] === 'cities') {
    cityList ??= loadCities().map((c) => ({ id: c.id, n: c.name, c: c.country, a: c.aliases, f: c.fame, p: c.partOf }));
    return send(res, 200, cityList);
  }

  // POST /api/play/new { includeReviewed } → start a random unplayed puzzle
  if (parts[2] === 'new' && req.method === 'POST') {
    const { includeReviewed = false } = await readBody(req);
    const pool = playableDrafts({ includeReviewed });
    let fresh = pool.filter((p) => !playedThisSession.has(p.draft.city.id));
    if (!fresh.length) fresh = pool;
    if (!fresh.length) return send(res, 404, { error: 'No puzzle drafts ready yet – wait for the batch or tick "include reviewed".' });
    const pick = fresh[crypto.randomInt(fresh.length)];
    playedThisSession.add(pick.draft.city.id);
    const id = crypto.randomBytes(9).toString('base64url');
    const g = { id, dir: pick.dir, draft: pick.draft, revealed: 1, guesses: [], done: false, solvedOn: null };
    games.set(id, g);
    return send(res, 200, { ...publicState(g), left: fresh.length - 1 });
  }

  const g = games.get(parts[2]);
  if (!g) return send(res, 404, { error: 'Game not found – start a new one.' });

  // GET /api/play/<game>/photo/<n> → image, only if already revealed
  if (parts[3] === 'photo') {
    const n = Number(parts[4]);
    if (!Number.isInteger(n) || n < 1 || n > g.revealed) return send(res, 403, { error: 'Not revealed yet' });
    const p = g.draft.photos[g.draft.slots[n - 1].chosen];
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' });
    return fs.createReadStream(path.join(g.dir, p.file)).pipe(res);
  }

  // POST /api/play/<game>/guess { cityId }
  if (parts[3] === 'guess' && req.method === 'POST') {
    if (g.done) return send(res, 400, { error: 'Game over', ...publicState(g) });
    const { cityId } = await readBody(req);
    cityList ??= loadCities().map((c) => ({ id: c.id, n: c.name, c: c.country, a: c.aliases, f: c.fame, p: c.partOf }));
    const city = cityList.find((c) => c.id === cityId);
    if (!city) return send(res, 400, { error: 'Pick a city from the list.' });
    if (g.guesses.some((x) => x.id === cityId)) return send(res, 400, { error: 'You already guessed that one.' });
    // A district counts for its city: "Manhattan" solves a New York puzzle.
    const correct = cityId === g.draft.city.id || city.p === g.draft.city.id;
    const sameCountry = !correct && !!city.c && city.c === g.draft.city.country;
    g.guesses.push({ id: cityId, name: correct && city.p ? `${city.n} (${g.draft.city.name})` : city.n, country: city.c, correct, sameCountry });
    if (correct) {
      g.done = true;
      g.solvedOn = g.revealed;
    } else if (g.guesses.length >= MAX_TRIES) g.done = true;
    else g.revealed = Math.min(5, g.revealed + 1);
    if (!g.done && !g.countryHint && g.guesses.length >= COUNTRY_HINT_AFTER && !g.guesses.some((x) => x.sameCountry)) {
      // Test play picks a random fact. The real game rotates: the k-th puzzle from a
      // country gets fact k (mod count), so everyone sees the same fact on a given day.
      const list = readJson(FACTS_FILE).facts[g.draft.city.country] ?? [];
      if (list.length) g.countryHint = list[crypto.randomInt(list.length)];
    }
    return send(res, 200, publicState(g));
  }

  // POST /api/play/<game>/hint → reveal the country hint (only once it's been offered)
  if (parts[3] === 'hint' && req.method === 'POST') {
    if (!g.countryHint) return send(res, 400, { error: 'No hint yet.' });
    if (g.done) return send(res, 400, { error: 'Game over', ...publicState(g) });
    g.hintRevealed = true;
    return send(res, 200, publicState(g));
  }
  return send(res, 404, { error: 'not found' });
}
