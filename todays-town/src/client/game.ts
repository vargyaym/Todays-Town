// The game (expanded post view). All rules live on the server; this only shows the state
// it gets back: photos released so far, the player's guesses, the hint once asked for, and
// the result card at the end.
import {context, navigateTo, showLoginPrompt} from '@devvit/web/client'
import {Endpoint, type GameState, type GuessView} from '../shared/api.ts'
import {NAME_BY_ID, type Suggestion, search} from './search.ts'
import {
  $,
  api,
  esc,
  foundBy,
  icon,
  plural,
  postUrl,
  shortDate,
  untilNextPuzzle,
} from './ui.ts'

let game: GameState | null = null
let viewing = 1
let sugs: Suggestion[] = []
let hi = 0
let status = ''
let statusKind: '' | 'err' | 'near' = ''
let hintJustOffered = false
let busy = false
/** When the guess field last got focus on a touch screen. */
let typingSince = 0
/** One-off animations for the next render: the photo just released, the stamp just added, the result card. */
let anim: {photo: boolean; stamp: number; result: boolean} = {
  photo: false,
  stamp: -1,
  result: false,
}
/** Result card: the flair question being asked, and the comment composer. */
let flairAsk: '' | 'on' | 'off' = ''
let flairMsg = ''
let composing = false
let draft = ''
let commentMsg = ''
/** Test build: which of the post's test puzzles is open (0 = the post's own day). */
let day = 0
const q = (): string => (day ? `?day=${day}` : '')

const stage = $('#stage')!
const live = $('#live')!
const sub = (): string => context?.subredditName ?? 'todays_town_dev'
const todayUtc = (): string => new Date().toISOString().slice(0, 10)
/** Stamps are pressed on at slightly different angles. */
const TILT = [-3, 2, -1.5, 2.5, -2]

async function load(): Promise<void> {
  const r = await api<GameState>(Endpoint.State + q())
  if (!r.ok) {
    if (r.status === 401) {
      stage.innerHTML = `<div class="empty">Log in to play today's puzzle.<br><br><button class="btn" id="login">Log in</button></div>`
      $('#login')!.onclick = () => showLoginPrompt()
    } else {
      stage.innerHTML = `<div class="empty">${esc(r.error)}<br><br><button class="btn" id="retry">${icon('retry')}Try again</button></div>`
      $('#retry')!.onclick = () => {
        stage.innerHTML = `<div class="empty">Opening today's postcard…</div>`
        void load()
      }
    }
    return
  }
  game = r.data
  viewing = game.done ? (game.solvedOn ?? 5) : game.photos.length
  render()
}

function say(msg: string): void {
  live.textContent = ''
  setTimeout(() => (live.textContent = msg), 30)
}

const wrongOf = (g: GameState): GuessView[] => g.guesses.filter(x => !x.correct)

/** Loads a photo before it is shown, so it appears whole instead of building up. Gives up after 3 s. */
function preload(src: string | undefined): Promise<void> {
  if (!src) return Promise.resolve()
  return new Promise(resolve => {
    const img = new Image()
    const done = () => resolve()
    img.onload = done
    img.onerror = done
    setTimeout(done, 3000)
    img.src = src
  })
}

/** The five photos as one strip: tap to look back. Each frame is marked with the guess made on it. */
function thumbsHtml(g: GameState): string {
  const wrong = wrongOf(g)
  return Array.from({length: 5}, (_, i) => {
    const n = i + 1
    const p = g.photos[i]
    if (!p)
      return `<div class="thumb locked" role="img" aria-label="Photo ${n}, not revealed yet">${n}</div>`
    let cls = ''
    let label = `Photo ${n}`
    if (g.solvedOn === n) {
      cls = 'win'
      label += ': solved'
    } else if (n <= wrong.length) {
      const w = wrong[n - 1]!
      cls = w.sameCountry ? 'near' : 'bad'
      label += `: ${w.name}, ${w.sameCountry ? 'right country' : 'wrong'}`
    } else if (g.done && n > g.guesses.length) {
      cls = 'skip'
      label += ': not needed'
    }
    if (n === viewing) cls += ' on'
    return `<button class="thumb ${cls}" data-view="${n}" aria-label="${esc(label)}" aria-pressed="${n === viewing}"><img src="${esc(p)}" alt=""><span>${n}</span></button>`
  }).join('')
}

function stampsHtml(g: GameState, thud = -1): string {
  return wrongOf(g)
    .map(
      (x, i) =>
        `<span class="stamp ${x.sameCountry ? 'near' : ''} ${i === thud ? 'thud' : ''}" style="--r:${TILT[i % TILT.length]}deg" title="${x.sameCountry ? `Right country (${esc(x.country)}), wrong city` : 'Wrong'}">${esc(x.name)} ${x.sameCountry ? '≈' : '✗'}</span>`,
    )
    .join('')
}

/** Test build: switch between the post's test puzzles. */
function testBarHtml(g: GameState): string {
  if (!g.test) return ''
  const current = g.test.day
  const buttons = g.test.days
    .map(d => {
      const mark =
        d.status === 'done'
          ? d.solvedOn
            ? ' ✓'
            : ' ✗'
          : d.status === 'playing'
            ? ' …'
            : ''
      const on = d.day === current
      return `<button type="button" class="tday${on ? ' current' : ''}" data-day="${d.day}" aria-pressed="${on}" aria-label="Test postcard ${d.day + 1}${d.status === 'done' ? ', played' : ''}">${d.day + 1}${mark}</button>`
    })
    .join('')
  const next = g.done
    ? g.test.days.find(d => d.status !== 'done' && d.day !== current)
    : undefined
  return `<nav class="testbar" aria-label="Test postcards"><span>Testing: ${g.test.days.length} postcards to play</span><div class="tdays">${buttons}</div>${next ? `<button type="button" class="primary" data-day="${next.day}">Play test postcard ${next.day + 1}</button>` : ''}</nav>`
}

function defaultStatus(g: GameState): string {
  const left = g.maxTries - g.guesses.length
  if (!g.guesses.length)
    return 'Name the city. Every wrong guess shows another photo.'
  return `${plural(left, 'guess', 'guesses')} left`
}

const touch = (): boolean => matchMedia('(pointer: coarse)').matches

function render(): void {
  const g = game
  if (!g) return
  // Two parts, each kept whole: stacked on a phone, one line on a wide screen.
  const which = g.test
    ? `test postcard ${g.test.day + 1} of ${g.test.days.length}`
    : `no. ${g.number}${g.today ? '' : ` · ${shortDate(g.date)}`}`
  $('#sub')!.innerHTML =
    `<span>${esc(which)}</span><span>${esc(foundBy(g.solved, g.players))}</span>`
  const src = g.photos[viewing - 1] ?? g.photos.at(-1) ?? ''
  const left = `
    <figure class="polaroid ${anim.photo ? 'reveal' : ''}" style="margin:0">
      <button class="photo" id="photo" aria-label="Photo ${viewing} of 5. Open full screen"><img id="main" src="${esc(src)}" alt="Photo ${viewing} of 5 of today's city"></button>
      <figcaption class="caption"><span>photo ${viewing} of 5</span><small>${touch() ? 'tap to zoom' : 'click to zoom'}</small></figcaption>
    </figure>
    <div class="thumbs" role="group" aria-label="Photos">${thumbsHtml(g)}</div>`

  const guestNote = g.guest
    ? `<div class="guestnote">Playing as a guest: your result won't count for a streak.</div>`
    : ''
  let right: string
  if (!g.done) {
    const bulb =
      g.hintAvailable && !g.countryHint
        ? `<button type="button" class="hintbtn ${hintJustOffered ? 'new' : ''}" id="hintBtn" aria-label="Hint: show a fact about the country">${icon('bulb')}Hint</button>`
        : ''
    right = `
      ${g.guesses.length || bulb ? `<div class="row"><div class="stamps">${stampsHtml(g, anim.stamp)}</div>${bulb}</div>` : ''}
      ${g.countryHint ? `<div class="fact" role="note"><b>${icon('bulb')}A hint about the country:</b>${esc(g.countryHint)}</div>` : ''}
      ${guestNote}
      <div class="guess ${busy ? 'busy' : ''}">
        <input id="guess" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="go" placeholder="City or country…" aria-label="Your guess: a city" aria-autocomplete="list" aria-controls="sug" ${busy ? 'disabled' : ''}>
        <div class="status ${statusKind}" id="status">${esc(status || defaultStatus(g))}</div>
        <ul class="sug" id="sug" role="listbox" hidden></ul>
      </div>`
  } else right = `${resultHtml(g)}${guestNote}`

  stage.className = g.done ? 'stage done' : 'stage'
  stage.innerHTML = `<div class="left">${left}</div><div class="right">${right}${testBarHtml(g)}</div>`
  hintJustOffered = false
  anim = {photo: false, stamp: -1, result: false}
  wire()
}

/** How you did against the others; empty when there's nothing to add to the header's "found by". */
function summaryLine(g: GameState): string {
  if (!g.solvedOn) return ''
  const {solved, byPhoto} = g.result!.stats
  if (solved <= 1)
    return g.today ? 'First to find it today' : 'First to find it'
  const slower = byPhoto.slice(g.solvedOn).reduce((a, n) => a + n, 0)
  return slower
    ? `Faster than <b>${Math.round((slower / solved) * 100)}%</b> of solvers`
    : ''
}

// The countdown on the result card ticks on its own, without redrawing the card.
setInterval(() => {
  const el = $('#countdown')
  if (el) el.textContent = untilNextPuzzle()
}, 15_000)

const LICENSES: {[name: string]: string} = {
  'CC BY-SA 4.0': 'https://creativecommons.org/licenses/by-sa/4.0/',
  'CC BY 4.0': 'https://creativecommons.org/licenses/by/4.0/',
}

/** The comment as Reddit will show it: **bold** and line breaks are all it uses. */
const commentHtml = (text: string): string =>
  esc(text)
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/\n/g, '<br>')

function streakHtml(g: GameState): string {
  const st = g.result!.streak
  const fl = g.result!.flair
  if (!st) return ''
  // Streak and flair in one row: the chip turns solid (like the real flair) once it's worn.
  const canFlair = fl && (fl.on || st.current)
  const ask =
    flairAsk && fl
      ? `<div class="confirmbox" role="group" aria-label="Streak flair">
          <p>${
            flairAsk === 'on'
              ? `Show <span class="flairprev">${esc(fl.text)}</span> next to your name in this subreddit? It replaces any flair you have here and keeps up with your streak.`
              : 'Take the streak flair off your name here?'
          }</p>
          <div class="confirm"><button type="button" class="primary" id="flairYes">${flairAsk === 'on' ? 'Wear it' : 'Take it off'}</button><button type="button" class="ghost" id="flairNo">Cancel</button></div>
        </div>`
      : ''
  return `<div class="streakrow">
      <span class="streakchip ${fl?.on ? 'on' : ''}">${icon('flame')}<span>${
        st.current
          ? `<b>${st.current}</b>-day streak`
          : st.best
            ? 'streak lost'
            : 'no streak yet'
      }${st.best > st.current ? ` <small>best ${st.best}</small>` : ''}</span></span>
      ${
        canFlair
          ? `<button type="button" class="iconbtn sm ${fl.on ? 'on' : ''}" id="flairBtn" aria-expanded="${!!flairAsk}" aria-label="${fl.on ? 'Streak flair is on. Take it off' : 'Wear your streak as flair in this subreddit'}" title="${fl.on ? 'Wearing it as flair' : 'Wear it as flair'}">${icon('tag')}</button>`
          : ''
      }
    </div>${ask}${flairMsg ? `<div class="errmsg" role="alert">${esc(flairMsg)}</div>` : ''}`
}

function nextHtml(g: GameState): string {
  if (g.today)
    return `<div class="nextcard"><span>next postcard in</span><b id="countdown">${untilNextPuzzle()}</b></div>`
  // Test build: later test days are not "older".
  if (g.date > todayUtc()) return ''
  return `<div class="nextcard old"><span>an older postcard</span>${
    g.todayPost
      ? `<button type="button" class="btn" id="toToday">Today's postcard${icon('arrow')}</button>`
      : ''
  }</div>`
}

/** Under the comment box: where it goes only matters once the player adds words. */
const noteHtml = (): string =>
  `${draft.trim() ? 'With your words it goes in the main thread. ' : ''}Naming the city? Hide it: <code>&gt;!city!&lt;</code>`

function commentHtmlBlock(g: GameState): string {
  const c = g.result!.comment
  if (!c) return ''
  const post = c.posted
    ? `<span class="posted">${icon('reply')}Result posted</span>`
    : `<button type="button" class="btn" id="postBtn" aria-expanded="${composing}">${icon('reply')}Post result</button>`
  const composer =
    composing && !c.posted
      ? `<div class="confirmbox composer" role="group" aria-label="Post your result">
          <div class="preview">${commentHtml(c.preview)}</div>
          <label for="msg">Add a few words <small class="opt">(optional)</small></label>
          <textarea id="msg" rows="2" maxlength="500" placeholder="Which photo gave it away?">${esc(draft)}</textarea>
          <p class="note">${noteHtml()}</p>
          <div class="confirm"><button type="button" class="primary" id="postGo">Post comment</button><button type="button" class="ghost" id="postNo">Cancel</button></div>
          ${commentMsg ? `<div class="errmsg" role="alert">${esc(commentMsg)}</div>` : ''}
        </div>`
      : ''
  return `<div class="actions">${post}</div>${composer}`
}

function resultHtml(g: GameState): string {
  const r = g.result!
  const summary = summaryLine(g)
  const stamps = stampsHtml(g)
  const guessed = r.guessed
    .filter(p => p.total > 0)
    .map(p => {
      // With only a few guesses a percentage looks odd ("100% Sydney"), so show counts.
      const few = p.total < 10
      const items = p.top
        .map(
          t =>
            `<div><span class="bar ${t.correct ? 'ok' : ''}" style="width:${Math.round(t.share * 60)}px"></span>${few ? `${t.count} said` : `${Math.round(t.share * 100)}%`} ${esc(t.name)}${t.correct ? ' ✓' : ''}</div>`,
        )
        .join('')
      return `<li><button type="button" class="gthumb" data-view="${p.n}" aria-label="Show photo ${p.n}"><img src="${esc(g.photos[p.n - 1] ?? '')}" alt=""><span>${p.n}</span></button><div>${items || '–'}</div></li>`
    })
    .join('')
  const license = r.credits[0]?.license ?? 'CC BY-SA 4.0'
  const credits = r.credits
    .map(
      (c, i) =>
        `${i + 1}. <button type="button" data-href="${esc(c.url)}">${esc(c.author)}</button>`,
    )
    .join(' · ')
  return `
    <div class="result ${anim.result ? 'rise' : ''}" id="result" tabindex="-1">
      <span class="stamp ${g.solvedOn ? 'win' : ''} ${anim.result ? 'thud' : ''}" style="--r:-3deg">${g.solvedOn ? `solved on photo ${g.solvedOn}` : 'the answer was'}</span>
      <div class="big">${esc(r.answer.name)}</div>
      <div class="country">${esc(r.answer.country)}</div>
      ${stamps ? `<div class="stamps center" aria-label="Your wrong guesses">${stamps}</div>` : ''}
      ${summary ? `<div class="line">${summary}</div>` : ''}
      ${streakHtml(g)}
      ${nextHtml(g)}
      ${commentHtmlBlock(g)}
      ${g.countryHint ? `<div class="fact"><b>${icon('bulb')}Your hint was about ${esc(r.answer.country)}:</b>${esc(g.countryHint)}</div>` : ''}
      <div class="section"><h2>Where everyone guessed</h2>
        ${guessed ? `<ul class="guessed">${guessed}</ul>` : "<div>You're the first today – check back later to see what everyone else said.</div>"}
      </div>
      <div class="credits">Photos from Mapillary (${LICENSES[license] ? `<button type="button" data-href="${LICENSES[license]}">${esc(license)}</button>` : esc(license)}) by ${credits}</div>
    </div>`
}

function showSugs(): void {
  const ul = $<HTMLUListElement>('#sug')
  if (!ul) return
  ul.hidden = !sugs.length
  ul.innerHTML = sugs
    .map(
      (s, i) =>
        `<li role="option" id="opt${i}" aria-selected="${i === hi}" class="${i === hi ? 'hi' : ''}" data-i="${i}"><span>${esc(s.c.n)}${s.via ? ` <small>(${esc(s.via)})</small>` : ''}${s.c.p ? ` <small>· ${esc(NAME_BY_ID.get(s.c.p))}</small>` : ''}</span><small>${s.inCountry ? `<b>${esc(s.c.c)}</b>` : esc(s.c.c)}</small></li>`,
    )
    .join('')
  $('#guess')?.setAttribute(
    'aria-activedescendant',
    sugs.length ? `opt${hi}` : '',
  )
  ul.querySelector('.hi')?.scrollIntoView({block: 'nearest'})
}

function setStatus(msg: string, kind: '' | 'err' | 'near' = ''): void {
  status = msg
  statusKind = kind
  const el = $('#status')
  if (el) {
    el.textContent = msg || (game ? defaultStatus(game) : '')
    el.className = `status ${kind}`
  }
}

async function submit(s: Suggestion): Promise<void> {
  if (!game || busy) return
  busy = true
  const input = $<HTMLInputElement>('#guess')
  if (input) input.disabled = true
  $('.guess')?.classList.add('busy')
  sugs = []
  showSugs()
  setStatus(`Checking ${s.c.n}…`)
  const r = await api<GameState>(Endpoint.Guess + q(), {cityId: s.c.id})
  if (!r.ok) {
    busy = false
    if (input) {
      input.disabled = false
      input.focus({preventScroll: true})
    }
    $('.guess')?.classList.remove('busy')
    setStatus(r.error, 'err')
    return
  }
  const before = game
  const next = r.data
  const last = next.guesses.at(-1)!
  // The new photo is loaded before anything moves, so it lands in one piece.
  if (!next.done) await preload(next.photos.at(-1))
  busy = false
  game = next
  hintJustOffered = game.hintAvailable && !before.hintAvailable
  viewing = game.done ? (game.solvedOn ?? 5) : game.photos.length
  anim = {
    photo: !game.done,
    stamp: last.correct || game.done ? -1 : wrongOf(game).length - 1,
    result: game.done,
  }
  document.body.classList.remove('typing')
  if (game.done) {
    status = ''
    statusKind = ''
    say(
      last.correct
        ? `Yes! It's ${game.result?.answer.name}.`
        : `Out of guesses. It was ${game.result?.answer.name}.`,
    )
  } else if (last.sameCountry) {
    status = `Right country, wrong city! Not ${s.c.n} – here's another photo.`
    statusKind = 'near'
  } else {
    status = hintJustOffered
      ? `Not ${s.c.n}. Here's another photo – tap Hint for a fact about the country.`
      : `Not ${s.c.n}. Here's another photo.`
    statusKind = ''
  }
  if (!game.done) say(status)
  render()
  if (game.done) {
    scrollTo({top: 0})
    $('#result')?.focus({preventScroll: true})
  }
  // Keep typing on a desktop; on a phone let the keyboard close so the new photo shows.
  else if (matchMedia('(pointer: fine)').matches)
    $('#guess')?.focus({preventScroll: true})
}

function wire(): void {
  const input = $<HTMLInputElement>('#guess')
  if (input) {
    // Only a touch keyboard takes half the screen; on a computer the page stays as it is.
    // The layout changes only after the tap is over: a tap's click event comes after the focus,
    // and would otherwise land on whatever moved under the finger (the photo → full screen).
    input.addEventListener('focus', () => {
      if (!touch()) return
      typingSince = Date.now()
      setTimeout(() => {
        if (document.activeElement === input)
          document.body.classList.add('typing')
      }, 80)
    })
    // Delay so a tap on a suggestion still lands.
    input.addEventListener('blur', () =>
      setTimeout(() => {
        if (document.activeElement?.id !== 'guess')
          document.body.classList.remove('typing')
      }, 150),
    )
    input.addEventListener('input', () => {
      sugs = search(input.value)
      hi = 0
      showSugs()
      if (statusKind === 'err') setStatus('')
    })
    input.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') {
        hi = Math.min(hi + 1, sugs.length - 1)
        showSugs()
        e.preventDefault()
      } else if (e.key === 'ArrowUp') {
        hi = Math.max(hi - 1, 0)
        showSugs()
        e.preventDefault()
      } else if (e.key === 'Enter') {
        e.preventDefault()
        const s = sugs[hi]
        if (s) void submit(s)
        else if (input.value.trim())
          setStatus(
            `"${input.value.trim()}" isn't in the city list. Try another spelling.`,
            'err',
          )
      } else if (e.key === 'Escape') {
        sugs = []
        showSugs()
      }
    })
    $('#sug')!.addEventListener('mousedown', e => {
      const li = (e.target as Element).closest('li')
      if (!li) return
      e.preventDefault()
      const s = sugs[Number(li.dataset.i)]
      if (s) void submit(s)
    })
  }
  const img = $<HTMLImageElement>('#main')!
  // Fill the frame when the photo is roughly 4:3, otherwise show it whole (no clue cropped away).
  const fit = () =>
    img.classList.toggle(
      'fill',
      Math.abs(img.naturalWidth / img.naturalHeight - 4 / 3) < 0.12,
    )
  if (img.complete) fit()
  else img.onload = fit
  $('#photo')!.onclick = () => {
    // A tap meant for the guess field, landing here after the layout moved: ignore it.
    if (Date.now() - typingSince < 500) return
    openLightbox(img.src)
  }
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-view]'))
    b.onclick = () => {
      viewing = Number(b.dataset.view)
      const fromCard = b.classList.contains('gthumb')
      render()
      if (fromCard) scrollTo({top: 0, behavior: 'smooth'})
    }
  const on = (id: string, fn: () => void) => {
    const b = $<HTMLButtonElement>(id)
    if (b) b.onclick = fn
  }
  on('#hintBtn', () => void revealHint())
  on('#flairBtn', () => {
    flairAsk = flairAsk ? '' : game?.result?.flair?.on ? 'off' : 'on'
    flairMsg = ''
    render()
    $<HTMLButtonElement>('#flairYes')?.focus({preventScroll: true})
  })
  on('#flairNo', () => {
    flairAsk = ''
    render()
    $<HTMLButtonElement>('#flairBtn')?.focus({preventScroll: true})
  })
  on('#flairYes', () => void setFlair(flairAsk === 'on'))
  on('#toToday', () => {
    if (game?.todayPost) openLink(postUrl(sub(), game.todayPost))
  })
  on('#postBtn', () => {
    composing = !composing
    commentMsg = ''
    render()
    $<HTMLTextAreaElement>('#msg')?.focus({preventScroll: true})
  })
  on('#postNo', () => {
    composing = false
    render()
    $<HTMLButtonElement>('#postBtn')?.focus({preventScroll: true})
  })
  on('#postGo', () => void postComment())
  const msg = $<HTMLTextAreaElement>('#msg')
  if (msg)
    msg.oninput = () => {
      const was = !!draft.trim()
      draft = msg.value
      // Only the note below changes; the textarea keeps focus.
      if (was !== !!draft.trim()) {
        const note = $('.composer .note')
        if (note) note.innerHTML = noteHtml()
      }
    }
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-href]'))
    b.onclick = () => openLink(b.dataset.href!)
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-day]'))
    b.onclick = () => {
      day = Number(b.dataset.day)
      status = ''
      statusKind = ''
      sugs = []
      flairAsk = ''
      composing = false
      draft = ''
      document.body.classList.remove('typing')
      scrollTo(0, 0)
      void load()
    }
}

function openLink(url: string): void {
  try {
    navigateTo(url)
  } catch {
    window.open(url, '_blank', 'noopener')
  }
}

async function setFlair(on: boolean): Promise<void> {
  const b = $<HTMLButtonElement>('#flairYes')
  if (b) b.disabled = true
  const r = await api<GameState>(Endpoint.Flair + q(), {on})
  if (r.ok) game = r.data
  flairMsg = r.ok ? '' : r.error
  flairAsk = ''
  render()
  say(
    flairMsg ||
      (on
        ? 'Your streak now shows as flair in this subreddit.'
        : 'Streak flair removed.'),
  )
}

async function postComment(): Promise<void> {
  const b = $<HTMLButtonElement>('#postGo')
  if (b) {
    b.disabled = true
    b.textContent = 'Posting…'
  }
  const r = await api<GameState>(Endpoint.Share + q(), {message: draft})
  if (r.ok) {
    game = r.data
    composing = false
    draft = ''
    commentMsg = ''
  } else commentMsg = r.error
  render()
  say(commentMsg || 'Your result is posted.')
}

async function revealHint(): Promise<void> {
  const r = await api<GameState>(Endpoint.Hint + q(), {})
  if (!r.ok) {
    setStatus(r.error, 'err')
    return
  }
  game = r.data
  status = ''
  statusKind = ''
  render()
  if (game.countryHint) say(`A hint about the country: ${game.countryHint}`)
}

// ── About: how to play, the photos, what is stored, and how to report a problem. ──
const info = $('#info')!
$('#infoBtn')!.innerHTML = icon('info')
$('#infoClose')!.innerHTML = icon('close')
let infoFocus: HTMLElement | null = null
function openInfo(): void {
  infoFocus = document.activeElement as HTMLElement | null
  info.hidden = false
  $<HTMLButtonElement>('#infoClose')!.focus()
}
function closeInfo(): void {
  info.hidden = true
  infoFocus?.focus({preventScroll: true})
}
$('#infoBtn')!.onclick = openInfo
$('#infoClose')!.onclick = closeInfo
info.addEventListener('click', e => {
  if (e.target === info) closeInfo()
})
$('#report')!.onclick = () =>
  openLink(
    `https://www.reddit.com/message/compose?to=${encodeURIComponent(`/r/${sub()}`)}&subject=${encodeURIComponent("Today's Town: problem report")}&message=${encodeURIComponent(`Postcard no. ${game?.number ?? '?'}: `)}`,
  )
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !info.hidden) closeInfo()
})

// ── Full-screen photo: pinch / wheel / double-tap to zoom, drag to pan. ──
const lb = $('#lb')!
const lbImg = $<HTMLImageElement>('img', lb)!
$('#lbClose')!.innerHTML = icon('close')
let scale = 1
let tx = 0
let ty = 0
const pointers = new Map<number, {x: number; y: number}>()
let pinchStart: {
  d: number
  scale: number
  cx: number
  cy: number
  tx: number
  ty: number
} | null = null
let lastTap = 0
let lastFocus: HTMLElement | null = null

function applyTransform(): void {
  // Keep the photo from being dragged fully off screen.
  const w = lbImg.offsetWidth * scale
  const h = lbImg.offsetHeight * scale
  const mx = Math.max(0, (w - innerWidth) / 2)
  const my = Math.max(0, (h - innerHeight) / 2)
  tx = Math.min(mx, Math.max(-mx, tx))
  ty = Math.min(my, Math.max(-my, ty))
  lbImg.style.transform = `translate(-50%, -50%) translate(${tx}px, ${ty}px) scale(${scale})`
  lbImg.style.transformOrigin = 'center'
  lb.classList.toggle('zoomed', scale > 1)
}

function zoomAt(newScale: number, cx: number, cy: number): void {
  newScale = Math.min(5, Math.max(1, newScale))
  // Keep the point under the finger/cursor still.
  const ox = cx - innerWidth / 2 - tx
  const oy = cy - innerHeight / 2 - ty
  tx -= ox * (newScale / scale - 1)
  ty -= oy * (newScale / scale - 1)
  scale = newScale
  if (scale === 1) tx = ty = 0
  applyTransform()
}

function openLightbox(src: string): void {
  lastFocus = document.activeElement as HTMLElement | null
  getSelection()?.removeAllRanges()
  lbImg.src = src
  scale = 1
  tx = ty = 0
  applyTransform()
  lb.classList.add('open')
  $<HTMLButtonElement>('#lbClose')!.focus()
}

function closeLightbox(): void {
  lb.classList.remove('open')
  lastFocus?.focus({preventScroll: true})
}

$('#lbClose')!.onclick = closeLightbox
$('#tip')!.textContent = touch()
  ? 'pinch or double-tap to zoom · drag to look around'
  : 'scroll to zoom · hold and drag to move around · Esc to close'
// Never let the browser pick the image up as a drag ghost; dragging pans it instead.
// Catch it on the document too: a text selection that covers the photo can be dragged as well.
document.addEventListener('dragstart', e => {
  if (lb.classList.contains('open')) e.preventDefault()
})
lb.addEventListener('mousedown', e => e.preventDefault())
lbImg.draggable = false
lb.addEventListener('pointerdown', e => {
  if ((e.target as Element).closest('#lbClose')) return
  e.preventDefault()
  lb.setPointerCapture(e.pointerId)
  pointers.set(e.pointerId, {x: e.clientX, y: e.clientY})
  lb.classList.add('panning')
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()] as [
      {x: number; y: number},
      {x: number; y: number},
    ]
    pinchStart = {
      d: Math.hypot(a.x - b.x, a.y - b.y),
      scale,
      cx: (a.x + b.x) / 2,
      cy: (a.y + b.y) / 2,
      tx,
      ty,
    }
  }
})
lb.addEventListener('pointermove', e => {
  const prev = pointers.get(e.pointerId)
  if (!prev) return
  const cur = {x: e.clientX, y: e.clientY}
  pointers.set(e.pointerId, cur)
  if (pointers.size === 2 && pinchStart) {
    const [a, b] = [...pointers.values()] as [
      {x: number; y: number},
      {x: number; y: number},
    ]
    const d = Math.hypot(a.x - b.x, a.y - b.y)
    scale = pinchStart.scale
    tx = pinchStart.tx
    ty = pinchStart.ty
    zoomAt(pinchStart.scale * (d / pinchStart.d), pinchStart.cx, pinchStart.cy)
  } else if (pointers.size === 1 && scale > 1) {
    tx += cur.x - prev.x
    ty += cur.y - prev.y
    applyTransform()
  }
})
function pointerEnd(e: PointerEvent): void {
  const wasOne = pointers.size === 1
  pointers.delete(e.pointerId)
  if (!pointers.size) lb.classList.remove('panning')
  if (pointers.size < 2) pinchStart = null
  if (!wasOne || e.type === 'pointercancel') return
  const now = Date.now()
  // Double-tap zoom is for touch; with a mouse only the wheel zooms.
  if (e.pointerType !== 'mouse' && now - lastTap < 300) {
    zoomAt(scale > 1 ? 1 : 2.5, e.clientX, e.clientY)
    lastTap = 0
  } else lastTap = now
}
lb.addEventListener('pointerup', pointerEnd)
lb.addEventListener('pointercancel', pointerEnd)
lb.addEventListener(
  'wheel',
  e => {
    e.preventDefault()
    zoomAt(scale * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX, e.clientY)
  },
  {passive: false},
)
document.addEventListener('keydown', e => {
  if (!lb.classList.contains('open')) return
  if (e.key === 'Escape') closeLightbox()
})

void load()
