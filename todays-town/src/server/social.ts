// The Reddit side of a finished game: the result comment and the streak flair. Both happen
// only on an explicit tap by a logged-in player, after they have seen what will be posted
// or shown. Comments follow Reddit's score-comment guidance: posted as the player, and a
// result without the player's own words goes under the app's one pinned comment.
import {context, reddit} from '@devvit/web/server'
import type {GuessView} from '../shared/api.ts'

/** 🟩 the photo it was solved on, 🟨/🟥 wrong guesses (right/wrong country), ⬜ photos not needed. */
export function emojiRow(
  guesses: GuessView[],
  solvedOn: number | null,
): string {
  const wrong = guesses.filter(g => !g.correct)
  return Array.from({length: 5}, (_, i) =>
    i + 1 === solvedOn
      ? '🟩'
      : i < wrong.length
        ? wrong[i]!.sameCountry
          ? '🟨'
          : '🟥'
        : '⬜',
  ).join('')
}

/** The result as a comment. It never names the city: others in the thread may not have played. */
export function shareText(opts: {
  number: number
  guesses: GuessView[]
  solvedOn: number | null
  hint: boolean
  streak: number
  message?: string
}): string {
  const head = opts.solvedOn
    ? `**Today's Town #${opts.number}** – solved on photo ${opts.solvedOn} of 5${opts.hint ? ' (with the country hint)' : ''}`
    : `**Today's Town #${opts.number}** – this one got away`
  const streak = opts.streak > 1 ? ` · ${opts.streak}-day streak` : ''
  const msg = opts.message ? `\n\n${opts.message}` : ''
  return `${head}\n\n${emojiRow(opts.guesses, opts.solvedOn)}${streak}${msg}`
}

export const THREAD_TEXT = `**How did you do?** When you post your result from the game, it lands as a reply to this comment.

Talking about the city? Hide its name like this: \`>!city!<\``

/** The app's prompt comment on a post, pinned to the top. Pinning can fail without breaking anything. */
export async function createThread(postId: `t3_${string}`): Promise<string> {
  const c = await reddit.submitComment({
    id: postId,
    text: THREAD_TEXT,
    runAs: 'APP',
  })
  try {
    await c.distinguish(true)
  } catch (err) {
    console.warn(`could not pin the prompt comment: ${err}`)
  }
  return c.id
}

/** Posts as the player: under the pinned prompt, or at the top level when it carries their own words. */
export async function postResultComment(
  parent: string,
  text: string,
): Promise<string> {
  return (
    await reddit.submitComment({
      id: parent as `t1_${string}`,
      text,
      runAs: 'USER',
    })
  ).id
}

export function flairText(streak: number): string {
  return streak > 0
    ? `Today's Town · ${streak}-day streak`
    : "Today's Town player"
}

export async function setStreakFlair(
  username: string,
  streak: number,
): Promise<void> {
  await reddit.setUserFlair({
    subredditName: context.subredditName,
    username,
    text: flairText(streak),
    backgroundColor: '#2f5d62',
    textColor: 'light',
  })
}

export async function clearStreakFlair(username: string): Promise<void> {
  await reddit.removeUserFlair(context.subredditName, username)
}
