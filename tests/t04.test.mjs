import assert from "node:assert/strict";
import test from "node:test";
import {
  computeOutwardIntervalEndpoint,
  evaluateMeasurementDecision,
  evaluateRoute,
  OUTCOME,
  SUPPORTED_CORRIDOR_DOMAIN,
} from "../planner/geometry.js";
import { RoutePlannerApp } from "../planner/state.js";

const ORBUS = { lengthIn: 51, widthIn: 39, heightIn: 24 };

test("T04 Borderline reproduction (Orbus W1=46\", W2=47.02\" +-0.29\"): decision must be 'Measure this width again' while keeping midpoint path & 46.93 vs 46.94 distinct", () => {
  RoutePlannerApp.page.loadPreset("tabletop-one-unknown"); // W1=46, W2=null
  const st = RoutePlannerApp.page.updateMeasurement({
    afterWidthIn: 47.02,
    sourceKind: "ar-tabletop-pick",
    sourceLabel: "AR Tabletop Mark (z=0 H^-1 at x=47.02\")",
    uncertaintyIn: 0.29,
  });

  const d = st.decision;
  assert.equal(d.code, "REMEASURE");
  assert.equal(d.headline, "Measure this width again");
  assert.equal(d.interval.w2Lo, 46.73);
  assert.equal(d.interval.w2Mid, 47.02);
  assert.equal(d.interval.w2Hi, 47.31);
  assert.equal(d.interval.loOutcome, OUTCOME.OBSTRUCTION_PROVED);
  assert.equal(d.midpointOutcome, OUTCOME.DEMONSTRATED);
  assert.equal(d.replayAvailable, true);
  assert.match(d.explanation, /Proved fit\/obstruction split/i);
  assert.match(d.explanation, /46\.73"/);
  assert.match(d.explanation, /47\.02".*modeled path/i);
  assert.match(d.explanation, /46\.93"/);
  assert.match(d.explanation, /46\.94"/);
  assert.match(d.nextAction, /Measure directly between the two indicated wall faces/i);
  assert.match(d.uncertaintyLabel, /NOT calibrated physical accuracy/i);
  assert.match(d.scopeNote, /level floor/i);

  RoutePlannerApp.page.resetState();
});

test("T04.1 Lower-bound regression (W1=46\", W2=47.00\" +-0.064\"): lower 46.936 is UNRESOLVED -> must NOT report FIT_INTERVAL_DEMONSTRATED", () => {
  RoutePlannerApp.page.loadPreset("tabletop-one-unknown"); // W1=46, W2=null
  const evAt46936 = evaluateRoute({
    caseSpec: ORBUS,
    doorway: { widthIn: 114, heightIn: 92 },
    corridor: { approachWidthIn: 46, afterWidthIn: 46.936 },
  });
  assert.equal(evAt46936.turnResult.outcome, OUTCOME.UNRESOLVED);

  const st = RoutePlannerApp.page.updateMeasurement({
    afterWidthIn: 47.0,
    sourceKind: "ar-tabletop-pick",
    uncertaintyIn: 0.064,
  });
  const d = st.decision;
  assert.equal(d.code, "REMEASURE");
  assert.equal(d.headline, "Measure this width again");
  assert.ok(Math.abs(d.interval.w2Lo - 46.936) < 1e-9);
  assert.equal(d.interval.loOutcome, OUTCOME.UNRESOLVED);
  assert.equal(d.midpointOutcome, OUTCOME.DEMONSTRATED);
  assert.equal(d.replayAvailable, true);
  assert.match(d.explanation, /Unresolved lower endpoint/i);
  assert.match(d.explanation, /46\.936"/);
  assert.match(d.uncertaintyLabel, /0\.064"/);

  RoutePlannerApp.page.resetState();
});

test("T04.1 Upper-bound obstruction protection (W1=46\", W2=46.87\" +-0.064\"): upper 46.934 is UNRESOLVED -> must NOT claim OBSTRUCTION_INTERVAL_PROVED", () => {
  RoutePlannerApp.page.loadPreset("tabletop-one-unknown"); // W1=46, W2=null
  const evAt46934 = evaluateRoute({
    caseSpec: ORBUS,
    doorway: { widthIn: 114, heightIn: 92 },
    corridor: { approachWidthIn: 46, afterWidthIn: 46.934 },
  });
  assert.equal(evAt46934.turnResult.outcome, OUTCOME.UNRESOLVED);

  const st = RoutePlannerApp.page.updateMeasurement({
    afterWidthIn: 46.87,
    sourceKind: "ar-tabletop-pick",
    uncertaintyIn: 0.064,
  });
  const d = st.decision;
  assert.equal(d.code, "REMEASURE");
  assert.equal(d.headline, "Measure this width again");
  assert.ok(Math.abs(d.interval.w2Hi - 46.934) < 1e-9);
  assert.equal(d.interval.loOutcome, OUTCOME.OBSTRUCTION_PROVED);
  assert.equal(d.interval.hiOutcome, OUTCOME.UNRESOLVED);
  assert.equal(d.replayAvailable, false);
  assert.match(d.explanation, /Unresolved upper endpoint/i);
  assert.match(d.explanation, /46\.934"/);

  // Midpoint UNRESOLVED straddling into DEMONSTRATED upper bound (46.935 +- 0.064 -> [46.871, 46.999])
  const stMidUnres = RoutePlannerApp.page.updateMeasurement({
    afterWidthIn: 46.935,
    sourceKind: "ar-tabletop-pick",
    uncertaintyIn: 0.064,
  });
  assert.equal(stMidUnres.decision.code, "REMEASURE");
  assert.equal(stMidUnres.decision.headline, "Measure this width again");
  assert.equal(stMidUnres.decision.interval.loOutcome, OUTCOME.OBSTRUCTION_PROVED);
  assert.equal(stMidUnres.decision.midpointOutcome, OUTCOME.UNRESOLVED);
  assert.equal(stMidUnres.decision.interval.hiOutcome, OUTCOME.DEMONSTRATED);
  assert.equal(stMidUnres.decision.replayAvailable, false);

  RoutePlannerApp.page.resetState();
});

test("T04 Five coordinator decision states & uncertainty provenance labels", () => {
  // 1. No observation (W2 unknown) -> Insufficient information, no replay
  RoutePlannerApp.page.loadPreset("tabletop-one-unknown");
  let st = RoutePlannerApp.page.getState();
  assert.equal(st.decision.code, "INSUFFICIENT_INFORMATION");
  assert.equal(st.decision.headline, "Insufficient information");
  assert.equal(st.decision.replayAvailable, false);

  // 2. Interval clearly below boundary (45.13 +- 0.29 -> [44.84, 45.42]) -> Obstructed across interval
  st = RoutePlannerApp.page.updateMeasurement({
    afterWidthIn: 45.13,
    sourceKind: "ar-tabletop-pick",
    uncertaintyIn: 0.29,
  });
  assert.equal(st.decision.code, "OBSTRUCTION_INTERVAL_PROVED");
  assert.equal(st.decision.headline, "Obstructed across stated interval");
  assert.equal(st.decision.interval.hiOutcome, OUTCOME.OBSTRUCTION_PROVED);
  assert.equal(st.decision.replayAvailable, false);

  // 3. Interval crossing boundary (47.02 +- 0.29) -> Measure this width again, replay enabled
  st = RoutePlannerApp.page.updateMeasurement({
    afterWidthIn: 47.02,
    sourceKind: "ar-tabletop-pick",
    uncertaintyIn: 0.29,
  });
  assert.equal(st.decision.code, "REMEASURE");
  assert.equal(st.decision.headline, "Measure this width again");
  assert.equal(st.decision.replayAvailable, true);

  // 4. Interval clearly above boundary (50.28 +- 0.29 -> [49.99, 50.57]) -> Demonstrated across interval
  st = RoutePlannerApp.page.updateMeasurement({
    afterWidthIn: 50.28,
    sourceKind: "ar-tabletop-pick",
    uncertaintyIn: 0.29,
  });
  assert.equal(st.decision.code, "FIT_INTERVAL_DEMONSTRATED");
  assert.equal(st.decision.headline, "Demonstrated across stated interval");
  assert.equal(st.decision.interval.loOutcome, OUTCOME.DEMONSTRATED);
  assert.equal(st.decision.replayAvailable, true);

  // 5a. Search cannot establish result (W1=40 exact clearance, W2=55 +- 0.29) -> Insufficient information
  st = RoutePlannerApp.page.updateMeasurement({
    approachWidthIn: 40,
    afterWidthIn: 55.0,
    sourceKind: "ar-tabletop-pick",
    uncertaintyIn: 0.29,
  });
  assert.equal(st.decision.code, "INSUFFICIENT_INFORMATION");
  assert.equal(st.decision.headline, "Insufficient information");
  assert.equal(st.decision.replayAvailable, false);

  // 5b. Bounded motion search disabled without blockage proof (W1=46, W2=48 +- 0.29) -> Insufficient information
  const scen5b = {
    caseSpec: ORBUS,
    doorway: { widthIn: 114, heightIn: 92 },
    corridor: { approachWidthIn: 46, afterWidthIn: 48 },
    tolerances: { sideClearanceIn: 0.5, topClearanceIn: 0.5 },
    peerStatus: { supplierConsented: true, venueConsented: true },
  };
  const ev5b = evaluateRoute(scen5b, { disableSearch: true });
  const dec5b = evaluateMeasurementDecision({
    scenario: scen5b,
    evaluation: ev5b,
    w2Meta: { sourceKind: "ar-tabletop-pick", uncertaintyIn: 0.29 },
    options: { disableSearch: true },
  });
  assert.equal(dec5b.code, "INSUFFICIENT_INFORMATION");
  assert.equal(dec5b.replayAvailable, false);

  // Provenance distinction: preset exact fixture vs manual unspecified vs ruler partial display
  RoutePlannerApp.page.loadPreset("tabletop-near-boundary");
  const stPreset = RoutePlannerApp.page.getState();
  assert.equal(stPreset.decision.uncertaintyKind, "exact-fixture");
  assert.equal(stPreset.decision.code, "FIT_EXACT_FIXTURE");

  const stManual = RoutePlannerApp.page.updateMeasurement({
    afterWidthIn: 48,
    sourceKind: "coordinator-manual-in",
    uncertaintyIn: null,
  });
  assert.equal(stManual.decision.uncertaintyKind, "unspecified");
  assert.equal(stManual.decision.code, "FIT_UNSPECIFIED_UNCERTAINTY");
  assert.match(stManual.decision.uncertaintyLabel, /unspecified/i);

  const stRuler = RoutePlannerApp.page.updateMeasurement({
    afterWidthIn: 48,
    sourceKind: "tabletop-ruler",
    uncertaintyIn: 0.06,
  });
  assert.equal(stRuler.decision.uncertaintyKind, "partial-ruler-display");
  assert.equal(stRuler.decision.code, "FIT_INTERVAL_DEMONSTRATED");
  assert.match(stRuler.decision.uncertaintyLabel, /ruler display increment only/i);

  RoutePlannerApp.page.resetState();
});

test("T05 Precision regression: inward significant-digit rounding is eliminated at decision boundaries", () => {
  // Exact verdict transition between 46.9398 (UNRESOLVED) and 46.9399 (DEMONSTRATED) for W1=46".
  // Construct (w2, u) where exact (w2 - u) is slightly below the cutoff (UNRESOLVED), while
  // Number((w2 - u).toPrecision(12)) rounds inward above the cutoff (which would falsely give FIT_INTERVAL_DEMONSTRATED).
  let lo = 46.9398;
  let hi = 46.9399;
  for (let i = 0; i < 45; i++) {
    const mid = (lo + hi) / 2;
    const r = evaluateRoute({
      caseSpec: ORBUS,
      doorway: { widthIn: 114, heightIn: 92 },
      corridor: { approachWidthIn: 46, afterWidthIn: mid },
    });
    if (r.turnResult.outcome === OUTCOME.DEMONSTRATED) hi = mid;
    else lo = mid;
  }
  const thresholdIn = hi;
  // Pick center & u so w2 - u lies < 1e-12 below thresholdIn, so .toPrecision(12) would round inward across it
  const roundUpTo12 = Number(thresholdIn.toPrecision(12));
  const w2 = roundUpTo12 + 0.0000000000004;
  const u = (w2 - thresholdIn) + 0.0000000000005;
  const rawLo = computeOutwardIntervalEndpoint(w2, -u, "down");
  assert.ok(rawLo < thresholdIn, `Expected rawLo (${rawLo}) < thresholdIn (${thresholdIn})`);

  RoutePlannerApp.page.loadPreset("tabletop-one-unknown"); // W1=46
  const st = RoutePlannerApp.page.updateMeasurement({
    afterWidthIn: w2,
    sourceKind: "ar-tabletop-pick",
    uncertaintyIn: u,
  });
  assert.ok(st.decision.interval.w2Lo < thresholdIn);
  assert.equal(st.decision.interval.loOutcome, OUTCOME.UNRESOLVED);
  assert.notEqual(st.decision.code, "FIT_INTERVAL_DEMONSTRATED");
  assert.equal(st.decision.code, "REMEASURE");

  // Symmetric upper-endpoint check: w2 + u must never shrink inward under .toPrecision(12)
  const w2HiCenter = 46.9334999999994;
  const uHi = 0.000000000001;
  const rawHi = computeOutwardIntervalEndpoint(w2HiCenter, uHi, "up");
  assert.ok(rawHi > 46.9335, `Expected rawHi > 46.9335, got ${rawHi}`);

  RoutePlannerApp.page.resetState();
});

test("T05 Lower-domain boundary: out-of-domain interval tails preserve uncertainty instead of silent clamping", () => {
  // 1. Miniature feasible case whose in-domain lower clamp [1"] passes, while rawLo = 0.7 < minIn (1")
  const miniScen = {
    caseSpec: { lengthIn: 1.0, widthIn: 0.4, heightIn: 1.0 },
    orientation: "flat-casters",
    doorway: { widthIn: 10, heightIn: 10 },
    corridor: { approachWidthIn: 2.0, afterWidthIn: 1.5 },
    tolerances: { sideClearanceIn: 0, topClearanceIn: 0 },
    peerStatus: { supplierConsented: true, venueConsented: true },
  };
  const evMini = evaluateRoute(miniScen);
  assert.equal(evMini.turnResult.outcome, OUTCOME.DEMONSTRATED);
  const decMini = evaluateMeasurementDecision({
    scenario: miniScen,
    evaluation: evMini,
    w2Meta: { sourceKind: "ar-tabletop-pick", uncertaintyIn: 0.8 },
  });
  assert.equal(decMini.interval.belowMinDomain, true);
  assert.equal(decMini.interval.outOfDomain, true);
  assert.equal(decMini.interval.evalLo, SUPPORTED_CORRIDOR_DOMAIN.minIn);
  assert.equal(decMini.interval.w2Lo, 0.7);
  assert.equal(decMini.code, "REMEASURE");
  assert.match(decMini.explanation, /supported corridor minimum/i);
  assert.equal(decMini.replayAvailable, true);

  // 2. Orbus interval extending below supported minimum (e.g., 10 +- 12 -> [-2 .. 22]) must NOT
  // claim OBSTRUCTION_INTERVAL_PROVED across non-physical negative widths; preserves uncertainty.
  RoutePlannerApp.page.loadPreset("tabletop-one-unknown");
  const stNeg = RoutePlannerApp.page.updateMeasurement({
    afterWidthIn: 10,
    sourceKind: "ar-tabletop-pick",
    uncertaintyIn: 12,
  });
  assert.equal(stNeg.decision.interval.belowMinDomain, true);
  assert.equal(stNeg.decision.interval.w2Lo, -2);
  assert.equal(stNeg.decision.code, "INSUFFICIENT_INFORMATION");
  assert.match(stNeg.decision.explanation, /supported corridor minimum/i);

  // 3. Direct measurement input below min domain is rejected consistently
  const rejected = RoutePlannerApp.page.updateMeasurement({ afterWidthIn: 0.5 });
  assert.equal(rejected.ok, false);
  assert.match(rejected.reason, /between 1 and 600 inches/i);

  RoutePlannerApp.page.resetState();
});
