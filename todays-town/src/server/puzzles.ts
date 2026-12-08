// Server-only puzzle data: which city is on which day, the photos, credits and country
// hints. None of this goes to the client before the game is over.
import cityList from '../shared/cities.json' with {type: 'json'}
import factsFile from './country-facts.json' with {type: 'json'}
import puzzleFile from './data/puzzles.json' with {type: 'json'}

export type City = {
  id: string
  name: string
  country: string
  partOf?: string
}

export type Puzzle = {
  key: string
  answer: {id: string; name: string; country: string}
  photos: {
    src: string
    credit: {author: string; license: string; url: string; source: string}
  }[]
}

type PuzzleFile = {start: string; puzzles: Puzzle[]}

const file = puzzleFile as unknown as PuzzleFile
/** Day 1 of the game (UTC). The puzzles run in file order from here and then wrap around. */
export const START = file.start
export const PUZZLES: readonly Puzzle[] = file.puzzles

export const CITIES = new Map<string, City>(
  (cityList as City[]).map(c => [c.id, c]),
)
const FACTS = (factsFile as {facts: {[country: string]: string[]}}).facts

const DAY_MS = 86_400_000

/** Today's date in UTC as YYYY-MM-DD (the daily rollover is 00:00 UTC). */
export function utcDate(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10)
}

export function addDays(date: string, days: number): string {
  return utcDate(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS)
}

/** Puzzle number for a date: START is no. 1. */
export function puzzleNumber(date: string): number {
  return (
    Math.round(
      (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${START}T00:00:00Z`)) /
        DAY_MS,
    ) + 1
  )
}

function indexFor(date: string): number {
  const n = PUZZLES.length
  if (!n)
    throw Error('no puzzles exported – run tools/photo-pipeline/export.mjs')
  return (((puzzleNumber(date) - 1) % n) + n) % n
}

export function puzzleFor(date: string): Puzzle {
  return PUZZLES[indexFor(date)]!
}

/**
 * The country hint for a date. A country has several facts so they can't be memorised:
 * the k-th puzzle from a country (counting along the schedule) gets fact k mod count,
 * the same for everyone on that day.
 */
export function countryHintFor(date: string): string | null {
  const number = puzzleNumber(date)
  const country = puzzleFor(date).answer.country
  const list = FACTS[country]
  if (!list?.length) return null
  let k = 0
  for (let day = Math.min(1, number); day < number; day++) {
    if (puzzleFor(addDays(START, day - 1)).answer.country === country) k++
  }
  return list[k % list.length] ?? null
}

/** Does this guess solve the puzzle? A district counts for its city (Manhattan → New York City). */
export function solves(guess: City, puzzle: Puzzle): boolean {
  return guess.id === puzzle.answer.id || guess.partOf === puzzle.answer.id
}
