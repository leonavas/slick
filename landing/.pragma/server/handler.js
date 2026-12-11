import { renderPage, renderHead } from './render.js'
import { createLogger, flush, fromClient, messageOf, minSeverity, newSpanId, newTraceId, parseTraceparent, resourceFrom } from './log.js'
import { createPlatform } from './platform.js'
import { createCookies } from './cookies.js'
import { HttpError, Redirect } from './http.js'
import { ASSETS, DATA_ID, IMMUTABLE, MANIFEST, OTEL, PRAGMA, apiTarget, matchRoute, pageUrl, sortRoutes } from '../contract.js'

const OTEL_MAX_BYTES = 256 * 1024
const MARKDOWN_CACHE_SIZE = 1000

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })

const fail = (message, status) => json({ error: { message } }, status)

const plain = (body, status, headers) => new Response(body, { status, headers: { ...headers, 'content-type': 'text/plain; charset=utf-8' } })
const reads = (request) => request.method === 'GET' || request.method === 'HEAD'
const bodyFor = (request, body) => (request.method === 'HEAD' ? null : body)

export function prefersMarkdown(accept) {
  let markdown = 0
  let html = 0
  for (const part of (accept ?? '').split(',')) {
    const [name, ...params] = part.split(';').map((s) => s.trim().toLowerCase())
    const q = params.find((p) => p.startsWith('q='))
    const value = q ? Number(q.slice(2)) || 0 : 1
    if (name === 'text/markdown') markdown = Math.max(markdown, value)
    else if (name === 'text/html') html = Math.max(html, value)
  }
  return markdown > 0 && markdown >= html
}

function withVary(res) {
  const out = new Response(res.body, res)
  out.headers.append('vary', 'Accept')
  return out
}

function immutable(res) {
  if (res.headers.get('cache-control') === IMMUTABLE) return res
  const out = new Response(res.body, res)
  out.headers.set('cache-control', IMMUTABLE)
  return out
}

function asMarkdown(res) {
  if (res.status !== 200) return res
  const out = new Response(res.body, res)
  out.headers.set('content-type', 'text/markdown; charset=utf-8')
  return out
}

async function findMarkdown(path, request, env) {
  for (const file of path ? [`${path}.md`, `${path}/index.md`] : ['/index.md']) {
    const res = await env.ASSETS.fetch(new Request(new URL(file, request.url), { method: 'HEAD' }))
    if (res.ok && !res.headers.get('content-type')?.startsWith('text/html')) return file
  }
  return null
}

function later(promise, ctx) {
  if (ctx?.waitUntil) ctx.waitUntil(promise)
  else return promise
}

const splice = (html, open, end, body) => html.slice(0, open.index + open[0].length) + body + html.slice(end)

export function createHandler({ routes, middleware, service, layout, build = '' }) {
  const table = sortRoutes(routes)
  const markdownFiles = new Map()
  let manifest

  function markdownFor(path, request, env) {
    const key = path.replace(/\/+$/, '')
    let found = markdownFiles.get(key)
    if (!found) {
      if (markdownFiles.size >= MARKDOWN_CACHE_SIZE) markdownFiles.clear()
      found = findMarkdown(key, request, env).catch(() => null)
      markdownFiles.set(key, found)
    }
    return found
  }

  async function notFoundPage(request, env) {
    if (!env.ASSETS) return null
    const missing = await env.ASSETS.fetch(new Request(new URL('/_404', request.url), { headers: request.headers }))
    if (!missing.ok) return null
    return new Response(bodyFor(request, missing.body), { status: 404, headers: missing.headers })
  }

  function pages(request, env) {
    manifest ??= env.ASSETS.fetch(new Request(new URL(MANIFEST, request.url)))
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then(sortRoutes)
      .catch(() => {
        manifest = null
        return []
      })
    return manifest
  }

  async function asset(request, env) {
    let res = await env.ASSETS.fetch(request)
    if (new URL(request.url).pathname.startsWith(ASSETS)) {
      const to = res.status >= 301 && res.status <= 308 && res.headers.get('location')
      if (to && new URL(to, request.url).pathname.startsWith(ASSETS)) {
        request = new Request(new URL(to, request.url), request)
        res = await env.ASSETS.fetch(request)
      }
      for (const ms of [150, 400]) {
        if (res.status !== 503) break
        await new Promise(r => setTimeout(r, ms))
        res = await env.ASSETS.fetch(request)
      }
      if (res.ok || res.status === 304) return immutable(res)
      if (res.status === 416) return res
      const headers = { 'cache-control': 'no-store' }
      if (build) headers['x-pragma-build'] = build
      if (res.status === 503) headers['retry-after'] = '1'
      return new Response(null, { status: res.status === 503 ? 503 : 404, headers })
    }
    if (res.status !== 404 || !reads(request)) return res
    // Workers assets serve pages at clean URLs and redirect a raw /shop/[id].html: fetch the encoded clean URL.
    const m = matchRoute(await pages(request, env), new URL(request.url).pathname)
    if (m?.route.html && !m.route.ssr) {
      const page = await env.ASSETS.fetch(new Request(new URL(pageUrl(m.route.html), request.url), request))
      if (page.ok) return page
    }
    return (await notFoundPage(request, env)) ?? res
  }

  return {
    async fetch(request, env = {}, ctx) {
      const url = new URL(request.url)
      const path = url.pathname
      if (path === OTEL) return ingest(request, env, ctx)
      if (build && path === PRAGMA + 'build.json') return new Response(JSON.stringify({ build }), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-pragma-build': build } })

      const api = apiTarget(path)
      let kind = api?.kind ?? null
      const target = api?.target ?? path
      const m = matchRoute(table, target)
      if (!kind && m?.route.endpoint) kind = 'endpoint'
      else if (!kind && reads(request)) kind = 'page'
      const md = kind === 'page' && env.ASSETS && !/\.[^/]*$/.test(path) ? await markdownFor(path, request, env) : null
      if (kind === 'page' && (path.endsWith('.html') || !m?.route.ssr)) kind = null
      const guarded = Boolean(middleware) && !path.startsWith(ASSETS) && !path.startsWith(PRAGMA)
      if (!kind && !guarded) return dispatch()

      const isApi = api !== null
      const client = request.headers.get('x-pragma-build')
      const skewed = Boolean(build && client && client !== build)
      const start = performance.now()
      const parent = parseTraceparent(request.headers.get('traceparent'))
      const log = createLogger({
        resource: resourceFrom(env, service),
        traceId: parent?.traceId ?? newTraceId(),
        spanId: newSpanId(),
        min: minSeverity(env),
      })
      const targetUrl = new URL(url.origin + target + url.search)
      const { cookies, setCookieLines } = createCookies(request, targetUrl)
      const headers = new Map()
      const event = {
        request,
        url: targetUrl,
        params: m?.params ?? {},
        query: Object.fromEntries(url.searchParams),
        env,
        log,
        cookies,
        locals: {},
        ...createPlatform(env),
        setHeaders(values) {
          for (const [key, value] of Object.entries(values ?? {})) {
            const name = key.toLowerCase()
            if (name === 'set-cookie') throw new Error('setHeaders cannot set set-cookie; use cookies.set(name, value, options)')
            headers.set(name, String(value))
          }
        },
        waitUntil(promise) {
          const tracked = Promise.resolve(promise)
            .catch((err) => log.error('waitUntil failed', err))
            .then(() => flush(log.records.splice(0), env))
          if (ctx?.waitUntil) ctx.waitUntil(tracked)
        },
      }

      async function serveFile() {
        if (!env.ASSETS) return new Response('Not found', { status: 404 })
        const res = await asset(request, env)
        if (path.endsWith('.md')) return asMarkdown(res)
        return md ? withVary(res) : res
      }

      async function dispatch() {
        if (md && prefersMarkdown(request.headers.get('accept'))) {
          return withVary(asMarkdown(await env.ASSETS.fetch(new Request(new URL(md, request.url), request))))
        }
        if (kind === 'data') return data(m, event, skewed)
        if (kind === 'layout') return layoutData(layout, event)
        if (kind === 'action') return action(m, api.action, event, skewed)
        if (kind === 'endpoint') return endpoint(m, event)
        if (kind === 'page') {
          const res = await page(m, event, layout)
          return md ? withVary(res) : res
        }
        return serveFile()
      }

      async function failure(err) {
        if (err instanceof Redirect) {
          if (isApi) return json({ redirect: { status: err.status, location: err.location } })
          return new Response(null, { status: err.status, headers: { location: err.location } })
        }
        const jsonError = isApi || kind === 'endpoint'
        if (err instanceof HttpError) {
          if (jsonError) return json({ error: err.body }, err.status)
          if (err.status === 404) {
            const missing = await notFoundPage(request, env)
            if (missing) return missing
          }
          return plain(bodyFor(request, err.body.message), err.status)
        }
        const message = messageOf(err)
        log.error(message, err)
        if (jsonError) return fail(message, 500)
        return plain('Internal error', 500)
      }

      const resolve = () => dispatch().catch(failure)
      let res = kind === 'action' ? refuseAction(request) : null
      if (!res && guarded) {
        let pending
        try {
          res = await middleware({ ...event, next: () => (pending ??= resolve()) })
          if (!(res instanceof Response)) throw new Error('routes/_middleware.server.js: handle must return a Response; return next() or a Response')
        } catch (err) {
          res = await failure(err)
        }
      } else if (!res) {
        res = await resolve()
      }
      if (build && (isApi || kind === 'page')) headers.set('x-pragma-build', build)
      res = finish(res, { api: isApi, headers, cookies: setCookieLines() })

      const status = res.status
      if (kind) {
        const attrs = {
          'http.request.method': request.method,
          'url.path': path,
          'http.response.status_code': status,
          'http.server.request.duration': (performance.now() - start) / 1000,
        }
        if (m) attrs['http.route'] = m.route.pattern
        if (status >= 500) attrs['error.type'] = String(status)
        log[status >= 500 ? 'error' : 'info'](`${request.method} ${m?.route.pattern ?? path}`, attrs)
      }
      await later(flush(log.records.splice(0), env), ctx)
      return res
    },
  }
}

function finish(res, { api, headers, cookies }) {
  const location = res.headers.get('location')
  if (api && res.status >= 300 && res.status < 400 && location) {
    res = json({ redirect: { status: res.status, location } })
  }
  if (!headers.size && !cookies.length) return res
  const apply = (target) => {
    for (const [name, value] of headers) target.headers.set(name, value)
    for (const line of cookies) target.headers.append('set-cookie', line)
    return target
  }
  try {
    return apply(res)
  } catch {
    try {
      return apply(new Response(res.body, { status: res.status, statusText: res.statusText, headers: res.headers, webSocket: res.webSocket }))
    } catch {
      return res
    }
  }
}

const stale = () => json({ error: { code: 'stale', message: 'The app was updated' } }, 409)

async function data(m, event, skewed) {
  if (!reads(event.request)) return fail('Method not allowed', 405)
  const load = m?.route.server?.load
  if (!load) return skewed ? stale() : fail('Route has no data', 404)
  return json({ data: (await load(event)) ?? null })
}

async function layoutData(layout, event) {
  if (!reads(event.request)) return fail('Method not allowed', 405)
  if (!layout?.load) return fail('The app has no routes/_layout.server.js', 404)
  return json({ layout: (await layout.load(event)) ?? null })
}

function sameOrigin(request) {
  const site = request.headers.get('sec-fetch-site')
  if (site) return site === 'same-origin' || site === 'none'
  const origin = request.headers.get('origin')
  if (!origin) return true
  try {
    return new URL(origin).host === new URL(request.url).host
  } catch {
    return false
  }
}

function refuseAction(request) {
  if (request.method !== 'POST') return null
  if (!sameOrigin(request)) return fail('Cross-origin action requests are not allowed', 403)
  const type = (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  if (type !== 'application/json') return fail('Action requests must send Content-Type: application/json', 415)
  return null
}

async function action(m, name, event, skewed) {
  const { request } = event
  if (request.method !== 'POST') return fail('Method not allowed', 405)
  let decoded
  try {
    decoded = decodeURIComponent(name)
  } catch {
    return fail('Unknown action', 404)
  }
  const actions = m?.route.server?.actions
  if (!actions || !Object.hasOwn(actions, decoded) || typeof actions[decoded] !== 'function') {
    return skewed ? stale() : fail(`Unknown action: ${decoded}`, 404)
  }
  let input = null
  const text = await request.text()
  if (text) {
    try {
      input = JSON.parse(text)
    } catch {
      return fail('Action body is not valid JSON', 400)
    }
  }
  const result = await actions[decoded]({ ...event, input })
  return result instanceof Response ? result : json(result ?? null)
}

const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']

async function endpoint(m, event) {
  const { route } = m
  const method = event.request.method
  const handlers = route.endpoint
  const headFromGet = method === 'HEAD' && typeof handlers.HEAD !== 'function' && typeof handlers.GET === 'function'
  const handle = headFromGet ? handlers.GET : METHODS.includes(method) && handlers[method]
  if (typeof handle !== 'function') {
    const allow = METHODS.filter((name) => typeof handlers[name] === 'function' || (name === 'HEAD' && typeof handlers.GET === 'function'))
    return plain('Method not allowed', 405, { allow: allow.join(', ') })
  }
  const res = await handle(event)
  if (!(res instanceof Response)) {
    const got = res === null ? 'null' : Array.isArray(res) ? 'an array' : typeof res
    throw new Error(`${route.file ?? route.pattern}: ${method} returned ${got}; an endpoint must return a Response. Page data comes from load, writes from actions (.pragma/docs/data.md)`)
  }
  return headFromGet ? new Response(null, res) : res
}

const REL = /\brel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i
const HREF = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i

function attrValue(attrs, re) {
  const m = re.exec(attrs)
  return (m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim()
}

export function earlyHints(html) {
  if (!html) return null
  const hints = new Set()
  for (const [, attrs] of html.matchAll(/<link\b([^>]*)>/gi)) {
    const href = attrValue(attrs, HREF)
    if (!href || /[>\r\n]/.test(href) || attrValue(attrs, REL).toLowerCase() !== 'stylesheet') continue
    hints.add(`<${href}>; rel=preload; as=style`)
  }
  return hints.size ? [...hints].join(', ') : null
}

const loaded = new Map()
const loadScript = mod => {
  if (typeof mod !== 'function') return mod
  if (!loaded.has(mod)) loaded.set(mod, mod().catch(() => undefined))
  return loaded.get(mod)
}
const loadScripts = async (mods = {}) => Object.fromEntries(await Promise.all(Object.entries(mods).map(async ([id, mod]) => [id, await loadScript(mod)])))

async function page(m, event, layout) {
  const { route, params } = m
  const { request, query, log } = event
  let payload
  let body
  let status = 200
  const scope = { data: null, layout: null, params, query, page: { loading: false, error: null } }
  try {
    const [value, shared] = await Promise.all([route.server?.load ? route.server.load(event) : null, layout?.load ? layout.load(event) : null])
    payload = layout?.load ? { data: value ?? null, layout: shared ?? null } : { data: value ?? null }
    scope.data = payload.data
    scope.layout = payload.layout ?? null
    const [script, components] = await Promise.all([loadScript(route.page), loadScripts(route.components)])
    body = renderPage(route.template, scope, { page: script, components, log })
  } catch (err) {
    if (err instanceof Redirect) throw err
    if (err instanceof HttpError) {
      payload = { error: { ...err.body, status: err.status } }
      status = err.status
    } else {
      const message = messageOf(err)
      log.error(message, err)
      payload = { error: { message, status: 500 } }
      status = 500
    }
    body = undefined
    if (route.whole) body = renderError(route, scope, payload.error, log)
  }
  const html = route.whole ? wholeShell(route.shell, body, scope) : shellWith(route.shell, body, payload, scope)
  const headers = new Headers({ 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-cache' })
  if (status === 200) {
    const link = earlyHints(html)
    if (link) headers.set('link', link)
  }
  return new Response(bodyFor(request, html), { status, headers })
}

function renderError(route, scope, error, log) {
  scope.page = { loading: false, error }
  try {
    return renderPage(route.template, scope, { log })
  } catch {
    throw new HttpError(error.status, error)
  }
}

function wholeShell(shell, body, scope) {
  const html = renderHead(shell, scope)
  const open = /<body\b[^>]*>/.exec(html)
  const end = open ? html.lastIndexOf('</body>') : -1
  if (end < 0) throw new Error('shell has no <body>…</body>')
  return splice(html, open, end, body)
}

function shellWith(shell, body, payload, scope) {
  let html = renderHead(shell, scope)
  if (body !== undefined) {
    const open = /<main\b[^>]*\bdata-page\b[^>]*>/.exec(html)
    const end = open ? html.indexOf('</main>', open.index) : -1
    if (end < 0) throw new Error('shell has no <main data-page>…</main>')
    html = splice(html, open, end, body)
  }
  const script = `<script type="application/json" id="${DATA_ID}">${JSON.stringify(payload).replace(/</g, '\\u003c')}</script>`
  const i = html.lastIndexOf('</body>')
  return i < 0 ? html + script : html.slice(0, i) + script + html.slice(i)
}

async function ingest(request, env, ctx) {
  if (request.method !== 'POST') return fail('Method not allowed', 405)
  if (Number(request.headers.get('content-length') ?? 0) > OTEL_MAX_BYTES) return fail('Batch too large', 413)
  const text = await request.text()
  if (text.length > OTEL_MAX_BYTES) return fail('Batch too large', 413)
  let records
  try {
    records = fromClient(JSON.parse(text))
  } catch {
    return fail('Invalid log batch', 400)
  }
  await later(flush(records, env), ctx)
  return new Response(null, { status: 204 })
}
