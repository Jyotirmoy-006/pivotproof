# PivotProof Case Supplier Publisher Contract (`pivotproof-case-supplier/v1`)

Any independent or team-operated Case Supplier site can plug into the PivotProof Bulky-Delivery Route Planner through the browser without editing any Planner (`planner/*`) or Router (`router/*`) source code, provided it implements this contract.

> **Venue publishers:** use [`VENUE_ADAPTER_CONTRACT.md`](./VENUE_ADAPTER_CONTRACT.md)
> and [`templates/venue-adapter/`](./templates/venue-adapter/) instead. A venue adapter
> returns doorway dimensions and corridor widths W1/W2 (with explicit `null` values and
> measurement endpoints) through the read action `get_venue_route_facts`. Add it to a
> deployment config under `additionalVenues`; no planner geometry change is needed.

## 1. Hosting & Cognizant Open Agentic Web Artifacts

Host a static Cognizant Open Agentic Web bundle on a distinct HTTP(S) origin with `Access-Control-Allow-Origin: *` on public discovery/network files (for example via `node scripts/serve_site.mjs <folder> --host <host> --port <port>`):

1. `agent-manifest.json`
   - `networks[0].name`: unique network identifier (e.g., `pelican_crate_hub`)
   - `networks[0].front_man`: front agent name in the HOCON/network file
   - `networks[0].hocon`: `./<network>.network.json`
   - `actions.bridge`: `"./bridge/action-bridge.html"`
   - `actions.agentTools`: array naming the read action(s) exposed to callers (e.g., `["list_freight_crates"]`)
   - `deployment.mode`: `"static"`
2. `<network>.network.json` (compiled via `node scripts/build_network.mjs <network>.hocon --manifest agent-manifest.json`)
   - Front agent must list `website_<action_name>` in its `tools` and return the structured JSON catalog when asked.
3. `links.json`
4. `bridge/action-bridge.html`, `bridge/agent-manifest.json`, and `bridge/bridge-actions.js`
   - `bridge/bridge-actions.js` must register the read action with:
     - `effect: "read"`
     - `availability: "bridge"`
     - `callerOrigins`: must include the Planner origin (`"http://127.0.0.1:8080"`) or `"*"` if the catalog is public.
5. `runtime/` copied unchanged from the Cognizant `agentify-website/runtime/` folder.

## 2. Read Action & Agent Output Schema (`pivotproof-case-supplier/v1`)

The peer agent's response (JSON string or `{"cruse":1,"text":"..."}` wrapping JSON) must include:

```json
{
  "contract": "pivotproof-case-supplier/v1",
  "publisher": "<network_name>",
  "adapterNotice": "Team-operated publisher / adapter notice...",
  "retrievedAt": "2026-12-27T00:00:00.000Z",
  "cases": [
    {
      "id": "unique-case-id",
      "name": "Human-readable case name",
      "lengthIn": 53,
      "widthIn": 42,
      "heightIn": 28,
      "weightLbs": 92,
      "publishedDate": "2026-12-27",
      "recordType": "team-operated-external-catalog",
      "sourceUrls": ["https://example.org/spec"]
    }
  ]
}
```

### Required Dimension & Missing-Fact Rules
- `lengthIn`, `widthIn`, and `heightIn` must be positive numbers in **US inches**.
- If any required dimension is unknown or omitted (`null` or missing key), the publisher **must omit it or return `null`** rather than guessing. The Planner preserves the missing field and leaves dependent route checks `UNRESOLVED`.

## 3. Registration / Origin Configuration Still Required

1. **Publisher side:** Configure `callerOrigins` in `bridge/bridge-actions.js` to include the Planner's origin (or `"*"` for public catalogs) and serve static files with CORS enabled (`--cors-origin` in `scripts/serve_site.mjs`). For the five bundled team-operated services (`planner`, `supplier`, `venue`, `externalSupplier`, `router`), running `node scripts/apply_deployment.mjs [--config deployment-config.json]` propagates origins cleanly across all manifests, HOCON/compiled networks, `links.json`, and bridge `CALLERS` allowlists.
2. **Planner / Judge side:** Enter the publisher's network URL (`<origin>/<network_name>`, e.g., `<externalSupplierOrigin>/pelican_crate_hub` or `http://localhost:8084/pelican_crate_hub` in default local dev) into the Planner UI's **External Case Supplier Publisher** input and approve the Cognizant consent card when prompted.
   - Because `planner/agent-manifest.json` sets `peer_policy.mode: "open"`, no manifest edit is needed for local/judge testing; if locking `peer_policy.mode` to `"closed"` for production, add the publisher's origin to `planner/agent-manifest.json` `allowed_peers`.
