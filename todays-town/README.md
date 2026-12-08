# Today's Town

**One city a day. How few photos do you need?**

Today's Town is a daily city-guessing game that runs inside a Reddit post. Everyone gets the same city and up to five street photos. The first photo shows almost nothing; every wrong guess shows the next, clearer one. Name the city in as few photos as you can, then see where everyone else went wrong.

Built with Devvit Web for Reddit's Game of the Day hackathon.

## How to play

1. Open the post and tap **Play**.
2. Look at photo 1. It's a quiet street: maybe the climate, the trees, the buildings.
3. Type a city. The list knows about 2,000 cities, in English and local spellings (Wien, Lisboa, NYC). Typing a country lists its cities.
4. A wrong guess gets a stamp and shows the next photo:
   - **✗** wrong city,
   - **≈** (yellow) right country, wrong city.
5. Five photos, five guesses. Photo 5 always gives the city away to someone who looks closely. The city's name never appears in a photo, though.
6. After three guesses with none in the right country, a **Hint** button (with a bulb) offers a fact about the country. It stays hidden until you tap it.

A district counts as its city: Manhattan or Brooklyn solves New York City, and Shibuya solves Tokyo.

A new city arrives every day at 00:00 UTC. Your first game of the day counts for your **streak**. Each daily post stays playable, so you can play a past day's postcard from its post later.

### After the game

- **The answer** and your stamps, plus how you did against the other solvers.
- **Where everyone guessed**: for each photo, the cities people named while it was the newest one ("2 said Barcelona", or percentages once enough people have played). The wrong guesses are the fun part.
- **Streak** and an optional **streak flair** ("Today's Town · 5-day streak") next to your name in the subreddit. The game asks before it sets the flair.
- **Post result** shows your spoiler-free result (e.g. 🟥🟨🟩⬜⬜) and posts it only when you confirm. On its own it goes as a reply under the app's pinned comment, so the main thread stays free for conversation. If you add your own words, it goes in the main thread.
- A countdown to the next postcard, and photo credits with links.

## For moderators

- After the app is installed, it posts today's puzzle right away and then a new daily post just after 00:00 UTC. The scheduler checks every hour, so a missed run is caught up.
- Subreddit menu → **Today's Town: post today's puzzle** posts the day's puzzle by hand.
- Subreddit menu → **Today's Town: post the always-current puzzle** makes one post that always shows the current day's puzzle, which is good for pinning.
- Each post gets a pinned prompt comment that collects result replies.
- Players reach the moderators through **ⓘ → Report a problem** in the game (modmail).

## Photos and credits

All photos are street-level imagery from [Mapillary](https://www.mapillary.com/), shared by their photographers under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Each game ends with the photographer and a link for every photo. Photos are bundled with the app under neutral file names, with metadata removed. Some were cropped to remove dashcam overlays.

Puzzles were built with a semi-automatic pipeline (`tools/photo-pipeline/` in the repository):

1. Collect street photos around each city from Mapillary.
2. Score how much each photo gives away with a zero-shot image model (OpenAI CLIP, MIT licence, run locally with Transformers.js).
3. Pick one photo per clue level, at least 500 m apart.
4. Use OCR to reject photos that show the city's name.
5. A person reviews every puzzle.

The ladder: photo 1 almost nothing; photo 2 a region at most (no readable text, no driving side); photo 3 the country; photo 4 a shortlist of cities; photo 5 the city.

City names and aliases come from Wikidata (CC0).

## Privacy

- The game stores your guesses for each puzzle, your streak and whether you turned on the streak flair. Keys are your Reddit user id; logged-out players get an anonymous id. That data **expires 30 days after your last game**.
- "Found by" and "where everyone guessed" are anonymous totals.
- Nothing is posted or changed on your account unless you tap to confirm it.
- The app makes no outside network calls. Fonts and photos are bundled.

## Notes for the playtest

- Until Reddit approves the app's user actions, posting a result comment as the player may not be possible yet. The game then shows an error and posts nothing. It never posts a result from the app account.
- The game works logged out, but without a streak, flair or comments.

## Development

Requirements: Node 22+ and the Devvit CLI (`npx devvit login`).

```sh
npm install
npm test            # types, lint, server tests, build
npm run playtest    # build, upload and install on a test subreddit
npm run upload      # build and upload a new version (never publish)
```

Local play without Reddit:

```sh
npm run build
node src/server/test/dev-server.ts   # http://localhost:5180/game.html
```

`/dev/as?user=bob&date=2026-12-06` switches the player and the day.

Code layout:

- `src/server/`: game rules (`game.ts`), schedule and hints (`puzzles.ts`), Redis (`db.ts`), comments and flair (`social.ts`), routes, menu, triggers and scheduler (`server.ts`).
- `src/client/`: the game (`game.ts`), the feed card (`splash.ts`), the autocomplete (`search.ts`).
- `public/`: pages, bundled fonts (OFL) and photos.

The answer never leaves the server until the game is over. The client gets only the photos released so far, and the next photo only after a wrong guess.

Puzzle data and photos (`src/server/data/`, `public/p/`) are not in the public repository, so it doesn't give the answers away.
