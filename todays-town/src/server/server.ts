import {once} from 'node:events'
import type {IncomingMessage, ServerResponse} from 'node:http'
import {context, reddit} from '@devvit/web/server'
import type {
  PartialJsonValue,
  TriggerResponse,
  UiResponse,
} from '@devvit/web/shared'
import {
  Endpoint,
  EndpointMethod,
  type ErrorRsp,
  type FlairReq,
  type GameState,
  type GuessReq,
  type PuzzlePostData,
  type ShareReq,
  type TeaserRsp,
  type TestInfo,
} from '../shared/api.ts'
import {TEST_DAYS} from './config.ts'
import * as db from './db.ts'
import {
  currentStreak,
  GameError,
  getState,
  guess,
  type Player,
  revealHint,
  setFlair,
  share,
} from './game.ts'
import {addDays, puzzleFor, puzzleNumber, utcDate} from './puzzles.ts'
import {createThread} from './social.ts'

export async function onReq(
  reqMsg: IncomingMessage,
  rspMsg: ServerResponse,
): Promise<void> {
  try {
    await route(reqMsg, rspMsg)
  } catch (err) {
    if (err instanceof GameError) {
      writeJson<ErrorRsp>(
        err.status,
        {error: err.message, status: err.status},
        rspMsg,
      )
      return
    }
    const msg = `server error; ${err instanceof Error ? err.stack : err}`
    console.error(msg)
    writeJson<ErrorRsp>(
      500,
      {error: 'Something went wrong on our side. Try again.', status: 500},
      rspMsg,
    )
  }
}

async function route(
  reqMsg: IncomingMessage,
  rspMsg: ServerResponse,
): Promise<void> {
  const endpoint = reqMsg.url?.slice(1).split('?')[0] as Endpoint
  const method = EndpointMethod[endpoint]
  if (!method || method !== reqMsg.method) {
    writeJson<ErrorRsp>(404, {error: 'not found', status: 404}, rspMsg)
    return
  }
  let rsp: PartialJsonValue
  const day = testDay(reqMsg.url)
  const date = addDays(postDate(), day)
  switch (endpoint) {
    case Endpoint.State:
      rsp = await withTest(await getState(date, player(reqMsg)), day, reqMsg)
      break
    case Endpoint.Teaser:
      rsp = await teaser(reqMsg)
      break
    case Endpoint.Guess: {
      const req = await readJson<GuessReq>(reqMsg)
      if (typeof req?.cityId !== 'string')
        throw new GameError('Pick a city from the list.')
      rsp = await withTest(
        await guess(date, player(reqMsg), req.cityId),
        day,
        reqMsg,
      )
      break
    }
    case Endpoint.Hint:
      rsp = await withTest(await revealHint(date, player(reqMsg)), day, reqMsg)
      break
    case Endpoint.Flair: {
      const req = await readJson<FlairReq>(reqMsg)
      if (typeof req?.on !== 'boolean') throw new GameError('Bad request.')
      rsp = await withTest(
        await setFlair(date, player(reqMsg), req.on),
        day,
        reqMsg,
      )
      break
    }
    case Endpoint.Share: {
      const req = await readJson<ShareReq>(reqMsg)
      if (typeof req?.message !== 'string') throw new GameError('Bad request.')
      rsp = await withTest(
        await share(date, player(reqMsg), context.postId, req.message),
        day,
        reqMsg,
      )
      break
    }
    case Endpoint.OnMenuNewPost:
      rsp = await menuNewPost()
      break
    case Endpoint.OnMenuCurrentPost:
      rsp = await menuCurrentPost()
      break
    case Endpoint.OnAppInstall:
      rsp = await appInstall()
      break
    case Endpoint.OnCronDailyPost:
      rsp = await cronDailyPost()
      break
    default:
      endpoint satisfies never
      throw new GameError('not found', 404)
  }
  writeJson<PartialJsonValue>(200, rsp, rspMsg)
}

/** The puzzle date of the post being viewed; posts without one (the always-current post) show today's. */
function postDate(): string {
  const data = context.postData as {date?: unknown} | undefined
  return typeof data?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.date)
    ? data.date
    : utcDate()
}

/** Test build: ?day=k plays the puzzle k days after the post's own (0 ≤ k < TEST_DAYS). */
function testDay(url = ''): number {
  const raw = new URL(url, 'http://x').searchParams.get('day')
  if (raw === null) return 0
  const day = Number(raw)
  if (!TEST_DAYS || !Number.isInteger(day) || day < 0 || day >= TEST_DAYS)
    throw new GameError('That puzzle is not available here.')
  return day
}

async function withTest(
  state: GameState,
  day: number,
  reqMsg: IncomingMessage,
): Promise<GameState> {
  const p = player(reqMsg)
  state = {...state, guest: !p.userId}
  if (!TEST_DAYS) return state
  const key = p.key
  const base = postDate()
  const days: TestInfo['days'] = []
  for (let k = 0; k < TEST_DAYS; k++) {
    const play = await db.getPlay(addDays(base, k), key)
    days.push({
      day: k,
      status: !play ? 'new' : play.done ? 'done' : 'playing',
      solvedOn: play?.solvedOn ?? null,
    })
  }
  return {...state, test: {day, days}}
}

/** Logged-in user, else Reddit's logged-out id, else an id the game page made up (guests may play, but get no streak). */
function player(reqMsg: IncomingMessage): Player {
  const userId = context.userId
  const guest = reqMsg.headers['x-guest-id']
  const key =
    userId ??
    (context.loid
      ? `loid:${context.loid}`
      : typeof guest === 'string' && /^[a-z0-9]{8,40}$/i.test(guest)
        ? `guest:${guest}`
        : undefined)
  if (!key)
    throw new GameError('Could not tell who is playing. Reload the post.', 401)
  return {key, userId, name: userId ? context.username : undefined}
}

async function teaser(
  reqMsg: IncomingMessage,
): Promise<TeaserRsp & PartialJsonValue> {
  const date = postDate()
  const userId = context.userId
  const key = (() => {
    try {
      return player(reqMsg).key
    } catch {
      return undefined
    }
  })()
  const play = key ? await db.getPlay(date, key) : undefined
  return {
    date,
    number: puzzleNumber(date),
    today: date === utcDate(),
    photo: puzzleFor(date).photos[0]!.src,
    ...(await db.getCounts(date)),
    status: !play ? 'new' : play.done ? 'done' : 'playing',
    solvedOn: play?.solvedOn ?? null,
    tries: play?.guesses.length ?? 0,
    streak: (await currentStreak(userId))?.current ?? 0,
    testDays: TEST_DAYS,
  }
}

async function submitDailyPost(
  date: string,
): Promise<{id: string; url: string}> {
  const number = puzzleNumber(date)
  const postData: PuzzlePostData = {date, number}
  const post = await reddit.submitCustomPost({
    title: `Today's Town #${number} – which city is this?`,
    postData,
    textFallback: {
      text: `Today's Town #${number}: guess the city from up to five photos. Open this post in the Reddit app or on reddit.com to play.`,
    },
  })
  await db.setPosted(date, post.id)
  await pinThread(post.id)
  return {id: post.id, url: post.url}
}

/** The app's pinned prompt comment; a failure here never stops the daily post. */
async function pinThread(postId: `t3_${string}`): Promise<void> {
  try {
    await db.setThread(postId, await createThread(postId))
  } catch (err) {
    console.error(`prompt comment failed: ${err}`)
  }
}

/**
 * Mod menu: a post that always shows the current day's puzzle (stores no date), e.g. to pin in
 * the subreddit. Daily posts keep their own day.
 */
async function menuCurrentPost(): Promise<UiResponse> {
  const postData: PuzzlePostData = {current: true}
  const post = await reddit.submitCustomPost({
    title: "Today's Town – a new city every day",
    postData,
    textFallback: {
      text: "Today's Town: guess the city from up to five photos, a new one every day. Open this post in the Reddit app or on reddit.com to play.",
    },
  })
  await pinThread(post.id)
  return {
    showToast: {
      text: 'Posted. It always shows the current puzzle.',
      appearance: 'success',
    },
    navigateTo: post.url,
  }
}

/** Mod menu: post today's puzzle now (also if the scheduler already did). */
async function menuNewPost(): Promise<UiResponse> {
  const post = await submitDailyPost(utcDate())
  return {
    showToast: {text: "Today's puzzle is posted.", appearance: 'success'},
    navigateTo: post.url,
  }
}

async function appInstall(): Promise<TriggerResponse> {
  const date = utcDate()
  if (!(await db.getPosted(date))) await submitDailyPost(date)
  return {}
}

/** Scheduler, at 5 past every hour: posts the day's puzzle if it isn't posted yet (a missed run is caught up). */
async function cronDailyPost(): Promise<PartialJsonValue> {
  const date = utcDate()
  if (await db.getPosted(date)) return {skipped: true}
  const post = await submitDailyPost(date)
  return {posted: post.id}
}

async function readJson<T>(reqMsg: IncomingMessage): Promise<T | undefined> {
  const chunks: Uint8Array[] = []
  reqMsg.on('data', chunk => chunks.push(chunk))
  await once(reqMsg, 'end')
  try {
    return JSON.parse(`${Buffer.concat(chunks)}`) as T
  } catch {
    return undefined
  }
}

function writeJson<T extends PartialJsonValue>(
  status: number,
  json: Readonly<T>,
  rsp: ServerResponse,
): void {
  const body = JSON.stringify(json)
  rsp.writeHead(status, {
    'Content-Length': Buffer.byteLength(body),
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  })
  rsp.end(body)
}
