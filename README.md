# PivotProof — Bulky-Delivery Route Planner

PivotProof is a browser-based Open Agentic Web application (built against [`cognizant-ai-labs/agentic-web`](https://github.com/cognizant-ai-labs/agentic-web) MVP Profile 0.3) that helps an exhibitor's delivery coordinator answer one practical question: **What do we know about this route, and what should we measure before sending the freight case?**

It queries separately hosted case-supplier and historical venue agent networks with explicit visitor consent, labels the source provenance of every dimension, flags unspecified corridor widths, shows where to measure, and lets a rough reading trigger **"Remeasure this span"** before a tighter ruler reading narrows uncertainty and unlocks **path replay** in the tabletop AR view.

> **Honest Demo Disclosure:** The browser demo runs without a camera using a labeled synthetic tabletop scene (47.04" fixed test wall). Physical marker tracking accuracy and real-world benefit to delivery coordinators still require field testing with live hardware and human participant trials. Local zero-key runs use a deterministic rule-based router (`pivotproof/deterministic-route-router-v1`), not neural LLM inference; visitors can switch to live neural inference with their own API key in **⚙ AI model settings** (default BYOK router: Hosted Otari `https://api.otari.ai/api/v1`, also supporting OpenRouter, OpenAI, Gemini, and Anthropic).

## Five-Service Architecture

All five services are driven from [`deployment-config.json`](./deployment-config.json) (see [`DEPLOYMENT_AND_CONFORMANCE.md`](./DEPLOYMENT_AND_CONFORMANCE.md) and [`PUBLISHER_CONTRACT.md`](./PUBLISHER_CONTRACT.md)):

| Service | Directory / Network | Default Local Origin | Role |
| --- | --- | --- | --- |
| **Planner** | `planner/` (`route_planner`) | `http://127.0.0.1:8080/` | Main coordinator UI, swept-turn interval geometry, tabletop 3D/AR view, and browser agent runtime |
| **Orbus Case Adapter** | `publishers/orbus-case-adapter/` (`orbus_case_adapter`) | `http://localhost:8081/` | Team-operated adapter referencing public Orbus OCF/OCF2/OCFM specs (not operated by Orbus) |
| **ACC Venue Adapter** | `publishers/acc-venue-adapter/` (`acc_venue_adapter`) | `http://[::1]:8083/` | Team-operated historical adapter referencing Lucky Leaf Expo 2023 / Albany Capital Center PDFs |
| **Pelican Crate Hub** | `publishers/pelican-crate-hub/` (`pelican_crate_hub`) | `http://localhost:8084/` | Team-operated external 3rd case publisher implementing `pivotproof-case-supplier/v1` |
| **Local Router** | `router/local-router.mjs` | `http://127.0.0.1:8089/v1` | Zero-key OpenAI-compatible SSE deterministic router (`publisher_funded: true`) |

`runtime/` (and its exact copies under `planner/runtime/` and `publishers/*/runtime/`) is unchanged from `cognizant-ai-labs/agentic-web` `skills/agentify-website/runtime/` (Apache 2.0, see `runtime/LICENSE.txt`).

## Quick Start (Local Development)

Start all five services from `deployment-config.json` (macOS/Linux/Windows, Node 22+):

```bash
node ./scripts/start_all.mjs
```

Or start each service individually in separate terminals:

```bash
node ./router/local-router.mjs
node ./scripts/serve_site.mjs ./planner --host 127.0.0.1 --port 8080 --open-as 127.0.0.1
node ./scripts/serve_site.mjs ./publishers/orbus-case-adapter --host 127.0.0.1 --port 8081 --open-as localhost
node ./scripts/serve_site.mjs ./publishers/acc-venue-adapter --host ::1 --port 8083
node ./scripts/serve_site.mjs ./publishers/pelican-crate-hub --host 127.0.0.1 --port 8084 --open-as localhost
```

Open **`http://127.0.0.1:8080/`** in your browser. All public agent artifacts (`agent-manifest.json`, `*.network.json`, `links.json`, `bridge/*`) are served with `Access-Control-Allow-Origin: *`.

## Production HTTPS Bundle & Loopback Audit

Generate and audit an isolated distinct-origin HTTPS build without modifying local dev files (replace example origins in a copy of [`deployment-config.production.example.json`](./deployment-config.production.example.json) with your real HTTPS hosts before deploying):

```bash
node ./scripts/apply_deployment.mjs --config ./deployment-config.production.example.json --out-dir ./dist-prod --audit-no-loopback
```

## Verification, Tests & Conformance

### 1. Unit Tests, Walkthrough & Manifest Checks

```bash
# If Chrome/Chromium is not in a standard OS path, set CHROME=/path/to/chrome
node --test "./tests/*.test.mjs"
node ./scripts/verify_walkthrough.mjs

node ./scripts/build_network.mjs ./planner/route_planner.hocon --manifest ./planner/agent-manifest.json --check
node ./scripts/build_network.mjs ./publishers/orbus-case-adapter/orbus_case_adapter.hocon --manifest ./publishers/orbus-case-adapter/agent-manifest.json --check
node ./scripts/build_network.mjs ./publishers/acc-venue-adapter/acc_venue_adapter.hocon --manifest ./publishers/acc-venue-adapter/agent-manifest.json --check
node ./scripts/build_network.mjs ./publishers/pelican-crate-hub/pelican_crate_hub.hocon --manifest ./publishers/pelican-crate-hub/agent-manifest.json --check
```

### 2. Official `agentic-web` Partner & Site Conformance Checks

With all five services running (or against your live HTTPS origins by omitting `--local-site`):

```bash
# Partner link checks (from cognizant-ai-labs/agentic-web)
node /path/to/agentic-web/skills/agentify-website/scripts/check_partner.mjs http://localhost:8081/orbus_case_adapter --origin http://127.0.0.1:8080
node /path/to/agentic-web/skills/agentify-website/scripts/check_partner.mjs http://[::1]:8083/acc_venue_adapter --origin http://127.0.0.1:8080
node /path/to/agentic-web/skills/agentify-website/scripts/check_partner.mjs http://localhost:8084/pelican_crate_hub --origin http://127.0.0.1:8080

# Official conformance gate (Planner + all 3 publishers)
node /path/to/agentic-web/conformance/check_site.mjs http://127.0.0.1:8080/ --local-site --scripted-only
node /path/to/agentic-web/conformance/check_site.mjs http://localhost:8081/ --local-site --scripted-only
node /path/to/agentic-web/conformance/check_site.mjs http://[::1]:8083/ --local-site --scripted-only
node /path/to/agentic-web/conformance/check_site.mjs http://localhost:8084/ --local-site --scripted-only
```

For live public HTTPS deployment, run `node /path/to/agentic-web/conformance/check_site.mjs <https-url>` (without `--local-site` or `--scripted-only`) against all four deployed origins so `S2 site.https`, `M2 manifest.cors`, `P1 page.runs`, `P2 page.model`, `P4 page.asks`, `P5 page.partner`, and `P6 page.key` all verify over TLS.

## Key Security & Consent Guarantees

- `planner/agent-manifest.json` registers all site actions under `actions.agentTools` with explicit `read` / `write` / `irreversible` effects (`reset_route_state` requires visitor confirmation before running).
- All three publishers expose only `read` actions in `bridge/bridge-actions.js`, scoped to the Planner origin (never sharing `write` with `"*"`).
- `planner/agent-manifest.json` lists default publisher origins in `allowed_peers` and keeps `peer_policy.mode: "open"` so judge-supplied `pivotproof-case-supplier/v1` publishers can be connected after explicit visitor consent on the runtime card.
- Visitor API keys entered in **⚙ AI model settings** go only to the configured model router (`P6 page.key`) and never leak into URLs, prompts, traces, or partner requests.

## License

- PivotProof application code and docs: [MIT License](./LICENSE).
- Unchanged Cognizant Open Agentic Web browser runtime (`runtime/`, `planner/runtime/`, `publishers/*/runtime/`): [Apache License 2.0](./runtime/LICENSE.txt).
