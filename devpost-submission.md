# Today's Town – Devpost submission texts (drafts, updated 5 Dec 2026)

Fix everything marked [CHECK] against the final app before submitting on Tue 8 Dec.

## Elevator pitch (max 200 characters)
Options (user hasn't picked a final one):

A (166): One city a day, five photos, each with more clues than the last. Guess in as few as you can, then see where everyone else went wrong: 31% said Lisbon, 18% Porto.

B (164): Every day, one city, five photos. The first has almost no clues; each wrong guess reveals another with more. See what share of players guessed Lisbon on each photo.

C (178): Every day, one city, five photos. The first has almost no clues; every wrong guess reveals another with more. Name it in as few as you can, then see which cities fooled everyone else.

Shorter tagline: *One city a day. How few photos do you need?*

## About the project (Markdown)

## Inspiration

I got curious about a simple question: how little does a city need to show before you recognise it? A lot of streets look like they could be anywhere, until one detail gives the place away: the shape of a tram, a letter on a sign, the way buildings are painted. I wanted to turn that moment into a daily puzzle where the score isn't "how close were you?" but "how soon did you know?" The best daily games also give people something to talk about afterwards, and here the wrong answers are the interesting part. Seeing that a third of players were sure a street was Lisbon turns a solo puzzle into a conversation, which felt right for Reddit.
(Framing was written by the assistant – replace with the real personal story if there is one.)

## What it does

Every day, everyone gets the same city and up to five street photos, as a postcard in a Reddit post.

- The first photo has almost no obvious clues. Each new photo adds more: region, then country, then a shortlist, then the city.
- You type your guess (about 2,000 cities, local spellings too; type a country to list its cities). A wrong guess gets a rubber stamp and shows the next photo. A yellow ≈ stamp means right country, wrong city.
- Stuck after three guesses abroad? A Hint button offers a fact about the country.
- When you finish, **Where everyone guessed** shows, for every photo, which cities people named while it was the newest one. The wrong answers are the fun part.
- You keep a streak and can wear it as subreddit flair. **Post result** shares a spoiler-free result as a reply under one pinned comment, so the thread stays free for talk.
- A new post arrives every day at 00:00 UTC; every daily post stays playable. Works in light and dark mode.

## How I built it

- Built on Devvit Web as an interactive post.
- TypeScript, no framework: a small Node server with Redis for per-player progress, streaks and the wrong-guess counts for each photo. The answer stays on the server; the next photo is only released after a wrong guess.
- A scheduler creates the daily post (checked hourly, so a missed run catches up), and a mod menu can post an always-current puzzle for pinning.
- Photos are openly licensed street imagery from Mapillary (CC BY-SA 4.0), bundled with the app; every photo is credited with a link.
- Puzzles come from a semi-automatic pipeline: collect street photos per city, score how much each one gives away with OpenAI CLIP (run locally with Transformers.js), pick one photo per clue level at least 500 m apart, reject photos that show the city's name with OCR (Tesseract.js), then a human review page for every puzzle.
- The city list (2,094 cities with aliases) is built from Wikidata.

## Challenges I ran into

- **Making photo 1 clueless but fair.** CLIP is good at "this is clearly Lisbon" but blind to small giveaways: Olympic rings on a fence, "GIVE WAY" painted on the road, a famous public square, a dashcam overlay printing GPS coordinates. So every puzzle got a human pass, and the pipeline learned rules from it (no readable text or driving side in photos 1–2, landmarks only in photo 5, walking photos preferred early).
- **Keeping it all inside the post.** No outside image hosts: 135 photos are bundled with the app (WebP, ≤150 KB each, metadata stripped, hashed names so the files don't give the answers away).
- **Running on its own for the whole judging week.** The app can't be updated during judging, so the daily post is idempotent and checked every hour, every post remembers its day, and player data expires by itself after 30 days.
- **Being social without spam.** Result comments are posted only when the player confirms, as the player, under one pinned comment, so they don't drown out real conversation.

## What I learned

- Building for Devvit Web: inline feed card vs expanded game, scheduler, menu items, triggers, and Reddit's rules for user actions.
- Zero-shot image models are a great first filter for "how much does this photo give away", but a person still has to look at every photo.
- Small mobile details matter: an animation that pokes 24 px past the edge made phones zoom the whole page out.
[Edit: add your own lessons]

## Built with (tags, max 25)
devvit, devvit-web, reddit, typescript, javascript, node.js, redis, esbuild, html5, css3, mapillary, clip, transformers.js, tesseract.js, sharp, wikidata

## developers.reddit.com app page (required field)
https://developers.reddit.com/apps/todays-town
(confirmed working, 3 Dec)

## Other required/optional items
- Demo post link: public subreddit (<200 members) + public post running the game.
- README.md in the app root (required).
- Optional: demo video <1 min (public on YouTube/Vimeo), public code repo URL, developer satisfaction survey (only for the $200 feedback award).
- Do NOT publish the app; upload only.
