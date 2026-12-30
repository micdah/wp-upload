# wp-upload

A self-hosted media manager for a WordPress site: a React client, a Hono server that proxies to the
WordPress REST API, and a companion WordPress plugin that the app requires. Docs:
[architecture](docs/architecture.md), [behaviour](docs/behaviour.md), [development](docs/development.md),
[server API](docs/server-api.md), [plugin API](docs/plugin-api.md), [decisions](docs/adr/README.md).

## Decisions

- `docs/adr/` records *why* the app works as it does. Read the relevant ADR before changing behaviour it
  covers, and follow the coherence rule in `docs/adr/README.md`.
- Don't work around an ADR. Reversing or narrowing one needs the owner's agreement and an amended or new ADR
  in the same change.
- `docs/architecture.md` and `docs/behaviour.md` say *what*, and link to ADRs for *why*.

## Layout

npm workspaces (`server`, `client`, `test`, `plugin`) plus:

- `server/` — Hono on Node 26, running `.ts` files directly (no build step). `src/routes/library/` has
  one router per area under `/api/library`; `src/lib/library/` the plugin client, rev-keyed cache, error
  mapping, jobs and normalisers. It serves the built client from `client/dist` with an SPA fallback. A login
  page sets a signed session cookie (`src/lib/session.ts`) that every `/api` route requires. The page shell,
  static assets and `/healthz` are public. There is no HTTP Basic Auth, and nothing may send a
  `WWW-Authenticate` challenge, because that makes browsers show their own login prompt.
- `client/` — Vite 8, React 19, Mantine 9. `src/media-manager/` holds the app: `app/` (boot, auth, screens),
  `shell/`, `core/` (state, url, data, collection, commands, keymap, perms, ui, dnd, uploads), `features/`
  (one directory per area), `theme/`, `mocks/` (the fake library for the mock build and tests). It talks to
  the server only through `api/library/...` and the `session` endpoint.
- `shared/` — the API contract (ADR 0023): zod schemas with their inferred types (`schemas/`), the routes
  declared from them (`routes/`), `constants.ts` and fixtures. At runtime the client imports only
  `constants.ts`; from the rest it uses `import type`, because zod must never reach its bundle. After changing
  a schema or route run `npm run openapi`, which writes `docs/openapi.json`.
- `plugin/` — the companion plugin (`wp-upload-companion/`), its single-file build, PHPStan rules and
  changelog.
- `test/` — the integration suite (Playwright), one folder per feature: browser specs against the production
  image under `/wp-upload/`, `*.api.spec.ts` against the plugin, WordPress and the app over HTTP.
- `dev/` — the Docker stack (`stack.yml`, run through `dev/compose`), its seed script (`seed.sh`) and the
  WordPress setup it installs.
- `scripts/` — repo checks (dependency audit, process-reference guard).

## Commands

CI Build's checks (its `check` job), before considering any change done:

```sh
npm ci
npm run check                  # Biome format and lint, plus the process-reference guard
npm run typecheck -w client
npm run build                  # builds client/dist
npm run typecheck -w server
npm run test -w server         # Vitest; reads client/dist, so build first
npm run test:unit -w client
```

The rest of CI Test (details in `docs/development.md`):

```sh
npm run typecheck              # every workspace
npm run test -w client         # all client unit tests (Node, Chromium, WebKit); `-- --changed master` while working
                               # (`npm run test:client:container` where WebKit can't run on the host)
npm run test:scripts
npm run check:plugin           # plugin build, php -l, PHPStan (Docker)
npm run stack:up               # once: build, start and seed this worktree's test stack
npm run test:integration       # integration suite; `-- test/<feature>/` for one feature
```

`npm run stack:dev` starts the dev stack, then `npm run dev` runs both dev servers; Vite proxies `/api` and
`/session` to the server on port 3001. `npm run dev:mock -w client` runs the UI against the fake library.
`npm run screenshots -w client` re-renders the README's screenshots and demo when the UI they show changes.

## Conventions

- Biome: single quotes, no semicolons, 2-space indent. The husky pre-commit hook runs
  `biome check --write --staged`.
- Two kinds of test. Unit tests are colocated: `*.spec.ts` under `server/src` (Vitest, supertest) and under
  `client/src` (Node), `*.browser.spec.tsx` (Chromium) and `*.webkit.browser.spec.tsx` (WebKit, touch).
  Integration tests live in `test/<feature>/` (`*.spec.ts` in a browser, `*.api.spec.ts` over HTTP). Every
  behaviour gets a test at the cheapest layer that shows it.
- A flaky test is a bug: root-cause and fix it, never rerun a suite to prove stability; prove the fix by
  forcing the slow path the race needs. Simulate slow paths instead of waiting for them. Tests act only on a
  settled app: the shared helpers wait for it, and a step that relies on the last one's results waits again
  (`settled()`, `appSettled()`).
- **Re-exports:** only a folder's `index.ts` passes on what other files export; import everything else from the
  file that defines it. The exceptions are the entry files of lazy chunks (`features/system/ui.ts`,
  `features/upload/lazy.ts`) and the icon set (`core/ui/icons.ts`).
- Conventional-commit prefixes (`feat:`, `fix:`, `docs:`, `chore:`, …) for commit subjects and PR titles.
- **Keyboard:** match `event.key`, and use only keys typable on US and Danish layouts (letters, digits,
  `, . - + ?`, named keys, `Ctrl/Cmd` with a letter or `Enter`); never `[ ] { } \ | @ $ ~`, F-keys, Alt or
  AltGr. Global keys go through `registerBindings`, Esc through `useKeyLayer`.
- **iPad:** never `user-select: none` on anything clickable or focusable (mark chrome with `noSelectProps`);
  take the pointer type from the press (`pressTarget`); nothing decorative over a text field takes pointer
  events; the page never scrolls vertically. Reasons in
  `docs/behaviour.md`, "iPad".
- **Plugin:** never modify FileBird (its tables, options or schema); folder changes only through its PHP
  functions. Plugin API changes are additive within a major, and shipped plugin source never changes
  without a `WPU_VERSION` bump.

## No process references

Names describe behaviour, and comments state reasons. Code, comments, test titles, file names, messages and
docs contain no paragraph numbers and no references to the planning process (its phases, work streams,
experiments, reviews and change requests): someone who never saw that process must understand the repository
from itself. The only decision reference allowed is an ADR number ("ADR 0007"), because ADRs are part of the
repository. Refer to an API document by path and heading (`docs/server-api.md`, "Upload recovery"). `npm run check`
runs the guard that enforces this, `scripts/check-process-references.mjs`; its patterns and allowlist are in
the script.

## The app must be deployable under any path

The app must work both at `/` and under any sub-path behind a reverse proxy that strips the prefix. Never
assume a particular mount path:

- Client code never uses root-relative URLs. API calls use `api/...` (no leading slash), static files
  `./...`. State lives in query parameters, never in path segments.
- Keep `base: './'` in `client/vite.config.ts` so the build references `./assets/...`.
- Tests in `server/src/app.spec.ts` check that the built `index.html` and JS bundle contain no
  root-relative URLs.
- The `session` endpoint stays at the app root (not under `api/`), and the session cookie is only ever set or
  cleared from there, without a `Path` attribute. Browsers then scope the cookie to the mount path without the
  app knowing it. Setting it from a deeper URL (e.g. under `api/`) would scope it to that directory instead.
- Relative URLs resolve against the page URL, so the app has a single entry URL (the mount root). The
  server's SPA fallback serves `index.html` for nested paths too, but assets don't resolve there. Adding a
  client-side router would need a different approach (e.g. a runtime `<base>`).

## No deployment specifics

This repository is public. Don't put hostnames, mount paths or other details of any particular deployment
in code, docs, commit messages or PRs. Use placeholders such as `example.com` and `/wp-upload/`.
