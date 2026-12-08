// Step 4: local review page for puzzle drafts.
// Usage: node review-server.mjs   → http://localhost:5177 (menu), /review, /play
// Lists every city with a draft; per city shows the 5 photos, lets you swap any photo for an
// alternate (or any candidate), view photos large, and approve. Saves back to draft.json.
// Listens on 127.0.0.1 only.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { HERE, WORK } from './lib.mjs';
import { handlePlay } from './play-routes.mjs';

const PORT = Number(process.env.PORT ?? 5177);
const page = fs.readFileSync(path.join(HERE, 'review.html'), 'utf8');

const cityDirs = () =>
  fs.existsSync(WORK)
    ? fs.readdirSync(WORK).filter((d) => fs.existsSync(path.join(WORK, d, 'draft.json')))
    : [];
const safeDir = (d) => (cityDirs().includes(d) ? path.join(WORK, d) : null);
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

function send(res, status, body, type = 'application/json') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  try {
    // Start page is a spoiler-free menu: the review page shows city names.
    if (parts.length === 0)
      return send(
        res,
        200,
        `<!doctype html><meta charset="utf-8"><title>Today's Town tools</title><body style="background:#f3ead8;color:#3b2f22;font:18px/1.6 Georgia,serif;padding:40px">
<h1 style="color:#a3472f;font-weight:normal">Today's Town · local tools</h1>
<p><a href="/play" style="color:#2f5d62">Play a test puzzle</a> – random unreviewed draft, answer hidden</p>
<p><a href="/review" style="color:#7a6a55">Review drafts</a> – shows the answers</p></body>`,
        'text/html; charset=utf-8',
      );
    if (parts[0] === 'review' && parts.length === 1) return send(res, 200, page, 'text/html; charset=utf-8');
    if (parts[0] === 'play' || (parts[0] === 'api' && parts[1] === 'play')) return await handlePlay(req, res, parts);

    if (parts[0] === 'api' && parts[1] === 'cities') {
      return send(
        res,
        200,
        cityDirs().map((d) => {
          const draft = readJson(path.join(WORK, d, 'draft.json'));
          return { dir: d, city: draft.city, status: draft.status };
        }),
      );
    }

    if (parts[0] === 'api' && parts[1] === 'draft' && parts[2]) {
      const dir = safeDir(parts[2]);
      if (!dir) return send(res, 404, { error: 'unknown city' });
      const file = path.join(dir, 'draft.json');
      if (req.method === 'GET') {
        const draft = readJson(file);
        const { candidates } = readJson(path.join(dir, 'candidates.json'));
        const { scores } = readJson(path.join(dir, 'scores.json'));
        const byId = new Map(candidates.map((c) => [c.id, c]));
        const all = scores.map((s) => ({ ...byId.get(s.id), ...s }));
        return send(res, 200, { draft, all });
      }
      if (req.method === 'POST') {
        let body = '';
        for await (const chunk of req) body += chunk;
        const { slots, status, note } = JSON.parse(body);
        const draft = readJson(file);
        if (!Array.isArray(slots) || slots.length !== 5) return send(res, 400, { error: 'need 5 slots' });
        const { scores } = readJson(path.join(dir, 'scores.json'));
        const { candidates } = readJson(path.join(dir, 'candidates.json'));
        const known = new Map(candidates.map((c) => [c.id, c]));
        const sc = new Map(scores.map((s) => [s.id, s]));
        for (const s of slots) if (!known.has(s.chosen)) return send(res, 400, { error: `unknown photo ${s.chosen}` });
        // A crop belongs to one photo: picking another photo for the slot drops it.
        draft.slots = draft.slots.map(({ crop, ...s }, i) => ({ ...s, chosen: slots[i].chosen, ...(s.chosen === slots[i].chosen && crop ? { crop } : {}) }));
        for (const s of draft.slots)
          if (!draft.photos[s.chosen]) draft.photos[s.chosen] = { ...known.get(s.chosen), ...sc.get(s.chosen) };
        draft.status = status === 'approved' ? 'approved' : status === 'rejected' ? 'rejected' : 'draft';
        draft.note = typeof note === 'string' ? note.slice(0, 500) : draft.note;
        draft.reviewedAt = new Date().toISOString();
        fs.writeFileSync(file, JSON.stringify(draft, null, 1));
        return send(res, 200, { ok: true, status: draft.status });
      }
    }

    if (parts[0] === 'img' && parts.length === 3) {
      const dir = safeDir(parts[1]);
      const name = path.basename(parts[2]);
      const file = dir && path.join(dir, 'raw', name);
      if (!file || !/^\d+\.jpg$/.test(name) || !fs.existsSync(file)) return send(res, 404, 'not found', 'text/plain');
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'max-age=3600' });
      return fs.createReadStream(file).pipe(res);
    }
    send(res, 404, 'not found', 'text/plain');
  } catch (e) {
    send(res, 500, { error: String(e?.message ?? e) });
  }
});

server.listen(PORT, '127.0.0.1', () => console.log(`Review page: http://localhost:${PORT}`));
