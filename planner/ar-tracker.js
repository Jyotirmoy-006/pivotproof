/**
 * Planar fiducial marker tracker and projective homography registration for T03.
 *
 * Scopes registration guarantees strictly to the z = 0 tabletop plane defined by the
 * unambiguous oriented PivotProof-T03 fiducial marker's four corners:
 *   TL = (-36, 41, 0), TR = (0, 41, 0), BR = (0, 5, 0), BL = (-36, 5, 0) [modeled inches]
 *
 * Default physical scale model: 1:12 (1 physical tabletop inch = 12 modeled inches;
 * a 36" x 36" modeled marker prints as a 3.00" x 3.00" square on the table).
 */

export const MARKER_SPEC = {
  id: "pivotproof-t03-v1",
  modeledSizeIn: 36, // 36" x 36" modeled floor square inside Leg 1 near the inner corner
  defaultScaleRatio: 12, // 1:12 physical-to-modeled scale (3.00" physical marker edge)
  // Corner coordinates on the z = 0 tabletop floor plane (modeled inches)
  tabletopCornersIn: [
    [-36, 41], // TL (u=0, v=0)
    [0, 41],   // TR (u=1, v=0)
    [0, 5],    // BR (u=1, v=1)
    [-36, 5],  // BL (u=0, v=1)
  ],
  // Unambiguous asymmetric 4x4 interior bit pattern (1 = black, 0 = white).
  // Minimum pairwise Hamming distance across 90/180/270 deg rotations >= 8 bits;
  // Hamming distance vs blank (all 0) = 5 bits; vs solid black (all 1) = 11 bits.
  grid: [
    [1, 1, 0, 0],
    [1, 0, 0, 1],
    [0, 0, 1, 0],
    [0, 0, 0, 0],
  ],
};

/**
 * Convert between tabletop ruler measurements (inches or cm) and modeled route inches.
 */
export function scaleMeasurementToModeledIn({ rulerValue, rulerUnit = "in", scaleRatio = 12 }) {
  const val = Number(rulerValue);
  const ratio = Number(scaleRatio);
  if (!Number.isFinite(val) || val <= 0 || !Number.isFinite(ratio) || ratio <= 0) {
    return null;
  }
  const physicalIn = rulerUnit === "cm" ? val / 2.54 : val;
  return physicalIn * ratio;
}

export function modeledInToScaleRuler({ modeledIn, rulerUnit = "in", scaleRatio = 12 }) {
  const val = Number(modeledIn);
  const ratio = Number(scaleRatio);
  if (!Number.isFinite(val) || val <= 0 || !Number.isFinite(ratio) || ratio <= 0) {
    return null;
  }
  const physicalIn = val / ratio;
  return rulerUnit === "cm" ? physicalIn * 2.54 : physicalIn;
}

/**
 * Compute a reproducible physical ruler threshold at exact 0.01 display precision:
 * rounds upward, converts back through the EXACT normal input path, and verifies
 * that entering the displayed ruler value demonstrates the route before labeling it
 * sufficient.
 */
export function computeVerifiedRulerThreshold({
  modeledSufficientIn,
  rulerUnit = "in",
  scaleRatio = 12,
  evaluateAtModeled,
  maxStepBumps = 6,
}) {
  if (modeledSufficientIn == null || typeof evaluateAtModeled !== "function") {
    return null;
  }
  const raw = modeledInToScaleRuler({ modeledIn: modeledSufficientIn, rulerUnit, scaleRatio });
  if (raw == null) return null;

  let rulerCand = Math.ceil(raw * 100 - 1e-9) / 100;
  const modeledPerRulerUnit = rulerUnit === "cm" ? scaleRatio / 2.54 : scaleRatio;
  const instrumentUncertaintyRuler = 0.005;
  const instrumentUncertaintyModeledIn = Math.round(instrumentUncertaintyRuler * modeledPerRulerUnit * 1000) / 1000;

  for (let i = 0; i <= maxStepBumps; i++) {
    const stepVal = Math.round((rulerCand + i * 0.01) * 100) / 100;
    const rawModeled = scaleMeasurementToModeledIn({
      rulerValue: stepVal,
      rulerUnit,
      scaleRatio,
    });
    if (rawModeled == null) continue;
    const modeledApplied = Math.round(rawModeled * 100) / 100;
    const outcome = evaluateAtModeled(modeledApplied);
    if (outcome === "DEMONSTRATED") {
      return {
        rulerValue: stepVal,
        rulerUnit,
        scaleRatio,
        modeledApplied,
        instrumentUncertaintyRuler,
        instrumentUncertaintyModeledIn,
      };
    }
  }
  return null;
}

/**
 * Compute tabletop-plane coordinate & half-uncertainty (±1.5px click precision) from
 * clicking/marking an actual opposing wall pixel (px, py) on a locked AR marker frame.
 */
export function mapCanvasWallPickToTabletop({ reg, px, py, targetField = "afterWidthIn" }) {
  if (!reg || reg.status !== "LOCKED" || !Array.isArray(reg.corners)) return null;
  const invH = computeHomography(reg.corners, MARKER_SPEC.tabletopCornersIn);
  if (!invH) return null;
  const pt = applyHomography(invH, px, py);
  if (!pt) return null;

  // Estimate modeled uncertainty from ±1.5px pointing jitter + sub-pixel quad uncertainty
  const deltaPx = 1.5;
  const samples = [
    applyHomography(invH, px + deltaPx, py),
    applyHomography(invH, px - deltaPx, py),
    applyHomography(invH, px, py + deltaPx),
    applyHomography(invH, px, py - deltaPx),
  ].filter(Boolean);

  const axisIdx = targetField === "approachWidthIn" ? 1 : 0;
  let maxHalfSpan = 0;
  for (const s of samples) {
    maxHalfSpan = Math.max(maxHalfSpan, Math.abs(s[axisIdx] - pt[axisIdx]));
  }
  const modeledSpanIn = Math.round(pt[axisIdx] * 100) / 100;
  const uncertaintyIn = Math.round(Math.max(0.15, maxHalfSpan) * 100) / 100;
  return {
    tabletopXY: pt,
    modeledSpanIn,
    uncertaintyIn,
  };
}

/**
 * Solve linear system A * x = b using Gaussian elimination with partial pivoting.
 */
function solveLinearSystem(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(M[r][col]);
      if (v > maxVal) {
        maxVal = v;
        pivotRow = r;
      }
    }
    if (maxVal < 1e-10) return null;
    if (pivotRow !== col) {
      [M[col], M[pivotRow]] = [M[pivotRow], M[col]];
    }
    const piv = M[col][col];
    for (let j = col; j <= n; j++) M[col][j] /= piv;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      for (let j = col; j <= n; j++) M[r][j] -= factor * M[col][j];
    }
  }
  return M.map((row) => row[n]);
}

/**
 * Compute exact 3x3 planar projective homography H mapping 4 src [x, y] points
 * to 4 dst [X, Y] points: [w*X, w*Y, w]^T = H * [x, y, 1]^T.
 */
export function computeHomography(srcPts, dstPts) {
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = srcPts[i];
    const [X, Y] = dstPts[i];
    A.push([x, y, 1, 0, 0, 0, -X * x, -X * y]);
    b.push(X);
    A.push([0, 0, 0, x, y, 1, -Y * x, -Y * y]);
    b.push(Y);
  }
  const h = solveLinearSystem(A, b);
  if (!h) return null;
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

export function applyHomography(H, x, y) {
  const w = H[6] * x + H[7] * y + H[8];
  if (Math.abs(w) < 1e-9) return null;
  return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
}

/**
 * Sample grayscale pixel at canvas coordinate (cx, cy) using bilinear interpolation
 * (accounting for pixel center at (col + 0.5, row + 0.5)).
 */
function sampleLumBilinear(lum, W, H, cx, cy) {
  const x = Math.max(0, Math.min(W - 1.0001, cx - 0.5));
  const y = Math.max(0, Math.min(H - 1.0001, cy - 0.5));
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const i00 = y0 * W + x0;
  const v00 = lum[i00];
  const v10 = lum[i00 + 1];
  const v01 = lum[i00 + W];
  const v11 = lum[i00 + W + 1];
  return (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy;
}

/**
 * 2D convex hull (Andrew's monotone chain) returning CCW vertices.
 */
function convexHullCCW(points) {
  if (points.length < 3) return points;
  const sorted = [...points].sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/**
 * Simplify a CCW convex polygon to exactly 4 vertices by dropping smallest-triangle vertices.
 * Order is then normalized to clockwise in screen coordinates (TL, TR, BR, BL-like).
 */
function reduceHullToQuad(hull) {
  if (hull.length < 4) return null;
  const poly = [...hull];
  while (poly.length > 4) {
    let minArea = Infinity;
    let dropIdx = 0;
    for (let i = 0; i < poly.length; i++) {
      const prev = poly[(i - 1 + poly.length) % poly.length];
      const cur = poly[i];
      const next = poly[(i + 1) % poly.length];
      const area = Math.abs(
        (cur[0] - prev[0]) * (next[1] - prev[1]) - (next[0] - prev[0]) * (cur[1] - prev[1])
      );
      if (area < minArea) {
        minArea = area;
        dropIdx = i;
      }
    }
    poly.splice(dropIdx, 1);
  }
  // Ensure clockwise order in screen space (signed shoelace area < 0 in y-down screen coords?
  // Note: y-down CW has positive cross sum (x_i * y_{i+1} - x_{i+1} * y_i) > 0.)
  let signed2 = 0;
  for (let i = 0; i < 4; i++) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[(i + 1) % 4];
    signed2 += x1 * y2 - x2 * y1;
  }
  return signed2 >= 0 ? poly : [poly[0], poly[3], poly[2], poly[1]];
}

/**
 * Fit 2D line via total least squares using sub-pixel 50%-contrast normal transitions
 * along each quad edge, then intersect adjacent lines for sub-pixel corner accuracy.
 */
function refineQuadCorners(quad, boundaryPts, lum, W, H) {
  const fitLineTLS = (pts) => {
    let mx = 0;
    let my = 0;
    for (const [x, y] of pts) {
      mx += x;
      my += y;
    }
    mx /= pts.length;
    my /= pts.length;
    let sxx = 0;
    let sxy = 0;
    let syy = 0;
    for (const [x, y] of pts) {
      const ex = x - mx;
      const ey = y - my;
      sxx += ex * ex;
      sxy += ex * ey;
      syy += ey * ey;
    }
    const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    const nx = -Math.sin(theta);
    const ny = Math.cos(theta);
    return { a: nx, b: ny, c: -(nx * mx + ny * my) };
  };

  // Screen-space clockwise quad has outward normal (uy, -ux) when walking p0 -> p1
  const lines = [];
  for (let i = 0; i < 4; i++) {
    const p0 = quad[i];
    const p1 = quad[(i + 1) % 4];
    const dx = p1[0] - p0[0];
    const dy = p1[1] - p0[1];
    const len = Math.hypot(dx, dy);
    if (len < 12) return null;
    const ux = dx / len;
    const uy = dy / len;
    const outX = uy;
    const outY = -ux;
    const tol = Math.max(2.5, len * 0.03);
    const inliers = [];
    for (const pt of boundaryPts) {
      const px = pt[0] + 0.5;
      const py = pt[1] + 0.5;
      const rx = px - p0[0];
      const ry = py - p0[1];
      const proj = rx * ux + ry * uy;
      const perp = Math.abs(-uy * rx + ux * ry);
      if (proj >= len * 0.12 && proj <= len * 0.88 && perp <= tol) {
        inliers.push([px, py]);
      }
    }
    let line =
      inliers.length >= 4
        ? fitLineTLS(inliers)
        : { a: outX, b: outY, c: -(outX * (p0[0] + 0.5) + outY * (p0[1] + 0.5)) };

    // Sub-pixel edge refinement along outward normal using bilinear luminance crossing
    if (lum && inliers.length >= 4) {
      const subPts = [];
      for (let s = 0; s < 16; s++) {
        const t = 0.15 + (s / 15) * 0.7;
        const bx = p0[0] + 0.5 + dx * t;
        const by = p0[1] + 0.5 + dy * t;
        const distToLine = line.a * bx + line.b * by + line.c;
        const cx = bx - line.a * distToLine;
        const cy = by - line.b * distToLine;
        const lIn = sampleLumBilinear(lum, W, H, cx - outX * 2.5, cy - outY * 2.5);
        const lOut = sampleLumBilinear(lum, W, H, cx + outX * 2.5, cy + outY * 2.5);
        if (lOut - lIn < 30) continue;
        const target = 0.5 * (lIn + lOut);
        // Find exact crossing between s=-2.0 and s=+2.0 in 0.5px steps
        let prevS = -2.0;
        let prevL = sampleLumBilinear(lum, W, H, cx + outX * prevS, cy + outY * prevS);
        for (let off = -1.5; off <= 2.01; off += 0.5) {
          const curL = sampleLumBilinear(lum, W, H, cx + outX * off, cy + outY * off);
          if (prevL <= target && curL >= target && curL > prevL) {
            const frac = (target - prevL) / (curL - prevL);
            const exactS = prevS + frac * 0.5;
            subPts.push([cx + outX * exactS, cy + outY * exactS]);
            break;
          }
          prevS = off;
          prevL = curL;
        }
      }
      if (subPts.length >= 6) {
        line = fitLineTLS(subPts);
      }
    }
    lines.push(line);
  }

  const refined = [];
  for (let i = 0; i < 4; i++) {
    const l1 = lines[(i + 3) % 4];
    const l2 = lines[i];
    const det = l1.a * l2.b - l2.a * l1.b;
    if (Math.abs(det) < 1e-6) {
      refined.push(quad[i]);
    } else {
      const ix = (l1.b * l2.c - l2.b * l1.c) / det;
      const iy = (l2.a * l1.c - l1.a * l2.c) / det;
      // Guard against runaway extrapolation
      if (Math.hypot(ix - quad[i][0], iy - quad[i][1]) > 8) {
        refined.push(quad[i]);
      } else {
        refined.push([ix, iy]);
      }
    }
  }
  return refined;
}

/**
 * Evaluate a single candidate 4-corner quad against the PivotProof-T03 fiducial
 * across all 4 cyclic rotations. Rejects solid/blank decoys cleanly.
 */
function scoreCandidateQuad(quad, lum, W, H) {
  let minEdge = Infinity;
  let maxEdge = 0;
  for (let i = 0; i < 4; i++) {
    const e = Math.hypot(quad[(i + 1) % 4][0] - quad[i][0], quad[(i + 1) % 4][1] - quad[i][1]);
    if (e < minEdge) minEdge = e;
    if (e > maxEdge) maxEdge = e;
  }
  if (minEdge < 16 || maxEdge > minEdge * 5.0) return null;

  const sampleUV = (Huv, u, v) => {
    const pt = applyHomography(Huv, u, v);
    if (!pt) return 255;
    return sampleLumBilinear(lum, W, H, pt[0], pt[1]);
  };

  // Sample outer border ring (expected dark) and inner quiet ring (expected light)
  const uv0 = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ];
  const baseH = computeHomography(uv0, quad);
  if (!baseH) return null;

  let borderSum = 0;
  let borderN = 0;
  for (const t of [0.25, 0.5, 0.75]) {
    borderSum += sampleUV(baseH, t, 0.07) + sampleUV(baseH, t, 0.93) + sampleUV(baseH, 0.07, t) + sampleUV(baseH, 0.93, t);
    borderN += 4;
  }
  const borderMean = borderSum / borderN;

  let ringSum = 0;
  let ringN = 0;
  for (const t of [0.25, 0.5, 0.75]) {
    ringSum += sampleUV(baseH, t, 0.18) + sampleUV(baseH, t, 0.82) + sampleUV(baseH, 0.18, t) + sampleUV(baseH, 0.82, t);
    ringN += 4;
  }
  const ringMean = ringSum / ringN;

  // Reject solid dark decoys and low-contrast non-fiducials immediately
  if (ringMean - borderMean < 28) {
    return null;
  }
  const thresh = (borderMean + ringMean) * 0.5;

  // Read 4x4 interior grid relative to quad[0..3]
  const obs = [];
  for (let r = 0; r < 4; r++) {
    const row = [];
    const vc = 0.22 + (r + 0.5) * 0.14;
    for (let c = 0; c < 4; c++) {
      const uc = 0.22 + (c + 0.5) * 0.14;
      let cellSum = 0;
      let cellN = 0;
      for (const du of [-0.025, 0, 0.025]) {
        for (const dv of [-0.025, 0, 0.025]) {
          cellSum += sampleUV(baseH, uc + du, vc + dv);
          cellN++;
        }
      }
      row.push(cellSum / cellN < thresh ? 1 : 0);
    }
    obs.push(row);
  }

  // Test all 4 cyclic corner shifts to match MARKER_SPEC.grid
  const scores = [];
  for (let rot = 0; rot < 4; rot++) {
    let match = 0;
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        let rr = r;
        let cc = c;
        if (rot === 1) {
          rr = 3 - c;
          cc = r;
        } else if (rot === 2) {
          rr = 3 - r;
          cc = 3 - c;
        } else if (rot === 3) {
          rr = c;
          cc = 3 - r;
        }
        if (obs[rr][cc] === MARKER_SPEC.grid[r][c]) match++;
      }
    }
    scores.push({ rot, match });
  }
  scores.sort((a, b) => b.match - a.match);

  if (scores[0].match < 15 || scores[0].match - scores[1].match < 3) {
    return null;
  }

  const bestRot = scores[0].rot;
  const orientedCorners = [
    quad[bestRot],
    quad[(bestRot + 1) % 4],
    quad[(bestRot + 2) % 4],
    quad[(bestRot + 3) % 4],
  ];
  const uvToPx = computeHomography(uv0, orientedCorners);
  const tabletopToPx = computeHomography(MARKER_SPEC.tabletopCornersIn, orientedCorners);
  if (!uvToPx || !tabletopToPx) return null;

  let perim = 0;
  for (let i = 0; i < 4; i++) {
    perim += Math.hypot(
      orientedCorners[(i + 1) % 4][0] - orientedCorners[i][0],
      orientedCorners[(i + 1) % 4][1] - orientedCorners[i][1]
    );
  }
  return {
    corners: orientedCorners, // [TL, TR, BR, BL]
    uvToPx,
    tabletopToPx,
    markerWidthPx: perim / 4,
    score: scores[0].match,
    rot: bestRot,
  };
}

/**
 * Detect PivotProof-T03 fiducial marker from raw RGBA pixel buffer (Uint8ClampedArray / Uint8Array).
 * Returns:
 *   - { status: "LOCKED", ... } when exactly 1 valid unambiguous marker is found
 *   - { status: "AMBIGUOUS", ... } when multiple valid markers tie
 *   - { status: "LOST", ... } when no valid oriented marker is detected
 */
export function detectMarkerRegistration(rgba, W, H) {
  const n = W * H;
  const lum = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    lum[i] = Math.round(0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2]);
  }

  // 2D integral image for fast O(1) local adaptive threshold
  const stride = W + 1;
  const sat = new Int32Array((H + 1) * stride);
  for (let y = 0; y < H; y++) {
    let rowSum = 0;
    const yOff = y * W;
    const curOff = (y + 1) * stride;
    const prevOff = y * stride;
    for (let x = 0; x < W; x++) {
      rowSum += lum[yOff + x];
      sat[curOff + x + 1] = sat[prevOff + x + 1] + rowSum;
    }
  }

  const R = Math.max(14, Math.round(Math.min(W, H) * 0.065));
  const dark = new Uint8Array(n);
  for (let y = 1; y < H - 1; y++) {
    const y0 = Math.max(0, y - R);
    const y1 = Math.min(H - 1, y + R);
    const r0 = y0 * stride;
    const r1 = (y1 + 1) * stride;
    for (let x = 1; x < W - 1; x++) {
      const lv = lum[y * W + x];
      if (lv > 170) continue;
      const x0 = Math.max(0, x - R);
      const x1 = Math.min(W - 1, x + R);
      const area = (y1 - y0 + 1) * (x1 - x0 + 1);
      const sum = sat[r1 + x1 + 1] - sat[r0 + x1 + 1] - sat[r1 + x0] + sat[r0 + x0];
      if (lv < sum / area - 14) {
        dark[y * W + x] = 1;
      }
    }
  }

  // Connected components BFS
  const visited = new Uint8Array(n);
  const queue = new Int32Array(n);
  const candidates = [];
  let decoyQuads = 0;

  for (let start = 0; start < n; start++) {
    if (!dark[start] || visited[start]) continue;
    let qh = 0;
    let qt = 0;
    queue[qt++] = start;
    visited[start] = 1;
    let minX = W;
    let maxX = 0;
    let minY = H;
    let maxY = 0;
    const boundary = [];

    while (qh < qt) {
      const idx = queue[qh++];
      const x = idx % W;
      const y = (idx - x) / W;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      let isEdge = x <= 1 || y <= 1 || x >= W - 2 || y >= H - 2;
      const neighbors = [idx - 1, idx + 1, idx - W, idx + W];
      for (const nb of neighbors) {
        if (nb < 0 || nb >= n) {
          isEdge = true;
          continue;
        }
        if (!dark[nb]) {
          isEdge = true;
        } else if (!visited[nb]) {
          visited[nb] = 1;
          queue[qt++] = nb;
        }
      }
      if (isEdge) boundary.push([x, y]);
    }

    const bw = maxX - minX;
    const bh = maxY - minY;
    if (qt < 80 || bw < 18 || bh < 18 || boundary.length < 16) continue;
    if (bw > W * 0.95 && bh > H * 0.95) continue;

    const hull = convexHullCCW(boundary);
    const quad = reduceHullToQuad(hull);
    if (!quad) continue;
    const refined = refineQuadCorners(quad, boundary, lum, W, H) || quad;
    const scored = scoreCandidateQuad(refined, lum, W, H);
    if (scored) {
      candidates.push(scored);
    } else {
      decoyQuads++;
    }
  }

  if (candidates.length === 1) {
    return {
      status: "LOCKED",
      decoyQuadsRejected: decoyQuads,
      ...candidates[0],
    };
  }
  if (candidates.length > 1) {
    return {
      status: "AMBIGUOUS",
      candidateCount: candidates.length,
      decoyQuadsRejected: decoyQuads,
      reason: `Ambiguous registration: ${candidates.length} candidate markers detected.`,
    };
  }
  return {
    status: "LOST",
    decoyQuadsRejected: decoyQuads,
    reason:
      decoyQuads > 0
        ? `No valid ${MARKER_SPEC.id} marker decoded (${decoyQuads} dark non-marker region(s) rejected).`
        : "Marker not visible or insufficient contrast.",
  };
}

/**
 * Render an exact synthetic camera frame (RGBA Uint8ClampedArray) using a known planar
 * tabletop-to-image homography H_tabletopToPx. Supports testing straight-on, rotated,
 * oblique, marker-loss, reacquisition, and dark decoy square scenarios deterministically.
 */
export function renderSyntheticTestFrame({
  width = 780,
  height = 410,
  tabletopToPx = null,
  includeMarker = true,
  decoyRect = null, // optional { x, y, w, h, lum } on image plane
  secondMarkerToPx = null, // optional 2nd valid marker for ambiguity tests
  bgLum = 232,
}) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const p = i * 4;
    rgba[p] = bgLum;
    rgba[p + 1] = bgLum - 2;
    rgba[p + 2] = bgLum - 6;
    rgba[p + 3] = 255;
  }

  const paintMarker = (H_tt) => {
    const uv0 = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ];
    const pxCorners = MARKER_SPEC.tabletopCornersIn.map(([X, Y]) => applyHomography(H_tt, X, Y));
    if (pxCorners.some((c) => !c)) return;
    const invH = computeHomography(pxCorners, uv0);
    if (!invH) return;

    const minX = Math.max(0, Math.floor(Math.min(...pxCorners.map((c) => c[0])) - 6));
    const maxX = Math.min(width - 1, Math.ceil(Math.max(...pxCorners.map((c) => c[0])) + 6));
    const minY = Math.max(0, Math.floor(Math.min(...pxCorners.map((c) => c[1])) - 6));
    const maxY = Math.min(height - 1, Math.ceil(Math.max(...pxCorners.map((c) => c[1])) + 6));

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const uv = applyHomography(invH, x + 0.5, y + 0.5);
        if (!uv) continue;
        const [u, v] = uv;
        if (u < -0.06 || u > 1.06 || v < -0.06 || v > 1.06) continue;

        let lum = 248; // white quiet zone & white ring
        if (u >= 0 && u <= 1 && v >= 0 && v <= 1) {
          const inBorder = u < 0.14 || u > 0.86 || v < 0.14 || v > 0.86;
          if (inBorder) {
            lum = 16;
          } else if (u >= 0.22 && u <= 0.78 && v >= 0.22 && v <= 0.78) {
            const col = Math.min(3, Math.floor((u - 0.22) / 0.14));
            const row = Math.min(3, Math.floor((v - 0.22) / 0.14));
            lum = MARKER_SPEC.grid[row][col] === 1 ? 18 : 246;
          }
        }
        const p = (y * width + x) * 4;
        rgba[p] = lum;
        rgba[p + 1] = lum;
        rgba[p + 2] = lum;
      }
    }
  };

  if (includeMarker && tabletopToPx) paintMarker(tabletopToPx);
  if (secondMarkerToPx) paintMarker(secondMarkerToPx);

  if (decoyRect) {
    const dlum = decoyRect.lum ?? 18;
    const x0 = Math.max(0, Math.floor(decoyRect.x));
    const y0 = Math.max(0, Math.floor(decoyRect.y));
    const x1 = Math.min(width - 1, Math.ceil(decoyRect.x + decoyRect.w));
    const y1 = Math.min(height - 1, Math.ceil(decoyRect.y + decoyRect.h));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const p = (y * width + x) * 4;
        rgba[p] = dlum;
        rgba[p + 1] = dlum;
        rgba[p + 2] = dlum;
      }
    }
  }

  return rgba;
}

/**
 * Generate an SVG markup string for printing/displaying the physical PivotProof-T03 fiducial marker.
 */
export function generateMarkerSvg(pxSize = 240) {
  const cells = [];
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      if (MARKER_SPEC.grid[r][c] === 1) {
        const x = (0.22 + c * 0.14) * 100;
        const y = (0.22 + r * 0.14) * 100;
        cells.push(`<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="14" height="14" fill="#0f172a"/>`);
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${pxSize}" height="${pxSize}" viewBox="-8 -8 116 116" role="img" aria-label="Printable PivotProof-T03 fiducial marker">
  <rect x="-8" y="-8" width="116" height="116" fill="#ffffff"/>
  <rect x="0" y="0" width="100" height="100" fill="#0f172a"/>
  <rect x="14" y="14" width="72" height="72" fill="#ffffff"/>
  ${cells.join("\n  ")}
</svg>`;
}
