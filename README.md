# Today's Town

**One city a day. How few photos do you need?**

A daily city-guessing game that runs inside a Reddit post, built with Devvit Web for Reddit's Game of the Day hackathon. Everyone gets the same city and up to five street photos, from almost no clues to unmistakable. Every wrong guess shows the next photo. Afterwards you see where everyone else went wrong.

- **The game, how to play, and how to run it:** [`todays-town/README.md`](todays-town/README.md)
- **App page:** https://developers.reddit.com/apps/todays-town

## What's in this repository

| Folder | What it is |
| --- | --- |
| [`todays-town/`](todays-town/) | The Devvit Web app: server (game rules, schedule, Redis, flair, scheduler) and client (game, feed card, autocomplete). |
| [`tools/photo-pipeline/`](tools/photo-pipeline/) | The semi-automatic puzzle builder: collects Mapillary street photos, scores how much each one gives away with OpenAI CLIP, picks five in rising clue order, checks for spoilers with OCR, and opens a review page for a person to approve. See its [README](tools/photo-pipeline/README.md). |
| [`tools/city-list/`](tools/city-list/) | Builds the list of about 2,000 guessable cities (with aliases and districts) from Wikidata. |

## Kept out on purpose

The puzzle answers, the schedule and the photos are not in this repository, so it can't spoil the daily puzzles. The app is built with them locally. Photos are from Mapillary under CC BY-SA 4.0 and are credited in the game.

## License

BSD-3-Clause, see [`todays-town/LICENSE`](todays-town/LICENSE).
