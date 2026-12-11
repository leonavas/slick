# Deploys: tabs opened before a deploy

A tab keeps the build it opened with. After a deploy, its JS chunks no longer exist on the server
(assets keep only the current deploy). The kernel moves the tab to the new build at moments the
person does not notice, and carries the page across. Nothing to configure. Prod builds only.

| Moment | What the tab does | Person sees |
|---|---|---|
| A response carries a newer build (`x-pragma-build`) | Marks itself stale (`page.stale`), keeps running its own build. `action.js` was loaded in idle, so calls still work | nothing |
| Navigation while stale | Loads the destination as a document; stores carried across | a page change |
| Hidden for a minute while stale, nothing in flight | Reloads with the page carried across | nothing |
| `call()` / `stream()` fails: its chunk is gone, or the server answers `409 stale` (action or loader removed) | Undoes the handler's state writes, reloads, restores the page, replays the event | a fast page change |
| An app's own `import()` fails (its chunk is gone, confirmed against `/_pragma/build.json`) | The build wraps every `import()` of app code: the tab reloads with the page carried across and replays the event, before the app's `catch` runs (the promise never settles) | a fast page change |
| Unrecoverable (reload already tried for that build, or an error after the deploy) | The update notice (`update` in `pragma.json`) | the notice |

Right after a deploy the edge serves old and new versions for some seconds: an old `build.json`,
a new chunk that still 404s, a 503. The kernel never trusts one reading:

- A failed chunk is probed with backoff (1, 2, 4, 8, 15, 15 s): a newer build reloads; a chunk that is
  back loads again; offline, or no deploy after the probes, the error reaches the app.
- `409 stale` with the tab's own build means an older server answered: the call is asked again
  (the server ran nothing).
- A page whose entry fails to load before the kernel runs (inline script in the HTML) probes the
  entry, its preloads and the page, and reloads when they are ready: at most 3 times in 90 s.
- The worker answers `/_pragma/build.json` from its own code, retries a 503 on `/assets/*`, and
  answers a missing hashed asset with a bare `404` (`no-store`, `x-pragma-build`).
- A network error after an action's request left is never replayed: the server may have run it.

Carried across a reload: store, page and component state (a key that changed kind keeps its new
default), changed form fields, focus and selection, scroll. The replay covers `submit`, `click`,
`keydown` and `keyup`, within 90 s, only when the server provably ran nothing.

## Update notice

`pragma.json`:

```json
{ "update": "popup" }
```

| Value | Behaviour |
|---|---|
| `popup` (default) | pragma's own notice: "A new version is available · Reload" (`pt`, `es`, `en` from `lang`); dismissed with × or Esc, never takes focus |
| `event` | no notice: `page.update` becomes `true` and `window` gets `pragma:update` (`detail.reload()`); the app shows its own |
| `off` | nothing; the person reloads by hand |

```html
<if test="page.update">
  <p role="status">New version. <button @click="reload">Reload</button></p>
</if>
```

```js
import { reload } from 'pragma'
```

`reload()` moves to the new build now, page carried across.

## Rules for the app

- Change actions and loaders additively: a removed or renamed action answers `409 stale` to old
  tabs (they reload and replay). A changed input shape reaches the new code from old tabs.
- Write state before the first `await` of a handler: the undo log covers the synchronous part.
- Load code on demand with a plain `import()`, inside `try/catch` or not: the build wraps it, so a
  chunk a deploy removed reloads and replays before the `catch` runs. Do not rethrow, retry, or add
  `?v=` for deploys; the `catch` only sees real failures (offline, a bug in the module).

  ```js
  async function download() {
    exporting = true
    try {
      const { exportTable } = await import('../../utils/export-xlsx.js')
      exportTable(rows)
    } catch (failure) {
      log.warn('export failed', { 'exception.message': failure.message })
      failed = true
    } finally {
      exporting = false
    }
  }
  ```
- Start the `import()` (or the `call()`) before any other `await` in the handler: the replay repeats
  the event, and the undo log covers only what ran before the first `await`.
- Keep what must survive a reload in state, stores or fields: plain values (`string`, `number`,
  `boolean`, arrays, plain objects).
- `mount()` runs again after a reload: sockets reconnect.
