// In-memory stand-in for the few Redis commands the game uses (tests and the local dev server).
import {redis} from '@devvit/web/server'

type R = typeof redis

export function useMemoryRedis(): {
  clear(): void
  dump(): Map<string, unknown>
  ttls(): Map<string, number>
} {
  const strings = new Map<string, string>()
  const hashes = new Map<string, Map<string, string>>()
  const zsets = new Map<string, Map<string, number>>()
  const hash = (k: string) => hashes.get(k) ?? hashes.set(k, new Map()).get(k)!
  const zset = (k: string) => zsets.get(k) ?? zsets.set(k, new Map()).get(k)!

  const r = redis as unknown as Record<string, unknown>
  r.get = (async k => strings.get(k)) satisfies R['get']
  r.set = (async (k, v) => {
    strings.set(k, v)
    return 'OK'
  }) satisfies R['set']
  r.hGet = (async (k, f) => hashes.get(k)?.get(f)) satisfies R['hGet']
  r.hGetAll = (async k =>
    Object.fromEntries(hashes.get(k) ?? [])) satisfies R['hGetAll']
  r.hSet = (async (k, fv) => {
    for (const [f, v] of Object.entries(fv)) hash(k).set(f, v)
    return Object.keys(fv).length
  }) satisfies R['hSet']
  r.hIncrBy = (async (k, f, n) => {
    const v = Number(hash(k).get(f) ?? 0) + n
    hash(k).set(f, `${v}`)
    return v
  }) satisfies R['hIncrBy']
  r.zIncrBy = (async (k, m, n) => {
    const v = (zset(k).get(m) ?? 0) + n
    zset(k).set(m, v)
    return v
  }) satisfies R['zIncrBy']
  r.del = (async (...keys) => {
    for (const k of keys) {
      strings.delete(k)
      hashes.delete(k)
      zsets.delete(k)
    }
  }) satisfies R['del']
  // Expiry is not simulated; the keys a test sets with a TTL are recorded instead.
  const ttls = new Map<string, number>()
  r.expire = (async (k, seconds) => {
    ttls.set(k, seconds)
  }) satisfies R['expire']
  r.zRange = (async (k, start, stop, opts) => {
    let rows = [...(zsets.get(k) ?? [])]
      .map(([member, score]) => ({member, score}))
      .sort((a, b) => a.score - b.score || a.member.localeCompare(b.member))
    if (opts?.reverse) rows.reverse()
    const s = Number(start)
    const e = Number(stop)
    rows = rows.slice(s, e < 0 ? rows.length + e + 1 : e + 1)
    return rows
  }) satisfies R['zRange']

  return {
    clear() {
      ttls.clear()
      strings.clear()
      hashes.clear()
      zsets.clear()
    },
    dump: () => new Map<string, unknown>([...strings, ...hashes, ...zsets]),
    ttls: () => new Map(ttls),
  }
}
