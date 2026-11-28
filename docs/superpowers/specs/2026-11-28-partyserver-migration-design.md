# Migrate from hosted PartyKit to PartyServer on Cloudflare

## Intent

Hosted PartyKit shut down on 23 Oct 2026 and deleted all projects and room data. `virtual-deck.aaronkaminsky.partykit.dev` no longer resolves, every `deploy.yml` run fails at the PartyKit step (so Pages never redeploys either), and multiplayer is broken in production. Move the room server to PartyServer running on the owner's own free Cloudflare account, per https://docs.partykit.io/guides/migrate-to-partyserver/.

## Goals

- The room server runs as a Cloudflare Worker + SQLite-backed Durable Object, deployed from `deploy.yml` with `npx wrangler deploy`.
- Server reachable at `https://cards-server.foggysunrise.xyz` (Worker Custom Domain; zone already on Cloudflare). Players still use `https://cards.foggysunrise.xyz`.
- Local dev, unit tests, typecheck, build and Playwright e2e keep working.

## Non-goals

- Migrating room data (deleted with the old platform; nothing to migrate).
- Upgrading `partysocket` or touching unrelated Dependabot PRs.
- Removing the legacy state-upgrade code in `onStart` or the alarm-context try/catch in the constructor (both harmless on empty storage).

## Constraints

- GitHub-owned Actions only — run `npx wrangler`, no `cloudflare/wrangler-action`.
- Dependency versions must be at least two weeks old: `partyserver@0.5.10` (2026-08-03), `wrangler@4.162.0` (2026-11-13), `@cloudflare/workers-types@5.20261113.1` (2026-11-13).
- Free tier only.

## Approaches

1. **Thin wrapper (chosen).** `GameRoom` keeps all game logic and takes a small local `RoomLike` interface (`id`, `storage`, `getConnections`) instead of `Party.Room`. A new `Main extends Server` class builds that adapter from `this.name`, `this.ctx.storage`, `this.getConnections()` and delegates every lifecycle hook, swapping `onMessage` argument order. The ~20 Vitest files keep constructing `new GameRoom(mockRoom)`; only their type imports change.
2. **Full rewrite.** `GameRoom extends Server`, tests move to `@cloudflare/vitest-pool-workers`. Rejected: new test runner, more deps, rewriting all server tests, no user-facing gain.

## Design

- **Server:** `party/index.ts` drops `partykit/server` types for local interfaces. A Worker entry exports `Main` (Durable Object class) and a `fetch` handler using `routePartykitRequest`. Binding name `Main` → URL path `/parties/main/:room`, which the existing client (`PartySocket` default party) and `occupancy.ts` already use.
- **`wrangler.jsonc`** replaces `partykit.json`: `name: virtual-deck`, DO binding `Main`/class `Main`, migration `v1` with `new_sqlite_classes: ["Main"]`, `nodejs_compat`, `routes: [{ pattern: "cards-server.foggysunrise.xyz", custom_domain: true }]`, `dev.port: 1999` (keeps the dev host default, `predev`, Playwright and test URLs unchanged). `.wrangler/` added to `.gitignore`.
- **CORS:** add `https://cards.foggysunrise.xyz` to allowed origins and make it the production fallback origin (pre-existing bug: occupancy probe was CORS-blocked from the custom domain).
- **Client:** production fallback host in `src/lib/partyHost.ts` becomes `cards-server.foggysunrise.xyz`; env var name `VITE_PARTYKIT_HOST` kept.
- **Scripts:** `dev` → `wrangler dev`, `deploy` → `wrangler deploy`; Playwright web server command → `npx wrangler dev`. Remove `partykit` dependency.
- **`deploy.yml`:** deploy the Worker first (`npm run deploy` with `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` secrets), then build with the new host, then the existing Pages steps.
- **README:** rewrite local dev, Server, and first-time deploy sections for Wrangler/Cloudflare; fix the stale `/virtual-deck/` base path note.
- **After first successful deploy:** delete the `PARTYKIT_TOKEN` secret.

## Manual setup (owner, done)

Cloudflare API token from the "Edit Cloudflare Workers" template scoped to the account and the `foggysunrise.xyz` zone; `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` Actions secrets set 2026-11-28. If the first deploy fails creating the custom domain, add Zone → DNS → Edit to the token.

## Left to the builder

- Exact shape of the adapter interface and where the Worker entry lives (same file vs. separate).
- tsconfig changes needed for Workers types on the server without leaking them into the client.
