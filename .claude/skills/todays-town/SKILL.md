---
name: todays-town
description: Working guide for Today's Town, a daily city-guessing Reddit game (Devvit Web) for Reddit's Game of the Day Hackathon. Use for any work in this repo – the photo pipeline (collect/score/assemble/review/export), the visual slot check, the game server or client, local play, playtest uploads, or the deadline plan.
---

# Today's Town – working guide

Daily game in a Reddit post: the same city for everyone, up to 5 photos from weak to strong clue, 5 typed guesses. Solo hackathon entry. **Deadline Tue 8 Dec 2026 18:00 PST (Wed 03:00 Budapest); aim to submit Tue ~22:00 Budapest.** Game, rules and code layout: `todays-town/README.md`.

## Hard rules
- `devvit upload` / `npm run playtest` only. **Never `devvit publish`.**
- The answer stays on the server. Before the game ends the client gets no city, no country and no credits (credit links reveal the location). Photo n is released only after n−1 wrong guesses.
- The rollover is at 00:00 UTC. Each post stores `{date, number}` in postData.
- Never commit or print tokens. The Mapillary token is in the root `.env`; the Devvit token is in `~/.devvit`.
- Answers (`todays-town/src/server/data/`) and photos (`todays-town/public/p/`) are gitignored, because the repo is public.
- Photos: neutral hashed names, EXIF stripped, credit kept for every photo (Mapillary CC BY-SA 4.0).
- Look: postcard / travel journal ("Kraft and terracotta"). Paper `#f3ead8`, ink `#3b2f22`, terracotta `#a3472f`, teal `#2f5d62`, muted `#6f604c`. Fonts DM Serif Display, Courier Prime and Caveat, bundled in `public/fonts`. Own inline SVG line icons. Avoid: Snoo/Reddit branding, paper maps or passports (the rival game WhereToday? uses those), darkroom themes, an "AI slop" look.

## Game rules (decided)
- Wrong city in the right country = yellow "≈" (🟨). A district (`partOf` in cities.json) counts as its city.
- Typing a country lists its cities in the autocomplete.
- No map and no distance or direction hints.
- **Country hint:** after 3 guesses with none in the right country, a bulb button appears. The fact is sent only on tap. Facts are in `src/server/country-facts.json`; each puzzle country needs ≥4, and none may name the country, its people or its cities. Check with `node tools/photo-pipeline/check-facts.mjs`.
- **Clue ladder:**
  - Photo 1: almost nothing; may be "hard but fair".
  - Photo 2: region at most.
  - Photos 1–2: no readable text, no non-Latin script, no driving side.
  - Photo 3: country.
  - Photo 4: a shortlist of cities.
  - Photo 5: unmistakable for the city, not necessarily a landmark.
  - **The city name must never be visible in any photo.** Landmark photos only as photo 5.

## Photo pipeline (`tools/photo-pipeline/`, Node only, no Python)
`collect` → `score` (CLIP) → `assemble` → `review-server.mjs` (http://localhost:5177/review) → `export`. Batch: `node run-batch.mjs --redo` re-runs cities that already have drafts; it swaps a city with an empty slot for a reserve.

**After every assemble, run the visual slot check.** Look at all 5 chosen photos at full size. For each slot, write what it shows, what a player can work out from it, and whether it fits the ladder. Swap photos that don't fit: first the slot's alternates in `draft.json`, then other photos from `scores.json` (≥500 m apart, same rules), and look at each replacement too. Report a per-slot table; the user reviews after that.
- **Too strong:** Olympic rings or red double-decker buses in photo 1, readable road text in photo 1.
- **Too weak for photo 4:** a road that only gives the country.
- **Fine:** British architecture with no text in photo 2, a cycle-lane code only locals know in photo 3.
- OCR misses stylised lettering, so check names on banners and logos by eye.

**Export:**
- Run `node export.mjs` (approved drafts only). `--include-drafts --local` is for testing only.
- The order of `puzzles.json` is the schedule. Day 1 is `start` (2026-12-05); then puzzles run in file order and wrap. Puzzles already in the file keep their day.

## App (`todays-town/`, Devvit Web 0.15, esbuild + TS, no framework)
- **Server:**
  - `puzzles.ts`: schedule, hint rotation (k-th puzzle from a country → fact k mod n).
  - `game.ts`: the rules.
  - `db.ts`: Redis keys `play`, `stats`, `dist`, `distn`, `streak`, `posted`.
  - `server.ts`: routes `api/state|teaser|guess|hint`, the mod menu item, the install trigger, and the `daily-post` cron at 00:05 UTC.
- **Client:**
  - `game.ts`/`game.html`: the expanded game. The dots double as photo tabs; result card, "Where Reddit guessed", pinch zoom.
  - `splash.ts`/`splash.html`: the feed card.
  - `search.ts`: the autocomplete.
- **Test mode:** `TEST_DAYS = 5` in `src/server/config.ts` gives each post 5 puzzles (`?day=0…4`) and puts all Redis keys under `test:`. **Set it to 0 before the final upload.**
- **Checks:** `npm test` runs types, Biome, the server tests (in-memory Redis) and the build.
- **Local play:** launch config "game" → http://localhost:5180/game.html. `/dev/as?user=bob&date=2026-12-06` switches the player and day.
- **Playtest:** `npm run playtest` uploads to r/todays_town_dev (public), about 10 min for "Finishing upload". Latest: v0.0.1.7 with draft photos.

## Where things stand / next (as of 4 Dec)
- **Done:** city list, pipeline, Lisbon approved, playable core and feed card, test mode, playtest upload.
- **Next:**
  1. `run-batch.mjs --redo`, then the visual check per city, then the user's review, then the final export.
  2. Decide the icon set.
  3. Reddit layer: share result as a comment (`runAs: 'USER'`), streak flair, leaderboard.
  4. Polish, dark mode, accessibility, README for judges.
  5. Tue freeze: `TEST_DAYS = 0`, upload, a fresh demo post, video, Devpost form.
- **Judging** (equal weights): Delightful UX · Polish · Reddit-y · Daily Content.
