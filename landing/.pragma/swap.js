import { MAIN, KEY, sameKind } from './contract.js'

const SWAP = 'pragma:swap', GUARD = 'pragma:reloaded', REPLAY_MS = 90e3
const FIELDS = 'input:not([type=password]):not([type=file]):not([type=hidden]), textarea, select'

function field(t, k) {
  const d = Object.getOwnPropertyDescriptor(t, k)
  return d && 'value' in d && typeof d.value !== 'function' ? d : null
}

function plain(t) {
  const o = {}
  for (const k of Object.keys(t)) {
    const d = field(t, k)
    if (d) o[k] = d.value
  }
  return o
}

function compKey(el) {
  const name = el.getAttribute('data-c'), scope = el.parentElement?.closest(`[${KEY}]`)
  let i = 0
  for (const x of (scope ?? document).querySelectorAll(`[data-c="${CSS.escape(name)}"]`)) {
    if (x === el) break
    i++
  }
  return `${name}@${scope?.getAttribute(KEY) ?? ''}#${i}`
}
function elKey(el) {
  if (el.id) return ['#' + CSS.escape(el.id), 0]
  const b = el.getAttribute('data-b')
  const sel = b ? `[data-b="${CSS.escape(b)}"]` : el.localName + (el.name ? `[name="${CSS.escape(el.name)}"]` : '')
  return [sel, [...document.querySelectorAll(sel)].indexOf(el)]
}
const find = ([sel, i]) => document.querySelectorAll(sel)[i] ?? null

const checks = el => el.type === 'checkbox' || el.type === 'radio'
const dirty = el =>
  el.localName === 'select' ? [...el.options].some(o => o.selected !== o.defaultSelected)
  : checks(el) ? el.checked !== el.defaultChecked
  : el.value !== el.defaultValue

export function save(api, it, to = location.href) {
  const u = new URL(to, location.href), here = u.pathname + u.search === location.pathname + location.search
  const s = { v: 1, url: u.pathname + u.search, at: Date.now(), stores: {} }
  for (const n in api.shared) s.stores[n] = plain(api.shared[n])
  const cur = api.cur
  if (here && cur) {
    s.page = plain(cur.o.target)
    s.comps = {}
    for (const o of api.mounted) if (o !== cur.o && o.el.isConnected && o.el.hasAttribute('data-c')) s.comps[compKey(o.el)] = plain(o.target)
    s.fields = []
    for (const el of document.querySelectorAll(FIELDS)) if (dirty(el)) s.fields.push([elKey(el), checks(el) ? el.checked : el.value])
    const f = document.activeElement
    if (f && f !== document.body) s.focus = [elKey(f), f.selectionStart ?? null, f.selectionEnd ?? null]
    s.scroll = [scrollX, scrollY]
    const e = it?.e
    if (e && it.el.isConnected) s.replay = { el: elKey(it.el), type: e.type, key: e.key, code: e.code, mods: [e.shiftKey, e.ctrlKey, e.altKey, e.metaKey] }
  }
  try { sessionStorage.setItem(SWAP, JSON.stringify(s)) } catch {}
}

export function reload(api, it, force) {
  const to = api.next
  try {
    const g = JSON.parse(sessionStorage.getItem(GUARD))
    if (!force && g && (g.to === to || Date.now() - g.at < 30e3)) return notice(api), false
    sessionStorage.setItem(GUARD, JSON.stringify({ to, at: Date.now() }))
  } catch {
    if (!force) return notice(api), false
  }
  save(api, it)
  location.reload()
  return true
}

export function restore(api, snap) {
  api.adopt = (target, el, store) => {
    const saved = store ? snap.stores?.[store] : el.matches(MAIN) ? snap.page : el.hasAttribute('data-c') ? snap.comps?.[compKey(el)] : null
    if (!saved) return
    for (const k in saved) {
      const d = field(target, k)
      if (d && sameKind(d.value, saved[k])) target[k] = saved[k]
    }
  }
  return () => requestAnimationFrame(() => {
    api.adopt = null
    for (const [k, v] of snap.fields ?? []) {
      const el = find(k)
      if (!el) continue
      if (typeof v === 'boolean') el.checked = v
      else el.value = v
    }
    if (snap.focus) {
      const [k, a, b] = snap.focus, el = find(k)
      el?.focus({ preventScroll: true })
      if (a != null) try { el?.setSelectionRange(a, b) } catch {}
    }
    if (snap.scroll) scrollTo(...snap.scroll)
    replay(snap)
  })
}

function replay(snap) {
  const r = snap.replay
  if (!r || Date.now() - snap.at > REPLAY_MS) return
  const el = find(r.el)
  if (!el || el.disabled) return
  const [shiftKey, ctrlKey, altKey, metaKey] = r.mods
  if (r.type === 'submit') el.requestSubmit?.()
  else if (r.type === 'click') el.click()
  else if (r.type === 'keydown' || r.type === 'keyup') el.dispatchEvent(new KeyboardEvent(r.type, { key: r.key, code: r.code, shiftKey, ctrlKey, altKey, metaKey, bubbles: true, cancelable: true }))
}

let shown = false
export function notice(api) {
  if (api.mode === 'off' || shown) return
  shown = true
  api.update()
  dispatchEvent(new CustomEvent('pragma:update', { detail: { build: api.next, reload: () => reload(api, null, true) } }))
  if (api.mode === 'popup') popup(api)
}

const TEXT = {
  pt: ['Nova versão disponível', 'Atualizar', 'Atualizando…', 'Fechar', 'Seu texto continua aqui'],
  es: ['Nueva versión disponible', 'Actualizar', 'Actualizando…', 'Cerrar', 'Tu texto sigue aquí'],
  en: ['A new version is available', 'Reload', 'Reloading…', 'Dismiss', 'Your text stays here'],
}

const U = '[data-pragma-update]'
const CSS_TEXT = `${U}{--bg:#17171a;--fg:#f4f4f5;--muted:#a1a1aa;--line:rgb(255 255 255/.1);--accent:#5eead4;--out:cubic-bezier(.16,1,.3,1);position:fixed;z-index:2147483647;inset:auto 16px max(16px,env(safe-area-inset-bottom)) auto;max-width:calc(100vw - 32px);box-sizing:border-box;display:flex;align-items:center;gap:10px;padding:6px 6px 6px 14px;border-radius:12px;background:var(--bg);color:var(--fg);font:500 14px/1.35 system-ui,-apple-system,"Segoe UI",sans-serif;box-shadow:inset 0 0 0 1px var(--line),0 14px 34px -12px rgb(0 0 0/.5),0 2px 6px rgb(0 0 0/.16);transition:opacity .24s var(--out),translate .44s var(--out),scale .44s var(--out),filter .44s var(--out)}
@starting-style{${U}{opacity:0;translate:0 14px;scale:.97;filter:blur(4px)}}
${U}[data-leaving]{opacity:0;translate:0 8px;scale:.98;transition-duration:.16s;transition-timing-function:cubic-bezier(.4,0,1,1)}
${U} .pragma-u-dot{flex:none;width:8px;height:8px;border-radius:50%;background:var(--accent)}
${U} .pragma-u-say{min-width:0;padding-inline-end:2px;text-wrap:pretty}
${U} button{all:unset;box-sizing:border-box;cursor:pointer;border-radius:8px;transition:background-color .15s,color .15s,scale .1s}
${U} button:active{scale:.97}
${U} button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
${U} .pragma-u-act{display:inline-flex;align-items:center;gap:8px;padding:7px 12px;background:var(--fg);color:var(--bg);font-weight:600;white-space:nowrap}
${U} .pragma-u-act:hover{background:#fff}
${U} .pragma-u-act[aria-busy="true"]{cursor:progress;background:rgb(244 244 245/.85)}
${U} .pragma-u-spin{width:12px;height:12px;border-radius:50%;border:2px solid currentColor;border-right-color:transparent;animation:pragma-spin .7s linear infinite}
${U} .pragma-u-x{display:grid;place-items:center;width:30px;height:30px;color:var(--muted)}
${U} .pragma-u-x:hover{color:var(--fg);background:rgb(255 255 255/.08)}
${U} [hidden]{display:none!important}
@keyframes pragma-spin{to{rotate:1turn}}
@media (prefers-reduced-motion:reduce){${U}{transition:opacity .2s}@starting-style{${U}{opacity:0;translate:none;scale:none;filter:none}}${U}[data-leaving]{translate:none;scale:none}${U} .pragma-u-spin{animation-duration:1.6s}}`

const X = '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/></svg>'

function popup(api) {
  const [say, act, busy, dismiss, kept] = TEXT[document.documentElement.lang.slice(0, 2).toLowerCase()] ?? TEXT.en
  if (!document.querySelector('style[data-pragma-update-css]')) {
    const css = document.createElement('style')
    css.setAttribute('data-pragma-update-css', '')
    css.textContent = CSS_TEXT
    document.head.append(css)
  }
  const box = document.createElement('div')
  box.setAttribute('data-pragma-update', '')
  box.setAttribute('role', 'region')
  box.setAttribute('aria-label', say)
  box.innerHTML = '<span class="pragma-u-dot" aria-hidden="true"></span><span class="pragma-u-say" role="status"></span><button type="button" class="pragma-u-act"></button><button type="button" class="pragma-u-x"></button>'
  const [, text, go, x] = box.children
  go.textContent = act
  x.setAttribute('aria-label', dismiss)
  x.innerHTML = X
  const leave = () => {
    box.setAttribute('data-leaving', '')
    box.addEventListener('transitionend', () => box.remove(), { once: true })
    setTimeout(() => box.remove(), 300)
  }
  go.onclick = () => {
    go.setAttribute('aria-busy', 'true')
    go.innerHTML = `<span class="pragma-u-spin" aria-hidden="true"></span>${busy}`
    x.hidden = true
    text.textContent = kept
    reload(api, null, true)
  }
  x.onclick = leave
  box.addEventListener('keydown', e => e.key === 'Escape' && leave())
  document.body.append(box)
  // The live region exists before its text, so screen readers announce it.
  requestAnimationFrame(() => { text.textContent = say })
}
