// Autocomplete over every guessable city (cities.json: 2,094 cities, most famous first).
// Diacritic-insensitive, matches aliases (Wien → Vienna), and a typed country lists its cities.
import cityData from '../shared/cities.json' with {type: 'json'}

export type CityEntry = {
  id: string
  n: string
  c: string
  a: string[]
  f: number
  p?: string
}
export type Suggestion = {
  c: CityEntry
  score: number
  via: string | null
  inCountry?: boolean
  rank: number
}

type RawCity = {
  id: string
  name: string
  country: string
  aliases?: string[]
  fame: number
  partOf?: string
}

export const CITIES: CityEntry[] = (cityData as RawCity[]).map(c => ({
  id: c.id,
  n: c.name,
  c: c.country,
  a: c.aliases ?? [],
  f: c.fame,
  ...(c.partOf ? {p: c.partOf} : {}),
}))
export const NAME_BY_ID = new Map(CITIES.map(c => [c.id, c.n]))

// Everyday names for countries whose official English name differs.
const COUNTRY_ALIASES: {[country: string]: string[]} = {
  'United States': ['USA', 'US', 'America', 'United States of America'],
  'United Kingdom': [
    'UK',
    'Britain',
    'Great Britain',
    'England',
    'Scotland',
    'Wales',
    'Northern Ireland',
  ],
  Netherlands: ['Holland'],
  "People's Republic of China": ['China', 'PRC'],
  'Czech Republic': ['Czechia'],
  'South Korea': ['Korea'],
  'United Arab Emirates': ['UAE', 'Emirates'],
  Turkey: ['Türkiye'],
  Germany: ['Deutschland'],
  Spain: ['España'],
  Italy: ['Italia'],
  Japan: ['Nippon'],
}

export const norm = (s: string): string =>
  s
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

const idx = CITIES.map((c, i) => ({i, keys: [c.n, ...c.a].map(norm)}))
const countryIdx = (() => {
  const byCountry = new Map<string, number[]>()
  CITIES.forEach((c, i) => {
    if (!c.c) return
    if (!byCountry.has(c.c)) byCountry.set(c.c, [])
    byCountry.get(c.c)!.push(i)
  })
  return [...byCountry].map(([name, members]) => ({
    name,
    members,
    keys: [name, ...(COUNTRY_ALIASES[name] ?? [])].map(norm),
  }))
})()

export function search(q: string): Suggestion[] {
  const n = norm(q)
  if (!n) return []
  const out: Suggestion[] = []
  for (const e of idx) {
    let score = -1
    let via: string | null = null
    e.keys.forEach((k, j) => {
      let s = -1
      // A main name counts a bit more than an alias; fame is added so "wi" → Vienna (Wien)
      // beats Windhoek, but "sao p" → São Paulo beats São Petersburgo.
      if (k === n) s = 4
      else if (k.startsWith(n)) s = 3
      else if (k.split(' ').some(w => w.startsWith(n))) s = 1
      // Short inputs favour main names ("por" → Porto, not Sydney via "Port Jackson");
      // from 4 letters on an alias counts almost fully ("wien" → Vienna).
      if (s > 0 && j > 0) s -= n.length <= 3 ? 0.8 : 0.3
      if (s > score) {
        score = s
        via = j === 0 ? null : (CITIES[e.i]!.a[j - 1] ?? null)
      }
    })
    if (score > 0)
      out.push({
        c: CITIES[e.i]!,
        score: score + CITIES[e.i]!.f * 0.004,
        via,
        rank: e.i,
      })
  }
  // Country search: "portugal", "usa", "holl" → that country's cities, most famous first.
  // Ranked just below a city whose own name starts with the text, so "por" still shows Porto.
  if (n.length >= 2) {
    const seen = new Map(out.map(o => [o.rank, o]))
    for (const ct of countryIdx) {
      let s = -1
      for (const k of ct.keys) {
        if (k === n) s = Math.max(s, 3.6)
        else if (k.startsWith(n) && n.length >= 3) s = Math.max(s, 2.9)
        else if (n.length >= 4 && k.split(' ').some(w => w.startsWith(n)))
          s = Math.max(s, 2.5)
      }
      if (s < 0) continue
      for (const i of ct.members) {
        const score = s + CITIES[i]!.f * 0.004
        const prev = seen.get(i)
        // Already matched by name (London via its alias "London UK"): keep the better score.
        if (prev) {
          if (score > prev.score)
            Object.assign(prev, {score, via: null, inCountry: true})
          continue
        }
        const entry: Suggestion = {
          c: CITIES[i]!,
          score,
          via: null,
          inCountry: true,
          rank: i,
        }
        seen.set(i, entry)
        out.push(entry)
      }
    }
  }
  // City names: the best 8. A country: all of its cities (the list scrolls).
  out.sort((a, b) => b.score - a.score || a.rank - b.rank)
  return out.some(o => o.inCountry) ? out : out.slice(0, 8)
}
