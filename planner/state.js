import {
  CM_PER_INCH,
  cmToInches,
  evaluateMeasurementDecision,
  evaluateRoute,
  formatBoundInches,
  formatInches,
  formatLengthInUnit,
  inchesToCm,
  OUTCOME,
  SUPPORTED_CORRIDOR_DOMAIN,
} from "./geometry.js";
import { DEPLOYMENT_CONFIG } from "./deployment-config.js";

export const STATIC_REAL_CASES = [
  {
    id: "ocf",
    name: "Orbus OCF Freight Case",
    recordType: "published-product-spec",
    isRealRecord: true,
    sourceUrls: [
      "https://www.orbus.com/ocf-freight-case",
      "https://www.theexhibitorshandbook.com/ocf-freight-case",
    ],
    publishedDate: "No explicit revision date printed on product page (verified 2026-12-27)",
    exactLabels: {
      "Exterior Size Dimensions": '51"W x 24"H x 39"D',
      "Shipping Dimensions": 'Ships in: 1 x BOX (51"L x 39"H x 24"D)',
      "Interior Size Dimensions": '48"W x 19.75"H x 35.5"D',
      "Approximate Shipping Weight": "55 lbs",
    },
    lengthIn: 51,
    widthIn: 39,
    heightIn: 24,
    weightLbs: 55,
  },
  {
    id: "ocf2",
    name: "Orbus OCF2 Freight Case",
    recordType: "published-product-spec",
    isRealRecord: true,
    sourceUrls: [
      "https://www.orbus.com/ocf2-freight-case",
      "https://www.theexhibitorshandbook.com/ocf2-freight-case",
    ],
    publishedDate: "No explicit revision date printed on product page (verified 2026-12-27)",
    exactLabels: {
      "Exterior Size Dimensions": '51"W x 23"H x 51"D',
      "Shipping Dimensions": 'Ships in: 1 x BOX (51"L x 51"H x 23"D)',
      "Interior Size Dimensions": '48"W x 18"H x 48"D',
      "Approximate Shipping Weight": "70 lbs",
    },
    lengthIn: 51,
    widthIn: 51,
    heightIn: 23,
    weightLbs: 70,
  },
  {
    id: "ocfm",
    name: "Orbus OCFM Freight Case",
    recordType: "published-product-spec",
    isRealRecord: true,
    sourceUrls: [
      "https://www.orbus.com/ocfm-freight-case",
      "https://www.theexhibitorshandbook.com/ocfm-freight-case",
    ],
    publishedDate: "No explicit revision date printed on product page (verified 2026-12-27)",
    exactLabels: {
      "Exterior Size Dimensions": '38"W x 15"H x 49"D',
      "Shipping Dimensions": 'Ships in: 1 x BOX (49"L x 38"H x 15"D)',
      "Interior Size Dimensions": '35.75"W x 9.75"H x 47.25"D',
      "Approximate Shipping Weight": "35 lbs",
    },
    lengthIn: 49,
    widthIn: 38,
    heightIn: 15,
    weightLbs: 35,
  },
];

export const SYNTHETIC_TEST_CASES = [
  {
    id: "near-boundary",
    name: "Test Case: Tight Turn Box (46\"×38\"×24\")",
    recordType: "synthetic-test-geometry",
    isRealRecord: false,
    sourceUrls: [],
    publishedDate: "Synthetic test fixture (not an Orbus product)",
    exactLabels: { "Test Envelope": '46"L x 38"W x 24"H' },
    lengthIn: 46,
    widthIn: 38,
    heightIn: 24,
    weightLbs: null,
  },
  {
    id: "oversized",
    name: "Test Case: Long Exhibit Crate (72\"×30\"×36\")",
    recordType: "synthetic-test-geometry",
    isRealRecord: false,
    sourceUrls: [],
    publishedDate: "Synthetic test fixture (not an Orbus product)",
    exactLabels: { "Test Envelope": '72"L x 30"W x 36"H' },
    lengthIn: 72,
    widthIn: 30,
    heightIn: 36,
    weightLbs: null,
  },
];

export const REAL_VENUE_RECORD = {
  historical: true,
  historicalLabel: "HISTORICAL (April 14–15, 2023 — Lucky Leaf Expo Albany)",
  name: "Albany Capital Center (Historical 2023 Exhibitor Manual)",
  sourceUrls: [
    "https://luckyleafexpo.com/wp-content/uploads/ALBANY-2023-EXHIBITOR-MANUAL-LUCKY-LEAF-EXPO-1.pdf",
    "https://luckyleafexpo.com/wp-content/uploads/Albany-2023-Checklist-and-Quickguide-V030223.pdf",
  ],
  doorway: {
    label: "2nd Level Exhibit Hall largest doorway (via service corridor)",
    widthIn: 114,
    heightIn: 92,
  },
  freightElevator: {
    cabWidthIn: 144,
    cabDepthIn: 252,
    doorWidthIn: 144,
    doorHeightIn: 95,
    capacityLbs: 15000,
  },
  corridor: {
    approachWidthIn: null,
    afterWidthIn: null,
    ceilingHeightIn: null,
  },
};

export function createFreshCustomSnapshot() {
  return {
    scenarioMode: "custom-delivery",
    scenarioLabel: "Check My Delivery — User-Provided Route & Case Check",
    unitSystem: "in",
    caseSourceMode: "supplier",
    activeCaseId: "ocf",
    customCase: {
      id: "custom-user-case",
      name: "My Custom Rigid Case",
      recordType: "user-provided-custom-case",
      isRealRecord: false,
      isCustom: true,
      sourceUrls: [],
      publishedDate: "User-provided dimensions",
      lengthIn: null,
      widthIn: null,
      heightIn: null,
      weightLbs: null,
    },
    orientation: "flat-casters",
    doorway: { widthIn: null, heightIn: null },
    corridor: { approachWidthIn: null, afterWidthIn: null, ceilingHeightIn: null },
    observationMeta: { approachWidthIn: null, afterWidthIn: null },
    rawInputs: {
      customLength: null,
      customWidth: null,
      customHeight: null,
      doorWidthIn: null,
      doorHeightIn: null,
      approachWidthIn: null,
      afterWidthIn: null,
    },
    tolerances: { sideClearanceIn: 0.5, topClearanceIn: 0.5 },
    provenance: {
      caseDims: "Reference snapshot: Orbus OCF (51\"×39\"×24\"); choose a supplier case or enter custom dimensions.",
      doorway: "Blank — enter your doorway clear width and height.",
      approachWidthIn: "Blank — enter hallway width before the turn.",
      afterWidthIn: "Blank — enter hallway width after the turn.",
    },
  };
}

function cloneSnapshot(obj) {
  return JSON.parse(JSON.stringify(obj));
}

export class RoutePlannerApp {
  static listeners = new Set();

  static _savedCustom = createFreshCustomSnapshot();

  static state = {
    workflowMode: "custom", // "custom" ("Check my delivery") | "example" ("Try an example")
    scenarioMode: "custom-delivery", // "custom-delivery" | "real-records" | "tabletop"
    scenarioLabel: "Check My Delivery — User-Provided Route & Case Check",
    unitSystem: "in", // "in" | "cm"
    caseSourceMode: "supplier", // "supplier" | "custom"
    customCase: cloneSnapshot(createFreshCustomSnapshot().customCase),
    rawInputs: cloneSnapshot(createFreshCustomSnapshot().rawInputs),
    supplierPeer: {
      mode: "default-orbus", // "default-orbus" | "external-link"
      url: DEPLOYMENT_CONFIG.supplierNetworkUrl,
    },
    inferenceMode: {
      kind: "deterministic-local-router", // "deterministic-local-router" | "real-model-byok"
      label: `Deterministic Local Router (${DEPLOYMENT_CONFIG.routerHost}, ${DEPLOYMENT_CONFIG.routerModel} — no neural LLM inference)`,
    },
    cases: [...STATIC_REAL_CASES, ...SYNTHETIC_TEST_CASES],
    activeCaseId: "ocf",
    orientation: "flat-casters", // "flat-casters" | "upright-edge"
    doorway: {
      widthIn: null,
      heightIn: null,
    },
    corridor: {
      approachWidthIn: null,
      afterWidthIn: null,
      ceilingHeightIn: null,
    },
    observationMeta: {
      approachWidthIn: null,
      afterWidthIn: null,
    },
    tolerances: {
      sideClearanceIn: 0.5,
      topClearanceIn: 0.5,
    },
    peerStatus: {
      supplierConsented: true,
      venueConsented: true,
      supplierMode: "public-reference-snapshot", // "public-reference-snapshot" | "cognizant-peer-verified" | "cognizant-peer-declined"
      venueMode: "public-reference-snapshot",
      supplierError: null,
      venueError: null,
      supplierPublisher: "Orbus OCF Case Adapter (pending live Cognizant peer consent)",
      venuePublisher: "User-provided route measurements (or verify venue peer)",
      lastPeerSyncAt: null,
    },
    provenance: {
      caseDims: "Reference snapshot: Orbus OCF (51\"×39\"×24\"); choose a supplier case or enter custom dimensions.",
      doorway: "Blank — enter your doorway clear width and height.",
      approachWidthIn: "Blank — enter hallway width before the turn.",
      afterWidthIn: "Blank — enter hallway width after the turn.",
    },
    peerTraceEvents: [],
    version: 1,
  };

  static _saveCustomSnapshot() {
    if (RoutePlannerApp.state.workflowMode !== "custom") return;
    const s = RoutePlannerApp.state;
    RoutePlannerApp._savedCustom = {
      scenarioMode: "custom-delivery",
      scenarioLabel: s.scenarioLabel,
      unitSystem: s.unitSystem,
      caseSourceMode: s.caseSourceMode,
      activeCaseId: s.activeCaseId,
      customCase: cloneSnapshot(s.customCase),
      orientation: s.orientation,
      doorway: cloneSnapshot(s.doorway),
      corridor: cloneSnapshot(s.corridor),
      observationMeta: cloneSnapshot(s.observationMeta),
      rawInputs: cloneSnapshot(s.rawInputs),
      tolerances: cloneSnapshot(s.tolerances),
      provenance: cloneSnapshot(s.provenance),
    };
  }

  static subscribe(fn) {
    RoutePlannerApp.listeners.add(fn);
    return () => RoutePlannerApp.listeners.delete(fn);
  }

  static notify() {
    for (const fn of RoutePlannerApp.listeners) {
      try {
        fn(RoutePlannerApp.getEvaluationBundle());
      } catch (err) {
        console.error("Subscriber failed", err);
      }
    }
  }

  static getActiveCase() {
    const s = RoutePlannerApp.state;
    if (s.caseSourceMode === "custom") {
      return s.customCase;
    }
    if (
      !s.peerStatus.supplierConsented ||
      !s.cases.length ||
      !s.activeCaseId
    ) {
      return null;
    }
    return (
      s.cases.find((c) => c.id === s.activeCaseId) ||
      s.cases[0]
    );
  }

  static getEvaluationBundle() {
    const s = RoutePlannerApp.state;
    const activeCase = RoutePlannerApp.getActiveCase();
    const isCustomCase = s.caseSourceMode === "custom";
    const scenario = {
      caseSpec: activeCase,
      orientation: s.orientation,
      doorway: s.doorway,
      corridor: s.corridor,
      tolerances: s.tolerances,
      peerStatus: {
        supplierConsented: isCustomCase ? true : s.peerStatus.supplierConsented,
        venueConsented: s.peerStatus.venueConsented,
      },
    };
    const evaluation = evaluateRoute(scenario);
    const decision = evaluateMeasurementDecision({
      scenario,
      evaluation,
      w2Meta: s.observationMeta?.afterWidthIn ?? null,
    });
    return {
      ...s,
      activeCase,
      evaluation,
      decision,
    };
  }

  static recordTraceEvent(evt) {
    RoutePlannerApp.state.peerTraceEvents.push({
      time: new Date().toISOString(),
      ...evt,
    });
    if (RoutePlannerApp.state.peerTraceEvents.length > 60) {
      RoutePlannerApp.state.peerTraceEvents.shift();
    }
    RoutePlannerApp.notify();
  }

  static page = {
    getState() {
      const b = RoutePlannerApp.getEvaluationBundle();
      return {
        workflowMode: b.workflowMode,
        scenarioMode: b.scenarioMode,
        scenarioLabel: b.scenarioLabel,
        unitSystem: b.unitSystem,
        caseSourceMode: b.caseSourceMode,
        customCase: { ...b.customCase },
        rawInputs: { ...b.rawInputs },
        supplierPeer: { ...b.supplierPeer },
        inferenceMode: { ...b.inferenceMode },
        activeCase: b.activeCase
          ? {
              id: b.activeCase.id,
              name: b.activeCase.name,
              isRealRecord: b.activeCase.isRealRecord,
              isCustom: Boolean(b.activeCase.isCustom),
              lengthIn: b.activeCase.lengthIn ?? null,
              widthIn: b.activeCase.widthIn ?? null,
              heightIn: b.activeCase.heightIn ?? null,
              weightLbs: b.activeCase.weightLbs ?? null,
            }
          : null,
        orientation: b.orientation,
        doorway: { ...b.doorway },
        corridor: { ...b.corridor },
        observationMeta: { ...b.observationMeta },
        tolerances: { ...b.tolerances },
        peerStatus: { ...b.peerStatus },
        provenance: { ...b.provenance },
        decision: b.decision,
        evaluation: {
          assumptions: b.evaluation.assumptions,
          doorwayResult: b.evaluation.doorwayResult,
          turnResult: b.evaluation.turnResult,
          measurementGuidance: b.evaluation.measurementGuidance,
          requiredSpanOverlay: b.evaluation.requiredSpanOverlay,
          pathSummary: b.evaluation.path
            ? {
                strategy: b.evaluation.path.strategy,
                poses: b.evaluation.path.poses.length,
                subStepsChecked: b.evaluation.path.swept.totalSubSteps,
                minClearanceIn: b.evaluation.path.swept.minClearanceIn,
              }
            : null,
        },
        version: b.version,
      };
    },

    catalogIds() {
      return RoutePlannerApp.state.cases.map((c) => c.id);
    },

    selectCase(caseId) {
      const s = RoutePlannerApp.state;
      if (caseId === "custom-user-case") {
        s.caseSourceMode = "custom";
        s.provenance.caseDims = `User-provided custom rigid case (${s.customCase.name}: ${s.customCase.lengthIn ?? "?"}"×${s.customCase.widthIn ?? "?"}"×${s.customCase.heightIn ?? "?"}")`;
        s.version += 1;
        RoutePlannerApp._saveCustomSnapshot();
        RoutePlannerApp.notify();
        return { ok: true, ...RoutePlannerApp.page.getState() };
      }
      const found = s.cases.find((c) => c.id === caseId);
      if (!found) {
        return { ok: false, reason: `Unknown case ID '${caseId}'.`, field: "caseId" };
      }
      s.caseSourceMode = "supplier";
      s.activeCaseId = found.id;
      const fmtD = (v) => (v == null ? "OMITTED" : `${v}"`);
      if (s.peerStatus.supplierConsented) {
        s.provenance.caseDims = `Selected case from ${s.supplierPeer.url}: ${found.name} (${fmtD(found.lengthIn)}×${fmtD(found.widthIn)}×${fmtD(found.heightIn)})`;
      }
      s.version += 1;
      RoutePlannerApp._saveCustomSnapshot();
      RoutePlannerApp.notify();
      return { ok: true, ...RoutePlannerApp.page.getState() };
    },

    setUnitSystem(unit) {
      if (!["in", "cm"].includes(unit)) {
        return { ok: false, reason: `Unsupported unit '${unit}'. Expected 'in' or 'cm'.` };
      }
      RoutePlannerApp.state.unitSystem = unit;
      RoutePlannerApp.state.version += 1;
      RoutePlannerApp._saveCustomSnapshot();
      RoutePlannerApp.notify();
      return { ok: true, ...RoutePlannerApp.page.getState() };
    },

    setCaseSourceMode(mode) {
      if (!["supplier", "custom"].includes(mode)) {
        return { ok: false, reason: `Unsupported case source mode '${mode}'.` };
      }
      const s = RoutePlannerApp.state;
      s.caseSourceMode = mode;
      if (mode === "custom") {
        const c = s.customCase;
        s.provenance.caseDims =
          c.lengthIn != null && c.widthIn != null && c.heightIn != null
            ? `User-provided custom case (${formatLengthInUnit(c.lengthIn, s.unitSystem, s.rawInputs.customLength?.unit === s.unitSystem ? s.rawInputs.customLength.num : null)} × ${formatLengthInUnit(c.widthIn, s.unitSystem, s.rawInputs.customWidth?.unit === s.unitSystem ? s.rawInputs.customWidth.num : null)} × ${formatLengthInUnit(c.heightIn, s.unitSystem, s.rawInputs.customHeight?.unit === s.unitSystem ? s.rawInputs.customHeight.num : null)})`
            : "User-provided custom rigid case (incomplete dimensions — enter Length, Width, Height)";
      } else {
        const cur = s.cases.find((c) => c.id === s.activeCaseId) || s.cases[0];
        if (cur) {
          s.activeCaseId = cur.id;
          const fmtD = (v) => (v == null ? "OMITTED" : `${v}"`);
          s.provenance.caseDims = `Selected case from ${s.supplierPeer.url}: ${cur.name} (${fmtD(cur.lengthIn)}×${fmtD(cur.widthIn)}×${fmtD(cur.heightIn)})`;
        }
      }
      s.version += 1;
      RoutePlannerApp._saveCustomSnapshot();
      RoutePlannerApp.notify();
      return { ok: true, ...RoutePlannerApp.page.getState() };
    },

    updateCustomCase({ length, width, height, lengthIn, widthIn, heightIn, unit, name } = {}) {
      const s = RoutePlannerApp.state;
      const activeUnit = unit || s.unitSystem || "in";
      if (!["in", "cm"].includes(activeUnit)) {
        return { ok: false, reason: `Unsupported unit '${activeUnit}'.` };
      }
      const parseDim = (displayVal, explicitInVal, rawKey, label) => {
        const providedDisplay = displayVal !== undefined;
        const providedIn = explicitInVal !== undefined;
        if (!providedDisplay && !providedIn) return { skip: true };
        const src = providedIn ? explicitInVal : displayVal;
        if (src === null || src === "") return { inVal: null, raw: null };
        const num = Number(src);
        const asIn = providedIn ? num : activeUnit === "cm" ? cmToInches(num) : num;
        if (!Number.isFinite(num) || asIn < 1 || asIn > 600) {
          const minDisp = activeUnit === "cm" ? `${(1 * CM_PER_INCH).toFixed(2)} cm` : '1"';
          const maxDisp = activeUnit === "cm" ? `${(600 * CM_PER_INCH).toFixed(0)} cm` : '600"';
          return { error: `${label} must be between ${minDisp} and ${maxDisp} (or empty for Unknown).` };
        }
        return {
          inVal: asIn,
          raw: providedIn ? { num: asIn, unit: "in" } : { num, unit: activeUnit },
          rawKey,
        };
      };

      const dL = parseDim(length, lengthIn, "customLength", "Custom case length");
      const dW = parseDim(width, widthIn, "customWidth", "Custom case width");
      const dH = parseDim(height, heightIn, "customHeight", "Custom case height");
      for (const d of [dL, dW, dH]) {
        if (d.error) return { ok: false, reason: d.error };
      }

      s.caseSourceMode = "custom";
      if (name != null && String(name).trim()) {
        s.customCase.name = String(name).trim();
      }
      if (!dL.skip) {
        s.customCase.lengthIn = dL.inVal;
        s.rawInputs.customLength = dL.raw;
      }
      if (!dW.skip) {
        s.customCase.widthIn = dW.inVal;
        s.rawInputs.customWidth = dW.raw;
      }
      if (!dH.skip) {
        s.customCase.heightIn = dH.inVal;
        s.rawInputs.customHeight = dH.raw;
      }
      const c = s.customCase;
      const fmtPart = (inVal, raw) =>
        inVal == null ? "Unknown" : formatLengthInUnit(inVal, s.unitSystem, raw?.unit === s.unitSystem ? raw.num : null);
      s.provenance.caseDims = `User-provided custom case (${fmtPart(c.lengthIn, s.rawInputs.customLength)} × ${fmtPart(c.widthIn, s.rawInputs.customWidth)} × ${fmtPart(c.heightIn, s.rawInputs.customHeight)})`;
      s.version += 1;
      RoutePlannerApp._saveCustomSnapshot();
      RoutePlannerApp.notify();
      return { ok: true, ...RoutePlannerApp.page.getState() };
    },

    startMyDelivery({ fresh = false } = {}) {
      if (fresh) {
        RoutePlannerApp._savedCustom = createFreshCustomSnapshot();
      }
      const s = RoutePlannerApp.state;
      const snap = cloneSnapshot(RoutePlannerApp._savedCustom);
      s.workflowMode = "custom";
      s.scenarioMode = "custom-delivery";
      s.scenarioLabel = snap.scenarioLabel;
      s.unitSystem = snap.unitSystem;
      s.caseSourceMode = snap.caseSourceMode;
      s.activeCaseId = snap.activeCaseId;
      s.customCase = snap.customCase;
      s.orientation = snap.orientation;
      s.doorway = snap.doorway;
      s.corridor = snap.corridor;
      s.observationMeta = snap.observationMeta;
      s.rawInputs = snap.rawInputs;
      s.tolerances = snap.tolerances;
      s.provenance = snap.provenance;
      // Do not inherit example peer refusal/historical venue defaults into user's delivery
      if (!s.cases.length && s.supplierPeer.mode === "default-orbus") {
        s.cases = [...STATIC_REAL_CASES, ...SYNTHETIC_TEST_CASES];
      }
      s.peerStatus.venueConsented = true;
      s.peerStatus.venueError = null;
      if (s.caseSourceMode === "custom") {
        s.peerStatus.supplierConsented = true;
        s.peerStatus.supplierError = null;
      }
      s.version += 1;
      RoutePlannerApp.notify();
      return { ok: true, ...RoutePlannerApp.page.getState() };
    },

    startExample(submode = "real-records") {
      RoutePlannerApp._saveCustomSnapshot();
      const s = RoutePlannerApp.state;
      s.workflowMode = "example";
      s.unitSystem = "in";
      s.caseSourceMode = "supplier";
      return RoutePlannerApp.page.setScenarioMode(submode);
    },

    setOrientation(orientation) {
      if (!["flat-casters", "upright-edge"].includes(orientation)) {
        return { ok: false, reason: `Unsupported orientation '${orientation}'.` };
      }
      RoutePlannerApp.state.orientation = orientation;
      RoutePlannerApp.state.version += 1;
      RoutePlannerApp._saveCustomSnapshot();
      RoutePlannerApp.notify();
      return { ok: true, ...RoutePlannerApp.page.getState() };
    },

    setTolerances({ sideClearanceIn, topClearanceIn }) {
      if (sideClearanceIn !== undefined) {
        const v = Number(sideClearanceIn);
        if (!Number.isFinite(v) || v < 0 || v > 12) {
          return { ok: false, reason: "Side clearance tolerance must be between 0 and 12 inches." };
        }
        RoutePlannerApp.state.tolerances.sideClearanceIn = v;
      }
      if (topClearanceIn !== undefined) {
        const v = Number(topClearanceIn);
        if (!Number.isFinite(v) || v < 0 || v > 12) {
          return { ok: false, reason: "Top clearance tolerance must be between 0 and 12 inches." };
        }
        RoutePlannerApp.state.tolerances.topClearanceIn = v;
      }
      RoutePlannerApp.state.version += 1;
      RoutePlannerApp._saveCustomSnapshot();
      RoutePlannerApp.notify();
      return { ok: true, ...RoutePlannerApp.page.getState() };
    },

    setScenarioMode(mode) {
      RoutePlannerApp._saveCustomSnapshot();
      const s = RoutePlannerApp.state;
      const hasExternal = s.supplierPeer.mode === "external-link";
      s.workflowMode = "example";
      s.unitSystem = "in";
      s.caseSourceMode = "supplier";
      s.rawInputs = cloneSnapshot(createFreshCustomSnapshot().rawInputs);
      if (mode === "real-records") {
        s.scenarioMode = "real-records";
        s.scenarioLabel =
          "Real Published Records (Orbus OCF + Historical Albany Capital Center 2023)";
        if (!hasExternal) s.activeCaseId = "ocf";
        s.doorway = { widthIn: 114, heightIn: 92 };
        s.corridor = { approachWidthIn: null, afterWidthIn: null, ceilingHeightIn: null };
        s.observationMeta = { approachWidthIn: null, afterWidthIn: null };
        s.provenance.doorway =
          "Reference snapshot: Historical ACC 2023 Manual (9'6\"×7'8\" = 114\"×92\"); verify via Cognizant peers.";
        s.provenance.approachWidthIn = "Not published in ACC 2023 manual (Missing)";
        s.provenance.afterWidthIn = "Not published in ACC 2023 manual (Missing)";
      } else if (mode === "tabletop") {
        s.scenarioMode = "tabletop";
        s.scenarioLabel =
          "Tabletop Example (Synthetic Test Geometry — Distinct from Your Delivery & Published Docs)";
        // Pre-fill a known approach corridor W1 = 46" and documented doorway, leaving W2 missing
        // so "show me what to measure" highlights the Required clearance line separately from any Observed wall!
        s.doorway = { widthIn: 114, heightIn: 92 };
        s.corridor = { approachWidthIn: 46, afterWidthIn: null, ceilingHeightIn: null };
        s.observationMeta = {
          approachWidthIn: { sourceKind: "preset-test-geometry", sourceLabel: "Tabletop Preset Input", uncertaintyIn: 0 },
          afterWidthIn: null,
        };
        s.provenance.doorway = "Tabletop Example Doorway (114\" × 92\")";
        s.provenance.approachWidthIn = "Tabletop Scenario Input (Test Geometry: 46\")";
        s.provenance.afterWidthIn = "Missing in Tabletop Scenario (Prompting measurement)";
      } else {
        return { ok: false, reason: `Unknown scenario mode '${mode}'.` };
      }
      s.version += 1;
      RoutePlannerApp.notify();
      return { ok: true, ...RoutePlannerApp.page.getState() };
    },

    /**
     * Connect an unfamiliar Case Supplier peer network URL implementing
     * pivotproof-case-supplier/v1. Clears prior supplier cases immediately so no
     * previous supplier's dimensions can be silently reused.
     */
    connectExternalSupplier(rawUrl) {
      let parsed;
      try {
        parsed = new URL(String(rawUrl || "").trim());
      } catch {
        return {
          ok: false,
          reason: `Enter a valid http(s):// network URL (e.g., ${DEPLOYMENT_CONFIG.externalSupplierNetworkUrl}).`,
        };
      }
      if (!["http:", "https:"].includes(parsed.protocol)) {
        return { ok: false, reason: "Supplier network URL must use http:// or https://." };
      }
      const cleanUrl = parsed.href.replace(/\/$/, "");
      const s = RoutePlannerApp.state;
      s.caseSourceMode = "supplier";
      s.supplierPeer = { mode: "external-link", url: cleanUrl };
      s.cases = [];
      s.activeCaseId = null;
      s.peerStatus.supplierConsented = false;
      s.peerStatus.supplierMode = "awaiting-consent";
      s.peerStatus.supplierError = "External supplier connected; awaiting visitor consent and peer fetch.";
      s.peerStatus.supplierPublisher = `${cleanUrl} — Awaiting Consent & Fetch`;
      s.provenance.caseDims = `Cleared prior supplier facts. Ready to query ${cleanUrl} after visitor consent.`;
      s.version += 1;
      RoutePlannerApp.notify();
      return { ok: true, ...RoutePlannerApp.page.getState() };
    },

    useDefaultOrbusSupplier() {
      const s = RoutePlannerApp.state;
      s.caseSourceMode = "supplier";
      s.supplierPeer = { mode: "default-orbus", url: DEPLOYMENT_CONFIG.supplierNetworkUrl };
      s.cases = [...STATIC_REAL_CASES, ...SYNTHETIC_TEST_CASES];
      s.activeCaseId = "ocf";
      s.peerStatus.supplierConsented = true;
      s.peerStatus.supplierMode = "public-reference-snapshot";
      s.peerStatus.supplierError = null;
      s.peerStatus.supplierPublisher = "Orbus OCF Case Adapter (pending live Cognizant peer consent)";
      s.provenance.caseDims =
        "Reference snapshot: Orbus OCF (51\"×39\"×24\"); click Verify via Cognizant Peers for live peer execution.";
      s.version += 1;
      RoutePlannerApp.notify();
      return { ok: true, ...RoutePlannerApp.page.getState() };
    },

    loadPreset(presetId) {
      RoutePlannerApp._saveCustomSnapshot();
      const s = RoutePlannerApp.state;
      s.workflowMode = "example";
      s.unitSystem = "in";
      s.caseSourceMode = "supplier";
      s.cases = [...STATIC_REAL_CASES, ...SYNTHETIC_TEST_CASES];
      s.peerStatus.supplierConsented = true;
      s.peerStatus.venueConsented = true;
      s.peerStatus.supplierError = null;
      s.peerStatus.venueError = null;
      s.tolerances = { sideClearanceIn: 0.5, topClearanceIn: 0.5 };
      s.orientation = "flat-casters";
      s.rawInputs = cloneSnapshot(createFreshCustomSnapshot().rawInputs);

      if (presetId === "real-records") {
        return RoutePlannerApp.page.setScenarioMode("real-records");
      }
      s.scenarioMode = "tabletop";
      s.scenarioLabel = "Tabletop Example (Synthetic Test Geometry — Distinct from Published Venue Docs)";

      if (presetId === "tabletop-one-unknown") {
        s.activeCaseId = "ocf";
        s.doorway = { widthIn: 114, heightIn: 92 };
        s.corridor = { approachWidthIn: 46, afterWidthIn: null, ceilingHeightIn: null };
        s.observationMeta = {
          approachWidthIn: { sourceKind: "preset-test-geometry", sourceLabel: "Tabletop Preset Input", uncertaintyIn: 0 },
          afterWidthIn: null,
        };
        s.provenance.approachWidthIn = "Tabletop Scenario Input (46\")";
        s.provenance.afterWidthIn = "Not observed (Required clearance line shown separately)";
      } else if (presetId === "tabletop-clear-fit") {
        s.activeCaseId = "ocf";
        s.doorway = { widthIn: 114, heightIn: 92 };
        s.corridor = { approachWidthIn: 48, afterWidthIn: 54, ceilingHeightIn: null };
        s.observationMeta = {
          approachWidthIn: { sourceKind: "preset-test-geometry", sourceLabel: "Tabletop Preset Input", uncertaintyIn: 0 },
          afterWidthIn: { sourceKind: "preset-test-geometry", sourceLabel: "Tabletop Preset Input", uncertaintyIn: 0 },
        };
        s.provenance.approachWidthIn = "Tabletop Scenario Input (48\")";
        s.provenance.afterWidthIn = "Tabletop Scenario Input (54\")";
      } else if (presetId === "tabletop-near-boundary") {
        s.activeCaseId = "ocf";
        s.doorway = { widthIn: 114, heightIn: 92 };
        s.corridor = { approachWidthIn: 46, afterWidthIn: 48, ceilingHeightIn: null };
        s.observationMeta = {
          approachWidthIn: { sourceKind: "preset-test-geometry", sourceLabel: "Tabletop Preset Input", uncertaintyIn: 0 },
          afterWidthIn: { sourceKind: "preset-test-geometry", sourceLabel: "Tabletop Preset Input", uncertaintyIn: 0 },
        };
        s.provenance.approachWidthIn = "Tabletop Scenario Input (46\")";
        s.provenance.afterWidthIn = "Tabletop Scenario Input (48\" — near boundary)";
      } else if (presetId === "tabletop-blocked-turn") {
        s.activeCaseId = "ocf";
        s.doorway = { widthIn: 114, heightIn: 92 };
        s.corridor = { approachWidthIn: 44, afterWidthIn: 44, ceilingHeightIn: null };
        s.observationMeta = {
          approachWidthIn: { sourceKind: "preset-test-geometry", sourceLabel: "Tabletop Preset Input", uncertaintyIn: 0 },
          afterWidthIn: { sourceKind: "preset-test-geometry", sourceLabel: "Tabletop Preset Input", uncertaintyIn: 0 },
        };
        s.provenance.approachWidthIn = "Tabletop Scenario Input (44\")";
        s.provenance.afterWidthIn = "Tabletop Scenario Input (44\")";
      } else if (presetId === "tabletop-blocked-door") {
        s.activeCaseId = "ocf";
        s.doorway = { widthIn: 34, heightIn: 92 };
        s.corridor = { approachWidthIn: 54, afterWidthIn: 54, ceilingHeightIn: null };
        s.observationMeta = {
          approachWidthIn: { sourceKind: "preset-test-geometry", sourceLabel: "Tabletop Preset Input", uncertaintyIn: 0 },
          afterWidthIn: { sourceKind: "preset-test-geometry", sourceLabel: "Tabletop Preset Input", uncertaintyIn: 0 },
        };
        s.provenance.doorway = "Tabletop Override Doorway (34\" × 92\")";
        s.provenance.approachWidthIn = "Tabletop Scenario Input (54\")";
        s.provenance.afterWidthIn = "Tabletop Scenario Input (54\")";
      } else if (presetId === "tabletop-two-unknowns") {
        s.activeCaseId = "ocf";
        s.doorway = { widthIn: 114, heightIn: 92 };
        s.corridor = { approachWidthIn: null, afterWidthIn: null, ceilingHeightIn: null };
        s.observationMeta = { approachWidthIn: null, afterWidthIn: null };
        s.provenance.approachWidthIn = "Missing (Preserved until measured)";
        s.provenance.afterWidthIn = "Missing (Preserved until measured)";
      } else {
        return { ok: false, reason: `Unknown preset '${presetId}'.` };
      }

      s.version += 1;
      RoutePlannerApp.notify();
      return { ok: true, ...RoutePlannerApp.page.getState() };
    },

    /**
     * Update only the explicitly provided measurements. Preserves any other
     * unknown (`null`) dimensions untouched!
     * Supports unit = "in" (default) or "cm" via explicit rawDisplayValues,
     * converting into canonical inches without lossy rounding.
     */
    updateMeasurement({
      approachWidthIn,
      afterWidthIn,
      doorWidthIn,
      doorHeightIn,
      ceilingHeightIn,
      unit = "in",
      approachWidth,
      afterWidth,
      doorWidth,
      doorHeight,
      sourceKind = "coordinator-manual-in",
      sourceLabel = null,
      uncertaintyIn = null,
      rawInputLabel = null,
    }) {
      const s = RoutePlannerApp.state;
      const effectiveLabel =
        sourceLabel ||
        (s.workflowMode === "custom"
          ? "User-provided measurement"
          : "Manual modeled-inch input");
      const validateOpt = (inVal, dispVal, rawKey, label) => {
        const useDisp = inVal === undefined && dispVal !== undefined;
        if (inVal === undefined && dispVal === undefined) return { skip: true };
        const rawCandidate = useDisp ? dispVal : inVal;
        if (rawCandidate === null || rawCandidate === "") return { value: null, raw: null, rawKey };
        const num = Number(rawCandidate);
        const convIn = useDisp && unit === "cm" ? cmToInches(num) : num;
        if (
          !Number.isFinite(num) ||
          convIn < SUPPORTED_CORRIDOR_DOMAIN.minIn ||
          convIn > SUPPORTED_CORRIDOR_DOMAIN.maxIn
        ) {
          return {
            error: `${label} must be between ${SUPPORTED_CORRIDOR_DOMAIN.minIn} and ${SUPPORTED_CORRIDOR_DOMAIN.maxIn} inches (or empty for Unknown).`,
          };
        }
        return {
          value: convIn,
          raw: useDisp ? { num, unit } : { num, unit: "in" },
          rawKey,
        };
      };

      const vW1 = validateOpt(approachWidthIn, approachWidth, "approachWidthIn", "Hallway before the turn");
      const vW2 = validateOpt(afterWidthIn, afterWidth, "afterWidthIn", "Hallway after the turn");
      const vDW = validateOpt(doorWidthIn, doorWidth, "doorWidthIn", "Doorway clear width");
      const vDH = validateOpt(doorHeightIn, doorHeight, "doorHeightIn", "Doorway clear height");
      const vCH = validateOpt(ceilingHeightIn, undefined, null, "Ceiling height");

      for (const v of [vW1, vW2, vDW, vDH, vCH]) {
        if (v.error) return { ok: false, reason: v.error };
      }

      if (!vW1.skip) {
        s.corridor.approachWidthIn = vW1.value;
        s.rawInputs.approachWidthIn = vW1.raw;
        s.observationMeta.approachWidthIn =
          vW1.value === null
            ? null
            : { sourceKind, sourceLabel: effectiveLabel, uncertaintyIn: Number(uncertaintyIn) || 0, rawInputLabel };
        s.provenance.approachWidthIn =
          vW1.value === null
            ? "Blank — Unknown (Not measured)"
            : `${effectiveLabel}: ${vW1.raw?.unit === "cm" ? `${vW1.raw.num} cm (` : ""}${formatInches(vW1.value)}${vW1.raw?.unit === "cm" ? ")" : ""}${uncertaintyIn ? ` (±${uncertaintyIn.toFixed(2)}")` : ""}`;
      }
      if (!vW2.skip) {
        const effUnc = uncertaintyIn != null && Number.isFinite(Number(uncertaintyIn)) ? Number(uncertaintyIn) : null;
        s.corridor.afterWidthIn = vW2.value;
        s.rawInputs.afterWidthIn = vW2.raw;
        s.observationMeta.afterWidthIn =
          vW2.value === null
            ? null
            : { sourceKind, sourceLabel: effectiveLabel, uncertaintyIn: effUnc, rawInputLabel };
        s.provenance.afterWidthIn =
          vW2.value === null
            ? "Blank — Unknown (Not measured)"
            : `${effectiveLabel}: ${vW2.raw?.unit === "cm" ? `${vW2.raw.num} cm (` : ""}${formatBoundInches(vW2.value, "exact")}${vW2.raw?.unit === "cm" ? ")" : ""}${effUnc ? ` (±${Number(effUnc.toFixed(4))}")` : " (unspecified uncertainty)"}`;
      }
      if (!vDW.skip) {
        s.doorway.widthIn = vDW.value;
        s.rawInputs.doorWidthIn = vDW.raw;
        s.provenance.doorway =
          vDW.value === null
            ? "Doorway width cleared to Unknown"
            : `${effectiveLabel}: ${formatLengthInUnit(s.doorway.widthIn, s.unitSystem, s.rawInputs.doorWidthIn?.unit === s.unitSystem ? s.rawInputs.doorWidthIn.num : null)} × ${formatLengthInUnit(s.doorway.heightIn, s.unitSystem, s.rawInputs.doorHeightIn?.unit === s.unitSystem ? s.rawInputs.doorHeightIn.num : null)}`;
      }
      if (!vDH.skip) {
        s.doorway.heightIn = vDH.value;
        s.rawInputs.doorHeightIn = vDH.raw;
        s.provenance.doorway =
          vDH.value === null
            ? "Doorway height cleared to Unknown"
            : `${effectiveLabel}: ${formatLengthInUnit(s.doorway.widthIn, s.unitSystem, s.rawInputs.doorWidthIn?.unit === s.unitSystem ? s.rawInputs.doorWidthIn.num : null)} × ${formatLengthInUnit(s.doorway.heightIn, s.unitSystem, s.rawInputs.doorHeightIn?.unit === s.unitSystem ? s.rawInputs.doorHeightIn.num : null)}`;
      }
      if (!vCH.skip) {
        s.corridor.ceilingHeightIn = vCH.value;
      }

      s.version += 1;
      RoutePlannerApp._saveCustomSnapshot();
      RoutePlannerApp.notify();
      return { ok: true, ...RoutePlannerApp.page.getState() };
    },

    /**
     * Apply live facts or denial status returned by the two Cognizant peer networks.
     */
    applyPeerFacts({ supplier, venue }) {
      const s = RoutePlannerApp.state;
      const now = new Date().toISOString();
      s.peerStatus.lastPeerSyncAt = now;

      if (supplier) {
        s.caseSourceMode = "supplier";
        const peerUrl = s.supplierPeer.url;
        const isExternal = s.supplierPeer.mode === "external-link";
        if (supplier.consented) {
          s.peerStatus.supplierConsented = true;
          s.peerStatus.supplierMode = "cognizant-peer-verified";
          s.peerStatus.supplierError = null;
          const pubName = supplier.data?.publisher || (isExternal ? "external_case_supplier" : "orbus_case_adapter");
          const adapterNote = supplier.data?.adapterNotice || "Team-operated adapter";
          s.peerStatus.supplierPublisher = `${pubName} (${peerUrl}) — ${adapterNote} [CONSENTED]`;
          const peerCases = supplier.data?.cases;
          if (Array.isArray(peerCases) && peerCases.length > 0) {
            const mapped = peerCases.map((c) => ({
              ...c,
              lengthIn: typeof c.lengthIn === "number" && Number.isFinite(c.lengthIn) ? c.lengthIn : null,
              widthIn: typeof c.widthIn === "number" && Number.isFinite(c.widthIn) ? c.widthIn : null,
              heightIn: typeof c.heightIn === "number" && Number.isFinite(c.heightIn) ? c.heightIn : null,
              isRealRecord: typeof c.isRealRecord === "boolean" ? c.isRealRecord : c.recordType === "published-product-spec",
              recordType: c.recordType || (isExternal ? "team-operated-external-catalog" : "published-product-spec"),
            }));
            s.cases = isExternal ? mapped : [...mapped, ...SYNTHETIC_TEST_CASES];
            if (!s.cases.some((c) => c.id === s.activeCaseId)) {
              s.activeCaseId = mapped[0].id;
            }
            const cur = RoutePlannerApp.getActiveCase();
            const fmtD = (v) => (v == null ? "OMITTED" : `${v}"`);
            s.provenance.caseDims = `Consented peer fetch from ${pubName} at ${peerUrl} (${cur.name}: ${fmtD(cur.lengthIn)}×${fmtD(cur.widthIn)}×${fmtD(cur.heightIn)}) at ${now}`;
          } else {
            if (isExternal) {
              s.cases = [];
              s.activeCaseId = null;
            }
            s.provenance.caseDims = `Consented peer response from ${pubName} returned no valid cases at ${now}`;
          }
        } else {
          // Clear previously fetched/snapshot cases so declined or unavailable supplier data cannot be replaced by stale results
          s.cases = s.scenarioMode === "tabletop" ? [...SYNTHETIC_TEST_CASES] : [];
          s.activeCaseId = s.cases.length ? s.cases[0].id : null;
          s.peerStatus.supplierConsented = false;
          s.peerStatus.supplierMode = supplier.declined ? "cognizant-peer-declined" : "cognizant-peer-unavailable";
          s.peerStatus.supplierError =
            supplier.error ||
            (supplier.declined
              ? "Visitor declined Case Supplier peer consent."
              : "Case Supplier peer network was unavailable or unreachable.");
          const failTag = supplier.declined ? "DECLINED / UNRESOLVED" : "UNAVAILABLE / UNRESOLVED";
          s.peerStatus.supplierPublisher = `${peerUrl} — ${failTag}`;
          s.provenance.caseDims = `UNRESOLVED — ${s.peerStatus.supplierError}`;
        }
      }

      if (venue) {
        if (venue.consented) {
          s.peerStatus.venueConsented = true;
          s.peerStatus.venueMode = "cognizant-peer-verified";
          s.peerStatus.venueError = null;
          s.peerStatus.venuePublisher =
            `acc_venue_adapter (${DEPLOYMENT_CONFIG.venueNetworkUrl}) — Team-operated historical 2023 adapter [CONSENTED]`;
          const v = venue.data?.venue;
          const dw = v?.doorway || (venue.data?.doorWidthIn != null ? { widthIn: venue.data.doorWidthIn, heightIn: venue.data.doorHeightIn } : null);
          if (dw) {
            s.doorway = {
              widthIn: dw.widthIn ?? null,
              heightIn: dw.heightIn ?? null,
            };
            s.provenance.doorway = `Consented peer fetch from acc_venue_adapter (HISTORICAL 2023: ${formatInches(s.doorway.widthIn)} × ${formatInches(s.doorway.heightIn)}) at ${now}`;
          }
          // Preserve missing corridor dimensions if venue doesn't publish them
          if (v?.corridor && s.scenarioMode === "real-records") {
            s.corridor.approachWidthIn = v.corridor.approachWidthIn ?? null;
            s.corridor.afterWidthIn = v.corridor.afterWidthIn ?? null;
            s.corridor.ceilingHeightIn = v.corridor.ceilingHeightIn ?? null;
            if (s.corridor.approachWidthIn == null) {
              s.provenance.approachWidthIn = "Not published by acc_venue_adapter (Missing in 2023 manual)";
            }
            if (s.corridor.afterWidthIn == null) {
              s.provenance.afterWidthIn = "Not published by acc_venue_adapter (Missing in 2023 manual)";
            }
          }
        } else {
          s.doorway = { widthIn: null, heightIn: null };
          s.peerStatus.venueConsented = false;
          s.peerStatus.venueMode = venue.declined ? "cognizant-peer-declined" : "cognizant-peer-unavailable";
          s.peerStatus.venueError =
            venue.error ||
            (venue.declined
              ? "Visitor declined Receiving Venue peer consent."
              : "Receiving Venue peer network was unavailable or unreachable.");
          const failTag = venue.declined ? "DECLINED / UNRESOLVED" : "UNAVAILABLE / UNRESOLVED";
          s.peerStatus.venuePublisher = `acc_venue_adapter (${DEPLOYMENT_CONFIG.venueOrigin}) — ${failTag}`;
          s.provenance.doorway = `UNRESOLVED — ${s.peerStatus.venueError}`;
        }
      }

      s.version += 1;
      RoutePlannerApp.notify();
      return { ok: true, ...RoutePlannerApp.page.getState() };
    },

    checkReset() {
      const s = RoutePlannerApp.state;
      return {
        ok: true,
        scenarioMode: s.scenarioMode,
        activeCaseId: s.activeCaseId,
        version: s.version,
      };
    },

    resetState() {
      RoutePlannerApp._savedCustom = createFreshCustomSnapshot();
      RoutePlannerApp.state.supplierPeer = {
        mode: "default-orbus",
        url: DEPLOYMENT_CONFIG.supplierNetworkUrl,
      };
      RoutePlannerApp.state.peerStatus = {
        supplierConsented: true,
        venueConsented: true,
        supplierMode: "public-reference-snapshot",
        venueMode: "public-reference-snapshot",
        supplierError: null,
        venueError: null,
        supplierPublisher: "Orbus OCF Case Adapter (pending live Cognizant peer consent)",
        venuePublisher: "User-provided route measurements (or verify venue peer)",
        lastPeerSyncAt: null,
      };
      RoutePlannerApp.state.cases = [...STATIC_REAL_CASES, ...SYNTHETIC_TEST_CASES];
      RoutePlannerApp.state.peerTraceEvents = [];
      return RoutePlannerApp.page.startMyDelivery({ fresh: true });
    },
  };
}
