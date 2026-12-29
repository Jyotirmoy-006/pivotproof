# PivotProof Venue Adapter Publisher Contract (`pivotproof-venue-adapter/v1`)

A venue publisher can plug into the PivotProof Bulky-Delivery Route Planner without
editing `planner/geometry.js`, the router, or any other planner source file. The planner
learns the venue only through this contract and the Cognizant Open Agentic Web link.

The contract mirrors `pivotproof-case-supplier/v1`: one static bundle, one `read`
bridge action, and a JSON response that keeps unknown dimensions explicitly `null`.

## 1. Artifacts on the venue origin

Host a static bundle on a distinct HTTP(S) origin with CORS on public discovery files
(`node scripts/serve_site.mjs <folder> --host <host> --port <port> --cors-origin "*"`):

| File | Requirement |
| --- | --- |
| `agent-manifest.json` | `networks[0].name`, `front_man`, `hocon: "./<network>.network.json"`, `actions.bridge: "./bridge/action-bridge.html"`, `actions.agentTools: ["get_venue_route_facts"]`, `deployment.mode: "static"` |
| `<network>.network.json` | Compiled with `node scripts/build_network.mjs <network>.hocon --manifest agent-manifest.json`; the front agent lists `website_get_venue_route_facts` |
| `links.json` | `{"version":1,"networks":{"<network>":{}}}` |
| `bridge/bridge-actions.js` | Registers `get_venue_route_facts` with `effect: "read"`, `availability: "bridge"`, and `callerOrigins` containing the planner origin |
| `venue-specs.json` | The published record described below |
| `runtime/` | Copied unchanged from the Cognizant `agentify-website/runtime/` bundle |

`templates/venue-adapter/` is a complete copy of this layout. Generate a new venue with:

```bash
node scripts/new_venue_adapter.mjs \
  --out publishers/<folder> \
  --network <venue_network_name> \
  --label "<Venue Name>" \
  --origin <venue origin> \
  --record-type historical|current|synthetic-template-example \
  --adapter-notice "<team-operated adapter notice>" \
  --door-width <inches> --door-height <inches>
```

## 2. Read action response schema

`get_venue_route_facts` returns this JSON object (or the same JSON as a string, or inside
`{"cruse":1,"text":"<json>"}`):

```json
{
  "contract": "pivotproof-venue-adapter/v1",
  "publisherNetwork": "harbor_venue_adapter",
  "adapterNotice": "Team-operated adapter notice shown to the coordinator.",
  "historical": false,
  "recordType": "current",
  "historicalLabel": "CURRENT (2026 venue guidelines)",
  "retrievedDate": "2026-12-28",
  "retrievedAt": "2026-12-28T19:00:00.000Z",
  "sources": [
    {
      "title": "Venue receiving guidelines, p. 4",
      "url": "https://venue.example/guidelines.pdf",
      "date": "2026",
      "historical": false
    }
  ],
  "venue": {
    "name": "Harbor Expo Center",
    "doorway": {
      "label": "Largest receiving doorway",
      "widthIn": 108,
      "heightIn": 90
    },
    "freightElevator": {
      "cabWidthIn": null,
      "cabDepthIn": null,
      "doorWidthIn": null,
      "doorHeightIn": null,
      "capacityLbs": null
    },
    "corridor": {
      "approachWidthIn": null,
      "afterWidthIn": null,
      "ceilingHeightIn": null
    }
  },
  "missingDimensions": [
    {
      "key": "approachWidthIn",
      "label": "Service corridor width (W1)",
      "reason": "The record does not publish the corridor clear width.",
      "endpoints": {
        "a": "Approach-corridor inner wall face (y = 0)",
        "b": "Approach-corridor opposite wall face (y = W1)"
      }
    },
    {
      "key": "afterWidthIn",
      "label": "Post-doorway / turning corridor width (W2)",
      "reason": "No turning-corridor width is published.",
      "endpoints": {
        "a": "Inner corner wall face at the 90° turn (x = 0)",
        "b": "Opposite Leg-2 wall face (x = W2)"
      }
    }
  ],
  "nonClaims": [
    "Does NOT infer any dimension not present in the source record.",
    "Does NOT claim any delivery occurred."
  ]
}
```

### Required fields and missing-fact rules

- `contract` must equal `pivotproof-venue-adapter/v1`.
- `recordType` is one of `historical`, `current`, or `synthetic-template-example`.
  `historical` records must set `historical: true` and name the event or manual date in
  `historicalLabel`; `current` records must set `historical: false`.
- `retrievedDate` is when the record was read (`YYYY-MM-DD`). `retrievedAt` is the
  per-call ISO timestamp. Keep both distinct from the record's own date.
- `sources[]` must carry the public URL, title, and date actually read.
- `venue.doorway.widthIn` and `heightIn` must be positive numbers in US inches, or
  `null` when unpublished.
- `venue.corridor.approachWidthIn` (W1), `afterWidthIn` (W2), and `ceilingHeightIn`
  **must be `null` or omitted when the record does not publish them.** Never guess.
- Every `null` corridor width must appear in `missingDimensions` with:
  - `key` matching the corridor field name,
  - `reason` quoting what the record does or does not say,
  - `endpoints.a` / `endpoints.b` naming the two physical wall faces to measure.
- `nonClaims` must state that unpublished dimensions are not inferred.

The planner preserves `null` values, leaves dependent checks `UNRESOLVED`, and uses the
endpoint notes when it generates a **Venue Measurement Request**.

## 3. Register the venue with the planner

1. Scaffold the venue (above) and edit `venue-specs.json` with the real record.
2. Add an entry to `additionalVenues` in a deployment config:

   ```json
   "additionalVenues": [
     {
       "network": "harbor_venue_adapter",
       "origin": "http://localhost:8085",
       "frontMan": "harbor_venue_adapter_specialist",
       "label": "Harbor Expo Center Venue Adapter (Team-Operated)",
       "folder": "publishers/harbor-venue-adapter"
     }
   ]
   ```

3. Apply it:

   ```bash
   node scripts/apply_deployment.mjs --config deployment-config.second-venue.example.json
   ```

   `apply_deployment.mjs` writes the second venue into the planner `links.json`,
   `route_planner.hocon` `link_labels` and front-man `tools`, `agent-manifest.json`
   `allowed_peers`, `planner/deployment-config.js` `additionalVenues`, and the venue's
   own bridge caller allowlist. It then builds and `--check`s every network.

   The planner keeps `publisherNetwork`, `venue.name`, `recordType`, and
   `historicalLabel` from the returned facts, so the provenance ledger names the venue
   that actually answered instead of assuming the default ACC adapter.
4. Verify it like any partner:

   ```bash
   node scripts/check_partner.mjs http://localhost:8085/harbor_venue_adapter \
     --origin http://127.0.0.1:8080
   ```

No file under `planner/` needs a geometry edit: the planner treats the second venue as
another peer network URL and the same deterministic engine evaluates its facts.

## 4. Safety rules

- Keep the bridge action `read` only. Do not expose writes from a venue adapter.
- Do not put API keys, tokens, or visitor credentials in `venue-specs.json`, the
  manifest, or any exported planner session.
- A venue adapter must never present itself as the venue. Keep the team-operated notice
  in `adapterNotice`, the page header, and the front-agent instructions.
