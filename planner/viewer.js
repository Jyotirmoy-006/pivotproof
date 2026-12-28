import {
  buildCorridorObstacles,
  DEFAULT_LAYOUT_CONSTANTS,
  formatInches,
  formatLengthInUnit,
  poseClearance,
  rectCorners,
} from "./geometry.js";
import { applyHomography, detectMarkerRegistration, mapCanvasWallPickToTabletop } from "./ar-tracker.js";

const SVG_NS = "http://www.w3.org/2000/svg";

function svgEl(tag, attrs = {}, text = null) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  if (text !== null) el.textContent = text;
  return el;
}

/**
 * Interpolate a pose along the verified polyline at normalized progress t in [0, 1].
 */
export function interpolatePoseAt(poses, t) {
  if (!poses || poses.length === 0) return null;
  if (poses.length === 1 || t <= 0) return { ...poses[0] };
  if (t >= 1) return { ...poses[poses.length - 1] };

  const segLengths = [];
  let total = 0;
  for (let i = 0; i < poses.length - 1; i++) {
    const d =
      Math.hypot(poses[i + 1].x - poses[i].x, poses[i + 1].y - poses[i].y) +
      Math.abs(poses[i + 1].theta - poses[i].theta) * 12;
    const len = Math.max(d, 0.01);
    segLengths.push(len);
    total += len;
  }

  let target = t * total;
  for (let i = 0; i < segLengths.length; i++) {
    if (target <= segLengths[i] || i === segLengths.length - 1) {
      const localT = Math.max(0, Math.min(1, target / segLengths[i]));
      const p0 = poses[i];
      const p1 = poses[i + 1];
      let dTheta = p1.theta - p0.theta;
      while (dTheta > Math.PI) dTheta -= 2 * Math.PI;
      while (dTheta < -Math.PI) dTheta += 2 * Math.PI;
      return {
        x: p0.x + (p1.x - p0.x) * localT,
        y: p0.y + (p1.y - p0.y) * localT,
        theta: p0.theta + dTheta * localT,
      };
    }
    target -= segLengths[i];
  }
  return { ...poses[poses.length - 1] };
}

/**
 * Render the interactive 2D Engineering Blueprint SVG.
 */
export function renderBlueprintSvg(svg, bundle, replayProgress = 0, highlightField = null) {
  while (svg.firstChild) svg.removeChild(svg.firstChild);

  const { doorway, corridor, evaluation, tolerances } = bundle;
  const unit = bundle.unitSystem || "in";
  const raw = bundle.rawInputs || {};
  const fmtDisp = (inVal, rawKey) => {
    if (inVal == null) return "Unknown";
    const r = rawKey ? raw[rawKey] : null;
    return formatLengthInUnit(inVal, unit, r?.unit === unit ? r.num : null);
  };
  const caseDims = evaluation.caseDims;
  const legLen = DEFAULT_LAYOUT_CONSTANTS.legLengthIn;
  const doorOffset = DEFAULT_LAYOUT_CONSTANTS.doorOffsetFromCornerIn;
  const wallT = DEFAULT_LAYOUT_CONSTANTS.wallThicknessIn;

  const w1Missing = corridor.approachWidthIn == null;
  const w2Missing = corridor.afterWidthIn == null;
  const activeSpan = highlightField || evaluation.measurementGuidance?.primaryField || null;
  const w1 = corridor.approachWidthIn ?? Math.max(evaluation.measurementGuidance?.thresholdIn ?? 60, 60);
  const w2 = corridor.afterWidthIn ?? Math.max(evaluation.measurementGuidance?.thresholdIn ?? 60, 60);

  // World bounds: x in [-legLen - 16, w2 + 34], y in [-legLen - 16, w1 + 34]
  // Note: SVG Y grows downward, so we map svgY = -worldY
  const minWX = -legLen - 16;
  const maxWX = w2 + 34;
  const minWY = -legLen - 16;
  const maxWY = w1 + 42;
  const worldW = maxWX - minWX;
  const worldH = maxWY - minWY;

  svg.setAttribute("viewBox", `${minWX} ${-maxWY} ${worldW} ${worldH}`);

  const defs = svgEl("defs");
  const hatch = svgEl("pattern", {
    id: "wall-hatch",
    width: 8,
    height: 8,
    patternUnits: "userSpaceOnUse",
    patternTransform: "rotate(45)",
  });
  hatch.appendChild(svgEl("rect", { width: 8, height: 8, fill: "#cbd5e1" }));
  hatch.appendChild(svgEl("line", { x1: 0, y1: 0, x2: 0, y2: 8, stroke: "#94a3b8", "stroke-width": 2 }));
  defs.appendChild(hatch);

  const markerArrow = svgEl("marker", {
    id: "measure-arrow",
    viewBox: "0 0 10 10",
    refX: 5,
    refY: 5,
    markerWidth: 6,
    markerHeight: 6,
    orient: "auto-start-reverse",
  });
  markerArrow.appendChild(svgEl("path", { d: "M 0 1.5 L 10 5 L 0 8.5 z", fill: "#d97706" }));
  defs.appendChild(markerArrow);
  svg.appendChild(defs);

  // Background
  svg.appendChild(svgEl("rect", { x: minWX, y: -maxWY, width: worldW, height: worldH, fill: "#f8fafc" }));

  // 12-inch (1 ft) grid lines
  const gridG = svgEl("g", { stroke: "#e2e8f0", "stroke-width": 0.45 });
  for (let gx = Math.ceil(minWX / 12) * 12; gx <= maxWX; gx += 12) {
    gridG.appendChild(svgEl("line", { x1: gx, y1: -maxWY, x2: gx, y2: -minWY }));
  }
  for (let gy = Math.ceil(minWY / 12) * 12; gy <= maxWY; gy += 12) {
    gridG.appendChild(svgEl("line", { x1: minWX, y1: -gy, x2: maxWX, y2: -gy }));
  }
  svg.appendChild(gridG);

  // Walkable L-corridor floor polygon
  const floorPts = [
    [-legLen, 0],
    [0, 0],
    [0, -legLen],
    [w2, -legLen],
    [w2, w1],
    [-legLen, w1],
  ]
    .map(([x, y]) => `${x},${-y}`)
    .join(" ");
  svg.appendChild(svgEl("polygon", { points: floorPts, fill: "#ffffff" }));

  // Obstacles (solid walls + doorway jambs)
  const obstacles = buildCorridorObstacles({
    w1,
    w2,
    doorWidthIn: doorway.widthIn,
    legLengthIn: legLen,
    doorOffsetIn: doorOffset,
    wallThicknessIn: wallT,
  });

  for (const obs of obstacles) {
    const isUnknownWall =
      (obs.id === "outer-leg1-wall" && w1Missing) || (obs.id === "outer-leg2-wall" && w2Missing);
    const rw = obs.x1 - obs.x0;
    const rh = obs.y1 - obs.y0;
    svg.appendChild(
      svgEl("rect", {
        x: obs.x0,
        y: -obs.y1,
        width: rw,
        height: rh,
        fill: isUnknownWall ? "none" : "url(#wall-hatch)",
        stroke: isUnknownWall ? "#94a3b8" : "#475569",
        "stroke-width": isUnknownWall ? 1.1 : 1.0,
        "stroke-dasharray": isUnknownWall ? "4 4" : "none",
        opacity: isUnknownWall ? 0.55 : 0.95,
      })
    );
  }

  // Inner corner vertex marker (0,0)
  svg.appendChild(svgEl("circle", { cx: 0, cy: 0, r: 2.2, fill: "#334155" }));

  // Documented Doorway zone
  const doorCenterX = -doorOffset - wallT / 2;
  const doorSpan = doorway.widthIn != null ? Math.min(doorway.widthIn, w1) : w1;
  const doorY0 = (w1 - doorSpan) / 2;
  const doorY1 = doorY0 + doorSpan;
  const doorHighlighted = activeSpan === "doorWidthIn" || activeSpan === "doorHeightIn" || doorway.widthIn == null || doorway.heightIn == null;
  svg.appendChild(
    svgEl("line", {
      x1: doorCenterX,
      y1: -doorY0,
      x2: doorCenterX,
      y2: -doorY1,
      stroke: doorHighlighted ? "#d97706" : "#0284c7",
      "stroke-width": doorHighlighted ? 2.4 : 1.6,
      "stroke-dasharray": "4 3",
    })
  );
  svg.appendChild(
    svgEl(
      "text",
      {
        x: doorCenterX,
        y: -w1 - 18,
        fill: doorHighlighted ? "#b45309" : "#0369a1",
        "font-size": 6.6,
        "font-weight": "700",
        "text-anchor": "middle",
      },
      `[D-W] Doorway: ${fmtDisp(doorway.widthIn, "doorWidthIn")} × [D-H] ${fmtDisp(doorway.heightIn, "doorHeightIn")}`
    )
  );

  // Corridor width labels matched to form fields [H1] and [H2]
  const h1Highlighted = activeSpan === "approachWidthIn" || w1Missing;
  svg.appendChild(
    svgEl(
      "text",
      {
        x: -legLen + 4,
        y: -w1 - 6,
        fill: h1Highlighted ? "#b45309" : "#334155",
        "font-size": 6.8,
        "font-weight": "700",
        "text-anchor": "start",
      },
      `[H1] Hallway before turn: ${w1Missing ? "UNKNOWN" : fmtDisp(corridor.approachWidthIn, "approachWidthIn")}`
    )
  );
  // Show [H1] span bracket when highlighted or missing
  if (h1Highlighted) {
    const bx = -legLen + 22;
    svg.appendChild(
      svgEl("line", {
        x1: bx,
        y1: 0,
        x2: bx,
        y2: -w1,
        stroke: "#d97706",
        "stroke-width": 1.8,
        "stroke-dasharray": "3 2",
        "marker-start": "url(#measure-arrow)",
        "marker-end": "url(#measure-arrow)",
      })
    );
  }
  const h2Highlighted = activeSpan === "afterWidthIn" || w2Missing;
  svg.appendChild(
    svgEl(
      "text",
      {
        x: w2 / 2,
        y: legLen + 11,
        fill: h2Highlighted ? "#0284c7" : "#334155",
        "font-size": 7.0,
        "font-weight": "700",
        "text-anchor": "middle",
      },
      `[H2] Hallway after turn: ${w2Missing ? "UNKNOWN" : fmtDisp(corridor.afterWidthIn, "afterWidthIn")}`
    )
  );

  // Draw demonstrated path ghost trail & active case pose
  let activePose = null;
  if (evaluation.path?.found && evaluation.path.poses.length > 0) {
    const poses = evaluation.path.poses;
    // Ghost poses
    for (let i = 0; i < poses.length; i += Math.max(1, Math.floor(poses.length / 10))) {
      const p = poses[i];
      const corners = rectCorners(p.x, p.y, p.theta, caseDims.lengthIn, caseDims.widthIn);
      svg.appendChild(
        svgEl("polygon", {
          points: corners.map(([cx, cy]) => `${cx},${-cy}`).join(" "),
          fill: "rgba(37, 99, 235, 0.06)",
          stroke: "rgba(37, 99, 235, 0.35)",
          "stroke-width": 0.7,
        })
      );
    }
    // Centerline path
    svg.appendChild(
      svgEl("polyline", {
        points: poses.map((p) => `${p.x},${-p.y}`).join(" "),
        fill: "none",
        stroke: "#2563eb",
        "stroke-width": 1.3,
        "stroke-dasharray": "3 2",
      })
    );
    activePose = interpolatePoseAt(poses, replayProgress);
  } else if (caseDims) {
    // Static pose preview showing why blocked or waiting
    const isBlockedTurn = evaluation.turnResult.blockingStage === "l-turn";
    if (isBlockedTurn) {
      const deg = -(evaluation.turnResult.criticalAngleDeg ?? 45);
      activePose = { x: w2 * 0.45, y: w1 * 0.45, theta: (deg * Math.PI) / 180 };
    } else {
      activePose = { x: -doorOffset - wallT - caseDims.lengthIn / 2 - 12, y: w1 / 2, theta: 0 };
    }
  }

  let liveClearance = null;
  if (activePose && caseDims) {
    const corners = rectCorners(
      activePose.x,
      activePose.y,
      activePose.theta,
      caseDims.lengthIn,
      caseDims.widthIn
    );
    liveClearance = poseClearance(activePose, caseDims, obstacles);
    const tol = tolerances?.sideClearanceIn ?? 0.5;
    const isBlocked =
      evaluation.turnResult.outcome === "OBSTRUCTION_PROVED" ||
      evaluation.doorwayResult.outcome === "OBSTRUCTION_PROVED" ||
      liveClearance.clearanceIn < tol - 1e-6;
    const isUnresolved =
      evaluation.turnResult.outcome === "UNRESOLVED" && !isBlocked;

    const fill = isBlocked
      ? "rgba(220, 38, 38, 0.25)"
      : isUnresolved
      ? "rgba(217, 119, 6, 0.22)"
      : "rgba(22, 163, 74, 0.24)";
    const stroke = isBlocked ? "#dc2626" : isUnresolved ? "#d97706" : "#15803d";

    svg.appendChild(
      svgEl("polygon", {
        points: corners.map(([cx, cy]) => `${cx},${-cy}`).join(" "),
        fill,
        stroke,
        "stroke-width": 1.8,
      })
    );
    svg.appendChild(
      svgEl(
        "text",
        {
          x: activePose.x,
          y: -activePose.y + 2.5,
          fill: "#0f172a",
          "font-size": 6.2,
          "font-weight": "700",
          "text-anchor": "middle",
        },
        `${fmtDisp(caseDims.lengthIn)}×${fmtDisp(caseDims.widthIn)}`
      )
    );
  }

  // Highlighted "Required clearance" (solver-derived) vs "Observed wall" (user/ruler/AR)
  const ep = evaluation.measurementGuidance?.endpoints;
  const reqOv = evaluation.requiredSpanOverlay;
  const drawReqLine = ep || reqOv;
  if (drawReqLine && drawReqLine.a && drawReqLine.b) {
    const reqY = w2Missing ? drawReqLine.a.y : drawReqLine.a.y + 4;
    const g = svgEl("g", { class: "measure-highlight required-line" });
    g.appendChild(
      svgEl("line", {
        x1: drawReqLine.a.x,
        y1: -reqY,
        x2: drawReqLine.b.x,
        y2: -(w2Missing ? drawReqLine.b.y : drawReqLine.b.y + 4),
        stroke: "#0284c7",
        "stroke-width": 2.2,
        "stroke-dasharray": "4 2",
        "marker-start": "url(#measure-arrow)",
        "marker-end": "url(#measure-arrow)",
      })
    );
    for (const [pt, label] of [
      [{ x: drawReqLine.a.x, y: reqY }, "A"],
      [{ x: drawReqLine.b.x, y: w2Missing ? drawReqLine.b.y : drawReqLine.b.y + 4 }, "R"],
    ]) {
      g.appendChild(
        svgEl("circle", {
          cx: pt.x,
          cy: -pt.y,
          r: 4.2,
          fill: "#0284c7",
          stroke: "#0c4a6e",
          "stroke-width": 1.2,
        })
      );
      g.appendChild(
        svgEl(
          "text",
          {
            x: pt.x,
            y: -pt.y + 2.1,
            fill: "#ffffff",
            "font-size": 5.8,
            "font-weight": "800",
            "text-anchor": "middle",
          },
          label
        )
      );
    }
    const midX = (drawReqLine.a.x + drawReqLine.b.x) / 2;
    const midY = -reqY;
    const reqThresh = drawReqLine.thresholdIn ?? evaluation.measurementGuidance?.thresholdIn;
    const spanCode = evaluation.measurementGuidance?.primaryField === "approachWidthIn" ? "[H1]" : "[H2]";
    const badgeText =
      reqThresh != null
        ? `${spanCode} Need >= ${fmtDisp(reqThresh)}${w2Missing ? " (measure A↔B)" : ""}`
        : `${spanCode} Span to measure A↔R`;
    g.appendChild(
      svgEl("rect", {
        x: midX - 76,
        y: midY - 14,
        width: 152,
        height: 11,
        rx: 2,
        fill: "#0c4a6e",
      })
    );
    g.appendChild(
      svgEl(
        "text",
        {
          x: midX,
          y: midY - 6.5,
          fill: "#e0f2fe",
          "font-size": 5.8,
          "font-weight": "700",
          "text-anchor": "middle",
        },
        badgeText
      )
    );
    svg.appendChild(g);
  }

  // Separate Actual Observed Wall span when W2 is entered/marked
  if (!w2Missing) {
    const obsY = -30;
    const isBlocked = evaluation.turnResult.outcome === "OBSTRUCTION_PROVED";
    const obsColor = isBlocked ? "#dc2626" : "#15803d";
    const gObs = svgEl("g", { class: "observed-wall-highlight" });
    gObs.appendChild(
      svgEl("line", {
        x1: 0,
        y1: -obsY,
        x2: corridor.afterWidthIn,
        y2: -obsY,
        stroke: obsColor,
        "stroke-width": 2.3,
      })
    );
    for (const [ox, lbl] of [
      [0, "A"],
      [corridor.afterWidthIn, "W"],
    ]) {
      gObs.appendChild(svgEl("circle", { cx: ox, cy: -obsY, r: 4.2, fill: obsColor, stroke: "#ffffff", "stroke-width": 1 }));
      gObs.appendChild(
        svgEl("text", { x: ox, y: -obsY + 2.1, fill: "#fff", "font-size": 5.8, "font-weight": "800", "text-anchor": "middle" }, lbl)
      );
    }
    const midX = corridor.afterWidthIn / 2;
    const obsText = `[H2] Measured wall: ${fmtDisp(corridor.afterWidthIn, "afterWidthIn")}`;
    gObs.appendChild(svgEl("rect", { x: midX - 56, y: -obsY + 6, width: 112, height: 11, rx: 2, fill: obsColor }));
    gObs.appendChild(
      svgEl("text", { x: midX, y: -obsY + 13.5, fill: "#ffffff", "font-size": 5.8, "font-weight": "700", "text-anchor": "middle" }, obsText)
    );
    svg.appendChild(gObs);
  }

  return { activePose, liveClearance };
}

/**
 * Pure Canvas 3D Tabletop & Marker-Anchored AR Renderer (no external CDNs).
 */
export class Tabletop3DViewer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.yaw = -0.62;
    this.pitch = 0.68;
    this.zoom = 1.0;
    this.videoEl = null;
    this.syntheticSourceCanvas = null;
    this.syntheticFrameLabel = "";
    this.arActive = false;
    this.lastMarkerQuad = null;
    this.markerDetected = false;
    this.trackingStatus = "idle"; // "idle" | "LOCKED" | "LOST" | "AMBIGUOUS"
    this.lastRegistration = null;
    this.lastRenderedEndpoints = null;
  }

  project(wx, wy, wz, cx, cy, scale) {
    // Center world roughly around (0, 0, 0)
    const x = wx;
    const y = wy;
    const z = wz;
    const cyaw = Math.cos(this.yaw);
    const syaw = Math.sin(this.yaw);
    const cp = Math.cos(this.pitch);
    const sp = Math.sin(this.pitch);

    // Rotate around Z (yaw)
    const rx = x * cyaw - y * syaw;
    const ry = x * syaw + y * cyaw;
    // Tilt (pitch)
    const py = ry * cp - z * sp;
    const pz = ry * sp + z * cp;

    const persp = 520 / (520 + py * 0.45);
    return [cx + rx * scale * persp, cy - pz * scale * persp];
  }

  drawPoly3D(pts3, cx, cy, scale, fill, stroke, lineWidth = 1.2) {
    const ctx = this.ctx;
    const pts2 = pts3.map(([x, y, z]) => this.project(x, y, z, cx, cy, scale));
    ctx.beginPath();
    ctx.moveTo(pts2[0][0], pts2[0][1]);
    for (let i = 1; i < pts2.length; i++) ctx.lineTo(pts2[i][0], pts2[i][1]);
    ctx.closePath();
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
  }

  drawBox3D(x0, y0, z0, x1, y1, z1, cx, cy, scale, colors) {
    // Top face
    this.drawPoly3D(
      [
        [x0, y0, z1],
        [x1, y0, z1],
        [x1, y1, z1],
        [x0, y1, z1],
      ],
      cx,
      cy,
      scale,
      colors.top,
      colors.stroke
    );
    // Front/South face (y0)
    this.drawPoly3D(
      [
        [x0, y0, z0],
        [x1, y0, z0],
        [x1, y0, z1],
        [x0, y0, z1],
      ],
      cx,
      cy,
      scale,
      colors.front,
      colors.stroke
    );
    // Right/East face (x1)
    this.drawPoly3D(
      [
        [x1, y0, z0],
        [x1, y1, z0],
        [x1, y1, z1],
        [x1, y0, z1],
      ],
      cx,
      cy,
      scale,
      colors.side,
      colors.stroke
    );
    // Left/West face (x0)
    this.drawPoly3D(
      [
        [x0, y0, z0],
        [x0, y1, z0],
        [x0, y1, z1],
        [x0, y0, z1],
      ],
      cx,
      cy,
      scale,
      colors.side,
      colors.stroke
    );
  }

  drawPlanarPoly(ptsXY, H, fill, stroke, lineWidth = 1.4) {
    const ctx = this.ctx;
    const pts2 = ptsXY.map(([x, y]) => applyHomography(H, x, y)).filter(Boolean);
    if (pts2.length !== ptsXY.length) return;
    ctx.beginPath();
    ctx.moveTo(pts2[0][0], pts2[0][1]);
    for (let i = 1; i < pts2.length; i++) ctx.lineTo(pts2[i][0], pts2[i][1]);
    ctx.closePath();
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
  }

  setSyntheticFrame(canvas, label = "EXAMPLE SYNTHETIC FRAME (Fixed 47.04\" wall — No Camera Required)") {
    this.syntheticSourceCanvas = canvas || null;
    this.syntheticFrameLabel = label || "";
  }

  clearSyntheticFrame() {
    this.syntheticSourceCanvas = null;
    this.syntheticFrameLabel = "";
  }

  /**
   * Planar AR registration scoped strictly to the z = 0 tabletop plane via
   * 4-corner marker homography. Hides registered overlay on LOST or AMBIGUOUS frames.
   */
  renderARPlanar(bundle, replayProgress = 0) {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    ctx.clearRect(0, 0, W, H);

    const hasLiveVideo = Boolean(this.videoEl && this.videoEl.readyState >= 2);
    const srcEl = hasLiveVideo ? this.videoEl : this.syntheticSourceCanvas;

    if (!srcEl) {
      const grad = ctx.createLinearGradient(0, 0, 0, H);
      grad.addColorStop(0, "#0f172a");
      grad.addColorStop(1, "#1e293b");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);
      this.trackingStatus = "LOST";
      this.markerDetected = false;
      this.lastRegistration = null;
      this.lastMarkerQuad = null;
      this.lastRenderedEndpoints = null;

      ctx.fillStyle = "rgba(15, 23, 42, 0.85)";
      ctx.fillRect(20, 20, W - 40, 74);
      ctx.strokeStyle = "#f59e0b";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(20, 20, W - 40, 74);
      ctx.fillStyle = "#fef3c7";
      ctx.font = "bold 14px system-ui, sans-serif";
      ctx.fillText("AR TRACKING UNREGISTERED — Camera not active (Overlay Hidden)", 36, 48);
      ctx.fillStyle = "#cbd5e1";
      ctx.font = "12px system-ui, sans-serif";
      ctx.fillText(
        "Click 'Load Labeled Example Frame (No Camera)' or 'Start Camera Marker Tracking' to register z=0, or use 2D Blueprint below.",
        36,
        72
      );
      return;
    }

    ctx.drawImage(srcEl, 0, 0, W, H);
    const rgba = ctx.getImageData(0, 0, W, H).data;
    const reg = detectMarkerRegistration(rgba, W, H);

    if (reg.status !== "LOCKED") {
      // Loss / ambiguity gate: NEVER draw an unregistered corridor or endpoint overlay
      this.trackingStatus = reg.status;
      this.markerDetected = false;
      this.lastRegistration = null;
      this.lastMarkerQuad = null;
      this.lastRenderedEndpoints = null;

      const isAmbig = reg.status === "AMBIGUOUS";
      ctx.fillStyle = isAmbig ? "rgba(127, 29, 29, 0.88)" : "rgba(120, 53, 15, 0.88)";
      ctx.fillRect(14, 14, W - 28, 48);
      ctx.strokeStyle = isAmbig ? "#f87171" : "#fbbf24";
      ctx.lineWidth = 2;
      ctx.strokeRect(14, 14, W - 28, 48);
      ctx.fillStyle = "#ffffff";
      ctx.font = "bold 13px system-ui, sans-serif";
      ctx.fillText(
        isAmbig
          ? "TRACKING AMBIGUOUS — Overlay Hidden (show a single PivotProof-T03 marker)"
          : "TRACKING LOST — Overlay Hidden (not physically registered; see 2D Blueprint below)",
        26,
        34
      );
      ctx.fillStyle = "#fde68a";
      ctx.font = "11.5px system-ui, sans-serif";
      ctx.fillText(reg.reason || "Awaiting valid oriented marker reacquisition.", 26, 52);
      return;
    }

    // Valid unique marker locked -> register z = 0 tabletop overlay via planar homography
    this.trackingStatus = "LOCKED";
    this.markerDetected = true;
    this.lastRegistration = reg;
    this.lastMarkerQuad = reg;
    const H_tt = reg.tabletopToPx;

    const { corridor, doorway, evaluation } = bundle;
    const w1 = corridor.approachWidthIn ?? Math.max(evaluation.measurementGuidance?.thresholdIn ?? 60, 60);
    const w2 = corridor.afterWidthIn ?? Math.max(evaluation.measurementGuidance?.thresholdIn ?? 60, 60);
    const legLen = 110;
    const wallT = 6;

    // 1. Registered z = 0 corridor floor & wall bases (ONLY draw solid W2 wall if actually observed!)
    const w1Missing = corridor.approachWidthIn == null;
    const w2Missing = corridor.afterWidthIn == null;
    this.drawPlanarPoly(
      [
        [-legLen, 0],
        [0, 0],
        [0, -legLen],
        [w2, -legLen],
        [w2, w1],
        [-legLen, w1],
      ],
      H_tt,
      "rgba(255, 255, 255, 0.36)",
      w2Missing ? "rgba(2, 132, 199, 0.45)" : "#0284c7",
      1.4
    );
    // Inner corner block footprint on z = 0 (always physically anchored near corner A)
    this.drawPlanarPoly(
      [
        [-legLen, -legLen],
        [0, -legLen],
        [0, 0],
        [-legLen, 0],
      ],
      H_tt,
      "rgba(71, 85, 105, 0.42)",
      "#334155",
      1.4
    );
    // Opposite W1 wall base on z = 0
    this.drawPlanarPoly(
      [
        [-legLen, w1],
        [w2Missing ? 0 : w2 + wallT, w1],
        [w2Missing ? 0 : w2 + wallT, w1 + wallT],
        [-legLen, w1 + wallT],
      ],
      H_tt,
      w1Missing ? "rgba(245, 158, 11, 0.45)" : "rgba(71, 85, 105, 0.42)",
      w1Missing ? "#b45309" : "#334155",
      1.4
    );
    // Leg-2 outer wall base: ONLY draw as an actual observed wall when corridor.afterWidthIn != null!
    if (!w2Missing) {
      const blocked = evaluation.turnResult.outcome === "OBSTRUCTION_PROVED";
      this.drawPlanarPoly(
        [
          [w2, -legLen],
          [w2 + wallT, -legLen],
          [w2 + wallT, w1 + wallT],
          [w2, w1 + wallT],
        ],
        H_tt,
        blocked ? "rgba(220, 38, 38, 0.55)" : "rgba(22, 163, 74, 0.52)",
        blocked ? "#991b1b" : "#15803d",
        2.0
      );
    }

    // Doorway threshold & jambs on z = 0
    const doorX0 = -DEFAULT_LAYOUT_CONSTANTS.doorOffsetFromCornerIn - wallT;
    const doorX1 = -DEFAULT_LAYOUT_CONSTANTS.doorOffsetFromCornerIn;
    if (doorway.widthIn != null) {
      this.drawPlanarPoly(
        [
          [doorX0, 0],
          [doorX1, 0],
          [doorX1, w1],
          [doorX0, w1],
        ],
        H_tt,
        "rgba(2, 132, 199, 0.25)",
        "#0369a1",
        1.4
      );
    }

    // Active shipping case z = 0 footprint
    const caseDims = evaluation.caseDims;
    if (caseDims) {
      let pose = { x: -70, y: w1 / 2, theta: 0 };
      if (evaluation.path?.found && evaluation.path.poses.length > 0) {
        pose = interpolatePoseAt(evaluation.path.poses, replayProgress);
      }
      const corners = rectCorners(pose.x, pose.y, pose.theta, caseDims.lengthIn, caseDims.widthIn);
      const blocked =
        evaluation.turnResult.outcome === "OBSTRUCTION_PROVED" ||
        evaluation.doorwayResult.outcome === "OBSTRUCTION_PROVED";
      const unresolved = evaluation.turnResult.outcome === "UNRESOLVED" && !blocked;
      this.drawPlanarPoly(
        corners,
        H_tt,
        blocked ? "rgba(239,68,68,0.55)" : unresolved ? "rgba(245,158,11,0.55)" : "rgba(34,197,94,0.55)",
        blocked ? "#991b1b" : unresolved ? "#92400e" : "#166534",
        2.0
      );
    }

    // Oriented marker quad highlight + TL corner indicator
    ctx.strokeStyle = "#22c55e";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(reg.corners[0][0], reg.corners[0][1]);
    for (let i = 1; i < 4; i++) ctx.lineTo(reg.corners[i][0], reg.corners[i][1]);
    ctx.closePath();
    ctx.stroke();
    ctx.fillStyle = "#22c55e";
    ctx.beginPath();
    ctx.arc(reg.corners[0][0], reg.corners[0][1], 5, 0, Math.PI * 2);
    ctx.fill();

    // 2. Separate Solver-Derived Required Clearance (A <-> R) from Observed Wall Span (A <-> W)
    const ep = evaluation.measurementGuidance?.endpoints;
    const reqOv = evaluation.requiredSpanOverlay;
    const reqSpan = ep || reqOv;
    this.lastRenderedEndpoints = null;

    let pReqA = null;
    let pReqB = null;
    if (reqSpan && reqSpan.a && reqSpan.b) {
      pReqA = applyHomography(H_tt, reqSpan.a.x, reqSpan.a.y);
      pReqB = applyHomography(H_tt, reqSpan.b.x, reqSpan.b.y);
      if (pReqA && pReqB) {
        ctx.save();
        ctx.strokeStyle = "#0284c7";
        ctx.lineWidth = 3.0;
        ctx.setLineDash([7, 4]);
        ctx.beginPath();
        ctx.moveTo(pReqA[0], pReqA[1]);
        ctx.lineTo(pReqB[0], pReqB[1]);
        ctx.stroke();
        ctx.restore();
        for (const [pt, lbl] of [
          [pReqA, "A"],
          [pReqB, "R"],
        ]) {
          ctx.fillStyle = "#0284c7";
          ctx.beginPath();
          ctx.arc(pt[0], pt[1], 8.0, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = "#0c4a6e";
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.fillStyle = "#ffffff";
          ctx.font = "bold 10px system-ui, sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(lbl, pt[0], pt[1] + 3.5);
        }
        const reqThresh = reqSpan.thresholdIn ?? evaluation.measurementGuidance?.thresholdIn;
        const reqLabel =
          reqThresh != null
            ? `Required clearance >= ${formatInches(reqThresh)}${w2Missing ? " (NOT observed)" : ""}`
            : "Required clearance (no sufficient width verified)";
        const midX = (pReqA[0] + pReqB[0]) / 2;
        const midY = w2Missing ? Math.max(pReqA[1], pReqB[1]) + 22 : Math.min(pReqA[1], pReqB[1]) - 18;
        ctx.font = "bold 11px system-ui, sans-serif";
        const tw = ctx.measureText(reqLabel).width + 14;
        ctx.fillStyle = "#0c4a6e";
        ctx.fillRect(midX - tw / 2, midY - 11, tw, 18);
        ctx.fillStyle = "#e0f2fe";
        ctx.textAlign = "center";
        ctx.fillText(reqLabel, midX, midY + 2);
        ctx.textAlign = "left";
      }
    }

    let pObsA = null;
    let pObsB = null;
    if (!w2Missing) {
      pObsA = applyHomography(H_tt, 0, -29);
      pObsB = applyHomography(H_tt, corridor.afterWidthIn, -29);
      if (pObsA && pObsB) {
        const isBlocked = evaluation.turnResult.outcome === "OBSTRUCTION_PROVED";
        const obsStroke = isBlocked ? "#dc2626" : "#15803d";
        const obsBg = isBlocked ? "#7f1d1d" : "#14532d";
        ctx.strokeStyle = obsStroke;
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.moveTo(pObsA[0], pObsA[1]);
        ctx.lineTo(pObsB[0], pObsB[1]);
        ctx.stroke();
        for (const [pt, lbl] of [
          [pObsA, "A"],
          [pObsB, "W"],
        ]) {
          ctx.fillStyle = obsStroke;
          ctx.beginPath();
          ctx.arc(pt[0], pt[1], 8.0, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.fillStyle = "#ffffff";
          ctx.font = "bold 10px system-ui, sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(lbl, pt[0], pt[1] + 3.5);
        }
        const obsMeta = bundle.observationMeta?.afterWidthIn;
        const uncText = obsMeta?.uncertaintyIn ? ` ±${obsMeta.uncertaintyIn.toFixed(2)}"` : "";
        const srcShort = obsMeta?.sourceKind === "ar-tabletop-pick" ? "AR mark" : obsMeta?.sourceKind === "tabletop-ruler" ? "ruler" : "manual";
        const obsLabel = `Observed wall (${srcShort}): ${formatInches(corridor.afterWidthIn)}${uncText}`;
        const midX = (pObsA[0] + pObsB[0]) / 2;
        const midY = Math.max(pObsA[1], pObsB[1]) + 22;
        ctx.font = "bold 11px system-ui, sans-serif";
        const tw = ctx.measureText(obsLabel).width + 14;
        ctx.fillStyle = obsBg;
        ctx.fillRect(midX - tw / 2, midY - 11, tw, 18);
        ctx.fillStyle = "#ffffff";
        ctx.textAlign = "center";
        ctx.fillText(obsLabel, midX, midY + 2);
        ctx.textAlign = "left";
      }
    }

    if (pReqA && pReqB) {
      this.lastRenderedEndpoints = {
        a: pReqA,
        b: pReqB,
        requiredA: pReqA,
        requiredB: pReqB,
        observedA: pObsA,
        observedB: pObsB,
        planarZ0: true,
      };
    } else if (pObsA && pObsB) {
      this.lastRenderedEndpoints = {
        a: pObsA,
        b: pObsB,
        requiredA: null,
        requiredB: null,
        observedA: pObsA,
        observedB: pObsB,
        planarZ0: true,
      };
    }

    // 3. Status HUD scoped explicitly to the tabletop z = 0 plane
    ctx.fillStyle = "rgba(15, 23, 42, 0.82)";
    ctx.fillRect(12, 12, W - 24, !hasLiveVideo && this.syntheticFrameLabel ? 48 : 30);
    ctx.fillStyle = "#86efac";
    ctx.font = "bold 12px system-ui, sans-serif";
    ctx.fillText(
      `LOCKED (${reg.score}/16 bits, width=${reg.markerWidthPx.toFixed(1)}px) — z=0 planar homography · Click Leg-2 opposing wall to mark W2`,
      22,
      31
    );
    if (!hasLiveVideo && this.syntheticFrameLabel) {
      ctx.fillStyle = "#fde047";
      ctx.font = "bold 11px system-ui, sans-serif";
      ctx.fillText(this.syntheticFrameLabel, 22, 50);
    }
  }

  /**
   * Map a user click (px, py) on the AR canvas to an actual opposing wall observation on z=0.
   * Refuses whenever tracking is not LOCKED.
   */
  markWallAtCanvasPoint(px, py) {
    if (!this.arActive || this.trackingStatus !== "LOCKED" || !this.lastRegistration) {
      return { ok: false, reason: "AR marker tracking is not LOCKED; cannot mark wall on z=0 plane." };
    }
    const mapped = mapCanvasWallPickToTabletop({
      reg: this.lastRegistration,
      px,
      py,
      targetField: "afterWidthIn",
    });
    if (!mapped || !Number.isFinite(mapped.modeledSpanIn) || mapped.modeledSpanIn < 1 || mapped.modeledSpanIn > 600) {
      return { ok: false, reason: "Clicked point is outside valid W2 tabletop corridor range (1\"–600\")." };
    }
    return { ok: true, ...mapped };
  }

  render(bundle, replayProgress = 0) {
    if (this.arActive) {
      this.renderARPlanar(bundle, replayProgress);
      return;
    }

    this.trackingStatus = "idle";
    this.markerDetected = false;
    this.lastRegistration = null;
    this.lastRenderedEndpoints = null;

    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    ctx.clearRect(0, 0, W, H);

    const anchorX = W * 0.52;
    const anchorY = H * 0.50;
    const scale = 1.50 * this.zoom;

    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, "#e2e8f0");
    grad.addColorStop(1, "#f8fafc");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    const { corridor, doorway, evaluation } = bundle;
    const w1 = corridor.approachWidthIn ?? Math.max(evaluation.measurementGuidance?.thresholdIn ?? 60, 60);
    const w2 = corridor.afterWidthIn ?? Math.max(evaluation.measurementGuidance?.thresholdIn ?? 60, 60);
    const legLen = 110;
    const wallH = 96;

    // Floor polygon
    this.drawPoly3D(
      [
        [-legLen, 0, 0],
        [0, 0, 0],
        [0, -legLen, 0],
        [w2, -legLen, 0],
        [w2, w1, 0],
        [-legLen, w1, 0],
      ],
      anchorX,
      anchorY,
      scale,
      "rgba(255,255,255,0.86)",
      "#94a3b8",
      1.2
    );

    // Inner corner block & outer walls (semi-transparent so case stays visible)
    this.drawBox3D(-legLen, -legLen, 0, 0, 0, wallH, anchorX, anchorY, scale, {
      top: "rgba(148,163,184,0.65)",
      front: "rgba(100,116,139,0.55)",
      side: "rgba(71,85,105,0.55)",
      stroke: "#475569",
    });

    const w1Missing = corridor.approachWidthIn == null;
    const w2Missing = corridor.afterWidthIn == null;
    this.drawBox3D(-legLen, w1, 0, w2 + 8, w1 + 6, wallH, anchorX, anchorY, scale, {
      top: w1Missing ? "rgba(251,191,36,0.45)" : "rgba(148,163,184,0.5)",
      front: w1Missing ? "rgba(245,158,11,0.35)" : "rgba(100,116,139,0.4)",
      side: w1Missing ? "rgba(217,119,6,0.35)" : "rgba(71,85,105,0.4)",
      stroke: w1Missing ? "#d97706" : "#475569",
    });
    this.drawBox3D(w2, -legLen, 0, w2 + 6, w1 + 6, wallH, anchorX, anchorY, scale, {
      top: w2Missing ? "rgba(251,191,36,0.45)" : "rgba(148,163,184,0.5)",
      front: w2Missing ? "rgba(245,158,11,0.35)" : "rgba(100,116,139,0.4)",
      side: w2Missing ? "rgba(217,119,6,0.35)" : "rgba(71,85,105,0.4)",
      stroke: w2Missing ? "#d97706" : "#475569",
    });

    // Doorway header beam at x = -33
    if (doorway.heightIn != null) {
      const dx = -33;
      this.drawBox3D(dx - 3, 0, doorway.heightIn, dx + 3, w1, wallH, anchorX, anchorY, scale, {
        top: "rgba(2,132,199,0.55)",
        front: "rgba(3,105,161,0.55)",
        side: "rgba(12,74,110,0.55)",
        stroke: "#0369a1",
      });
    }

    // Active 3D shipping case
    const caseDims = evaluation.caseDims;
    if (caseDims) {
      let pose = { x: -70, y: w1 / 2, theta: 0 };
      if (evaluation.path?.found && evaluation.path.poses.length > 0) {
        pose = interpolatePoseAt(evaluation.path.poses, replayProgress);
      }
      const corners = rectCorners(pose.x, pose.y, pose.theta, caseDims.lengthIn, caseDims.widthIn);
      const h = caseDims.heightIn;
      const blocked =
        evaluation.turnResult.outcome === "OBSTRUCTION_PROVED" ||
        evaluation.doorwayResult.outcome === "OBSTRUCTION_PROVED";
      const unresolved = evaluation.turnResult.outcome === "UNRESOLVED" && !blocked;

      const cTop = blocked ? "rgba(239,68,68,0.85)" : unresolved ? "rgba(245,158,11,0.85)" : "rgba(34,197,94,0.85)";
      const cSide = blocked ? "rgba(185,28,28,0.82)" : unresolved ? "rgba(217,119,6,0.82)" : "rgba(21,128,61,0.82)";
      const cStroke = blocked ? "#7f1d1d" : unresolved ? "#78350f" : "#14532d";

      // Four side faces + top face
      for (let i = 0; i < 4; i++) {
        const [ax, ay] = corners[i];
        const [bx, by] = corners[(i + 1) % 4];
        this.drawPoly3D(
          [
            [ax, ay, 0],
            [bx, by, 0],
            [bx, by, h],
            [ax, ay, h],
          ],
          anchorX,
          anchorY,
          scale,
          cSide,
          cStroke
        );
      }
      this.drawPoly3D(
        corners.map(([cx, cy]) => [cx, cy, h]),
        anchorX,
        anchorY,
        scale,
        cTop,
        cStroke,
        1.5
      );
    }

    // Highlighted 3D measurement beam between Endpoints A and B
    const ep = evaluation.measurementGuidance?.endpoints;
    if (ep && ep.a && ep.b) {
      const zA = ep.a.z ?? 0;
      const zB = ep.b.z ?? 0;
      const pA = this.project(ep.a.x, ep.a.y, zA, anchorX, anchorY, scale);
      const pB = this.project(ep.b.x, ep.b.y, zB, anchorX, anchorY, scale);
      this.lastRenderedEndpoints = { a: pA, b: pB, planarZ0: zA === 0 && zB === 0 };
      ctx.strokeStyle = "#d97706";
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(pA[0], pA[1]);
      ctx.lineTo(pB[0], pB[1]);
      ctx.stroke();
      for (const [pt, lbl] of [
        [pA, "A"],
        [pB, "B"],
      ]) {
        ctx.fillStyle = "#f59e0b";
        ctx.beginPath();
        ctx.arc(pt[0], pt[1], 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#78350f";
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 10px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(lbl, pt[0], pt[1] + 3.5);
      }
      const midX = (pA[0] + pB[0]) / 2;
      const midY = Math.max(pA[1], pB[1]) + 22;
      const label =
        evaluation.measurementGuidance.thresholdIn != null
          ? `Measure A↔B (Need >= ${formatInches(evaluation.measurementGuidance.thresholdIn)})`
          : "Measure A↔B";
      ctx.font = "bold 11px system-ui, sans-serif";
      const tw = ctx.measureText(label).width + 14;
      ctx.fillStyle = "#78350f";
      ctx.fillRect(midX - tw / 2, midY - 11, tw, 18);
      ctx.fillStyle = "#fef3c7";
      ctx.textAlign = "center";
      ctx.fillText(label, midX, midY + 2);
      ctx.textAlign = "left";
    }
  }

  /**
   * Detect oriented PivotProof-T03 fiducial quad on current canvas frame.
   */
  detectMarkerQuad(W, H) {
    try {
      const rgba = this.ctx.getImageData(0, 0, W, H).data;
      const reg = detectMarkerRegistration(rgba, W, H);
      return reg.status === "LOCKED" ? reg : null;
    } catch {
      return null;
    }
  }
}
