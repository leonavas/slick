# Data: load, server actions, skeleton, SSR, middleware, endpoints

| File | Export | Purpose |
|---|---|---|
| `x.server.js` | `load(context)` | Return value becomes `data` in HTML and page `<script>`. |
| `x.server.js` | `actions.name({ input, ...context })` | Invoked via `call('name', input)` or `stream('name', input)` from `'pragma'`. |
| `x.server.js` | `ssr = true` | Renders `data` into the first HTML (SEO, link previews, LCP). |
| `x.server.js` without `x.html` | `GET`, `POST`, `PUT`, `PATCH`, `DELETE` | Endpoint: returns a `Response` (files, streams, webhooks, WebSockets). |
| `routes/_middleware.server.js` | `handle({ ...context, next })` | Runs before every request. |
| `_name.server.js` | helpers | Private to the folder; imported only by `.server.js` files. |

`routes/shop/[id].server.js`:
```js
import { findProduct } from './_catalog.server.js'

const likes = new Map()

export async function load({ params }) {
  return { product: findProduct(params.id) }
}

export const actions = {
  async like({ params, log }) {
    const total = (likes.get(params.id) ?? 0) + 1
    likes.set(params.id, total)
    log.info('product liked', { 'product.id': params.id })
    return { likes: total }
  },
}
```

`<script>` of `routes/shop/[id].html`:
```html
<script>
  import { data, params, call, log } from 'pragma'

  let sending = false
  let error = ''

  async function like() {
    sending = true
    try {
      data.product.likes = (await call('like')).likes
    } catch (failure) {
      log.error('product like failed', { 'product.id': params.id, 'exception.message': failure.message })
      error = 'Could not save right now.'
    } finally {
      sending = false
    }
  }
</script>
```

`data` is reactive: assigning `data.product.likes` updates the page.

`call` and `stream` run an action of the current page's `.server.js`. A component that calls `call('like')` needs `like` in the actions of every route that shows it; otherwise `pragma check` reports `js/unknown-action` at the call.

## Action requests: same origin, JSON only

`POST /_action/...` (`call` and `stream`) is protected against CSRF with no config:

- `Sec-Fetch-Site: cross-site` or `same-site` → 403. `same-origin` and `none` pass.
- Without `Sec-Fetch-Site`, an `Origin` whose host is not the request host → 403.
- Without both headers (curl, scripts, agents) the request passes. Authenticate those in middleware or in the action.
- `Content-Type` other than `application/json` → 415. `call` and `stream` send it; a raw client must send it too: `curl -X POST -H 'content-type: application/json' -d '{"qty":2}' $URL/_action/shop/7/like`.
- Both checks run before middleware. Endpoints are not checked: check `Origin` yourself in an endpoint that writes.
- Behind a proxy, keep the original `Host` header (for example nginx `proxy_set_header Host $host;`). Browsers without `Sec-Fetch-Site` fall back to the `Origin` check, which compares with that host.

## Server context

`load`, actions, endpoints, and middleware receive one context object:

| Key | Value |
|---|---|
| `request` | The `Request`. |
| `url` | Page URL as a `URL`. For `/_data` and `/_action` requests it is the page path, not the internal path. |
| `params`, `query` | Route params and query, as strings. |
| `env`, `db`, `kv`, `files` | Bindings and secrets (`cli.md`, Deploy). |
| `log` | Server logger (`logs.md`). |
| `cookies` | `get(name)`, `getAll()`, `set(name, value, options)`, `delete(name, options)`. |
| `locals` | Object for the request. Middleware fills it (`locals.user`); `load` and actions read it. |
| `setHeaders({ name: value })` | Adds headers to the response. Use `cookies.set` for cookies. |
| `waitUntil(promise)` | Work after the response (email, audit). Workers: `ctx.waitUntil`. Node: runs in the background and logs a rejection. |

`cookies.set` defaults: `path: '/'`, `httpOnly: true`, `sameSite: 'lax'`, `secure: true` (not on plain `http://localhost`). Options: `maxAge` (seconds), `expires`, `path`, `domain`, `httpOnly`, `secure`, `sameSite`, `partitioned`. `__Host-` names always get `Secure` and `Path=/` and reject `domain`. Cookies and headers apply to the response that goes out, also a `Response` you return.

## Redirects and errors

```js
import { redirect, error } from 'pragma/server'

export async function load({ locals, params }) {
  if (!locals.user) redirect(303, '/login')
  const order = await findOrder(params.id)
  if (!order) error(404, 'Order not found')
  return { order }
}
```

- `redirect(status, location)`: status 301, 302, 303, 307, or 308. Use 303 after an action.
- `error(status, body)`: status 400-599. `body` is a message string or an object with `message`.
- Both throw. Use them in `load`, actions, endpoints, and middleware. `'pragma/server'` works only in `.server.js` files.

| Request | `redirect` | `error` |
|---|---|---|
| Page load (`/_data`) or `call()` (`/_action`) | HTTP 200 `{"redirect":{"status":303,"location":"/x"}}`; the browser navigates. | Its status with `{"error": body}`; `page.error` or `call()` throws. |
| Full page (SSR or prebuilt page behind middleware) | Real 30x with `Location`. | SSR page: its status with `page.error`. Otherwise 404 serves `_404.html`, other statuses a plain text response. |
| Endpoint | Real 30x with `Location`. | Its status with `{"error": body}`. |

## Middleware

`routes/_middleware.server.js` (one per app) runs before every request: pages (also prebuilt ones), `/_data`, `/_action`, and endpoints. It does not run for `/assets/*`, `/_pragma/*`, and `/_otel`. It does not run for an action request refused with 403 or 415.

```js
import { redirect } from 'pragma/server'
import { findSession } from './_session.server.js'

export async function handle({ url, cookies, locals, env, next }) {
  locals.user = await findSession(env, cookies.get('__Host-session'))
  if (url.pathname.startsWith('/app') && !locals.user) redirect(303, '/login')
  const response = await next()
  response.headers.set('x-frame-options', 'DENY')
  return response
}
```

- `next()` returns the `Response`. Return it, change it, or return another `Response`.
- Check `url.pathname` to choose the protected paths. `url` is the page path also for `/_data` and `/_action`.
- A redirect also works for client navigation: the router goes to the final URL, so the address bar shows `/login`.

## Endpoints

A `.server.js` without a sibling `.html` is an endpoint. `routes/files/[name].server.js` serves `/files/:name` with the same param rules as pages.

```js
import { error } from 'pragma/server'

export async function GET({ params, files, request }) {
  if (!files) error(503, 'File storage unavailable')
  const ranged = request.headers.has('range')
  const file = await files.get(params.name, ranged ? { range: request.headers } : undefined)
  if (!file) error(404, 'File not found')
  const headers = new Headers({
    'content-type': file.httpMetadata?.contentType ?? 'application/octet-stream',
    'accept-ranges': 'bytes',
    'etag': file.httpEtag
  })
  if (ranged && file.range) {
    const suffix = typeof file.range.suffix === 'number'
    const offset = suffix ? file.size - file.range.suffix : (file.range.offset ?? 0)
    const length = suffix ? file.range.suffix : (file.range.length ?? file.size - offset)
    headers.set('content-range', `bytes ${offset}-${offset + length - 1}/${file.size}`)
    headers.set('content-length', String(length))
    return new Response(file.body, { status: 206, headers })
  }
  headers.set('content-length', String(file.size))
  return new Response(file.body, { headers })
}
```

- A video or audio file needs this endpoint on Workers: Safari plays media only with `206` answers, and Workers static assets ignore `Range`. Each range form matters: `bytes=0-`, `bytes=100-199` and the suffix `bytes=-500`.

- Export only uppercase method handlers. `HEAD` uses `GET` without a body. Other methods get 405 with `Allow`.
- Every handler returns a `Response`: binary bodies, `206` ranges, `ReadableStream` streams, redirects.
- WebSocket: return `new Response(null, { status: 101, webSocket: client })` from `GET`. This works only on Workers (`wrangler dev`, deploy), not on Node (`pragma dev`, `pragma serve`).
- Do not use endpoints for page data or writes from your pages. Use `load` and actions. `Response.json(...)` in an endpoint gives the warning `app/endpoint-json`.

## Streaming from an action

An action can return a `Response`. Its body and headers reach the client untouched, so a `ReadableStream` (for example NDJSON lines) streams chunk by chunk:

```js
export const actions = {
  async ask({ input, env }) {
    const lines = await startAnswer(env, input.question)
    return new Response(lines, { headers: { 'content-type': 'application/x-ndjson' } })
  },
}
```

## Errors and redirects in the page

| Server result | `call` | `stream` | `load` |
|---|---|---|---|
| Value | Resolves to it | Yields it once | `data` |
| Error (4xx/5xx) | Throws `ActionError` | Throws `ActionError` | `page.error` (`status` + body fields) |
| Redirect | Navigates (new history entry), resolves to `undefined` | Navigates, yields nothing | Navigates, replaces the history entry |
| A deploy removed the action, or its chunk (`deploys.md`) | Reloads into the new build and replays the event: the promise never settles | Same | Reloads into the new build |

`ActionError` is an `Error` with `status` (HTTP status) and `body` (the error body the server sent, or its text). `message` is `body.message` when present.

When that reload is refused (one per new build), `call` and `stream` throw `StaleError` (`code: 'stale'`) and the update notice shows. Treat it as "the app was updated", not as "no connection" (`deploys.md`).

```js
async function book(day) {
  try {
    await call('book', { day })
  } catch (failure) {
    if (failure.status === 409) taken = failure.body.slots
    else error = failure.message
  }
}
```

- A redirect navigates before `call` resolves: do not read the result after a redirecting action.
- Show `page.error.message`; branch on `page.error.status` (`<if $notFound>` with `const notFound = () => page.error?.status === 404`).

## Reading a stream (NDJSON)

An action that returns a `Response` with `content-type: application/x-ndjson` streams one JSON value per line. Read it with `stream`:

```js
import { stream } from 'pragma'

let messages = []
let controller = null

async function send(text) {
  messages.push({ role: 'user', text }, { role: 'assistant', text: '' })
  const reply = messages.at(-1)
  controller = new AbortController()
  try {
    for await (const chunk of stream('chat', { text }, { signal: controller.signal })) {
      if (chunk.type === 'delta') reply.text += chunk.text
    }
  } catch (failure) {
    if (failure.name !== 'AbortError') reply.text = failure.message
  } finally {
    controller = null
  }
}

const stop = () => controller?.abort()
```

- Each line arrives as soon as the server writes it; `stream` handles lines split across chunks.
- Read the item back from state (`messages.at(-1)`) before writing to it: the object you pushed is not reactive.
- `controller.abort()` stops the request and throws `AbortError` in the loop. `break` also stops it.
- A JSON response (not NDJSON) yields its value once, or navigates if it is a redirect.

## Skeleton (page with `load`, without `ssr`)

```html
<h1 class="text-3xl font-semibold">Shop</h1>
<if page.loading>
  <ul aria-busy="true" aria-label="Loading products">
    <li class="skeleton h-48 rounded-2xl"></li>
  </ul>
</if>
<else-if page.error>
  <p role="alert">{page.error.message}</p>
</else-if>
<else>
  <ul>
    <for p in data.products key=p.id>
      <li class="card">{p.name}</li>
    </for>
  </ul>
</else>
```

Keep titles, back links, and filters outside `<if page.loading>`. Match the skeleton shape to the final content.

## Prebuilt HTML

Without `ssr`, `pragma build` still runs each page and component script once, without a request, so initial `let`s, props, derived values, and the `<if>`/`<for>` blocks they decide are in the prebuilt HTML (layout included). The first paint then shows the same thing as after boot. What depends on the request stays to the browser and fills at boot:

| At build, in a page or component script | Build behavior |
|---|---|
| Top-level `let`, props, derived functions, slot content | Rendered into the prebuilt HTML |
| `data`, `layout`, `params`, `query`, `page`, and the bindings that read them | Left to the browser |
| `shared`, `call`, `stream`, `navigate`, `open`, `close`, `confirm` | Script left to the browser |
| `Date`, `Math.random()`, `toLocaleString()`, `localeCompare()` | Script left to the browser (the value changes per visit and per locale) |
| Top-level `window`, `document`, `localStorage` | Script left to the browser |
| Imports of npm packages | Run at build (the client bundle of the package); a package that throws (DOM, `window`) leaves the script to the browser |
| Imports of `.pragma/` | Script left to the browser |
| `mount(el)`, events | Browser only |

A script left to the browser fills its `$x` bindings at boot; the rest of the page stays prebuilt. To get a value into the first paint, keep it in a top-level `let` or a prop, not in a value the build cannot know.

## SSR behavior

With `ssr = true`, page and component scripts run once per request on the server so initial `let`s, props, and derived values appear in the first HTML. Keep browser-only code in `mount(el)` and actions.

| With `ssr`, in a page or component script | Server behavior |
|---|---|
| Top-level `let`, props, derived functions, slot content | Rendered into the first HTML |
| `data`, `params`, `query`, `page` | Read-only |
| `shared`, `call`, `stream`, `navigate`, `open`, `close`, `confirm` | Throws; script deferred to browser |
| Top-level `window`, `document`, `localStorage` | Throws; script deferred to browser |
| Imports of npm packages | Run on the server; a package that throws on import or while the script runs defers the script to browser |
| Imports of `.pragma/` | Skipped; script deferred to browser |
| Prop passed from a store | Deferred to browser |
| `mount(el)`, events | Browser only |

When a script is deferred to the browser, its `$x` bindings fill at boot while the rest of the page renders on the server.

An `ssr` route that only reads `data`, `params`, `query`, `layout` and `page` (no script, `@event`, `:model`, store or overlay, layout included) ships no JS (`performance.md`). The server renders all of it, `page.error` included. A path that is not in `data` is a server error on that route, so return every key the page reads (`{ article: null }`).

## Rules

- Throwing in `load` sets `page.error` and returns HTTP 500. Use `error(404, 'message')` for another status, or return `{ product: null }` for not-found states.
- Put every write and every secret-using operation in a server action. Update `data` or a `let` after the call.
- Read `data` inside functions only (`js/top-level-data`). Without `ssr`, `data` is undefined until `load` finishes.
- Load data from `fetch` with secrets from `env`, a database via `env`, or `import products from './_products.json' with { type: 'json' }`.
- Default mode is no SSR: prebuilt HTML holds static content and what the scripts' initial state decides ("Prebuilt HTML"), and the runtime renders the skeleton and what depends on `data`.
- Enable `ssr = true` when crawlers, link previews, or data-bound `<head>`/JSON-LD tags need server data (`routes.md`).
- Do not fetch data in `mount` or client actions. Do not create `/api/...` routes or endpoints for page data. Do not return secrets from `load`. `env` exists only on the server.
- Put auth checks in `routes/_middleware.server.js` and keep the user in `locals`. Store sessions in `__Host-` cookies.
