# PartyServer Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run the room server on PartyServer (Cloudflare Worker + SQLite Durable Object) at `cards-server.foggysunrise.xyz`, replacing dead hosted PartyKit.

**Architecture:** `GameRoom` (all game logic, `party/index.ts`) stops depending on `partykit/server` and takes a local `Room` interface. A new Worker entry `party/worker.ts` defines `Main extends Server` that adapts PartyServer's `this.name` / `this.ctx.storage` / `this.getConnections()` into that interface and delegates every hook. Vitest keeps constructing `GameRoom` directly with mocks.

**Tech Stack:** partyserver 0.5.10, wrangler 4.162.0, @cloudflare/workers-types 5.20261113.1, partysocket 1.1.16 (unchanged), Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-28-partyserver-migration-design.md`

## Global Constraints

- Exact pinned versions (≥ 2 weeks old): `partyserver@0.5.10`, `wrangler@4.162.0` (dev), `@cloudflare/workers-types@5.20261113.1` (dev). Install with `--save-exact`. Do not bump any other package.
- Remove `partykit` from devDependencies.
- GitHub-owned Actions only; Cloudflare deploy runs via `npx wrangler` / `npm run deploy`.
- Server hostname `cards-server.foggysunrise.xyz`; site origin `https://cards.foggysunrise.xyz`.
- Durable Object binding name `Main` (→ path `/parties/main/:room`), class name `Main`, migration tag `v1` with `new_sqlite_classes: ["Main"]`.
- Local dev server port stays `1999`.
- Never use the storage key `__ps_name` (reserved by PartyServer).
- Don't touch `public/sounds/*`, the `onStart` legacy-state upgrade blocks, or the constructor's try/catch.
- This worktree needs its own `node_modules`: run `npm ci` in the worktree before Task 1 (otherwise Node resolves the root checkout's packages).

## Review Focus

1. Alarm wake on a hibernated room: `this.name` may be unavailable before onStart — the adapter must read `id` lazily (getter), never in the `Main` constructor. Pinned by the adapter test in Task 1.
2. `onMessage` argument order: PartyServer passes `(connection, message)`; `GameRoom.onMessage(message, sender)` must receive them swapped. Verified by e2e in Task 2 (any card move fails otherwise).
3. Occupancy probe from the production origin: `corsHeaders('https://cards.foggysunrise.xyz')` must echo that origin; unknown origins fall back to it. Pinned in Task 3.
4. Old `/party/:room` URLs: not used — partysocket 1.1.16 and `occupancy.ts` already use `/parties/main/`. Non-matching paths return 404 from the Worker `fetch`. Smoke-checked in Task 2.
5. First deploy creating the custom domain could fail on token permissions — README documents adding Zone → DNS → Edit (Task 3); verified post-merge.

---

### Task 1: Decouple `GameRoom` from `partykit/server`

**Files:**
- Create: `party/types.ts`, `party/adapter.ts`
- Modify: `party/index.ts` (import line 1 and `Party.*` annotations), the 15 test files importing `partykit/server` (incl. `tests/helpers.ts`)
- Test: `tests/roomAdapter.test.ts`

**Interfaces:**
- Produces in `party/types.ts` (structural types, no runtime code), names chosen so callers keep `import type * as Party from "./types"`:
  - `Storage` — `get<T>(key: string): Promise<T | undefined>`, `put<T>(key: string, value: T): Promise<void>`, `setAlarm(time: number | Date): Promise<void>`, `getAlarm(): Promise<number | null>`, `deleteAlarm(): Promise<void>`
  - `Connection<S = unknown>` — `id: string`, `state: S | null`, `setState(s: S): unknown`, `send(msg: string): void`, `close(code?: number, reason?: string): void`
  - `ConnectionContext` — `{ request: Request }`
  - `Room` — `readonly id: string`, `storage: Storage`, `getConnections(): Iterable<Connection>`
  - Add members only if `tsc` shows `GameRoom` actually uses them.
- Produces in `party/adapter.ts`: `roomFromServer(server: { readonly name: string; ctx: { storage: Storage }; getConnections(): Iterable<Connection> }): Room` — `id` is a getter reading `server.name` on each access; `storage` and `getConnections` delegate.

- [ ] **Step 1: Write the failing test** `tests/roomAdapter.test.ts`
  - `it("reads id lazily from server.name")`: server object whose `name` getter throws initially; `roomFromServer(server)` does not throw; after flipping a flag so the getter returns `"room-x"`, `room.id === "room-x"`.
  - `it("delegates storage and getConnections")`: `room.storage` is the same object as `server.ctx.storage`; `[...room.getConnections()]` equals the server's connection array.
- [ ] **Step 2:** `npx vitest run tests/roomAdapter.test.ts` → FAIL (module not found).
- [ ] **Step 3:** Create `party/types.ts` and `party/adapter.ts`. In `party/index.ts` and every test file, replace `import type * as Party from "partykit/server"` with the relative path to `party/types`. `GameRoom` keeps its constructor `constructor(readonly room: Party.Room)`; drop `implements Party.Server`.
- [ ] **Step 4:** `npx vitest run && npm run typecheck` → all pass; `rg 'partykit/server'` returns nothing.
- [ ] **Step 5: Commit** — `refactor(server): decouple GameRoom from partykit types`

### Task 2: PartyServer Worker entry, Wrangler config, local dev

**Files:**
- Create: `party/worker.ts`, `wrangler.jsonc`, `party/tsconfig.json`
- Delete: `partykit.json`
- Modify: `package.json`, `package-lock.json`, `tsconfig.json`, `playwright.config.ts:22`, `.gitignore`

**Interfaces:**
- Consumes: `roomFromServer`, `GameRoom` (default export of `party/index.ts`), `Party.*` types from Task 1.
- Produces: `party/worker.ts` exports `class Main extends Server<Env>` (`static options = { hibernate: true }`) and `default { fetch } satisfies ExportedHandler<Env>`; `type Env = { Main: DurableObjectNamespace<Main> }`.

- [ ] **Step 1:** `npm uninstall partykit && npm install --save-exact partyserver@0.5.10 && npm install --save-exact -D wrangler@4.162.0 @cloudflare/workers-types@5.20261113.1`. Check `git diff package.json` touches only these three entries plus `partykit` removal.
- [ ] **Step 2:** Write `party/worker.ts`. `Main` lazily creates one `GameRoom(roomFromServer(this))` on first use (not in the constructor) and delegates: `onStart`, `onConnect(conn, ctx)`, `onMessage(conn, msg)` → `game.onMessage(msg, conn)`, `onClose(conn)`, `onRequest(req)`, `onAlarm()`. Pass binary messages through unchanged (GameRoom already rejects non-strings). `fetch` returns `(await routePartykitRequest(request, env)) ?? new Response("Not Found", { status: 404 })`.
- [ ] **Step 3:** `wrangler.jsonc`: `name: "virtual-deck"`, `main: "party/worker.ts"`, `compatibility_date: "2026-11-01"`, `compatibility_flags: ["nodejs_compat"]`, DO binding `{ name: "Main", class_name: "Main" }`, `migrations: [{ tag: "v1", new_sqlite_classes: ["Main"] }]`, `routes: [{ pattern: "cards-server.foggysunrise.xyz", custom_domain: true }]`, `dev: { port: 1999 }`. Delete `partykit.json`.
- [ ] **Step 4:** Types: root `tsconfig.json` adds `"exclude"` entry `party/worker.ts`; `party/tsconfig.json` extends root, sets `"types": ["@cloudflare/workers-types"]`, `"lib": ["ES2022"]`, includes only `worker.ts` (+ what it imports). `typecheck` script becomes `tsc --noEmit && tsc --noEmit -p party`.
- [ ] **Step 5:** Scripts: `dev` → `wrangler dev`, `deploy` → `wrangler deploy`. `predev` → `lsof -ti tcp:1999 -sTCP:LISTEN | xargs kill -9 2>/dev/null || true` (LISTEN-only so it can't kill browser tabs). Playwright webServer command → `npx wrangler dev`. `.gitignore`: replace `.partykit/` with `.wrangler/`.
- [ ] **Step 6: Verify** — `npm test && npm run typecheck && npm run build` pass. `npx wrangler deploy --dry-run --outdir /tmp/vd-dry` succeeds (bundles without network). Start `npm run dev` (background); `curl -s localhost:1999/parties/main/smoke` → `{"occupied":false,"playerCount":0}`-shaped JSON; `curl -s -o /dev/null -w '%{http_code}' localhost:1999/nope` → `404`.
- [ ] **Step 7: E2E** — kill any LISTEN on 1999/5173 in the root checkout, then `npm run test:e2e` from the worktree. Expected: all pass (see memory on known flakes; rerun a single flaky spec before calling it a failure).
- [ ] **Step 8: Commit** — `feat(server): run room server on PartyServer via wrangler`

### Task 3: Production host, CORS, deploy workflow, docs

**Files:**
- Modify: `party/index.ts:5-9`, `tests/occupancyServer.test.ts:13-28`, `src/lib/partyHost.ts`, `.github/workflows/deploy.yml`, `README.md`, `docs/superpowers/specs/BACKLOG.md`, `.planning/ROADMAP.md`

- [ ] **Step 1: Failing test** in `tests/occupancyServer.test.ts`: `corsHeaders('https://cards.foggysunrise.xyz')` → allow-origin `'https://cards.foggysunrise.xyz'`; `corsHeaders('https://evil.example')` and `corsHeaders(null)` → `'https://cards.foggysunrise.xyz'`; localhost and github.io cases still echo themselves.
- [ ] **Step 2:** `npx vitest run tests/occupancyServer.test.ts` → FAIL.
- [ ] **Step 3:** Add `"https://cards.foggysunrise.xyz"` to `ALLOWED_ORIGINS`; `PROD_ORIGIN = "https://cards.foggysunrise.xyz"`. Test → PASS.
- [ ] **Step 4:** `src/lib/partyHost.ts` production fallback → `'cards-server.foggysunrise.xyz'`.
- [ ] **Step 5:** `deploy.yml`: after `npm ci`, a step `npm run deploy` with env `CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}`, `CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}`; then `npm run build` with `VITE_PARTYKIT_HOST: cards-server.foggysunrise.xyz`; remove the PartyKit token step; Pages steps unchanged.
- [ ] **Step 6:** README: local-dev section (Wrangler on 1999, URL `http://localhost:5173/` — base is `/`), commands table, architecture paragraph (`party/worker.ts` + `wrangler.jsonc`), replace "Server (PartyKit Cloud)" and "First-time deploy order" with Cloudflare steps: token from "Edit Cloudflare Workers" template scoped to the account + `foggysunrise.xyz` zone (add Zone → DNS → Edit if custom-domain creation fails), the two Actions secrets, `npx wrangler login` + `npm run deploy` for manual deploys. Don't edit other README sections.
- [ ] **Step 7:** BACKLOG: remove item 1047 (partykit audit chain — resolved by removing partykit). ROADMAP: add `✅ **v1.33 PartyServer Migration**` after v1.32 in the same style, design link, shipped date 2026-11-28.
- [ ] **Step 8:** `npm test && npm run typecheck && npm run build` → pass; `rg -i 'partykit\.dev|partykit dev|partykit deploy|PARTYKIT_TOKEN' --glob '!.planning' --glob '!docs'` → nothing.
- [ ] **Step 9: Commit** — `feat(deploy): deploy server to Cloudflare at cards-server.foggysunrise.xyz`

### After the PR (owner-gated)

- Push branch, `gh pr create`. After merge, watch the `deploy.yml` run; confirm `curl -s https://cards-server.foggysunrise.xyz/parties/main/smoke` returns occupancy JSON and the site connects.
- Then, with owner OK: `gh secret delete PARTYKIT_TOKEN`.
