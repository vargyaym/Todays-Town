# Today's Town (daily city guesser) × Reddit's Game of the Day Hackathon – Plan & requirements
_Researched 3 Dec 2026 · supersedes the timeline and tech choices in `feasibility-check-and-3-day-plan.md` (its game-design decisions and image-sourcing research still stand)._

All times below are **Budapest time (CET)** unless marked otherwise.

---

## 1. The competition in one screen

| | |
|---|---|
| **Name** | Reddit's Game of the Day Hackathon (Devpost) |
| **Task** | A new **daily game** that runs inside a Reddit post, built with **Devvit Web** (Reddit's Developer Platform, "Interactive Posts") |
| **Submission deadline** | **Tue 8 Dec, 18:00 PST = Wed 9 Dec, 03:00 Budapest** |
| **Judging** | 9–16 Dec (PST) · winners ~17 Dec, 15:00 PST |
| **Our target** | Submit **Tue 8 Dec by ~22:00 Budapest** (5 h buffer) |
| **Prize we aim at** | Best Daily Game ($15,000) · fallback: one of 10 Honorable Mentions ($1,000). One prize per project. |
| **Judged by** | Reddit panel |

### Hard requirements (fail any → can't place)
1. Built on **Devvit Web**, runs **on Reddit** as an interactive post. Nothing hosted elsewhere.
2. **New project** (created after 11 Nov) – ours is, since no code exists yet.
3. Complies with the **Devvit Rules**.
4. **App uploaded** to developers.reddit.com (`developers.reddit.com/apps/{app-name}`), but **not submitted for publishing**.
5. **Demo post**: a public post running the game, in a **public subreddit with fewer than 200 members** (or install `devvit-dev-bot` so admins can join). Judges score from this demo, so it must explain itself.
6. **README.md** in the app root describing the game and how to play.
7. **Text description** on the Devpost form.
8. Game stays **free and playable** until judging ends (16 Dec) → content must last at least until **17 Dec**.
9. Third-party data/images used **according to their licences** (→ attribution for Mapillary CC BY-SA and Commons photos).

### Optional, but we'll do them
- **Demo video < 1 min** (judges needn't watch past 1 min), public on YouTube/Vimeo, showing the game running on Reddit.
- **Public code repo** link.
- Developer satisfaction survey (only for the $200 feedback award) – 5 minutes, worth it.

### How it's judged
- **Stage 1 (pass/fail):** fits the theme and actually uses Devvit.
- **Stage 2 – four equally weighted criteria:**
  1. **Delightful UX** – exciting layout and theme, easy and fun to explore.
  2. **Polish** – close to publishable, Devvit-Rules compliant, understandable just by playing the demo.
  3. **Reddit-y** – community-minded, own identity, fresh for the platform (human-first, *not* "about Reddit").
  4. **Daily content** – recurring content, challenges and intrigue.
- Ties are broken criterion by criterion in that order → **UX matters most in a tie**.

### What the organisers explicitly don't want
- **"AI slop"** UI – generic, obviously generated look. Needs its own identity, fits the viewport, accessible.
- **Heavy-handed Reddit theming** (Snoo, karma jokes) as a substitute for real community design.
- **Common ideas / clones** (trivia apps, clones of popular games) unless highly unique. → GeoGuessr-likes are a known genre, so our differentiation must be obvious within 5 seconds.
- Anything not running on Devvit.

### Organisers' tips for daily games (our checklist)
1. Intuitive onboarding – minimal setup, contextual hints, no walls of text.
2. Visual craft – clear identity, contrast, legible text, uncluttered controls, responsive feedback.
3. Calibrated daily content – fresh, varied, fair, solvable, sensible difficulty curve.
4. Focused gameplay – a start screen with name, short description, date, attribution, stats; nothing extra during play.
5. Clear end state – **one result card with a meaningful next step** (stats, streak, comments, subreddit prompt).
6. Bonus for Reddit features: **flair, comments, snoovatars, streaks**.

---

## 2. Competition landscape

| Entry | What it is | Overlap with us |
|---|---|---|
| **WhereToday?** (this hackathon) | Daily place: 3 **text** clues, pin on a hand-drawn map, distance score, passport stamps | Same genre (geography), different mechanic (text + map pin). Paper-map/passport look → **we must not use a paper-map/passport aesthetic.** |
| MapTap (earlier Reddit hackathon) | Click the named city on a world map | Inverse of ours |
| r/edact, Subreddit Sleuth | Guess the subreddit of a post | Same "5 guesses" shape, different content |

**Our angle (the 5-second pitch):** *"Five photos of one city. The first has no obvious clues; each new photo adds more. Name the city in as few photos as you can – then see where the rest of Reddit thought it was."*
No map, no distance hints, real photos. Nobody else in the field is doing photo-progression.

**Puzzle design rule:** photo 1 gives no obvious clues; every photo after it adds more (a sign, language, vehicles, architecture, skyline, a landmark…). A landmark is only one kind of strong clue, not a required ending. The last photo must make the city clearly identifiable, by whatever means suits that city.

---

## 3. What changes from the old plan

| Old plan | New plan | Why |
|---|---|---|
| Standalone HTML page, GitHub Pages/Netlify | **Devvit Web app** (Vite + TypeScript client, Hono server, Redis) | Hard requirement |
| Stats & streak in localStorage | **Redis, per Reddit user**, server-authoritative | Streaks/flair/leaderboard need it; cheating-resistant |
| Answer check in the browser | **Answer only on the server**; client sends a guess, server replies right/wrong + next photo | Answer never ships to the client |
| One puzzle for everyone, nothing social | **Community guess distribution, share-as-comment, streak flair, daily auto-post** | "Reddit-y" is 25 % of the score |
| 3 days | **~5 days** (Thu evening → Tue evening) | Actual deadline |
| ~30 puzzles "eventually" | **≥ 15 puzzles by submission, target 21** | Must cover 6–17 Dec + a visible archive |

Decisions that **stay**: typed guesses with autocomplete; no distance/direction hints; top ~300–500 fame-ranked cities only (Wikidata sitelinks); curated pool, not live generation (now mostly automated – see §5.6); Mapillary as main photo source, Commons where a high-quality strong-clue photo is needed (landmark or otherwise); credit every photo.

---

## 4. Product requirements

### 4.1 Must have (submission is weak without these)
**In the feed (inline post view – taps only, no drags/scroll traps)**
- Splash card: game name, puzzle number + date, **photo 1 as a teaser**, "N redditors played · X % solved", your streak, one big **Play** button → opens the expanded game.

**The game (expanded view)**
- First-visit hint in one line ("Name the city. Every wrong guess shows another photo.") – no rules page.
- Five photos, revealed one by one; earlier photos stay viewable (thumbnail strip); tap to zoom (pinch/drag allowed in expanded mode).
- Typed guess with autocomplete limited to the city list (shows country); diacritic-insensitive, aliases (Wien/Vienna).
- Wrong guess → listed as ✗ and next photo appears. No distance hints. Duplicate/invalid guesses rejected without costing a try.
- 5 tries. Win or lose → **one result card**: the city, which photo you got it on, your streak, emoji row (e.g. 🟥🟥🟩⬜⬜), photo credits, and next steps (below).
- Progress saved server-side per user per day (reload / second device shows the same state). Only the first play of the day counts.

**Reddit layer**
- **"Where Reddit guessed"** on the result card: for each photo, the top wrong guesses with % (e.g. "Photo 1: 31 % Lisbon, 18 % Porto…"). This is our signature community feature – cheap to build (one Redis sorted set per photo per day).
- **Daily post** created automatically by the scheduler (00:05 UTC), plus a moderator menu item "Post today's puzzle" and a first post on app install.
- **Streaks** stored in Redis, shown on splash and result card.

**Content & compliance**
- ≥ 15 curated puzzles live by submission (covers to 17 Dec), target 21.
- Credits for every photo (photographer, licence, link) on the result card and a credits screen.
- README.md: how to play, Reddit features, credits/licences, what's new, how puzzles are made.
- Works on Reddit iOS app, Android app and desktop web; fits the viewport; legible contrast.

### 4.2 Should have (strong points for "Reddit-y" and "Daily content" – none is a competition requirement; cut from the bottom of this list first if time runs short)
- **Share as comment**: posts a spoiler-free result as the player (`runAs: 'USER'`), only on an explicit tap, at most once a day. (Rules only say comments earn "bonus consideration".)
- **Streak flair** (opt-in button on the result card, e.g. "📷 12-day streak").
- **Daily leaderboard**: fewest photos, ties by time; top 10 on the result card.
- **Archive of past puzzles**: play any past puzzle (practice, doesn't affect streak) – lets judges who arrive later see variety. Not required by the rules; first to cut.
- **"Know this place?" prompt** on the result card that takes the player to the comments to tell the story of the street (human-first, local knowledge).
- **Difficulty calendar**: easier early in the week, harder at the weekend; shown as a small tag on the splash.

### 4.3 Could have / post-hackathon (mention in README "What's next")
- **Community-submitted cities**: players upload 5 photos of their own city; moderators approve; the puzzle credits u/who-made-it. (Strongest long-term Reddit-y idea, but needs image upload + moderation queue – too risky for 5 days.)
- Push-notification reminder (Devvit beta).
- Themed weeks (coastal cities, capitals, "cities of r/<sub>").

### 4.4 Explicitly out
Map guessing, distance/direction hints, live image generation, external image hosting.

---

## 5. Technical design

### 5.1 Stack & project layout (mirrors the official `devvit-template-react`, Devvit 0.15.x)
```
devvit.json        name (≤ 16 chars), entrypoints, server, menu, triggers, scheduler, permissions
src/client/        splash.html (inline feed card) · game.html (expanded game) · CSS · city list
src/client/public/p/<hash>.webp   bundled puzzle photos (neutral names)
src/server/        Hono routes: /api/today, /api/guess, /api/result, /api/share-comment,
                   /api/flair, /internal/scheduler/daily-post, /internal/menu/post-create,
                   /internal/triggers/on-app-install
src/shared/        types, puzzle schedule, guess normalisation
tools/             auto-curation pipeline, review page, image pipeline script, city-list builder
```
`devvit.json` permissions: `redis: true`, `reddit.asUser: ["SUBMIT_COMMENT"]`. No `http` domains needed (photos are bundled).

### 5.2 Photo hosting – decision: **bundle the photos with the app**
- Devvit apps can't freely load images from outside domains; external fetch domains need Reddit approval, which we can't get in 5 days. Bundled client assets work out of the box.
- Budget: 21–30 puzzles × 5 photos × ≤ 150 KB (WebP, 1280 px long edge) ≈ **16–23 MB**. A third-party Devvit template reports a **100 MB** upload limit → fine, but **verify on the first real upload (Friday)**.
- Neutral, hashed file names; EXIF stripped. The server only reveals the path of photo *n* after guess *n−1*, so the answer can't be read from the client.
- Later (post-hackathon) option: `media.upload()` to Reddit's own image host for community-submitted photos.

### 5.3 Daily logic
- Puzzle of the day = `schedule[date]` (explicit date → puzzle ID map, so the difficulty curve is hand-set), falling back to `pool[daysSinceLaunch % pool.length]`.
- Day rolls over at **00:00 UTC (01:00 Budapest)**, same for everyone. Each daily post stores its date in post data, so old posts stay playable as that day's puzzle.
- Redis keys (per subreddit install): `play:{date}:{user}` (guesses, solvedOn), `streak:{user}`, `dist:{date}:{photo}` (sorted set of wrong guesses), `count:{date}` (players, solved), `lb:{date}` (leaderboard), `posted:{date}` (prevents duplicate daily posts).

### 5.4 Devvit Rules / compliance checklist
- Comments and flair only on an explicit user tap; never automatic.
- No voting, karma or engagement manipulation.
- Store minimal user data (username → stats); handle account deletion (drop the user's keys).
- README written for non-developers.
- Photo licences honoured (CC BY-SA attribution shown; Commons licence per image).
- Content safe for all audiences (street photos are blurred for faces/plates by Mapillary; re-check every photo).

### 5.5 Where the work runs
- **My workspace** can install npm packages (Devvit packages confirmed available) and build the app, but **can't reach Mapillary, Wikimedia or Wikidata**, and can't log into Reddit.
- **Your computer** is needed for: `devvit login` (browser sign-in), `devvit playtest` / `devvit upload`, running the auto-curation pipeline and review page (Mapillary/Commons calls from your computer/browser), and recording the video.
- Smoothest setup: you add the project folder in the Claude desktop app ("Add folder"), so I can write code and run build/playtest commands there directly.

### 5.6 Automated curation pipeline (decided 3 Dec; details to be finalised Friday)
Goal: no hand-picking; a human only reviews (~1–2 min per puzzle) instead of choosing (~10–15 min).
1. **Collect** 100–200 candidate photos spread across each city from Mapillary (+ a few from Wikimedia Commons).
2. **Auto-filter**: Mapillary `quality_score` threshold (drops blurry/badly framed images), remove panoramas and near-duplicates.
3. **Clue score**: a zero-shot geolocation model ranks every photo against our ~300–500-city list; the model's confidence in the *correct* city = how much the photo gives away.
   - Model: **OpenAI CLIP (MIT licence)** by default. StreetCLIP is slightly better at this but is CC BY-NC 4.0 (non-commercial) – avoid for a cash-prize entry.
4. **Assemble**: one photo per clue-score band, lowest → highest, spread across neighbourhoods; photo 5 must be one the model gets right with high confidence.
5. **Spoiler check**: OCR drops early photos that show the city's name.
6. **Difficulty**: the same scores rank whole puzzles, so the day order (easier early week, harder weekends) is set automatically.
7. **Human review page**: see the 5 photos, accept or swap one; check for people up close, odd content, missed spoilers.
- Runs on the user's computer (Python script, or possibly in-browser via Transformers.js/ONNX – to be confirmed), because the workspace can't reach Mapillary. Needs the free Mapillary token.

---

## 6. Day-by-day plan

| Day | Goal | You | Me |
|---|---|---|---|
| **Thu 3 Dec (evening)** | Accounts & pipeline proven | Join the hackathon on Devpost · create the app on developers.reddit.com/new (captcha; pick a name ≤ 16 chars) · install Node ≥ 22 and the Devvit CLI, run `devvit login` · get a Mapillary client token · add the project folder in the desktop app | Scaffold the Devvit Web project (splash + game entrypoints, Hono server, Redis, scheduler, menu, install trigger) · first `devvit playtest` "hello" post · make the playtest subreddit **public** |
| **Fri 4 Dec** | Auto-curation pipeline + first 7 puzzles | Run the pipeline; review the first 7 puzzles (~1–2 min each) | City list (top ~300–500, aliases) · auto-curation pipeline (§5.6) · review page (accept / swap a photo) · image pipeline (resize, WebP, strip EXIF, hash names, credits file) · **test upload size with real photos** |
| **Sat 5 Dec** | Playable core on Reddit | Play it on phone + desktop, give feedback | Expanded game: photo reveal, zoom, autocomplete, server-side guess check, saved state, result card, streaks · inline splash with teaser photo |
| **Sun 6 Dec** | Reddit layer + daily loop live | Review puzzles up to 15 · check the auto difficulty order | "Where Reddit guessed" · share as comment · streak flair · leaderboard · archive · scheduler posting daily (first real daily post today) |
| **Mon 7 Dec** | Polish & identity | Test on iOS/Android Reddit apps; review puzzles up to 21+ | Visual identity pass (see §7) · onboarding hint · empty/logged-out/already-played states · UTC rollover test · accessibility (contrast, focus, sizes) · README draft |
| **Tue 8 Dec** | Ship | Record < 1-min video · fill Devpost form · submit by **~22:00 Budapest** · (optional) survey | Code freeze ~18:00 · final upload (not publish) · fresh demo post, pinned · README final · Devpost description text · public repo |

**Hard deadline: Wed 9 Dec 03:00 Budapest.** Nothing can be changed after submission closes.

---

## 7. Identity & UX direction (to avoid the "AI slop" look)
- **Name: Today's Town.** The app name "Todays Town" (no apostrophe) was accepted on developers.reddit.com. Use "Today's Town" as the display title in the post, README and Devpost where an apostrophe is allowed. Exact app URL (`developers.reddit.com/apps/...`) to be confirmed after the first upload. (Street Smart, Cityscape and Cityscaper were taken.)
- **Visual theme: not decided.** No film/darkroom styling. Keep it clean and photo-first: the photos are the star, UI stays out of the way. Needs its own identity (not a generic template look) and must look clearly different from WhereToday's paper-map style. Direction to be chosen with the user.
- High-contrast, legible type, big tap targets, no decorative clutter during play, fits the viewport.
- No Snoo/karma theming.

---

## 8. Risks & mitigations
| Risk | Mitigation |
|---|---|
| First upload/playtest problems eat a day | Prove the pipeline **tonight** with a hello-world post |
| Bundle too large with photos | Test on Friday; fall back to 1024 px / quality 70, or fewer puzzles bundled |
| Auto-curation pipeline takes longer than a day to get right | Fallback: review page doubles as a manual picker (~10–15 min/puzzle); 15 puzzles is the floor, 21 the goal |
| Model's idea of a "clue" differs from humans' | Human review of every puzzle; later recalibrate with real "Where Reddit guessed" data |
| Game too hard without distance hints | Photo 4 must already be fairly telling, photo 5 must make the city clearly identifiable; easy cities early in the judging week |
| "Clone of GeoGuessr" perception | Lead every surface (splash, README, video) with the photo-progression + "Where Reddit guessed" hook |
| Share-as-comment shows as the app account during playtest | Known Devvit behaviour until user actions are approved; mention in README |
| Judges play after many days pass | Scheduler keeps posting daily; archive lets them play earlier days |

---

## 9. Decisions needed from you
1. ~~Game name~~ – **Today's Town** (app name "Todays Town" accepted; confirm the exact app URL after first upload).
2. **Rollover at 00:00 UTC** (01:00 Budapest) – default yes.
3. **Visual direction** (no darkroom theme): to be decided.
4. **Community-submitted cities**: keep as "What's next" (default) or attempt a minimal version on Monday if ahead of schedule.

---

## Sources
- Hackathon overview: https://redditgameofday2026.devpost.com/
- Official rules: https://redditgameofday2026.devpost.com/rules
- Dates: https://redditgameofday2026.devpost.com/details/dates
- Resources & updates: https://redditgameofday2026.devpost.com/resources · https://redditgameofday2026.devpost.com/updates
- Devvit config & permissions (docs source on GitHub): https://github.com/reddit/devvit-docs/blob/main/docs/capabilities/devvit-web/devvit_web_configuration.md
- Devvit HTTP fetch policy: https://github.com/reddit/devvit-docs/blob/main/docs/capabilities/server/http-fetch-policy.md
- Upload size limit (GameMaker Devvit template): https://github.com/YoYoGames/GameMakerRedditTemplate/blob/main/docs/HowToBuild.md
- Competitor: WhereToday? https://github.com/praz80/wheretoday
- Other entries used as references for Devvit patterns: gridlock-daily, nullswarm-daily, tidemark (GitHub); Heddle (Devpost)
- Note: developers.reddit.com could not be opened from here; Devvit details come from Reddit's docs repo excerpts and other entrants' repos. Re-check anything surprising against the live docs.
