# Photo pipeline

Builds the 5-photo puzzles for Today's Town from Mapillary street photos. Runs locally
(Node only, no Python); nothing here ships with the app. Needs `MAPILLARY_TOKEN=` in the
project root `.env` – the **Client token** ("Access Token" in the dashboard's Client token
column), not the client secret.

```powershell
cd tools/photo-pipeline
npm install
node collect.mjs Lisbon      # ~150 spread-out candidates from coverage tiles → work/<city>/
node score.mjs Lisbon        # CLIP clue score per photo (first run downloads the model once)
node assemble.mjs Lisbon     # 5-photo draft in rising clue bands + OCR spoiler check
node run-batch.mjs           # all cities in batch.json (--reserves, --redo; --rescore = score + assemble again, no downloads)
node review-server.mjs       # http://localhost:5177/review – swap photos, approve or reject; /play – test the puzzle
node check-facts.mjs         # country hints: every puzzle country has ≥4 facts, none names the country or its cities
node export.mjs              # approved puzzles → app (--include-drafts --local: unreviewed drafts for testing only)
```

How it works:
1. **collect** reads Mapillary vector tiles (z14) within 3.5 km of the city centre, drops
   panoramas, photos before 2016 and quality < 0.5, then keeps one photo per 250 m cell and
   per camera sequence. (The Graph API's bbox search returns nothing for new apps, so tiles
   are the reliable way to find photos.) A random spread rarely hits famous sights, so it
   also looks up the city's 10 best-known landmarks on Wikidata (structures, squares,
   bridges, monuments, parks; cached in `work/<city>/landmarks.json`, edit to taste) and adds
   up to 8 photos within 250 m of each, preferring cameras that face the landmark. These
   feed photos 4–5. `--landmarks 0` turns it off. Mapillary is mostly shot from cars, so it
   also adds 80 spread-out photos the tiles mark as shot **on foot** (pavements, parks,
   squares): quiet, driving-side-free material for photos 1–2 (`--walking 0` turns it off).
2. **score** runs OpenAI CLIP (ViT-B/16, MIT licence) via Transformers.js. For each photo it
   asks "which of ~600 famous cities / which country?"; the clue score is the average of
   the correct city's and the correct country's probability. Districts listed as their own
   "city" (`partOf` in cities.json: Manhattan, Brooklyn…) are added to their city. Image
   embeddings are cached in `work/<city>/embeds.json`, so re-scoring takes seconds. It also flags likely dashcam
   shots, people up close and dark photos.
3. **assemble** picks photo n from clue band n (weak → strong), ≥ 500 m apart, skips flagged
   photos, rejects any photo (photo 5 too) that shows the city's name (Tesseract OCR), and makes photo 5
   the strongest clue available. Each slot keeps ~7 alternates. Bands (clue score):
   photo 1 0–0.04 and country ≤ 0.15 · photo 2 0.02–0.12 · photo 3 0.10–0.30 ·
   photo 4 0.28–0.60 · photo 5 ≥ 0.60 and CLIP's #1 city guess must be right.
   Photos 1–2 must not give the country away: no readable writing (OCR, text ≥ 20 px and
   ≥ 80 % confidence: > 2 Latin words, or any word in the country's own non-Latin script,
   read with a second OCR model: Japanese, Korean, Greek, Thai, Arabic, Chinese…) and, in
   left-driving countries, no view along a road with cars (CLIP `roadView` tag ≤ 0.2).
   What these rules kept out is listed in the draft's `earlyRejects`.
   If a slot's fixed band is empty, it falls back to a **relative band**: the same slot as a
   share of this city's own clue scores (photo 1 = its weakest 10 %, …, photo 5 = its top
   15 %), never weaker than the photo before. Easier than intended, so the slot is marked
   `relative` in the draft – check it in review. Photos taken near a landmark are used only
   as photo 5 (CLIP underrates them: a plain Parthenon view scored 0.45).
   **run-batch** swaps a city whose draft has an empty slot (or was rejected in review) for
   the next reserve in `batch.json`; the final list is in `work/puzzle-cities.json`.
4. **review** is the human check (~1–2 min per city): faces/plates/odd content, missed
   spoilers, "is photo 5 really obvious?".

5. **export** writes approved puzzles into the app: 1280 px WebP ≤ 150 KB with neutral hashed
   names in `todays-town/public/p/`, and answers + credits in the server-only
   `todays-town/src/server/data/puzzles.json` (both gitignored). The file order is the
   schedule: puzzle 1 runs on `start` (UTC), the next one the day after, and so on, then it
   wraps. Puzzles already in the file keep their day; new ones are added at the end.

`work/` (photos, tiles, models, caches) is gitignored. Mapillary photos are CC BY-SA 4.0:
the creator's username and the photo link are kept with every photo for the credits.
