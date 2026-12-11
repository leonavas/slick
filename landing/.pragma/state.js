import { isPlain } from './contract.js'

const proxies = new WeakMap(), raws = new WeakMap()
export const S = { n() {}, c: null, u: null }
const undo = (t, k) => S.u && t !== S.c && S.u.push([t, k, Object.hasOwn(t, k), t[k]])

let reads = new WeakMap(), reader = null
export const readBy = r => { reader = r }
export const forgetReads = () => { reads = new WeakMap() }
export const readers = (t, k) => reads.get(t)?.get(k)

function track(t, k) {
  if (reader === null || typeof k === 'symbol') return
  let m = reads.get(t)
  if (!m) reads.set(t, (m = new Map()))
  const s = m.get(k)
  s ? s.add(reader) : m.set(k, new Set([reader]))
}

const handler = {
  get(t, k, r) {
    track(t, k)
    const v = Reflect.get(t, k, r)
    return typeof k === 'symbol' ? v : reactive(v)
  },
  has(t, k) {
    track(t, k)
    return k in t
  },
  set(t, k, v) {
    v = raws.get(v) ?? v
    const had = Object.hasOwn(t, k), old = t[k], d = Object.getOwnPropertyDescriptor(t, k)
    if (d?.get && !d.set) throw new TypeError(`pragma: "${String(k)}" is a prop and props are read-only`)
    undo(t, k)
    t[k] = v
    if (t !== S.c && (!had || old !== v || (Array.isArray(t) && k === 'length'))) S.n(t, k)
    return true
  },
  deleteProperty(t, k) {
    const had = Object.hasOwn(t, k)
    if (had) undo(t, k)
    delete t[k]
    if (had) S.n(t, k)
    return true
  },
}

export function reactive(v) {
  if (v === null || typeof v !== 'object' || raws.has(v) || !isPlain(v)) return v
  let p = proxies.get(v)
  if (!p) proxies.set(v, (p = new Proxy(v, handler))), raws.set(p, v)
  return p
}

export function create(t, fn) {
  const o = S.c
  S.c = t
  try { return fn() } finally { S.c = o }
}

export function rollback(log) {
  for (let i = log.length - 1; i >= 0; i--) {
    const [t, k, had, old] = log[i]
    if (had) t[k] = old
    else delete t[k]
  }
}
