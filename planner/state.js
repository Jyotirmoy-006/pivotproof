import {
  evaluateMeasurementDecision,
  evaluateRoute,
  formatBoundInches,
  formatInches,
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

export class RoutePlannerApp {
  static listeners = new Set();

  static state = {
    scenarioMode: "real-records", // "real-records" | "tabletop"
    scenarioLabel: "Real Published Records (Orbus OCF + Historical Albany Capital Center 2023)",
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
      widthIn: 114,
      heightIn: 92,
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
      venuePublisher: "Albany Capital Center Venue Adapter (Historical 2023 — pending live Cognizant peer consent)",
      lastPeerSyncAt: null,
    },
    provenance: {
      caseDims: "Reference snapshot: Orbus OCF (51\"×39\"×24\"); click Verify via Cognizant Peers for live peer execution.",
      doorway: "Reference snapshot: Historical ACC 2023 Manual (9'6\"×7'8\" = 114\"×92\"); click Verify via Cognizant Peers.",
      approachWidthIn: "Not published in ACC 2023 manual (Missing)",
      afterWidthIn: "Not published in ACC 2023 manual (Missing)",
    },
    peerTraceEvents: [],
    version: 1,
  };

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
    if (
      !RoutePlannerApp.state.peerStatus.supplierConsented ||
      !RoutePlannerApp.state.cases.length ||
      !RoutePlannerApp.state.activeCaseId
    ) {
      return null;
    }
    return (
      RoutePlannerApp.state.cases.find((c) => c.id === RoutePlannerApp.state.activeCaseId) ||
      RoutePlannerApp.state.cases[0]
    );
  }

  static getEvaluationBundle() {
    const s = RoutePlannerApp.state;
    const activeCase = RoutePlannerApp.getActiveCase();
    const scenario = {
      caseSpec: activeCase,
      orientation: s.orientation,
      doorway: s.doorway,
      corridor: s.corridor,
      tolerances: s.tolerances,
      peerStatus: {
        supplierConsented: s.peerStatus.supplierConsented,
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
        scenarioMode: b.scenarioMode,
        scenarioLabel: b.scenarioLabel,
        supplierPeer: { ...b.supplierPeer },
        inferenceMode: { ...b.inferenceMode },
        activeCase: b.activeCase
          ? {
              id: b.activeCase.id,
              name: b.activeCase.name,
              isRealRecord: b.activeCase.isRealRecord,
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
      const found = RoutePlannerApp.state.cases.find((c) => c.id === caseId);
      if (!found) {
        return { ok: false, reason: `Unknown case ID '${caseId}'.`, field: "caseId" };
      }
      RoutePlannerApp.state.activeCaseId = found.id;
      const fmtD = (v) => (v == null ? "OMITTED" : `${v}"`);
      if (RoutePlannerApp.state.peerStatus.supplierConsented) {
        RoutePlannerApp.state.provenance.caseDims = `Selected case from ${RoutePlannerApp.state.supplierPeer.url}: ${found.name} (${fmtD(found.lengthIn)}×${fmtD(found.widthIn)}×${fmtD(found.heightIn)})`;
      }
      RoutePlannerApp.state.version += 1;
      RoutePlannerApp.notify();
      return { ok: true, ...RoutePlannerApp.page.getState() };
    },

    setOrientation(orientation) {
      if (!["flat-casters", "upright-edge"].includes(orientation)) {
        return { ok: false, reason: `Unsupported orientation '${orientation}'.` };
      }
      RoutePlannerApp.state.orientation = orientation;
      RoutePlannerApp.state.version += 1;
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
      RoutePlannerApp.notify();
      return { ok: true, ...RoutePlannerApp.page.getState() };
    },

    setScenarioMode(mode) {
      const hasExternal = RoutePlannerApp.state.supplierPeer.mode === "external-link";
      if (mode === "real-records") {
        RoutePlannerApp.state.scenarioMode = "real-records";
        RoutePlannerApp.state.scenarioLabel =
          "Real Published Records (Orbus OCF + Historical Albany Capital Center 2023)";
        if (!hasExternal) RoutePlannerApp.state.activeCaseId = "ocf";
        RoutePlannerApp.state.doorway = { widthIn: 114, heightIn: 92 };
        RoutePlannerApp.state.corridor = { approachWidthIn: null, afterWidthIn: null, ceilingHeightIn: null };
        RoutePlannerApp.state.observationMeta = { approachWidthIn: null, afterWidthIn: null };
        RoutePlannerApp.state.provenance.approachWidthIn = "Not published in ACC 2023 manual (Missing)";
        RoutePlannerApp.state.provenance.afterWidthIn = "Not published in ACC 2023 manual (Missing)";
      } else if (mode === "tabletop") {
        RoutePlannerApp.state.scenarioMode = "tabletop";
        RoutePlannerApp.state.scenarioLabel =
          "Tabletop Scenario (Test Geometry — Distinct from Published Venue Docs)";
        // Pre-fill a known approach corridor W1 = 46" and documented doorway, leaving W2 missing
        // so "show me what to measure" highlights the Required clearance line separately from any Observed wall!
        RoutePlannerApp.state.doorway = { widthIn: 114, heightIn: 92 };
        RoutePlannerApp.state.corridor = { approachWidthIn: 46, afterWidthIn: null, ceilingHeightIn: null };
        RoutePlannerApp.state.observationMeta = {
          approachWidthIn: { sourceKind: "preset-test-geometry", sourceLabel: "Tabletop Preset Input", uncertaintyIn: 0 },
          afterWidthIn: null,
        };
        RoutePlannerApp.state.provenance.approachWidthIn = "Tabletop Scenario Input (Test Geometry: 46\")";
        RoutePlannerApp.state.provenance.afterWidthIn = "Missing in Tabletop Scenario (Prompting measurement)";
      } else {
        return { ok: false, reason: `Unknown scenario mode '${mode}'.` };
      }
      RoutePlannerApp.state.version += 1;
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
      const s = RoutePlannerApp.state;
      s.cases = [...STATIC_REAL_CASES, ...SYNTHETIC_TEST_CASES];
      s.peerStatus.supplierConsented = true;
      s.peerStatus.venueConsented = true;
      s.peerStatus.supplierError = null;
      s.peerStatus.venueError = null;
      s.tolerances = { sideClearanceIn: 0.5, topClearanceIn: 0.5 };
      s.orientation = "flat-casters";

      if (presetId === "real-records") {
        return RoutePlannerApp.page.setScenarioMode("real-records");
      }
      s.scenarioMode = "tabletop";
      s.scenarioLabel = "Tabletop Scenario (Test Geometry — Distinct from Published Venue Docs)";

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
     */
    updateMeasurement({
      approachWidthIn,
      afterWidthIn,
      doorWidthIn,
      doorHeightIn,
      ceilingHeightIn,
      sourceKind = "coordinator-manual-in",
      sourceLabel = "Manual modeled-inch input",
      uncertaintyIn = null,
      rawInputLabel = null,
    }) {
      const s = RoutePlannerApp.state;
      const validateOpt = (val, label) => {
        if (val === undefined) return { skip: true };
        if (val === null || val === "") return { value: null };
        const num = Number(val);
        if (
          !Number.isFinite(num) ||
          num < SUPPORTED_CORRIDOR_DOMAIN.minIn ||
          num > SUPPORTED_CORRIDOR_DOMAIN.maxIn
        ) {
          return {
            error: `${label} must be between ${SUPPORTED_CORRIDOR_DOMAIN.minIn} and ${SUPPORTED_CORRIDOR_DOMAIN.maxIn} inches (or empty for Unknown).`,
          };
        }
        return { value: num };
      };

      const vW1 = validateOpt(approachWidthIn, "Approach corridor width (W1)");
      const vW2 = validateOpt(afterWidthIn, "Turn corridor width (W2)");
      const vDW = validateOpt(doorWidthIn, "Doorway clear width");
      const vDH = validateOpt(doorHeightIn, "Doorway clear height");
      const vCH = validateOpt(ceilingHeightIn, "Ceiling height");

      for (const v of [vW1, vW2, vDW, vDH, vCH]) {
        if (v.error) return { ok: false, reason: v.error };
      }

      if (!vW1.skip) {
        s.corridor.approachWidthIn = vW1.value;
        s.observationMeta.approachWidthIn =
          vW1.value === null
            ? null
            : { sourceKind, sourceLabel, uncertaintyIn: Number(uncertaintyIn) || 0, rawInputLabel };
        s.provenance.approachWidthIn =
          vW1.value === null
            ? "Cleared to Unknown (Not observed)"
            : `${sourceLabel}: ${formatInches(vW1.value)}${uncertaintyIn ? ` (±${uncertaintyIn.toFixed(2)}")` : ""}`;
      }
      if (!vW2.skip) {
        const effUnc = uncertaintyIn != null && Number.isFinite(Number(uncertaintyIn)) ? Number(uncertaintyIn) : null;
        s.corridor.afterWidthIn = vW2.value;
        s.observationMeta.afterWidthIn =
          vW2.value === null
            ? null
            : { sourceKind, sourceLabel, uncertaintyIn: effUnc, rawInputLabel };
        s.provenance.afterWidthIn =
          vW2.value === null
            ? "Cleared to Unknown (Not observed)"
            : `${sourceLabel}: ${formatBoundInches(vW2.value, "exact")}${effUnc ? ` (±${Number(effUnc.toFixed(4))}")` : " (unspecified uncertainty)"}`;
      }
      if (!vDW.skip) {
        s.doorway.widthIn = vDW.value;
        s.provenance.doorway =
          vDW.value === null
            ? "Doorway width cleared to Unknown"
            : `Coordinator / Scenario Doorway (${formatInches(s.doorway.widthIn)} × ${formatInches(s.doorway.heightIn)})`;
      }
      if (!vDH.skip) {
        s.doorway.heightIn = vDH.value;
        s.provenance.doorway =
          vDH.value === null
            ? "Doorway height cleared to Unknown"
            : `Coordinator / Scenario Doorway (${formatInches(s.doorway.widthIn)} × ${formatInches(s.doorway.heightIn)})`;
      }
      if (!vCH.skip) {
        s.corridor.ceilingHeightIn = vCH.value;
      }

      // If any tabletop corridor dimension is entered, label mode cleanly if still in real-records
      if (s.scenarioMode === "real-records" && (s.corridor.approachWidthIn != null || s.corridor.afterWidthIn != null)) {
        s.scenarioMode = "tabletop";
        s.scenarioLabel = "Tabletop / Coordinator Measurement Overlay (Distinct from Published Venue Docs)";
      }

      s.version += 1;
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
        venuePublisher: "Albany Capital Center Venue Adapter (Historical 2023 — pending live Cognizant peer consent)",
        lastPeerSyncAt: null,
      };
      RoutePlannerApp.state.cases = [...STATIC_REAL_CASES, ...SYNTHETIC_TEST_CASES];
      RoutePlannerApp.state.peerTraceEvents = [];
      return RoutePlannerApp.page.setScenarioMode("real-records");
    },
  };
}
