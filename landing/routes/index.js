import { call, data, frame, shared } from 'pragma'
import { channelLabel, fuzzyMatch, groupIds, isDm, startChannels } from '../utils/channels.js'
import { copyText, installCommand } from '../utils/clipboard.js'
import { dayKey } from '../utils/days.js'
import { words } from '../utils/words.js'

let chosenLang = ''
let channels = startChannels()
let current = 'welcome'
let selected = 'welcome'
let folded = []
let wanted = ''
let draft = installCommand
let posts = []
let lockUntil = 0

const lang = () => chosenLang || data?.lang || 'en'
const label = () => words[lang()]
const isEnglish = () => lang() === 'en' ? 'true' : 'false'
const isPortuguese = () => lang() === 'en' ? 'false' : 'true'

const filtering = () => wanted.trim() !== ''
const channel = () => channels.find(({ id }) => id === current)
const position = () => channels.findIndex(({ id }) => id === current)

const groups = () => groupIds.map(id => ({
  id,
  label: label()[id],
  heading: !filtering(),
  open: filtering() || !folded.includes(id),
  expanded: folded.includes(id) ? 'false' : 'true',
  arrow: folded.includes(id) ? '▸' : '▾',
  unread: channels.some(({ group, unread }) => group === id && unread),
  rows: channels.filter(({ group, name }) => group === id && fuzzyMatch(name, wanted)).map(({ id: key, name, group, unread, badge }) => ({
    id: key,
    name,
    unread,
    badge,
    dm: group === 'dms',
    omarchy: key === 'omarchy',
    current: key === current,
    selected: key === selected,
  })),
}))

const visibleIds = () => groups().filter(({ open }) => open).flatMap(({ rows }) => rows.map(({ id }) => id))
const nothingFound = () => filtering() && visibleIds().length === 0
const noMatch = () => label().noMatch(wanted.trim())

const headIcon = () => isDm(channel()) ? '●' : '#'
const headName = () => channel().name
const starred = () => channel().group === 'starred'
const topic = () => label().topics[current]
const counter = () => `${position() + 1}/${channels.length}`
const pips = () => channels.map(({ id, unread }) => ({ id, current: id === current, done: id !== current && !unread }))

const boxLabel = () => label().message(channelLabel(channel()))
const boxRows = () => Math.min(8, draft.split('\n').length)
const hint = () => draft.trim() === installCommand ? label().hintCopy : label().hintSend

const sent = () => Object.fromEntries(channels.map(({ id }) => [id.replaceAll('-', '_'), posts.filter(post => post.channel === id)]))

const behavior = () => matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
const rowOf = id => document.getElementById(`row-${id}`)
const inSide = () => document.getElementById('side').contains(document.activeElement)

function focusRow(id) {
  selected = id
  rowOf(id)?.focus({ preventScroll: true })
}

function focusBox() {
  document.getElementById('box').focus({ preventScroll: true })
}

function setCurrent(id) {
  if (id === current) return
  current = id
  const reached = channel()
  reached.unread = false
  reached.badge = ''
  if (!inSide()) selected = id
  if (matchMedia('(max-width: 760px)').matches) {
    const row = rowOf(id)
    if (row) document.getElementById('side').scrollTo({ left: row.offsetLeft - 16, behavior: behavior() })
  }
  history.replaceState(history.state, '', id === 'welcome' ? location.pathname + location.search : `#${id}`)
}

function open(id) {
  setCurrent(id)
  selected = id
  lockUntil = performance.now() + 1200
  if (id === 'welcome') scrollTo({ top: 0, behavior: behavior() })
  else document.getElementById(id).scrollIntoView({ block: 'start', behavior: behavior() })
}

function openRow(id) {
  open(id)
  focusRow(id)
}

function step(distance) {
  const next = channels[Math.max(0, Math.min(channels.length - 1, position() + distance))]
  const fromSide = inSide()
  open(next.id)
  if (fromSide) focusRow(next.id)
}

function nextUnread(distance) {
  for (let i = position() + distance; i >= 0 && i < channels.length; i += distance) {
    if (channels[i].unread) return open(channels[i].id)
  }
  shared.status.flash('ok', '✓ No more unread channels', '✓ Nenhum canal não lido')
}

function fold(id) {
  folded = folded.includes(id) ? folded.filter(other => other !== id) : [...folded, id]
}

function pick(id) {
  selected = id
}

function pickLang(next) {
  chosenLang = next
  call('choose_language', { lang: next }).catch(() => {})
}

function filterChanged() {
  selected = visibleIds()[0] ?? selected
}

function closeFilter() {
  wanted = ''
  focusRow(current)
}

function openFilter() {
  if (matchMedia('(max-width: 760px)').matches) return
  const field = document.getElementById('filter')
  field.focus({ preventScroll: true })
  field.select()
}

function filterKey(event) {
  if (event.key === 'Escape') {
    event.preventDefault()
    closeFilter()
  } else if (event.key === 'Enter') {
    event.preventDefault()
    if (!filtering() || nothingFound()) return
    const target = selected
    wanted = ''
    openRow(target)
  } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    const ids = visibleIds()
    const next = ids.indexOf(selected) + (event.key === 'ArrowDown' ? 1 : -1)
    selected = ids[Math.max(0, Math.min(ids.length - 1, next))] ?? selected
  }
}

async function copyInstall() {
  shared.status.copyResult(await copyText(installCommand))
}

function post(text) {
  const now = new Date()
  const date = dayKey(now)
  const last = posts.findLast(other => other.channel === current)
  posts.push({
    id: crypto.randomUUID(),
    channel: current,
    text,
    date,
    time: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
    newDay: last?.date !== date,
  })
  const section = document.getElementById(current)
  queueMicrotask(() => [...section.querySelectorAll('article')].at(-1)?.scrollIntoView({ block: 'nearest', behavior: behavior() }))
}

function runCommand(line) {
  const [name, argument] = line.slice(1).split(/\s+/)
  if (name === 'lang') pickLang(argument === 'pt' ? 'pt-BR' : 'en')
  else if (name === 'help') open('hotkeys')
  else if (name === 'source') open('advanced')
  else if (['install', 'windows', 'login', 'run', 'plugin'].includes(name)) open('install')
  else {
    shared.status.flash('err', '✗ Unknown command. Try /lang pt or /help.', '✗ Comando desconhecido. Tente /lang en ou /help.')
    return false
  }
  return true
}

function submitText(text) {
  if (text === '') return
  if (text === installCommand) return copyInstall()
  if (text.startsWith('/')) {
    if (!runCommand(text)) return
  } else {
    post(text)
  }
  draft = ''
}

function send(event) {
  const text = String(new FormData(event.target).get('message') ?? '').trim()
  submitText(text)
  if (event.agentInvoked) event.respondWith(Promise.resolve({ ok: true, channel: current, text }))
}

function boxKey(event) {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault()
    submitText(draft.trim())
  } else if (event.key === 'Escape' || (event.key === 'Tab' && !event.shiftKey)) {
    event.preventDefault()
    focusRow(current)
  } else if (event.ctrlKey && event.key.toLowerCase() === 'u') {
    event.preventDefault()
    draft = ''
  }
}

function pageKey(event) {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault()
    return openFilter()
  }
  const isDown = event.key === 'ArrowDown'
  const isUp = event.key === 'ArrowUp'
  if (event.altKey && (isDown || isUp)) {
    event.preventDefault()
    return event.shiftKey ? nextUnread(isDown ? 1 : -1) : step(isDown ? 1 : -1)
  }
  const typing = ['TEXTAREA', 'INPUT'].includes(document.activeElement?.tagName)
  if (typing || event.altKey || event.ctrlKey || event.metaKey) return
  const fromSide = inSide()
  if (event.key === 'j') step(1)
  else if (event.key === 'k') step(-1)
  else if (fromSide && (isDown || isUp)) step(isDown ? 1 : -1)
  else if (fromSide && event.key === 'Enter' && selected !== current && document.activeElement === rowOf(selected)) open(selected)
  else if (event.key === '/') openFilter()
  else if (event.key === 'g') open(channels[0].id)
  else if (event.key === 'G') open(channels.at(-1).id)
  else if (fromSide && event.key === 'Tab' && !event.shiftKey) focusBox()
  else if (event.key === 'Escape') return shared.status.flash('ok', `✓ ${channelLabel(channel())} marked as read`, `✓ ${channelLabel(channel())} marcado como lido`)
  else if (event.key === 'q') return shared.status.flash('busy', 'q quits the real slick. This tab stays open.', 'q fecha o slick de verdade. Esta aba continua aberta.', 3200)
  else return
  event.preventDefault()
}

function mount() {
  const pending = { cancel: null, later: 0, start: 0 }

  const spy = () => {
    pending.cancel = null
    const wait = lockUntil - performance.now()
    if (wait > 0) {
      clearTimeout(pending.later)
      pending.later = setTimeout(spy, wait + 20)
      return
    }
    const padding = Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 48
    const line = padding + innerHeight * 0.3
    const atEnd = innerHeight + scrollY >= document.documentElement.scrollHeight - 4
    const ids = channels.map(({ id }) => id)
    const reached = atEnd ? ids.at(-1) : ids.findLast(id => document.getElementById(id).getBoundingClientRect().top <= line) ?? ids[0]
    const fromSide = inSide()
    setCurrent(reached)
    if (selected !== reached) {
      if (fromSide && document.activeElement !== document.getElementById('filter')) focusRow(reached)
      else if (!fromSide) selected = reached
    }
  }
  const onScroll = () => { pending.cancel ??= frame(spy) }
  const onScrollEnd = () => {
    lockUntil = 0
    spy()
  }

  addEventListener('scroll', onScroll, { passive: true })
  addEventListener('scrollend', onScrollEnd)
  document.addEventListener('keydown', pageKey)

  spy()
  shared.status.flash('busy', '↻ refreshing in the background…', '↻ atualizando em segundo plano…', 0)
  pending.start = setTimeout(() => shared.status.flash('ok', '✓ up to date', '✓ tudo atualizado', 1800), 1700)

  return () => {
    removeEventListener('scroll', onScroll)
    removeEventListener('scrollend', onScrollEnd)
    document.removeEventListener('keydown', pageKey)
    clearTimeout(pending.later)
    clearTimeout(pending.start)
    pending.cancel?.()
  }
}
