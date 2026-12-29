import {
  evaluateMeasurementDecision,
  evaluateRoute,
  formatBoundInches,
  formatInches,
  OUTCOME,
  SUPPORTED_CORRIDOR_DOMAIN,
} from "./geometry.js";
import { DEPLOYMENT_CONFIG } from "./deployment-config.js";
import {
  buildSessionSnapshot,
  clearSessionFromStorage,
  getSessionStorage,
  parseSessionPayload,
  readSessionFromStorage,
  saveSessionToStorage,
  sessionNeedsPeerReverification,
  sessionPeerOrigins,
  SESSION_SCHEMA,
  SESSION_STORAGE_KEY,
} from "./session.js";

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

function venueNetworkFromUrl(rawUrl) {
  try {
    const parts = new URL(rawUrl).pathname.split("/").filter(Boolean);
    return parts[parts.length - 1] || "venue_adapter";
  } catch {
    return "venue_adapter";
  }
}

function defaultVenueOption() {
  const network = venueNetworkFromUrl(DEPLOYMENT_CONFIG.venueNetworkUrl);
  return {
    network,
    origin: DEPLOYMENT_CONFIG.venueOrigin,
    url: DEPLOYMENT_CONFIG.venueNetworkUrl,
    label: REAL_VENUE_RECORD.name,
    frontMan: `${network}_specialist`,
    isDefault: true,
  };
}

function configuredVenueOptions() {
  const options = [defaultVenueOption()];
  const seen = new Set(options.map((option) => option.network));
  for (const venue of DEPLOYMENT_CONFIG.additionalVenues || []) {
    if (!venue?.network || seen.has(venue.network)) continue;
    seen.add(venue.network);
    options.push({
      network: venue.network,
      origin: venue.origin || (() => {
        try {
          return new URL(venue.url).origin;
        } catch {
          return "";
        }
      })(),
      url: venue.url,
      label: venue.label || `${venue.network} (Team-Operated Venue Adapter)`,
      frontMan: venue.frontMan,
      isDefault: false,
    });
  }
  return options;
}

function venueIdentityKey(network, url) {
  return `${network || ""}|${url || ""}`;
}

function clearVenueDerivedState(state, reason) {
  state.doorway = { widthIn: null, heightIn: null };
  state.corridor = { approachWidthIn: null, afterWidthIn: null, ceilingHeightIn: null };
  state.observationMeta = { approachWidthIn: null, afterWidthIn: null };
  state.provenance.doorway = reason;
  state.provenance.approachWidthIn = reason;
  state.provenance.afterWidthIn = reason;
  state.peerStatus.venueConsented = false;
  state.peerStatus.venueMode = "awaiting-consent";
  state.peerStatus.venueVerifiedThisSession = false;
}

function clearPeerSourcedCorridor(state, reason) {
  for (const key of ["approachWidthIn", "afterWidthIn"]) {
    const peerSourced =
      state.observationMeta?.[key]?.sourceKind === "cognizant-peer" ||
      String(state.provenance?.[key] || "").startsWith("Consented peer fetch from ");
    if (!peerSourced) continue;
    state.corridor[key] = null;
    state.observationMeta[key] = null;
    state.provenance[key] = reason;
  }
}

function recordLabelForType(recordType) {
  if (!recordType) return null;
  if (recordType === "historical") return "HISTORICAL record";
  if (recordType === "current") return "CURRENT record";
  return recordType;
}

export class RoutePlannerApp {
  static listeners = new Set();

  static pendingSavedSession = null;

  static state = {
    scenarioMode: "real-records", // "real-records" | "tabletop"
    scenarioLabel: "Real Published Records (Orbus OCF + Historical Albany Capital Center 2023)",
    venueSelection: defaultVenueOption().network,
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
      venueNetwork: defaultVenueOption().network,
      venueUrl: DEPLOYMENT_CONFIG.venueNetworkUrl,
      venueName: REAL_VENUE_RECORD.name,
      venueRecordType: "historical",
      venueRecordLabel: REAL_VENUE_RECORD.historicalLabel,
      venueHistorical: true,
      venueAdapterNotice: "Team-operated venue adapter",
      supplierVerifiedThisSession: true,
      venueVerifiedThisSession: true,
      verificationFreshness: "not-required",
      lastPeerSyncAt: null,
    },
    provenance: {
      caseDims: "Reference snapshot: Orbus OCF (51\"×39\"×24\"); click Verify via Cognizant Peers for live peer execution.",
      doorway: "Reference snapshot: Historical ACC 2023 Manual (9'6\"×7'8\" = 114\"×92\"); click Verify via Cognizant Peers.",
      approachWidthIn: "Not published in ACC 2023 manual (Missing)",
      afterWidthIn: "Not published in ACC 2023 manual (Missing)",
    },
    peerTraceEvents: [],
    session: {
      schema: SESSION_SCHEMA,
      storageKey: SESSION_STORAGE_KEY,
      storageAvailable: false,
      autoSaveEnabled: false,
      savedAt: null,
      pendingSavedAt: null,
      restoredAt: null,
      source: null,
      livePeerVerificationRequired: false,
      livePeerVerificationAt: null,
      peerOrigins: [],
      lastError: null,
    },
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
    if (RoutePlannerApp.state.session.autoSaveEnabled) {
      RoutePlannerApp.persistSession({ silent: true });
    }
  }

  /**
   * Detect a saved session without applying it. Autosave stays paused until the
   * visitor resumes or discards it, so a fresh page load cannot overwrite it.
   */
  static initSession() {
    const storage = getSessionStorage();
    const s = RoutePlannerApp.state.session;
    s.storageAvailable = Boolean(storage);
    const saved = readSessionFromStorage(storage);
    if (saved.ok) {
      RoutePlannerApp.pendingSavedSession = saved.snapshot;
      s.pendingSavedAt = saved.snapshot.savedAt || null;
      s.savedAt = s.pendingSavedAt;
      s.autoSaveEnabled = false;
      s.lastError = null;
    } else {
      RoutePlannerApp.pendingSavedSession = null;
      s.pendingSavedAt = null;
      s.autoSaveEnabled = Boolean(storage);
      s.lastError = storage && saved.reason && saved.reason !== "No saved session found." ? saved.reason : null;
    }
    return {
      ok: true,
      storageAvailable: Boolean(storage),
      hasSavedSession: Boolean(saved.ok),
      savedAt: s.pendingSavedAt,
      reason: saved.reason || null,
    };
  }

  static persistSession({ silent = false } = {}) {
    const s = RoutePlannerApp.state.session;
    const storage = getSessionStorage();
    s.storageAvailable = Boolean(storage);
    if (!storage) {
      s.lastError = "localStorage is unavailable in this browser context.";
      return { ok: false, reason: s.lastError };
    }
    const snapshot = buildSessionSnapshot(RoutePlannerApp.state);
    const res = saveSessionToStorage(storage, snapshot);
    if (res.ok) {
      s.savedAt = snapshot.savedAt;
      s.lastError = null;
    } else if (!silent) {
      s.lastError = res.reason;
    }
    return res;
  }

  static applySessionSnapshot(snapshot, { source = "import" } = {}) {
    const s = RoutePlannerApp.state;
    const now = new Date().toISOString();
    s.scenarioMode = snapshot.scenarioMode;
    s.scenarioLabel = snapshot.scenarioLabel || s.scenarioLabel;
    s.cases = Array.isArray(snapshot.cases) ? snapshot.cases : s.cases;
    s.activeCaseId =
      snapshot.activeCaseId && s.cases.some((c) => c.id === snapshot.activeCaseId)
        ? snapshot.activeCaseId
        : s.cases[0]?.id ?? null;
    s.supplierPeer = { ...s.supplierPeer, ...(snapshot.supplierPeer || {}) };
    s.orientation = snapshot.orientation;
    s.doorway = {
      widthIn: snapshot.doorway?.widthIn ?? null,
      heightIn: snapshot.doorway?.heightIn ?? null,
    };
    s.corridor = {
      approachWidthIn: snapshot.corridor?.approachWidthIn ?? null,
      afterWidthIn: snapshot.corridor?.afterWidthIn ?? null,
      ceilingHeightIn: snapshot.corridor?.ceilingHeightIn ?? null,
    };
    s.observationMeta = {
      approachWidthIn: snapshot.observationMeta?.approachWidthIn ?? null,
      afterWidthIn: snapshot.observationMeta?.afterWidthIn ?? null,
    };
    s.tolerances = {
      sideClearanceIn: Number(snapshot.tolerances?.sideClearanceIn ?? 0.5),
      topClearanceIn: Number(snapshot.tolerances?.topClearanceIn ?? 0.5),
    };
    s.peerStatus = { ...snapshot.peerStatus };
    const options = configuredVenueOptions();
    const restoredVenue =
      options.find((option) => option.network === s.peerStatus.venueNetwork) ||
      options.find((option) => option.network === snapshot.venueSelection) ||
      options[0];
    s.venueSelection = restoredVenue.network;
    s.peerStatus.venueNetwork = s.peerStatus.venueNetwork || restoredVenue.network;
    s.peerStatus.venueUrl = s.peerStatus.venueUrl || restoredVenue.url;
    s.peerStatus.venueName = s.peerStatus.venueName || restoredVenue.label;
    s.provenance = { ...snapshot.provenance };
    s.peerTraceEvents = [];

    const needsReverify = sessionNeedsPeerReverification(snapshot);
    s.peerStatus.supplierVerifiedThisSession = !needsReverify;
    s.peerStatus.venueVerifiedThisSession = !needsReverify;
    s.session.restoredAt = now;
    s.session.savedAt = snapshot.savedAt || null;
    s.session.pendingSavedAt = null;
    s.session.source = source;
    s.session.livePeerVerificationRequired = needsReverify;
    s.session.livePeerVerificationAt = null;
    s.session.peerOrigins = sessionPeerOrigins(snapshot);
    s.session.lastError = null;
    s.peerStatus.verificationFreshness = needsReverify ? "restored-unverified" : "not-required";
    s.version += 1;
    return { ok: true, needsReverify, peerOrigins: s.session.peerOrigins };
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

  static getVenueOptions() {
    return configuredVenueOptions();
  }

  static getSelectedVenue() {
    const options = configuredVenueOptions();
    return options.find((option) => option.network === RoutePlannerApp.state.venueSelection) || options[0];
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
      deployment: {
        additionalVenues: DEPLOYMENT_CONFIG.additionalVenues || [],
      },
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
        venueSelection: b.venueSelection,
        selectedVenue: RoutePlannerApp.getSelectedVenue(),
        venueOptions: configuredVenueOptions().map(({ network, label, url, isDefault }) => ({
          network,
          label,
          url,
          isDefault,
        })),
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
        deployment: { ...b.deployment },
        session: {
          schema: b.session?.schema,
          storageAvailable: Boolean(b.session?.storageAvailable),
          autoSaveEnabled: Boolean(b.session?.autoSaveEnabled),
          savedAt: b.session?.savedAt ?? null,
          pendingSavedAt: b.session?.pendingSavedAt ?? null,
          restoredAt: b.session?.restoredAt ?? null,
          source: b.session?.source ?? null,
          livePeerVerificationRequired: Boolean(b.session?.livePeerVerificationRequired),
          livePeerVerificationAt: b.session?.livePeerVerificationAt ?? null,
          peerOrigins: b.session?.peerOrigins ?? [],
          lastError: b.session?.lastError ?? null,
        },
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

    selectVenue(network) {
      const option = configuredVenueOptions().find((venue) => venue.network === network);
      if (!option) {
        return { ok: false, reason: `Unknown receiving venue '${network}'.`, field: "venueSelection" };
      }
      const s = RoutePlannerApp.state;
      if (s.venueSelection === option.network && s.peerStatus.venueNetwork === option.network) {
        return { ok: true, ...RoutePlannerApp.page.getState() };
      }
      s.venueSelection = option.network;
      s.peerStatus.venueNetwork = option.network;
      s.peerStatus.venueUrl = option.url;
      s.peerStatus.venueName = option.label;
      s.peerStatus.venueRecordType = "unknown";
      s.peerStatus.venueRecordLabel = "Not fetched";
      s.peerStatus.venueHistorical = false;
      s.peerStatus.venueAdapterNotice = "";
      s.peerStatus.venueError = `Selected ${option.label}; awaiting visitor consent and peer fetch.`;
      s.peerStatus.venuePublisher = `${option.network} (${option.url}) — Awaiting Consent & Fetch`;
      clearVenueDerivedState(
        s,
        `Cleared prior venue measurements. Verify ${option.label} to fetch its doorway and corridor facts.`
      );
      s.version += 1;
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
        const selected = RoutePlannerApp.getSelectedVenue();
        RoutePlannerApp.state.scenarioMode = "real-records";
        RoutePlannerApp.state.scenarioLabel =
          "Real Published Records (Orbus OCF + Historical Albany Capital Center 2023)";
        if (!hasExternal) RoutePlannerApp.state.activeCaseId = "ocf";
        RoutePlannerApp.state.peerStatus.venueNetwork = selected.network;
        RoutePlannerApp.state.peerStatus.venueUrl = selected.url;
        RoutePlannerApp.state.peerStatus.venueName = selected.label;
        if (selected.isDefault) {
          RoutePlannerApp.state.doorway = { widthIn: 114, heightIn: 92 };
          RoutePlannerApp.state.corridor = { approachWidthIn: null, afterWidthIn: null, ceilingHeightIn: null };
          RoutePlannerApp.state.observationMeta = { approachWidthIn: null, afterWidthIn: null };
          RoutePlannerApp.state.provenance.doorway = "Reference snapshot: Historical ACC 2023 Manual (9'6\"×7'8\" = 114\"×92\"); click Verify via Cognizant Peers.";
          RoutePlannerApp.state.provenance.approachWidthIn = "Not published in ACC 2023 manual (Missing)";
          RoutePlannerApp.state.provenance.afterWidthIn = "Not published in ACC 2023 manual (Missing)";
          RoutePlannerApp.state.peerStatus.venueConsented = true;
          RoutePlannerApp.state.peerStatus.venueMode = "public-reference-snapshot";
          RoutePlannerApp.state.peerStatus.venueVerifiedThisSession = true;
        } else {
          clearVenueDerivedState(
            RoutePlannerApp.state,
            `Selected ${selected.label}; verify to fetch its doorway and corridor facts.`
          );
          RoutePlannerApp.state.peerStatus.venueError = `Selected ${selected.label}; awaiting visitor consent and peer fetch.`;
          RoutePlannerApp.state.peerStatus.venuePublisher = `${selected.network} (${selected.url}) — Awaiting Consent & Fetch`;
        }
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
        RoutePlannerApp.state.peerStatus.venueConsented = true;
        RoutePlannerApp.state.peerStatus.venueMode = "tabletop-test-geometry";
        RoutePlannerApp.state.peerStatus.venueVerifiedThisSession = true;
      } else {
        return { ok: false, reason: `Unknown scenario mode '${mode}'.` };
      }
      RoutePlannerApp.state.peerStatus.verificationFreshness =
        mode === "real-records" && !RoutePlannerApp.getSelectedVenue().isDefault
          ? "awaiting-consent"
          : "not-required";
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
      s.peerStatus.supplierVerifiedThisSession = false;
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
      s.peerStatus.supplierVerifiedThisSession = true;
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
      s.peerStatus.supplierVerifiedThisSession = true;
      s.peerStatus.venueVerifiedThisSession = true;
      s.peerStatus.verificationFreshness = "not-required";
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
          s.peerStatus.supplierVerifiedThisSession = true;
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
          s.peerStatus.supplierVerifiedThisSession = false;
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
        const data = venue.data || {};
        const consented = Boolean(venue.consented);
        const selectedVenue = RoutePlannerApp.getSelectedVenue();
        const currentNetwork = s.peerStatus.venueNetwork || selectedVenue.network;
        const currentUrl = s.peerStatus.venueUrl || selectedVenue.url || DEPLOYMENT_CONFIG.venueNetworkUrl;
        // A declined or unreachable peer often returns no publisher metadata. Keep the
        // venue the visitor selected instead of falling back to the default adapter.
        const declaredNetwork = consented ? data.publisherNetwork || data.publisher : null;
        const network = declaredNetwork || currentNetwork;
        const knownVenue = (DEPLOYMENT_CONFIG.additionalVenues || []).find((v) => v.network === network);
        const venueUrl = (consented && data.networkUrl) || knownVenue?.url || currentUrl;
        const v = data.venue;
        const venueName =
          (consented && v?.name) || knownVenue?.label || s.peerStatus.venueName || selectedVenue.label || "Receiving Venue";
        const historical = consented
          ? data.historical === true || data.recordType === "historical"
          : Boolean(s.peerStatus.venueHistorical);
        const priorRecordType =
          s.peerStatus.venueRecordType && s.peerStatus.venueRecordType !== "unknown"
            ? s.peerStatus.venueRecordType
            : null;
        const priorRecordLabel =
          s.peerStatus.venueRecordLabel && s.peerStatus.venueRecordLabel !== "Not fetched"
            ? s.peerStatus.venueRecordLabel
            : null;
        const declaredRecordType = consented ? data.recordType || null : null;
        const recordType =
          declaredRecordType || priorRecordType || (historical ? "historical" : "current");
        const recordLabel =
          (consented && data.historicalLabel) ||
          recordLabelForType(declaredRecordType) ||
          priorRecordLabel ||
          (historical ? "HISTORICAL record" : "CURRENT record");
        const adapterNote =
          (consented && data.adapterNotice) || s.peerStatus.venueAdapterNotice || "Team-operated venue adapter";
        const previousVenueKey = s.peerStatus.venueNetwork
          ? venueIdentityKey(s.peerStatus.venueNetwork, s.peerStatus.venueUrl)
          : null;
        const nextVenueKey = venueIdentityKey(network, venueUrl);
        const venueChanged = Boolean(previousVenueKey && previousVenueKey !== nextVenueKey);
        if (venueChanged) {
          clearVenueDerivedState(
            s,
            `Switched to ${venueName} (${network}); prior venue measurements were cleared.`
          );
        }
        s.venueSelection = network;
        s.peerStatus.venueNetwork = network;
        s.peerStatus.venueUrl = venueUrl;
        s.peerStatus.venueName = venueName;
        s.peerStatus.venueRecordType = recordType;
        s.peerStatus.venueRecordLabel = recordLabel;
        s.peerStatus.venueHistorical = historical;
        s.peerStatus.venueAdapterNotice = adapterNote;

        if (venue.consented) {
          s.peerStatus.venueConsented = true;
          s.peerStatus.venueMode = "cognizant-peer-verified";
          s.peerStatus.venueVerifiedThisSession = true;
          s.peerStatus.venueError = null;
          s.peerStatus.venuePublisher = `${network} (${venueUrl}) — ${venueName}; ${recordLabel} [CONSENTED]`;
          const dw = v?.doorway || (data.doorWidthIn != null ? { widthIn: data.doorWidthIn, heightIn: data.doorHeightIn } : null);
          if (dw) {
            s.doorway = {
              widthIn: dw.widthIn ?? null,
              heightIn: dw.heightIn ?? null,
            };
            s.provenance.doorway = `Consented peer fetch from ${network} (${venueName}; ${recordLabel}: ${formatInches(s.doorway.widthIn)} × ${formatInches(s.doorway.heightIn)}) at ${now}`;
          } else if (venueChanged) {
            s.provenance.doorway = `No doorway dimensions published by ${network} (${venueName}).`;
          }
          // Preserve missing corridor dimensions if the venue does not publish them.
          const corridor = v?.corridor || data.corridor;
          if (corridor && s.scenarioMode === "real-records") {
            const venueSource = `${network} (${venueName}; ${recordLabel})`;
            s.corridor.approachWidthIn = corridor.approachWidthIn ?? null;
            s.corridor.afterWidthIn = corridor.afterWidthIn ?? null;
            s.corridor.ceilingHeightIn = corridor.ceilingHeightIn ?? null;
            s.observationMeta.approachWidthIn =
              s.corridor.approachWidthIn == null
                ? null
                : { sourceKind: "cognizant-peer", sourceLabel: venueSource, uncertaintyIn: 0, rawInputLabel: null };
            s.observationMeta.afterWidthIn =
              s.corridor.afterWidthIn == null
                ? null
                : { sourceKind: "cognizant-peer", sourceLabel: venueSource, uncertaintyIn: 0, rawInputLabel: null };
            s.provenance.approachWidthIn =
              s.corridor.approachWidthIn == null
                ? `Not published by ${network} (Missing in ${recordLabel})`
                : `Consented peer fetch from ${venueSource}: ${formatInches(s.corridor.approachWidthIn)} at ${now}`;
            s.provenance.afterWidthIn =
              s.corridor.afterWidthIn == null
                ? `Not published by ${network} (Missing in ${recordLabel})`
                : `Consented peer fetch from ${venueSource}: ${formatInches(s.corridor.afterWidthIn)} at ${now}`;
          } else if (venueChanged) {
            s.provenance.approachWidthIn = `No corridor width published by ${network} (${venueName}).`;
            s.provenance.afterWidthIn = `No corridor width published by ${network} (${venueName}).`;
          }
        } else {
          s.doorway = { widthIn: null, heightIn: null };
          s.peerStatus.venueConsented = false;
          s.peerStatus.venueVerifiedThisSession = false;
          s.peerStatus.venueMode = venue.declined ? "cognizant-peer-declined" : "cognizant-peer-unavailable";
          s.peerStatus.venueError =
            venue.error ||
            (venue.declined
              ? "Visitor declined Receiving Venue peer consent."
              : "Receiving Venue peer network was unavailable or unreachable.");
          const failTag = venue.declined ? "DECLINED / UNRESOLVED" : "UNAVAILABLE / UNRESOLVED";
          s.peerStatus.venuePublisher = `${network} (${venueUrl}) — ${failTag}`;
          const unresolved = `UNRESOLVED — ${s.peerStatus.venueError}`;
          clearPeerSourcedCorridor(s, unresolved);
          s.provenance.doorway = unresolved;
        }
      }

      const supplierStillUnverified =
        s.peerStatus.supplierConsented && !s.peerStatus.supplierVerifiedThisSession;
      const venueStillUnverified =
        s.peerStatus.venueConsented && !s.peerStatus.venueVerifiedThisSession;
      if (!supplierStillUnverified && !venueStillUnverified) {
        s.session.livePeerVerificationRequired = false;
        s.session.livePeerVerificationAt = now;
        s.peerStatus.verificationFreshness =
          s.peerStatus.supplierVerifiedThisSession || s.peerStatus.venueVerifiedThisSession
            ? "verified-this-session"
            : "not-required";
      } else {
        s.session.livePeerVerificationRequired = true;
        s.session.livePeerVerificationAt = null;
        s.peerStatus.verificationFreshness = "restored-unverified";
      }

      s.version += 1;
      RoutePlannerApp.notify();
      return { ok: true, ...RoutePlannerApp.page.getState() };
    },

    initSession() {
      return RoutePlannerApp.initSession();
    },

    getSessionStatus() {
      return RoutePlannerApp.page.getState().session;
    },

    saveSession() {
      const s = RoutePlannerApp.state.session;
      s.autoSaveEnabled = Boolean(getSessionStorage());
      const res = RoutePlannerApp.persistSession();
      RoutePlannerApp.notify();
      return {
        ok: res.ok,
        reason: res.reason,
        savedAt: s.savedAt,
        ...RoutePlannerApp.page.getState(),
      };
    },

    exportSession() {
      const snapshot = buildSessionSnapshot(RoutePlannerApp.state);
      return {
        ok: true,
        schema: snapshot.schema,
        savedAt: snapshot.savedAt,
        snapshot,
        json: `${JSON.stringify(snapshot, null, 2)}\n`,
      };
    },

    importSession(payload) {
      const parsed = parseSessionPayload(payload);
      if (!parsed.ok) {
        RoutePlannerApp.state.session.lastError = parsed.errors.join(" ");
        return { ok: false, reason: parsed.errors.join(" "), errors: parsed.errors };
      }
      const applied = RoutePlannerApp.applySessionSnapshot(parsed.snapshot, { source: "import" });
      RoutePlannerApp.pendingSavedSession = null;
      RoutePlannerApp.state.session.autoSaveEnabled = Boolean(getSessionStorage());
      RoutePlannerApp.persistSession({ silent: true });
      RoutePlannerApp.notify();
      return { ok: true, sessionResult: applied, ...RoutePlannerApp.page.getState() };
    },

    resumeSavedSession() {
      const pending = RoutePlannerApp.pendingSavedSession;
      if (!pending) {
        return { ok: false, reason: "No saved session is available to resume." };
      }
      const applied = RoutePlannerApp.applySessionSnapshot(pending, { source: "resume" });
      RoutePlannerApp.pendingSavedSession = null;
      RoutePlannerApp.state.session.autoSaveEnabled = Boolean(getSessionStorage());
      RoutePlannerApp.persistSession({ silent: true });
      RoutePlannerApp.notify();
      return { ok: true, sessionResult: applied, ...RoutePlannerApp.page.getState() };
    },

    clearSavedSession() {
      const storage = getSessionStorage();
      const res = clearSessionFromStorage(storage);
      RoutePlannerApp.pendingSavedSession = null;
      const s = RoutePlannerApp.state.session;
      const wasAutoSave = s.autoSaveEnabled;
      s.savedAt = null;
      s.pendingSavedAt = null;
      s.restoredAt = null;
      s.source = null;
      s.livePeerVerificationRequired = false;
      s.livePeerVerificationAt = null;
      s.peerOrigins = [];
      s.lastError = res.ok ? null : res.reason;
      s.autoSaveEnabled = false;
      RoutePlannerApp.notify();
      s.autoSaveEnabled = wasAutoSave && Boolean(storage);
      return { ok: res.ok, reason: res.reason, ...RoutePlannerApp.page.getState() };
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
      const defaultVenue = defaultVenueOption();
      RoutePlannerApp.state.supplierPeer = {
        mode: "default-orbus",
        url: DEPLOYMENT_CONFIG.supplierNetworkUrl,
      };
      RoutePlannerApp.state.venueSelection = defaultVenue.network;
      RoutePlannerApp.state.peerStatus = {
        supplierConsented: true,
        venueConsented: true,
        supplierMode: "public-reference-snapshot",
        venueMode: "public-reference-snapshot",
        supplierError: null,
        venueError: null,
        supplierPublisher: "Orbus OCF Case Adapter (pending live Cognizant peer consent)",
        venuePublisher: "Albany Capital Center Venue Adapter (Historical 2023 — pending live Cognizant peer consent)",
        venueNetwork: defaultVenue.network,
        venueUrl: defaultVenue.url,
        venueName: defaultVenue.label,
        venueRecordType: "historical",
        venueRecordLabel: REAL_VENUE_RECORD.historicalLabel,
        venueHistorical: true,
        venueAdapterNotice: "Team-operated venue adapter",
        supplierVerifiedThisSession: true,
        venueVerifiedThisSession: true,
        verificationFreshness: "not-required",
        lastPeerSyncAt: null,
      };
      RoutePlannerApp.state.cases = [...STATIC_REAL_CASES, ...SYNTHETIC_TEST_CASES];
      RoutePlannerApp.state.peerTraceEvents = [];

      const storage = getSessionStorage();
      clearSessionFromStorage(storage);
      RoutePlannerApp.pendingSavedSession = null;
      const session = RoutePlannerApp.state.session;
      session.savedAt = null;
      session.pendingSavedAt = null;
      session.restoredAt = null;
      session.source = null;
      session.livePeerVerificationRequired = false;
      session.livePeerVerificationAt = null;
      session.peerOrigins = [];
      session.autoSaveEnabled = false;
      session.storageAvailable = Boolean(storage);
      session.lastError = null;

      const result = RoutePlannerApp.page.setScenarioMode("real-records");
      clearSessionFromStorage(storage);
      session.autoSaveEnabled = Boolean(storage);
      return result;
    },
  };
}
