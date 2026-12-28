/**
 * Deterministic 2D/3D rigid-body route geometry engine for an upright rectangular
 * shipping case moving across a level floor through a documented doorway and a
 * right-angle (90-degree) corridor turn.
 *
 * Units: US inches (in). All checks are pure and deterministic.
 *
 * Coordinate convention (inches):
 *   - Inner corner of the 90-degree turn is at (0, 0).
 *   - Approach corridor (Leg 1) runs along -X toward +X for x in [-LEG_LEN, 0],
 *     with inner wall at y = 0 (for x <= 0) and outer wall at y = W1 (for x <= W2).
 *   - Exit corridor (Leg 2) runs along -Y for y in [-LEG_LEN, 0],
 *     with inner wall at x = 0 (for y <= 0) and outer wall at x = W2 (for y <= W1).
 *   - Optional doorway sits in Leg 1 centered at x = -DOOR_OFFSET - T_wall/2.
 *     When W_door < W1, symmetric jambs narrow Leg 1 to [doorY0, doorY0 + W_door].
 */

export const OUTCOME = {
  DEMONSTRATED: "DEMONSTRATED",
  OBSTRUCTION_PROVED: "OBSTRUCTION_PROVED",
  UNRESOLVED: "UNRESOLVED",
};

export const OUTCOME_SENTENCES = {
  [OUTCOME.DEMONSTRATED]:
    "A collision-free path was demonstrated under the stated assumptions.",
  [OUTCOME.OBSTRUCTION_PROVED]:
    "A specific geometric obstruction was proved.",
  [OUTCOME.UNRESOLVED]:
    "The result is unresolved, with the reason.",
};

export const DEFAULT_LAYOUT_CONSTANTS = {
  legLengthIn: 140,
  doorOffsetFromCornerIn: 30,
  wallThicknessIn: 6,
  maxCornerStepIn: 0.25, // initial coarse corner-step ceiling before adaptive refinement
  maxAdaptiveDepth: 10,  // binary refinement cap (~0.0005 in resolution)
  targetErrorBoundIn: 0.02, // default conservative Hausdorff bound target (inches)
};

export const SUPPORTED_CORRIDOR_DOMAIN = Object.freeze({
  minIn: 1,
  maxIn: 600,
});

/**
 * Format inches as feet-inches and decimal inches, e.g. 114 -> `114.0" (9' 6.0")`.
 */
export function formatInches(inches) {
  if (inches === null || inches === undefined || Number.isNaN(inches)) {
    return "Unknown";
  }
  const val = Number(inches);
  const feet = Math.floor(val / 12);
  const rem = val - feet * 12;
  const inStr = Number.isInteger(val) ? `${val}"` : `${val.toFixed(2).replace(/\.?0+$/, "")}"`;
  if (val >= 12) {
    const remStr = Number.isInteger(rem) ? `${rem}"` : `${rem.toFixed(1)}"`;
    return `${inStr} (${feet}' ${remStr})`;
  }
  return inStr;
}

export const CM_PER_INCH = 2.54;

export function inchesToCm(inches) {
  if (inches === null || inches === undefined || Number.isNaN(inches)) return null;
  return Number(inches) * CM_PER_INCH;
}

export function cmToInches(cm) {
  if (cm === null || cm === undefined || Number.isNaN(cm)) return null;
  return Number(cm) / CM_PER_INCH;
}

export function formatLengthInUnit(inches, unit = "in", exactDisplayNum = null) {
  if (inches === null || inches === undefined || Number.isNaN(inches)) {
    return "Unknown";
  }
  if (unit === "cm") {
    const cmVal = exactDisplayNum != null ? Number(exactDisplayNum) : inchesToCm(inches);
    const cmStr = Number.isInteger(cmVal)
      ? `${cmVal} cm`
      : `${cmVal.toFixed(2).replace(/\.?0+$/, "")} cm`;
    return cmStr;
  }
  const inVal = exactDisplayNum != null ? Number(exactDisplayNum) : Number(inches);
  return formatInches(inVal);
}

/**
 * Parse a finite JavaScript number into an exact base-10 scaled integer (digits * 10^exp).
 */
function toDecimalPair(num) {
  const s = Number(num).toString();
  const [mant, expPart] = s.toLowerCase().split("e");
  const baseExp = expPart ? parseInt(expPart, 10) : 0;
  const neg = mant.startsWith("-");
  const cleanMant = neg || mant.startsWith("+") ? mant.slice(1) : mant;
  const dotIdx = cleanMant.indexOf(".");
  const fracLen = dotIdx >= 0 ? cleanMant.length - dotIdx - 1 : 0;
  const digitsStr = (dotIdx >= 0 ? cleanMant.replace(".", "") : cleanMant) || "0";
  const digits = BigInt(digitsStr) * (neg ? -1n : 1n);
  return { digits, exp: baseExp - fracLen };
}

function compareDecimalPairs(a, b) {
  const minExp = Math.min(a.exp, b.exp);
  const aScaled = a.digits * 10n ** BigInt(a.exp - minExp);
  const bScaled = b.digits * 10n ** BigInt(b.exp - minExp);
  return aScaled < bScaled ? -1 : aScaled > bScaled ? 1 : 0;
}

/**
 * Add (mid + delta) with exact decimal BigInt arithmetic and guarantee any JS float
 * conversion never moves the endpoint inward ("down" never > exact; "up" never < exact).
 */
export function computeOutwardIntervalEndpoint(mid, delta, dir) {
  const a = toDecimalPair(mid);
  const b = toDecimalPair(delta);
  const minExp = Math.min(a.exp, b.exp);
  const sumDigits = a.digits * 10n ** BigInt(a.exp - minExp) + b.digits * 10n ** BigInt(b.exp - minExp);
  const exact = { digits: sumDigits, exp: minExp };

  let str;
  if (sumDigits === 0n) {
    str = "0";
  } else {
    const neg = sumDigits < 0n;
    const absStr = (neg ? -sumDigits : sumDigits).toString();
    if (minExp >= 0) {
      str = `${neg ? "-" : ""}${absStr}${"0".repeat(minExp)}`;
    } else {
      const decPlaces = -minExp;
      const padded = absStr.padStart(decPlaces + 1, "0");
      const split = padded.length - decPlaces;
      str = `${neg ? "-" : ""}${padded.slice(0, split)}.${padded.slice(split)}`;
    }
  }

  let val = Number(str);
  // Guarantee IEEE-754 binary64 value does not lie inward of exact mathematical sum
  let guard = 0;
  while (guard < 4 && Number.isFinite(val)) {
    const valPair = toDecimalPair(val);
    const cmp = compareDecimalPairs(valPair, exact);
    if (dir === "down" && cmp > 0) {
      val -= Math.max(Number.MIN_VALUE, Math.abs(val) * Number.EPSILON);
    } else if (dir === "up" && cmp < 0) {
      val += Math.max(Number.MIN_VALUE, Math.abs(val) * Number.EPSILON);
    } else {
      break;
    }
    guard += 1;
  }
  return val;
}

/**
 * Format an interval endpoint preserving sub-0.01" precision and rounding strictly
 * outward ("down" for lower endpoints, "up" for upper endpoints) so displayed bounds
 * never shrink inward compared to decision arithmetic.
 */
export function formatBoundInches(inches, dir = "exact") {
  if (inches === null || inches === undefined || Number.isNaN(inches)) {
    return "Unknown";
  }
  const raw = Number(inches);
  let val = raw;
  if (dir === "down") val = Math.floor(raw * 1000) / 1000;
  else if (dir === "up") val = Math.ceil(raw * 1000) / 1000;
  else val = Math.round(raw * 10000) / 10000;
  const feet = Math.floor(val / 12);
  const rem = val - feet * 12;
  const inStr = Number.isInteger(val) ? `${val}"` : `${val.toFixed(4).replace(/\.?0+$/, "")}"`;
  if (val >= 12) {
    const remStr = Number.isInteger(rem) ? `${rem}"` : `${rem.toFixed(1)}"`;
    return `${inStr} (${feet}' ${remStr})`;
  }
  return inStr;
}

/**
 * Return the 4 world-space corner points of a rectangle of size (len x wid)
 * centered at (x, y) and rotated by theta radians.
 */
export function rectCorners(x, y, theta, len, wid) {
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const hx = len / 2;
  const hy = wid / 2;
  const local = [
    [-hx, -hy],
    [hx, -hy],
    [hx, hy],
    [-hx, hy],
  ];
  return local.map(([lx, ly]) => [x + lx * c - ly * s, y + lx * s + ly * c]);
}

/**
 * Exact Euclidean distance from point p=[px,py] to segment ab=[[ax,ay],[bx,by]].
 */
export function pointToSegmentDist(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const lenSq = vx * vx + vy * vy;
  if (lenSq === 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / lenSq));
  const projX = ax + t * vx;
  const projY = ay + t * vy;
  return Math.hypot(px - projX, py - projY);
}

function orient2d(ax, ay, bx, by, cx, cy) {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function onSegment(ax, ay, bx, by, px, py) {
  return (
    px >= Math.min(ax, bx) - 1e-9 &&
    px <= Math.max(ax, bx) + 1e-9 &&
    py >= Math.min(ay, by) - 1e-9 &&
    py <= Math.max(ay, by) + 1e-9
  );
}

export function segmentsIntersect(ax, ay, bx, by, cx, cy, dx, dy) {
  const o1 = orient2d(ax, ay, bx, by, cx, cy);
  const o2 = orient2d(ax, ay, bx, by, dx, dy);
  const o3 = orient2d(cx, cy, dx, dy, ax, ay);
  const o4 = orient2d(cx, cy, dx, dy, bx, by);
  if (
    ((o1 > 1e-9 && o2 < -1e-9) || (o1 < -1e-9 && o2 > 1e-9)) &&
    ((o3 > 1e-9 && o4 < -1e-9) || (o3 < -1e-9 && o4 > 1e-9))
  ) {
    return true;
  }
  if (Math.abs(o1) <= 1e-9 && onSegment(ax, ay, bx, by, cx, cy)) return true;
  if (Math.abs(o2) <= 1e-9 && onSegment(ax, ay, bx, by, dx, dy)) return true;
  if (Math.abs(o3) <= 1e-9 && onSegment(cx, cy, dx, dy, ax, ay)) return true;
  if (Math.abs(o4) <= 1e-9 && onSegment(cx, cy, dx, dy, bx, by)) return true;
  return false;
}

/**
 * Minimum Euclidean distance between segment [a,b] and axis-aligned rectangle [rx0,ry0,rx1,ry1].
 */
export function segmentToAABBMinDist(ax, ay, bx, by, rx0, ry0, rx1, ry1) {
  const inside = (x, y) => x >= rx0 && x <= rx1 && y >= ry0 && y <= ry1;
  if (inside(ax, ay) || inside(bx, by)) return 0;

  const boxEdges = [
    [rx0, ry0, rx1, ry0],
    [rx1, ry0, rx1, ry1],
    [rx1, ry1, rx0, ry1],
    [rx0, ry1, rx0, ry0],
  ];
  for (const [cx, cy, dx, dy] of boxEdges) {
    if (segmentsIntersect(ax, ay, bx, by, cx, cy, dx, dy)) return 0;
  }

  let best = Infinity;
  const boxPts = [
    [rx0, ry0],
    [rx1, ry0],
    [rx1, ry1],
    [rx0, ry1],
  ];
  for (const [px, py] of boxPts) {
    best = Math.min(best, pointToSegmentDist(px, py, ax, ay, bx, by));
  }
  for (const [cx, cy, dx, dy] of boxEdges) {
    best = Math.min(
      best,
      pointToSegmentDist(ax, ay, cx, cy, dx, dy),
      pointToSegmentDist(bx, by, cx, cy, dx, dy)
    );
  }
  return best;
}

/**
 * Point-in-convex-quad test for axis-aligned obstacle corner checks.
 */
function pointInPoly(px, py, poly) {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i];
    const [bx, by] = poly[(i + 1) % poly.length];
    const cross = orient2d(ax, ay, bx, by, px, py);
    if (Math.abs(cross) <= 1e-9) continue;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (sign !== s) return false;
  }
  return true;
}

/**
 * Exact minimum Euclidean clearance between rotated rectangle `corners` and an
 * axis-aligned wall obstacle `{ x0, y0, x1, y1 }`. Returns 0 if overlapping.
 */
export function polyToAABBMinDist(corners, box) {
  const { x0, y0, x1, y1 } = box;
  // Check if any AABB corner lies inside the rotated rectangle
  for (const [bx, by] of [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ]) {
    if (pointInPoly(bx, by, corners)) return 0;
  }
  let minD = Infinity;
  for (let i = 0; i < corners.length; i++) {
    const [ax, ay] = corners[i];
    const [bx, by] = corners[(i + 1) % corners.length];
    const d = segmentToAABBMinDist(ax, ay, bx, by, x0, y0, x1, y1);
    if (d === 0) return 0;
    if (d < minD) minD = d;
  }
  return minD;
}

/**
 * Build the solid wall obstacle rectangles for the modeled right-angle turn + doorway.
 */
export function buildCorridorObstacles({
  w1,
  w2,
  doorWidthIn,
  legLengthIn = DEFAULT_LAYOUT_CONSTANTS.legLengthIn,
  doorOffsetIn = DEFAULT_LAYOUT_CONSTANTS.doorOffsetFromCornerIn,
  wallThicknessIn = DEFAULT_LAYOUT_CONSTANTS.wallThicknessIn,
}) {
  const M = 60; // outer wall backing thickness
  const obstacles = [
    // Inner corner block (occupies x <= 0, y <= 0)
    { id: "inner-corner-block", label: "Inner corner wall", x0: -legLengthIn - M, y0: -legLengthIn - M, x1: 0, y1: 0 },
    // Outer wall along Leg 1 (top, y >= w1)
    { id: "outer-leg1-wall", label: "Approach outer wall", x0: -legLengthIn - M, y0: w1, x1: w2 + M, y1: w1 + M },
    // Outer wall along Leg 2 (right, x >= w2)
    { id: "outer-leg2-wall", label: "Turn outer wall", x0: w2, y0: -legLengthIn - M, x1: w2 + M, y1: w1 + M },
  ];

  // If the documented doorway is narrower than Leg 1, add symmetric doorway jambs
  if (doorWidthIn !== null && doorWidthIn !== undefined && doorWidthIn < w1) {
    const doorY0 = (w1 - doorWidthIn) / 2;
    const doorY1 = doorY0 + doorWidthIn;
    const dx1 = -doorOffsetIn;
    const dx0 = dx1 - wallThicknessIn;
    if (doorY0 > 1e-6) {
      obstacles.push({
        id: "door-jamb-lower",
        label: "Doorway lower jamb",
        x0: dx0,
        y0: 0,
        x1: dx1,
        y1: doorY0,
      });
    }
    if (w1 - doorY1 > 1e-6) {
      obstacles.push({
        id: "door-jamb-upper",
        label: "Doorway upper jamb",
        x0: dx0,
        y0: doorY1,
        x1: dx1,
        y1: w1,
      });
    }
  }

  return obstacles;
}

/**
 * Compute minimum clearance (inches) from a case pose (x, y, theta) to all obstacles.
 */
export function poseClearance(pose, caseDims, obstacles) {
  const corners = rectCorners(pose.x, pose.y, pose.theta, caseDims.lengthIn, caseDims.widthIn);
  let minClearance = Infinity;
  let nearestObstacle = null;
  for (const obs of obstacles) {
    const d = polyToAABBMinDist(corners, obs);
    if (d < minClearance) {
      minClearance = d;
      nearestObstacle = obs.id;
    }
    if (minClearance === 0) break;
  }
  return { clearanceIn: minClearance, nearestObstacle };
}

/**
 * Exact Hausdorff deviation bound (inches) over a linear-in-(x,y,theta) sub-interval:
 * Every point on the moving rigid rectangle (half-diagonal radius `r`) stays within
 *   epsBound = 0.5 * (hypot(dx, dy) + r * |dTheta|)
 * of the nearer endpoint pose (t=0 or t=1) for all u in [0, 1].
 *
 * Therefore, if BOTH endpoint poses have Euclidean wall clearance >= tol + epsBound,
 * every intermediate continuous pose in the sub-interval is mathematically guaranteed
 * to have Euclidean wall clearance >= tol.
 */
export function subIntervalErrorBound(p0, p1, caseDims) {
  const r = Math.hypot(caseDims.lengthIn / 2, caseDims.widthIn / 2);
  let dTheta = p1.theta - p0.theta;
  while (dTheta > Math.PI) dTheta -= 2 * Math.PI;
  while (dTheta < -Math.PI) dTheta += 2 * Math.PI;
  const dTrans = Math.hypot(p1.x - p0.x, p1.y - p0.y);
  return 0.5 * (dTrans + r * Math.abs(dTheta));
}

function interpPose(p0, p1, t) {
  let dTheta = p1.theta - p0.theta;
  while (dTheta > Math.PI) dTheta -= 2 * Math.PI;
  while (dTheta < -Math.PI) dTheta += 2 * Math.PI;
  return {
    x: p0.x + (p1.x - p0.x) * t,
    y: p0.y + (p1.y - p0.y) * t,
    theta: p0.theta + dTheta * t,
  };
}

/**
 * Adaptive conservative swept-collision check between two poses p0 -> p1.
 * Subdivides first by `maxCornerStepIn` and then adaptively bisects any
 * sub-interval whose endpoint clearance does not yet exceed `toleranceIn + epsBound`.
 *
 * Outcomes:
 *   - { ok: true, ... }: conservative continuous lower bound >= toleranceIn proved everywhere.
 *   - { ok: false, marginUnestablished: false }: collision / tolerance breach found at a pose.
 *   - { ok: false, marginUnestablished: true }: endpoints >= tol, but max adaptive depth reached
 *     before conservative continuous margin could be proved (must become UNRESOLVED).
 */
export function verifyTransitionSwept(
  p0,
  p1,
  caseDims,
  obstacles,
  toleranceIn,
  maxCornerStepIn = DEFAULT_LAYOUT_CONSTANTS.maxCornerStepIn,
  maxAdaptiveDepth = DEFAULT_LAYOUT_CONSTANTS.maxAdaptiveDepth
) {
  const c0 = rectCorners(p0.x, p0.y, p0.theta, caseDims.lengthIn, caseDims.widthIn);
  const c1 = rectCorners(p1.x, p1.y, p1.theta, caseDims.lengthIn, caseDims.widthIn);
  let maxDisp = 0;
  for (let i = 0; i < 4; i++) {
    maxDisp = Math.max(maxDisp, Math.hypot(c1[i][0] - c0[i][0], c1[i][1] - c0[i][1]));
  }
  let dTheta = p1.theta - p0.theta;
  while (dTheta > Math.PI) dTheta -= 2 * Math.PI;
  while (dTheta < -Math.PI) dTheta += 2 * Math.PI;

  const baseSteps = Math.max(1, Math.ceil(maxDisp / maxCornerStepIn), Math.ceil(Math.abs(dTheta) / 0.02));
  let stepsChecked = 0;
  let minEndpointClearance = Infinity;
  let minContinuousLowerBound = Infinity;
  let maxIntervalErrorBound = 0;
  let adaptiveSplits = 0;

  const checkPoint = (pose) => {
    stepsChecked++;
    return poseClearance(pose, caseDims, obstacles);
  };

  // Iterative stack of [poseA, clearanceA, poseB, clearanceB, depth]
  const stack = [];
  let prevPose = p0;
  let prevClr = checkPoint(prevPose);
  if (prevClr.clearanceIn < toleranceIn - 1e-6) {
    return {
      ok: false,
      marginUnestablished: false,
      stepsChecked,
      minClearanceIn: prevClr.clearanceIn,
      nearestObstacle: prevClr.nearestObstacle,
    };
  }

  for (let s = 1; s <= baseSteps; s++) {
    const nextPose = s === baseSteps ? p1 : interpPose(p0, p1, s / baseSteps);
    const nextClr = checkPoint(nextPose);
    if (nextClr.clearanceIn < toleranceIn - 1e-6) {
      return {
        ok: false,
        marginUnestablished: false,
        stepsChecked,
        minClearanceIn: nextClr.clearanceIn,
        nearestObstacle: nextClr.nearestObstacle,
      };
    }
    stack.push([prevPose, prevClr, nextPose, nextClr, 0]);
    prevPose = nextPose;
    prevClr = nextClr;
  }

  while (stack.length > 0) {
    const [aPose, aClr, bPose, bClr, depth] = stack.pop();
    const eps = subIntervalErrorBound(aPose, bPose, caseDims);
    const intervalMin = Math.min(aClr.clearanceIn, bClr.clearanceIn);
    const lowerBound = intervalMin - eps;

    if (lowerBound >= toleranceIn - 1e-6) {
      minEndpointClearance = Math.min(minEndpointClearance, intervalMin);
      minContinuousLowerBound = Math.min(minContinuousLowerBound, lowerBound);
      maxIntervalErrorBound = Math.max(maxIntervalErrorBound, eps);
      continue;
    }

    if (depth >= maxAdaptiveDepth) {
      return {
        ok: false,
        marginUnestablished: true,
        stepsChecked,
        minClearanceIn: intervalMin,
        requiredErrorBoundIn: eps,
        nearestObstacle: aClr.clearanceIn <= bClr.clearanceIn ? aClr.nearestObstacle : bClr.nearestObstacle,
      };
    }

    adaptiveSplits++;
    const midPose = interpPose(aPose, bPose, 0.5);
    const midClr = checkPoint(midPose);
    if (midClr.clearanceIn < toleranceIn - 1e-6) {
      return {
        ok: false,
        marginUnestablished: false,
        stepsChecked,
        minClearanceIn: midClr.clearanceIn,
        nearestObstacle: midClr.nearestObstacle,
      };
    }
    stack.push([midPose, midClr, bPose, bClr, depth + 1]);
    stack.push([aPose, aClr, midPose, midClr, depth + 1]);
  }

  return {
    ok: true,
    stepsChecked,
    adaptiveSplits,
    minClearanceIn: minEndpointClearance,
    minContinuousLowerBoundIn: minContinuousLowerBound,
    maxIntervalErrorBoundIn: maxIntervalErrorBound,
  };
}

/**
 * Verify an entire polyline of poses against walls with adaptive conservative swept checks.
 */
export function verifyPathSwept(
  poses,
  caseDims,
  obstacles,
  toleranceIn,
  maxCornerStepIn = DEFAULT_LAYOUT_CONSTANTS.maxCornerStepIn,
  maxAdaptiveDepth = DEFAULT_LAYOUT_CONSTANTS.maxAdaptiveDepth
) {
  if (!Array.isArray(poses) || poses.length < 2) {
    return { ok: false, reason: "Path must contain at least two poses.", totalSubSteps: 0, minClearanceIn: 0 };
  }
  let totalSubSteps = 0;
  let totalAdaptiveSplits = 0;
  let minClearanceIn = Infinity;
  let minContinuousLowerBoundIn = Infinity;
  let maxIntervalErrorBoundIn = 0;

  for (let i = 0; i < poses.length - 1; i++) {
    const res = verifyTransitionSwept(
      poses[i],
      poses[i + 1],
      caseDims,
      obstacles,
      toleranceIn,
      maxCornerStepIn,
      maxAdaptiveDepth
    );
    totalSubSteps += res.stepsChecked;
    totalAdaptiveSplits += res.adaptiveSplits || 0;
    minClearanceIn = Math.min(minClearanceIn, res.minClearanceIn);
    if (!res.ok) {
      return {
        ok: false,
        marginUnestablished: !!res.marginUnestablished,
        failedSegment: i,
        nearestObstacle: res.nearestObstacle,
        minClearanceIn: res.minClearanceIn,
        requiredErrorBoundIn: res.requiredErrorBoundIn,
        totalSubSteps,
        totalAdaptiveSplits,
        reason: res.marginUnestablished
          ? `Continuous margin between pose ${i} and pose ${i + 1} could not be conservatively established near ${res.nearestObstacle} (endpoint clearance ${res.minClearanceIn.toFixed(4)}" < required ${toleranceIn.toFixed(2)}" + interval bound ${res.requiredErrorBoundIn.toFixed(4)}").`
          : `Swept collision check failed between pose ${i} and pose ${i + 1} near ${res.nearestObstacle} (clearance ${res.minClearanceIn.toFixed(2)}" < required ${toleranceIn.toFixed(2)}").`,
      };
    }
    minContinuousLowerBoundIn = Math.min(minContinuousLowerBoundIn, res.minContinuousLowerBoundIn);
    maxIntervalErrorBoundIn = Math.max(maxIntervalErrorBoundIn, res.maxIntervalErrorBoundIn);
  }
  return {
    ok: true,
    totalSubSteps,
    totalAdaptiveSplits,
    minClearanceIn,
    minContinuousLowerBoundIn,
    maxIntervalErrorBoundIn,
    maxCornerStepIn,
  };
}

/**
 * Exact analytical upper bound on the longest side `a` that can rotate 90 degrees
 * around an unobstructed L-corner of widths (w1, w2) with short side `b` and wall
 * clearance `tol`.
 *
 * Returns { maxLengthIn, criticalAngleDeg } where criticalAngleDeg is the pinching
 * yaw angle theta* in (0, 90) degrees.
 */
export function exactLTurnMaxLength(w1, w2, b, tol) {
  let minLen = Infinity;
  let bestAngleDeg = 45;
  // Dense 0.05-deg sweep + golden-section refinement on (0.5 deg, 89.5 deg)
  const evalAt = (deg) => {
    const rad = (deg * Math.PI) / 180;
    const s = Math.sin(rad);
    const c = Math.cos(rad);
    return (w1 - tol - (b + tol) * c) / s + (w2 - tol - (b + tol) * s) / c;
  };
  for (let deg = 0.5; deg <= 89.5; deg += 0.25) {
    const val = evalAt(deg);
    if (val < minLen) {
      minLen = val;
      bestAngleDeg = deg;
    }
  }
  // Local golden-section search in [bestAngleDeg - 0.5, bestAngleDeg + 0.5]
  let lo = Math.max(0.1, bestAngleDeg - 0.5);
  let hi = Math.min(89.9, bestAngleDeg + 0.5);
  const phi = (Math.sqrt(5) - 1) / 2;
  for (let i = 0; i < 30; i++) {
    const m1 = hi - phi * (hi - lo);
    const m2 = lo + phi * (hi - lo);
    if (evalAt(m1) < evalAt(m2)) hi = m2;
    else lo = m1;
  }
  const mid = (lo + hi) / 2;
  minLen = evalAt(mid);
  bestAngleDeg = mid;
  return { maxLengthIn: minLen, criticalAngleDeg: bestAngleDeg };
}

/**
 * Evaluate ONLY the documented doorway pass-through check.
 * Independent from the complete L-turn check.
 */
export function evaluateDoorwayCheck({ caseDims, doorway, tolerances }) {
  const missing = [];
  if (!caseDims || caseDims.lengthIn == null || caseDims.widthIn == null || caseDims.heightIn == null) {
    missing.push("case exterior dimensions");
  }
  if (!doorway || doorway.widthIn == null) {
    missing.push("doorway clear width");
  }
  if (!doorway || doorway.heightIn == null) {
    missing.push("doorway clear height");
  }
  if (missing.length > 0) {
    return {
      outcome: OUTCOME.UNRESOLVED,
      sentence: OUTCOME_SENTENCES[OUTCOME.UNRESOLVED],
      reason: `Missing required measurement(s) for the doorway check: ${missing.join(", ")}.`,
      missingFields: missing,
    };
  }

  const sideTol = tolerances?.sideClearanceIn ?? 0.5;
  const topTol = tolerances?.topClearanceIn ?? 0.5;

  const minSide = Math.min(caseDims.lengthIn, caseDims.widthIn);
  const maxSide = Math.max(caseDims.lengthIn, caseDims.widthIn);
  const reqWidthNarrow = minSide + 2 * sideTol;
  const reqWidthBroad = maxSide + 2 * sideTol;
  const reqHeight = caseDims.heightIn + topTol;

  const heightClearance = doorway.heightIn - caseDims.heightIn;
  const narrowWidthClearance = doorway.widthIn - minSide;
  const broadWidthClearance = doorway.widthIn - maxSide;

  if (reqHeight > doorway.heightIn) {
    const shortfall = reqHeight - doorway.heightIn;
    return {
      outcome: OUTCOME.OBSTRUCTION_PROVED,
      sentence: OUTCOME_SENTENCES[OUTCOME.OBSTRUCTION_PROVED],
      reason: `Proved doorway height obstruction: upright case height (${formatInches(caseDims.heightIn)}) + ${topTol}" top tolerance = ${formatInches(reqHeight)} exceeds doorway clear height (${formatInches(doorway.heightIn)}) by ${shortfall.toFixed(2)}".`,
      shortfallIn: shortfall,
      heightClearanceIn: heightClearance,
      narrowWidthClearanceIn: narrowWidthClearance,
      broadWidthClearanceIn: broadWidthClearance,
    };
  }

  if (reqWidthNarrow > doorway.widthIn) {
    const shortfall = reqWidthNarrow - doorway.widthIn;
    return {
      outcome: OUTCOME.OBSTRUCTION_PROVED,
      sentence: OUTCOME_SENTENCES[OUTCOME.OBSTRUCTION_PROVED],
      reason: `Proved doorway width obstruction: narrowest upright horizontal dimension (${formatInches(minSide)}) + 2×${sideTol}" side tolerance = ${formatInches(reqWidthNarrow)} exceeds doorway clear width (${formatInches(doorway.widthIn)}) by ${shortfall.toFixed(2)}".`,
      shortfallIn: shortfall,
      heightClearanceIn: heightClearance,
      narrowWidthClearanceIn: narrowWidthClearance,
      broadWidthClearanceIn: broadWidthClearance,
    };
  }

  const fitsBroadSideToo = reqWidthBroad <= doorway.widthIn;
  return {
    outcome: OUTCOME.DEMONSTRATED,
    sentence: OUTCOME_SENTENCES[OUTCOME.DEMONSTRATED],
    reason: fitsBroadSideToo
      ? `Doorway clears in any upright horizontal orientation: min side ${formatInches(minSide)} (margin ${narrowWidthClearance.toFixed(2)}" total), broad side ${formatInches(maxSide)} (margin ${broadWidthClearance.toFixed(2)}" total), height ${formatInches(caseDims.heightIn)} vs ${formatInches(doorway.heightIn)} (margin ${heightClearance.toFixed(2)}").`
      : `Doorway clears narrow-side-first (${formatInches(minSide)} across ${formatInches(doorway.widthIn)}, margin ${narrowWidthClearance.toFixed(2)}" total; height margin ${heightClearance.toFixed(2)}"). Broad-side-first (${formatInches(maxSide)}) would not clear.`,
    heightClearanceIn: heightClearance,
    narrowWidthClearanceIn: narrowWidthClearance,
    broadWidthClearanceIn: broadWidthClearance,
    fitsBroadSideToo,
  };
}

/**
 * Deterministic bounded SE(2) motion planner through the doorway and 90-degree turn.
 * Attempts:
 *   1. Straight-in + straight-out pure translation (when case fits without rotating, or enters sideways).
 *   2. Smooth 90-degree corner pivot trajectory around the inner corner.
 *   3. Deterministic lattice A* search over (x, y, theta) in SE(2) with swept collision verification.
 *
 * Every candidate path is validated with `verifyPathSwept` so poses can never tunnel through a wall.
 */
export function planCollisionFreePath({
  caseDims,
  w1,
  w2,
  doorWidthIn,
  tolerances,
  layout = DEFAULT_LAYOUT_CONSTANTS,
  disableSearch = false,
  disableAStar = false,
}) {
  const tol = tolerances?.sideClearanceIn ?? 0.5;
  const legLen = layout.legLengthIn ?? DEFAULT_LAYOUT_CONSTANTS.legLengthIn;
  const doorOffset = layout.doorOffsetFromCornerIn ?? DEFAULT_LAYOUT_CONSTANTS.doorOffsetFromCornerIn;
  const wallT = layout.wallThicknessIn ?? DEFAULT_LAYOUT_CONSTANTS.wallThicknessIn;

  const obstacles = buildCorridorObstacles({
    w1,
    w2,
    doorWidthIn,
    legLengthIn: legLen,
    doorOffsetIn: doorOffset,
    wallThicknessIn: wallT,
  });

  const L = caseDims.lengthIn;
  const W = caseDims.widthIn;
  const a = Math.max(L, W);
  const b = Math.min(L, W);

  // Start & goal centers safely inside Leg 1 and Leg 2
  const startX = Math.min(-doorOffset - wallT - a / 2 - 8, -legLen + a / 2 + 6);
  const goalY = Math.min(-a / 2 - 14, -legLen + a / 2 + 6);

  // Strategy 1: Pure translation without rotation (theta = 0 or theta = pi/2)
  for (const fixedTheta of [0, Math.PI / 2]) {
    const xSpan = fixedTheta === 0 ? L : W;
    const ySpan = fixedTheta === 0 ? W : L;
    if (ySpan + 2 * tol <= w1 && xSpan + 2 * tol <= w2 && (doorWidthIn == null || ySpan + 2 * tol <= doorWidthIn)) {
      const midX = w2 / 2;
      const midY = w1 / 2;
      const p0 = { x: Math.max(-legLen + xSpan / 2 + 2, startX), y: midY, theta: fixedTheta };
      const p1 = { x: midX, y: midY, theta: fixedTheta };
      const p2 = { x: midX, y: Math.max(-legLen + ySpan / 2 + 2, goalY), theta: fixedTheta };
      // Split long pure-translation legs into <= 8" spans so adaptive conservative check can tighten cleanly
      const poses = [p0];
      for (const [aPose, bPose] of [[p0, p1], [p1, p2]]) {
        const segLen = Math.hypot(bPose.x - aPose.x, bPose.y - aPose.y);
        const chunks = Math.max(1, Math.ceil(segLen / 8));
        for (let c = 1; c <= chunks; c++) {
          const t = c / chunks;
          poses.push({
            x: aPose.x + (bPose.x - aPose.x) * t,
            y: aPose.y + (bPose.y - aPose.y) * t,
            theta: fixedTheta,
          });
        }
      }
      const swept = verifyPathSwept(poses, caseDims, obstacles, tol);
      if (swept.ok) {
        return { found: true, strategy: "pure-translation", poses, swept, obstacles };
      }
    }
  }

  if (disableSearch) {
    return {
      found: false,
      strategy: "disabled-for-test",
      poses: [],
      swept: null,
      obstacles,
    };
  }

  // Strategy 2: Analytical optimal-clearance L-turn corner trajectory (exact midpoint
  // of the feasible corridor slack at each angle phi in [0, 90 deg]), verified by
  // the independent swept-collision checker against all walls and doorway jambs.
  const startTheta = L >= W ? 0 : Math.PI / 2;
  const goalTheta = startTheta - Math.PI / 2;
  const sx = Math.max(-legLen + a / 2 + 4, Math.min(-doorOffset - wallT - a / 2 - 4, -55));
  const sy = w1 / 2;
  const gx = w2 / 2;
  const gy = Math.max(-legLen + a / 2 + 4, -55);

  const buildAnalyticalTurnPoses = () => {
    const poses = [{ x: sx, y: sy, theta: startTheta }];
    // Compute midpoint of feasible slack at phi in (0, pi/2)
    const pivotPoints = [];
    for (let deg = 2; deg <= 88; deg += 2) {
      const phi = (deg * Math.PI) / 180;
      const sp = Math.sin(phi);
      const cp = Math.cos(phi);
      const xcMax = w2 - tol - (a / 2) * cp - (b / 2) * sp;
      const ycMax = w1 - tol - (a / 2) * sp - (b / 2) * cp;
      const slack = xcMax * sp + ycMax * cp - (b / 2 + tol);
      if (slack < 0) return null;
      const delta = slack / (2 * (sp + cp));
      const xc = xcMax - delta;
      const yc = ycMax - delta;
      const th = startTheta - phi;
      pivotPoints.push({ x: xc, y: yc, theta: th });
    }
    // Entry point at theta = startTheta aligned with start of rotation
    const firstP = pivotPoints[0];
    poses.push({ x: Math.min(firstP.x, sx + 12), y: sy, theta: startTheta });
    poses.push({ x: firstP.x, y: sy, theta: startTheta });
    for (const p of pivotPoints) poses.push(p);
    const lastP = pivotPoints[pivotPoints.length - 1];
    poses.push({ x: gx, y: lastP.y, theta: goalTheta });
    poses.push({ x: gx, y: gy, theta: goalTheta });
    return poses;
  };

  const analyticalPoses = buildAnalyticalTurnPoses();
  if (analyticalPoses) {
    const sweptA = verifyPathSwept(analyticalPoses, caseDims, obstacles, tol);
    if (sweptA.ok) {
      return {
        found: true,
        strategy: "analytical-corner-pivot",
        poses: analyticalPoses,
        swept: sweptA,
        obstacles,
      };
    }
  }

  if (disableAStar) {
    return {
      found: false,
      strategy: "astar-skipped-for-bracket",
      poses: [],
      swept: null,
      obstacles,
    };
  }

  // Strategy 3: Deterministic A* over SE(2) lattice (x, y, theta)
  const stepXY = 1.0; // inches
  const stepAngDeg = 3; // degrees
  const stepAng = (stepAngDeg * Math.PI) / 180;
  const minX = -legLen + 4;
  const maxX = w2;
  const minY = -legLen + 4;
  const maxY = w1;

  // Quick validity check for start, goal, and strict leg-clearance slack > 0 (since
  // conservative swept verification needs clearance >= tol + eps with eps > 0 on every move).
  const startPose = { x: sx, y: sy, theta: startTheta };
  const goalPose = { x: gx, y: gy, theta: goalTheta };
  if (w1 <= b + 2 * tol + 1e-6 || w2 <= b + 2 * tol + 1e-6) {
    return {
      found: false,
      strategy: "insufficient-corridor-margin",
      poses: [],
      swept: {
        ok: false,
        marginUnestablished: true,
        reason: `Corridor leg width leaves zero continuous margin above ${tol}" tolerance.`,
      },
      obstacles,
    };
  }
  if (
    poseClearance(startPose, caseDims, obstacles).clearanceIn < tol - 1e-6 ||
    poseClearance(goalPose, caseDims, obstacles).clearanceIn < tol - 1e-6
  ) {
    return { found: false, strategy: "se2-astar-start-goal-blocked", poses: [], swept: null, obstacles };
  }

  const snapKey = (x, y, th) => {
    const ix = Math.round(x / stepXY);
    const iy = Math.round(y / stepXY);
    let deg = Math.round((th * 180) / Math.PI / stepAngDeg) * stepAngDeg;
    deg = ((deg % 360) + 360) % 360;
    return `${ix},${iy},${deg}`;
  };

  // Simple binary min-heap for deterministic fast A*
  const heap = [];
  const push = (item) => {
    heap.push(item);
    let idx = heap.length - 1;
    while (idx > 0) {
      const p = (idx - 1) >> 1;
      if (heap[p].f <= heap[idx].f) break;
      [heap[p], heap[idx]] = [heap[idx], heap[p]];
      idx = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length > 0) {
      heap[0] = last;
      let idx = 0;
      for (;;) {
        const l = 2 * idx + 1;
        const r = l + 1;
        let sm = idx;
        if (l < heap.length && heap[l].f < heap[sm].f) sm = l;
        if (r < heap.length && heap[r].f < heap[sm].f) sm = r;
        if (sm === idx) break;
        [heap[idx], heap[sm]] = [heap[sm], heap[idx]];
        idx = sm;
      }
    }
    return top;
  };

  const heuristic = (x, y, th) => {
    let dt = Math.abs(th - goalTheta);
    if (dt > Math.PI) dt = 2 * Math.PI - dt;
    return Math.hypot(x - gx, y - gy) + dt * 10;
  };

  const gScore = new Map();
  const parent = new Map();
  const nodePose = new Map();
  const startKey = snapKey(sx, sy, startTheta);
  gScore.set(startKey, 0);
  nodePose.set(startKey, startPose);
  push({ key: startKey, f: heuristic(sx, sy, startTheta) });

  const moves = [
    [stepXY, 0, 0],
    [-stepXY, 0, 0],
    [0, stepXY, 0],
    [0, -stepXY, 0],
    [0, 0, stepAng],
    [0, 0, -stepAng],
    [stepXY, 0, -stepAng],
    [stepXY, -stepXY, -stepAng],
    [0, -stepXY, -stepAng],
    [stepXY, stepXY, -stepAng],
    [-stepXY, stepXY, -stepAng],
    [stepXY, -stepXY, 0],
  ];

  const MAX_EXPANSIONS = 14000;
  let expansions = 0;
  let goalReachedKey = null;

  while (heap.length > 0 && expansions < MAX_EXPANSIONS) {
    const cur = pop();
    const curP = nodePose.get(cur.key);
    const curG = gScore.get(cur.key);
    expansions++;

    let dGoalAng = Math.abs(curP.theta - goalTheta);
    if (dGoalAng > Math.PI) dGoalAng = 2 * Math.PI - dGoalAng;
    if (Math.hypot(curP.x - gx, curP.y - gy) <= stepXY * 1.5 && dGoalAng <= stepAng * 1.1) {
      if (verifyTransitionSwept(curP, goalPose, caseDims, obstacles, tol).ok) {
        goalReachedKey = "__goal__";
        parent.set(goalReachedKey, cur.key);
        nodePose.set(goalReachedKey, goalPose);
        break;
      }
    }

    for (const [dx, dy, dth] of moves) {
      const nx = curP.x + dx;
      const ny = curP.y + dy;
      const ntheta = curP.theta + dth;
      if (nx < minX || nx > maxX || ny < minY || ny > maxY) continue;
      const nk = snapKey(nx, ny, ntheta);
      const stepCost = Math.hypot(dx, dy) + Math.abs(dth) * 8;
      const tentativeG = curG + stepCost;
      if (tentativeG >= (gScore.get(nk) ?? Infinity)) continue;

      const np = { x: nx, y: ny, theta: ntheta };
      if (poseClearance(np, caseDims, obstacles).clearanceIn < tol - 1e-6) continue;
      if (!verifyTransitionSwept(curP, np, caseDims, obstacles, tol).ok) continue;

      gScore.set(nk, tentativeG);
      parent.set(nk, cur.key);
      nodePose.set(nk, np);
      push({ key: nk, f: tentativeG + heuristic(nx, ny, ntheta) });
    }
  }

  if (!goalReachedKey) {
    return {
      found: false,
      strategy: expansions >= MAX_EXPANSIONS ? "se2-astar-budget-exhausted" : "se2-astar-no-path",
      expansions,
      poses: [],
      swept: null,
      obstacles,
    };
  }

  // Reconstruct and greedily shortcut polyline while preserving swept verification
  const rawPoses = [];
  let k = goalReachedKey;
  while (k) {
    rawPoses.push(nodePose.get(k));
    k = parent.get(k);
  }
  rawPoses.reverse();

  const smoothed = [rawPoses[0]];
  let i = 0;
  while (i < rawPoses.length - 1) {
    let j = rawPoses.length - 1;
    while (j > i + 1) {
      if (verifyTransitionSwept(rawPoses[i], rawPoses[j], caseDims, obstacles, tol).ok) {
        break;
      }
      j--;
    }
    smoothed.push(rawPoses[j]);
    i = j;
  }

  const swept = verifyPathSwept(smoothed, caseDims, obstacles, tol);
  if (!swept.ok) {
    return { found: false, strategy: "swept-check-failed", poses: [], swept, obstacles };
  }

  return {
    found: true,
    strategy: "se2-astar-smoothed",
    expansions,
    poses: smoothed,
    swept,
    obstacles,
  };
}

/**
 * Complete evaluation of the bounded route problem:
 *  - Separate result for the documented doorway
 *  - Separate result for the complete modeled turn
 *  - Controlling-dimension sensitivity analysis ("show me what to measure")
 *  - Explicit stated assumptions
 */
export function evaluateRoute(scenario, options = {}) {
  const {
    caseSpec,
    orientation = "flat-casters", // "flat-casters" | "upright-edge"
    doorway = {},
    corridor = {},
    tolerances = { sideClearanceIn: 0.5, topClearanceIn: 0.5 },
    peerStatus = { supplierConsented: true, venueConsented: true },
  } = scenario;

  const sideTol = tolerances.sideClearanceIn ?? 0.5;
  const topTol = tolerances.topClearanceIn ?? 0.5;

  // Derive (L, W, H) in the chosen upright floor orientation
  const missingCaseDims = [];
  const validDim = (v) => typeof v === "number" && Number.isFinite(v) && v > 0;
  if (!caseSpec) {
    missingCaseDims.push("case exterior dimensions");
  } else {
    if (!validDim(caseSpec.lengthIn)) missingCaseDims.push("case length");
    if (!validDim(caseSpec.widthIn)) missingCaseDims.push("case width");
    if (!validDim(caseSpec.heightIn)) missingCaseDims.push("case height");
  }

  let caseDims = null;
  if (missingCaseDims.length === 0) {
    if (orientation === "upright-edge") {
      // Standing upright on edge: longest side along floor, medium side vertical H, shortest side width
      const sorted = [caseSpec.lengthIn, caseSpec.widthIn, caseSpec.heightIn].sort((x, y) => y - x);
      caseDims = {
        lengthIn: sorted[0],
        widthIn: sorted[2],
        heightIn: sorted[1],
        orientationLabel: `Upright on edge (${sorted[0]}"L × ${sorted[2]}"W footprint, ${sorted[1]}"H)`,
      };
    } else {
      caseDims = {
        lengthIn: caseSpec.lengthIn,
        widthIn: caseSpec.widthIn,
        heightIn: caseSpec.heightIn,
        orientationLabel: `Base-down / casters-down (${caseSpec.lengthIn}"L × ${caseSpec.widthIn}"W footprint, ${caseSpec.heightIn}"H)`,
      };
    }
  }

  const assumptions = {
    rigidBody: "One upright rigid rectangular case (no tilting, tipping, lifting, or wall compression).",
    floor: "Level continuous floor, planar SE(2) motion (x, y, yaw θ).",
    units: "US inches (1 ft = 12 in).",
    orientation: caseDims ? caseDims.orientationLabel : `Incomplete case dimensions (missing: ${missingCaseDims.join(", ")})`,
    tolerances: `Minimum ${sideTol}" horizontal clearance per wall/jamb side; ${topTol}" overhead clearance.`,
    antiTunneling: `Adaptive conservative swept verification: sub-intervals refined until endpoint clearance >= tol + 0.5*(dTrans + r*|dTheta|) (max adaptive depth ${DEFAULT_LAYOUT_CONSTANTS.maxAdaptiveDepth}).`,
    cornerLock: "Corner-lock necessary minimum assumes a sharp 90° inner corner (0\" fillet) with uniform wall tolerance.",
  };

  // Peer consent gate: a peer denial leaves dependent checks UNRESOLVED
  if (!peerStatus.supplierConsented || !peerStatus.venueConsented) {
    const denied = [];
    if (!peerStatus.supplierConsented) denied.push("Case Supplier adapter");
    if (!peerStatus.venueConsented) denied.push("Receiving Venue adapter");
    const reason = `Visitor declined or has not yet consented to contact: ${denied.join(" and ")}. Dependent checks remain unresolved without fabricated facts.`;
    return {
      assumptions,
      caseDims,
      doorwayResult: {
        outcome: OUTCOME.UNRESOLVED,
        sentence: OUTCOME_SENTENCES[OUTCOME.UNRESOLVED],
        reason,
      },
      turnResult: {
        outcome: OUTCOME.UNRESOLVED,
        sentence: OUTCOME_SENTENCES[OUTCOME.UNRESOLVED],
        reason,
      },
      measurementGuidance: null,
      path: null,
    };
  }

  // 1. Separate Doorway Check
  const doorwayResult = evaluateDoorwayCheck({ caseDims, doorway, tolerances });

  // 2. Complete Modeled Turn Check
  const missingTurn = [];
  if (!caseDims) missingTurn.push({ key: "case", label: missingCaseDims.join(", ") || "Case exterior dimensions" });
  if (doorway.widthIn == null) missingTurn.push({ key: "doorWidthIn", label: "Doorway clear width" });
  if (doorway.heightIn == null) missingTurn.push({ key: "doorHeightIn", label: "Doorway clear height" });
  if (corridor.approachWidthIn == null) missingTurn.push({ key: "approachWidthIn", label: "Service / approach corridor width (W1)" });
  if (corridor.afterWidthIn == null) missingTurn.push({ key: "afterWidthIn", label: "Post-doorway / turning corridor width (W2)" });

  // Even when a corridor width is missing, check if known doorway/single corridor already proves obstruction!
  const w1 = corridor.approachWidthIn;
  const w2 = corridor.afterWidthIn;
  const a = caseDims ? Math.max(caseDims.lengthIn, caseDims.widthIn) : null;
  const b = caseDims ? Math.min(caseDims.lengthIn, caseDims.widthIn) : null;

  let turnResult = null;
  let pathResult = null;

  if (doorwayResult.outcome === OUTCOME.OBSTRUCTION_PROVED) {
    turnResult = {
      outcome: OUTCOME.OBSTRUCTION_PROVED,
      sentence: OUTCOME_SENTENCES[OUTCOME.OBSTRUCTION_PROVED],
      reason: `Complete route blocked at documented doorway: ${doorwayResult.reason}`,
      blockingStage: "doorway",
    };
  } else if (caseDims && corridor.ceilingHeightIn != null && caseDims.heightIn + topTol > corridor.ceilingHeightIn) {
    const shortfall = caseDims.heightIn + topTol - corridor.ceilingHeightIn;
    turnResult = {
      outcome: OUTCOME.OBSTRUCTION_PROVED,
      sentence: OUTCOME_SENTENCES[OUTCOME.OBSTRUCTION_PROVED],
      reason: `Proved ceiling height obstruction: case height (${formatInches(caseDims.heightIn)}) + ${topTol}" tolerance exceeds corridor ceiling (${formatInches(corridor.ceilingHeightIn)}) by ${shortfall.toFixed(2)}".`,
      blockingStage: "ceiling",
    };
  } else if (caseDims && w1 != null && b + 2 * sideTol > w1) {
    const shortfall = b + 2 * sideTol - w1;
    turnResult = {
      outcome: OUTCOME.OBSTRUCTION_PROVED,
      sentence: OUTCOME_SENTENCES[OUTCOME.OBSTRUCTION_PROVED],
      reason: `Proved approach-corridor obstruction: narrowest upright case width (${formatInches(b)}) + 2×${sideTol}" tolerance = ${formatInches(b + 2 * sideTol)} exceeds approach corridor width W1 (${formatInches(w1)}) by ${shortfall.toFixed(2)}".`,
      blockingStage: "approach-corridor",
    };
  } else if (caseDims && w2 != null && b + 2 * sideTol > w2) {
    const shortfall = b + 2 * sideTol - w2;
    turnResult = {
      outcome: OUTCOME.OBSTRUCTION_PROVED,
      sentence: OUTCOME_SENTENCES[OUTCOME.OBSTRUCTION_PROVED],
      reason: `Proved exit-corridor obstruction: narrowest upright case width (${formatInches(b)}) + 2×${sideTol}" tolerance = ${formatInches(b + 2 * sideTol)} exceeds turning corridor width W2 (${formatInches(w2)}) by ${shortfall.toFixed(2)}".`,
      blockingStage: "after-corridor",
    };
  } else if (missingTurn.length > 0) {
    turnResult = {
      outcome: OUTCOME.UNRESOLVED,
      sentence: OUTCOME_SENTENCES[OUTCOME.UNRESOLVED],
      reason: `Missing required route measurement(s): ${missingTurn.map((m) => m.label).join("; ")}.`,
      missingFields: missingTurn,
    };
  } else {
    // All required dimensions are known: run independent analytical L-turn check + SE(2) planner
    const canTranslateWithoutTurn =
      (b + 2 * sideTol <= w1 && a + 2 * sideTol <= w2 && (doorway.widthIn == null || b + 2 * sideTol <= doorway.widthIn)) ||
      (a + 2 * sideTol <= w1 && b + 2 * sideTol <= w2 && (doorway.widthIn == null || a + 2 * sideTol <= doorway.widthIn));

    const lBound = exactLTurnMaxLength(w1, w2, b, sideTol);
    const analyticalTurnBlocked = !canTranslateWithoutTurn && a > lBound.maxLengthIn + 1e-4;

    if (analyticalTurnBlocked) {
      const shortfall = a - lBound.maxLengthIn;
      turnResult = {
        outcome: OUTCOME.OBSTRUCTION_PROVED,
        sentence: OUTCOME_SENTENCES[OUTCOME.OBSTRUCTION_PROVED],
        reason: `Proved 90° corner lock: rotating case (${formatInches(a)} × ${formatInches(b)}) with ${sideTol}" wall clearance through W1=${formatInches(w1)} → W2=${formatInches(w2)} permits max length ${formatInches(lBound.maxLengthIn)} at pinch angle ${lBound.criticalAngleDeg.toFixed(1)}° (shortfall ${shortfall.toFixed(2)}"). Straight non-rotating translation also fails (${formatInches(a + 2 * sideTol)} > ${formatInches(Math.max(w1, w2))}).`,
        blockingStage: "l-turn",
        criticalAngleDeg: lBound.criticalAngleDeg,
        maxPermittedLengthIn: lBound.maxLengthIn,
        shortfallIn: shortfall,
      };
    } else {
      pathResult = planCollisionFreePath({
        caseDims,
        w1,
        w2,
        doorWidthIn: doorway.widthIn,
        tolerances,
        disableSearch: options.disableSearch,
      });

      if (pathResult.found) {
        const lb = pathResult.swept.minContinuousLowerBoundIn;
        const eps = pathResult.swept.maxIntervalErrorBoundIn;
        turnResult = {
          outcome: OUTCOME.DEMONSTRATED,
          sentence: OUTCOME_SENTENCES[OUTCOME.DEMONSTRATED],
          reason: `Collision-free ${pathResult.strategy} path verified across ${pathResult.poses.length} poses (${pathResult.swept.totalSubSteps} swept checks, ${pathResult.swept.totalAdaptiveSplits} adaptive splits; conservative continuous clearance lower bound ${lb.toFixed(3)}" >= ${sideTol}" with max interval bound ${eps.toFixed(4)}").`,
          minClearanceIn: pathResult.swept.minClearanceIn,
          minContinuousLowerBoundIn: lb,
          maxIntervalErrorBoundIn: eps,
          nearBoundary: lb - sideTol <= 1.0,
        };
      } else {
        // Motion search failed or continuous margin unestablished without independent blockage proof => UNRESOLVED!
        const reason = pathResult.swept?.marginUnestablished
          ? `Required continuous clearance margin (${sideTol}") could not be conservatively established across the transition (${pathResult.swept.reason}); result remains unresolved.`
          : `Bounded motion search (${pathResult.strategy}) did not find a collision-free path, and independent analytical geometry did not prove impossibility; result remains unresolved.`;
        turnResult = {
          outcome: OUTCOME.UNRESOLVED,
          sentence: OUTCOME_SENTENCES[OUTCOME.UNRESOLVED],
          reason,
          searchFailedWithoutProof: !pathResult.swept?.marginUnestablished,
          marginUnestablished: !!pathResult.swept?.marginUnestablished,
        };
      }
    }
  }

  // 3. "Show me what to measure" sensitivity & physical endpoints
  const measurementGuidance = computeMeasurementGuidance({
    caseDims,
    doorway,
    corridor,
    tolerances,
    turnResult,
    missingTurn,
    options,
  });

  // 4. Independent solver-derived Required Clearance overlay (persists even after W2/W1 is observed,
  // keeping "Required clearance" visually and semantically separate from any "Observed wall").
  let requiredSpanOverlay = null;
  if (
    peerStatus.supplierConsented &&
    peerStatus.venueConsented &&
    caseDims &&
    doorwayResult.outcome !== OUTCOME.OBSTRUCTION_PROVED &&
    doorway.widthIn != null &&
    (w1 != null || w2 != null) &&
    (w1 == null || b + 2 * sideTol <= w1)
  ) {
    const reqField = w1 != null ? "afterWidthIn" : "approachWidthIn";
    const fixedW = reqField === "afterWidthIn" ? w1 : w2;
    const reqBounds = solveCorridorWidthBounds({
      targetField: reqField,
      fixedWidthIn: fixedW,
      caseDims,
      doorway,
      tolerances,
      options,
    });
    const reqVal = reqBounds.sufficientVerifiedIn ?? reqBounds.necessaryMinIn;
    if (reqVal != null) {
      requiredSpanOverlay =
        reqField === "afterWidthIn"
          ? {
              primaryField: "afterWidthIn",
              axisShort: "W2",
              thresholdIn: reqBounds.sufficientVerifiedIn,
              necessaryMinIn: reqBounds.necessaryMinIn,
              a: { x: 0, y: -22, z: 0 },
              b: { x: reqVal, y: -22, z: 0 },
              label:
                reqBounds.sufficientVerifiedIn != null
                  ? `Required clearance >= ${formatInches(reqBounds.sufficientVerifiedIn)}`
                  : `Required clearance (min >= ${formatInches(reqBounds.necessaryMinIn)}, unverified)`,
            }
          : {
              primaryField: "approachWidthIn",
              axisShort: "W1",
              thresholdIn: reqBounds.sufficientVerifiedIn,
              necessaryMinIn: reqBounds.necessaryMinIn,
              a: { x: -DEFAULT_LAYOUT_CONSTANTS.doorOffsetFromCornerIn - DEFAULT_LAYOUT_CONSTANTS.wallThicknessIn - 20, y: 0, z: 0 },
              b: { x: -DEFAULT_LAYOUT_CONSTANTS.doorOffsetFromCornerIn - DEFAULT_LAYOUT_CONSTANTS.wallThicknessIn - 20, y: reqVal, z: 0 },
              label:
                reqBounds.sufficientVerifiedIn != null
                  ? `Required clearance >= ${formatInches(reqBounds.sufficientVerifiedIn)}`
                  : `Required clearance (min >= ${formatInches(reqBounds.necessaryMinIn)}, unverified)`,
            };
    }
  }

  return {
    assumptions,
    caseDims,
    missingCaseDims,
    doorwayResult,
    turnResult,
    measurementGuidance,
    requiredSpanOverlay,
    path: pathResult?.found ? pathResult : null,
  };
}

const _corridorBoundsCache = new Map();

function solveCorridorWidthBounds({
  targetField,
  fixedWidthIn,
  caseDims,
  doorway,
  tolerances,
  options,
}) {
  const sideTol = tolerances?.sideClearanceIn ?? 0.5;
  const a = Math.max(caseDims.lengthIn, caseDims.widthIn);
  const b = Math.min(caseDims.lengthIn, caseDims.widthIn);
  const cacheKey = [
    a,
    b,
    doorway?.widthIn ?? "null",
    targetField,
    fixedWidthIn,
    sideTol,
    options?.disableSearch ? 1 : 0,
    options?.maxSearchWidthIn ?? "auto",
  ].join("|");
  if (_corridorBoundsCache.has(cacheKey)) {
    return _corridorBoundsCache.get(cacheKey);
  }
  const floor01 = (v) => Math.floor(v * 100 + 1e-9) / 100;
  const ceil01 = (v) => Math.ceil(v * 100 - 1e-9) / 100;
  const searchBudgetMaxIn = options?.maxSearchWidthIn ?? Math.max(a + 2 * sideTol + 24, 180);

  const canPassAnalyticalAt = (w) => {
    const cW1 = targetField === "approachWidthIn" ? w : fixedWidthIn;
    const cW2 = targetField === "afterWidthIn" ? w : fixedWidthIn;
    if (b + 2 * sideTol > cW1 || b + 2 * sideTol > cW2) return false;
    const canTrans =
      (b + 2 * sideTol <= cW1 &&
        a + 2 * sideTol <= cW2 &&
        (doorway.widthIn == null || b + 2 * sideTol <= doorway.widthIn)) ||
      (a + 2 * sideTol <= cW1 &&
        b + 2 * sideTol <= cW2 &&
        (doorway.widthIn == null || a + 2 * sideTol <= doorway.widthIn));
    if (canTrans) return true;
    const bound = exactLTurnMaxLength(cW1, cW2, b, sideTol);
    return a <= bound.maxLengthIn + 1e-4;
  };

  const verifyWidth = (w, fastBracketOnly = false) => {
    const cW1 = targetField === "approachWidthIn" ? w : fixedWidthIn;
    const cW2 = targetField === "afterWidthIn" ? w : fixedWidthIn;
    if (b + 2 * sideTol > cW1 || b + 2 * sideTol > cW2) return false;
    if (doorway.widthIn != null && b + 2 * sideTol > doorway.widthIn) return false;
    if (!canPassAnalyticalAt(w)) return false;
    const res = planCollisionFreePath({
      caseDims,
      w1: cW1,
      w2: cW2,
      doorWidthIn: doorway.widthIn,
      tolerances,
      disableSearch: options?.disableSearch,
      disableAStar: fastBracketOnly,
    });
    return !!res.found;
  };

  // 1. Mathematically necessary lower bound
  const loInit = b + 2 * sideTol;
  let analyticalUpper = null;
  for (const probe of [loInit, a + 2 * sideTol, searchBudgetMaxIn, 300, 600]) {
    if (probe >= loInit && canPassAnalyticalAt(probe)) {
      analyticalUpper = probe;
      break;
    }
  }
  let necessaryMinIn = null;
  if (analyticalUpper != null) {
    let loN = loInit;
    let hiN = analyticalUpper;
    for (let k = 0; k < 26; k++) {
      const mid = (loN + hiN) / 2;
      if (canPassAnalyticalAt(mid)) hiN = mid;
      else loN = mid;
    }
    necessaryMinIn = floor01(loN);
  }

  // 2. Bracket a genuine planner witness, tighten via binary search, then re-verify displayed value
  const startLo = Math.max(necessaryMinIn ?? loInit, loInit);
  const rawProbes = [
    startLo,
    ceil01(startLo),
    ceil01(startLo + 0.05),
    ceil01(startLo + 0.25),
    ceil01(startLo + 1),
    ceil01(startLo + 4),
    ceil01(startLo + 12),
    ceil01(a + 2 * sideTol + 2),
    84,
    120,
    searchBudgetMaxIn,
  ]
    .map((p) => Math.min(searchBudgetMaxIn, Math.max(startLo, p)))
    .filter((v, idx, arr) => arr.indexOf(v) === idx)
    .sort((x, y) => x - y);

  let initialWitness = null;
  let lastFailed = startLo;
  for (const probe of rawProbes) {
    if (verifyWidth(probe, true)) {
      initialWitness = probe;
      break;
    }
    lastFailed = probe;
  }
  // Fallback once to full planner at max budget if fast analytical/translation probes found nothing
  if (initialWitness == null && rawProbes.length > 0 && verifyWidth(rawProbes[rawProbes.length - 1], false)) {
    initialWitness = rawProbes[rawProbes.length - 1];
  }

  if (initialWitness == null) {
    const out = {
      necessaryMinIn,
      sufficientVerifiedIn: null,
      searchBudgetMaxIn,
      searchExhausted: true,
    };
    if (_corridorBoundsCache.size > 200) _corridorBoundsCache.clear();
    _corridorBoundsCache.set(cacheKey, out);
    return out;
  }

  const useFastBinary = verifyWidth(initialWitness, true);
  // Quantized binary search on exact 0.01" increments (matching displayed precision)
  let loCents = Math.floor(lastFailed * 100);
  let hiCents = Math.ceil(initialWitness * 100);
  let bestCents = verifyWidth(hiCents / 100, useFastBinary) ? hiCents : null;
  let steps = 0;
  while (loCents + 1 < hiCents && steps < 14) {
    steps++;
    const midCents = Math.floor((loCents + hiCents) / 2);
    if (midCents <= loCents || midCents >= hiCents) break;
    if (verifyWidth(midCents / 100, useFastBinary)) {
      hiCents = midCents;
      bestCents = midCents;
    } else {
      loCents = midCents;
    }
  }

  const candidate = bestCents != null ? bestCents / 100 : ceil01(initialWitness);
  const reverifyCandidates = [
    candidate,
    ceil01(candidate + 0.01),
    ceil01(candidate + 0.02),
    ceil01(candidate + 0.05),
    ceil01(candidate + 0.1),
    ceil01(candidate + 0.25),
    ceil01(initialWitness),
  ].filter((w, idx, arr) => w <= searchBudgetMaxIn && arr.indexOf(w) === idx);

  let sufficientVerifiedIn = null;
  if (useFastBinary) {
    for (const w of reverifyCandidates) {
      if (verifyWidth(w, true) && verifyWidth(w, false)) {
        sufficientVerifiedIn = w;
        break;
      }
    }
  }
  if (sufficientVerifiedIn == null) {
    for (const w of reverifyCandidates) {
      // Re-verify using exact full planner (matching evaluateRoute) on final displayed value
      if (verifyWidth(w, false)) {
        sufficientVerifiedIn = w;
        break;
      }
    }
  }

  const out = {
    necessaryMinIn,
    sufficientVerifiedIn,
    searchBudgetMaxIn,
    searchExhausted: sufficientVerifiedIn == null,
  };
  if (_corridorBoundsCache.size > 200) _corridorBoundsCache.clear();
  _corridorBoundsCache.set(cacheKey, out);
  return out;
}

function formatCorridorGuidanceCopy({
  axisShort,
  fixedAxisShort,
  fixedWidthIn,
  sideTol,
  necessaryMinIn,
  sufficientVerifiedIn,
  searchBudgetMaxIn,
}) {
  if (sufficientVerifiedIn != null) {
    const dispSuff = formatInches(sufficientVerifiedIn);
    const dispNec = formatInches(necessaryMinIn);
    let note = "";
    if (necessaryMinIn != null) {
      if (dispNec === dispSuff) {
        note = ` Both the analytical necessary minimum and the planner-verified sufficient width display ${dispSuff}.`;
      } else {
        note = ` Analytical necessary minimum: ${dispNec} (widths strictly below this are proved obstructed); planner-verified sufficient width: ${dispSuff} (re-verified at this exact displayed value with conservative continuous margin).`;
      }
    }
    return {
      headline: `One remaining dimension controls the result: ${axisShort} — planner-verified sufficient >= ${dispSuff} (analytical necessary min >= ${dispNec}) given ${fixedAxisShort}=${formatInches(fixedWidthIn)} and ${sideTol}" tolerance.`,
      note,
    };
  }

  const necPart =
    necessaryMinIn != null
      ? `analytical necessary lower bound >= ${formatInches(necessaryMinIn)}, `
      : "";
  return {
    headline: `Missing ${axisShort}: no planner-verified sufficient width was found within the ${formatInches(searchBudgetMaxIn)} search budget (${necPart}given ${fixedAxisShort}=${formatInches(fixedWidthIn)} and ${sideTol}" tolerance).`,
    note: ` Planner search could not establish a continuous-margin path (${sideTol}" clearance + conservative interval bound) for any ${axisShort} up to ${formatInches(searchBudgetMaxIn)} — for example when ${fixedAxisShort}=${formatInches(fixedWidthIn)} equals or hugs case width + 2×${sideTol}" tolerance leaving zero extra continuous margin, or the bounded planner search was exhausted. Analytical necessary minimum (${formatInches(necessaryMinIn)}) is shown separately and is NOT sufficient by itself.`,
  };
}

/**
 * Determine which missing measurement(s) control the outcome and return exact
 * physical endpoint coordinates on the floorplan for highlighting.
 *
 * Explicitly distinguishes:
 *   - necessaryMinIn: mathematically necessary lower bound from corner-lock / straight-leg
 *     inequalities (rounded down; any strictly smaller value is OBSTRUCTION_PROVED under stated assumptions).
 *   - sufficientVerifiedIn: sufficient width directly verified and re-verified at the exact
 *     displayed precision by the planner + adaptive conservative continuous swept check
 *     (null when no verified path exists within the search budget).
 */
export function computeMeasurementGuidance({ caseDims, doorway, corridor, tolerances, turnResult, missingTurn, options }) {
  const sideTol = tolerances?.sideClearanceIn ?? 0.5;
  const topTol = tolerances?.topClearanceIn ?? 0.5;
  if (!caseDims || !missingTurn || missingTurn.length === 0) {
    return null;
  }
  if (turnResult.outcome === OUTCOME.OBSTRUCTION_PROVED) {
    return {
      controlsOutcome: false,
      remainingMissingCount: missingTurn.length,
      primaryField: missingTurn[0].key,
      headline: "An already-known constraint proves obstruction; measuring remaining unknowns cannot rescue this configuration.",
      endpoints: null,
    };
  }

  const w1 = corridor.approachWidthIn;
  const w2 = corridor.afterWidthIn;
  const doorOffset = DEFAULT_LAYOUT_CONSTANTS.doorOffsetFromCornerIn;
  const wallT = DEFAULT_LAYOUT_CONSTANTS.wallThicknessIn;

  const singleMissing = missingTurn.length === 1;
  const target = missingTurn[0].key;

  if (target === "afterWidthIn" || target === "approachWidthIn") {
    const isW2 = target === "afterWidthIn";
    const axisShort = isW2 ? "W2" : "W1";
    const fixedAxisShort = isW2 ? "W1" : "W2";
    const fixedWidthIn = isW2 ? w1 : w2;
    const primaryLabel = isW2
      ? "Post-doorway / turning corridor width (W2)"
      : "Service / approach corridor width (W1)";

    let necessaryMinIn = null;
    let sufficientVerifiedIn = null;
    let searchBudgetMaxIn = null;
    let searchExhausted = false;

    if (singleMissing && fixedWidthIn != null) {
      const bounds = solveCorridorWidthBounds({
        targetField: target,
        fixedWidthIn,
        caseDims,
        doorway,
        tolerances,
        options,
      });
      necessaryMinIn = bounds.necessaryMinIn;
      sufficientVerifiedIn = bounds.sufficientVerifiedIn;
      searchBudgetMaxIn = bounds.searchBudgetMaxIn;
      searchExhausted = bounds.searchExhausted;
    }

    const thresholdIn = sufficientVerifiedIn;
    const previewSpan = thresholdIn ?? necessaryMinIn ?? 60;
    const controlsOutcome = singleMissing && sufficientVerifiedIn != null;

    let headline;
    let note = "";
    if (singleMissing && fixedWidthIn != null) {
      const copy = formatCorridorGuidanceCopy({
        axisShort,
        fixedAxisShort,
        fixedWidthIn,
        sideTol,
        necessaryMinIn,
        sufficientVerifiedIn,
        searchBudgetMaxIn,
      });
      headline = copy.headline;
      note = copy.note;
    } else {
      headline = `${missingTurn.length} route dimensions are still missing. Start by measuring ${axisShort} (or ${fixedAxisShort}); other unknowns will remain preserved.`;
    }

    const baseWhy = isW2
      ? "Once the case clears the doorway and enters the right-angle corner, its outer swing sweeps toward the opposite wall of Corridor Leg 2. Below the analytical minimum, the rigid rectangle locks at ~45° under sharp-corner, level-floor, tolerance assumptions."
      : "The approach corridor width W1 governs both straight passage before the doorway and how far the tail of the case can swing wide while pivoting around the 90° inner corner.";

    const endpoints = isW2
      ? {
          kind: "horizontal",
          labelA: "Endpoint A (Inner corner wall, x = 0)",
          labelB: "Required clearance target R (solver-derived threshold — NOT an observed wall)",
          a: { x: 0, y: -22, z: 0 },
          b: { x: previewSpan, y: -22, z: 0 },
        }
      : {
          kind: "vertical",
          labelA: "Endpoint A (Service corridor inner wall, y = 0)",
          labelB: "Required clearance target R (solver-derived threshold — NOT an observed wall)",
          a: { x: -doorOffset - wallT - 20, y: 0, z: 0 },
          b: { x: -doorOffset - wallT - 20, y: previewSpan, z: 0 },
        };

    return {
      controlsOutcome,
      remainingMissingCount: missingTurn.length,
      primaryField: target,
      primaryLabel,
      thresholdIn,
      necessaryMinIn,
      sufficientVerifiedIn,
      searchBudgetMaxIn,
      searchExhausted,
      headline,
      whyItMatters: baseWhy + note,
      endpoints,
    };
  }

  const b = Math.min(caseDims.lengthIn, caseDims.widthIn);

  if (target === "doorWidthIn") {
    const thresholdIn = Math.ceil((b + 2 * sideTol) * 10) / 10;
    const previewW1 = w1 ?? 72;
    const y0 = Math.max(0, (previewW1 - thresholdIn) / 2);
    return {
      controlsOutcome: singleMissing,
      remainingMissingCount: missingTurn.length,
      primaryField: "doorWidthIn",
      primaryLabel: "Doorway clear width",
      thresholdIn,
      headline: singleMissing
        ? `One remaining dimension controls the result: Doorway clear width (required >= ${formatInches(thresholdIn)}).`
        : `Doorway clear width is missing (${missingTurn.length} unknowns remain).`,
      whyItMatters:
        "Clear width inside the open doorjambs (excluding hinges, panic bars, or door leaf thickness) must exceed the narrowest upright case face plus 2× side tolerance.",
      endpoints: {
        kind: "vertical",
        labelA: "Endpoint A (Lower doorjamb face)",
        labelB: "Endpoint B (Upper doorjamb face)",
        a: { x: -doorOffset - wallT / 2, y: y0 },
        b: { x: -doorOffset - wallT / 2, y: y0 + thresholdIn },
      },
    };
  }

  if (target === "doorHeightIn") {
    const thresholdIn = Math.ceil((caseDims.heightIn + topTol) * 10) / 10;
    return {
      controlsOutcome: singleMissing,
      remainingMissingCount: missingTurn.length,
      primaryField: "doorHeightIn",
      primaryLabel: "Doorway clear height",
      thresholdIn,
      headline: singleMissing
        ? `One remaining dimension controls the result: Doorway clear height (required >= ${formatInches(thresholdIn)}).`
        : `Doorway clear height is missing (${missingTurn.length} unknowns remain).`,
      whyItMatters:
        "Clear height from finished floor to the lowest doorway header or closer arm must exceed the upright case height plus overhead tolerance.",
      endpoints: {
        kind: "elevation",
        labelA: "Endpoint A (Finished floor threshold, z = 0)",
        labelB: "Endpoint B (Lowest doorway header/closer, z = H_door)",
        a: { x: -doorOffset - wallT / 2, y: (w1 ?? 60) / 2, z: 0 },
        b: { x: -doorOffset - wallT / 2, y: (w1 ?? 60) / 2, z: thresholdIn },
      },
    };
  }

  return null;
}

/**
 * Evaluate a measurement-aware coordinator decision over the stated W2 observation
 * interval `[w2 - uncertaintyIn, w2 + uncertaintyIn]` while preserving nominal
 * midpoint verdicts and replay availability as supporting detail.
 *
 * Scoped strictly to the stated rigid upright case orientation and level-floor model.
 */
export function evaluateMeasurementDecision({ scenario, evaluation, w2Meta = null, options = {} }) {
  const { caseSpec, orientation = "flat-casters", doorway = {}, corridor = {}, tolerances = {}, peerStatus = {} } =
    scenario;
  const w1 = corridor.approachWidthIn;
  const w2 = corridor.afterWidthIn;
  const sideTol = tolerances?.sideClearanceIn ?? 0.5;
  const midpointOutcome = evaluation.turnResult.outcome;
  const reqOv = evaluation.requiredSpanOverlay;
  const g = evaluation.measurementGuidance;
  const reqSuff = reqOv?.thresholdIn ?? g?.thresholdIn ?? null;
  const reqNec = reqOv?.necessaryMinIn ?? g?.necessaryMinIn ?? null;
  const orientationScope = evaluation.assumptions?.orientation || orientation;
  const scopeNote = `Scoped to stated orientation (${orientationScope}), level floor, rigid body, and ${sideTol}" horizontal side tolerance.`;

  // 1. Peer denied or pre-W2 obstruction (doorway / ceiling / W1)
  if (!peerStatus.supplierConsented || !peerStatus.venueConsented) {
    return {
      code: "INSUFFICIENT_INFORMATION",
      pill: "INSUFFICIENT INFO",
      pillClass: "unresolved",
      headline: "Insufficient information",
      explanation: evaluation.turnResult.reason,
      nextAction: "Verify both Cognizant publishers with visitor consent so physical route dimensions are known.",
      midpointOutcome,
      replayAvailable: false,
      uncertaintyKind: "missing",
      uncertaintyLabel: "Not applicable — required peer fact(s) denied or missing.",
      scopeNote,
    };
  }

  if (
    midpointOutcome === OUTCOME.OBSTRUCTION_PROVED &&
    ["doorway", "ceiling", "approach-corridor"].includes(evaluation.turnResult.blockingStage)
  ) {
    return {
      code: "OBSTRUCTION_PRE_W2",
      pill: "OBSTRUCTED",
      pillClass: "blocked",
      headline: "Obstructed before turning corridor W2",
      explanation: evaluation.turnResult.reason,
      nextAction: "Re-orient case (e.g., upright on edge) or use a wider doorway/approach corridor.",
      midpointOutcome,
      replayAvailable: false,
      uncertaintyKind: "not-applicable",
      uncertaintyLabel: "Independent pre-W2 geometric constraint already blocks the route.",
      scopeNote,
    };
  }

  // 2. Missing observation (W2 unknown or W1/case unknown)
  if (w2 == null || w1 == null || !evaluation.caseDims) {
    const reqContext =
      w2 == null && reqSuff != null
        ? ` Required W2 clearance is >= ${formatInches(reqSuff)} (verified sufficient; analytical corner-lock lower bound >= ${formatInches(reqNec)}).`
        : w2 == null && reqNec != null
        ? ` Analytical corner-lock lower bound is >= ${formatInches(reqNec)}, but no sufficient W2 was verified by continuous search.`
        : "";
    return {
      code: "INSUFFICIENT_INFORMATION",
      pill: "INSUFFICIENT INFO",
      pillClass: "unresolved",
      headline: "Insufficient information",
      explanation: `${evaluation.turnResult.reason}${reqContext}`,
      nextAction:
        w2 == null && w1 != null
          ? "Measure directly between the two indicated opposing wall faces (Endpoint A at inner corner x = 0 and the opposite Leg-2 wall face) and enter the reading."
          : "Enter the missing route measurement(s) while preserving other unknowns.",
      midpointOutcome,
      replayAvailable: false,
      uncertaintyKind: "not-observed",
      uncertaintyLabel: "No opposing Leg-2 wall observation entered.",
      scopeNote,
    };
  }

  // 3. Classify uncertainty provenance honestly by source (preserving full precision)
  const u = w2Meta?.uncertaintyIn;
  const srcKind = w2Meta?.sourceKind || "coordinator-manual-in";
  const fmtU = (v) => `${Number(Number(v).toFixed(4))}"`;
  let uncertaintyKind = "unspecified";
  let hasInterval = false;
  let uncertaintyLabel =
    "User manual entry — physical measurement uncertainty is unspecified (bare reading; not calibrated physical accuracy).";

  if (srcKind === "preset-test-geometry") {
    uncertaintyKind = "exact-fixture";
    uncertaintyLabel =
      "Synthetic exact test fixture — nominal model input only (no physical measurement instrument uncertainty modeled).";
  } else if (srcKind === "ar-tabletop-pick" && Number.isFinite(u) && u > 0) {
    hasInterval = true;
    uncertaintyKind = "partial-ar-click";
    uncertaintyLabel = `Partial uncertainty (±${fmtU(u)} from ±1.5 px click allowance only — excludes camera calibration, lens distortion, lighting blur, and real wall plumb error; NOT calibrated physical accuracy).`;
  } else if (srcKind === "tabletop-ruler" && Number.isFinite(u) && u > 0) {
    hasInterval = true;
    uncertaintyKind = "partial-ruler-display";
    uncertaintyLabel = `Partial uncertainty (±${fmtU(u)} from scaled ruler display increment only — excludes tabletop placement/scale drift and real wall variance; NOT calibrated physical accuracy).`;
  } else if (Number.isFinite(u) && u > 0) {
    hasInterval = true;
    uncertaintyKind = "stated-interval";
    uncertaintyLabel = `Stated partial half-interval ±${fmtU(u)} around ${formatBoundInches(w2, "exact")} (not claimed as calibrated site accuracy).`;
  }

  // 4. Interval-aware evaluation at FULL outward precision (never rounds inward; preserves out-of-domain bounds!)
  if (hasInterval) {
    const rawLo = computeOutwardIntervalEndpoint(w2, -u, "down");
    const rawHi = computeOutwardIntervalEndpoint(w2, u, "up");
    const belowMinDomain = rawLo < SUPPORTED_CORRIDOR_DOMAIN.minIn;
    const aboveMaxDomain = rawHi > SUPPORTED_CORRIDOR_DOMAIN.maxIn;
    const outOfDomain = belowMinDomain || aboveMaxDomain;

    const evalLo = Math.min(SUPPORTED_CORRIDOR_DOMAIN.maxIn, Math.max(SUPPORTED_CORRIDOR_DOMAIN.minIn, rawLo));
    const evalHi = Math.max(SUPPORTED_CORRIDOR_DOMAIN.minIn, Math.min(SUPPORTED_CORRIDOR_DOMAIN.maxIn, rawHi));

    const loFmt = formatBoundInches(rawLo, "down");
    const hiFmt = formatBoundInches(rawHi, "up");
    const evalLoFmt = formatBoundInches(evalLo, "down");
    const evalHiFmt = formatBoundInches(evalHi, "up");
    const midFmt = formatBoundInches(w2, "exact");

    const resLo = evaluateRoute({ ...scenario, corridor: { ...corridor, afterWidthIn: evalLo } }, options);
    const resHi = evaluateRoute({ ...scenario, corridor: { ...corridor, afterWidthIn: evalHi } }, options);

    const loOut = resLo.turnResult.outcome;
    const midOut = midpointOutcome;
    const hiOut = resHi.turnResult.outcome;
    const loBlocked = loOut === OUTCOME.OBSTRUCTION_PROVED;
    const hiBlocked =
      hiOut === OUTCOME.OBSTRUCTION_PROVED &&
      ["l-turn", "after-corridor"].includes(resHi.turnResult.blockingStage);

    const intervalMeta = {
      w2Lo: rawLo,
      w2Mid: w2,
      w2Hi: rawHi,
      evalLo,
      evalHi,
      belowMinDomain,
      aboveMaxDomain,
      outOfDomain,
      supportedDomain: SUPPORTED_CORRIDOR_DOMAIN,
      loOutcome: loOut,
      hiOutcome: hiOut,
    };

    // Preserve out-of-domain uncertainty explicitly whenever part of [rawLo, rawHi] falls
    // outside supported input domain [minIn, maxIn]: never falsely claim full-interval fit
    // or full-interval proof across unsupported domain tails.
    if (outOfDomain) {
      const domainSide =
        belowMinDomain && aboveMaxDomain
          ? `both below ${SUPPORTED_CORRIDOR_DOMAIN.minIn}" and above ${SUPPORTED_CORRIDOR_DOMAIN.maxIn}"`
          : belowMinDomain
            ? `below the ${SUPPORTED_CORRIDOR_DOMAIN.minIn}" supported corridor minimum`
            : `above the ${SUPPORTED_CORRIDOR_DOMAIN.maxIn}" supported corridor maximum`;
      const domainExplanation = `Part of stated W2 interval [${loFmt} .. ${hiFmt}] extends ${domainSide}; only the in-domain portion [${evalLoFmt} .. ${evalHiFmt}] was evaluated (lower in-domain: ${loOut}, midpoint ${midFmt}: ${midOut}, upper in-domain: ${hiOut}), so out-of-domain uncertainty is preserved.`;
      if (midOut === OUTCOME.DEMONSTRATED) {
        return {
          code: "REMEASURE",
          pill: "REMEASURE",
          pillClass: "unresolved",
          headline: "Measure this width again",
          explanation: `${domainExplanation} A preview at estimated width shows only the nominal estimate and never approves the full measurement range.`,
          nextAction:
            "Measure between the two indicated wall faces (Endpoint A at x = 0 and the opposite Leg-2 wall face) with narrower uncertainty inside the supported 1\"–600\" domain.",
          midpointOutcome: midOut,
          replayAvailable: !!evaluation.path?.found,
          interval: intervalMeta,
          lowerDetail: resLo.turnResult.reason,
          upperDetail: resHi.turnResult.reason,
          uncertaintyKind,
          uncertaintyLabel,
          scopeNote,
        };
      }
      return {
        code: "INSUFFICIENT_INFORMATION",
        pill: "INSUFFICIENT INFO",
        pillClass: "unresolved",
        headline: "Insufficient information",
        explanation: domainExplanation,
        nextAction:
          "Retake the measurement inside the supported 1\"–600\" corridor domain with bounded uncertainty.",
        midpointOutcome: midOut,
        replayAvailable: false,
        interval: intervalMeta,
        lowerDetail: resLo.turnResult.reason,
        upperDetail: resHi.turnResult.reason,
        uncertaintyKind,
        uncertaintyLabel,
        scopeNote,
      };
    }

    // Check fit throughout [w2Lo, w2Hi]: widening W2 strictly enlarges Leg-2 free space when
    // doorway is unaffected; require lower, midpoint, and upper evaluations to all succeed.
    if (loOut === OUTCOME.DEMONSTRATED && midOut === OUTCOME.DEMONSTRATED && hiOut === OUTCOME.DEMONSTRATED) {
      const marginNote =
        reqSuff != null
          ? ` Lower end ${loFmt} clears planner-verified sufficient threshold ${formatInches(reqSuff)} (analytical corner-lock lower bound ${formatInches(reqNec)}).`
          : "";
      return {
        code: "FIT_INTERVAL_DEMONSTRATED",
        pill: "DEMONSTRATED (INTERVAL)",
        pillClass: "pass",
        headline: "Demonstrated across stated interval",
        explanation: `Stated W2 interval [${loFmt} .. ${hiFmt}] demonstrates a collision-free continuous path throughout (widening W2 preserves Leg-2 free space under the model).${marginNote} Nominal midpoint ${midFmt}: ${midOut}.`,
        nextAction: "Route verified under stated orientation, level floor, and partial observation interval.",
        midpointOutcome: midOut,
        replayAvailable: !!evaluation.path?.found,
        interval: intervalMeta,
        lowerDetail: resLo.turnResult.reason,
        upperDetail: resHi.turnResult.reason,
        uncertaintyKind,
        uncertaintyLabel,
        scopeNote,
      };
    }

    // Prove obstruction throughout [w2Lo, w2Hi] ONLY when upper end w2Hi proves obstruction
    // (which applies to all narrower widths down to w2Lo under corner-lock monotonicity).
    if (loBlocked && hiBlocked) {
      return {
        code: "OBSTRUCTION_INTERVAL_PROVED",
        pill: "OBSTRUCTED (INTERVAL)",
        pillClass: "blocked",
        headline: "Obstructed across stated interval",
        explanation: `Upper end ${hiFmt} proves obstruction (${resHi.turnResult.reason}), and all narrower widths down to ${loFmt} remain blocked under the corner-lock model. Analytical min: ${formatInches(reqNec)}; verified sufficient: ${formatInches(reqSuff)}.`,
        nextAction: "Test upright-on-edge orientation or widen Leg 2 beyond the verified sufficient threshold.",
        midpointOutcome: midOut,
        replayAvailable: false,
        interval: intervalMeta,
        lowerDetail: resLo.turnResult.reason,
        upperDetail: resHi.turnResult.reason,
        uncertaintyKind,
        uncertaintyLabel,
        scopeNote,
      };
    }

    // If search cannot establish fit or blockage anywhere in [w2Lo, w2Hi]
    if (loOut === OUTCOME.UNRESOLVED && midOut === OUTCOME.UNRESOLVED && hiOut === OUTCOME.UNRESOLVED) {
      return {
        code: "INSUFFICIENT_INFORMATION",
        pill: "INSUFFICIENT INFO",
        pillClass: "unresolved",
        headline: "Insufficient information",
        explanation: `${evaluation.turnResult.reason} Across [${loFmt} .. ${hiFmt}], continuous-path verification could establish neither fit nor obstruction.`,
        nextAction:
          "Inspect approach/doorway margins (a fixed width equal to case width + 2×tolerance leaves zero continuous margin) or widen the limiting corridor.",
        midpointOutcome: midOut,
        replayAvailable: false,
        interval: intervalMeta,
        lowerDetail: resLo.turnResult.reason,
        upperDetail: resHi.turnResult.reason,
        uncertaintyKind,
        uncertaintyLabel,
        scopeNote,
      };
    }

    // Interval straddles boundary: explicitly distinguish a proved fit/obstruction split from an UNRESOLVED endpoint!
    let splitHeadlineDetail = "";
    if (loBlocked && (midOut === OUTCOME.DEMONSTRATED || hiOut === OUTCOME.DEMONSTRATED)) {
      splitHeadlineDetail = `Proved fit/obstruction split across [${loFmt} .. ${hiFmt}]: lower end ${loFmt} is obstructed (${resLo.turnResult.reason}), while ${midOut === OUTCOME.DEMONSTRATED ? `nominal midpoint ${midFmt}` : `upper end ${hiFmt}`} admits a modeled path (DEMONSTRATED).`;
    } else if (loOut === OUTCOME.UNRESOLVED && (midOut === OUTCOME.DEMONSTRATED || hiOut === OUTCOME.DEMONSTRATED)) {
      splitHeadlineDetail = `Unresolved lower endpoint across [${loFmt} .. ${hiFmt}]: lower end ${loFmt} is UNRESOLVED (${resLo.turnResult.reason}) — continuous clearance was not established without proving obstruction — whereas ${midOut === OUTCOME.DEMONSTRATED ? `nominal midpoint ${midFmt}` : `upper end ${hiFmt}`} is DEMONSTRATED.`;
    } else if (loBlocked && hiOut === OUTCOME.UNRESOLVED) {
      splitHeadlineDetail = `Unresolved upper endpoint across [${loFmt} .. ${hiFmt}]: lower end ${loFmt} is proved obstructed (OBSTRUCTION_PROVED), whereas upper end ${hiFmt} is UNRESOLVED (${resHi.turnResult.reason}) — obstruction cannot be claimed across the whole interval.`;
    } else {
      splitHeadlineDetail = `Boundary uncertainty across [${loFmt} .. ${hiFmt}]: lower end ${loFmt} is ${loOut}, nominal midpoint ${midFmt} is ${midOut}, upper end ${hiFmt} is ${hiOut}.`;
    }

    const midReplayNote =
      midOut === OUTCOME.DEMONSTRATED
        ? " Preview at estimated width is available as supporting detail only and does not approve the full measurement range."
        : " No verified midpoint path is available for preview.";
    const boundsDesc =
      reqNec != null && reqSuff != null
        ? ` Analytical corner-lock lower bound is ${formatInches(reqNec)}; planner-verified sufficient width is ${formatInches(reqSuff)}.`
        : "";

    return {
      code: "REMEASURE",
      pill: "REMEASURE",
      pillClass: "unresolved",
      headline: "Measure this width again",
      explanation: `${splitHeadlineDetail}${midReplayNote}${boundsDesc}`,
      nextAction:
        "Measure directly between the two indicated wall faces (Endpoint A at inner corner wall x = 0 and Endpoint W at the opposite Leg-2 wall face) and enter the reading.",
      midpointOutcome: midOut,
      replayAvailable: !!evaluation.path?.found,
      interval: intervalMeta,
      lowerDetail: resLo.turnResult.reason,
      upperDetail: resHi.turnResult.reason,
      uncertaintyKind,
      uncertaintyLabel,
      scopeNote,
    };
  }

  // 5. Point input without stated interval: check UNRESOLVED first, then exact fixture vs unspecified manual entry
  if (midpointOutcome === OUTCOME.UNRESOLVED) {
    return {
      code: "INSUFFICIENT_INFORMATION",
      pill: "INSUFFICIENT INFO",
      pillClass: "unresolved",
      headline: "Insufficient information",
      explanation: `${evaluation.turnResult.reason} Continuous-path verification cannot establish fit at ${formatBoundInches(w2, "exact")}.`,
      nextAction:
        "Inspect approach/doorway margins (a fixed width equal to case width + 2×tolerance leaves zero continuous margin) or widen the limiting corridor.",
      midpointOutcome,
      replayAvailable: false,
      uncertaintyKind,
      uncertaintyLabel,
      scopeNote,
    };
  }

  // 6. Point input without stated interval: exact synthetic fixture vs unspecified user manual entry
  const isExact = uncertaintyKind === "exact-fixture";
  if (midpointOutcome === OUTCOME.DEMONSTRATED) {
    return {
      code: isExact ? "FIT_EXACT_FIXTURE" : "FIT_UNSPECIFIED_UNCERTAINTY",
      pill: isExact ? "DEMONSTRATED (FIXTURE)" : "DEMONSTRATED (UNSPEC. ERR)",
      pillClass: "pass",
      headline: isExact
        ? "Demonstrated (exact test fixture)"
        : "Demonstrated at entered span (physical uncertainty unspecified)",
      explanation: isExact
        ? `${evaluation.turnResult.reason} Nominal exact test geometry fixture.`
        : `${evaluation.turnResult.reason} Entered span ${formatInches(w2)} has unspecified physical uncertainty${reqSuff != null ? ` (verified sufficient >= ${formatInches(reqSuff)}, analytical lower bound >= ${formatInches(reqNec)})` : ""}.`,
      nextAction: isExact
        ? "Switch cases or adjust corridor measurements to compare scenarios."
        : "If near the boundary, confirm physical tape accuracy between Endpoint A and the opposing Leg-2 wall face.",
      midpointOutcome,
      replayAvailable: !!evaluation.path?.found,
      uncertaintyKind,
      uncertaintyLabel,
      scopeNote,
    };
  }

  return {
    code: isExact ? "OBSTRUCTION_EXACT_FIXTURE" : "OBSTRUCTION_UNSPECIFIED_UNCERTAINTY",
    pill: isExact ? "OBSTRUCTED (FIXTURE)" : "OBSTRUCTED (UNSPEC. ERR)",
    pillClass: "blocked",
    headline: isExact
      ? "Obstructed (exact test fixture)"
      : "Obstructed at entered span (physical uncertainty unspecified)",
    explanation: evaluation.turnResult.reason,
    nextAction: "Try upright-on-edge orientation or verify a wider corridor span.",
    midpointOutcome,
    replayAvailable: false,
    uncertaintyKind,
    uncertaintyLabel,
    scopeNote,
  };
}
