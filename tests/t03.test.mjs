import assert from "node:assert/strict";
import test from "node:test";
import {
  applyHomography,
  computeHomography,
  computeVerifiedRulerThreshold,
  detectMarkerRegistration,
  generateMarkerSvg,
  mapCanvasWallPickToTabletop,
  MARKER_SPEC,
  modeledInToScaleRuler,
  renderSyntheticTestFrame,
  scaleMeasurementToModeledIn,
} from "../planner/ar-tracker.js";
import { evaluateRoute, OUTCOME } from "../planner/geometry.js";
import { RoutePlannerApp } from "../planner/state.js";

const EP_A = [0, -22];
const EP_B = [46.94, -22];

function rotatePts(pts, deg, cx, cy, dx = 0, dy = 0) {
  const rad = (deg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return pts.map(([x, y]) => [
    cx + (x - cx) * c - (y - cy) * s + dx,
    cy + (x - cx) * s + (y - cy) * c + dy,
  ]);
}

function measureRegistration(corners, opts = {}) {
  const width = opts.width ?? 780;
  const height = opts.height ?? 410;
  const H_ref = computeHomography(MARKER_SPEC.tabletopCornersIn, corners);
  const rgba = renderSyntheticTestFrame({
    width,
    height,
    tabletopToPx: H_ref,
    includeMarker: opts.includeMarker ?? true,
    decoyRect: opts.decoyRect ?? null,
    secondMarkerToPx: opts.secondMarkerToPx ?? null,
  });
  const reg = detectMarkerRegistration(rgba, width, height);
  if (reg.status !== "LOCKED") {
    return { reg, errA_rel: null, errB_rel: null };
  }
  const refA = applyHomography(H_ref, EP_A[0], EP_A[1]);
  const refB = applyHomography(H_ref, EP_B[0], EP_B[1]);
  const estA = applyHomography(reg.tabletopToPx, EP_A[0], EP_A[1]);
  const estB = applyHomography(reg.tabletopToPx, EP_B[0], EP_B[1]);
  const errA = Math.hypot(estA[0] - refA[0], estA[1] - refA[1]);
  const errB = Math.hypot(estB[0] - refB[0], estB[1] - refB[1]);
  return {
    reg,
    errA_px: errA,
    errB_px: errB,
    errA_rel: errA / reg.markerWidthPx,
    errB_rel: errB / reg.markerWidthPx,
  };
}

function pinholeCorners(yawRad, pitchRad, f, camZBase, cx, cy, shiftX = 0, shiftY = 0) {
  const cyaw = Math.cos(yawRad);
  const syaw = Math.sin(yawRad);
  const cp = Math.cos(pitchRad);
  const sp = Math.sin(pitchRad);
  return MARKER_SPEC.tabletopCornersIn.map(([X, Y]) => {
    const rx = X * cyaw - Y * syaw;
    const ry = X * syaw + Y * cyaw;
    const camZ = ry * sp + camZBase;
    return [cx + f * ((rx + shiftX) / camZ), cy - f * ((ry * cp + shiftY) / camZ)];
  });
}

test("T03 Planar AR registration: stays locked to A and B (< 2% marker width) across straight, rotated, oblique, and resolution-scaled views", () => {
  const straight = [
    [220, 110],
    [340, 110],
    [340, 230],
    [220, 230],
  ];
  const rotated35 = rotatePts(straight, 35, 280, 170, 30, 10);
  const rotated145 = rotatePts(straight, 145, 280, 170, -25, 15);
  // Real 3D pinhole oblique camera (yaw 22 deg, pitch 41 deg) with A & B inside 780x410 viewport
  const oblique = pinholeCorners(0.38, 0.72, 720, 150, 390, 215, -5, 0);
  // Scaled high-resolution oblique camera (1280x720, yaw -18 deg, pitch 36 deg)
  const hiResOblique = pinholeCorners(-0.31, 0.63, 1180, 165, 620, 370, 10, 0);

  const views = [
    { name: "straight-on", corners: straight, width: 780, height: 410 },
    { name: "rotation-35deg", corners: rotated35, width: 780, height: 410 },
    { name: "rotation-145deg", corners: rotated145, width: 780, height: 410 },
    { name: "oblique-perspective", corners: oblique, width: 780, height: 410 },
    { name: "hires-1280x720-oblique", corners: hiResOblique, width: 1280, height: 720 },
  ];

  for (const v of views) {
    const m = measureRegistration(v.corners, { width: v.width, height: v.height });
    assert.equal(m.reg.status, "LOCKED", `${v.name}: expected LOCKED, got ${m.reg.status} (${m.reg.reason || ""})`);
    assert.ok(m.errA_rel < 0.02, `${v.name}: Endpoint A rel error ${(m.errA_rel * 100).toFixed(2)}% exceeds 2%`);
    assert.ok(m.errB_rel < 0.02, `${v.name}: Endpoint B rel error ${(m.errB_rel * 100).toFixed(2)}% exceeds 2%`);
  }
});

test("T03 Loss, decoy rejection, ambiguity, and reacquisition sequence", () => {
  const straight = [
    [220, 110],
    [340, 110],
    [340, 230],
    [220, 230],
  ];
  const reacq = rotatePts(straight, -22, 280, 170, 95, -18);

  // 1. Marker absent (tracking loss)
  const lost = measureRegistration(straight, { includeMarker: false });
  assert.equal(lost.reg.status, "LOST");

  // 2. Plain dark square decoy alone must NOT trigger false lock
  const decoyAlone = measureRegistration(straight, {
    includeMarker: false,
    decoyRect: { x: 260, y: 140, w: 100, h: 100, lum: 18 },
  });
  assert.equal(decoyAlone.reg.status, "LOST");
  assert.ok(decoyAlone.reg.decoyQuadsRejected >= 1);

  // 3. Real marker + dark square decoy simultaneously -> rejects decoy and locks real marker accurately
  const decoyWithMarker = measureRegistration(straight, {
    includeMarker: true,
    decoyRect: { x: 470, y: 150, w: 96, h: 96, lum: 18 },
  });
  assert.equal(decoyWithMarker.reg.status, "LOCKED");
  assert.ok(decoyWithMarker.reg.decoyQuadsRejected >= 1);
  assert.ok(decoyWithMarker.errA_rel < 0.03);
  assert.ok(decoyWithMarker.errB_rel < 0.03);

  // 4. Two identical markers simultaneously -> reports AMBIGUOUS and refuses to register
  const H_second = computeHomography(
    MARKER_SPEC.tabletopCornersIn,
    [
      [480, 120],
      [600, 120],
      [600, 240],
      [480, 240],
    ]
  );
  const ambig = measureRegistration(straight, { includeMarker: true, secondMarkerToPx: H_second });
  assert.equal(ambig.reg.status, "AMBIGUOUS");

  // 5. Valid reacquisition at new rotated/shifted pose -> locks accurately
  const reacquired = measureRegistration(reacq, { includeMarker: true });
  assert.equal(reacquired.reg.status, "LOCKED");
  assert.ok(reacquired.errA_rel < 0.03);
  assert.ok(reacquired.errB_rel < 0.03);
});

test("T03 Physical tabletop scale & ruler entry updates W2 cleanly without touching W1", () => {
  RoutePlannerApp.page.loadPreset("tabletop-one-unknown"); // W1=46, W2=null
  assert.equal(modeledInToScaleRuler({ modeledIn: 36, rulerUnit: "in", scaleRatio: 12 }), 3);
  const fromInches = scaleMeasurementToModeledIn({ rulerValue: 4.0, rulerUnit: "in", scaleRatio: 12 });
  assert.equal(fromInches, 48);
  const fromCm = scaleMeasurementToModeledIn({ rulerValue: 10.16, rulerUnit: "cm", scaleRatio: 12 });
  assert.ok(Math.abs(fromCm - 48) < 0.01);

  const updated = RoutePlannerApp.page.updateMeasurement({ afterWidthIn: fromInches });
  assert.equal(updated.corridor.approachWidthIn, 46);
  assert.equal(updated.corridor.afterWidthIn, 48);
  assert.equal(updated.evaluation.turnResult.outcome, OUTCOME.DEMONSTRATED);

  const svg = generateMarkerSvg(120);
  assert.match(svg, /<svg/);
  assert.match(svg, /PivotProof-T03/i);

  RoutePlannerApp.page.resetState();
});

test("T03.1 Regression & invariance: physical ruler thresholds reproduce DEMONSTRATED across in/cm and 1:10, 1:12, 1:16", () => {
  const ORBUS = { lengthIn: 51, widthIn: 39, heightIn: 24 };
  const initial = evaluateRoute({
    caseSpec: ORBUS,
    doorway: { widthIn: 114, heightIn: 92 },
    corridor: { approachWidthIn: 46, afterWidthIn: null },
  });
  const modeledSuff = initial.measurementGuidance.thresholdIn;
  assert.equal(modeledSuff, 46.94);

  // Retain 1:12 3.91" regression: 3.91" models 46.92" and MUST return OBSTRUCTION_PROVED
  const modeled391 = Math.round(scaleMeasurementToModeledIn({ rulerValue: 3.91, rulerUnit: "in", scaleRatio: 12 }) * 100) / 100;
  assert.equal(modeled391, 46.92);
  const res391 = evaluateRoute({
    caseSpec: ORBUS,
    doorway: { widthIn: 114, heightIn: 92 },
    corridor: { approachWidthIn: 46, afterWidthIn: modeled391 },
  });
  assert.equal(res391.turnResult.outcome, OUTCOME.OBSTRUCTION_PROVED);

  // Verify ALL 6 scale/unit combinations: displayed threshold must yield DEMONSTRATED when re-entered
  for (const scaleRatio of [10, 12, 16]) {
    for (const rulerUnit of ["in", "cm"]) {
      const vr = computeVerifiedRulerThreshold({
        modeledSufficientIn: modeledSuff,
        rulerUnit,
        scaleRatio,
        evaluateAtModeled: (cand) =>
          evaluateRoute({
            caseSpec: ORBUS,
            doorway: { widthIn: 114, heightIn: 92 },
            corridor: { approachWidthIn: 46, afterWidthIn: cand },
          }).turnResult.outcome,
      });
      assert.ok(vr, `Expected verified threshold for 1:${scaleRatio} ${rulerUnit}`);
      if (scaleRatio === 12 && rulerUnit === "in") {
        assert.equal(vr.rulerValue, 3.92);
        assert.equal(vr.modeledApplied, 47.04);
      }

      // Re-enter exact displayed value through the normal input path
      const reentered = Math.round(
        scaleMeasurementToModeledIn({ rulerValue: vr.rulerValue, rulerUnit, scaleRatio }) * 100
      ) / 100;
      const check = evaluateRoute({
        caseSpec: ORBUS,
        doorway: { widthIn: 114, heightIn: 92 },
        corridor: { approachWidthIn: 46, afterWidthIn: reentered },
      });
      assert.equal(
        check.turnResult.outcome,
        OUTCOME.DEMONSTRATED,
        `1:${scaleRatio} ${rulerUnit}: entering ${vr.rulerValue} (${reentered}" modeled) must yield DEMONSTRATED`
      );
    }
  }
});

test("T03.1 Fixed-pose test wall transitions: Unknown -> Below -> Near-boundary uncertainty -> Above -> Loss -> Reacquisition", () => {
  RoutePlannerApp.page.loadPreset("tabletop-one-unknown"); // W1=46, W2=null
  const oblique = pinholeCorners(0.38, 0.72, 720, 150, 390, 215, -5, 0);
  const H_ref = computeHomography(MARKER_SPEC.tabletopCornersIn, oblique);
  const rgbaLocked = renderSyntheticTestFrame({ width: 780, height: 410, tabletopToPx: H_ref, includeMarker: true });
  const reg = detectMarkerRegistration(rgbaLocked, 780, 410);
  assert.equal(reg.status, "LOCKED");

  // 1. W2 Unknown: Required clearance line is present; no observed wall exists
  let st = RoutePlannerApp.page.getState();
  assert.equal(st.corridor.afterWidthIn, null);
  assert.equal(st.observationMeta.afterWidthIn, null);
  assert.equal(st.evaluation.requiredSpanOverlay.thresholdIn, 46.94);
  assert.equal(st.evaluation.turnResult.outcome, OUTCOME.UNRESOLVED);
  assert.match(st.evaluation.measurementGuidance.endpoints.labelB, /NOT an observed wall/i);

  // 2. Move test wall to 45.00" (BELOW threshold) under identical fiducial & camera pose
  const pxBelow = applyHomography(H_ref, 45.0, -22);
  const pickBelow = mapCanvasWallPickToTabletop({ reg, px: pxBelow[0], py: pxBelow[1] });
  assert.ok(pickBelow && Math.abs(pickBelow.modeledSpanIn - 45.0) < 0.5);
  st = RoutePlannerApp.page.updateMeasurement({
    afterWidthIn: pickBelow.modeledSpanIn,
    sourceKind: "ar-tabletop-pick",
    sourceLabel: "Observed Wall via AR Tabletop Mark",
    uncertaintyIn: pickBelow.uncertaintyIn,
  });
  assert.equal(st.evaluation.requiredSpanOverlay.thresholdIn, 46.94); // Required line fixed!
  assert.equal(st.observationMeta.afterWidthIn.sourceKind, "ar-tabletop-pick");
  assert.equal(st.evaluation.turnResult.outcome, OUTCOME.OBSTRUCTION_PROVED);

  // 3. Move test wall close to threshold (46.95"): uncertainty spans threshold!
  const pxNear = applyHomography(H_ref, 46.95, -22);
  const pickNear = mapCanvasWallPickToTabletop({ reg, px: pxNear[0], py: pxNear[1] });
  assert.ok(pickNear && Math.abs(pickNear.modeledSpanIn - 46.94) <= pickNear.uncertaintyIn);
  st = RoutePlannerApp.page.updateMeasurement({
    afterWidthIn: pickNear.modeledSpanIn,
    sourceKind: "ar-tabletop-pick",
    sourceLabel: "Observed Wall via AR Tabletop Mark",
    uncertaintyIn: pickNear.uncertaintyIn,
  });
  assert.equal(st.evaluation.requiredSpanOverlay.thresholdIn, 46.94);

  // 4. Move test wall clearly ABOVE threshold (50.00"): turns DEMONSTRATED while Required line stays fixed!
  const pxAbove = applyHomography(H_ref, 50.0, -22);
  const pickAbove = mapCanvasWallPickToTabletop({ reg, px: pxAbove[0], py: pxAbove[1] });
  assert.ok(pickAbove && pickAbove.modeledSpanIn > 49.0);
  st = RoutePlannerApp.page.updateMeasurement({
    afterWidthIn: pickAbove.modeledSpanIn,
    sourceKind: "ar-tabletop-pick",
    sourceLabel: "Observed Wall via AR Tabletop Mark",
    uncertaintyIn: pickAbove.uncertaintyIn,
  });
  assert.equal(st.evaluation.requiredSpanOverlay.thresholdIn, 46.94);
  assert.equal(st.evaluation.turnResult.outcome, OUTCOME.DEMONSTRATED);

  // 5. Tracking loss -> refuses wall picking; then Reacquisition -> BOTH lines stay accurately locked!
  const rgbaLost = renderSyntheticTestFrame({ width: 780, height: 410, tabletopToPx: H_ref, includeMarker: false });
  const lostReg = detectMarkerRegistration(rgbaLost, 780, 410);
  assert.equal(lostReg.status, "LOST");
  assert.equal(mapCanvasWallPickToTabletop({ reg: lostReg, px: pxAbove[0], py: pxAbove[1] }), null);

  const reacqCorners = rotatePts([[220, 110], [340, 110], [340, 230], [220, 230]], -22, 280, 170, 95, -18);
  const H_reacq = computeHomography(MARKER_SPEC.tabletopCornersIn, reacqCorners);
  const rgbaReacq = renderSyntheticTestFrame({ width: 780, height: 410, tabletopToPx: H_reacq, includeMarker: true });
  const reacqReg = detectMarkerRegistration(rgbaReacq, 780, 410);
  assert.equal(reacqReg.status, "LOCKED");
  const reqEst = applyHomography(reacqReg.tabletopToPx, 46.94, -22);
  const reqTrue = applyHomography(H_reacq, 46.94, -22);
  const obsEst = applyHomography(reacqReg.tabletopToPx, pickAbove.modeledSpanIn, -29);
  const obsTrue = applyHomography(H_reacq, pickAbove.modeledSpanIn, -29);
  assert.ok(Math.hypot(reqEst[0] - reqTrue[0], reqEst[1] - reqTrue[1]) / reacqReg.markerWidthPx < 0.02);
  assert.ok(Math.hypot(obsEst[0] - obsTrue[0], obsEst[1] - obsTrue[1]) / reacqReg.markerWidthPx < 0.02);

  RoutePlannerApp.page.resetState();
});
