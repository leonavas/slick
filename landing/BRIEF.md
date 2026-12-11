# Landing — surface brief (product name on the landing: slick)

Scope: marketing landing for slick, a pragma app (`landing/routes/`), served by the Worker `slick-landing` at https://slick.leonavas.com (Cloudflare account Leonavas). Mode: **Persuade**. Build path: code-led.
Visitor: a developer who keeps a terminal open all day and is tired of the Electron Slack. Action: install it (copy the install command). Belief to earn: "this ultra fast Slack TUI opens instantly, stays out of my way, and is honest about what it is".
Proof available: the real product behavior (see PRODUCT.md). No benchmarks, stars, users or testimonials exist — never invent them. The #roadmap channel was removed at the user's request: the page shows only what ships.

Vocabulary: "TUI" and "ultra fast Slack app" (user's choice).

Constraints:
- Built with [pragma](https://pragma.leonavas.com) (rules in `AGENTS.md`). `pragma dev` runs it, `pragma check --strict` must be clean, `pragma build` writes `dist/`. Mono face: Maple Mono, self-hosted in `public/fonts`.
- Every text is in the HTML twice, `<span lang="en">` and `<span lang="pt-BR">`; CSS shows one. The server picks it (`routes/index.server.js`): `?lang=en|pt`, then the cookie of the EN/PT toggle, then `Accept-Language`.
- Changelog: `routes/_components/changelog/changelog.html`, newest release on top.
- Footer: the "Built with pragma" badge, the same as sheltie.leonavas.com.
- Install: `cargo install --git https://github.com/leonavas/slick` → `slick login` (or token in `~/.config/slick/config`) → `slick`.
- No Slack logo. The status-line "demo workspace · not affiliated" text was removed at the user's request.

Seed key: 5e3f89cd (direction, persuade). Three proposals were built (keycaps, live session, bitmap collage); the user chose the live session and the others were deleted (still in commit 16fcb92).

## Direction contract
THESIS: you are already using it — the whole page is a slick session on a character grid; sections are channels and the page scroll moves through them. Refuses the "screenshot in a fake window" hero.
OWN-WORLD: one fixed palette, the logo's four colors on a dark ground (the theme switcher was removed: slick has no themes of its own, it uses the terminal's palette), box-drawing borders, ANSI-style badges, Maple Mono at every size. Wordmark = the app's own login banner: ANSI Shadow "FAST SLACK" as SVG, FAST in the theme's bright text, SLACK letter by letter in the app's fixed RGB (#36c5f0 blue, #2eb67d green, #e01e5a red, #ecb22e yellow, blue), shadow strokes in the letter color at 55%. Slack's pixel mark is NOT used on the landing.
STORY: lands on #welcome hero → copies install → scrolls (or j / Alt+↓ / Ctrl+K) through #install, #why-fast, #keys, #features; reaching a channel marks it read in the sidebar.
FIRST VIEWPORT: poster, left-aligned (centered was rejected). Wordmark runs the full width of the right pane (stacks FAST over SLACK under 620px of container); below it, single column inside a 1080px measure centered in the pane: H1 "Ultrafast, slim and beautiful Slack TUI." (PT "Uma TUI de Slack ultrarrápida, enxuta e bonita."), one-line lede, install command with solid yellow Copy key. Nothing else (boot log, sign-in link, nav line removed). Every channel not yet visited starts bold/unread. Message box docked at the bottom, status line pinned.
FORM: live TUI session, grounded #1 (pick), seed 5e3f89cd.
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Direct messages
- `● slick`: changelog (0.1.0, 2026-10-12).
- Wordmark: "SLICK" only, letter by letter in the app's four colors (blue, green, red, yellow, blue). No Slack mark.

## Screenshots
- Hero: the 48 s trailer (R2 bucket `slick-media`, served in ranges by `routes/trailer/[file].server.js` because Safari needs 206 and Workers static assets answer 200; `public/media/slick-trailer.mp4` is the source, to replace: `npx wrangler r2 object put slick-media/slick-trailer.mp4 --file public/media/slick-trailer.mp4 --content-type video/mp4 --remote`; made from the demo workspace with a Lyria track), shown as its poster (`media/trailer-poster.webp`) with a yellow play pill; a click swaps in the `<video>` with sound and controls. On the right of the text from 1500px, under the install command below that. `og.png` is the same cover art at 1200×630.
- #features ends with a second message, a one-column gallery: the full main window, then search, activity, threads, reactions, message box, profile and workspaces, each with a caption (EN/PT, keys `g_*`).
- All of them come from the demo workspace (`SLICK_DEMO=1`, `scripts/demo-shots.sh`); every name, face and message is made up, and the page says so under the gallery.

## Deploy
Automatic, by Cloudflare Workers Builds: a push to `master` that changes something in `landing/` builds and deploys the Worker `slick-landing` (dashboard: Workers & Pages → slick-landing → Settings → Builds). Other commits of the repo do not deploy. Preview builds are off.
- Root directory `/landing`, watch path `landing/*`, deploy command `npx wrangler deploy`.
- Build command: `curl -fsSL https://raw.githubusercontent.com/leonavas/pragma/main/install.sh | PRAGMA_VERSION="$(cat .pragma/version)" sh && ~/.local/bin/pragma check --strict && ~/.local/bin/pragma build`. A warning of `check --strict` stops the deploy.
