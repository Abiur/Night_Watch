# Night Watch — Real-Time Transaction Risk Engine

Night Watch is a rule-driven transaction risk engine with an operator workbench for compiling policy, replaying transactions, and inspecting the reason behind each decision. The console is built for a live contest demonstration: it includes a self-contained perspective-canvas neural network, transaction telemetry, a rule editor, and a Night 0 regression replay. The backend remains the source of truth for decisions.

**Contest:** RUET CSE Fest · **Runtime:** Node.js 18+ · **External frontend dependencies:** none

- **Vercel:** `https://<your-vercel-project>.vercel.app`
- **Render:** `https://<your-render-service>.onrender.com`
- **Demo video:** `<add-demo-video-link>`

## What is included

- Natural-language rule compilation and deterministic rule evaluation.
- Ordered event processing, idempotency, ledger updates, holds, freeze actions, and audit state.
- `APPROVE`, `HOLD`, and `DECLINE` decisions with optional debug trace.
- Night 0 batch replay with expected-versus-actual outcomes.
- Browser workbench with a 3D-projected canvas core, cyber-grid floor, transaction particles, mouse parallax, and decision-reactive pulses.
- Syntax-highlighted AST, JSON state, and transaction payload viewers; keyword pills and copy actions.
- ANSI-colored local/live verification output.

The 3D layer is a custom Canvas 2D perspective renderer. It does not load Three.js, WebGL libraries, remote fonts, CDNs, or other external assets. It is intentionally independent of the API so a graphics failure cannot stop transaction processing.

## Offline / "engine offline" fix (v11)

The UI used to show **engine offline** whenever it could not reach `/api/health` — e.g. when `public/index.html` was opened straight from disk (`file://`), hosted on a static host with no backend, or while a free-tier backend was down. Absolute asset paths (`/app.js`, `/styles.css`) also broke on `file://`.

Now `public/engine-local.js` is the *same* engine + compiler + routing bundled for the browser. If the backend is unreachable the UI switches automatically to **"engine online · browser mode"** and every feature (compile, evaluate, Night 0 batch, state, reset) keeps working. With a real backend nothing changes ("engine online"). Night 0 sample data is embedded (`public/night0-data.js`) so it also loads from `file://`.

Rebuild the bundle after editing anything in `lib/`: `npm i --no-save esbuild && npm run build:local` (then `node test/local.js`).

## Architecture

```mermaid
flowchart TD
  B[Browser Workbench] -->|same-origin /api calls| H[HTTP Handlers]
  B --> FX[Offline Perspective Canvas FX]
  H --> C[Core Rule Compiler]
  H --> E[Core Decision Engine]
  E --> K[Keyword and Feature Catalog]
  E --> S[Infrastructure State Store]
  E --> L[Optional LLM Fallback]
  H --> X[Batch, Reset, State]
  X --> E
  N[Night 0 Fixture] --> B
  N --> H
```

### Backend folder map

```text
nightwatch/
├── api/                       # Vercel function entrypoints
├── lib/
│   ├── core/
│   │   ├── compiler.js        # Rule language → AST
│   │   ├── engine.js          # Validation, ordering, ledger, decisions
│   │   └── keywords.js        # Feature and keyword catalog
│   ├── infra/
│   │   ├── store.js           # Optional persistent state adapter
│   │   └── llm.js             # Optional bounded-time fallback
│   ├── http/
│   │   ├── handlers.js        # Shared Vercel/Render HTTP routing
│   │   └── extra.js           # Batch, state, reset, debug trace
│   └── *.js                   # Backward-compatible CommonJS re-export shims
├── public/
│   ├── three-bg.js            # Offline perspective canvas engine
│   ├── app.js                 # Workbench interactions and API client
│   ├── styles.css             # Glass HUD and responsive layout
│   ├── index.html
│   └── night0.json
├── test/                      # Unit, regression, E2E, live, chaos tests
├── server.js                  # Render/Docker static + API server
├── vercel.json
└── package.json
```

`lib/*.js` files are compatibility shims. Existing imports from `api/`, `server.js`, and test files continue to resolve while new code can import from the domain folders.

## Verified local benchmarks — final pass

Measured in the supplied sandbox on **2026-12-10**. These are local test results, not production-host measurements.

| Verification | Measured result |
|---|---:|
| `npm test` | 67 assertions/checks passed; 0 reported failures |
| `npm run test:e2e` | 37 passed; 0 failed |
| E2E 30-request same-account burst | 30/30 HTTP 200; 28 ms wall; p50 18 ms; p95 26 ms; max 28 ms |
| `npm run test:chaos` | 20 passed; 0 failed |
| Chaos 40-request same-account burst | 40/40 HTTP 200; 40 ms wall |
| `BASE=http://127.0.0.1:3191 node test/live.js` | 21 passed; 0 failed |
| Live 20-request burst | 20/20 HTTP 200; 23 ms wall |
| JavaScript syntax checks | `app.js`, `three-bg.js`, engine and HTTP handlers passed |
| Vercel/Render behavior parity | 18/18 E2E cases passed |

Latency figures are wall-clock measurements from one local run. They are not service-level guarantees and should not be represented as production latency.

## API reference

All browser calls use relative same-origin paths. The shared `lib/http/handlers.js` dispatches API requests for both `server.js` and the Vercel function entrypoints.

| Method | Endpoint | Purpose / request |
|---|---|---|
| GET | `/api/health` | Health status |
| POST | `/api/compile` | `{ "text": "Hold if amount is more than 5000 taka" }` |
| POST | `/api/decide` | One event object; strict non-debug response |
| POST | `/api/decide?debug=true` | Same event; adds execution trace when available |
| POST | `/api/batch` | `{ "deliveries": [ ... ] }` or `{ "events": [ ... ] }` |
| GET | `/api/state` | Engine statistics and active session snapshots |
| POST | `/api/reset` | `{}`; may require `x-reset-token` when `RESET_TOKEN` is configured |

### cURL examples

```bash
# Health
curl -s http://localhost:3000/api/health

# Compile a rule
curl -s -X POST http://localhost:3000/api/compile \
  -H 'content-type: application/json' \
  -d '{"text":"Hold if amount is more than 5000 taka"}'

# Read state
curl -s http://localhost:3000/api/state

# Replay a batch fixture
curl -s -X POST http://localhost:3000/api/batch \
  -H 'content-type: application/json' \
  --data-binary @public/night0.json

# Reset (when RESET_TOKEN is configured)
curl -s -X POST http://localhost:3000/api/reset \
  -H 'content-type: application/json' \
  -H "x-reset-token: $RESET_TOKEN" -d '{}'
```

For a valid `SESSION_START` / `TRANSFER` request body, use the event shapes in `public/night0.json`; required fields are validated strictly, including Dhaka `+06:00` timestamps.

## Design assumptions

- **Decision precedence:** when multiple rules apply, severity is `DECLINE > HOLD > APPROVE`.
- **Rolling windows:** feature calculations use event time. The lower boundary is inclusive (`event_time >= current_time - window`), and the upper boundary is inclusive (`event_time <= current_time`). A current event is counted only for feature definitions configured to include it.
- **Entity classification:** the engine uses the explicit, normalized customer, account, counterparty, device, rail, and event fields in the submitted event stream. It does not infer a real-world identity from a name. Missing or incorrectly typed required values are rejected by validation.
- **Debug contract:** ordinary `/api/decide` responses do not add trace metadata. `?debug=true` or `X-Debug: true` enables trace enrichment.
- **State:** in-memory state is process-local. Use the configured persistent store for multi-instance/serverless deployments; Render is the simpler single-process demonstration target.

## Quickstart

Requires Node.js 18 or newer. The project has no mandatory npm dependencies.

```bash
cd nightwatch
npm start
# open http://localhost:3000
```

Run all local checks:

```bash
npm test
npm run test:e2e
npm run test:chaos
BASE=http://localhost:3000 node test/live.js
```

`test:chaos` boots a local server and checks malformed JSON, field types, invalid dates, debug/non-debug response shape, a 40-request same-account burst, and static/API deployment files.

## Deployment

### Render (recommended first deployment)

1. Push the repository to GitHub.
2. Create a Render **Web Service** from the repository.
3. Set the Root Directory to `nightwatch` if the repository contains the launch-kit files beside that folder.
4. Runtime: Node. Build command: `npm install` (or `true` for this dependency-free package). Start command: `node server.js`.
5. Add secrets such as `RESET_TOKEN` and persistent-store credentials in the Render dashboard, never in Git.
6. Deploy and verify `/api/health`, `/`, and the live test script.

### Vercel

1. Import the same GitHub repository.
2. Set Root Directory to `nightwatch`.
3. Deploy the static `public/` assets and `api/` functions using `vercel.json`.
4. Configure the persistent store credentials for multi-instance operation.
5. Run the live test against the deployed URL.

## Live verification

```bash
BASE=https://<your-render-url> node test/live.js
BASE=https://<your-vercel-url> node test/live.js
```

The live script checks static assets, health, reset behavior, compile, malformed input, normal/debug decision responses, invalid dates, batch, state, and a 20-request concurrent burst. It prints ANSI PASS/FAIL badges and measured burst wall time.

## v2 changelog (final)

- **Fix:** `reason_codes` now contain reasons only from matched rules whose decision equals the winning decision (`DECLINE > HOLD > APPROVE`). Covered by `test/reasons.js`.
- **Fix:** duplicate deliveries (same `session_id`, `seq`, payload; `received_at` may differ) return the stored result; verified by test.
- **Fix (UI):** the simulator only ever showed APPROVE because its session used the R-1 ruleset and presets never produced a SIM swap or failed logins. The session now installs the R-2 ruleset, and presets reproduce APPROVE, HOLD, DECLINE (SIM swap + new payee, insufficient funds), strictest-wins, duplicate delivery and a 400.
- **Fix (UI):** non-decision `ACK` responses no longer render as a green APPROVE; the latency sparkline path was malformed and never updated.
- **UI:** scroll-reveal system, scroll progress bar, aurora background, scroll-linked 3D canvas, cursor-spotlight card tilt, shimmer/ripple buttons, animated decision tally and history chips, inline SVG icon set. Respects `prefers-reduced-motion`.
