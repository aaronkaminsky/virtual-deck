# Virtual Deck

Virtual Deck is a web-based multiplayer virtual card table for a standard 52-card deck. 2–4 players share a real-time board with private hands and free-form card manipulation — no rule enforcement, just a digital surface that works like sitting around a table with a physical deck.

For project rationale and architectural decisions, see [.planning/PROJECT.md](.planning/PROJECT.md) (Key Decisions table).

## Local Setup

### Prerequisites

- Node.js (LTS — the deploy workflow uses `lts/*`)
- npm (bundled with Node)
- A modern browser (Chrome, Firefox, or Safari)

### Clone and Install

```bash
git clone https://github.com/<your-fork>/virtual-deck.git
cd virtual-deck
npm install
```

### Start the Dev Stack

The local stack has two processes that must run simultaneously: the Wrangler-hosted room server and the Vite frontend. Open two terminals.

```bash
# Terminal 1 — room server via Wrangler (port 1999)
npm run dev

# Terminal 2 — Vite frontend (port 5173)
npm run dev:client
```

Then visit `http://localhost:5173/` — `vite.config.ts` sets `base: '/'` because the site is served from the custom domain `cards.foggysunrise.xyz`.

**No `.env` file needed for local dev.** The client (`src/hooks/usePartySocket.ts`) defaults to `localhost:1999` when `VITE_PARTYKIT_HOST` is unset and `import.meta.env.DEV` is true. You only need to set `VITE_PARTYKIT_HOST` for production builds (it is hardcoded in the build step of `.github/workflows/deploy.yml`, not a secret).

### Command Reference

| Command | Purpose |
|---------|---------|
| `npm run dev` | Start the room server (`wrangler dev`) on port 1999 |
| `npm run dev:client` | Start Vite frontend (`vite`) on port 5173 |
| `npm test` | Run Vitest unit tests once |
| `npm run test:watch` | Run Vitest in watch mode |
| `npm run test:e2e` | Run Playwright e2e tests |
| `npm run test:e2e:ui` | Run Playwright with the interactive UI runner |
| `npm run typecheck` | TypeScript check (client and `party/`) |
| `npm run build` | Production build (Vite) — output to `dist/` |
| `npm run deploy` | Deploy the room server to Cloudflare (`wrangler deploy`) |

## Architecture

Virtual Deck is split into two parts: a React/Vite frontend deployed on GitHub Pages, and a room server running on Cloudflare Workers (Durable Objects) via PartyServer. The server owns all game state in memory per room. It filters outgoing messages per connection so each player only receives their own hand data (hand masking). The client drives actions (move card, deal, shuffle) via typed messages; the server applies them, then broadcasts the updated state to each connected player with masking applied. Shared TypeScript types live in `src/shared/` and are imported by both the client and the `party/index.ts` server.

The Worker entrypoint is `party/worker.ts` (declared in `wrangler.jsonc`), which wraps the `GameRoom` logic in `party/index.ts`. Hand masking is implemented via a per-connection `viewFor` function — the server never calls `room.broadcast` directly, so each player's hand is filtered before it leaves the server. For the reasoning behind these decisions, see [.planning/PROJECT.md](.planning/PROJECT.md).

## Tests

### Unit Tests (Vitest)

```bash
npm test           # run once
npm run test:watch # watch mode
```

### End-to-End Tests (Playwright)

First-run setup — install Playwright browsers once:

```bash
npx playwright install chromium
```

Then run tests:

```bash
npm run test:e2e      # headless run
npm run test:e2e:ui   # interactive UI runner
```

Playwright's `reuseExistingServer: !process.env.CI` means locally, if `npm run dev` and `npm run dev:client` are already running on ports 1999 and 5173, Playwright reuses them. Otherwise Playwright starts both servers automatically before the test run. No manual pre-start required for local e2e runs — just run `npm run test:e2e` directly.

**Note:** `reuseExistingServer` applies independently per server. If only one of the two servers is already running when you invoke `npm run test:e2e`, Playwright will reuse the running one and start the other fresh — leaving one server in a stale state and the other newly started. To avoid mixed-state issues, either have **both** servers running or **neither** running when you start an e2e run.

In CI, Playwright always starts fresh servers regardless of what is running.

### Playwright MCP (Claude Code dev sessions)

`.mcp.json` registers `@playwright/mcp` as a project-scoped MCP server. Claude Code sessions in this repo can drive a Playwright browser directly — useful for visual inspection and interactive test development. The MCP config is dev-only and is never added to `package.json` runtime dependencies or CI scripts.

## Deploy

Virtual Deck deploys to two distinct targets: the static frontend goes to GitHub Pages, and the room server runs on Cloudflare Workers. Both are deployed by the same workflow on push to `main`; each can also be deployed by hand.

### Frontend (GitHub Pages)

The frontend is built by Vite and deployed via the workflow at `.github/workflows/deploy.yml`. The workflow triggers on `push` to `main` or manually via `workflow_dispatch`.

**One-time setup (repository owner):**

1. **Enable GitHub Pages.** In the repo on GitHub, go to **Settings → Pages**. Under "Build and deployment", set **Source** to `GitHub Actions`. (The workflow uses the official `actions/deploy-pages@v4` action.)

2. **Confirm the server host in `.github/workflows/deploy.yml`.** The `VITE_PARTYKIT_HOST` env var on the build step is hardcoded to `cards-server.foggysunrise.xyz` for the canonical deployment. If you fork, set it to your own Worker host (see Server section below).

3. **Confirm `vite.config.ts` `base` matches the site path.** The repo ships with `base: '/'` because the site is served from the custom domain `cards.foggysunrise.xyz`. If you fork without a custom domain, set `base` to `/<repo-name>/`.

**Deploying:**

- **Automatic:** push to `main` — GitHub Actions runs `npm ci`, `npm run deploy` (deploys the room server Worker), `npm run build`, and uploads `dist/` as a Pages artifact.
- **Manual:** in the GitHub UI, go to **Actions → Deploy to GitHub Pages → Run workflow** (this triggers `workflow_dispatch`).

The deployed page URL is shown as the `page_url` output of the workflow run.

### Server (Cloudflare Workers)

The room server is `party/worker.ts` (class `Main`, a PartyServer Durable Object) wrapping `party/index.ts`, configured by `wrangler.jsonc` (Worker name `virtual-deck`, custom domain `cards-server.foggysunrise.xyz`). It runs on Cloudflare's free tier.

**One-time setup:**

1. **Create an API token.** In the Cloudflare dashboard, go to **My Profile → API Tokens → Create Token** and use the **Edit Cloudflare Workers** template. Scope it to your account and the `foggysunrise.xyz` zone. If custom-domain creation fails on the first deploy, add **Zone → DNS → Edit** to the token.

2. **Add GitHub Actions secrets.** In the repo, go to **Settings → Secrets and variables → Actions** and add `CLOUDFLARE_API_TOKEN` (the token above) and `CLOUDFLARE_ACCOUNT_ID` (your Cloudflare account ID).

3. **Update config (if you forked).** Change the `routes` custom domain in `wrangler.jsonc` and `VITE_PARTYKIT_HOST` in `.github/workflows/deploy.yml` to your own host, and add your site origin to `ALLOWED_ORIGINS` in `party/index.ts`.

**Deploying:**

- **Automatic:** the `deploy.yml` workflow runs `npm run deploy` on every push to `main`, before building the frontend.
- **Manual:** authenticate once with `npx wrangler login`, then run:

```bash
npm run deploy
```

This runs `wrangler deploy` and publishes the Worker. Check it with `curl -s https://cards-server.foggysunrise.xyz/parties/main/smoke`, which returns occupancy JSON.

## Credits

- **Card faces and jokers** (`public/cards/jumbo/*.png`): [Jumbo Index Playing Cards](https://opengameart.org/content/jumbo-index-playing-cards) by Saul Spatz, released under CC0 (public domain).
- **Sound effects** (`public/sounds/`): from [Pixabay](https://pixabay.com/sound-effects/), used under the [Pixabay Content License](https://pixabay.com/service/license-summary/). They are not covered by this project's licence; see [`public/sounds/README.md`](public/sounds/README.md).

## License

The code, and the card back (`public/cards/jumbo/back.svg`), are licensed under the [Apache License 2.0](LICENSE). The card art and sound effects credited above keep their own licences.
