# Venue Adapter Template (`pivotproof-venue-adapter/v1`)

Copy this folder to scaffold a second venue publisher that the PivotProof
`route_planner` can query with no change to `planner/geometry.js`.

## Scaffold

```bash
node scripts/new_venue_adapter.mjs \
  --out publishers/harbor-venue-adapter \
  --network harbor_venue_adapter \
  --label "Harbor Expo Center" \
  --origin http://localhost:8085 \
  --record-type historical \
  --adapter-notice "Team-operated historical adapter referencing the public Harbor Expo Center 2024 manual." \
  --door-width 108 --door-height 90
```

The script replaces every placeholder token, copies `runtime/`, writes
`<network>.hocon`, and runs `scripts/build_network.mjs --check`.

## Register it with the planner

Add an entry to `additionalVenues` in your deployment config, then run
`scripts/apply_deployment.mjs`. That propagates the second venue URL into the
planner `links.json`, `link_labels`, front-man tools, `allowed_peers`, and
`deployment-config.js`.

```json
"additionalVenues": [
  {
    "network": "harbor_venue_adapter",
    "origin": "http://localhost:8085",
    "frontMan": "harbor_venue_specialist",
    "label": "Harbor Expo Center Venue Adapter (Team-Operated)",
    "folder": "publishers/harbor-venue-adapter"
  }
]
```

## Check it

```bash
node scripts/check_partner.mjs http://localhost:8085/harbor_venue_adapter \
  --origin http://127.0.0.1:8080
```

Replace the synthetic doorway values and source URL in `venue-specs.json`
before calling the adapter real. Keep every unpublished corridor width as
`null` and list it under `missingDimensions` with its measurement endpoints.
