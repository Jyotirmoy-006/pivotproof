# PivotProof — Bulky-Delivery Route Planner

Browser prototype for an exhibitor's delivery coordinator deciding whether a rigid rectangular freight case can pass a documented venue receiving route, and showing which missing measurement controls the answer.

Built for the **Cognizant Open Agentic Web Challenge** (MVP Profile 0.3 / `nsdeploy` browser runtime).

> **Honest Scope Disclosure:** Published case specs (Orbus OCF / Pelican 0550) and the Lucky Leaf Expo 2023 Albany Capital Center venue manual (historical April 2023 record) are kept strictly distinct from tabletop test geometry and synthetic example camera frames. Physical camera marker accuracy and human delivery-coordinator usability gains remain unverified without live hardware trials.

---

## Live Public Deployment (Vercel Hobby)

| Service | Network / Role | Public Production URL |
| --- | --- | --- |
| **Route Planner** | `route_planner` (`route_planner_assistant`) | https://pivotproof-planner-nu.vercel.app |
| **Orbus Case Adapter** | `orbus_case_adapter` (team-operated adapter) | https://pivotproof-orbus.vercel.app |
| **ACC Historical Venue Adapter** | `acc_venue_adapter` (historical April 2023 adapter) | https://pivotproof-acc.vercel.app |
| **Pelican Crate Hub** | `pelican_crate_hub` (3rd contract publisher `pivotproof-case-supplier/v1`) | https://pivotproof-pelican.vercel.app |
| **Deterministic Route Router** | `pivotproof/deterministic-route-router-v1` (`/v1`) | https://pivotproof-router.vercel.app |

Cross-origin network URLs for connecting external peers inside the Planner:
- `https://pivotproof-orbus.vercel.app/orbus_case_adapter`
- `https://pivotproof-acc.vercel.app/acc_venue_adapter`
- `https://pivotproof-pelican.vercel.app/pelican_crate_hub`

---

## Verified Public Checks & Test Results

- **Automated Test Suite (`node --test ".\tests\*.test.mjs"`):** `41` tests, including geometry corner-lock bounds, adaptive anti-tunneling swept verification, planar AR homography registration/loss, precision/lower-domain boundary protection, production HTTPS loopback audit, intercepted browser check, 5-service real TLS socket rehearsal, venue measurement requests, session key-safety, and second-venue scaffolding. In a Chromium-enabled environment the two browser UI tests run too; a container without a usable Chromium sandbox reports `39 pass / 2 fail (ECONNRESET on browser launch)`.
- **Cross-Origin Partner Checks (`scripts/check_partner.mjs`):** `OK` for `orbus_case_adapter`, `acc_venue_adapter`, and `pelican_crate_hub` callable from `https://pivotproof-planner-nu.vercel.app`.
- **Organizer Stage 1 Conformance (`conformance/check_site.mjs`, no `--local-site`, no `--scripted-only`):**
  - `https://pivotproof-planner-nu.vercel.app/route_planner` -> **PASS** (`S1`, `S2 HTTPS`, `M1–M5`, `L1`, `N1–N12`, `F1`, `R1`, `P1`, `P2 real model -> pivotproof-router.vercel.app HTTP 200`, `P3–P6`)
  - `https://pivotproof-orbus.vercel.app/orbus_case_adapter` -> **PASS** (`P2` HTTP 200 via `pivotproof-router.vercel.app`)
  - `https://pivotproof-acc.vercel.app/acc_venue_adapter` -> **PASS** (`P2` HTTP 200 via `pivotproof-router.vercel.app`)
  - `https://pivotproof-pelican.vercel.app/pelican_crate_hub` -> **PASS** (`P2` HTTP 200 via `pivotproof-router.vercel.app`)
  - *(Note: Setting `CONFORMANCE_OTARI_API_KEY` locally additionally exercises the optional Otari BYOK check.)*
- **Fresh-Browser Public Walkthrough (`scripts/verify_live_vercel.mjs`):** **PASS** against `https://pivotproof-planner-nu.vercel.app/` (`0` loopback requests, `0` console errors) verifying consent, provenance, declined-peer stale-data purge, unfamiliar Pelican 0550 switch, `"Remeasure this span"` (`47.18"` `[46.89" .. 47.47"]`), and `3.92 in @ 1:12` refinement (`47.04"` `[46.98" .. 47.1"]` -> `"Demonstrated across stated interval"`) + continuous path replay.

---

## Venue-Side Sprint Additions

- **Venue Measurement Request:** the planner now generates a copyable, human-ready request from the current check. It includes the selected case and supplier provenance (source URLs and published/recorded date), the documented doorway clearance status, every missing or ambiguous span with Endpoint A/B coordinates, the minimum clearance needed, and any observed span marked **"Remeasure this span"**. Copy it from the planner panel or read it through the `get_missing_measurement_request` action (`effect: "read"`).
- **Save & Resume:** autosaves the coordinator session to `localStorage`, supports **Export Session JSON** / **Import Session JSON**, and never serializes an LLM provider key. A restored session is marked **unverified** and asks the visitor to re-verify peers before new cross-origin calls. The existing `reset_route_state` action stays `irreversible` and also clears the saved session after confirmation.
- **Second Venue Template:** [`templates/venue-adapter/`](./templates/venue-adapter/) plus [`VENUE_ADAPTER_CONTRACT.md`](./VENUE_ADAPTER_CONTRACT.md) define `pivotproof-venue-adapter/v1`. Scaffold with `node scripts/new_venue_adapter.mjs`, register the folder under `additionalVenues` in a deployment config, and `scripts/apply_deployment.mjs` wires it into the planner links, tool list, and `allowed_peers`. No `planner/geometry.js` change is needed.

## Local Startup, Build & Verification Commands

Start all five local services from [`deployment-config.json`](./deployment-config.json):

```powershell
node .\scripts\start_all.mjs
```

Build and validate a custom deployment configuration (e.g., [`deployment-config.vercel.json`](./deployment-config.vercel.json) or [`deployment-config.production.example.json`](./deployment-config.production.example.json)):

```powershell
node .\scripts\apply_deployment.mjs --config .\deployment-config.vercel.json --out-dir .\dist-prod --audit-no-loopback
```

Deploy all five services to Vercel Hobby:

```powershell
node .\scripts\deploy_vercel.mjs
```

Run tests and walkthroughs:

```powershell
node --test ".\tests\*.test.mjs"
node .\scripts\verify_walkthrough.mjs
node .\scripts\verify_live_vercel.mjs
```

---

## Licensing & Attribution

- **Original PivotProof Code ([`LICENSE`](./LICENSE)):** Licensed under the **MIT License** (`Copyright (c) 2026 Jyotirmoy Santra and PivotProof Contributors`). This covers the route geometry engine (`planner/geometry.js`), coordinator UI and AR planar tracker (`planner/state.js`, `planner/app.js`, `planner/viewer.js`, `planner/ar-tracker.js`), team-operated publisher adapters (`publishers/`), deterministic OpenAI-compatible router (`router/local-router.mjs`), deployment/verification scripts (`scripts/`), and tests (`tests/`).
- **Third-Party Browser Runtime (`Apache License 2.0`):** The bundled Cognizant / `nsdeploy` Open Agentic Web browser runtime in [`planner/runtime/`](./planner/runtime/), `publishers/*/runtime/`, and [`runtime/`](./runtime/) retains its upstream **Apache License, Version 2.0** (`runtime/LICENSE.txt`) and modification notices (`planner/runtime/README.md`).
- **Source Documentation Attribution:** Product and venue specification figures preserve original source URLs, retrieval dates, and explicit labels (`team-operated adapter` / `historical April 2023 record` for Orbus OCF, Pelican 0550, and Albany Capital Center / Lucky Leaf Expo 2023).
