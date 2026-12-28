import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCorridorObstacles,
  evaluateRoute,
  exactLTurnMaxLength,
  OUTCOME,
  verifyPathSwept,
} from "../planner/geometry.js";
import { RoutePlannerApp } from "../planner/state.js";

const ORBUS_OCF = { lengthIn: 51, widthIn: 39, heightIn: 24 };

test("Real published records: doorway passes, complete turn is UNRESOLVED with missing W1 and W2", () => {
  const res = evaluateRoute({
    caseSpec: ORBUS_OCF,
    doorway: { widthIn: 114, heightIn: 92 },
    corridor: { approachWidthIn: null, afterWidthIn: null },
  });
  assert.equal(res.doorwayResult.outcome, OUTCOME.DEMONSTRATED);
  assert.equal(res.turnResult.outcome, OUTCOME.UNRESOLVED);
  assert.ok(res.measurementGuidance);
  assert.equal(res.measurementGuidance.remainingMissingCount, 2);
  assert.equal(res.measurementGuidance.controlsOutcome, false);
});

test("Clear fit (W1=48, W2=54): demonstrates collision-free swept path", () => {
  const res = evaluateRoute({
    caseSpec: ORBUS_OCF,
    doorway: { widthIn: 114, heightIn: 92 },
    corridor: { approachWidthIn: 48, afterWidthIn: 54 },
  });
  assert.equal(res.doorwayResult.outcome, OUTCOME.DEMONSTRATED);
  assert.equal(res.turnResult.outcome, OUTCOME.DEMONSTRATED);
  assert.equal(res.path.found, true);
  assert.ok(res.path.swept.minClearanceIn >= 0.5);
  assert.ok(res.path.swept.totalSubSteps > 10);
});

test("Near-boundary fit (W1=46, W2=48): demonstrates tight path within 1 in of tolerance", () => {
  const res = evaluateRoute({
    caseSpec: ORBUS_OCF,
    doorway: { widthIn: 114, heightIn: 92 },
    corridor: { approachWidthIn: 46, afterWidthIn: 48 },
  });
  assert.equal(res.turnResult.outcome, OUTCOME.DEMONSTRATED);
  assert.equal(res.turnResult.nearBoundary, true);
  assert.ok(res.path.swept.minClearanceIn >= 0.5);
  assert.ok(res.path.swept.minClearanceIn <= 1.5);
});

test("Proved turn obstruction (W1=44, W2=44): proves corner lock analytically", () => {
  const res = evaluateRoute({
    caseSpec: ORBUS_OCF,
    doorway: { widthIn: 114, heightIn: 92 },
    corridor: { approachWidthIn: 44, afterWidthIn: 44 },
  });
  assert.equal(res.doorwayResult.outcome, OUTCOME.DEMONSTRATED);
  assert.equal(res.turnResult.outcome, OUTCOME.OBSTRUCTION_PROVED);
  assert.equal(res.turnResult.blockingStage, "l-turn");
  const bound = exactLTurnMaxLength(44, 44, 39, 0.5);
  assert.ok(bound.maxLengthIn < 51);
});

test("Proved doorway obstruction: narrow doorway blocks both doorway and complete turn", () => {
  const res = evaluateRoute({
    caseSpec: ORBUS_OCF,
    doorway: { widthIn: 34, heightIn: 92 },
    corridor: { approachWidthIn: 54, afterWidthIn: 54 },
  });
  assert.equal(res.doorwayResult.outcome, OUTCOME.OBSTRUCTION_PROVED);
  assert.equal(res.turnResult.outcome, OUTCOME.OBSTRUCTION_PROVED);
  assert.equal(res.turnResult.blockingStage, "doorway");
});

test("Proved doorway height obstruction when height + tolerance > doorHeightIn", () => {
  const res = evaluateRoute({
    caseSpec: ORBUS_OCF,
    doorway: { widthIn: 114, heightIn: 24.2 },
    corridor: { approachWidthIn: 54, afterWidthIn: 54 },
    tolerances: { sideClearanceIn: 0.5, topClearanceIn: 0.5 },
  });
  assert.equal(res.doorwayResult.outcome, OUTCOME.OBSTRUCTION_PROVED);
  assert.equal(res.turnResult.outcome, OUTCOME.OBSTRUCTION_PROVED);
});

test("Failed motion search WITHOUT independent blockage proof remains UNRESOLVED", () => {
  const res = evaluateRoute(
    {
      caseSpec: ORBUS_OCF,
      doorway: { widthIn: 114, heightIn: 92 },
      corridor: { approachWidthIn: 48, afterWidthIn: 48 },
    },
    { disableSearch: true }
  );
  assert.equal(res.turnResult.outcome, OUTCOME.UNRESOLVED);
  assert.equal(res.turnResult.searchFailedWithoutProof, true);
});

test("Anti-tunneling swept check rejects a wall-jumping pose transition", () => {
  const obstacles = buildCorridorObstacles({ w1: 48, w2: 48, doorWidthIn: 114 });
  const jumpingPoses = [
    { x: -70, y: 24, theta: 0 },
    { x: 24, y: -70, theta: -Math.PI / 2 },
  ];
  const swept = verifyPathSwept(jumpingPoses, ORBUS_OCF, obstacles, 0.5);
  assert.equal(swept.ok, false);
  assert.match(swept.reason, /Swept collision check failed/i);
});

test("One-unknown sensitivity & preserving other unknowns in RoutePlannerApp", () => {
  RoutePlannerApp.page.loadPreset("tabletop-two-unknowns");
  let st = RoutePlannerApp.page.getState();
  assert.equal(st.corridor.approachWidthIn, null);
  assert.equal(st.corridor.afterWidthIn, null);

  // Enter only W2=54 -> W1 MUST stay null, and W1 becomes single controlling dimension
  st = RoutePlannerApp.page.updateMeasurement({ afterWidthIn: 54 });
  assert.equal(st.corridor.afterWidthIn, 54);
  assert.equal(st.corridor.approachWidthIn, null);
  assert.equal(st.evaluation.turnResult.outcome, OUTCOME.UNRESOLVED);
  assert.equal(st.evaluation.measurementGuidance.controlsOutcome, true);
  assert.equal(st.evaluation.measurementGuidance.primaryField, "approachWidthIn");
  assert.ok(st.evaluation.measurementGuidance.endpoints?.a);
  assert.ok(st.evaluation.measurementGuidance.endpoints?.b);

  // Now enter W1=48 -> turn becomes DEMONSTRATED
  st = RoutePlannerApp.page.updateMeasurement({ approachWidthIn: 48 });
  assert.equal(st.evaluation.turnResult.outcome, OUTCOME.DEMONSTRATED);
});

test("Orientation toggle switches footprint between flat-casters (51x39x24) and upright-edge (51x24x39)", () => {
  RoutePlannerApp.page.loadPreset("tabletop-blocked-door"); // 34" door, 54x54 corridor
  let st = RoutePlannerApp.page.getState();
  assert.equal(st.evaluation.doorwayResult.outcome, OUTCOME.OBSTRUCTION_PROVED);

  // Upright on edge puts 24" across width -> clears 34" door!
  st = RoutePlannerApp.page.setOrientation("upright-edge");
  assert.equal(st.evaluation.doorwayResult.outcome, OUTCOME.DEMONSTRATED);
  assert.equal(st.evaluation.turnResult.outcome, OUTCOME.DEMONSTRATED);
});

test("Peer denial leaves dependent doorway and turn checks UNRESOLVED", () => {
  RoutePlannerApp.page.loadPreset("tabletop-clear-fit");
  let st = RoutePlannerApp.page.applyPeerFacts({
    venue: { consented: false, declined: true, error: "The user declined to contact [::1]:8083." },
  });
  assert.equal(st.evaluation.doorwayResult.outcome, OUTCOME.UNRESOLVED);
  assert.equal(st.evaluation.turnResult.outcome, OUTCOME.UNRESOLVED);
  assert.match(st.evaluation.doorwayResult.reason, /declined/i);
});
