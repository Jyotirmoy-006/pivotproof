import {
  cmToInches,
  evaluateRoute,
  formatBoundInches,
  formatInches,
  formatLengthInUnit,
  inchesToCm,
  OUTCOME,
} from "./geometry.js";
import {
  applyHomography,
  computeHomography,
  computeVerifiedRulerThreshold,
  generateMarkerSvg,
  MARKER_SPEC,
  modeledInToScaleRuler,
  renderSyntheticTestFrame,
  scaleMeasurementToModeledIn,
} from "./ar-tracker.js";
import { DEPLOYMENT_CONFIG } from "./deployment-config.js";
import { buildMeasurementRequest } from "./measurement-request.js";
import { RoutePlannerApp } from "./state.js";
import { AssistantMount } from "./site.js";
import { renderBlueprintSvg, Tabletop3DViewer } from "./viewer.js";

function formatInputValue(inVal, rawObj, unitSystem) {
  if (inVal == null || Number.isNaN(inVal)) return "";
  if (rawObj && rawObj.unit === unitSystem && rawObj.num != null) {
    return String(rawObj.num);
  }
  const conv = unitSystem === "cm" ? inchesToCm(inVal) : Number(inVal);
  return String(Number(conv.toFixed(4)));
}

class PlannerUI {
  constructor() {
    this.viewMode = "2d"; // "2d" | "3d" | "ar"
    this.replayProgress = 0;
    this.isPlaying = false;
    this.speed = 1;
    this.rafId = null;
    this.lastFrameTime = 0;
    this.viewer3D = null;
    this.arStream = null;
    this.latestBundle = null;
    this.scaleRatio = 12;
    this.lastVerifiedRuler = null;
    this.comparisonReadings = { ar: null, ruler: null };
    this.focusedSpan = null;
  }

  init() {
    this.bindControls();
    RoutePlannerApp.page.initSession();
    const extInp = document.getElementById("external-supplier-url");
    if (extInp) extInp.placeholder = DEPLOYMENT_CONFIG.externalSupplierNetworkUrl;
    const markerSlot = document.getElementById("marker-preview-slot");
    if (markerSlot) markerSlot.innerHTML = generateMarkerSvg(112);
    const canvas = document.getElementById("tabletop-canvas");
    if (canvas) {
      this.viewer3D = new Tabletop3DViewer(canvas);
      this.bind3DDrag(canvas);
    }

    RoutePlannerApp.subscribe((bundle) => {
      this.latestBundle = bundle;
      this.render(bundle);
    });

    this.latestBundle = RoutePlannerApp.getEvaluationBundle();
    this.render(this.latestBundle);
  }

  buildPeerVerificationPrompt() {
    const selected = RoutePlannerApp.getSelectedVenue();
    const supplier =
      RoutePlannerApp.state.supplierPeer.mode === "external-link"
        ? "case catalog from the connected external supplier"
        : "Orbus case dimensions";
    const venue = selected.isDefault
      ? "historical Albany Capital Center route facts"
      : `route facts from the selected receiving venue ${selected.label} (${selected.network} at ${selected.url}); call only that venue adapter and do not call other venue adapters`;
    return `Fetch ${supplier} and ${venue}, then evaluate the route.`;
  }

  async triggerPeerVerification(customPrompt = null) {
    const btn = document.getElementById("btn-verify-peers");
    if (!AssistantMount.engine) {
      alert("Cognizant browser runtime is still booting.");
      return;
    }
    if (RoutePlannerApp.state.session.livePeerVerificationRequired) {
      const ok =
        typeof window !== "undefined" && typeof window.confirm === "function"
          ? window.confirm(
              "This route check was restored from a saved session. Re-verify the peer publishers now before making new cross-origin calls?"
            )
          : true;
      if (!ok) return;
    }
    if (btn) btn.disabled = true;
    const promptText = customPrompt || this.buildPeerVerificationPrompt();
    try {
      const input = document.querySelector("#ns-input");
      const send = document.querySelector("#ns-send");
      if (input && send) {
        input.value = promptText;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        send.click();
      } else {
        await AssistantMount.engine.run(promptText);
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  bindControls() {
    // Top-level Start Screen actions: Check my delivery vs Try an example
    document.getElementById("btn-start-delivery")?.addEventListener("click", () => {
      this.stopReplay();
      this.replayProgress = 0;
      this.stopArCamera();
      RoutePlannerApp.page.startMyDelivery();
    });
    document.getElementById("btn-start-example")?.addEventListener("click", () => {
      this.stopReplay();
      this.replayProgress = 0;
      RoutePlannerApp.page.startExample("real-records");
    });

    // Clear user route inputs back to blank
    document.getElementById("btn-clear-my-route")?.addEventListener("click", () => {
      this.stopReplay();
      this.replayProgress = 0;
      RoutePlannerApp.page.startMyDelivery({ fresh: true });
    });

    // Unit toggle (in / cm) — lossless display switching
    document.getElementById("btn-unit-in")?.addEventListener("click", () => {
      RoutePlannerApp.page.setUnitSystem("in");
    });
    document.getElementById("btn-unit-cm")?.addEventListener("click", () => {
      RoutePlannerApp.page.setUnitSystem("cm");
    });

    // Case source toggle (Supplier catalog vs Custom rigid case)
    document.getElementById("btn-case-supplier")?.addEventListener("click", () => {
      this.stopReplay();
      this.replayProgress = 0;
      RoutePlannerApp.page.setCaseSourceMode("supplier");
    });
    document.getElementById("btn-case-custom")?.addEventListener("click", () => {
      this.stopReplay();
      this.replayProgress = 0;
      RoutePlannerApp.page.setCaseSourceMode("custom");
    });

    // Custom rigid case inputs (user-provided, unit-aware, blank preserved as null)
    document.getElementById("inp-case-name")?.addEventListener("change", (e) => {
      RoutePlannerApp.page.updateCustomCase({ name: e.target.value });
    });
    for (const [inpId, clrId, propKey] of [
      ["inp-case-length", "clr-case-length", "length"],
      ["inp-case-width", "clr-case-width", "width"],
      ["inp-case-height", "clr-case-height", "height"],
    ]) {
      const inp = document.getElementById(inpId);
      const clr = document.getElementById(clrId);
      inp?.addEventListener("change", () => {
        this.stopReplay();
        this.replayProgress = 0;
        const val = inp.value.trim() === "" ? null : Number(inp.value);
        RoutePlannerApp.page.updateCustomCase({
          [propKey]: val,
          unit: RoutePlannerApp.state.unitSystem,
        });
      });
      clr?.addEventListener("click", () => {
        this.stopReplay();
        this.replayProgress = 0;
        RoutePlannerApp.page.updateCustomCase({ [propKey]: null });
      });
    }

    // Jump link into External Supplier Publisher under Technical details
    document.getElementById("btn-jump-ext-supplier")?.addEventListener("click", () => {
      const det = document.getElementById("technical-details");
      if (det) det.open = true;
      const ext = document.getElementById("external-supplier-url");
      if (ext) {
        ext.scrollIntoView({ behavior: "smooth", block: "center" });
        ext.focus();
      }
    });

    // Example Scenario sub-mode buttons
    document.getElementById("btn-mode-real")?.addEventListener("click", () => {
      this.stopReplay();
      this.comparisonReadings = { ar: null, ruler: null };
      RoutePlannerApp.page.startExample("real-records");
    });
    document.getElementById("btn-mode-tabletop")?.addEventListener("click", () => {
      this.stopReplay();
      RoutePlannerApp.page.startExample("tabletop");
    });

    // Quick verify peers button via Cognizant protocol
    document.getElementById("btn-verify-peers")?.addEventListener("click", async () => {
      await this.triggerPeerVerification();
    });

    // External unfamiliar Case Supplier connector (Contract pivotproof-case-supplier/v1)
    document.getElementById("btn-fill-pelican")?.addEventListener("click", () => {
      const inp = document.getElementById("external-supplier-url");
      if (inp) inp.value = DEPLOYMENT_CONFIG.externalSupplierNetworkUrl;
    });

    document.getElementById("btn-use-orbus")?.addEventListener("click", () => {
      this.stopReplay();
      this.replayProgress = 0;
      this.comparisonReadings = { ar: null, ruler: null };
      const inp = document.getElementById("external-supplier-url");
      if (inp) inp.value = "";
      AssistantMount.bindExternalSupplierLink(null);
      RoutePlannerApp.page.useDefaultOrbusSupplier();
    });

    document.getElementById("btn-connect-supplier")?.addEventListener("click", async () => {
      const inp = document.getElementById("external-supplier-url");
      const rawUrl = inp?.value?.trim();
      const res = RoutePlannerApp.page.connectExternalSupplier(rawUrl);
      if (!res.ok) {
        const stEl = document.getElementById("supplier-connect-status");
        if (stEl) stEl.textContent = `Error: ${res.reason}`;
        return;
      }
      this.stopReplay();
      this.replayProgress = 0;
      AssistantMount.bindExternalSupplierLink(res.supplierPeer.url);
      await this.triggerPeerVerification(this.buildPeerVerificationPrompt());
    });

    // Judge presets
    document.getElementById("preset-select")?.addEventListener("change", (e) => {
      if (!e.target.value) return;
      this.stopReplay();
      this.replayProgress = 0;
      RoutePlannerApp.page.loadPreset(e.target.value);
    });

    // Case selector & orientation
    document.getElementById("case-select")?.addEventListener("change", (e) => {
      this.stopReplay();
      this.replayProgress = 0;
      RoutePlannerApp.page.selectCase(e.target.value);
    });
    document.getElementById("venue-select")?.addEventListener("change", (e) => {
      this.stopReplay();
      this.replayProgress = 0;
      this.comparisonReadings = { ar: null, ruler: null };
      const res = RoutePlannerApp.page.selectVenue(e.target.value);
      if (!res.ok) alert(res.reason);
    });
    document.getElementById("orientation-select")?.addEventListener("change", (e) => {
      this.stopReplay();
      this.replayProgress = 0;
      RoutePlannerApp.page.setOrientation(e.target.value);
    });

    // Tolerance inputs
    document.getElementById("tol-side")?.addEventListener("change", (e) => {
      RoutePlannerApp.page.setTolerances({ sideClearanceIn: Number(e.target.value) });
    });
    document.getElementById("tol-top")?.addEventListener("change", (e) => {
      RoutePlannerApp.page.setTolerances({ topClearanceIn: Number(e.target.value) });
    });

    // Measurement inputs — update ONLY the field edited in the active unit, preserving other unknowns!
    const bindMeasureField = (inputId, clearBtnId, inFieldKey, dispFieldKey) => {
      const inp = document.getElementById(inputId);
      const clr = document.getElementById(clearBtnId);
      inp?.addEventListener("focus", () => {
        this.focusedSpan = inFieldKey;
        this.renderDiagramOnly();
      });
      inp?.addEventListener("blur", () => {
        if (this.focusedSpan === inFieldKey) {
          this.focusedSpan = null;
          this.renderDiagramOnly();
        }
      });
      inp?.addEventListener("change", () => {
        this.stopReplay();
        this.replayProgress = 0;
        const unit = RoutePlannerApp.state.unitSystem || "in";
        const val = inp.value.trim() === "" ? null : Number(inp.value);
        const label =
          RoutePlannerApp.state.workflowMode === "custom"
            ? `User-provided measurement (${unit})`
            : `Manual ${unit} input (physical uncertainty unspecified)`;
        RoutePlannerApp.page.updateMeasurement({
          [dispFieldKey]: val,
          unit,
          sourceKind: unit === "cm" ? "coordinator-manual-cm" : "coordinator-manual-in",
          sourceLabel: label,
          uncertaintyIn: null,
        });
      });
      clr?.addEventListener("click", () => {
        this.stopReplay();
        this.replayProgress = 0;
        RoutePlannerApp.page.updateMeasurement({ [inFieldKey]: null });
      });
    };
    bindMeasureField("inp-w1", "clr-w1", "approachWidthIn", "approachWidth");
    bindMeasureField("inp-w2", "clr-w2", "afterWidthIn", "afterWidth");
    bindMeasureField("inp-door-w", "clr-door-w", "doorWidthIn", "doorWidth");
    bindMeasureField("inp-door-h", "clr-door-h", "doorHeightIn", "doorHeight");

    // Quick "Apply Controlling Measurement" action inside "What to Measure Next" card
    document.getElementById("btn-apply-guided")?.addEventListener("click", () => {
      const inp = document.getElementById("guided-input");
      const val = inp?.value;
      const field = this.latestBundle?.evaluation?.measurementGuidance?.primaryField;
      if (!field || val === undefined || val === "") return;
      const dispMap = {
        approachWidthIn: "approachWidth",
        afterWidthIn: "afterWidth",
        doorWidthIn: "doorWidth",
        doorHeightIn: "doorHeight",
      };
      const unit = RoutePlannerApp.state.unitSystem || "in";
      this.stopReplay();
      this.replayProgress = 0;
      if (inp) inp.value = "";
      RoutePlannerApp.page.updateMeasurement({
        [dispMap[field] || field]: Number(val),
        unit,
        sourceKind: unit === "cm" ? "coordinator-manual-cm" : "coordinator-manual-in",
        sourceLabel:
          RoutePlannerApp.state.workflowMode === "custom"
            ? `User-provided measurement (${unit})`
            : `Manual ${unit} input (physical uncertainty unspecified)`,
        uncertaintyIn: null,
      });
    });

    // Explicit tabletop scale-model & ruler measurement controls
    const updateRulerPreview = () => this.updateScaleEquivalenceNote();
    document.getElementById("scale-ratio-select")?.addEventListener("change", (e) => {
      this.scaleRatio = Number(e.target.value) || 12;
      updateRulerPreview();
    });
    document.getElementById("ruler-unit")?.addEventListener("change", updateRulerPreview);
    document.getElementById("ruler-input")?.addEventListener("input", updateRulerPreview);
    document.getElementById("btn-apply-ruler")?.addEventListener("click", () => {
      const rInp = document.getElementById("ruler-input");
      const unit = document.getElementById("ruler-unit")?.value || "in";
      const targetField =
        this.latestBundle?.evaluation?.measurementGuidance?.primaryField ||
        this.latestBundle?.evaluation?.requiredSpanOverlay?.primaryField ||
        "afterWidthIn";
      if (!rInp || rInp.value === "") return;
      const modeledIn = scaleMeasurementToModeledIn({
        rulerValue: Number(rInp.value),
        rulerUnit: unit,
        scaleRatio: this.scaleRatio,
      });
      if (modeledIn == null) return;
      const modeledPerUnit = unit === "cm" ? this.scaleRatio / 2.54 : this.scaleRatio;
      const uncIn = Math.ceil(0.005 * modeledPerUnit * 1000) / 1000;
      this.stopReplay();
      this.replayProgress = 0;
      RoutePlannerApp.page.updateMeasurement({
        [targetField]: Math.round(modeledIn * 100) / 100,
        sourceKind: "tabletop-ruler",
        sourceLabel: `Physical Scale Ruler (${Number(rInp.value).toFixed(2)} ${unit} @ 1:${this.scaleRatio})`,
        uncertaintyIn: uncIn,
        rawInputLabel: `${rInp.value} ${unit} @ 1:${this.scaleRatio}`,
      });
    });

    document.getElementById("btn-download-marker")?.addEventListener("click", () => {
      const svg = generateMarkerSvg(360);
      const blob = new Blob([svg], { type: "image/svg+xml" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "pivotproof-t03-marker.svg";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });

    // View mode tabs (2D / 3D / AR)
    for (const [id, mode] of [
      ["tab-2d", "2d"],
      ["tab-3d", "3d"],
      ["tab-ar", "ar"],
    ]) {
      document.getElementById(id)?.addEventListener("click", () => this.setViewMode(mode));
    }

    // Camera-optional example fixed-wall workflow (works without DevTools or webcam)
    document.getElementById("btn-open-example-ar")?.addEventListener("click", () => {
      this.loadExampleFixedWallFrame();
    });
    document.getElementById("btn-load-example-frame")?.addEventListener("click", () => {
      this.loadExampleFixedWallFrame();
    });
    document.getElementById("btn-example-ar-pick")?.addEventListener("click", () => {
      this.applyExampleArPick();
    });
    document.getElementById("btn-example-ruler-refined")?.addEventListener("click", () => {
      this.applyExampleRefinedRuler();
    });

    // AR camera start/stop
    document.getElementById("btn-start-ar")?.addEventListener("click", () => this.startArCamera());
    document.getElementById("btn-stop-ar")?.addEventListener("click", () => this.stopArCamera());

    // Venue measurement request copy controls
    document.getElementById("btn-copy-request")?.addEventListener("click", () => this.copyMeasurementRequest());
    document.getElementById("btn-select-request")?.addEventListener("click", () => {
      const area = document.getElementById("measurement-request-text");
      if (area) {
        area.focus();
        area.select();
      }
    });

    // Session save / resume controls
    document.getElementById("btn-save-session")?.addEventListener("click", () => {
      const res = RoutePlannerApp.page.saveSession();
      this.setSessionStatus(res.ok ? `Saved at ${res.savedAt}.` : `Save failed: ${res.reason}`);
    });
    document.getElementById("btn-export-session")?.addEventListener("click", () => this.exportSessionFile());
    document.getElementById("btn-resume-session")?.addEventListener("click", () => {
      const res = RoutePlannerApp.page.resumeSavedSession();
      this.setSessionStatus(
        res.ok
          ? res.sessionResult?.needsReverify
            ? "Saved session resumed. Re-verify peers before new cross-origin calls."
            : "Saved session resumed."
          : `Resume failed: ${res.reason}`
      );
    });
    document.getElementById("btn-clear-session")?.addEventListener("click", () => {
      const ok =
        typeof window !== "undefined" && typeof window.confirm === "function"
          ? window.confirm("Clear the saved session from this browser? This cannot be undone.")
          : true;
      if (!ok) return;
      const res = RoutePlannerApp.page.clearSavedSession();
      this.setSessionStatus(res.ok ? "Saved session cleared." : `Clear failed: ${res.reason}`);
    });
    document.getElementById("session-import-input")?.addEventListener("change", (e) => {
      this.importSessionFile(e.target.files?.[0] || null);
    });

    // Replay controls
    document.getElementById("btn-play")?.addEventListener("click", () => this.toggleReplay());
    document.getElementById("btn-reset-replay")?.addEventListener("click", () => {
      this.stopReplay();
      this.replayProgress = 0;
      this.renderDiagramOnly();
    });
    document.getElementById("replay-scrubber")?.addEventListener("input", (e) => {
      this.stopReplay();
      this.replayProgress = Number(e.target.value) / 100;
      this.renderDiagramOnly();
    });
    document.getElementById("replay-speed")?.addEventListener("change", (e) => {
      this.speed = Number(e.target.value) || 1;
    });
  }

  setSessionStatus(message) {
    const el = document.getElementById("session-status");
    if (el && message) el.textContent = message;
  }

  async copyMeasurementRequest() {
    const area = document.getElementById("measurement-request-text");
    const status = document.getElementById("copy-request-status");
    const text =
      this.latestRequest?.text ||
      (this.latestBundle ? buildMeasurementRequest(this.latestBundle).text : "") ||
      area?.value ||
      "";
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard API unavailable");
      await navigator.clipboard.writeText(text);
      if (status) status.textContent = "Copied!";
    } catch {
      if (area) {
        area.focus();
        area.select();
        let copied = false;
        try {
          copied = document.execCommand?.("copy") || false;
        } catch {}
        if (status) status.textContent = copied ? "Copied!" : "Press Ctrl/Cmd+C to copy the selected request.";
      } else if (status) {
        status.textContent = "Select the request text and copy it manually.";
      }
    }
  }

  exportSessionFile() {
    const res = RoutePlannerApp.page.exportSession();
    const blob = new Blob([res.json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `pivotproof-session-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    this.setSessionStatus(`Exported session JSON saved at ${res.savedAt}. No AI provider key is included.`);
  }

  async importSessionFile(file) {
    const input = document.getElementById("session-import-input");
    if (!file) return;
    try {
      const text = await file.text();
      const res = RoutePlannerApp.page.importSession(text);
      this.setSessionStatus(
        res.ok
          ? res.sessionResult?.needsReverify
            ? "Session imported. Re-verify peers before new cross-origin calls."
            : "Session imported."
          : `Import failed: ${res.reason}`
      );
    } catch (err) {
      this.setSessionStatus(`Import failed: ${err.message}`);
    } finally {
      if (input) input.value = "";
    }
  }

  renderMeasurementRequest(bundle) {
    const area = document.getElementById("measurement-request-text");
    if (!area) return;
    const request = buildMeasurementRequest(bundle);
    this.latestRequest = request;
    if (document.activeElement !== area) area.value = request.text;
    const panel = document.getElementById("measurement-request-panel");
    if (panel) panel.classList.toggle("request-pending", request.hasMissingMeasurements);
    const venuesLine = document.getElementById("venue-publishers-line");
    if (venuesLine) {
      const selected = RoutePlannerApp.getSelectedVenue();
      const venues = bundle.deployment?.additionalVenues || [];
      venuesLine.textContent = venues.length
        ? `Selected: ${selected.label} (${selected.network}). ${venues.length} additional venue publisher(s) configured.`
        : `Selected: ${selected.label} (${selected.network}).`;
    }
  }

  renderSessionStatus(bundle) {
    const session = bundle.session;
    if (!session) return;
    const statusEl = document.getElementById("session-status");
    const banner = document.getElementById("session-restore-banner");
    const resumeBtn = document.getElementById("btn-resume-session");

    if (resumeBtn) resumeBtn.disabled = !session.pendingSavedAt;

    if (statusEl) {
      if (!session.storageAvailable) {
        statusEl.textContent = "localStorage is unavailable: use Export / Import Session JSON to save this check.";
      } else if (session.pendingSavedAt) {
        statusEl.textContent = `Saved session found from ${session.pendingSavedAt}. Resume it or clear it before autosave continues.`;
      } else if (session.autoSaveEnabled) {
        statusEl.textContent = session.savedAt
          ? `Autosaving in this browser. Last saved ${session.savedAt}.`
          : "Autosaving in this browser.";
      } else {
        statusEl.textContent = "Saving is paused for this session.";
      }
      if (session.lastError) statusEl.textContent = `${statusEl.textContent} ${session.lastError}`;
    }

    if (banner) {
      if (session.livePeerVerificationRequired) {
        banner.hidden = false;
        banner.className = "scenario-banner tabletop";
        banner.textContent = `RESTORED SESSION — peer facts were loaded from ${session.source || "a saved check"} and are NOT verified in this browser session. Re-verify peers before new cross-origin calls. Origins: ${
          session.peerOrigins?.join(", ") || "none recorded"
        }`;
      } else if (session.restoredAt) {
        banner.hidden = false;
        banner.className = "scenario-banner real";
        banner.textContent = `Session restored at ${session.restoredAt}. No prior peer consent needed re-verification; peers will be verified live if you fetch them.`;
      } else {
        banner.hidden = true;
      }
    }
  }

  bind3DDrag(canvas) {
    let dragging = false;
    let moved = false;
    let downX = 0;
    let downY = 0;
    let lx = 0;
    let ly = 0;
    canvas.addEventListener("pointerdown", (e) => {
      dragging = true;
      moved = false;
      downX = e.clientX;
      downY = e.clientY;
      lx = e.clientX;
      ly = e.clientY;
    });
    window.addEventListener("pointerup", () => {
      dragging = false;
    });
    canvas.addEventListener("click", (e) => {
      if (moved || this.viewMode !== "ar" || !this.viewer3D) return;
      if (this.viewer3D.trackingStatus !== "LOCKED") return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const cx = ((e.clientX - rect.left) * canvas.width) / rect.width;
      const cy = ((e.clientY - rect.top) * canvas.height) / rect.height;
      const pick = this.viewer3D.markWallAtCanvasPoint(cx, cy);
      if (pick.ok) {
        this.stopReplay();
        this.replayProgress = 0;
        RoutePlannerApp.page.updateMeasurement({
          afterWidthIn: pick.modeledSpanIn,
          sourceKind: "ar-tabletop-pick",
          sourceLabel: `AR Tabletop Mark (z=0 H^-1 at x=${pick.modeledSpanIn.toFixed(2)}")`,
          uncertaintyIn: pick.uncertaintyIn,
        });
      }
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!dragging || !this.viewer3D) return;
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) moved = true;
      if (this.viewMode === "ar") return;
      this.viewer3D.yaw += (e.clientX - lx) * 0.01;
      this.viewer3D.pitch = Math.max(0.15, Math.min(1.45, this.viewer3D.pitch + (e.clientY - ly) * 0.01));
      lx = e.clientX;
      ly = e.clientY;
      this.renderDiagramOnly();
    });
  }

  async setViewMode(mode) {
    this.viewMode = mode;
    for (const [id, m] of [
      ["tab-2d", "2d"],
      ["tab-3d", "3d"],
      ["tab-ar", "ar"],
    ]) {
      document.getElementById(id)?.classList.toggle("active", m === mode);
    }
    const svg = document.getElementById("blueprint-svg");
    const canvasWrap = document.getElementById("tabletop-3d-wrap");
    const arBar = document.getElementById("ar-toolbar");
    // Keep the labeled 2D diagram visible in BOTH "2d" and "ar" modes!
    if (svg) svg.toggleAttribute("hidden", mode === "3d");
    if (canvasWrap) canvasWrap.toggleAttribute("hidden", mode === "2d");
    if (arBar) arBar.toggleAttribute("hidden", mode !== "ar");
    if (this.viewer3D) {
      this.viewer3D.arActive = mode === "ar";
    }
    if (mode !== "ar") {
      this.stopArCamera();
    }
    this.renderDiagramOnly();
  }

  updateScaleEquivalenceNote() {
    const noteEl = document.getElementById("scale-equivalence-note");
    if (!noteEl) return;
    const unit = document.getElementById("ruler-unit")?.value || "in";
    const rVal = document.getElementById("ruler-input")?.value;
    const parts = [];
    const markerEdgePhysical = modeledInToScaleRuler({
      modeledIn: 36,
      rulerUnit: unit,
      scaleRatio: this.scaleRatio,
    });
    if (markerEdgePhysical != null) {
      parts.push(`1:${this.scaleRatio} marker edge = ${markerEdgePhysical.toFixed(2)} ${unit}`);
    }
    const reqOv = this.latestBundle?.evaluation?.requiredSpanOverlay;
    const thresh =
      this.latestBundle?.evaluation?.measurementGuidance?.thresholdIn ??
      reqOv?.thresholdIn ??
      null;
    const targetField =
      this.latestBundle?.evaluation?.measurementGuidance?.primaryField ||
      reqOv?.primaryField ||
      "afterWidthIn";

    this.lastVerifiedRuler = null;
    if (thresh != null && this.latestBundle?.activeCase) {
      const bundle = this.latestBundle;
      const vr = computeVerifiedRulerThreshold({
        modeledSufficientIn: thresh,
        rulerUnit: unit,
        scaleRatio: this.scaleRatio,
        evaluateAtModeled: (candModeled) => {
          const ev = evaluateRoute({
            caseSpec: bundle.activeCase,
            orientation: bundle.orientation,
            doorway: bundle.doorway,
            corridor: { ...bundle.corridor, [targetField]: candModeled },
            tolerances: bundle.tolerances,
            peerStatus: {
              supplierConsented: bundle.peerStatus.supplierConsented,
              venueConsented: bundle.peerStatus.venueConsented,
            },
          });
          return ev.turnResult.outcome;
        },
      });
      this.lastVerifiedRuler = vr;
      if (vr) {
        parts.push(
          `Need >= ${vr.rulerValue.toFixed(2)} ${unit} (= ${formatInches(vr.modeledApplied)} modeled, verified; ±${vr.instrumentUncertaintyModeledIn.toFixed(2)}" instrument tolerance)`
        );
      }
    }
    if (rVal !== undefined && rVal !== "" && Number(rVal) > 0) {
      const mod = scaleMeasurementToModeledIn({
        rulerValue: Number(rVal),
        rulerUnit: unit,
        scaleRatio: this.scaleRatio,
      });
      if (mod != null) {
        const roundedMod = Math.round(mod * 100) / 100;
        parts.push(`Entered ${rVal} ${unit} = ${formatInches(roundedMod)} modeled`);
      }
    }
    noteEl.textContent = parts.join(" · ");

    // Also update Observation Comparison Box (Required clearance vs Observed opposing wall)
    this.renderObservationComparison();
  }

  renderObservationComparison() {
    const bundle = this.latestBundle;
    if (!bundle) return;
    const reqTextEl = document.getElementById("obs-req-text");
    const wallTextEl = document.getElementById("obs-wall-text");
    const pillEl = document.getElementById("observation-source-pill");
    const cautionEl = document.getElementById("obs-uncertainty-caution");

    const reqOv = bundle.evaluation?.requiredSpanOverlay;
    const g = bundle.evaluation?.measurementGuidance;
    const reqSuff = g?.thresholdIn ?? reqOv?.thresholdIn ?? null;
    const reqNec = g?.necessaryMinIn ?? reqOv?.necessaryMinIn ?? null;

    if (reqTextEl) {
      if (reqSuff != null) {
        const vrPart = this.lastVerifiedRuler
          ? ` / >= ${this.lastVerifiedRuler.rulerValue.toFixed(2)} ${this.lastVerifiedRuler.rulerUnit} at 1:${this.lastVerifiedRuler.scaleRatio} (verified ${formatInches(this.lastVerifiedRuler.modeledApplied)})`
          : "";
        reqTextEl.textContent = `W2 >= ${formatInches(reqSuff)}${vrPart} (solver threshold — NOT an observed wall)`;
      } else if (reqNec != null) {
        reqTextEl.textContent = `Analytical min >= ${formatInches(reqNec)} (no planner-verified sufficient W2 found)`;
      } else {
        reqTextEl.textContent = "Unresolved (insufficient corridor/doorway/case facts)";
      }
    }

    const w2 = bundle.corridor?.afterWidthIn;
    const meta = bundle.observationMeta?.afterWidthIn;
    if (w2 == null) {
      if (pillEl) {
        pillEl.textContent = "NOT OBSERVED";
        pillEl.className = "outcome-pill unresolved";
      }
      if (wallTextEl) {
        wallTextEl.textContent =
          "Not observed (Unknown — mark the opposing tabletop wall in AR view or enter a ruler span)";
      }
      if (cautionEl) cautionEl.hidden = true;
    } else {
      const unc = meta?.uncertaintyIn || 0;
      const srcLabel = meta?.sourceLabel || bundle.provenance?.afterWidthIn || "Manual modeled input";
      if (pillEl) {
        const srcTag =
          meta?.sourceKind === "ar-tabletop-pick"
            ? "OBSERVED (AR MARK)"
            : meta?.sourceKind === "tabletop-ruler"
            ? "OBSERVED (RULER)"
            : "OBSERVED (INPUT)";
        pillEl.textContent = srcTag;
        pillEl.className = `outcome-pill ${bundle.evaluation?.turnResult?.outcome === "OBSTRUCTION_PROVED" ? "blocked" : "pass"}`;
      }
      if (wallTextEl) {
        const decUnc = bundle.decision?.uncertaintyLabel || "";
        const intervalTxt = bundle.decision?.interval
          ? ` [interval ${formatBoundInches(bundle.decision.interval.w2Lo, "down")} .. ${formatBoundInches(bundle.decision.interval.w2Hi, "up")}]`
          : "";
        wallTextEl.textContent = `${formatBoundInches(w2, "exact")}${unc ? ` (±${Number(unc.toFixed(4))}")` : ""}${intervalTxt} — ${srcLabel}. ${decUnc}`;
      }
      if (cautionEl) {
        const closeToSuff = reqSuff != null && Math.abs(w2 - reqSuff) <= Math.max(unc, 0.02);
        const closeToNec = reqNec != null && Math.abs(w2 - reqNec) <= Math.max(unc, 0.02);
        if (unc > 0 && (closeToSuff || closeToNec)) {
          cautionEl.textContent = `Boundary Uncertainty Caution: observed ${formatInches(w2)} ± ${unc.toFixed(2)}" overlaps the ${formatInches(reqSuff ?? reqNec)} threshold — measurement/click error could change the verdict.`;
          cautionEl.hidden = false;
        } else {
          cautionEl.hidden = true;
        }
      }
    }

    const cmpEl = document.getElementById("example-wall-comparison");
    if (cmpEl) {
      if (bundle.workflowMode !== "example") {
        cmpEl.hidden = true;
      } else {
        if (meta?.sourceKind === "ar-tabletop-pick" && bundle.decision?.interval) {
          this.comparisonReadings.ar = {
            mid: w2,
            lo: bundle.decision.interval.w2Lo,
            hi: bundle.decision.interval.w2Hi,
            headline: bundle.decision.headline,
          };
        } else if (meta?.sourceKind === "tabletop-ruler" && bundle.decision?.interval) {
          this.comparisonReadings.ruler = {
            mid: w2,
            lo: bundle.decision.interval.w2Lo,
            hi: bundle.decision.interval.w2Hi,
            headline: bundle.decision.headline,
          };
        }
        if (this.comparisonReadings.ar && this.comparisonReadings.ruler) {
          const a = this.comparisonReadings.ar;
          const r = this.comparisonReadings.ruler;
          const contained = r.lo >= a.lo && r.hi <= a.hi;
          cmpEl.textContent =
            `Fixed-wall comparison (same 47.04" synthetic wall): Reading 1 AR Pick = ${a.mid.toFixed(2)}" [${formatBoundInches(a.lo, "down")} .. ${formatBoundInches(a.hi, "up")}] -> "${a.headline}"; ` +
            `Reading 2 Ruler = ${r.mid.toFixed(2)}" [${formatBoundInches(r.lo, "down")} .. ${formatBoundInches(r.hi, "up")}] -> "${r.headline}" ` +
            `(${contained ? "Reading 2 interval is contained within Reading 1 interval" : "Compare both intervals"}).`;
          cmpEl.hidden = false;
        } else {
          cmpEl.hidden = true;
        }
      }
    }

    const exReadoutEl = document.getElementById("example-reading-readout");
    if (exReadoutEl) {
      if (bundle.workflowMode === "example" && w2 != null && (meta?.sourceKind === "ar-tabletop-pick" || meta?.sourceKind === "tabletop-ruler")) {
        const uncTxt = meta?.uncertaintyIn ? ` ±${Number(meta.uncertaintyIn.toFixed(4))}"` : "";
        const intTxt = bundle.decision?.interval
          ? ` [interval ${formatBoundInches(bundle.decision.interval.w2Lo, "down")} .. ${formatBoundInches(bundle.decision.interval.w2Hi, "up")}]`
          : "";
        const rawNote = meta?.rawInputLabel ? ` (input: ${meta.rawInputLabel})` : "";
        exReadoutEl.textContent = `Actual reading (${meta.sourceLabel || meta.sourceKind}): ${formatBoundInches(w2, "exact")}${uncTxt}${intTxt}${rawNote} -> Decision: ${bundle.decision?.headline || "n/a"}`;
        exReadoutEl.hidden = false;
      } else {
        exReadoutEl.hidden = true;
        exReadoutEl.textContent = "";
      }
    }
  }

  loadExampleFixedWallFrame() {
    if (!this.viewer3D) return null;
    if (RoutePlannerApp.state.scenarioMode !== "tabletop") {
      RoutePlannerApp.page.loadPreset("tabletop-one-unknown");
    }
    this.stopArCamera();
    const W = 780;
    const H = 410;
    const pinhole = (yaw, pitch, f, z0, cx, cy, sx = 0, sy = 0) => {
      const cyw = Math.cos(yaw);
      const syw = Math.sin(yaw);
      const cp = Math.cos(pitch);
      const sp = Math.sin(pitch);
      return MARKER_SPEC.tabletopCornersIn.map(([X, Y]) => {
        const rx = X * cyw - Y * syw;
        const ry = X * syw + Y * cyw;
        const cz = ry * sp + z0;
        return [cx + f * ((rx + sx) / cz), cy - f * ((ry * cp + sy) / cz)];
      });
    };
    const corners = pinhole(0.38, 0.72, 720, 150, 390, 215, -5, 0);
    const H_tt = computeHomography(MARKER_SPEC.tabletopCornersIn, corners);
    const wallX = 47.04;
    const rgba = renderSyntheticTestFrame({
      width: W,
      height: H,
      tabletopToPx: H_tt,
      includeMarker: true,
    });
    const offscreen = document.createElement("canvas");
    offscreen.width = W;
    offscreen.height = H;
    const sctx = offscreen.getContext("2d");
    sctx.putImageData(new ImageData(rgba, W, H), 0, 0);
    const wallQuad = [
      [wallX, -95],
      [wallX + 6, -95],
      [wallX + 6, 48],
      [wallX, 48],
    ].map(([x, y]) => applyHomography(H_tt, x, y));
    if (wallQuad.every(Boolean)) {
      sctx.fillStyle = "#475569";
      sctx.beginPath();
      sctx.moveTo(wallQuad[0][0], wallQuad[0][1]);
      for (let i = 1; i < 4; i++) sctx.lineTo(wallQuad[i][0], wallQuad[i][1]);
      sctx.closePath();
      sctx.fill();
    }
    this.exampleFixedH_tt = H_tt;
    this.viewer3D.setSyntheticFrame(
      offscreen,
      "EXAMPLE SYNTHETIC FRAME (Fixed 47.04\" synthetic test wall — no webcam used)"
    );
    this.setViewMode("ar");
    const status = document.getElementById("ar-status");
    if (status) {
      status.textContent =
        "Loaded labeled synthetic example frame (47.04\" fixed test wall, marker locked — no camera needed). Click the fixed wall or use Sample 1 / Sample 2.";
    }
    return { width: W, height: H, H_tt, wallX };
  }

  applyExampleArPick() {
    if (!this.viewer3D) return;
    if (!this.viewer3D.syntheticSourceCanvas || this.viewMode !== "ar") {
      this.loadExampleFixedWallFrame();
    }
    const H_tt = this.exampleFixedH_tt || this.viewer3D.lastRegistration?.tabletopToPx;
    if (!H_tt) return;
    const targetPt = applyHomography(H_tt, 47.04, -22);
    if (!targetPt) return;
    const pick = this.viewer3D.markWallAtCanvasPoint(targetPt[0], targetPt[1]);
    if (pick.ok) {
      this.stopReplay();
      this.replayProgress = 0;
      RoutePlannerApp.page.updateMeasurement({
        afterWidthIn: pick.modeledSpanIn,
        sourceKind: "ar-tabletop-pick",
        sourceLabel: `Example Synthetic Frame AR Mark (z=0 H^-1 on 47.04" fixture, not live camera)`,
        uncertaintyIn: pick.uncertaintyIn,
      });
    }
  }

  applyExampleRefinedRuler() {
    if (RoutePlannerApp.state.scenarioMode !== "tabletop") {
      RoutePlannerApp.page.loadPreset("tabletop-one-unknown");
    }
    const scaleSel = document.getElementById("scale-ratio-select");
    const unitSel = document.getElementById("ruler-unit");
    const rulerInp = document.getElementById("ruler-input");
    if (scaleSel) {
      scaleSel.value = "12";
      this.scaleRatio = 12;
    }
    if (unitSel) unitSel.value = "in";
    if (rulerInp) rulerInp.value = "3.92";
    const modeledIn = scaleMeasurementToModeledIn({
      rulerValue: 3.92,
      rulerUnit: "in",
      scaleRatio: 12,
    });
    const uncIn = Math.ceil(0.005 * 12 * 1000) / 1000;
    this.stopReplay();
    this.replayProgress = 0;
    RoutePlannerApp.page.updateMeasurement({
      afterWidthIn: Math.round(modeledIn * 100) / 100,
      sourceKind: "tabletop-ruler",
      sourceLabel: `Example Refined Ruler Reading (3.92 in @ 1:12 on fixed 47.04" synthetic wall)`,
      uncertaintyIn: uncIn,
      rawInputLabel: "3.92 in @ 1:12",
    });
  }

  async startArCamera() {
    const status = document.getElementById("ar-status");
    if (!navigator.mediaDevices?.getUserMedia) {
      if (status) {
        status.textContent =
          "Camera API unavailable in this browser context. Desktop 3D tabletop preview remains active; physical marker tracking not observed.";
      }
      return;
    }
    try {
      this.arStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
        audio: false,
      });
      const vid = document.getElementById("ar-video");
      vid.srcObject = this.arStream;
      await vid.play();
      this.viewer3D.videoEl = vid;
      this.viewer3D.arActive = true;
      if (status) {
        status.textContent =
          "Camera stream active. Point at a dark-bordered square marker on a flat table to anchor the 3D route overlay.";
      }
      this.startArLoop();
    } catch (err) {
      if (status) {
        status.textContent = `Camera unavailable (${err.message}). Using desktop 3D tabletop fallback; physical marker tracking not observed.`;
      }
    }
  }

  stopArCamera() {
    if (this.arStream) {
      for (const t of this.arStream.getTracks()) t.stop();
      this.arStream = null;
    }
    if (this.viewer3D) {
      this.viewer3D.arActive = false;
      this.viewer3D.videoEl = null;
      this.viewer3D.clearSyntheticFrame();
    }
    this.renderDiagramOnly();
  }

  startArLoop() {
    const tick = () => {
      if (this.viewMode !== "ar" || !this.arStream) return;
      this.renderDiagramOnly();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  getReplayIdleLabel(bundle = this.latestBundle) {
    const code = bundle?.decision?.code;
    if (code === "REMEASURE" || code === "FIT_UNSPECIFIED_UNCERTAINTY") {
      return "Preview at estimated width";
    }
    return "Play Replay";
  }

  toggleReplay() {
    if (this.isPlaying) {
      this.stopReplay();
      return;
    }
    if (!this.latestBundle?.evaluation?.path?.found) return;
    if (this.replayProgress >= 0.999) this.replayProgress = 0;
    this.isPlaying = true;
    this.lastFrameTime = performance.now();
    const btn = document.getElementById("btn-play");
    if (btn) btn.textContent = "Pause Replay";
    const step = (now) => {
      if (!this.isPlaying) return;
      const dt = (now - this.lastFrameTime) / 1000;
      this.lastFrameTime = now;
      this.replayProgress = Math.min(1, this.replayProgress + dt * 0.22 * this.speed);
      this.renderDiagramOnly();
      if (this.replayProgress >= 1) {
        this.stopReplay();
      } else {
        this.rafId = requestAnimationFrame(step);
      }
    };
    this.rafId = requestAnimationFrame(step);
  }

  stopReplay() {
    this.isPlaying = false;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = null;
    const btn = document.getElementById("btn-play");
    if (btn) btn.textContent = this.getReplayIdleLabel();
  }

  renderDiagramOnly() {
    if (!this.latestBundle) return;
    const svg = document.getElementById("blueprint-svg");
    const scrubber = document.getElementById("replay-scrubber");
    if (scrubber) scrubber.value = String(Math.round(this.replayProgress * 100));

    let readout = "Static view";
    if (svg && (this.viewMode === "2d" || this.viewMode === "ar")) {
      const res = renderBlueprintSvg(svg, this.latestBundle, this.replayProgress, this.focusedSpan);
      if (res?.activePose) {
        const deg = ((res.activePose.theta * 180) / Math.PI).toFixed(1);
        const unit = this.latestBundle?.unitSystem || "in";
        const clr = res.liveClearance
          ? unit === "cm"
            ? `${inchesToCm(res.liveClearance.clearanceIn).toFixed(2)} cm (${res.liveClearance.clearanceIn.toFixed(2)}")`
            : `${res.liveClearance.clearanceIn.toFixed(2)}"`
          : "n/a";
        const xTxt = unit === "cm" ? `${inchesToCm(res.activePose.x).toFixed(1)} cm` : `${res.activePose.x.toFixed(1)}"`;
        const yTxt = unit === "cm" ? `${inchesToCm(res.activePose.y).toFixed(1)} cm` : `${res.activePose.y.toFixed(1)}"`;
        readout = `Pose: x=${xTxt}, y=${yTxt}, θ=${deg}° | Min wall clearance: ${clr}`;
      }
    }
    if (this.viewer3D && (this.viewMode === "3d" || this.viewMode === "ar")) {
      this.viewer3D.render(this.latestBundle, this.replayProgress);
      const pill = document.getElementById("ar-tracking-pill");
      if (pill && this.viewMode === "ar") {
        const st = this.viewer3D.trackingStatus;
        pill.textContent =
          st === "LOCKED"
            ? "LOCKED (z=0 plane)"
            : st === "AMBIGUOUS"
            ? "AMBIGUOUS (overlay hidden)"
            : "LOST (overlay hidden)";
        pill.className = `outcome-pill ${st === "LOCKED" ? "pass" : st === "AMBIGUOUS" ? "blocked" : "unresolved"}`;
      }
    }
    const poseEl = document.getElementById("pose-readout");
    if (poseEl) poseEl.textContent = readout;
  }

  render(bundle) {
    const unit = bundle.unitSystem || "in";
    const isExample = bundle.workflowMode === "example";
    const isCustomCase = bundle.caseSourceMode === "custom";

    // Top-level Start Screen active buttons
    const btnDelivery = document.getElementById("btn-start-delivery");
    const btnExample = document.getElementById("btn-start-example");
    if (btnDelivery) {
      btnDelivery.classList.toggle("active", !isExample);
      btnDelivery.setAttribute("aria-pressed", String(!isExample));
    }
    if (btnExample) {
      btnExample.classList.toggle("active", isExample);
      btnExample.setAttribute("aria-pressed", String(isExample));
    }

    const exBar = document.getElementById("example-controls-bar");
    if (exBar) exBar.hidden = !isExample;
    const clrRouteBtn = document.getElementById("btn-clear-my-route");
    if (clrRouteBtn) clrRouteBtn.hidden = isExample;

    // Unit toggle buttons & unit labels
    const btnIn = document.getElementById("btn-unit-in");
    const btnCm = document.getElementById("btn-unit-cm");
    if (btnIn) {
      btnIn.classList.toggle("active", unit === "in");
      btnIn.setAttribute("aria-pressed", String(unit === "in"));
    }
    if (btnCm) {
      btnCm.classList.toggle("active", unit === "cm");
      btnCm.setAttribute("aria-pressed", String(unit === "cm"));
    }
    for (const el of document.querySelectorAll(".unit-label")) {
      el.textContent = unit;
    }

    // Case source toggle (Supplier catalog vs Custom rigid case)
    const btnCaseSup = document.getElementById("btn-case-supplier");
    const btnCaseCust = document.getElementById("btn-case-custom");
    if (btnCaseSup) {
      btnCaseSup.classList.toggle("active", !isCustomCase);
      btnCaseSup.setAttribute("aria-pressed", String(!isCustomCase));
    }
    if (btnCaseCust) {
      btnCaseCust.classList.toggle("active", isCustomCase);
      btnCaseCust.setAttribute("aria-pressed", String(isCustomCase));
    }
    const supPanel = document.getElementById("supplier-case-panel");
    const custPanel = document.getElementById("custom-case-panel");
    if (supPanel) supPanel.hidden = isCustomCase;
    if (custPanel) custPanel.hidden = !isCustomCase;

    // Example sub-mode pills
    document.getElementById("btn-mode-real")?.classList.toggle("active", bundle.scenarioMode === "real-records");
    document.getElementById("btn-mode-tabletop")?.classList.toggle("active", bundle.scenarioMode === "tabletop");

    const modeBanner = document.getElementById("scenario-banner");
    if (modeBanner) {
      modeBanner.className = `scenario-banner ${bundle.scenarioMode === "tabletop" ? "tabletop" : "real"}`;
      if (!isExample) {
        modeBanner.textContent =
          "CHECK MY DELIVERY — Enter your own rigid case and route measurements (or verify a supplier). Blank spans remain unknown until measured.";
      } else {
        modeBanner.textContent =
          bundle.scenarioMode === "real-records"
            ? "EXAMPLE MODE · HISTORICAL PUBLISHED RECORDS — Orbus OCF specs + Historical Albany Capital Center / Lucky Leaf Expo 2023 manual (distinct from your delivery)."
            : "EXAMPLE MODE · TABLETOP SCENARIO (SYNTHETIC SCENE) — Camera-free test geometry (distinct from your delivery and published venue docs).";
      }
    }

    // Populate case dropdown in active unit
    const caseSel = document.getElementById("case-select");
    if (caseSel) {
      const currentVal = bundle.activeCaseId;
      if (!bundle.cases.length) {
        caseSel.innerHTML = '<option value="">— No consented supplier cases loaded (UNRESOLVED) —</option>';
      } else {
        caseSel.innerHTML = bundle.cases
          .map((c) => {
            const dims = `${formatLengthInUnit(c.lengthIn, unit)} × ${formatLengthInUnit(c.widthIn, unit)} × ${formatLengthInUnit(c.heightIn, unit)}`;
            return `<option value="${c.id}" ${c.id === currentVal ? "selected" : ""}>${c.name} (${dims})</option>`;
          })
          .join("");
      }
    }

    // Sync custom case inputs without clobbering focused field
    const syncCustomText = (id, val) => {
      const el = document.getElementById(id);
      if (el && document.activeElement !== el) {
        el.value = val ?? "";
      }
    };
    const syncNumDisp = (id, inVal, rawKey) => {
      const el = document.getElementById(id);
      if (el && document.activeElement !== el) {
        el.value = formatInputValue(inVal, bundle.rawInputs?.[rawKey], unit);
      }
    };
    syncCustomText("inp-case-name", bundle.customCase?.name || "My Custom Rigid Case");
    syncNumDisp("inp-case-length", bundle.customCase?.lengthIn, "customLength");
    syncNumDisp("inp-case-width", bundle.customCase?.widthIn, "customWidth");
    syncNumDisp("inp-case-height", bundle.customCase?.heightIn, "customHeight");

    const venueSel = document.getElementById("venue-select");
    if (venueSel) {
      const options = RoutePlannerApp.getVenueOptions();
      const signature = options.map((option) => `${option.network}:${option.label}`).join("|");
      if (venueSel.dataset.signature !== signature) {
        venueSel.replaceChildren(
          ...options.map((option) => {
            const el = document.createElement("option");
            el.value = option.network;
            el.textContent = option.label;
            return el;
          })
        );
        venueSel.dataset.signature = signature;
      }
      venueSel.value = bundle.venueSelection;
    }

    const supStatusEl = document.getElementById("supplier-connect-status");
    if (supStatusEl) {
      supStatusEl.textContent =
        bundle.supplierPeer.mode === "external-link"
          ? `External supplier peer: ${bundle.supplierPeer.url} — ${bundle.peerStatus.supplierMode}`
          : `Active supplier peer: Orbus OCF Adapter (${bundle.peerStatus.supplierMode})`;
    }

    const infBanner = document.getElementById("inference-mode-banner");
    if (infBanner) {
      infBanner.className = `scenario-banner ${bundle.inferenceMode.kind === "real-model-byok" ? "tabletop" : "real"}`;
      infBanner.textContent = `Inference Mode: ${bundle.inferenceMode.label}`;
    }
    const orientSel = document.getElementById("orientation-select");
    if (orientSel) orientSel.value = bundle.orientation;

    // Sync route inputs without clobbering focused empty edits
    const syncRawNum = (id, val) => {
      const el = document.getElementById(id);
      if (el && document.activeElement !== el) {
        el.value = val == null ? "" : String(val);
      }
    };
    syncNumDisp("inp-w1", bundle.corridor.approachWidthIn, "approachWidthIn");
    syncNumDisp("inp-w2", bundle.corridor.afterWidthIn, "afterWidthIn");
    syncNumDisp("inp-door-w", bundle.doorway.widthIn, "doorWidthIn");
    syncNumDisp("inp-door-h", bundle.doorway.heightIn, "doorHeightIn");
    syncRawNum("tol-side", bundle.tolerances.sideClearanceIn);
    syncRawNum("tol-top", bundle.tolerances.topClearanceIn);

    // Separate Result Cards: Doorway vs Complete Modeled Turn
    const ev = bundle.evaluation;
    const renderOutcomeCard = (cardId, badgeId, sentenceId, reasonId, res) => {
      const card = document.getElementById(cardId);
      const badge = document.getElementById(badgeId);
      const sentence = document.getElementById(sentenceId);
      const reason = document.getElementById(reasonId);
      if (!card || !res) return;
      const cls =
        res.outcome === OUTCOME.DEMONSTRATED
          ? "pass"
          : res.outcome === OUTCOME.OBSTRUCTION_PROVED
          ? "blocked"
          : "unresolved";
      card.className = `result-card ${cls}`;
      if (badge) {
        badge.textContent = res.outcome;
        badge.className = `outcome-pill ${cls}`;
      }
      if (sentence) sentence.textContent = res.sentence;
      if (reason) reason.textContent = res.reason || "";
    };

    renderOutcomeCard(
      "card-doorway",
      "badge-doorway",
      "sentence-doorway",
      "reason-doorway",
      ev.doorwayResult
    );
    renderOutcomeCard("card-turn", "badge-turn", "sentence-turn", "reason-turn", ev.turnResult);

    // Override Turn card framing with measurement-aware Coordinator Decision while preserving midpoint detail
    const dec = bundle.decision;
    if (dec) {
      const turnCard = document.getElementById("card-turn");
      if (turnCard) turnCard.className = `result-card ${dec.pillClass || "unresolved"}`;
      const dPill = document.getElementById("decision-pill-turn");
      if (dPill) {
        dPill.textContent = dec.pill;
        dPill.className = `outcome-pill ${dec.pillClass || "unresolved"}`;
      }
      const dHead = document.getElementById("decision-headline-turn");
      if (dHead) dHead.textContent = dec.headline;
      const dExp = document.getElementById("decision-explanation-turn");
      if (dExp) dExp.textContent = dec.explanation || "";
      const dNext = document.getElementById("decision-next-action-turn");
      if (dNext) dNext.textContent = dec.nextAction || "Review measurement status below.";
      const dScope = document.getElementById("decision-scope-turn");
      if (dScope) dScope.textContent = `${dec.uncertaintyLabel} ${dec.scopeNote}`;
    }

    // Highlight matching controlling span field on left input form
    const controllingField = ev.measurementGuidance?.primaryField || null;
    for (const el of document.querySelectorAll(".measure-field[data-span]")) {
      el.classList.toggle("is-controlling", el.getAttribute("data-span") === controllingField);
    }

    // Swept verification badge
    const sweptBadge = document.getElementById("swept-badge");
    if (sweptBadge) {
      if (ev.path?.found) {
        const lb = ev.path.swept.minContinuousLowerBoundIn;
        const eps = ev.path.swept.maxIntervalErrorBoundIn;
        sweptBadge.textContent = `Conservative Swept Proof: ${ev.path.poses.length} poses, ${ev.path.swept.totalSubSteps} checks (${ev.path.swept.totalAdaptiveSplits} adaptive splits), continuous lower bound ${lb.toFixed(3)}" (max interval bound ${eps.toFixed(4)}")`;
        sweptBadge.hidden = false;
      } else {
        sweptBadge.hidden = true;
      }
    }

    // Enable/disable replay controls + label borderline preview honestly
    const hasPath = !!ev.path?.found;
    for (const id of ["btn-play", "btn-reset-replay", "replay-scrubber"]) {
      const el = document.getElementById(id);
      if (el) el.disabled = !hasPath;
    }
    const playBtn = document.getElementById("btn-play");
    if (playBtn && !this.isPlaying) {
      playBtn.textContent = this.getReplayIdleLabel(bundle);
    }
    const estPill = document.getElementById("replay-estimate-pill");
    if (estPill) {
      const isEstimateOnly =
        hasPath && (dec?.code === "REMEASURE" || dec?.code === "FIT_UNSPECIFIED_UNCERTAINTY");
      estPill.hidden = !isEstimateOnly;
    }

    // Stated Assumptions panel
    const assumEl = document.getElementById("assumptions-list");
    if (assumEl) {
      assumEl.innerHTML = Object.entries(ev.assumptions)
        .map(([k, v]) => `<li><strong>${k}:</strong> ${v}</li>`)
        .join("");
    }

    // "Show me what to measure" interactive guidance box
    const guideBox = document.getElementById("measure-guidance-box");
    const guideHeadline = document.getElementById("measure-headline");
    const guideWhy = document.getElementById("measure-why");
    const guideRow = document.getElementById("guided-input-row");
    const guideLabel = document.getElementById("guided-label");
    if (guideBox) {
      const g = ev.measurementGuidance;
      if (g) {
        guideBox.hidden = false;
        guideBox.className = `measure-box ${g.controlsOutcome ? "controlling" : "info"}`;
        if (guideHeadline) guideHeadline.textContent = g.headline;
        if (guideWhy) guideWhy.textContent = g.whyItMatters || "";
        if (guideRow && guideLabel && g.primaryField) {
          const friendlyField = {
            approachWidthIn: "Hallway before the turn [H1]",
            afterWidthIn: "Hallway after the turn [H2]",
            doorWidthIn: "Doorway clear width [D-W]",
            doorHeightIn: "Doorway clear height [D-H]",
          }[g.primaryField] || g.primaryLabel;
          guideRow.hidden = !g.endpoints;
          guideLabel.textContent = `Enter ${friendlyField} (${unit}):`;
          const guidedInp = document.getElementById("guided-input");
          if (guidedInp) {
            guidedInp.placeholder =
              g.thresholdIn != null
                ? unit === "cm"
                  ? String(Number(inchesToCm(g.thresholdIn).toFixed(2)))
                  : String(g.thresholdIn)
                : `Enter ${unit}`;
          }
        }
        const exBtn = document.getElementById("btn-open-example-ar");
        if (exBtn) exBtn.hidden = !isExample;
      } else if (!bundle.peerStatus.supplierConsented || !bundle.peerStatus.venueConsented) {
        guideBox.hidden = false;
        guideBox.className = "measure-box info";
        if (guideHeadline) {
          guideHeadline.textContent =
            "A Cognizant peer publisher was declined or not verified. Re-verify peers with visitor consent to determine missing route facts.";
        }
        if (guideWhy) guideWhy.textContent = "";
        if (guideRow) guideRow.hidden = true;
      } else {
        guideBox.hidden = true;
      }
    }
    this.updateScaleEquivalenceNote();

    // Fact Provenance Ledger
    const provBody = document.getElementById("provenance-rows");
    if (provBody) {
      const c = bundle.activeCase;
      const fmtCaseVal = () => {
        if (!bundle.peerStatus.supplierConsented && !isCustomCase) return "UNRESOLVED (Peer Denied / Awaiting Consent)";
        if (!c) return "UNRESOLVED (No active case)";
        const dims = `${formatLengthInUnit(c.lengthIn, unit, bundle.rawInputs?.customLength?.unit === unit ? bundle.rawInputs.customLength.num : null)} × ${formatLengthInUnit(c.widthIn, unit, bundle.rawInputs?.customWidth?.unit === unit ? bundle.rawInputs.customWidth.num : null)} × ${formatLengthInUnit(c.heightIn, unit, bundle.rawInputs?.customHeight?.unit === unit ? bundle.rawInputs.customHeight.num : null)}`;
        return `${dims} (${c.name})${c.isCustom ? " [User-provided]" : ""}`;
      };
      const doorMetaKind = bundle.observationMeta?.doorway?.sourceKind || "";
      const doorIsManual = doorMetaKind.startsWith("coordinator-manual");
      const doorValue =
        !bundle.peerStatus.venueConsented && !doorIsManual
          ? "UNRESOLVED (Peer Denied)"
          : `${formatLengthInUnit(bundle.doorway.widthIn, unit, bundle.rawInputs?.doorWidthIn?.unit === unit ? bundle.rawInputs.doorWidthIn.num : null)} × ${formatLengthInUnit(bundle.doorway.heightIn, unit, bundle.rawInputs?.doorHeightIn?.unit === unit ? bundle.rawInputs.doorHeightIn.num : null)}`;
      const doorSource = doorIsManual
        ? "User-provided delivery input"
        : isExample ||
            doorMetaKind === "cognizant-peer" ||
            bundle.peerStatus.venueMode === "cognizant-peer-verified" ||
            !bundle.peerStatus.venueConsented
          ? bundle.peerStatus.venuePublisher
          : "Blank / Not entered";
      const w1Unresolved = String(bundle.provenance.approachWidthIn || "").startsWith("UNRESOLVED");
      const w2Unresolved = String(bundle.provenance.afterWidthIn || "").startsWith("UNRESOLVED");
      const rows = [
        {
          fact: "Shipping Case Dimensions",
          value: fmtCaseVal(),
          source: c?.isCustom ? "User-provided custom case" : bundle.peerStatus.supplierPublisher,
          detail: bundle.provenance.caseDims,
        },
        {
          fact: "Doorway Clear Span (D-W × D-H)",
          value: doorValue,
          source: doorSource,
          detail: bundle.provenance.doorway,
        },
        {
          fact: "Hallway Before the Turn (H1)",
          value: formatLengthInUnit(
            bundle.corridor.approachWidthIn,
            unit,
            bundle.rawInputs?.approachWidthIn?.unit === unit ? bundle.rawInputs.approachWidthIn.num : null
          ),
          source:
            bundle.corridor.approachWidthIn == null
              ? w1Unresolved
                ? bundle.peerStatus.venuePublisher
                : isExample || bundle.peerStatus.venueMode === "cognizant-peer-verified"
                  ? "Missing from selected venue record"
                  : "Missing / Unknown"
              : bundle.observationMeta?.approachWidthIn?.sourceLabel ||
                (!isExample ? "User-provided measurement" : "Coordinator Observation"),
          detail: bundle.provenance.approachWidthIn,
        },
        {
          fact: "Hallway After the Turn (H2)",
          value:
            bundle.corridor.afterWidthIn == null
              ? w2Unresolved
                ? "UNRESOLVED (Peer Denied)"
                : "NOT OBSERVED (Unknown)"
              : `${formatLengthInUnit(bundle.corridor.afterWidthIn, unit, bundle.rawInputs?.afterWidthIn?.unit === unit ? bundle.rawInputs.afterWidthIn.num : null)}${bundle.observationMeta?.afterWidthIn?.uncertaintyIn ? ` (±${bundle.observationMeta.afterWidthIn.uncertaintyIn.toFixed(2)}")` : ""}`,
          source:
            bundle.corridor.afterWidthIn == null
              ? w2Unresolved
                ? bundle.peerStatus.venuePublisher
                : "Not observed (Required line only)"
              : bundle.observationMeta?.afterWidthIn?.sourceLabel || "Coordinator Observation",
          detail: bundle.provenance.afterWidthIn,
        },
      ];
      provBody.innerHTML = rows
        .map(
          (r) => `
          <tr>
            <td><strong>${r.fact}</strong></td>
            <td><code>${r.value}</code></td>
            <td>${r.source}</td>
            <td>${r.detail}</td>
          </tr>`
        )
        .join("");
    }

    // Browser-Side Peer Trace Evidence List
    const traceEl = document.getElementById("peer-trace-list");
    if (traceEl) {
      if (bundle.peerTraceEvents.length === 0) {
        traceEl.innerHTML =
          '<li class="muted">No live Cognizant peer calls executed yet in this tab. Click "Verify Peers via Cognizant Protocol" above.</li>';
      } else {
        traceEl.innerHTML = [...bundle.peerTraceEvents]
          .slice(-14)
          .reverse()
          .map(
            (e) =>
              `<li><code>[${e.eventType}]</code> ${e.peerOrigin || e.origin || ""} ${e.tool || ""} <strong>${e.status || ""}</strong> — ${e.detail || ""}</li>`
          )
          .join("");
      }
    }

    this.renderMeasurementRequest(bundle);
    this.renderSessionStatus(bundle);
    this.renderDiagramOnly();
  }
}

if (typeof document !== "undefined") {
  window.addEventListener("DOMContentLoaded", () => {
    const ui = new PlannerUI();
    ui.init();
    window.__routePlannerUI = ui;
  });
}
