// The inline feed card: today's first photo, the postcard number, how many found it,
// the player's own progress, and the button that opens the game.
import {requestExpandedMode} from '@devvit/web/client'
import {Endpoint, type TeaserRsp} from '../shared/api.ts'
import {$, api, esc, foundBy, shortDate} from './ui.ts'

const btn = $<HTMLButtonElement>('#start-btn')!
const open = (ev: MouseEvent) => requestExpandedMode(ev, 'game')
btn.addEventListener('click', open)
$('#photo')!.addEventListener('click', open)

async function load(): Promise<void> {
  const r = await api<TeaserRsp>(Endpoint.Teaser)
  if (!r.ok) return
  const t = r.data
  $<HTMLImageElement>('#img')!.src = t.photo
  $('#no')!.textContent = t.testDays
    ? 'test build'
    : `no. ${t.number} · ${shortDate(t.date)}`
  // Line 1: the hook, or how the player did. Line 2: how everyone did.
  const hook =
    t.status === 'done'
      ? t.solvedOn
        ? `You got it on photo ${t.solvedOn}`
        : 'This one got away'
      : t.status === 'playing'
        ? `${5 - t.tries} ${5 - t.tries === 1 ? 'guess' : 'guesses'} left – keep going`
        : 'Five photos. Guess the city.'
  const found = foundBy(t.solved, t.players)
  const bits = [found.charAt(0).toUpperCase() + found.slice(1)]
  if (t.streak > 1) bits.push(`${t.streak}-day streak`)
  $('#meta')!.innerHTML =
    `<span class="hook">${esc(hook)}</span>${esc(bits.join(' · '))}`
  btn.textContent =
    t.status === 'done'
      ? 'Results'
      : t.status === 'playing'
        ? `Continue ${t.tries}/5`
        : 'Play'
  btn.classList.toggle('done', t.status === 'done')
}

void load()
