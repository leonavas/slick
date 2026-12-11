import { H, K, D, S as SCOPE, DEV, render, update, useTables, get, ctx, missing } from './dom.js'
import { reactive, readers, create, rollback, S } from './state.js'
import { MAIN, PRAGMA, coerce, isPlain, matchPattern, readonlyViews } from './contract.js'
import { build, watchBuild } from './trace.js'

export { K }

const installed = new WeakSet()
export function install(use = []) {
  for (const f of use) if (!installed.has(f)) installed.add(f), f(K)
}

const once = f => {
  let p
  return () => (p ??= f().catch(e => { p = null; throw e }))
}
const quiet = load => () => load().catch(() => {})
const later = (load, names) => Object.fromEntries(names.map(k => [k, (...a) => load().then(m => m[k](...a))]))

let loaded
const C = Symbol(), O = Symbol(), mounted = new Set(), comps = {}, types = new Set(), shared = {}, dirty = new Set()
const router = once(() => import('./router.js').then(m => (m.startRouter(api), m)))
const overlays = once(() => import('./overlay.js').then(m => (m.initOverlays(), (K.overlay = m), schedule(), m)))
const actions = once(() => import('./action.js'))
const swaps = once(() => import('./swap.js'))
const { navigate, redirect } = later(router, ['navigate', 'redirect'])
const { open, close, confirm } = later(overlays, ['open', 'close', 'confirm'])

const queue = []
let real = null
const logs = once(() => import('./log.js').then(m => (m.initClientLog(location.hostname, queue), (real = m.log))))
const log = { flush: () => real?.flush() }
for (const l of ['debug', 'info', 'warn', 'error']) log[l] = (msg, attrs) => (real ? real[l](msg, attrs) : (queue.push([l, msg, attrs]), quiet(logs)(), undefined))

const MODE = document.documentElement.dataset.update ?? 'popup'
let newest = null, busy = 0, firing = null, updating = false, watching = false
const noop = () => {}
const differs = b => b && b !== build
const stale = b => {
  if (!differs(b) || b === newest) return
  newest = b
  if (cur) cur.page.stale = true
  quiet(swaps)()
  if (watching) return
  watching = true
  const low = e => lost(e) || swaps().then(m => m.notice(api), noop)
  addEventListener('error', low)
  addEventListener('unhandledrejection', low)
}
watchBuild(stale)
const latest = () => fetch(PRAGMA + 'build.json', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).then(j => j?.build ?? null, () => null)
const recover = (it, force) => {
  if (it?.log) rollback(it.log)
  return swaps().then(m => m.reload(api, it, force), () => (location.reload(), true))
}
const StaleError = () => Object.assign(new Error('pragma: the app was updated; reload to continue'), { name: 'StaleError', code: 'stale' })
const wait = ms => new Promise(r => setTimeout(r, ms))
const PROBES = [0, 1e3, 2e3, 4e3, 8e3, 15e3, 15e3], AGAIN = {}
const chunkOf = e => e?.message?.match(/https?:\/\/\S+?\.js/)?.[0]
async function newer(e) {
  const url = chunkOf(e)
  for (const ms of PROBES) {
    await wait(ms)
    const b = await latest()
    if (differs(b)) return b
    const r = url && (await fetch(url, { method: 'HEAD', cache: 'no-store' }).catch(() => null))
    const h = r?.headers.get('x-pragma-build')
    if (differs(h)) return h
    if (r?.ok) return AGAIN
  }
  return null
}
async function restart(b, it) {
  stale(b)
  if (await recover(it)) return new Promise(noop)
  throw StaleError()
}
async function rescue(e, it, again) {
  if (!build || !navigator.onLine || !failed(e)) throw e
  const b = await newer(e)
  if (b === AGAIN) return again()
  if (!b) throw e
  return restart(b, it)
}
// Called by the build around every app import() (js.rs wrap_dynamic_imports).
self.__pragmaImport = f => {
  const it = firing
  return f().catch(e => rescue(e, it, f))
}
const loadActions = it => actions().catch(e => rescue(e, it, actions))
async function refused(e, it, tries) {
  if (e?.name !== 'ActionError' || e.status !== 409 || e.body?.code !== 'stale') throw e
  const b = await latest()
  if (differs(b)) return restart(b, it)
  if (tries >= 3) throw StaleError()
  await wait(1e3 << tries)
}
const calm = () => !busy && !document.querySelector('dialog[open]') && ![...document.querySelectorAll('video, audio')].some(m => !m.paused)
const failed = e => /dynamically imported module|importing a module script failed/i.test(e?.message ?? '')
const lost = e => failed(e?.reason)
const watchImports = () => addEventListener('unhandledrejection', e => lost(e) && latest().then(b => differs(b) && (stale(b), recover(null))))
let hidden = 0
function watchHidden() {
  addEventListener('visibilitychange', () => {
    clearTimeout(hidden)
    if (document.visibilityState !== 'hidden') return
    hidden = setTimeout(async () => {
      stale(newest ?? (await latest()))
      if (newest && document.visibilityState === 'hidden' && calm()) recover(null)
    }, 60e3)
  })
}

const api = {
  install, enter, leave, log, stale,
  closeOverlays: () => K.overlay?.closeAll() ?? 0,
  popOverlay: () => K.overlay?.handlePopState() ?? false,
  get loaded() { return loaded },
  get next() { return newest },
  get cur() { return cur },
  shared, mounted, mode: MODE, adopt: null,
  jump: (url, pop, replace) => swaps().then(m => m.save(api, null, url), noop).then(() => (pop ? location.reload() : location[replace ? 'replace' : 'assign'](url))),
  update() {
    updating = true
    if (cur) cur.page.update = true
  },
}

let cur, queued, whole, mounts = [], layout = null, slicing = 0

Object.defineProperties(K, Object.getOwnPropertyDescriptors({
  log, redirect, schedule,
  skew: () => recover(null),
  get cur() { return cur },
  set layout(v) { layout = v },
}))

export function schedule(t, k) {
  if (t === undefined) whole = 1
  else {
    const set = readers(t, k)
    if (!set) return
    for (const r of set) (r.el ?? r[0]).isConnected ? dirty.add(r) : set.delete(r)
    if (!dirty.size) return
  }
  if (!queued) queued = 1, queueMicrotask(flush)
}
S.n = schedule

const now = () => performance.now()
const SLICE_MS = 12

function flush() {
  queued = 0
  if (!cur) return
  ctx.end = now() + SLICE_MS
  if (whole) {
    whole = 0
    dirty.clear()
    render(document.body, { __proto__: null, shared, layout: reactive(layout), params: cur.params, query: cur.query, page: cur.page })
  } else {
    const rs = [...dirty]
    dirty.clear()
    update(rs)
  }
  runMounts()
  H.flushed()
  next()
}
H.reveal = () => {
  whole = 1
  flush()
}

function runMounts() {
  let ran = false
  while (mounts.length) {
    if (ran && now() > ctx.end) return
    const o = mounts.shift()
    if (!mounted.has(o)) continue
    ran = true
    try { off(o, o.mount?.(o.el)) } catch (e) { reportError(e) }
  }
}

const task = self.scheduler?.postTask ? fn => scheduler.postTask(fn, { priority: 'background' }) : fn => setTimeout(fn)
function next() {
  if ((K.slices?.pending() || mounts.length) && !slicing) slicing = 1, task(slice)
}
function slice() {
  slicing = 0
  if (!cur) return
  ctx.end = now() + SLICE_MS
  runMounts()
  if (K.slices?.pending() && now() <= ctx.end) {
    K.slices.resume()
    runMounts()
  }
  next()
}

function off(o, f) {
  if (typeof f?.then !== 'function') return void (o.off = f)
  f.then(f => {
    if (typeof f !== 'function') return
    if (mounted.has(o)) o.off = f
    else try { f() } catch (e) { reportError(e) }
  }, reportError)
}

let frames = [], frameReq = 0
function frame(fn) {
  frames.push(fn)
  frameReq ||= requestAnimationFrame(t => {
    frameReq = 0
    const f = frames
    frames = []
    for (const fn of f) try { fn(t) } catch (e) { reportError(e) }
  })
  return () => {
    const i = frames.indexOf(fn)
    if (i >= 0) frames.splice(i, 1)
  }
}

const refresh = () => K.net?.refreshLayout()
// Read `firing` now: the generator body runs only after the handler has returned.
const stream = (name, input, options) => streaming(firing, name, input, options)
async function* streaming(it, name, input, options) {
  busy++
  try {
    for (let tries = 0; ; tries++) {
      const m = await loadActions(it)
      let sent = false
      try {
        for await (const v of m.stream(cur.url, name, input, options, navigate)) {
          sent = true
          yield v
        }
        return
      } catch (e) {
        if (sent) throw e
        await refused(e, it, tries)
      }
    }
  } finally {
    busy--
    refresh()
  }
}
async function call(name, input) {
  const it = firing
  busy++
  try {
    for (let tries = 0; ; tries++) {
      const m = await loadActions(it)
      try {
        const r = await m.call(cur.url, name, input, navigate)
        refresh()
        return r
      } catch (e) {
        await refused(e, it, tries)
      }
    }
  } finally {
    busy--
  }
}

const services = {
  shared, log, navigate, open, close, confirm, frame, stream,
  get data() { return reactive(cur?.data) },
  get layout() { return reactive(layout) },
  get params() { return cur?.params },
  get query() { return cur?.query },
  get page() { return cur?.page },
  call,
  reload: () => recover(null, true),
}

const readonly = readonlyViews(isPlain, name => `pragma: "${name}" is a prop: props are read-only, also inside; copy what you change into a let (\`let rows = ${name}.map(row => ({ ...row }))\`)`)

function instance(el, factory, w) {
  const target = {}, o = { el, w, target, scope: reactive(target) }
  const prop = (name, d) => {
    const k = name.toLowerCase()
    Object.defineProperty(target, name, {
      enumerable: true,
      get: () => {
        const v = coerce(o.w && Object.hasOwn(o.w, k) ? o.w[k] : el[D]?.p?.[k], d)
        return DEV ? readonly(v, name) : v
      },
    })
  }
  const a = create(target, () => factory?.(o.scope, { __proto__: services, prop })) ?? {}
  api.adopt?.(target, el)
  for (const k in a) if (k !== 'mount') target[k] = a[k]
  o.mount = a.mount
  mounted.add(o)
  mounts.push(o)
  return (el[C] = o)
}

function store(name, [factory, keys]) {
  const target = {}, scope = reactive(target)
  const a = create(target, () => factory?.(scope, services)) ?? {}
  for (const k in a) target[k] = a[k]
  if (keys?.length) K.persist ? K.persist(target, name, keys) : missing('persist', 'persist')
  api.adopt?.(target, null, name)
  return scope
}

function unmount(o) {
  mounted.delete(o)
  try { o.off?.() } catch (e) { reportError(e) }
}

H.on = t => types.has(t) || (types.add(t), document.addEventListener(t, onEvent, true))
H.remove = n => { for (const o of mounted) if (n.contains(o.el)) unmount(o) }
H.enter = (el, s, d, w = null) => {
  if (d.x === 2) return { __proto__: s, data: reactive(cur.data), state: cur.o.scope, [O]: cur.o }
  const f = comps[d.c]
  if (!f) return s
  const o = el[C] ?? instance(el, f, w)
  o.w = w
  return { __proto__: s, state: o.scope, [O]: o }
}

function onEvent(e) {
  if (e.type === 'input') H.input(e)
  for (let el = e.target; el?.nodeType === 1; el = el.parentElement) {
    const h = el[D]?.e?.[e.type]
    if (h) return fire(el, h, e)
  }
}

function fire(el, [p, args], e) {
  const s = el[SCOPE], o = s?.[O] ?? cur.o
  let fn, self
  if (p.length === 1) fn = o.target[p[0]]
  else self = s && get(s, p.slice(0, -1)), (fn = self?.[p.at(-1)])
  if (typeof fn !== 'function') {
    if (DEV) throw new Error(`pragma: @${e.type}="${p.join('.')}" needs a function, but it holds ${fn === null ? 'null' : typeof fn}: use a function or a const holding one (\`const saveLater = debounce(save, 300)\`)`)
    return
  }
  if (e.type === 'submit') e.preventDefault()
  const u = S.u, f = firing, it = (firing = { e, el, log: (S.u = []) })
  let r
  try { r = fn.apply(self, args.map(a => (a === 0 ? e : a === 1 ? el : Array.isArray(a) ? s && get(s, a) : a.v))) } finally {
    S.u = u
    firing = f
  }
  if (build && typeof r?.then === 'function') r.then(null, x => (failed(x) ? latest().then(b => { if (!differs(b)) throw x; stale(b); recover(it) }) : Promise.reject(x)))
}

export function leave() {
  K.cssBlocks = null
  K.cssMiss = false
  if (cur) for (const o of mounted) if (cur.o.el.contains(o.el)) unmount(o)
}

export function enter(R, url, doc, pending) {
  R.applyBlockCss?.(K, schedule)
  useTables(R, !cur)
  Object.assign(comps, R.comps)
  for (const n in R.stores) shared[n] ??= store(n, R.stores[n])
  if (R.overlays) quiet(overlays)()
  if (R.actions) idle(quiet(actions))
  const p = (cur = { route: R, url, params: matchPattern(R.pattern, url.pathname) ?? {}, query: Object.fromEntries(url.searchParams), page: reactive({ loading: false, error: null, stale: Boolean(newest), update: updating }) })
  const done = R.loader ? K.net.loadData(p, doc, pending) : Promise.resolve()
  p.o = instance(document.querySelector(MAIN), R.page, null)
  whole = 1
  flush()
  return done
}

let booted = 0
const idle = self.requestIdleCallback ?? setTimeout

let snap = null
try {
  const s = build && JSON.parse(sessionStorage.getItem('pragma:swap'))
  if (s) sessionStorage.removeItem('pragma:swap')
  if (s?.v === 1 && s.url === location.pathname + location.search && Date.now() - s.at < 6e5) snap = s
} catch {}

export function start(R, applyBlockCss) {
  if (applyBlockCss) R.applyBlockCss = applyBlockCss
  install(R.use)
  if (booted) return
  booted = 1
  if (build) self.__pragmaBooted = 1, watchHidden(), watchImports()
  if (!snap) return boot(R)
  swaps().then(m => {
    const after = m.restore(api, snap)
    boot(R)
    loaded.then(after)
  }, () => boot(R))
}

function boot(R) {
  const url = new URL(location.href), net = K.net
  const pending = R.loader && !R.ssr ? self.__pd ?? net.fetchData(url) : undefined
  const layoutDone = R.layout ? net.loadLayout(R.ssr ? null : self.__pl ?? net.fetchLayout(url), document) : null
  self.__pd = self.__pl = null
  loaded = Promise.all([enter(R, url, document, pending), layoutDone]).catch(() => {})
  idle(() => {
    quiet(logs)()
    quiet(router)()
    // Loaded in idle so swap.js is in memory before a deploy removes its chunk.
    if (build) quiet(swaps)()
  })
}
