# PivotProof — Bulky-Delivery Route Planner

Local browser prototype for an exhibitor's delivery coordinator checking whether a rigid rectangular freight case can pass a documented venue receiving route, and highlighting which missing measurement controls the outcome.

## Startup Commands

Start all five services (`router`, `planner`, `supplier`, `venue`, `externalSupplier`) driven from [`deployment-config.json`](./deployment-config.json):

```powershell
node .\scripts\start_all.mjs
```

Or switch all five origins/manifests/compiled networks/CORS allowlists from a custom deployment config file (including production HTTPS profiles — see [`DEPLOYMENT_AND_CONFORMANCE.md`](./DEPLOYMENT_AND_CONFORMANCE.md)):

```powershell
node .\scripts\apply_deployment.mjs --config .\deployment-config.production.example.json --out-dir .\dist-prod --audit-no-loopback
```

Or start each local default service individually in separate terminals:

```powershell
node .\router\local-router.mjs
node .\scripts\serve_site.mjs .\planner --host 127.0.0.1 --port 8080 --open-as 127.0.0.1
node .\scripts\serve_site.mjs .\publishers\orbus-case-adapter --host 127.0.0.1 --port 8081 --open-as localhost
node .\scripts\serve_site.mjs .\publishers\acc-venue-adapter --host ::1 --port 8083
node .\scripts\serve_site.mjs .\publishers\pelican-crate-hub --host 127.0.0.1 --port 8084 --open-as localhost
```

Open in browser:
- **Planner:** `http://127.0.0.1:8080/`
- **Case Supplier Adapter (Team-Operated):** `http://localhost:8081/`
- **Venue Historical Adapter (Team-Operated):** `http://[::1]:8083/`
- **External 3rd Case Publisher (Contract `pivotproof-case-supplier/v1`):** `http://localhost:8084/` (Network URL: `http://localhost:8084/pelican_crate_hub`)

## Tests, Walkthrough & Conformance Checks

```powershell
node --test ".\tests\*.test.mjs"
node .\scripts\verify_walkthrough.mjs
node .\scripts\build_network.mjs .\planner\route_planner.hocon --manifest .\planner\agent-manifest.json --check
node .\scripts\build_network.mjs .\publishers\orbus-case-adapter\orbus_case_adapter.hocon --manifest .\publishers\orbus-case-adapter\agent-manifest.json --check
node .\scripts\build_network.mjs .\publishers\acc-venue-adapter\acc_venue_adapter.hocon --manifest .\publishers\acc-venue-adapter\agent-manifest.json --check
node .\scripts\build_network.mjs .\publishers\pelican-crate-hub\pelican_crate_hub.hocon --manifest .\publishers\pelican-crate-hub\agent-manifest.json --check
```
