// Redis storage. Keys (date = the puzzle's UTC date, YYYY-MM-DD):
//   play:{date}:{player}  JSON PlayRecord – one play per player per puzzle
//   stats:{date}          hash: players, solved, s1..s5 (solved on photo n), failed
//   dist:{date}:{n}       sorted set: city id → how many guessed it while photo n was the newest
//   distn:{date}          hash: g1..g5 – total guesses per photo
//   streak:{user}         hash: current, best, last (date of the last counted day)
//   posted:{date}         post id of the daily post (so the scheduler posts once a day)
//   flair:{user}          "1" if the player opted in to the streak flair
//   shared:{date}:{user}  comment id once the player has posted that day's result
//   thread:{postId}       id of the app's pinned comment on a post (score replies go under it)
// Keys that hold a player's own data (play, streak, flair, shared) expire USER_TTL after the
// player's last game, so nothing about a player is kept for long – also not after they delete
// their account. Totals (stats, dist) are not about anyone and stay.
// In the test build every key starts with "test:" (see config.ts).
import {redis as base} from '@devvit/web/server'
import type {GuessView} from '../shared/api.ts'
import {TEST_DAYS} from './config.ts'

const NS = TEST_DAYS ? 'test:' : ''
/** 30 days, in seconds. */
export const USER_TTL = 30 * 86_400
// Same calls as the Redis client, with the namespace put in front of every key.
const redis = {
  get: (k: string) => base.get(NS + k),
  set: (k: string, v: string) => base.set(NS + k, v),
  hGet: (k: string, f: string) => base.hGet(NS + k, f),
  hGetAll: (k: string) => base.hGetAll(NS + k),
  hSet: (k: string, fv: {[f: string]: string}) => base.hSet(NS + k, fv),
  hIncrBy: (k: string, f: string, n: number) => base.hIncrBy(NS + k, f, n),
  zIncrBy: (k: string, m: string, n: number) => base.zIncrBy(NS + k, m, n),
  del: (k: string) => base.del(NS + k),
  expire: (k: string, seconds: number) => base.expire(NS + k, seconds),
  zRange: (
    k: string,
    ...rest: Parameters<typeof base.zRange> extends [string, ...infer R]
      ? R
      : never
  ) => base.zRange(NS + k, ...rest),
}

export type PlayRecord = {
  guesses: GuessView[]
  revealed: number
  done: boolean
  solvedOn: number | null
  hintOffered: boolean
  hintRevealed: boolean
}

export function newPlay(): PlayRecord {
  return {
    guesses: [],
    revealed: 1,
    done: false,
    solvedOn: null,
    hintOffered: false,
    hintRevealed: false,
  }
}

export async function getPlay(
  date: string,
  player: string,
): Promise<PlayRecord | undefined> {
  const raw = await redis.get(`play:${date}:${player}`)
  return raw ? (JSON.parse(raw) as PlayRecord) : undefined
}

export async function savePlay(
  date: string,
  player: string,
  play: PlayRecord,
): Promise<void> {
  await redis.set(`play:${date}:${player}`, JSON.stringify(play))
  await redis.expire(`play:${date}:${player}`, USER_TTL)
}

export async function countPlayer(date: string): Promise<void> {
  await redis.hIncrBy(`stats:${date}`, 'players', 1)
}

export async function countFinish(
  date: string,
  solvedOn: number | null,
): Promise<void> {
  if (solvedOn) {
    await redis.hIncrBy(`stats:${date}`, 'solved', 1)
    await redis.hIncrBy(`stats:${date}`, `s${solvedOn}`, 1)
  } else await redis.hIncrBy(`stats:${date}`, 'failed', 1)
}

export async function getStats(
  date: string,
): Promise<{players: number; solved: number; byPhoto: number[]}> {
  const h = await redis.hGetAll(`stats:${date}`)
  return {
    players: Number(h.players ?? 0),
    solved: Number(h.solved ?? 0),
    byPhoto: [1, 2, 3, 4, 5].map(n => Number(h[`s${n}`] ?? 0)),
  }
}

/** How many have played the puzzle, and how many of them found the city. Not a spoiler. */
export async function getCounts(
  date: string,
): Promise<{players: number; solved: number}> {
  const {players, solved} = await getStats(date)
  return {players, solved}
}

/** Counts a guess made while photo n was the newest one. */
export async function countGuess(
  date: string,
  n: number,
  cityId: string,
): Promise<void> {
  await redis.zIncrBy(`dist:${date}:${n}`, cityId, 1)
  await redis.hIncrBy(`distn:${date}`, `g${n}`, 1)
}

/** The most common guesses per photo: [{n, total, top: [{id, count}]}]. */
export async function getGuessDist(
  date: string,
  top = 3,
): Promise<{n: number; total: number; top: {id: string; count: number}[]}[]> {
  const totals = await redis.hGetAll(`distn:${date}`)
  const out = []
  for (const n of [1, 2, 3, 4, 5]) {
    const rows = await redis.zRange(`dist:${date}:${n}`, 0, top - 1, {
      by: 'rank',
      reverse: true,
    })
    out.push({
      n,
      total: Number(totals[`g${n}`] ?? 0),
      top: rows.map(r => ({id: r.member, count: r.score})),
    })
  }
  return out
}

export type Streak = {current: number; best: number; last: string}

export async function getStreak(user: string): Promise<Streak> {
  const h = await redis.hGetAll(`streak:${user}`)
  return {
    current: Number(h.current ?? 0),
    best: Number(h.best ?? 0),
    last: h.last ?? '',
  }
}

export async function saveStreak(user: string, s: Streak): Promise<void> {
  await redis.hSet(`streak:${user}`, {
    current: `${s.current}`,
    best: `${s.best}`,
    last: s.last,
  })
  await redis.expire(`streak:${user}`, USER_TTL)
}

export async function getPosted(date: string): Promise<string | undefined> {
  return redis.get(`posted:${date}`)
}

export async function setPosted(date: string, postId: string): Promise<void> {
  await redis.set(`posted:${date}`, postId)
}

export async function getFlairOptIn(user: string): Promise<boolean> {
  return (await redis.get(`flair:${user}`)) === '1'
}

export async function setFlairOptIn(user: string, on: boolean): Promise<void> {
  if (on) {
    await redis.set(`flair:${user}`, '1')
    await redis.expire(`flair:${user}`, USER_TTL)
  } else await redis.del(`flair:${user}`)
}

/** Keeps the flair opt-in for another USER_TTL (called whenever the player finishes a game). */
export async function touchFlairOptIn(user: string): Promise<void> {
  await redis.expire(`flair:${user}`, USER_TTL)
}

export async function getShared(
  date: string,
  user: string,
): Promise<string | undefined> {
  return redis.get(`shared:${date}:${user}`)
}

export async function setShared(
  date: string,
  user: string,
  commentId: string,
): Promise<void> {
  await redis.set(`shared:${date}:${user}`, commentId)
  await redis.expire(`shared:${date}:${user}`, USER_TTL)
}

export async function getThread(postId: string): Promise<string | undefined> {
  return redis.get(`thread:${postId}`)
}

export async function setThread(
  postId: string,
  commentId: string,
): Promise<void> {
  await redis.set(`thread:${postId}`, commentId)
}
