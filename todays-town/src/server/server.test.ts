import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import type {AddressInfo, Server} from 'node:net'
import {after, before, beforeEach, test} from 'node:test'
import {type Context, reddit, runWithContext} from '@devvit/web/server'
import {Endpoint, type ErrorRsp, type GameState} from '../shared/api.ts'
import {TEST_DAYS} from './config.ts'
import {addDays, CITIES, countryHintFor, puzzleFor, utcDate} from './puzzles.ts'
import {onReq} from './server.ts'
import {useMemoryRedis} from './test/memory-redis.ts'

let server: Server
let serverURL: string
let user = 'alice'
const mem = useMemoryRedis()
// Reddit API stand-ins: record flair changes and comments instead of calling Reddit.
const flairs: {username: string; text?: string}[] = []
const comments: {id: string; text: string; runAs?: string; pinned?: boolean}[] =
  []
const r = reddit as unknown as Record<string, unknown>
r.submitComment = async (o: {id: string; text: string; runAs?: string}) => {
  const c = {...o, pinned: false}
  comments.push(c)
  return {
    id: `t1_c${comments.length}`,
    distinguish: async () => {
      c.pinned = true
    },
  }
}
r.setUserFlair = async (o: {username: string; text?: string}) => {
  flairs.push(o)
}
r.removeUserFlair = async (_sub: string, username: string) => {
  flairs.push({username})
}
const today = utcDate()
const puzzle = puzzleFor(today)
const cities = [...CITIES.values()]
const elsewhere = cities.filter(
  c => c.country !== puzzle.answer.country && !c.partOf,
)
const sameCountry = cities.find(
  c =>
    c.country === puzzle.answer.country &&
    c.id !== puzzle.answer.id &&
    c.partOf !== puzzle.answer.id,
)

before(async () => {
  server = createServer(async (req, rsp) => {
    await runWithContext(
      {
        appName: 'todays-town',
        postId: 't3_123',
        userId: `t2_${user}`,
        username: user,
        subredditName: 'todays_town_dev',
      } as unknown as Context,
      () => onReq(req, rsp),
    )
  })
  await new Promise<void>(resolve =>
    server.listen(0, '127.0.0.1', () => resolve()),
  )
  serverURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

after(
  () =>
    new Promise<void>((resolve, reject) =>
      server.close(err => (err ? reject(err) : resolve())),
    ),
)

beforeEach(() => {
  mem.clear()
  flairs.length = 0
  comments.length = 0
  user = 'alice'
})

async function call<T>(
  endpoint: string,
  body?: unknown,
): Promise<{status: number; json: T}> {
  const rsp = await fetch(
    `${serverURL}/${endpoint}`,
    body === undefined ? {} : {method: 'POST', body: JSON.stringify(body)},
  )
  return {status: rsp.status, json: (await rsp.json()) as T}
}
const state = () => call<GameState>(Endpoint.State)
const guess = (cityId: string, day = 0) =>
  call<GameState & ErrorRsp>(`${Endpoint.Guess}${day ? `?day=${day}` : ''}`, {
    cityId,
  })

test('a new game shows photo 1 and nothing about the answer', async () => {
  const {status, json} = await state()
  assert.equal(status, 200)
  assert.equal(json.photos.length, 1)
  assert.equal(json.result, null)
  const text = JSON.stringify(json)
  assert.ok(!text.includes(puzzle.answer.name), 'answer name leaked')
  assert.ok(!text.includes(puzzle.answer.country), 'answer country leaked')
  assert.ok(!text.includes(puzzle.photos[1]!.src), 'photo 2 leaked')
})

test('a wrong guess releases the next photo; right country is flagged', async () => {
  let {json} = await guess(elsewhere[0]!.id)
  assert.equal(json.revealed, 2)
  assert.equal(json.photos.length, 2)
  assert.equal(json.guesses[0]!.sameCountry, false)
  if (sameCountry) {
    json = (await guess(sameCountry.id)).json
    assert.equal(json.guesses[1]!.sameCountry, true)
  }
})

test('the same city twice and unknown cities are refused', async () => {
  await guess(elsewhere[0]!.id)
  assert.equal((await guess(elsewhere[0]!.id)).status, 400)
  assert.equal((await guess('Qnope')).status, 400)
})

test('the country hint is offered after 3 misses abroad, and only sent once asked for', async () => {
  for (const c of elsewhere.slice(0, 2)) await guess(c.id)
  assert.equal((await call(Endpoint.Hint, {})).status, 400)
  const {json} = await guess(elsewhere[2]!.id)
  assert.equal(json.hintAvailable, !!countryHintFor(today))
  assert.equal(json.countryHint, null)
  if (json.hintAvailable) {
    const revealed = (await call<GameState>(Endpoint.Hint, {})).json
    assert.equal(revealed.countryHint, countryHintFor(today))
    assert.equal((await state()).json.countryHint, countryHintFor(today))
  }
})

test('solving ends the game with the answer, credits and stats', async () => {
  await guess(elsewhere[0]!.id)
  const {json} = await guess(puzzle.answer.id)
  assert.equal(json.done, true)
  assert.equal(json.solvedOn, 2)
  assert.equal(json.photos.length, 5)
  assert.equal(json.result?.answer.name, puzzle.answer.name)
  assert.equal(json.result?.credits.length, 5)
  assert.deepEqual(json.result?.stats, {
    players: 1,
    solved: 1,
    byPhoto: [0, 1, 0, 0, 0],
  })
  assert.deepEqual(json.result?.streak, {current: 1, best: 1})
  assert.equal(json.result?.guessed[0]?.top[0]?.share, 1)
  assert.equal((await guess(elsewhere[1]!.id)).status, 400)
})

test('five misses end the game; the streak resets', async () => {
  let json: GameState | undefined
  for (const c of elsewhere.slice(0, 5)) json = (await guess(c.id)).json
  assert.equal(json?.done, true)
  assert.equal(json?.solvedOn, null)
  assert.equal(json?.result?.answer.name, puzzle.answer.name)
  assert.deepEqual(json?.result?.streak, {current: 0, best: 0})
})

test('"Where everyone guessed" counts every player', async () => {
  await guess(elsewhere[0]!.id)
  user = 'bob'
  await guess(elsewhere[0]!.id)
  await guess(puzzle.answer.id)
  user = 'carol'
  const {json} = await guess(puzzle.answer.id)
  const photo1 = json.result?.guessed[0]
  assert.equal(photo1?.total, 3)
  assert.equal(photo1?.top[0]?.name, elsewhere[0]!.name)
  assert.equal(Math.round((photo1?.top[0]?.share ?? 0) * 100), 67)
  assert.equal(json.result?.stats.players, 3)
})

test('404', async () => {
  const {status} = await call<ErrorRsp>('nope')
  assert.equal(status, 404)
})

test('test build: a post offers TEST_DAYS puzzles via ?day=', {
  skip: !TEST_DAYS,
}, async () => {
  const next = puzzleFor(addDays(today, 1))
  const {json} = await guess(next.answer.id, 1)
  assert.equal(json.done, true)
  assert.equal(json.result?.answer.name, next.answer.name)
  assert.equal(json.test?.day, 1)
  assert.equal(json.test?.days.length, TEST_DAYS)
  assert.deepEqual(
    json.test?.days.map(d => d.status),
    ['new', 'done', ...Array(TEST_DAYS - 2).fill('new')],
  )
  // Day 0 is untouched by playing day 1.
  assert.equal((await state()).json.guesses.length, 0)
  assert.equal((await call(`${Endpoint.State}?day=${TEST_DAYS}`)).status, 400)
})

test('streak flair is opt-in and follows the streak', async () => {
  assert.equal((await call<GameState>(Endpoint.Flair, {on: true})).status, 200)
  assert.deepEqual(flairs.at(-1), {
    subredditName: 'todays_town_dev',
    username: 'alice',
    text: "Today's Town player",
    backgroundColor: '#2f5d62',
    textColor: 'light',
  })
  const {json} = await guess(puzzle.answer.id)
  assert.deepEqual(json.result?.flair, {
    on: true,
    text: "Today's Town · 1-day streak",
  })
  assert.equal(flairs.at(-1)?.text, "Today's Town · 1-day streak")
  await call(Endpoint.Flair, {on: false})
  assert.deepEqual(flairs.at(-1), {username: 'alice'})
  assert.equal((await state()).json.result?.flair?.on, false)
  assert.equal((await call(Endpoint.Flair, {})).status, 400)
})

test("a result comment is the player's choice, posted as them under one pinned comment", async () => {
  assert.equal((await call(Endpoint.Share, {message: ''})).status, 400)
  await guess(elsewhere[0]!.id)
  const {json: done} = await guess(puzzle.answer.id)
  assert.equal(comments.length, 0, 'nothing is posted without a tap')
  assert.equal(done.result?.comment?.posted, false)
  assert.match(done.result?.comment?.preview ?? '', /solved on photo 2 of 5/)
  const {status, json} = await call<GameState>(Endpoint.Share, {message: ''})
  assert.equal(status, 200)
  assert.equal(json.result?.comment?.posted, true)
  // The app's pinned prompt first, then the player's reply under it.
  assert.equal(comments.length, 2)
  assert.deepEqual(
    [comments[0]!.id, comments[0]!.runAs, comments[0]!.pinned],
    ['t3_123', 'APP', true],
  )
  assert.deepEqual([comments[1]!.id, comments[1]!.runAs], ['t1_c1', 'USER'])
  assert.match(comments[1]!.text, /🟥🟩⬜⬜⬜/)
  assert.ok(
    !comments[1]!.text.includes(puzzle.answer.name),
    'answer in comment',
  )
  assert.equal((await call(Endpoint.Share, {message: ''})).status, 400)
  // Someone else adds their own words: that goes in the main thread, the prompt is reused.
  user = 'bob'
  await guess(puzzle.answer.id)
  await call(Endpoint.Share, {message: 'Got it from the trams!'})
  assert.equal(comments.length, 3)
  assert.equal(comments[2]!.id, 't3_123')
  assert.match(comments[2]!.text, /Got it from the trams!$/)
})

test("a player's own data expires after 30 days", async () => {
  await guess(puzzle.answer.id)
  await call(Endpoint.Flair, {on: true})
  const ttls = mem.ttls()
  const ns = TEST_DAYS ? 'test:' : ''
  for (const k of [
    `play:${today}:t2_alice`,
    'streak:t2_alice',
    'flair:t2_alice',
  ])
    assert.equal(ttls.get(ns + k), 30 * 86_400, k)
})
