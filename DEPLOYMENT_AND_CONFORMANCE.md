# PivotProof T05 — Deployment Portability & Cognizant Profile Conformance

## 1. Portable Five-Service Configuration (`deployment-config.json`)

All five PivotProof services are configured from a single JSON source file:

- **Default local development profile:** [`deployment-config.json`](./deployment-config.json) (preserves the distinct local loopback origins so per-origin Cognizant consent, IndexedDB/localStorage links, and BYOK key/cookie isolation behave identically across tabs).
- **Distinct-HTTPS production example profile:** [`deployment-config.production.example.json`](./deployment-config.production.example.json).

| Service Key | Network / Role | Local Default Origin | Example Production HTTPS Origin |
| --- | --- | --- | --- |
| `planner` | `route_planner` (front: `route_planner_assistant`) | `http://127.0.0.1:8080` | `https://planner.pivotproof.example` |
| `supplier` | `orbus_case_adapter` (front: `orbus_case_specialist`) | `http://localhost:8081` | `https://orbus-adapter.pivotproof.example` |
| `venue` | `acc_venue_adapter` (front: `acc_venue_specialist`) | `http://[::1]:8083` | `https://acc-venue.pivotproof.example` |
| `externalSupplier` | `pelican_crate_hub` (front: `pelican_crate_advisor`) | `http://localhost:8084` | `https://crate-hub.pivotproof.example` |
| `router` | `pivotproof/deterministic-route-router-v1` (`/v1`) | `http://127.0.0.1:8089` | `https://router.pivotproof.example` |

### Applying a Deployment Profile

Run [`scripts/apply_deployment.mjs`](./scripts/apply_deployment.mjs):

```powershell
# Re-apply local defaults cleanly in place:
node .\scripts\apply_deployment.mjs

# Build & validate an isolated production HTTPS bundle without altering local files:
node .\scripts\apply_deployment.mjs --config .\deployment-config.production.example.json --out-dir .\dist-prod --audit-no-loopback
```

`apply_deployment.mjs` propagates all 5 configured origins into:
1. Client runtime module `planner/deployment-config.js` (imported by `state.js`, `app.js`, and `site.js` — zero hardcoded origins in planner UI HTML/JS).
2. `agent-manifest.json` on all four static sites (`llm_router.base_url`, Planner `allowed_peers`, and adapter descriptions).
3. `planner/route_planner.hocon` (`link_labels`, `tools`) and `publishers/pelican-crate-hub/pelican_crate_hub.hocon`, followed by recompilation & verification via `scripts/build_network.mjs --manifest` (`*.network.json`, `agent-mcp.json`, `.well-known/*`, `bridge/*`).
4. `planner/links.json` (`networks.route_planner` default bindings for `orbus_case_adapter` and `acc_venue_adapter`).
5. Bridge caller allowlists (`static CALLERS`) inside `publishers/*/bridge/bridge-actions.js`.
6. Publisher badges/notices (`index.html`, `pelican-crate-hub/site.js`) and synthetic test catalog `sourceUrls` in `pelican-crate-hub/crate-catalog.json` (preserving external real manufacturer URLs such as `pelican.com`).
7. CORS & router discovery via `scripts/serve_site.mjs` (`--cors-origin`) and `router/local-router.mjs` (reads `deployment-config.json` for bind host, port, `publicOrigin`, CORS, model ID, and exposes `/`, `/v1`, `/v1/models`).

### Additional Venues (`additionalVenues`)

A deployment config may add venue publishers beyond the single `venue` service. Scaffold
one from the template, then list it:

```powershell
node .\scripts\new_venue_adapter.mjs --out .\publishers\harbor-venue-adapter --network harbor_venue_adapter --origin http://localhost:8085 --label "Harbor Expo Center" --door-width 108 --door-height 90
node .\scripts\apply_deployment.mjs --config .\deployment-config.second-venue.example.json
```

`additionalVenues[]` entries accept `network`, `origin`, `frontMan`, `label`, and an
optional `folder`. `apply_deployment.mjs` then:

1. adds every venue URL to the planner `links.json`, `route_planner.hocon` `link_labels`
   and front-man `tools`, and `agent-manifest.json` `allowed_peers`;
2. writes `additionalVenues` into `planner/deployment-config.js`;
3. sets the new venue's `llm_router.base_url` and bridge caller allowlist;
4. builds and `--check`s the new `<network>.network.json`;
5. includes the new publisher folder in the loopback audit.

The venue contract is [`VENUE_ADAPTER_CONTRACT.md`](./VENUE_ADAPTER_CONTRACT.md). It
returns doorway dimensions and corridor widths W1/W2 with explicit `null` values plus
measurement endpoints, so no `planner/geometry.js` change is required. Verify it with
`scripts/check_partner.mjs <venue network URL> --origin <planner origin>`.

### Tested Locally vs. Still Requiring Real Public Hosting

- **Tested locally:**
  - Full generation of a distinct-HTTPS-origin build via `deployment-config.production.example.json` into a clean temp directory, verified with `build_network.mjs --check` and `auditNoLoopbackInBuild()` (0 accidental `127.0.0.1`, `localhost`, or `[::1]` URLs in any judge-facing `.html`, `.js`, `.json`, `.hocon`, `.well-known/*`, or `bridge/*` file).
  - Headless Chromium CDP test (`tests/t05_deployment.test.mjs`) navigating `https://planner.pivotproof.example/`, booting the Cognizant runtime over intercepted HTTPS origin responses, completing the camera-optional workflow via normal DOM controls, and confirming zero browser network requests hit loopback addresses.
- **Still requires real public hosting:**
  - DNS records and CA-signed TLS certificates for five separate origins, plus deploying `scripts/serve_site.mjs` (or equivalent static CDN/object hosting) with `Access-Control-Allow-Origin` and `runtime/sandbox-worker.js` CSP headers.
  - Deploying or hosting a publicly reachable HTTPS `llm_router` endpoint (`https://router.example/v1`) or relying purely on visitor BYOK keys via `⚙ AI model settings` (see §2 below).

---

## 2. Competition Profile & Conformance Audit

- **Pinned Organizer Specification:** *Minimum Viable Specification for a Worldwide Agentic Web*, **MVP Profile 0.3 (18 November 2026)**, Cognizant AI Lab `agentic-web` repository commit `a5efcf5` (`docs/worldwide_agentic_web_mvp_spec.md`).
- **Pinned Reference Browser Runtime:** `nsdeploy` browser runtime commit `53a787c` (2026-11-11) with Cognizant Open Agentic Web edits documented in [`planner/runtime/README.md`](./planner/runtime/README.md).
- **Automated Organizer Check (`conformance/check_site.mjs --local-site --scripted-only`):** Verified across all 4 static sites (`route_planner`, `orbus_case_adapter`, `acc_venue_adapter`, `pelican_crate_hub`). Every site returned **`Result: PASS`**.

### Deterministic Router vs. Real Neural Model Inference

| Component | Mode | What It Does | Requires Real LLM Inference? |
| --- | --- | --- | --- |
| `router/local-router.mjs` | `publisher_funded` deterministic local router (`pivotproof/deterministic-route-router-v1`) | Implements `GET /v1/models` and OpenAI-compatible SSE `POST /v1/chat/completions`; dispatches tool calls across any connected Cognizant peer (generic `website_*` discovery for unfamiliar publishers) using rule-based intent matching. | **No.** Zero neural inference; all doorway/corner-lock math runs deterministically in `planner/geometry.js`. |
| Visitor BYOK in `⚙ AI model settings` | Real model inference (Otari, OpenRouter, OpenAI, Gemini, Anthropic) | Sends prompts and tool schemas directly from the browser to `manifest.llm_router.byok_router` / selected provider using the visitor's key (never sent to peer publishers or router metadata, per MVP Spec §4). | **Yes** for arbitrary open-ended natural language reasoning beyond the deterministic router's patterns. Note: real external BYOK model calls require a live user API key and external provider connectivity; not run during offline CI (`--scripted-only`). |

### Spec Conformance Questions & Findings (Citing Spec Sections)

1. **`P1 page.runs` / `M4 manifest.router` (`MVP Spec §1.2, §4`):** When deployed locally, `llm_router.base_url` points to `http://127.0.0.1:8089/v1`. The organizer conformance check flags `WARN` that remote visitors cannot reach a loopback router on `127.0.0.1`, so `check_site.mjs` tests BYOK fallback using `byok_router` (`https://api.otari.ai/api/v1`) and passes. For a public non-loopback deployment, operators must either host `router/local-router.mjs` (or another OpenAI-compatible router) at the public HTTPS `router.origin` configured in `deployment-config.json` or instruct visitors to supply a BYOK key in `⚙ AI model settings`.
2. **Peer Network Composition & Agent Count (`MVP Spec §6, §3.2`):** The three Case/Venue publishers (`orbus_case_adapter`, `acc_venue_adapter`, `pelican_crate_hub`) are single-agent networks backed by grounded bridge site actions (`N5 INFO: One agent. §6 asks for a two-agent network; Stage 1 accepts one`). Meanwhile, the composed system running in the judge's browser spans four distinct origins (`route_planner` -> peers).
3. **Cross-Site Actions & Action Naming (`MVP Spec §1.2, §2.1, §3.1, §3.2, §7`):** MVP Spec §3.2 ("MVP boundary") notes that declarative peer network JSON execution is the minimum requirement, while cross-origin iframe action bridges (`bridge/action-bridge.html` + `bridge/bridge-actions.js`) are a Cognizant extension (`§7 Extensions: Cross-site browser actions`), and `website_*` site-action naming is accepted as `N8 INFO` under Stage 1 (`check_site.mjs`).
4. **HTTPS Public Artifacts (`MVP Spec §3.2, §3.3`):** Local `http://127.0.0.1` / `localhost` / `[::1]` origins yield expected `S2 site.https WARN` in `--local-site` mode; the production profile (`deployment-config.production.example.json`) switches every URL cleanly to `https://` for public hosting.

---

## 3. T05.1 Real-Transport & Browser-Launch Diagnostics

- **Hardened Browser Harness ([`scripts/chrome_harness.mjs`](./scripts/chrome_harness.mjs)):** Captures executable path (`CHROME` / `CHROME_BIN` / OS install paths), `Browser.getVersion`, `chrome.exitCode` / `signal`, `chrome.stderr` / `stdout` tails, and `lastCdpStep`, and never silently skips when Chromium is unavailable or fails. Distinguishes OS sandbox/environment restrictions (e.g., `"No usable sandbox"`) from application failures without passing `--no-sandbox`, `--disable-web-security`, or `--ignore-certificate-errors`.
- **Real HTTPS Socket Rehearsal (`tests/t05_deployment.test.mjs`):** Spawns all five actual built services (`serve_site.mjs` × 4 + `local-router.mjs`) over TLS sockets (`--tls-cert`, `--tls-key`, `--log`) across five distinct local HTTPS origins (`https://127.0.0.1:<p>`, `https://localhost:<p>`, `https://[::1]:<p>`) using a per-run temporary `openssl` SAN cert pinned solely to the isolated Chromium process via `--ignore-certificate-errors-spki-list=<sha256-spki>` (zero OS trust store changes and zero DevTools request fulfillment). Verifies default Orbus/ACC consent, denied consent (stale data cleared), unfamiliar publisher (`pelican_crate_hub`), unavailable peer (stale data cleared), and the camera-optional fixed-wall walkthrough.

---

## 4. Verified Live Public Vercel Deployment (Free Hobby Tier)

Generated via [`scripts/deploy_vercel.mjs`](./scripts/deploy_vercel.mjs) into [`deployment-config.vercel.json`](./deployment-config.vercel.json) with `--audit-no-loopback` (`loopbackFindings: []`):

- **Planner:** `https://pivotproof-planner-nu.vercel.app` (`route_planner`)
- **Orbus Adapter:** `https://pivotproof-orbus.vercel.app` (`orbus_case_adapter`)
- **ACC Venue Adapter:** `https://pivotproof-acc.vercel.app` (`acc_venue_adapter`)
- **Pelican Crate Hub:** `https://pivotproof-pelican.vercel.app` (`pelican_crate_hub`)
- **Deterministic Router:** `https://pivotproof-router.vercel.app` (`/v1/models`, `/v1/chat/completions`)

Live checks observed against those production URLs:
- **`scripts/check_partner.mjs`:** Passed (`OK`) for `orbus_case_adapter`, `acc_venue_adapter`, and `pelican_crate_hub` callable from `https://pivotproof-planner-nu.vercel.app`.
- **`conformance/check_site.mjs` (without `--local-site` or `--scripted-only`):** All 4 public site URLs returned `Result: PASS. The files and the page meet the Stage 1 criteria.` with `P2 page.model: PASS` hitting `https://pivotproof-router.vercel.app` HTTP 200 (zero warnings; `CONFORMANCE_OTARI_API_KEY` not set, so the optional Otari BYOK check did not run).
- **`scripts/verify_live_vercel.mjs`:** Passed (`0` loopback browser requests, `0` console errors) verifying live consent, provenance, declined stale-data purge, Pelican 0550 switch, `"Remeasure this span"`, ruler refinement `"Demonstrated across stated interval"`, and continuous path replay.
