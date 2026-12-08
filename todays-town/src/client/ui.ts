// Small helpers shared by the game and the feed card.

// Line icons (24×24, stroke = currentColor), drawn for this game. No icon font, no CDN.
const ICONS = {
  bulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.3 1.1 2.1V16h5v-.1c0-.8.4-1.5 1.1-2.1A6 6 0 0 0 12 3z"/><path d="M12 7.5a3 3 0 0 1 3 3"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  flame:
    '<path d="M12 3c.8 3.4 5.5 5.6 5.5 10.5a5.5 5.5 0 0 1-11 0c0-2.4 1.1-4 2.6-5.3.2 1.8 1.1 3 2.3 3.5C10.8 9 11 5.8 12 3z"/>',
  tag: '<path d="M3.5 12.2V4.5a1 1 0 0 1 1-1h7.7l8.3 8.3a1.4 1.4 0 0 1 0 2l-6.3 6.3a1.4 1.4 0 0 1-2 0z"/><circle cx="8" cy="8" r="1.4"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5"/><path d="M12 7.6v.1"/>',
  reply:
    '<path d="M10 8 5 12.5l5 4.5"/><path d="M5.5 12.5H14a5 5 0 0 1 5 5V19"/>',
  arrow: '<path d="M5 12h13M13 7l5 5-5 5"/>',
  retry: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M19.5 4.5v4h-4"/>',
} as const

export type IconName = keyof typeof ICONS

export const icon = (name: IconName, cls = 'icon'): string =>
  `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`

export const esc = (s: unknown): string =>
  String(s ?? '').replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`)

export const $ = <T extends Element = HTMLElement>(
  sel: string,
  root: ParentNode = document,
): T | null => root.querySelector<T>(sel)

/** "5h 12m" until the next puzzle (00:00 UTC). */
export function untilNextPuzzle(now = Date.now()): string {
  const next = new Date(now)
  next.setUTCHours(24, 0, 0, 0)
  const mins = Math.max(1, Math.ceil((next.getTime() - now) / 60_000))
  const h = Math.floor(mins / 60)
  return h ? `${h}h ${String(mins % 60).padStart(2, '0')}m` : `${mins}m`
}

/** "9 Dec" for a puzzle date (UTC, YYYY-MM-DD). */
export const shortDate = (date: string): string =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  })

/** Link to a post of this subreddit by its t3_ id. */
export const postUrl = (sub: string, postId: string): string =>
  `https://www.reddit.com/r/${sub}/comments/${postId.replace(/^t3_/, '')}/`

/** 999 · 1.2k · 12k – short enough for the header line on a small phone. */
const count = (n: number): string =>
  n < 1000
    ? String(n)
    : `${(n / 1000).toFixed(n < 9950 ? 1 : 0).replace(/\.0$/, '')}k`

/** "found by 2 of 3" – how many of today's players found the city; before anyone plays, an invite. */
export const foundBy = (solved: number, players: number): string =>
  players
    ? `found by ${count(solved)} of ${count(players)}`
    : 'be the first to play'

export const plural = (n: number, one: string, many = `${one}s`): string =>
  `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

/** Made-up id for players who are not logged in; kept on the device if the webview allows it. */
let guestId = ''
function guestHeader(): string {
  if (guestId) return guestId
  const fresh = () =>
    Array.from(crypto.getRandomValues(new Uint8Array(12)), b =>
      (b % 36).toString(36),
    ).join('')
  try {
    guestId = localStorage.getItem('tt-guest') ?? ''
    if (!/^[a-z0-9]{8,40}$/.test(guestId)) {
      guestId = fresh()
      localStorage.setItem('tt-guest', guestId)
    }
  } catch {
    guestId ||= fresh()
  }
  return guestId
}

export async function api<T>(
  endpoint: string,
  body?: unknown,
): Promise<{ok: true; data: T} | {ok: false; status: number; error: string}> {
  let rsp: Response
  try {
    rsp = await fetch(endpoint, {
      headers: {
        Accept: 'application/json',
        'X-Guest-Id': guestHeader(),
        ...(body === undefined ? {} : {'Content-Type': 'application/json'}),
      },
      ...(body === undefined
        ? {}
        : {method: 'POST', body: JSON.stringify(body)}),
    })
  } catch {
    return {
      ok: false,
      status: 0,
      error: "Couldn't reach the server. Check your connection and try again.",
    }
  }
  const json = (await rsp.json().catch(() => ({}))) as {error?: string}
  if (!rsp.ok)
    return {
      ok: false,
      status: rsp.status,
      error: json.error ?? `Error ${rsp.status}`,
    }
  return {ok: true, data: json as T}
}
