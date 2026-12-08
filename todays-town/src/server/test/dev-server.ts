// Local dev server: the real game server with in-memory Redis, plus the built client files.
//   npm run build && node src/server/test/dev-server.ts   →  http://localhost:5180/game.html
// Play as someone else or on another day: /dev/as?user=bob&date=2026-12-06 (sets cookies).
// Nothing here ships with the app.
import fs from 'node:fs'
import {createServer} from 'node:http'
import path from 'node:path'
import {type Context, reddit, runWithContext} from '@devvit/web/server'
import {onReq} from '../server.ts'
import {useMemoryRedis} from './memory-redis.ts'

const PORT = Number(process.env.PORT ?? 5180)
const PUBLIC = path.resolve(import.meta.dirname, '../../../public')
const TYPES: {[ext: string]: string} = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.map': 'application/json',
  '.json': 'application/json',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
}

useMemoryRedis()
// No Reddit here: flair changes and comments are printed instead.
const r = reddit as unknown as Record<string, unknown>
r.setUserFlair = async (o: {username: string; text?: string}) =>
  console.log(`[flair] u/${o.username}: ${o.text}`)
r.removeUserFlair = async (_sub: string, username: string) =>
  console.log(`[flair] u/${username}: removed`)
let postNo = 0
r.submitCustomPost = async (o: {title: string}) => {
  const id = `t3_devpost${++postNo}`
  console.log(`[post ${id}] ${o.title}`)
  return {
    id,
    url: `https://www.reddit.com/r/todays_town_dev/comments/${id.slice(3)}/`,
  }
}
let commentNo = 0
r.submitComment = async (o: {id: string; text: string; runAs?: string}) => {
  const id = `t1_dev${++commentNo}`
  console.log(`[comment ${id} on ${o.id} as ${o.runAs}]
${o.text}
`)
  return {id, distinguish: async () => console.log(`[comment ${id}] pinned`)}
}

function cookies(header = ''): {[k: string]: string} {
  return Object.fromEntries(
    header
      .split(';')
      .map(c => c.trim().split('='))
      .filter(([k]) => k)
      .map(([k, v]) => [k, decodeURIComponent(v ?? '')]),
  )
}

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`)
  if (url.pathname === '/dev/as') {
    const set = ['user', 'date'].map(
      k =>
        `dev${k}=${encodeURIComponent(url.searchParams.get(k) ?? '')}; Path=/`,
    )
    res.writeHead(302, {'Set-Cookie': set, Location: '/game.html'})
    return res.end()
  }
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/internal/')
  ) {
    const c = cookies(req.headers.cookie)
    const user = c.devuser || 'dev'
    const ctx = {
      appName: 'todays-town',
      appSlug: 'todays-town',
      subredditName: 'todays_town_dev',
      postId: 't3_dev',
      userId: `t2_${user}`,
      username: user,
      postData: c.devdate ? {date: c.devdate, number: 0} : undefined,
    } as unknown as Context
    return runWithContext(ctx, () => onReq(req, res))
  }
  const file = path.join(
    PUBLIC,
    path.normalize(url.pathname === '/' ? '/game.html' : url.pathname),
  )
  if (
    !file.startsWith(PUBLIC) ||
    !fs.existsSync(file) ||
    fs.statSync(file).isDirectory()
  ) {
    res.writeHead(404)
    return res.end('not found')
  }
  res.writeHead(200, {
    'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream',
    'Cache-Control': 'no-store',
  })
  fs.createReadStream(file).pipe(res)
}).listen(PORT, () =>
  console.log(`dev server: http://localhost:${PORT}/game.html`),
)
