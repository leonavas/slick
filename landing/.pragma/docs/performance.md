# Performance

Pragma optimizes builds by default: prebuilt HTML with the scripts' initial state rendered (`data.md`, "Prebuilt HTML"), `load` fetch started in `<head>`, per-route CSS with only the theme rules the page can match (inlined in production when <= 14 kB gzip, so small pages have no render-blocking stylesheet), font preload for the faces the prebuilt HTML shows, JS composed per route (below), link prefetch and Speculation Rules, 103 Early Hints, precompressed `.br`/`.gz` assets, hashed immutable assets (JS, CSS, and the `public/` files that CSS names with `url()` or a static `<img>`, `<source>` or `<video>` names, such as fonts and images), `width`/`height` on static images, and unused CSS stripped.

`pragma build` prints, per route, the first-load JS (the route entry and every module it preloads) as raw, gzip and brotli bytes, and the CSS gzip size. A static route prints `0` JS. When CSS for first paint exceeds 14 kB gzip, the report marks the stylesheet as render-blocking.

On a reactive, prebuilt route with large CSS, the compiler checks which component scopes occur in the delivered HTML. The HTML preloads one stylesheet for later blocks. It inlines the paint styles up to 14 kB gzip and links them as blocking stylesheets above that limit. The report gives the first-paint size separately. Existing controls mount immediately. A new block that needs the preloaded sheet waits until its styles apply. Intervening rules can appear in both responses to preserve the original cascade. SSR keeps the complete route stylesheet. SPA navigation stages the destination’s block stylesheet and applies it in cascade order at the swap. A stalled sheet releases waiting blocks after 1.5 s.

## JS per route

The build reads everything a route renders (layout, nested layouts, page, components, slot content, stores, the bodies of every `<if>`/`<for>` branch, `load`, CSS) and loads only the runtime it needs. You add no flags.

- **Static route**: no directive, no script, no store, no `load`, no `<dialog>` or `[popover]` (layout included). It ships no JS: no runtime, no modulepreload. Links to it and from it are normal page loads with a cross-document view transition. One `@click` or `{}` in the layout makes every route reactive.
- **SSR route with no JS**: `ssr = true`, and the layout, page and components only read `data`, `params`, `query`, `layout` and `page` (`{}`, `:attr`, `.class`, `:--name`, `<if>`, `<for>`). No `@event`, `:model`, script, store, `<dialog>` or `[popover]`. The server renders the whole page, layout included. The page ships no JS and no `pragma-data`, and the report prints `0` JS. Links to it are normal page loads. If the build is not sure, the route stays reactive.
- **Reactive route**: one entry module (`/assets/routes/<route>-<hash>.js`) imports the kernel (state, DOM bindings, events) and only the modules the route uses: `<if>`/`<else>`, `<for>` (with long-list slicing), `:model`, enter/leave motion, recursive components, `:--name`, `persist`, `load`. Each block body is in the entry; the browser parses one only when it first renders.
- **Loaded later**, never preloaded: the router (prefetch, SPA navigation, view transitions) and `log` load when the browser is idle after the first mount; `call`/`stream` load on the first call; overlays load on the first `open()`, or with the page when it has a modal, alert or dropdown. A link clicked before the router is in is a normal page load.
- Modules used by 2+ routes go to shared chunks in `/assets/chunks/`. `await import()` stays a separate chunk. npm packages stay in `/assets/npm/` (`packages.md`). Asset names are URL-safe: `[id]` becomes `_id_`.
- The page `modulepreload`s every module its entry imports. The router prefetches the HTML and modules of a link on hover, focus, and when the link enters the viewport, also for links rendered after the page loads (`/app/:id` links included). Viewport prefetch starts after the `load` event and the page's first `/_data` and `/_layout` responses, when the browser is idle, and is off when the user turns on Save-Data. The router requests the clean page URL (`/app`, not `/app/index.html`).
- A navigation in the app to a route that needs modules not loaded yet loads them before the new page enters.
- `pragma dev` keeps one file per module; the set of modules is the same.

## Why a route loads JS

`pragma build --explain [route]` tells which line pulled each runtime module into a route. Without `route`, it prints all routes.

```
/shop  JS 11.6 KB gzip
  kernel      ← routes/_layout.html:18  {shared.cart.count}
  list.js     ← routes/shop/_components/cart-summary/cart-summary.html:12  <for item in shared.cart.lines>
  model.js    ← lib/components/search/search.html:1  :model="$search"
  net.js      ← routes/shop/index.server.js  export load
  overlay.js  ← lib/components/alert/alert.html:1  <dialog>
  chunks
    /assets/routes/shop/index-a6671459.js    1.7 KB  route entry, routes/shop/index.js
    /assets/chunks/page-639a654c.js          2.8 KB  kernel
    /assets/chunks/shared002-913f215b.js     1.5 KB  list.js, model.js, utils/text.js
/about  static (0 B)
```

- Each module line gives the first construct that needs the module (layout, page, component or slot content, at the line you wrote). A file without a line means the whole file: a `<script>`, a store (`shared.x`, `export persist`) or a `.server.js` (`export load`, layout data).
- `overlay.js` loads right after start, not in the first-load size.
- The chunk sizes add up to the `JS gzip` of the route. A shared chunk can carry a module this route does not use, because other routes use it too.

To make a route lighter:

1. Run `pragma build --explain /route`.
2. Look at the first line. If it is `kernel ← routes/_layout.html…`, the layout makes every route reactive. Move the interactive part into a component used only where it is needed, or into the page.
3. For a per-use module (`list.js`, `model.js`, `branch.js`), ask if the construct must change after the page loads. If not, write plain HTML; a form can post with `action` instead of `:model` and `@submit`.
4. For a large chunk, see what it bundles: move code that runs only after a click to `await import()` ("Lazy-load heavy code").
5. Build again. When nothing is left, the route prints `static (0 B)`.

## Before the runtime

The page paints from prebuilt HTML before its JS runs. In that window:

- Links and forms with `action` work natively.
- A control that only JS can run is `disabled` until its handler is live: a `<button>`, a button-like or choice `<input>`, or a `<select>` with an `@event`, `@open` or `@close`, and the submit button of a `<form @submit>` without `action`. A click there does nothing; it is not replayed later.
- A `disabled` you write yourself (or `:disabled`) stays yours: the runtime never enables it.
- `persist` fields are restored before the first render, so the page never shows the default first.

## Lazy-load heavy code

Code that runs only after a click (export to XLSX or PDF, a parser, a chart in a closed modal) does not need to be in the route chunk. Put it in a `utils/` module and load that module with `await import()` inside the action.

`utils/export-xlsx.js`:

```js
import { utils, writeFile } from 'xlsx'

export function exportXlsx(rows, name) {
  const book = utils.book_new()
  utils.book_append_sheet(book, utils.json_to_sheet(rows), 'Data')
  writeFile(book, name)
}
```

`routes/report.html`:

```html
<script>
  let rows = []

  async function download() {
    const { exportXlsx } = await import('../utils/export-xlsx.js')
    exportXlsx(rows, 'report.xlsx')
  }
</script>

<button type="button" @click="download">Export XLSX</button>
```

- `pragma build` puts the module in `/assets/chunks/<name>-<hash>.js` and the packages it imports in `/assets/npm/`. The page does not `modulepreload` them; the browser fetches them on the first click. `pragma dev` does the same per file.
- Import named exports in the `utils/` module, not `import('pkg')` in the page: the build tree-shakes the package only through named imports.
- Use `import()` only. A static `import` of the same module anywhere in the route (page, component, store) puts it back in the route chunk.
- It works the same in a component `<script>` (for example the action of a modal). The markup of the component stays in the route; only the imported code is lazy.
- The first-load JS that `pragma build` prints does not count lazy chunks.
- Show a pending state if the first load can be slow (`let exporting = true` before the `await`).

A heavy component below the fold (a scroll effect, a player, a chart) loads its code the same way, when it comes near: `mount` imports the module on the first scroll or when an `IntersectionObserver` sees the component. Its prebuilt markup and state stay in the route; only the heavy code waits.

```js
let ready = false

function mount(el) {
  const loading = { started: false, closed: false, stop: null }
  const start = async () => {
    if (loading.started) return
    loading.started = true
    observer.disconnect()
    const { startPlayer } = await import('../../utils/player.js')
    if (!loading.closed) loading.stop = startPlayer(el, () => { ready = true })
  }
  const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) start() }, { rootMargin: '50% 0px' })
  observer.observe(el)
  return () => {
    loading.closed = true
    observer.disconnect()
    loading.stop?.()
  }
}
```

Read the route entry size in `pragma build` after you add a component: a jump of a few kB on a page that was small is a component to load this way.

## Long lists

A render that runs past 12 ms leaves the rest of each outer `<for>` (not one inside another `<for>` item) for a later task, so the browser can paint and answer input in between. Each task creates at least one more item, from where the last one stopped, until the list is complete. `mount` calls share the same 12 ms: the ones left run in the next task, in order. The later tasks run at background priority (`scheduler.postTask`, else `setTimeout`). You add nothing to the markup.

- Items render in list order, except inside a reverse-column scroller ("Scroll that starts at the end" in `css.md`): there the last items render first, so a chat shows its newest messages first.
- `mount` of a component in an item runs in the task that created it or a later one. Do not assume the whole list is on the page in `mount`; read it again on `ResizeObserver` or when you need it.
- Items that a later task adds do not get `data-entering`.

## Page transitions

A navigation by the router swaps pages inside a View Transition. A full page load (a static route, or a click before the router is in) uses the cross-document View Transition. Both look the same: only `<main data-page>` fades in (150 ms, from opacity 0.5); the layout around it (header, sidebar) changes at once and does not blink. To animate another element across pages, give it its own `view-transition-name` only while a transition runs (`:global(html[data-view-transition]) .x { view-transition-name: x; }`): an element with a name is a stacking context and a backdrop root, so a `backdrop-filter` inside it stops blurring. With `prefers-reduced-motion`, there is no transition.

## Updates

After the first render, a change re-renders only what reads it: a `{}`, `:attr`, `:class`, `:show` or `:--name` binding patches itself, and a change read by `<if>`, `<for>`, `:model` or a component prop re-renders only the element that holds that block or component. A change nobody reads does nothing. An event handler does not re-render the page by itself.

## Images

Put images in `public/` and write the path from the site root (`<img src="/img/hero.avif" alt="...">`).

- `pragma build` copies each `public/` file that a static `src`, `srcset` or `poster` names (on `<img>`, `<source>`, `<video>`) to `/assets/<folder>/<name>-<hash>.<ext>` and writes that URL in the prebuilt HTML and in the SSR output. The browser caches it as `immutable`. The file also stays at its `public/` URL. `:src` and `src="/img/{p.id}.png"` stay as written. `pragma dev` keeps the `public/` URL.
- A static `<img>` without `width` and `height` gets both from the file header, also in `pragma dev`. With only one of them, the build adds the other in proportion. A value you write is never changed. An SVG gets a size only from numeric `width`/`height` or a `viewBox`.
- `data:`, `http(s)://`, `//host` URLs and paths with no file in `public/` stay as written, with no size.
- `pragma check` warns `perf/img-dimensions` on `<img :src>` without `width` and `height`: write the size (or its aspect ratio) of the images that URL shows.
- `pragma check` warns `perf/lcp-lazy` when the first `<img>` with a static `src` in `<main data-page>` (outside `<if>`/`<for>`) has `loading="lazy"`: it is often the largest paint. Remove `loading="lazy"` from it. When that image is far below the fold and is not the LCP (a video poster under a text hero), write `fetchpriority="low"` next to `loading="lazy"`: the warning stops.

## Video and audio

Put the files in `public/` and write root paths, as for images.

```html
<video controls playsinline preload="none" width="1920" height="1080" poster="/video/intro-poster.jpg">
  <source src="/video/intro.webm" type='video/webm; codecs="av01.0.08M.08, opus"'>
  <source src="/video/intro.mp4" type="video/mp4">
</video>
```

- Write `preload="none"` (or `metadata`): the browser downloads nothing until play. Never `preload="auto"` below the fold.
- List one `<source>` per format with its `type` and codecs, AV1 WebM first and H.264 MP4 last. The browser picks the first it plays; do not pick it in JS with `canPlayType`.
- `autoplay` plays only with `muted` and `playsinline` (iOS also needs `playsinline` to stay in the page). `pragma check` warns `html/video-autoplay` otherwise. A silent loop of a few seconds is a good preview; start the full video with sound from a button.
- Set `width` and `height` (or an `aspect-ratio` on the wrapper) so the page does not shift.
- A poster under the fold that must be responsive is an `<img srcset sizes loading="lazy" fetchpriority="low">` behind the video, not the `poster` attribute (it takes one URL).
- `pragma dev`, `pragma serve` and the Node server answer `Range` requests for video and audio with `206` and at most 4 MiB per response, so Safari plays and seeks. Cloudflare Workers static assets answer `Range` with the whole file (`200`), and each asset is at most 25 MiB: on Workers, serve video from R2 through an endpoint (`data.md`, "Endpoints").
- Encode once, by hand: `ffmpeg -i in.mp4 -c:v libsvtav1 -preset 4 -crf 40 -c:a libopus -b:a 128k out.webm` and `ffmpeg -i in.mp4 -c:v libx264 -preset slow -crf 26 -c:a aac -b:a 128k -movflags +faststart out.mp4`. A silent preview: `-ss <start> -t <seconds> -an` with a higher `crf`.
- Respect `prefers-reduced-motion` and `navigator.connection.saveData`: no autoplay preview then.

## Rules

- Navigate with `<a href>`. A `<button>` that calls `navigate()` gets no prefetch.
- Match skeleton shapes to the final content.
- Set `width` and `height` on every `<img :src>` (static images get them from the file). Add `loading="lazy"` below the fold, never on the first image of the page. Store AVIF or WebP images in `public/`.
- Set `font-display: swap` on custom fonts and declare them with `@font-face` in `lib/theme.css`, with the file in `public/` and a root path (`url('/fonts/x.woff2')`). The build serves the font from a hashed, immutable `/assets/` URL and preloads the fonts the first paint of each page uses (`css.md`). Do not write `<link rel="preload" as="font">` in `_layout.html`.
- Give `<for>` a stable `key`.
- Drive per-frame animations (scroll, drag, progress) with `frame` from `'pragma'`: read layout first, then assign state (`state.md`, "Per-frame updates").
- Use per-frame `:--name` values only in `transform` and `opacity`, never in `top`/`left`/`width`/`height`/`margin`/`padding`/`inset` (`css.md`, "Values that change every frame").
- Keep interaction out of the layout when most pages are content: one `@click` or `{}` in `_layout.html` puts the runtime on every route.
- Omit `.js` on pages without interaction.
- Keep heavy single-page code on that page. Load interaction-only code with `await import()` inside the action ("Lazy-load heavy code").
- Return only displayed fields from `load`. Run independent requests with `Promise.all`.
- Keep page JS small. Read the per-route table of `pragma build` after you add a package, a large module, or a directive to the layout.
- Do not import large modules in `lib/state/`. Do not fetch data in `mount`. Do not enable `ssr` by default.
- Do not set the first scroll position in `mount` (`scrollTo`): it runs after the first paint. Open a chat or log at its end with a reverse column (`css.md`, "Scroll that starts at the end").
