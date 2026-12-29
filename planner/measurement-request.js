import {
  DEFAULT_LAYOUT_CONSTANTS,
  formatBoundInches,
  formatInches,
  formatLengthInUnit,
  OUTCOME,
} from "./geometry.js";

export const MEASUREMENT_REQUEST_SCHEMA = "pivotproof-venue-measurement-request/v1";

const FIELD_LABELS = {
  approachWidthIn: "Service / approach corridor width (W1)",
  afterWidthIn: "Post-doorway / turning corridor width (W2)",
  doorWidthIn: "Doorway clear width",
  doorHeightIn: "Doorway clear height",
  ceilingHeightIn: "Corridor ceiling height",
  case: "Case exterior dimensions",
};

const AXIS_LABELS = {
  approachWidthIn: "W1",
  afterWidthIn: "W2",
  doorWidthIn: "door width",
  doorHeightIn: "door height",
  ceilingHeightIn: "ceiling height",
};

function fmtPoint(point) {
  if (!point || typeof point.x !== "number" || typeof point.y !== "number") return "unknown point";
  const z = typeof point.z === "number" ? `, z=${formatInches(point.z)}` : "";
  return `(x=${formatInches(point.x)}, y=${formatInches(point.y)}${z})`;
}

function formatEndpoints(endpoints) {
  if (!endpoints?.a || !endpoints?.b) return null;
  return {
    aLabel: endpoints.labelA || "Endpoint A",
    bLabel: endpoints.labelB || "Endpoint B",
    aPoint: fmtPoint(endpoints.a),
    bPoint: fmtPoint(endpoints.b),
    summary: `${endpoints.labelA || "Endpoint A"} ${fmtPoint(endpoints.a)} ↔ ${endpoints.labelB || "Endpoint B"} ${fmtPoint(endpoints.b)}`,
  };
}

function caseDimsOf(bundle) {
  const caseDims = bundle.evaluation?.caseDims;
  if (!caseDims) return null;
  const { lengthIn, widthIn, heightIn } = caseDims;
  if (![lengthIn, widthIn, heightIn].every((v) => typeof v === "number" && Number.isFinite(v) && v > 0)) return null;
  return {
    lengthIn,
    widthIn,
    heightIn,
    footprintShortIn: Math.min(lengthIn, widthIn),
    footprintLongIn: Math.max(lengthIn, widthIn),
  };
}

function fmtDimForRequest(inVal, unit, rawObj = null) {
  if (inVal == null) return "OMITTED";
  if (unit === "cm") {
    const rawNum = rawObj?.unit === "cm" ? rawObj.num : null;
    return `${formatLengthInUnit(inVal, "cm", rawNum)} (${formatInches(inVal)})`;
  }
  return formatInches(inVal);
}

function describeCase(bundle) {
  const c = bundle.activeCase;
  const unit = bundle.unitSystem || "in";
  const raw = bundle.rawInputs || {};
  if (!c) {
    return {
      name: "No consented case selected",
      dimensions: "Unresolved (no case facts)",
      recordType: null,
      publishedDate: null,
      sourceUrls: [],
      provenance: bundle.provenance?.caseDims || "No supplier provenance",
    };
  }
  return {
    name: c.name,
    dimensions: `${fmtDimForRequest(c.lengthIn, unit, raw.customLength)} × ${fmtDimForRequest(c.widthIn, unit, raw.customWidth)} × ${fmtDimForRequest(c.heightIn, unit, raw.customHeight)} (L × W × H)`,
    recordType: c.recordType || null,
    publishedDate: c.publishedDate || null,
    sourceUrls: Array.isArray(c.sourceUrls) ? c.sourceUrls : [],
    provenance: bundle.provenance?.caseDims || "No supplier provenance recorded",
  };
}

function describeDoorway(bundle) {
  const d = bundle.evaluation?.doorwayResult;
  const dims = bundle.doorway || {};
  const caseDims = caseDimsOf(bundle);
  const unit = bundle.unitSystem || "in";
  const raw = bundle.rawInputs || {};
  const widthText = dims.widthIn == null ? "Unknown" : fmtDimForRequest(dims.widthIn, unit, raw.doorWidthIn);
  const heightText = dims.heightIn == null ? "Unknown" : fmtDimForRequest(dims.heightIn, unit, raw.doorHeightIn);
  let status = "UNRESOLVED";
  let detail = "Doorway facts are missing.";
  if (d?.outcome === OUTCOME.DEMONSTRATED) {
    status = "DEMONSTRATED";
    const marginParts = [];
    if (d.narrowWidthClearanceIn != null) {
      marginParts.push(
        unit === "cm"
          ? `narrow-side margin ${formatLengthInUnit(d.narrowWidthClearanceIn, "cm")} (${d.narrowWidthClearanceIn.toFixed(2)}" total)`
          : `narrow-side margin ${d.narrowWidthClearanceIn.toFixed(2)}" total`
      );
    }
    if (d.heightClearanceIn != null) {
      marginParts.push(
        unit === "cm"
          ? `height margin ${formatLengthInUnit(d.heightClearanceIn, "cm")} (${d.heightClearanceIn.toFixed(2)}")`
          : `height margin ${d.heightClearanceIn.toFixed(2)}"`
      );
    }
    detail = `Clears at ${widthText} × ${heightText}${marginParts.length ? ` (${marginParts.join(", ")})` : ""}${
      d.fitsBroadSideToo === false && caseDims ? `; broad-side-first (${formatInches(caseDims.footprintLongIn)}) would not clear` : ""
    }.`;
  } else if (d?.outcome === OUTCOME.OBSTRUCTION_PROVED) {
    status = "OBSTRUCTION_PROVED";
    detail = `Documented doorway blocks this case: ${d.reason}`;
  } else {
    detail = d?.reason || "Doorway clearance has not been resolved.";
  }
  return {
    status,
    dimensions: `${widthText} × ${heightText}`,
    detail,
    provenance: bundle.provenance?.doorway || "No venue provenance recorded",
  };
}

function requiredMinimumFor(key, bundle) {
  const g = bundle.evaluation?.measurementGuidance;
  const ov = bundle.evaluation?.requiredSpanOverlay;
  const caseDims = caseDimsOf(bundle);
  const sideTol = bundle.tolerances?.sideClearanceIn ?? 0.5;
  const topTol = bundle.tolerances?.topClearanceIn ?? 0.5;

  if (key === "doorWidthIn" || key === "doorHeightIn") {
    if (!caseDims) return { minimumIn: null, basis: "case dimensions unknown" };
    if (key === "doorWidthIn") {
      const min = Math.ceil((caseDims.footprintShortIn + 2 * sideTol) * 10) / 10;
      return { minimumIn: min, basis: `narrow case face ${formatInches(caseDims.footprintShortIn)} + 2× ${sideTol}" side tolerance` };
    }
    const min = Math.ceil((caseDims.heightIn + topTol) * 10) / 10;
    return { minimumIn: min, basis: `case height ${formatInches(caseDims.heightIn)} + ${topTol}" overhead tolerance` };
  }

  if (key === "approachWidthIn" || key === "afterWidthIn") {
    const guidanceMatches = g?.primaryField === key;
    const overlayMatches = ov?.primaryField === key;
    if (guidanceMatches && g?.thresholdIn != null) {
      return {
        minimumIn: g.thresholdIn,
        basis: `planner-verified sufficient width${g.necessaryMinIn != null ? `; analytical corner-lock lower bound ${formatInches(g.necessaryMinIn)}` : ""}`,
      };
    }
    if (overlayMatches && ov?.thresholdIn != null) {
      return {
        minimumIn: ov.thresholdIn,
        basis: `planner-verified sufficient width${ov.necessaryMinIn != null ? `; analytical lower bound ${formatInches(ov.necessaryMinIn)}` : ""}`,
      };
    }
    if (guidanceMatches && g?.necessaryMinIn != null) {
      return { minimumIn: g.necessaryMinIn, basis: "analytical corner-lock lower bound (no planner-verified sufficient width yet)" };
    }
    if (caseDims) {
      return {
        minimumIn: caseDims.footprintShortIn + 2 * sideTol,
        basis: `absolute minimum (narrow case face ${formatInches(caseDims.footprintShortIn)} + 2× ${sideTol}" side tolerance); the opposite corridor width is still unknown, so no planner-verified threshold exists yet`,
      };
    }
  }

  return { minimumIn: null, basis: "not computable without case facts" };
}

function humanPhysicalEndpoints(key) {
  if (key === "approachWidthIn") {
    return {
      aLabel: "Endpoint A (Inner approach hallway wall leading into the 90° turn)",
      bLabel: "Endpoint B (Opposite outer wall face across the hallway before the turn)",
      summary:
        "Endpoint A (Inner approach hallway wall leading into the 90° turn) ↔ Endpoint B (Opposite outer wall face across the hallway before the turn)",
    };
  }
  if (key === "afterWidthIn") {
    return {
      aLabel: "Endpoint A (Inner corner wall, x = 0) — inside corner wall edge of the 90° turn",
      bLabel: "Endpoint B (Opposite outer wall face straight across the hallway after the turn)",
      summary:
        "Endpoint A (Inner corner wall, x = 0) — inside corner wall edge of the 90° turn ↔ Endpoint B (Opposite outer wall face straight across the hallway after the turn)",
    };
  }
  if (key === "doorWidthIn") {
    return {
      aLabel: "Endpoint A (Left/inner clear doorjamb face)",
      bLabel: "Endpoint B (Opposite clear doorjamb face, excluding hardware/hinges)",
      summary:
        "Endpoint A (Left/inner clear doorjamb face) ↔ Endpoint B (Opposite clear doorjamb face, excluding hardware/hinges)",
    };
  }
  if (key === "doorHeightIn") {
    return {
      aLabel: "Endpoint A (Finished floor threshold)",
      bLabel: "Endpoint B (Lowest doorway header, seal, or door closer arm)",
      summary:
        "Endpoint A (Finished floor threshold) ↔ Endpoint B (Lowest doorway header, seal, or door closer arm)",
    };
  }
  return null;
}

function fallbackEndpoints(key, requiredMinimumIn, bundle) {
  return humanPhysicalEndpoints(key) || {
    aLabel: "Endpoint A",
    bLabel: "Endpoint B",
    summary: "Endpoint A ↔ Endpoint B",
  };
}

function currentValueText(key, bundle) {
  if (key === "approachWidthIn") return formatInches(bundle.corridor?.approachWidthIn);
  if (key === "afterWidthIn") return formatInches(bundle.corridor?.afterWidthIn);
  if (key === "doorWidthIn") return formatInches(bundle.doorway?.widthIn);
  if (key === "doorHeightIn") return formatInches(bundle.doorway?.heightIn);
  if (key === "ceilingHeightIn") return formatInches(bundle.corridor?.ceilingHeightIn);
  return "Unknown";
}

function collectMissingKeys(bundle) {
  const keys = [];
  const add = (key) => {
    if (key && !keys.includes(key)) keys.push(key);
  };
  const turnMissing = bundle.evaluation?.turnResult?.missingFields;
  if (Array.isArray(turnMissing)) {
    for (const m of turnMissing) add(m.key);
  }
  const doorwayMissing = bundle.evaluation?.doorwayResult?.missingFields;
  if (Array.isArray(doorwayMissing)) {
    if (doorwayMissing.some((m) => /case/i.test(m))) add("case");
    if (doorwayMissing.some((m) => /width/i.test(m))) add("doorWidthIn");
    if (doorwayMissing.some((m) => /height/i.test(m))) add("doorHeightIn");
  }
  if (Array.isArray(bundle.evaluation?.missingCaseDims) && bundle.evaluation.missingCaseDims.length) add("case");
  return keys.filter((k) => k !== "case" || !caseDimsOf(bundle));
}

function collectRemeasure(bundle) {
  const dec = bundle.decision;
  if (!dec || (dec.code !== "REMEASURE" && dec.headline !== "Measure this width again" && dec.headline !== "Remeasure this span")) {
    return null;
  }
  const observed = bundle.corridor?.afterWidthIn;
  if (observed == null) return null;
  const g = bundle.evaluation?.measurementGuidance;
  const ov = bundle.evaluation?.requiredSpanOverlay;
  const endpoints = humanPhysicalEndpoints("afterWidthIn");
  const interval = dec.interval
    ? {
        loIn: dec.interval.w2Lo,
        hiIn: dec.interval.w2Hi,
        text: `[${formatBoundInches(dec.interval.w2Lo, "down")} .. ${formatBoundInches(dec.interval.w2Hi, "up")}]`,
      }
    : null;
  return {
    key: "afterWidthIn",
    label: FIELD_LABELS.afterWidthIn,
    observedIn: observed,
    observedText: formatInches(observed),
    uncertaintyIn: bundle.observationMeta?.afterWidthIn?.uncertaintyIn ?? null,
    interval,
    requiredMinimumIn: g?.thresholdIn ?? ov?.thresholdIn ?? null,
    requiredMinimumText:
      g?.thresholdIn != null || ov?.thresholdIn != null
        ? `>= ${formatInches(g?.thresholdIn ?? ov?.thresholdIn)}`
        : g?.necessaryMinIn != null
          ? `analytical min >= ${formatInches(g.necessaryMinIn)} (no planner-verified sufficient width yet)`
          : "unknown until the opposite corridor width is known",
    endpoints,
    nextAction: dec.nextAction || "Re-measure directly between the two indicated wall faces.",
  };
}

function renderText(request) {
  const unitLabel = request.unitSystem === "cm" ? "centimetres (cm)" : "inches (in)";
  const lines = [];
  lines.push("PIVOTPROOF — VENUE MEASUREMENT REQUEST");
  lines.push(`Generated: ${request.generatedAt}`);
  lines.push("");
  lines.push("1) CASE");
  lines.push(`   Name: ${request.case.name}`);
  lines.push(`   Dimensions: ${request.case.dimensions}`);
  lines.push(`   Record type: ${request.case.recordType || "unspecified"}`);
  lines.push(`   Published / recorded date: ${request.case.publishedDate || "unspecified"}`);
  lines.push(`   Supplier provenance: ${request.case.provenance}`);
  lines.push(
    `   Source URL(s): ${request.case.sourceUrls.length ? request.case.sourceUrls.join(", ") : "none (no public source URL)"}`
  );
  lines.push("");
  lines.push("2) DOCUMENTED DOORWAY CLEARANCE");
  lines.push(`   Status: ${request.doorway.status}`);
  lines.push(`   Dimensions: ${request.doorway.dimensions}`);
  lines.push(`   Detail: ${request.doorway.detail}`);
  lines.push(`   Venue provenance: ${request.doorway.provenance}`);
  lines.push("");

  lines.push("3) REQUESTED MEASUREMENTS");
  if (request.measurements.length === 0 && !request.remeasure) {
    lines.push("   None: every required route measurement currently resolves under the stated assumptions.");
  } else if (request.measurements.length === 0) {
    lines.push("   None missing; only the ambiguous observed span below needs re-measuring.");
  } else {
    request.measurements.forEach((m, i) => {
      lines.push(`   ${i + 1}. ${m.label}${m.axis ? ` [${m.axis}]` : ""}`);
      lines.push(`      Current value: ${m.currentText}`);
      lines.push(`      Units to use: ${unitLabel}`);
      lines.push(`      How to measure: ${m.measurementInstruction}`);
      if (m.endpoints) lines.push(`      Measure between: ${m.endpoints.summary}`);
      lines.push(
        `      Minimum clearance needed: ${
          m.requiredMinimumIn != null
            ? request.unitSystem === "cm"
              ? `${formatLengthInUnit(m.requiredMinimumIn, "cm")} (${formatInches(m.requiredMinimumIn)}) (${m.requiredMinimumBasis})`
              : `${formatInches(m.requiredMinimumIn)} (${m.requiredMinimumBasis})`
            : m.requiredMinimumBasis
        }`
      );
      if (m.note) lines.push(`      Note: ${m.note}`);
    });
  }

  if (request.remeasure) {
    lines.push("");
    lines.push('4) "Measure this width again" — the observed reading is ambiguous');
    lines.push(`   Span: ${request.remeasure.label} [W2]`);
    lines.push(`   Units to use: ${unitLabel}`);
    lines.push(
      `   Observed: ${request.remeasure.observedText}${
        request.remeasure.uncertaintyIn ? ` ±${Number(request.remeasure.uncertaintyIn).toFixed(2)}"` : ""
      }${request.remeasure.interval ? ` — stated interval ${request.remeasure.interval.text}` : ""}`
    );
    if (request.remeasure.endpoints) {
      lines.push(`   Measure between: ${request.remeasure.endpoints.summary}`);
    }
    lines.push(`   Minimum clearance needed: ${request.remeasure.requiredMinimumText}`);
    lines.push(`   Why: ${request.remeasure.nextAction}`);
  }

  lines.push("");
  lines.push("SCOPE");
  lines.push(`   ${request.scopeNote}`);
  lines.push(
    `   Please reply with the measured span(s) in ${unitLabel} (or label clearly if using another unit) and name the two wall faces used, so the coordinator can re-run the deterministic check.`
  );
  return lines.join("\n");
}

/**
 * Build a human-ready venue measurement request from the current evaluation bundle.
 * Pure: it reads the bundle and never mutates planner state.
 */
export function buildMeasurementRequest(bundle) {
  const generatedAt = new Date().toISOString();
  const caseInfo = describeCase(bundle);
  const doorway = describeDoorway(bundle);
  const missingKeys = collectMissingKeys(bundle);
  const guidance = bundle.evaluation?.measurementGuidance;
  const sideTol = bundle.tolerances?.sideClearanceIn ?? 0.5;
  const topTol = bundle.tolerances?.topClearanceIn ?? 0.5;

  const unitLabel = bundle.unitSystem === "cm" ? "centimetres (cm)" : "inches (in)";
  const measurements = missingKeys.map((key) => {
    const req = requiredMinimumFor(key, bundle);
    const endpoints = humanPhysicalEndpoints(key) || fallbackEndpoints(key, req.minimumIn, bundle);
    let measurementInstruction = `Enter the measured span in ${unitLabel} between the two named wall faces.`;
    if (key === "doorWidthIn") measurementInstruction = `Measure the clear opening in ${unitLabel} between the open doorjambs (exclude hinges, panic bars, and door-leaf thickness).`;
    if (key === "doorHeightIn") measurementInstruction = `Measure in ${unitLabel} from the finished floor to the lowest doorway header or closer arm.`;
    if (key === "approachWidthIn") measurementInstruction = `Measure the narrowest clear wall-to-wall width in ${unitLabel} across the hallway before the turn (W1), including rails or trim.`;
    if (key === "afterWidthIn") measurementInstruction = `Measure the narrowest clear wall-to-wall width in ${unitLabel} across the hallway after the turn (W2), from Endpoint A (the inside corner wall edge of the turn) straight across to Endpoint B (the opposite outer wall face).`;
    if (key === "ceilingHeightIn") measurementInstruction = `Measure in ${unitLabel} to the lowest ceiling or overhead obstruction above the floor.`;
    return {
      key,
      label: FIELD_LABELS[key] || key,
      axis: AXIS_LABELS[key] || null,
      currentValue: key === "approachWidthIn" ? bundle.corridor?.approachWidthIn : key === "afterWidthIn" ? bundle.corridor?.afterWidthIn : key === "doorWidthIn" ? bundle.doorway?.widthIn : key === "doorHeightIn" ? bundle.doorway?.heightIn : key === "ceilingHeightIn" ? bundle.corridor?.ceilingHeightIn : null,
      currentText: currentValueText(key, bundle),
      requiredMinimumIn: req.minimumIn,
      requiredMinimumBasis: req.basis,
      endpoints,
      measurementInstruction,
      note:
        key === "case"
          ? "No consented supplier case facts are available; confirm the case exterior dimensions and their published source."
          : null,
    };
  });

  const remeasure = collectRemeasure(bundle);
  const caseDims = caseDimsOf(bundle);
  const scopeNote = caseDims
    ? `Scoped to the stated ${bundle.orientation === "upright-edge" ? "upright-on-edge" : "base-down / casters-down"} orientation, level floor, one rigid rectangular case, ${sideTol}" horizontal side tolerance, and ${topTol}" overhead tolerance.${bundle.unitSystem === "cm" ? " (Coordinator display unit: cm; minimum inches shown alongside cm equivalents where applicable.)" : ""}`
    : `Scoped to one rigid rectangular case, a level floor, ${sideTol}" horizontal side tolerance, and ${topTol}" overhead tolerance; case facts are still unresolved.`;

  const request = {
    schema: MEASUREMENT_REQUEST_SCHEMA,
    generatedAt,
    unitSystem: bundle.unitSystem || "in",
    case: caseInfo,
    doorway,
    measurements,
    remeasure,
    missingCount: measurements.length,
    hasMissingMeasurements: measurements.length > 0 || Boolean(remeasure),
    scopeNote,
  };
  request.text = renderText(request);
  return request;
}
