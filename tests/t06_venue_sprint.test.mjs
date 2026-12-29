import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildMeasurementRequest } from "../planner/measurement-request.js";
import { ActionRegistry } from "../planner/runtime/actions.js";
import {
  parseSessionPayload,
  SESSION_STORAGE_KEY,
  sessionNeedsPeerReverification,
} from "../planner/session.js";
import { RoutePlannerApp } from "../planner/state.js";
import { startLocalRouter } from "../router/local-router.mjs";
import { applyDeployment } from "../scripts/apply_deployment.mjs";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const SCAFFOLD = path.join(REPO_ROOT, "scripts", "new_venue_adapter.mjs");
const BUILD = path.join(REPO_ROOT, "scripts", "build_network.mjs");

function makeMemoryStorage() {
  const map = new Map();
  return {
    map,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  };
}

async function withTempDir(fn) {
  const dir = await mkdtemp(path.join(tmpdir(), "pivotproof-t06-"));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function harborVenueFacts() {
  return {
    publisherNetwork: "harbor_venue_adapter",
    networkUrl: "http://localhost:8085/harbor_venue_adapter",
    recordType: "synthetic-template-example",
    historical: false,
    adapterNotice: "Team-operated synthetic template example; not a real venue record.",
    venue: {
      name: "Harbor Expo Center Venue Adapter (Synthetic Template Example)",
      doorway: { widthIn: 100, heightIn: 86 },
      corridor: { approachWidthIn: 50, afterWidthIn: 52, ceilingHeightIn: null },
    },
  };
}

function scaffold(outDir, network, extra = []) {
  const output = execFileSync(
    process.execPath,
    [
      SCAFFOLD,
      "--out",
      outDir,
      "--network",
      network,
      "--label",
      "T06 Test Venue",
      "--origin",
      "http://localhost:8095",
      "--adapter-notice",
      "Team-operated synthetic test adapter for automated verification; not a real venue record.",
      "--door-width",
      "108",
      "--door-height",
      "90",
      ...extra,
    ],
    { cwd: REPO_ROOT, encoding: "utf8" }
  );
  return JSON.parse(output);
}

test("T06 venue measurement request lists missing W1/W2, provenance, endpoints, and minimum clearance", () => {
  RoutePlannerApp.page.resetState();
  RoutePlannerApp.page.loadPreset("real-records");
  const bundle = RoutePlannerApp.getEvaluationBundle();
  const request = buildMeasurementRequest(bundle);

  assert.equal(request.schema, "pivotproof-venue-measurement-request/v1");
  assert.equal(request.case.name, "Orbus OCF Freight Case");
  assert.match(request.case.provenance, /Orbus OCF/);
  assert.match(request.case.sourceUrls.join(" "), /orbus\.com/);
  assert.equal(request.doorway.status, "DEMONSTRATED");
  assert.match(request.doorway.detail, /margin/);

  const byKey = new Map(request.measurements.map((m) => [m.key, m]));
  assert.ok(byKey.has("approachWidthIn"), "W1 must be requested");
  assert.ok(byKey.has("afterWidthIn"), "W2 must be requested");
  assert.match(byKey.get("approachWidthIn").endpoints.summary, /Endpoint A/);
  assert.match(byKey.get("afterWidthIn").endpoints.summary, /Endpoint A \(Inner corner wall, x = 0\)/);
  assert.equal(byKey.get("approachWidthIn").requiredMinimumIn, 40);
  assert.match(byKey.get("approachWidthIn").requiredMinimumBasis, /absolute minimum/i);
  assert.match(request.text, /Minimum clearance needed:/);
  assert.match(request.text, /Service \/ approach corridor width \(W1\)/);
  assert.match(request.text, /Post-doorway \/ turning corridor width \(W2\)/);
});

test("T06 measurement request turns an ambiguous observed span into a Remeasure this span request", () => {
  RoutePlannerApp.page.resetState();
  RoutePlannerApp.page.loadPreset("tabletop-one-unknown");
  RoutePlannerApp.page.updateMeasurement({
    afterWidthIn: 47.02,
    sourceKind: "ar-tabletop-pick",
    sourceLabel: "AR pick",
    uncertaintyIn: 0.29,
  });
  const bundle = RoutePlannerApp.getEvaluationBundle();
  assert.equal(bundle.decision.headline, "Measure this width again");

  const request = buildMeasurementRequest(bundle);
  assert.ok(request.remeasure);
  assert.equal(request.remeasure.requiredMinimumIn, 46.94);
  assert.match(request.remeasure.interval.text, /46\.73/);
  assert.match(request.remeasure.interval.text, /47\.31/);
  assert.match(request.text, /"Measure this width again"/);
  assert.match(request.text, /Observed: 47\.02/);
  assert.match(request.text, /Minimum clearance needed: >= 46\.94/);
});

test("T06 save/export/import round-trips measurements and tolerances without touching geometry", () => {
  RoutePlannerApp.page.resetState();
  RoutePlannerApp.page.loadPreset("tabletop-near-boundary");
  RoutePlannerApp.page.updateMeasurement({
    afterWidthIn: 48.25,
    sourceKind: "tabletop-ruler",
    sourceLabel: "Ruler",
    uncertaintyIn: 0.02,
  });
  RoutePlannerApp.page.setTolerances({ sideClearanceIn: 0.75 });

  const exported = RoutePlannerApp.page.exportSession();
  assert.equal(exported.schema, "pivotproof-session/v1");
  assert.equal(exported.snapshot.corridor.afterWidthIn, 48.25);
  assert.equal(exported.snapshot.tolerances.sideClearanceIn, 0.75);

  RoutePlannerApp.page.loadPreset("real-records");
  const imported = RoutePlannerApp.page.importSession(exported.json);
  assert.equal(imported.ok, true);
  assert.equal(imported.scenarioMode, "tabletop");
  assert.equal(imported.corridor.afterWidthIn, 48.25);
  assert.equal(imported.tolerances.sideClearanceIn, 0.75);
  assert.equal(imported.observationMeta.afterWidthIn.sourceKind, "tabletop-ruler");

  const rejected = parseSessionPayload({ schema: "wrong/v0" });
  assert.equal(rejected.ok, false);
  assert.match(rejected.errors.join(" "), /Unsupported session schema/);

  const malformedCase = parseSessionPayload({
    ...exported.snapshot,
    cases: [{ id: "broken", lengthIn: "51", widthIn: 39, heightIn: 24 }],
  });
  assert.equal(malformedCase.ok, false);
  assert.match(malformedCase.errors.join(" "), /cases\[0\]\.lengthIn/);
});

test("T06 saved state never contains an LLM API key, token, or BYOK credential", () => {
  RoutePlannerApp.page.resetState();
  RoutePlannerApp.state.apiKey = "sk-live-should-never-persist";
  RoutePlannerApp.state.byokKey = "sk-byok-should-never-persist";
  RoutePlannerApp.state.inferenceMode = { kind: "real-model-byok", apiKey: "sk-inference-never" };
  RoutePlannerApp.state.session.apiKey = "sk-session-never";
  RoutePlannerApp.state.cases[0].apiKey = "sk-case-nested-never";
  RoutePlannerApp.state.supplierPeer.url = "https://supplier.example/cases?api_key=sk-live-url-12345678&view=compact";
  RoutePlannerApp.state.provenance.caseDims = "Bearer sk-bearer-12345678 from the supplier";

  const exported = RoutePlannerApp.page.exportSession();
  const serialized = exported.json;
  for (const secret of [
    "sk-live-should-never-persist",
    "sk-byok-should-never-persist",
    "sk-inference-never",
    "sk-session-never",
    "sk-case-nested-never",
    "sk-live-url-12345678",
    "sk-bearer-12345678",
  ]) {
    assert.equal(serialized.includes(secret), false, `${secret} leaked into the exported session`);
  }
  assert.doesNotMatch(serialized, /"(apiKey|byokKey|api_key|token|secret|password)"/i);
  assert.match(serialized, /api_key=\[redacted\]/);
  assert.equal(Object.prototype.hasOwnProperty.call(exported.snapshot, "apiKey"), false);

  delete RoutePlannerApp.state.apiKey;
  delete RoutePlannerApp.state.byokKey;
  delete RoutePlannerApp.state.session.apiKey;
  delete RoutePlannerApp.state.cases[0].apiKey;
  RoutePlannerApp.page.resetState();
});

test("T06 restored sessions require fresh peer verification and the irreversible reset clears saved storage", () => {
  const storage = makeMemoryStorage();
  globalThis.localStorage = storage;
  try {
    RoutePlannerApp.page.resetState();
    RoutePlannerApp.state.supplierPeer = { mode: "external-link", url: "https://supplier.example/cases" };
    RoutePlannerApp.state.peerStatus.supplierMode = "cognizant-peer-verified";
    RoutePlannerApp.state.peerStatus.venueMode = "cognizant-peer-verified";
    const exported = RoutePlannerApp.page.exportSession();
    assert.equal(sessionNeedsPeerReverification(exported.snapshot), true);

    RoutePlannerApp.page.loadPreset("real-records");
    const imported = RoutePlannerApp.page.importSession(exported.json);
    assert.equal(imported.ok, true);
    assert.equal(imported.session.livePeerVerificationRequired, true);
    assert.match(imported.session.peerOrigins.join(" "), /supplier\.example/);

    const verified = RoutePlannerApp.page.applyPeerFacts({
      supplier: { consented: true, data: { publisher: "supplier", cases: [] } },
      venue: { consented: true, data: { venue: { doorway: { widthIn: 114, heightIn: 92 } } } },
    });
    assert.equal(verified.session.livePeerVerificationRequired, false);
    assert.ok(verified.session.livePeerVerificationAt);

    const saved = RoutePlannerApp.page.saveSession();
    assert.equal(saved.ok, true);
    assert.ok(storage.getItem(SESSION_STORAGE_KEY));

    RoutePlannerApp.page.resetState();
    assert.equal(storage.getItem(SESSION_STORAGE_KEY), null);
  } finally {
    delete globalThis.localStorage;
    RoutePlannerApp.page.resetState();
  }
});

test("T06 switching venue identity clears the previous venue's measured width and doorway", () => {
  RoutePlannerApp.page.resetState();
  RoutePlannerApp.page.loadPreset("real-records");
  RoutePlannerApp.page.updateMeasurement({
    approachWidthIn: 47.25,
    sourceKind: "coordinator-manual-in",
    sourceLabel: "Measured at the first venue",
    uncertaintyIn: null,
  });
  assert.equal(RoutePlannerApp.state.corridor.approachWidthIn, 47.25);
  assert.equal(RoutePlannerApp.state.doorway.widthIn, 114);

  const switched = RoutePlannerApp.page.applyPeerFacts({
    venue: {
      consented: true,
      data: {
        publisherNetwork: "t06_second_venue_adapter",
        networkUrl: "http://localhost:8095/t06_second_venue_adapter",
        recordType: "synthetic-template-example",
        historical: false,
        venue: {
          name: "T06 Second Venue",
          doorway: { widthIn: 100, heightIn: 86 },
        },
      },
    },
  });

  assert.equal(switched.corridor.approachWidthIn, null, "first venue's measured W1 must not survive the switch");
  assert.equal(switched.corridor.afterWidthIn, null);
  assert.equal(switched.doorway.widthIn, 100);
  assert.equal(switched.doorway.heightIn, 86);
  assert.equal(switched.peerStatus.venueNetwork, "t06_second_venue_adapter");
  assert.equal(switched.venueSelection, "t06_second_venue_adapter");
  assert.match(switched.provenance.approachWidthIn, /T06 Second Venue|t06_second_venue_adapter/);
  assert.doesNotMatch(switched.provenance.approachWidthIn, /ACC 2023|Albany/);

  const request = buildMeasurementRequest(RoutePlannerApp.getEvaluationBundle());
  assert.ok(request.measurements.some((m) => m.key === "approachWidthIn"));
  assert.ok(request.measurements.some((m) => m.key === "afterWidthIn"));
});

test("T06 declining Harbor consent keeps it selected and a retry applies its facts", () => {
  RoutePlannerApp.page.resetState();
  const selected = RoutePlannerApp.page.applyPeerFacts({
    venue: { consented: true, data: harborVenueFacts() },
  });
  assert.equal(selected.venueSelection, "harbor_venue_adapter");
  assert.equal(selected.peerStatus.venueUrl, "http://localhost:8085/harbor_venue_adapter");
  assert.match(selected.peerStatus.venueName, /Harbor/);
  assert.equal(selected.peerStatus.venueRecordType, "synthetic-template-example");
  assert.equal(selected.peerStatus.venueRecordLabel, "synthetic-template-example");
  assert.doesNotMatch(selected.peerStatus.venueRecordLabel, /Albany|HISTORICAL/);
  assert.equal(selected.corridor.approachWidthIn, 50);
  assert.equal(selected.corridor.afterWidthIn, 52);
  assert.equal(selected.observationMeta.approachWidthIn.sourceKind, "cognizant-peer");
  assert.equal(selected.observationMeta.afterWidthIn.sourceKind, "cognizant-peer");

  const declined = RoutePlannerApp.page.applyPeerFacts({
    venue: { consented: false, declined: true },
  });
  assert.equal(declined.venueSelection, "harbor_venue_adapter", "declining must not fall back to ACC");
  assert.equal(declined.peerStatus.venueNetwork, "harbor_venue_adapter");
  assert.equal(declined.peerStatus.venueUrl, "http://localhost:8085/harbor_venue_adapter");
  assert.match(declined.peerStatus.venueName, /Harbor/);
  assert.equal(declined.peerStatus.venueMode, "cognizant-peer-declined");
  assert.equal(declined.peerStatus.venueConsented, false);
  assert.equal(declined.peerStatus.venueRecordLabel, "synthetic-template-example");
  assert.match(declined.provenance.doorway, /UNRESOLVED/);
  assert.equal(declined.corridor.approachWidthIn, null);
  assert.equal(declined.corridor.afterWidthIn, null);
  assert.equal(declined.observationMeta.approachWidthIn, null);
  assert.equal(declined.observationMeta.afterWidthIn, null);
  assert.match(declined.provenance.approachWidthIn, /UNRESOLVED/);
  assert.match(declined.provenance.afterWidthIn, /UNRESOLVED/);
  assert.doesNotMatch(declined.provenance.approachWidthIn, /Consented peer fetch/);
  assert.doesNotMatch(declined.provenance.afterWidthIn, /Consented peer fetch/);

  const retried = RoutePlannerApp.page.applyPeerFacts({
    venue: { consented: true, data: harborVenueFacts() },
  });
  assert.equal(retried.venueSelection, "harbor_venue_adapter");
  assert.equal(retried.peerStatus.venueMode, "cognizant-peer-verified");
  assert.equal(retried.peerStatus.venueRecordLabel, "synthetic-template-example");
  assert.equal(retried.doorway.widthIn, 100);
  assert.equal(retried.doorway.heightIn, 86);
  assert.equal(retried.corridor.approachWidthIn, 50);
  assert.equal(retried.corridor.afterWidthIn, 52);
  assert.equal(retried.observationMeta.approachWidthIn.sourceKind, "cognizant-peer");
  assert.equal(retried.observationMeta.afterWidthIn.sourceKind, "cognizant-peer");
});

test("T06 an unavailable Harbor peer keeps it selected", () => {
  RoutePlannerApp.page.resetState();
  RoutePlannerApp.page.applyPeerFacts({ venue: { consented: true, data: harborVenueFacts() } });
  const unavailable = RoutePlannerApp.page.applyPeerFacts({
    venue: { consented: false, declined: false, error: "Harbor venue peer network was unavailable." },
  });
  assert.equal(unavailable.venueSelection, "harbor_venue_adapter");
  assert.equal(unavailable.peerStatus.venueNetwork, "harbor_venue_adapter");
  assert.equal(unavailable.peerStatus.venueUrl, "http://localhost:8085/harbor_venue_adapter");
  assert.match(unavailable.peerStatus.venueName, /Harbor/);
  assert.equal(unavailable.peerStatus.venueMode, "cognizant-peer-unavailable");
  assert.equal(unavailable.peerStatus.venueConsented, false);
  assert.equal(unavailable.peerStatus.venueRecordLabel, "synthetic-template-example");
  assert.match(unavailable.peerStatus.venueError, /unavailable/);
  assert.equal(unavailable.corridor.approachWidthIn, null);
  assert.equal(unavailable.corridor.afterWidthIn, null);
  assert.equal(unavailable.observationMeta.approachWidthIn, null);
  assert.equal(unavailable.observationMeta.afterWidthIn, null);
  assert.match(unavailable.provenance.approachWidthIn, /UNRESOLVED/);
  assert.match(unavailable.provenance.afterWidthIn, /UNRESOLVED/);
  assert.doesNotMatch(unavailable.provenance.approachWidthIn, /Consented peer fetch/);
  assert.doesNotMatch(unavailable.provenance.afterWidthIn, /Consented peer fetch/);
});

test("T06 restoring a session then refreshing only the venue keeps the supplier unverified", () => {
  RoutePlannerApp.page.resetState();
  RoutePlannerApp.state.supplierPeer = { mode: "external-link", url: "https://supplier.example/cases" };
  RoutePlannerApp.state.peerStatus.supplierMode = "cognizant-peer-verified";
  RoutePlannerApp.state.peerStatus.venueMode = "cognizant-peer-verified";
  RoutePlannerApp.state.peerStatus.venueNetwork = "t06_second_venue_adapter";
  RoutePlannerApp.state.peerStatus.venueUrl = "http://localhost:8095/t06_second_venue_adapter";
  RoutePlannerApp.state.peerStatus.venueName = "T06 Second Venue";
  const snapshot = RoutePlannerApp.page.exportSession().snapshot;

  RoutePlannerApp.page.loadPreset("real-records");
  const imported = RoutePlannerApp.page.importSession(snapshot);
  assert.equal(imported.ok, true);
  assert.equal(imported.session.livePeerVerificationRequired, true);
  assert.equal(imported.peerStatus.supplierVerifiedThisSession, false);
  assert.equal(imported.peerStatus.venueVerifiedThisSession, false);

  const venueOnly = RoutePlannerApp.page.applyPeerFacts({
    venue: {
      consented: true,
      data: {
        publisherNetwork: "t06_second_venue_adapter",
        networkUrl: "http://localhost:8095/t06_second_venue_adapter",
        venue: {
          name: "T06 Second Venue",
          doorway: { widthIn: 100, heightIn: 86 },
          corridor: { approachWidthIn: 50, afterWidthIn: 52, ceilingHeightIn: null },
        },
      },
    },
  });
  assert.equal(venueOnly.peerStatus.venueVerifiedThisSession, true);
  assert.equal(venueOnly.peerStatus.supplierVerifiedThisSession, false);
  assert.equal(venueOnly.session.livePeerVerificationRequired, true, "supplier must still require re-verification");

  const both = RoutePlannerApp.page.applyPeerFacts({
    supplier: { consented: true, data: { publisher: "Supplier", cases: [] } },
  });
  assert.equal(both.peerStatus.supplierVerifiedThisSession, true);
  assert.equal(both.session.livePeerVerificationRequired, false);
});

test("T06 venue adapter template scaffolds a valid pivotproof-venue-adapter/v1 contract with a read-only bridge", async () => {
  await withTempDir(async (dir) => {
    const outDir = path.join(dir, "venue-site");
    const result = scaffold(outDir, "t06_venue_adapter");
    assert.equal(result.ok, true);
    assert.equal(result.built, true);

    const specs = JSON.parse(await readFile(path.join(outDir, "venue-specs.json"), "utf8"));
    assert.equal(specs.contract, "pivotproof-venue-adapter/v1");
    assert.equal(specs.publisherNetwork, "t06_venue_adapter");
    assert.equal(specs.recordType, "synthetic-template-example");
    assert.equal(specs.venue.doorway.widthIn, 108);
    assert.equal(specs.venue.doorway.heightIn, 90);
    assert.equal(specs.venue.corridor.approachWidthIn, null);
    assert.equal(specs.venue.corridor.afterWidthIn, null);
    assert.ok(specs.sources.length > 0);
    const missingKeys = specs.missingDimensions.map((m) => m.key);
    assert.ok(missingKeys.includes("approachWidthIn"));
    assert.ok(missingKeys.includes("afterWidthIn"));
    for (const m of specs.missingDimensions.filter((x) => ["approachWidthIn", "afterWidthIn"].includes(x.key))) {
      assert.ok(m.endpoints?.a && m.endpoints?.b, `${m.key} needs measurement endpoints`);
    }

    const manifest = JSON.parse(await readFile(path.join(outDir, "agent-manifest.json"), "utf8"));
    assert.deepEqual(manifest.actions.agentTools, ["get_venue_route_facts"]);
    assert.equal(manifest.actions.bridge, "./bridge/action-bridge.html");
    assert.equal(manifest.deployment.mode, "static");

    const bridgeSource = await readFile(path.join(outDir, "bridge", "bridge-actions.js"), "utf8");
    assert.match(bridgeSource, /effect:\s*"read"/);
    assert.doesNotMatch(bridgeSource, /effect:\s*"(write|irreversible)"/);
    assert.match(bridgeSource, /availability:\s*"bridge"/);

    const { registerActions } = await import(pathToFileURL(path.join(outDir, "bridge", "bridge-actions.js")).href);
    const registry = new ActionRegistry();
    const scope = { base: "http://localhost:8095", network: "t06_venue_adapter" };
    await registerActions({ register: registry.register.bind(registry, scope) });
    const catalog = registry.catalog(scope);
    assert.equal(catalog.length, 1);
    assert.equal(catalog[0].name, "get_venue_route_facts");
    assert.equal(catalog[0].effect, "read");
    assert.equal(catalog[0].availability, "bridge");
    assert.deepEqual(registry.entries.get(catalog[0].ref).callerOrigins, ["http://127.0.0.1:8080"]);

    const executed = await registry.execute(
      registry.prepare({ kind: "action", action: catalog[0].ref, arguments: {} }),
      Boolean,
      "t06-venue-bridge"
    );
    const facts = executed[0].result;
    assert.equal(facts.contract, "pivotproof-venue-adapter/v1");
    assert.equal(facts.venue.doorway.widthIn, 108);
    assert.equal(facts.venue.corridor.afterWidthIn, null);

    execFileSync(
      process.execPath,
      [BUILD, path.join(outDir, "t06_venue_adapter.hocon"), "--manifest", path.join(outDir, "agent-manifest.json"), "--check"],
      { cwd: REPO_ROOT, stdio: "pipe" }
    );
  });
});

test("T06 a second venue can be added to deployment-config and queried by route_planner with zero geometry edits", { timeout: 180000 }, async () => {
  await withTempDir(async (dir) => {
    const venueDir = path.join(dir, "t06-venue-adapter");
    const network = "t06_harbor_venue_adapter";
    scaffold(venueDir, network);

    const baseConfig = JSON.parse(await readFile(path.join(REPO_ROOT, "deployment-config.json"), "utf8"));
    baseConfig.profile = "t06-second-venue-test";
    baseConfig.additionalVenues = [
      {
        network,
        origin: "http://localhost:8095",
        frontMan: `${network}_specialist`,
        label: "T06 Harbor Venue Adapter (Synthetic Test)",
        folder: venueDir,
      },
    ];
    const configPath = path.join(dir, "deployment-config.t06.json");
    await writeFile(configPath, JSON.stringify(baseConfig, null, 2), "utf8");

    const outDir = path.join(dir, "dist-t06");
    const result = await applyDeployment({ configPath, outDir, check: true, verifyNoLoopback: false });
    assert.equal(result.ok, true);
    assert.equal(result.origins.additionalVenues[0].network, network);
    assert.equal(result.origins.additionalVenues[0].url, `http://localhost:8095/${network}`);

    const links = JSON.parse(await readFile(path.join(outDir, "planner", "links.json"), "utf8"));
    assert.equal(links.networks.route_planner[network], `http://localhost:8095/${network}`);

    const plannerManifest = JSON.parse(await readFile(path.join(outDir, "planner", "agent-manifest.json"), "utf8"));
    assert.ok(plannerManifest.allowed_peers.includes("http://localhost:8095"));

    const plannerHocon = await readFile(path.join(outDir, "planner", "route_planner.hocon"), "utf8");
    assert.match(plannerHocon, new RegExp(`http://localhost:8095/${network}`));

    const plannerNetwork = JSON.parse(await readFile(path.join(outDir, "planner", "route_planner.network.json"), "utf8"));
    const front = plannerNetwork.tools.find((t) => t.name === "route_planner_assistant");
    assert.ok(front.tools.includes(`http://localhost:8095/${network}`));
    assert.ok(front.tools.includes("website_get_missing_measurement_request"));

    const clientConfig = await readFile(path.join(outDir, "planner", "deployment-config.js"), "utf8");
    assert.match(clientConfig, new RegExp(network));

    const deployedConfig = await import(pathToFileURL(path.join(outDir, "planner", "deployment-config.js")).href);
    assert.deepEqual(deployedConfig.DEPLOYMENT_CONFIG.additionalVenues, [
      {
        network,
        frontMan: `${network}_specialist`,
        label: "T06 Harbor Venue Adapter (Synthetic Test)",
        url: `http://localhost:8095/${network}`,
      },
    ]);
    const deployedPlanner = await import(pathToFileURL(path.join(outDir, "planner", "state.js")).href);
    assert.deepEqual(deployedPlanner.RoutePlannerApp.page.getState().deployment.additionalVenues, [
      {
        network,
        frontMan: `${network}_specialist`,
        label: "T06 Harbor Venue Adapter (Synthetic Test)",
        url: `http://localhost:8095/${network}`,
      },
    ]);

    const venueFacts = {
      publisherNetwork: network,
      adapterNotice: "Team-operated synthetic test adapter; not a real venue record.",
      recordType: "synthetic-template-example",
      historical: false,
      historicalLabel: "SYNTHETIC TEMPLATE EXAMPLE",
      venue: {
        name: "T06 Harbor Venue",
        doorway: { widthIn: 108, heightIn: 90 },
        corridor: { approachWidthIn: null, afterWidthIn: null, ceilingHeightIn: null },
      },
    };
    deployedPlanner.RoutePlannerApp.page.applyPeerFacts({ venue: { consented: true, data: venueFacts } });
    const venueState = deployedPlanner.RoutePlannerApp.page.getState();
    assert.equal(venueState.peerStatus.venueNetwork, network);
    assert.equal(venueState.peerStatus.venueName, "T06 Harbor Venue");
    assert.match(venueState.peerStatus.venuePublisher, new RegExp(network));
    assert.match(venueState.peerStatus.venuePublisher, /T06 Harbor Venue/);
    assert.match(venueState.provenance.doorway, new RegExp(network));
    assert.doesNotMatch(venueState.provenance.doorway, /acc_venue_adapter/);
    assert.equal(venueState.corridor.afterWidthIn, null);
    assert.match(venueState.provenance.afterWidthIn, new RegExp(`Not published by ${network}`));

    deployedPlanner.RoutePlannerApp.page.applyPeerFacts({
      venue: {
        consented: true,
        data: {
          ...venueFacts,
          venue: { ...venueFacts.venue, corridor: { approachWidthIn: 50, afterWidthIn: 52, ceilingHeightIn: null } },
        },
      },
    });
    const measuredVenueState = deployedPlanner.RoutePlannerApp.page.getState();
    assert.equal(measuredVenueState.corridor.approachWidthIn, 50);
    assert.equal(measuredVenueState.corridor.afterWidthIn, 52);
    assert.match(measuredVenueState.provenance.approachWidthIn, /Consented peer fetch/);
    assert.match(measuredVenueState.observationMeta.approachWidthIn.sourceLabel, new RegExp(network));
    assert.match(measuredVenueState.observationMeta.afterWidthIn.sourceLabel, new RegExp(network));

    deployedPlanner.RoutePlannerApp.page.updateMeasurement({ approachWidthIn: 47.25 });
    const switchedBack = deployedPlanner.RoutePlannerApp.page.selectVenue("acc_venue_adapter");
    assert.equal(switchedBack.ok, true);
    assert.equal(switchedBack.venueSelection, "acc_venue_adapter");
    assert.equal(switchedBack.corridor.approachWidthIn, null);
    assert.equal(switchedBack.peerStatus.venueConsented, false);

    deployedPlanner.RoutePlannerApp.page.updateMeasurement({ approachWidthIn: 47.25 });
    const switchedToSecond = deployedPlanner.RoutePlannerApp.page.selectVenue(network);
    assert.equal(switchedToSecond.ok, true);
    assert.equal(switchedToSecond.venueSelection, network);
    assert.equal(switchedToSecond.corridor.approachWidthIn, null);
    assert.equal(switchedToSecond.peerStatus.venueConsented, false);
    assert.match(switchedToSecond.provenance.approachWidthIn, /Cleared prior venue measurements/);

    const deployedActions = await import(pathToFileURL(path.join(outDir, "planner", "site-actions.js")).href);
    const actionRegistry = new ActionRegistry();
    const actionScope = { base: "http://127.0.0.1:8080", network: "route_planner" };
    await deployedActions.registerActions({ register: actionRegistry.register.bind(actionRegistry, actionScope) });
    const applyRef = actionRegistry.catalog(actionScope).find((a) => a.name === "apply_peer_facts").ref;
    actionRegistry.prepare({
      kind: "action",
      action: applyRef,
      arguments: {
        venue: {
          consented: true,
          data: {
            publisherNetwork: network,
            venue: {
              name: "T06 Harbor Venue",
              doorway: { widthIn: 108, heightIn: 90 },
              corridor: { approachWidthIn: null, afterWidthIn: null, ceilingHeightIn: null },
            },
          },
        },
      },
    });

    const geometrySource = await readFile(path.join(outDir, "planner", "geometry.js"), "utf8");
    assert.equal(geometrySource.includes(network), false, "planner/geometry.js must not learn about venues");
    assert.equal(geometrySource, await readFile(path.join(REPO_ROOT, "planner", "geometry.js"), "utf8"));

    const venueNetwork = JSON.parse(
      await readFile(path.join(outDir, "publishers", path.basename(venueDir), `${network}.network.json`), "utf8")
    );
    assert.equal(venueNetwork.tools[0].name, `${network}_specialist`);

    const { registerActions } = await import(
      pathToFileURL(path.join(outDir, "publishers", path.basename(venueDir), "bridge", "bridge-actions.js")).href
    );
    const registry = new ActionRegistry();
    const scope = { base: "http://localhost:8095", network };
    await registerActions({ register: registry.register.bind(registry, scope) });
    const executed = await registry.execute(
      registry.prepare({ kind: "action", action: registry.catalog(scope)[0].ref, arguments: {} }),
      Boolean,
      "t06-second-venue-bridge"
    );
    assert.equal(executed[0].result.contract, "pivotproof-venue-adapter/v1");
    assert.equal(executed[0].result.venue.doorway.widthIn, 108);
  });
});

test("T06 deterministic router calls the selected additional venue and preserves its corridor facts", async () => {
  const server = await startLocalRouter(0, {
    host: "127.0.0.1",
    configPath: path.join(REPO_ROOT, "deployment-config.json"),
  });
  const port = server.address().port;
  const tool = (name) => ({ type: "function", function: { name, parameters: { type: "object", properties: {} } } });
  const tools = [
    "website_get_route_state",
    "website_apply_peer_facts",
    "orbus_case_adapter",
    "acc_venue_adapter",
    "harbor_venue_adapter",
  ].map(tool);
  const messages = [
    { role: "system", content: "route_planner_assistant" },
    { role: "user", content: "Fetch route facts for the selected venue." },
    {
      role: "tool",
      name: "website_get_route_state",
      content: JSON.stringify({
        result: { venueSelection: "harbor_venue_adapter", supplierPeer: { mode: "default-orbus" } },
      }),
    },
    {
      role: "tool",
      name: "orbus_case_adapter",
      content: JSON.stringify({
        publisher: "orbus_case_adapter",
        cases: [{ id: "ocf", name: "Orbus OCF", lengthIn: 51, widthIn: 39, heightIn: 24 }],
      }),
    },
  ];
  const complete = async () => {
    const res = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "pivotproof/deterministic-route-router-v1", stream: false, messages, tools }),
    });
    return res.json();
  };

  try {
    const venueDecision = await complete();
    assert.equal(venueDecision.choices[0].message.tool_calls[0].function.name, "harbor_venue_adapter");

    messages.push({
      role: "tool",
      name: "harbor_venue_adapter",
      content: JSON.stringify({
        publisherNetwork: "harbor_venue_adapter",
        recordType: "synthetic-template-example",
        historical: false,
        historicalLabel: "SYNTHETIC TEMPLATE EXAMPLE",
        adapterNotice: "Team-operated synthetic test adapter.",
        venue: {
          name: "T06 Harbor Venue",
          doorway: { widthIn: 100, heightIn: 86 },
          corridor: { approachWidthIn: 50, afterWidthIn: 52, ceilingHeightIn: null },
        },
        sources: [],
        missingDimensions: [],
        nonClaims: [],
      }),
    });
    const applyDecision = await complete();
    const applyCall = applyDecision.choices[0].message.tool_calls[0];
    assert.equal(applyCall.function.name, "website_apply_peer_facts");
    const applyArgs = JSON.parse(applyCall.function.arguments);
    assert.equal(applyArgs.venue.data.publisherNetwork, "harbor_venue_adapter");
    assert.equal(applyArgs.venue.data.venue.corridor.approachWidthIn, 50);
    assert.equal(applyArgs.venue.data.venue.corridor.afterWidthIn, 52);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

