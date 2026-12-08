// Game rules. The answer never leaves the server until the game is over: the client only
// gets the photos released so far, its own guesses and, once offered and asked for, the hint.
import {
  type GameResult,
  type GameState,
  type GuessView,
  MAX_TRIES,
} from '../shared/api.ts'
import * as db from './db.ts'
import {
  CITIES,
  countryHintFor,
  puzzleFor,
  puzzleNumber,
  solves,
  utcDate,
} from './puzzles.ts'
import {
  clearStreakFlair,
  createThread,
  flairText,
  postResultComment,
  setStreakFlair,
  shareText,
} from './social.ts'

/** After this many guesses, none of them in the right country, the bulb (country hint) is offered. */
export const COUNTRY_HINT_AFTER = 3

export class GameError extends Error {
  status: number
  constructor(msg: string, status = 400) {
    super(msg)
    this.status = status
  }
}

export type Player = {
  /** Key for this player's play record: the user id, or the logged-out id. */
  key: string
  /** Logged-in user id; only these get a streak. */
  userId: string | undefined
  /** Reddit username (logged-in players only), for the streak flair. */
  name?: string | undefined
}

export async function getState(
  date: string,
  player: Player,
): Promise<GameState> {
  const play = (await db.getPlay(date, player.key)) ?? db.newPlay()
  return view(date, player, play)
}

export async function guess(
  date: string,
  player: Player,
  cityId: string,
): Promise<GameState> {
  const city = CITIES.get(cityId)
  if (!city) throw new GameError('Pick a city from the list.')
  const puzzle = puzzleFor(date)
  let play = await db.getPlay(date, player.key)
  const first = !play
  play ??= db.newPlay()
  if (play.done) throw new GameError('You have already played this one.')
  if (play.guesses.some(g => g.id === cityId))
    throw new GameError('You already guessed that one.')

  const correct = solves(city, puzzle)
  const sameCountry = !correct && city.country === puzzle.answer.country
  const shown =
    correct && city.partOf ? `${city.name} (${puzzle.answer.name})` : city.name
  const g: GuessView = {
    id: city.id,
    name: shown,
    country: city.country,
    correct,
    sameCountry,
  }
  // A district counts as its city in "Where everyone guessed".
  const counted = correct ? puzzle.answer.id : (city.partOf ?? city.id)
  play.guesses.push(g)
  if (correct) {
    play.done = true
    play.solvedOn = play.revealed
  } else if (play.guesses.length >= MAX_TRIES) play.done = true
  else play.revealed = Math.min(5, play.revealed + 1)
  if (
    !play.done &&
    !play.hintOffered &&
    play.guesses.length >= COUNTRY_HINT_AFTER &&
    !play.guesses.some(x => x.sameCountry) &&
    countryHintFor(date)
  )
    play.hintOffered = true

  await db.savePlay(date, player.key, play)
  if (first) await db.countPlayer(date)
  await db.countGuess(date, play.guesses.length, counted)
  if (play.done) {
    await db.countFinish(date, play.solvedOn)
    if (player.userId && date === utcDate()) {
      await updateStreak(player.userId, date, play.solvedOn !== null)
      await syncFlair(player)
    }
  }
  return view(date, player, play)
}

export async function revealHint(
  date: string,
  player: Player,
): Promise<GameState> {
  const play = await db.getPlay(date, player.key)
  if (!play?.hintOffered) throw new GameError('No hint yet.')
  if (!play.hintRevealed) {
    play.hintRevealed = true
    await db.savePlay(date, player.key, play)
  }
  return view(date, player, play)
}

/** The result comment for a finished game, without the player's own words. */
function resultText(
  date: string,
  play: db.PlayRecord,
  streak: number,
  message?: string,
): string {
  return shareText({
    number: puzzleNumber(date),
    guesses: play.guesses,
    solvedOn: play.solvedOn,
    hint: play.hintRevealed,
    streak: date === utcDate() ? streak : 0,
    ...(message ? {message} : {}),
  })
}

/**
 * Posts the player's result as a comment, as the player, once per puzzle. Without a message it
 * is a reply to the app's pinned comment; with one it goes in the main thread.
 */
export async function share(
  date: string,
  player: Player,
  postId: string | undefined,
  rawMessage: string,
): Promise<GameState> {
  if (!player.userId || !player.name)
    throw new GameError('Log in to post your result.', 401)
  if (!postId?.startsWith('t3_')) throw new GameError('No post to comment on.')
  const play = await db.getPlay(date, player.key)
  if (!play?.done) throw new GameError('Finish the puzzle first.')
  if (await db.getShared(date, player.userId))
    throw new GameError('You already posted this one.')
  const message = rawMessage.trim().slice(0, 500)
  const streak = (await currentStreak(player.userId))?.current ?? 0
  const text = resultText(date, play, streak, message)
  let id: string
  try {
    let parent = postId
    if (!message) {
      parent = (await db.getThread(postId)) ?? ''
      if (!parent) {
        parent = await createThread(postId as `t3_${string}`)
        await db.setThread(postId, parent)
      }
    }
    id = await postResultComment(parent, text)
  } catch (err) {
    console.error(`result comment failed: ${err}`)
    throw new GameError("Couldn't post your comment. Try again later.", 502)
  }
  await db.setShared(date, player.userId, id)
  return view(date, player, play)
}

/** Opt in or out of the streak flair in this subreddit. */
export async function setFlair(
  date: string,
  player: Player,
  on: boolean,
): Promise<GameState> {
  if (!player.userId || !player.name)
    throw new GameError('Log in to show your streak as flair.', 401)
  try {
    if (on)
      await setStreakFlair(
        player.name,
        (await currentStreak(player.userId))?.current ?? 0,
      )
    else await clearStreakFlair(player.name)
  } catch (err) {
    console.error(`flair failed: ${err}`)
    throw new GameError(
      "Couldn't change your flair here. Try again later.",
      502,
    )
  }
  await db.setFlairOptIn(player.userId, on)
  return getState(date, player)
}

/** Keeps an opted-in player's flair in step with their streak; a failure never blocks the game. */
async function syncFlair(player: Player): Promise<void> {
  if (!player.userId || !player.name) return
  if (!(await db.getFlairOptIn(player.userId))) return
  await db.touchFlairOptIn(player.userId)
  try {
    await setStreakFlair(
      player.name,
      (await currentStreak(player.userId))?.current ?? 0,
    )
  } catch (err) {
    console.error(`flair update failed: ${err}`)
  }
}

/** A solved day continues the streak if the last solved day was yesterday; a miss resets it. */
async function updateStreak(
  userId: string,
  date: string,
  solved: boolean,
): Promise<void> {
  const s = await db.getStreak(userId)
  if (s.last === date) return
  const yesterday = new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000)
    .toISOString()
    .slice(0, 10)
  const current = solved ? (s.last === yesterday ? s.current + 1 : 1) : 0
  await db.saveStreak(userId, {
    current,
    best: Math.max(s.best, current),
    last: date,
  })
}

/** The streak as it stands today: it lapses if yesterday wasn't solved. */
export async function currentStreak(
  userId: string | undefined,
): Promise<{current: number; best: number} | null> {
  if (!userId) return null
  const s = await db.getStreak(userId)
  const today = utcDate()
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000)
    .toISOString()
    .slice(0, 10)
  return {
    current: s.last === today || s.last === yesterday ? s.current : 0,
    best: s.best,
  }
}

async function view(
  date: string,
  player: Player,
  play: db.PlayRecord,
): Promise<GameState> {
  const puzzle = puzzleFor(date)
  const shown = play.done ? 5 : play.revealed
  return {
    date,
    number: puzzleNumber(date),
    today: date === utcDate(),
    maxTries: MAX_TRIES,
    photos: puzzle.photos.slice(0, shown).map(p => p.src),
    revealed: play.revealed,
    guesses: play.guesses,
    done: play.done,
    solvedOn: play.solvedOn,
    hintAvailable: play.hintOffered,
    countryHint: play.hintRevealed ? countryHintFor(date) : null,
    ...(await db.getCounts(date)),
    result: play.done ? await result(date, player, play) : null,
    todayPost:
      date < utcDate() ? ((await db.getPosted(utcDate())) ?? null) : null,
    guest: false,
    test: null,
  }
}

async function result(
  date: string,
  player: Player,
  play: db.PlayRecord,
): Promise<GameResult> {
  const puzzle = puzzleFor(date)
  const dist = await db.getGuessDist(date)
  return {
    answer: {name: puzzle.answer.name, country: puzzle.answer.country},
    credits: puzzle.photos.map(p => p.credit),
    guessed: dist.map(d => ({
      n: d.n,
      total: d.total,
      top: d.top.map(t => {
        const c = CITIES.get(t.id)
        return {
          name: c?.name ?? t.id,
          country: c?.country ?? '',
          count: t.count,
          share: d.total ? t.count / d.total : 0,
          correct: t.id === puzzle.answer.id,
        }
      }),
    })),
    stats: await db.getStats(date),
    streak: date === utcDate() ? await currentStreak(player.userId) : null,
    flair: player.userId
      ? {
          on: await db.getFlairOptIn(player.userId),
          text: flairText((await currentStreak(player.userId))?.current ?? 0),
        }
      : null,
    comment: player.userId
      ? {
          posted: !!(await db.getShared(date, player.userId)),
          preview: resultText(
            date,
            play,
            (await currentStreak(player.userId))?.current ?? 0,
          ),
        }
      : null,
  }
}
