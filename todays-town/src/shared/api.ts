// Request/response shapes shared by the client and the server.
// Rule: nothing in a response may reveal the answer before the game is over
// (no city, no country, no photo credits – credit links point at the photo's location).

/** Generic error detail for all responses. */
export type ErrorRsp = {error: string; status: number}

export const MAX_TRIES = 5

/**
 * What a daily post stores: which day's puzzle it shows (old posts stay playable).
 * The always-current post stores no date and shows whatever puzzle is today's.
 */
export type PuzzlePostData = {date: string; number: number} | {current: true}

export type GuessView = {
  id: string
  /** City name as shown; a district that solves its city reads "Manhattan (New York City)". */
  name: string
  country: string
  correct: boolean
  /** Wrong city in the right country (yellow). */
  sameCountry: boolean
}

export type PhotoCredit = {
  author: string
  license: string
  url: string
  source: string
}

/** One photo's "Where everyone guessed": the most common guesses while it was the newest photo. */
export type PhotoGuesses = {
  n: number
  total: number
  top: {
    name: string
    country: string
    count: number
    share: number
    correct: boolean
  }[]
}

export type GameResult = {
  answer: {name: string; country: string}
  credits: PhotoCredit[]
  guessed: PhotoGuesses[]
  stats: {players: number; solved: number; byPhoto: number[]}
  /** Only for the post of the current UTC day and a logged-in player. */
  streak: {current: number; best: number} | null
  /** Logged-in players only: the streak flair as it would read now, and whether it's on. */
  flair: {on: boolean; text: string} | null
  /** Logged-in players only: whether they posted their result, and the comment as it would read. */
  comment: {posted: boolean; preview: string} | null
}

export type GameState = {
  date: string
  number: number
  /** True if this post's puzzle is today's (UTC) – only then does it count for the streak. */
  today: boolean
  maxTries: number
  /** Photo URLs released so far (photo n after n-1 wrong guesses; all 5 once the game is over). */
  photos: string[]
  revealed: number
  guesses: GuessView[]
  done: boolean
  solvedOn: number | null
  /** The country hint is offered (bulb) but its text only arrives after POST hint. */
  hintAvailable: boolean
  countryHint: string | null
  players: number
  /** How many of them found the city. */
  solved: number
  /** Not logged in: can play, but no streak. */
  guest: boolean
  result: GameResult | null
  /** On an older post: today's daily post (t3_ id), so the player can go there. */
  todayPost: string | null
  /** Test build only: the other puzzles this post offers (?day=0…days-1). */
  test: TestInfo | null
}

export type TestInfo = {
  day: number
  days: {
    day: number
    status: 'new' | 'playing' | 'done'
    solvedOn: number | null
  }[]
}

export type GuessReq = {cityId: string}

export type FlairReq = {on: boolean}

/** Post the result as a comment; with a message it goes in the main thread. */
export type ShareReq = {message: string}

/** For the inline feed card. */
export type TeaserRsp = {
  date: string
  number: number
  today: boolean
  photo: string
  players: number
  solved: number
  status: 'new' | 'playing' | 'done'
  solvedOn: number | null
  tries: number
  streak: number
  /** Test build: how many puzzles this post offers (0 = live). */
  testDays: number
}

export type Endpoint = (typeof Endpoint)[keyof typeof Endpoint]
export const Endpoint = {
  State: 'api/state',
  Teaser: 'api/teaser',
  Guess: 'api/guess',
  Hint: 'api/hint',
  Flair: 'api/flair',
  Share: 'api/share',
  OnAppInstall: 'internal/on/app/install',
  OnMenuNewPost: 'internal/on/menu/new-post',
  OnMenuCurrentPost: 'internal/on/menu/current-post',
  OnCronDailyPost: 'internal/cron/daily-post',
} as const

export const EndpointMethod = {
  [Endpoint.State]: 'GET',
  [Endpoint.Teaser]: 'GET',
  [Endpoint.Guess]: 'POST',
  [Endpoint.Hint]: 'POST',
  [Endpoint.Flair]: 'POST',
  [Endpoint.Share]: 'POST',
  [Endpoint.OnAppInstall]: 'POST',
  [Endpoint.OnMenuNewPost]: 'POST',
  [Endpoint.OnMenuCurrentPost]: 'POST',
  [Endpoint.OnCronDailyPost]: 'POST',
} as const satisfies {[endpoint: string]: 'GET' | 'POST'}
