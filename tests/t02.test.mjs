import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  buildCorridorObstacles,
  computeMeasurementGuidance,
  evaluateRoute,
  exactLTurnMaxLength,
  formatInches,
  OUTCOME,
  poseClearance,
  verifyTransitionSwept,
} from "../planner/geometry.js";
import { ActionRegistry } from "../planner/runtime/actions.js";
import { AgentNetwork, validateNetwork } from "../planner/runtime/kernel.js";
import { RoutePlannerApp } from "../planner/state.js";

const ORBUS_OCF = { lengthIn: 51, widthIn: 39, heightIn: 24 };
const PELICAN_0550_OFFICIAL = { lengthIn: 51.05, widthIn: 27.54, heightIn: 22.79 };
const EXTERNAL_HUB_DIR = new URL("../publishers/pelican-crate-hub/", import.meta.url);

test("Targeted regression: endpoint checks PASS, intermediate clearance FAILS (tunneling prevented)", () => {
  // Narrow 30" doorway at x in [-36, -30] inside a 60" wide corridor.
  // Case is 51" long x 39" wide: cannot pass through a 30" doorway!
  const obstacles = buildCorridorObstacles({ w1: 60, w2: 60, doorWidthIn: 30 });
  const pBeforeDoor = { x: -65, y: 30, theta: 0 };
  const pAfterDoor = { x: 0, y: 30, theta: 0 };
  assert.ok(poseClearance(pBeforeDoor, ORBUS_OCF, obstacles).clearanceIn >= 0.5);
  assert.ok(poseClearance(pAfterDoor, ORBUS_OCF, obstacles).clearanceIn >= 0.5);

  const swept = verifyTransitionSwept(pBeforeDoor, pAfterDoor, ORBUS_OCF, obstacles, 0.5);
  assert.equal(swept.ok, false);
  assert.equal(swept.marginUnestablished, false);
});

test("Adaptive conservative verification returns UNRESOLVED when required margin cannot be established", () => {
  const obstacles = buildCorridorObstacles({ w1: 40.004, w2: 60, doorWidthIn: 114 });
  const p0 = { x: -80, y: 20.002, theta: 0 };
  const p1 = { x: -50, y: 20.002, theta: 0 };
  assert.ok(poseClearance(p0, ORBUS_OCF, obstacles).clearanceIn >= 0.5);
  assert.ok(poseClearance(p1, ORBUS_OCF, obstacles).clearanceIn >= 0.5);

  const swept = verifyTransitionSwept(p0, p1, ORBUS_OCF, obstacles, 0.5, 0.25, 2);
  assert.equal(swept.ok, false);
  assert.equal(swept.marginUnestablished, true);
});

test("T02.1 Regression (W1=40 exact clearance, W2 unknown): must NOT offer unverified 180\" as verified sufficient", () => {
  const initial = evaluateRoute({
    caseSpec: ORBUS_OCF,
    orientation: "flat-casters",
    doorway: { widthIn: 114, heightIn: 92 },
    corridor: { approachWidthIn: 40, afterWidthIn: null },
    tolerances: { sideClearanceIn: 0.5, topClearanceIn: 0.5 },
  });

  assert.equal(initial.doorwayResult.outcome, OUTCOME.DEMONSTRATED);
  assert.equal(initial.turnResult.outcome, OUTCOME.UNRESOLVED);
  assert.ok(initial.measurementGuidance);
  // Previous bug returned sufficientVerifiedIn = 180 even though W2=180 fails continuous swept verification
  assert.equal(initial.measurementGuidance.sufficientVerifiedIn, null);
  assert.equal(initial.measurementGuidance.thresholdIn, null);
  assert.equal(initial.measurementGuidance.searchExhausted, true);
  assert.ok(initial.measurementGuidance.necessaryMinIn >= 51);
  assert.match(initial.measurementGuidance.headline, /no planner-verified sufficient width/i);
  assert.doesNotMatch(initial.measurementGuidance.whyItMatters, /matches/i);

  // Confirm entering 180 still fails continuous swept verification (no false promise)
  const at180 = evaluateRoute({
    caseSpec: ORBUS_OCF,
    orientation: "flat-casters",
    doorway: { widthIn: 114, heightIn: 92 },
    corridor: { approachWidthIn: 40, afterWidthIn: 180 },
    tolerances: { sideClearanceIn: 0.5, topClearanceIn: 0.5 },
  });
  assert.equal(at180.turnResult.outcome, OUTCOME.UNRESOLVED);
});

test("T02.1 Invariant: every offered sufficientVerifiedIn yields DEMONSTRATED unchanged across W1/W2 regimes", () => {
  const cases = [
    // Exact-clearance in both directions -> null (cannot conservatively prove continuous margin)
    { label: "W1=40 exact clearance, W2 unknown", caseSpec: ORBUS_OCF, w1: 40, w2: null, expectVerified: false },
    { label: "W1 unknown, W2=40 exact clearance", caseSpec: ORBUS_OCF, w1: null, w2: 40, expectVerified: false },
    // Near-boundary in both directions -> verified and reproducible unchanged
    { label: "W1=46 near-boundary, W2 unknown", caseSpec: ORBUS_OCF, w1: 46, w2: null, expectVerified: true },
    { label: "W1 unknown, W2=46 near-boundary", caseSpec: ORBUS_OCF, w1: null, w2: 46, expectVerified: true },
    // Ordinary-fit in both directions + official Pelican 0550
    { label: "W1=54 ordinary fit, W2 unknown", caseSpec: ORBUS_OCF, w1: 54, w2: null, expectVerified: true },
    { label: "W1 unknown, W2=54 ordinary fit", caseSpec: ORBUS_OCF, w1: null, w2: 54, expectVerified: true },
    { label: "Pelican 0550 W1=46, W2 unknown", caseSpec: PELICAN_0550_OFFICIAL, w1: 46, w2: null, expectVerified: true },
    { label: "Pelican 0550 W1 unknown, W2=46", caseSpec: PELICAN_0550_OFFICIAL, w1: null, w2: 46, expectVerified: true },
    // No-rotation search fallback: finds 52.01 pure-translation witness and reproduces DEMONSTRATED
    { label: "W1=46 no-rotation-search, W2 unknown", caseSpec: ORBUS_OCF, w1: 46, w2: null, options: { disableSearch: true }, expectVerified: true },
    { label: "W1 unknown, W2=46 no-rotation-search", caseSpec: ORBUS_OCF, w1: null, w2: 46, options: { disableSearch: true }, expectVerified: true },
    // Search-exhausted in both directions (budget exhausted before any verified witness)
    { label: "W1=46 budget exhausted at 50\", W2 unknown", caseSpec: ORBUS_OCF, w1: 46, w2: null, options: { disableSearch: true, maxSearchWidthIn: 50 }, expectVerified: false },
    { label: "W1 unknown, W2=46 budget exhausted at 50\"", caseSpec: ORBUS_OCF, w1: null, w2: 46, options: { disableSearch: true, maxSearchWidthIn: 50 }, expectVerified: false },
    { label: "W1=40.0001 sub-adaptive margin, W2 unknown", caseSpec: ORBUS_OCF, w1: 40.0001, w2: null, expectVerified: false },
    { label: "W1 unknown, W2=40.0001 sub-adaptive margin", caseSpec: ORBUS_OCF, w1: null, w2: 40.0001, expectVerified: false },
  ];

  for (const sc of cases) {
    const res = evaluateRoute(
      {
        caseSpec: sc.caseSpec,
        orientation: "flat-casters",
        doorway: { widthIn: 114, heightIn: 92 },
        corridor: { approachWidthIn: sc.w1, afterWidthIn: sc.w2 },
        tolerances: { sideClearanceIn: 0.5, topClearanceIn: 0.5 },
      },
      sc.options || {}
    );
    const g = res.measurementGuidance;
    assert.ok(g, sc.label);

    if (sc.expectVerified) {
      assert.ok(typeof g.sufficientVerifiedIn === "number" && g.sufficientVerifiedIn > 0, `${sc.label}: expected verified width`);
      assert.equal(g.thresholdIn, g.sufficientVerifiedIn, sc.label);

      // Displayed precision must reproduce DEMONSTRATED unchanged
      const displayedVal = Number(formatInches(g.sufficientVerifiedIn).split('"')[0]);
      assert.equal(displayedVal, g.sufficientVerifiedIn, `${sc.label}: exact displayed precision`);
      const replay = evaluateRoute(
        {
          caseSpec: sc.caseSpec,
          orientation: "flat-casters",
          doorway: { widthIn: 114, heightIn: 92 },
          corridor: {
            approachWidthIn: sc.w1 ?? displayedVal,
            afterWidthIn: sc.w2 ?? displayedVal,
          },
          tolerances: { sideClearanceIn: 0.5, topClearanceIn: 0.5 },
        },
        sc.options || {}
      );
      assert.equal(
        replay.turnResult.outcome,
        OUTCOME.DEMONSTRATED,
        `${sc.label}: entering displayed sufficient ${displayedVal}" must yield DEMONSTRATED, got ${replay.turnResult.outcome}: ${replay.turnResult.reason}`
      );
      if (g.necessaryMinIn != null && formatInches(g.necessaryMinIn) !== formatInches(g.sufficientVerifiedIn)) {
        assert.doesNotMatch(g.whyItMatters, /matches/i, `${sc.label}: must not claim differing bounds match`);
      }
    } else {
      assert.equal(g.sufficientVerifiedIn, null, `${sc.label}: must not offer unverified sufficient width`);
      assert.equal(g.thresholdIn, null, `${sc.label}: thresholdIn must be null`);
      assert.equal(g.searchExhausted, true, `${sc.label}: searchExhausted flag`);
      assert.doesNotMatch(g.whyItMatters, /matches/i, `${sc.label}: must not say matches when null`);
    }
  }
});

test("Geometry audit: distinguishes necessary corner-lock min from planner-verified sufficient width & safe boundary rounding", () => {
  const guidance = computeMeasurementGuidance({
    caseDims: { lengthIn: 51, widthIn: 39, heightIn: 24 },
    doorway: { widthIn: 114, heightIn: 92 },
    corridor: { approachWidthIn: 46, afterWidthIn: null },
    tolerances: { sideClearanceIn: 0.5, topClearanceIn: 0.5 },
    turnResult: { outcome: OUTCOME.UNRESOLVED },
    missingTurn: [{ key: "afterWidthIn", label: "Post-doorway / turning corridor width (W2)" }],
  });

  assert.equal(guidance.controlsOutcome, true);
  assert.ok(guidance.necessaryMinIn > 46.9 && guidance.necessaryMinIn < 47.0);
  assert.ok(guidance.sufficientVerifiedIn >= guidance.necessaryMinIn);

  const passAtThreshold = evaluateRoute({
    caseSpec: ORBUS_OCF,
    doorway: { widthIn: 114, heightIn: 92 },
    corridor: { approachWidthIn: 46, afterWidthIn: guidance.sufficientVerifiedIn },
  });
  assert.equal(passAtThreshold.turnResult.outcome, OUTCOME.DEMONSTRATED);

  const blockedBelowNecessary = evaluateRoute({
    caseSpec: ORBUS_OCF,
    doorway: { widthIn: 114, heightIn: 92 },
    corridor: { approachWidthIn: 46, afterWidthIn: guidance.necessaryMinIn - 0.05 },
  });
  assert.equal(blockedBelowNecessary.turnResult.outcome, OUTCOME.OBSTRUCTION_PROVED);
  assert.ok(exactLTurnMaxLength(46, guidance.necessaryMinIn - 0.05, 39, 0.5).maxLengthIn < 51);
});

test("T02.1 External catalog provenance: separates fictional 53x42x28 crate from official Pelican 0550 & recomputes verdicts", async () => {
  const config = JSON.parse(await readFile(new URL("pelican_crate_hub.network.json", EXTERNAL_HUB_DIR), "utf8"));
  const manifest = JSON.parse(await readFile(new URL("agent-manifest.json", EXTERNAL_HUB_DIR), "utf8"));
  const network = new AgentNetwork(config, "pelican_crate_hub");
  const v = validateNetwork(network);
  assert.deepEqual(v.errors, []);
  assert.equal(manifest.networks[0].name, "pelican_crate_hub");

  const { registerActions } = await import("../publishers/pelican-crate-hub/bridge/bridge-actions.js");
  const reg = new ActionRegistry();
  const scope = { base: "http://localhost:8084", network: "pelican_crate_hub" };
  await registerActions({ register: reg.register.bind(reg, scope) });
  const cat = reg.catalog(scope);
  const res = await reg.execute(reg.prepare({ kind: "action", action: cat[0].ref, arguments: {} }), Boolean, "t021-test");
  const cases = res[0].result.cases;

  assert.equal(cases[0].id, "synthetic-crate-53x42x28");
  assert.equal(cases[0].isRealRecord, false);
  assert.doesNotMatch(cases[0].name, /pelican/i);

  assert.equal(cases[1].id, "pelican-0550");
  assert.equal(cases[1].isRealRecord, true);
  assert.equal(cases[1].lengthIn, 51.05);
  assert.equal(cases[1].widthIn, 27.54);
  assert.equal(cases[1].heightIn, 22.79);
  assert.equal(cases[1].sourceUrls[0], "https://www.pelican.com/us/en/product/cases/transport-case/0550");
  assert.equal(cases[1].retrievedDate, "2026-12-27");

  assert.equal(cases[2].id, "unmeasured-crate-b");
  assert.equal(cases[2].widthIn, undefined);
  assert.doesNotMatch(cases[2].name, /pelican/i);

  // Connect external supplier in state ledger at tabletop W1=46, W2=48
  RoutePlannerApp.page.loadPreset("tabletop-near-boundary");
  assert.equal(RoutePlannerApp.page.getState().evaluation.turnResult.outcome, OUTCOME.DEMONSTRATED);

  const conn = RoutePlannerApp.page.connectExternalSupplier("http://localhost:8084/pelican_crate_hub");
  assert.equal(conn.ok, true);
  assert.equal(conn.activeCase, null);
  assert.equal(conn.evaluation.doorwayResult.outcome, OUTCOME.UNRESOLVED);

  const applied = RoutePlannerApp.page.applyPeerFacts({
    supplier: { consented: true, data: res[0].result },
  });
  // Fictional 53x42x28 flips W1=46, W2=48 to OBSTRUCTION_PROVED
  assert.equal(applied.activeCase.id, "synthetic-crate-53x42x28");
  assert.equal(applied.activeCase.isRealRecord, false);
  assert.equal(applied.evaluation.doorwayResult.outcome, OUTCOME.DEMONSTRATED);
  assert.equal(applied.evaluation.turnResult.outcome, OUTCOME.OBSTRUCTION_PROVED);

  // Official Pelican 0550 (51.05" x 27.54" x 22.79") CLEARS both 114x92 doorway and 46x48 turn!
  const realPelican = RoutePlannerApp.page.selectCase("pelican-0550");
  assert.equal(realPelican.activeCase.id, "pelican-0550");
  assert.equal(realPelican.activeCase.isRealRecord, true);
  assert.equal(realPelican.evaluation.doorwayResult.outcome, OUTCOME.DEMONSTRATED);
  assert.equal(realPelican.evaluation.turnResult.outcome, OUTCOME.DEMONSTRATED);

  // Unmeasured crate returns UNRESOLVED
  const selUnmeas = RoutePlannerApp.page.selectCase("unmeasured-crate-b");
  assert.equal(selUnmeas.evaluation.doorwayResult.outcome, OUTCOME.UNRESOLVED);
  assert.equal(selUnmeas.evaluation.turnResult.outcome, OUTCOME.UNRESOLVED);

  RoutePlannerApp.page.resetState();
});
