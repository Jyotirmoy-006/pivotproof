export const SESSION_SCHEMA = "pivotproof-session/v1";
export const SESSION_STORAGE_KEY = "pivotproof-session-v1";

const SENSITIVE_KEY_RE = /(api[-_]?key|apikey|secret|password|passwd|token|authorization|credential|byok)/i;
const SENSITIVE_QUERY_RE = /([?&](?:api[-_]?key|access_token|auth|token|secret|password)=)[^&\s]+/gi;
const BEARER_RE = /(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi;
const SK_KEY_RE = /\bsk-[A-Za-z0-9_-]{8,}\b/g;

function redactSecretsInText(text) {
  return text.replace(SENSITIVE_QUERY_RE, "$1[redacted]").replace(BEARER_RE, "$1[redacted]").replace(SK_KEY_RE, "[redacted]");
}

function cloneAndScrub(value, path, removedKeys) {
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "string") return redactSecretsInText(value);
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) {
    return value.map((item, i) => cloneAndScrub(item, `${path}[${i}]`, removedKeys));
  }
  if (typeof value === "object") {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      const childPath = path ? `${path}.${key}` : key;
      if (SENSITIVE_KEY_RE.test(key)) {
        removedKeys.push(childPath);
        continue;
      }
      if (typeof item === "function" || item === undefined) continue;
      out[key] = cloneAndScrub(item, childPath, removedKeys);
    }
    return out;
  }
  return null;
}

/**
 * Deep-clone a value while dropping any key that looks like a credential.
 * Exported so callers can prove that no API key or token reaches saved state.
 */
export function scrubSensitive(value) {
  const removedKeys = [];
  const clean = cloneAndScrub(value, "", removedKeys);
  return { value: clean, removedKeys };
}

/**
 * Whitelist the resumable coordinator session. Runtime-only values (BYOK keys,
 * inference engine state, live trace handles) are never read here.
 */
export function buildSessionSnapshot(state, { savedAt = new Date().toISOString() } = {}) {
  const snapshot = {
    schema: SESSION_SCHEMA,
    savedAt,
    workflowMode: state.workflowMode || "custom",
    scenarioMode: state.scenarioMode,
    scenarioLabel: state.scenarioLabel,
    unitSystem: state.unitSystem || "in",
    caseSourceMode: state.caseSourceMode || "supplier",
    customCase: state.customCase,
    rawInputs: state.rawInputs,
    venueSelection: state.venueSelection,
    activeCaseId: state.activeCaseId,
    cases: state.cases,
    supplierPeer: state.supplierPeer,
    orientation: state.orientation,
    doorway: state.doorway,
    corridor: state.corridor,
    observationMeta: state.observationMeta,
    tolerances: state.tolerances,
    peerStatus: state.peerStatus,
    provenance: state.provenance,
    peerTraceEvents: state.peerTraceEvents,
    sessionMeta: {
      restoredAt: state.session?.restoredAt ?? null,
      livePeerVerificationRequired: Boolean(state.session?.livePeerVerificationRequired),
      livePeerVerificationAt: state.session?.livePeerVerificationAt ?? null,
    },
  };
  const { value } = scrubSensitive(snapshot);
  return value;
}

export function serializeSession(snapshot) {
  const { value } = scrubSensitive(snapshot);
  return `${JSON.stringify(value, null, 2)}\n`;
}

/**
 * Parse and validate an exported or stored session payload.
 * Returns `{ ok, snapshot }` or `{ ok: false, errors }`; never throws on bad input.
 */
export function parseSessionPayload(payload) {
  let raw = payload;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch (err) {
      return { ok: false, errors: [`Session JSON could not be parsed: ${err.message}`] };
    }
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, errors: ["Session payload must be a JSON object."] };
  }
  if (raw.schema !== SESSION_SCHEMA) {
    return { ok: false, errors: [`Unsupported session schema '${raw.schema ?? "(missing)"}'. Expected '${SESSION_SCHEMA}'.`] };
  }
  const errors = [];
  if (!["custom-delivery", "real-records", "tabletop"].includes(raw.scenarioMode)) {
    errors.push("scenarioMode must be 'custom-delivery', 'real-records', or 'tabletop'.");
  }
  if (raw.workflowMode != null && !["custom", "example"].includes(raw.workflowMode)) {
    errors.push("workflowMode must be 'custom' or 'example'.");
  }
  if (raw.unitSystem != null && !["in", "cm"].includes(raw.unitSystem)) {
    errors.push("unitSystem must be 'in' or 'cm'.");
  }
  if (raw.caseSourceMode != null && !["supplier", "custom"].includes(raw.caseSourceMode)) {
    errors.push("caseSourceMode must be 'supplier' or 'custom'.");
  }
  if (!["flat-casters", "upright-edge"].includes(raw.orientation)) errors.push("orientation must be 'flat-casters' or 'upright-edge'.");
  if (!raw.corridor || typeof raw.corridor !== "object") errors.push("corridor must be an object.");
  if (!raw.doorway || typeof raw.doorway !== "object") errors.push("doorway must be an object.");
  if (!raw.peerStatus || typeof raw.peerStatus !== "object") errors.push("peerStatus must be an object.");
  if (!raw.provenance || typeof raw.provenance !== "object") errors.push("provenance must be an object.");
  if (!Array.isArray(raw.cases)) errors.push("cases must be an array.");
  if (!raw.tolerances || typeof raw.tolerances !== "object") errors.push("tolerances must be an object.");
  if (raw.activeCaseId != null && typeof raw.activeCaseId !== "string") errors.push("activeCaseId must be a string or null.");
  if (raw.venueSelection != null && typeof raw.venueSelection !== "string") errors.push("venueSelection must be a string or null.");
  if (raw.savedAt != null && typeof raw.savedAt !== "string") errors.push("savedAt must be an ISO date string.");

  const finiteOrNull = (value) => value == null || (typeof value === "number" && Number.isFinite(value));
  if (raw.corridor && typeof raw.corridor === "object") {
    for (const key of ["approachWidthIn", "afterWidthIn", "ceilingHeightIn"]) {
      if (!finiteOrNull(raw.corridor[key])) errors.push(`corridor.${key} must be a number or null.`);
    }
  }
  if (raw.doorway && typeof raw.doorway === "object") {
    for (const key of ["widthIn", "heightIn"]) {
      if (!finiteOrNull(raw.doorway[key])) errors.push(`doorway.${key} must be a number or null.`);
    }
  }
  if (raw.tolerances && typeof raw.tolerances === "object") {
    for (const key of ["sideClearanceIn", "topClearanceIn"]) {
      if (raw.tolerances[key] != null && !(typeof raw.tolerances[key] === "number" && Number.isFinite(raw.tolerances[key]) && raw.tolerances[key] >= 0)) {
        errors.push(`tolerances.${key} must be a non-negative number.`);
      }
    }
  }
  if (Array.isArray(raw.cases)) {
    raw.cases.forEach((c, i) => {
      if (!c || typeof c !== "object" || Array.isArray(c)) {
        errors.push(`cases[${i}] must be an object.`);
        return;
      }
      if (typeof c.id !== "string" || !c.id) errors.push(`cases[${i}].id must be a non-empty string.`);
      for (const key of ["lengthIn", "widthIn", "heightIn"]) {
        if (c[key] != null && !(typeof c[key] === "number" && Number.isFinite(c[key]) && c[key] > 0)) {
          errors.push(`cases[${i}].${key} must be a positive number or null.`);
        }
      }
    });
  }
  if (errors.length) return { ok: false, errors };

  const { value } = scrubSensitive(raw);
  return { ok: true, snapshot: value };
}

/**
 * True when restoring this snapshot must not silently reuse prior cross-origin consent.
 */
export function sessionNeedsPeerReverification(snapshot) {
  if (!snapshot) return false;
  const peer = snapshot.peerStatus || {};
  const supplier = snapshot.supplierPeer || {};
  return (
    supplier.mode === "external-link" ||
    peer.supplierMode === "cognizant-peer-verified" ||
    peer.venueMode === "cognizant-peer-verified" ||
    Boolean(snapshot.sessionMeta?.livePeerVerificationRequired)
  );
}

export function sessionPeerOrigins(snapshot) {
  const origins = new Set();
  const add = (raw) => {
    try {
      if (raw) origins.add(new URL(raw).origin);
    } catch {}
  };
  add(snapshot?.supplierPeer?.url);
  add(snapshot?.peerStatus?.venueUrl);
  for (const evt of snapshot?.peerTraceEvents || []) add(evt.peerOrigin || evt.origin);
  return [...origins];
}

export function getSessionStorage() {
  try {
    if (typeof globalThis !== "undefined" && globalThis.localStorage) return globalThis.localStorage;
  } catch {}
  return null;
}

export function saveSessionToStorage(storage, snapshot) {
  if (!storage) return { ok: false, reason: "localStorage is unavailable in this browser context." };
  try {
    storage.setItem(SESSION_STORAGE_KEY, serializeSession(snapshot));
    return { ok: true, savedAt: snapshot.savedAt };
  } catch (err) {
    return { ok: false, reason: `Could not write the saved session: ${err.message}` };
  }
}

export function readSessionFromStorage(storage) {
  if (!storage) return { ok: false, reason: "localStorage is unavailable in this browser context." };
  let text;
  try {
    text = storage.getItem(SESSION_STORAGE_KEY);
  } catch (err) {
    return { ok: false, reason: `Could not read the saved session: ${err.message}` };
  }
  if (!text) return { ok: false, reason: "No saved session found." };
  return parseSessionPayload(text);
}

export function clearSessionFromStorage(storage) {
  if (!storage) return { ok: false, reason: "localStorage is unavailable in this browser context." };
  try {
    storage.removeItem(SESSION_STORAGE_KEY);
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: `Could not clear the saved session: ${err.message}` };
  }
}
