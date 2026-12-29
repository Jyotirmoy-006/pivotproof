import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import timers from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { cmToInches, inchesToCm, OUTCOME } from "../planner/geometry.js";
import { RoutePlannerApp } from "../planner/state.js";
import { launchHeadlessChrome } from "../scripts/chrome_harness.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PLANNER_DIR = path.join(ROOT, "planner");
const SCREENSHOT_DIR = process.env.PIVOTPROOF_SCREENSHOT_DIR || null;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

function startStaticPlannerServer() {
  const server = http.createServer((req, res) => {
    const cleanUrl = (req.url || "/").split("?")[0];
    const rel = cleanUrl === "/" ? "index.html" : cleanUrl.replace(/^\/+/, "");
    const abs = path.resolve(PLANNER_DIR, rel);
    if (!abs.startsWith(PLANNER_DIR) || !existsSync(abs)) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    const ext = path.extname(abs);
    res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
    res.end(readFileSync(abs));
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}/` });
    });
  });
}

test("T06 Coordinator UI branding & blank initial custom state isolation", () => {
  const html = readFileSync(path.join(PLANNER_DIR, "index.html"), "utf8");
  const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
  assert.ok(titleMatch, "index.html must define a <title>");
  assert.doesNotMatch(titleMatch[1], /\bT01\b/);
  const h1Match = html.match(/<h1>([^<]+)<\/h1>/i);
  assert.ok(h1Match, "index.html must define an <h1>");
  assert.doesNotMatch(h1Match[1], /\bT01\b/);

  RoutePlannerApp.page.resetState();
  const initial = RoutePlannerApp.page.getState();
  assert.equal(initial.workflowMode, "custom");
  assert.equal(initial.doorway.widthIn, null);
  assert.equal(initial.doorway.heightIn, null);
  assert.equal(initial.corridor.approachWidthIn, null);
  assert.equal(initial.corridor.afterWidthIn, null);
});

test("T06 Metric custom case + near-boundary cm/in unit invariance + custom/example zero-leakage", () => {
  RoutePlannerApp.page.resetState();

  // 1. Custom rigid case entered in cm (~51.18 x 38.98 x 24.02 in), leave H2 blank
  RoutePlannerApp.page.setUnitSystem("cm");
  RoutePlannerApp.page.updateCustomCase({
    name: "Euro Booth Case",
    length: 130,
    width: 99,
    height: 61,
    unit: "cm",
  });
  let st = RoutePlannerApp.page.updateMeasurement({
    doorWidth: 290,
    doorHeight: 235,
    approachWidth: 118,
    unit: "cm",
  });
  assert.equal(st.ok, true);
  assert.equal(st.activeCase.isCustom, true);
  assert.equal(st.corridor.afterWidthIn, null);
  assert.equal(st.evaluation.doorwayResult.outcome, OUTCOME.DEMONSTRATED);
  assert.equal(st.evaluation.turnResult.outcome, OUTCOME.UNRESOLVED);
  assert.equal(st.evaluation.measurementGuidance.primaryField, "afterWidthIn");
  assert.equal(st.evaluation.measurementGuidance.controlsOutcome, true);
  assert.match(st.provenance.caseDims, /User-provided custom case/i);
  assert.match(st.provenance.approachWidthIn, /User-provided measurement/i);

  // 2. Near-boundary invariance when switching display units cm <-> in
  // Check exact fit boundary: 46.94" (= 119.2276 cm) vs obstruction boundary: 46.92" (= 119.1768 cm)
  RoutePlannerApp.page.selectCase("ocf"); // 51x39x24 in
  st = RoutePlannerApp.page.updateMeasurement({
    doorWidthIn: 114,
    doorHeightIn: 92,
    approachWidthIn: 46,
    afterWidthIn: 46.94,
  });
  assert.equal(st.evaluation.turnResult.outcome, OUTCOME.DEMONSTRATED);
  st = RoutePlannerApp.page.setUnitSystem("cm");
  assert.equal(st.unitSystem, "cm");
  assert.equal(st.corridor.afterWidthIn, 46.94);
  assert.equal(st.evaluation.turnResult.outcome, OUTCOME.DEMONSTRATED);
  st = RoutePlannerApp.page.setUnitSystem("in");
  assert.equal(st.corridor.afterWidthIn, 46.94);
  assert.equal(st.evaluation.turnResult.outcome, OUTCOME.DEMONSTRATED);

  // Also test entering close value directly in cm: 119.18 cm (~46.921 in -> obstructed)
  st = RoutePlannerApp.page.setUnitSystem("cm");
  st = RoutePlannerApp.page.updateMeasurement({ afterWidth: 119.18, unit: "cm" });
  const exactIn = st.corridor.afterWidthIn;
  assert.ok(Math.abs(exactIn - cmToInches(119.18)) < 1e-12);
  assert.equal(st.evaluation.turnResult.outcome, OUTCOME.OBSTRUCTION_PROVED);
  st = RoutePlannerApp.page.setUnitSystem("in");
  assert.equal(st.corridor.afterWidthIn, exactIn);
  assert.equal(st.evaluation.turnResult.outcome, OUTCOME.OBSTRUCTION_PROVED);
  st = RoutePlannerApp.page.setUnitSystem("cm");
  assert.equal(st.rawInputs.afterWidthIn.num, 119.18);
  assert.equal(st.evaluation.turnResult.outcome, OUTCOME.OBSTRUCTION_PROVED);

  // 3. Re-enter clean custom cm state, switch to Example (which populates 114, 92, 46, 47.04),
  //    then return to Check my delivery and prove zero synthetic leakage!
  RoutePlannerApp.page.resetState();
  RoutePlannerApp.page.setUnitSystem("cm");
  RoutePlannerApp.page.updateCustomCase({ name: "My Cm Crate", length: 130, width: 99, height: 61, unit: "cm" });
  RoutePlannerApp.page.updateMeasurement({ doorWidth: 290, doorHeight: 235, approachWidth: 118, unit: "cm" });

  const ex = RoutePlannerApp.page.loadPreset("tabletop-one-unknown");
  assert.equal(ex.workflowMode, "example");
  assert.equal(ex.doorway.widthIn, 114);
  assert.equal(ex.corridor.approachWidthIn, 46);
  const exBorder = RoutePlannerApp.page.updateMeasurement({
    afterWidthIn: 47.02,
    sourceKind: "ar-tabletop-pick",
    uncertaintyIn: 0.29,
  });
  assert.equal(exBorder.decision.headline, "Measure this width again");

  const restored = RoutePlannerApp.page.startMyDelivery();
  assert.equal(restored.workflowMode, "custom");
  assert.equal(restored.unitSystem, "cm");
  assert.equal(restored.caseSourceMode, "custom");
  assert.equal(restored.customCase.name, "My Cm Crate");
  assert.ok(Math.abs(restored.customCase.lengthIn - cmToInches(130)) < 1e-9);
  assert.ok(Math.abs(restored.doorway.widthIn - cmToInches(290)) < 1e-9);
  assert.ok(Math.abs(restored.corridor.approachWidthIn - cmToInches(118)) < 1e-9);
  assert.equal(restored.corridor.afterWidthIn, null, "H2 must remain unknown without example leakage");

  RoutePlannerApp.page.resetState();
});

test("T06 Browser E2E: custom cm flow, unit toggle, example replay copy, isolation, mobile & keyboard nav", async () => {
  const srv = await startStaticPlannerServer();
  let browser = null;
  try {
    browser = await launchHeadlessChrome({ windowSize: "1360,1040" });
    const { pipe, sessionId } = browser;

    const evalJS = async (expression) => {
      const res = await pipe.send(
        "Runtime.evaluate",
        { expression, awaitPromise: true, returnByValue: true },
        sessionId
      );
      if (res.exceptionDetails) {
        throw new Error(`Browser JS exception: ${JSON.stringify(res.exceptionDetails)}`);
      }
      return res.result?.value;
    };

    const waitFor = async (expression, timeoutMs = 10000) => {
      const t0 = Date.now();
      while (Date.now() - t0 < timeoutMs) {
        const v = await evalJS(expression);
        if (v) return v;
        await timers.setTimeout(100);
      }
      throw new Error(`Timed out waiting for: ${expression}`);
    };

    await pipe.send("Page.navigate", { url: srv.url }, sessionId);
    await waitFor(`window.__routePlannerUI && document.getElementById('btn-start-delivery')`);

    // 1. Verify fresh start screen: two actions, no "T01", blank route inputs, collapsed Technical details
    const landing = await evalJS(`({
      title: document.title,
      h1: document.querySelector('h1')?.textContent,
      startDeliv: document.getElementById('btn-start-delivery')?.textContent?.trim(),
      startEx: document.getElementById('btn-start-example')?.textContent?.trim(),
      techOpen: document.getElementById('technical-details')?.open,
      dw: document.getElementById('inp-door-w')?.value,
      dh: document.getElementById('inp-door-h')?.value,
      w1: document.getElementById('inp-w1')?.value,
      w2: document.getElementById('inp-w2')?.value,
    })`);
    assert.doesNotMatch(landing.title, /\bT01\b/);
    assert.doesNotMatch(landing.h1, /\bT01\b/);
    assert.equal(landing.startDeliv, "Check my delivery");
    assert.equal(landing.startEx, "Try an example");
    assert.equal(landing.techOpen, false);
    assert.equal(landing.dw, "");
    assert.equal(landing.dh, "");
    assert.equal(landing.w1, "");
    assert.equal(landing.w2, "");

    // 2. Enter custom case in centimetres, verify #venue-select remains visible, leave Hallway after the turn blank
    const cmMissingState = await evalJS(`(() => {
      document.getElementById('btn-case-custom').click();
      document.getElementById('btn-unit-cm').click();
      const setInp = (id, val) => {
        const el = document.getElementById(id);
        el.value = String(val);
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      setInp('inp-case-name', 'Custom Booth Crate');
      setInp('inp-case-length', 130);
      setInp('inp-case-width', 99);
      setInp('inp-case-height', 61);
      setInp('inp-door-w', 290);
      setInp('inp-door-h', 235);
      setInp('inp-w1', 118);

      const h2Field = document.querySelector('.measure-field[data-span="afterWidthIn"]');
      const venueBox = document.getElementById('venue-select');
      return {
        venueVisibleWithCustomCase: Boolean(venueBox && venueBox.offsetParent !== null),
        svgText: document.getElementById('blueprint-svg').textContent,
        h2Highlight: h2Field?.classList.contains('is-controlling'),
        guidanceHeadline: document.getElementById('measure-headline')?.textContent,
        doorBadge: document.getElementById('badge-doorway')?.textContent,
        turnHeadline: document.getElementById('decision-headline-turn')?.textContent,
        w2RawVal: document.getElementById('inp-w2').value,
      };
    })()`);
    assert.equal(cmMissingState.venueVisibleWithCustomCase, true, "Venue selector must remain visible when using custom case");
    assert.equal(cmMissingState.doorBadge, "DEMONSTRATED");
    assert.equal(cmMissingState.h2Highlight, true, "Missing H2 field must be highlighted");
    assert.match(cmMissingState.svgText, /\[H2\] Hallway after turn: UNKNOWN/);
    assert.match(cmMissingState.svgText, /\[H2\] Need >=/);
    assert.equal(cmMissingState.w2RawVal, "");

    if (SCREENSHOT_DIR) {
      mkdirSync(SCREENSHOT_DIR, { recursive: true });
      await evalJS(`window.scrollTo(0, 0)`);
      await timers.setTimeout(150);
      const ssCust = await pipe.send("Page.captureScreenshot", { format: "png" }, sessionId);
      writeFileSync(path.join(SCREENSHOT_DIR, "t06_desktop_custom_cm.png"), Buffer.from(ssCust.data, "base64"));
    }

    // 3. Test keyboard navigation & unit switching stability on a boundary value
    // Use real CDP Tab to move between unit toggle buttons and Enter (with text "\r") to activate
    await evalJS(`document.getElementById('btn-unit-in').focus()`);
    await pipe.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: 13 }, sessionId);
    await pipe.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 }, sessionId);
    const inToggle = await evalJS(`({
      unit: window.__routePlannerUI.latestBundle.unitSystem,
      doorIn: window.__routePlannerUI.latestBundle.doorway.widthIn,
      w1Val: document.getElementById('inp-w1').value,
      w2Val: document.getElementById('inp-w2').value,
    })`);
    assert.equal(inToggle.unit, "in");
    assert.ok(Math.abs(inToggle.doorIn - cmToInches(290)) < 1e-9);
    assert.equal(inToggle.w2Val, "");

    // Verify Tab navigates focus cleanly from btn-unit-in -> btn-unit-cm
    await pipe.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 }, sessionId);
    await pipe.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 }, sessionId);
    const activeAfterTab = await evalJS(`document.activeElement?.id`);
    assert.equal(activeAfterTab, "btn-unit-cm");

    // Return to cm via UI button and confirm exact original raw '130' and '118' stay exact
    const backToCm = await evalJS(`(() => {
      document.getElementById('btn-unit-cm').click();
      return {
        unit: window.__routePlannerUI.latestBundle.unitSystem,
        lenVal: document.getElementById('inp-case-length').value,
        doorVal: document.getElementById('inp-door-w').value,
        w1Val: document.getElementById('inp-w1').value,
        w2Val: document.getElementById('inp-w2').value,
      };
    })()`);
    assert.equal(backToCm.unit, "cm");
    assert.equal(backToCm.lenVal, "130");
    assert.equal(backToCm.doorVal, "290");
    assert.equal(backToCm.w1Val, "118");
    assert.equal(backToCm.w2Val, "");

    // 4. Open Example, reproduce "Measure this width again" + "Preview at estimated width", then refine
    const exStep1 = await evalJS(`(() => {
      document.getElementById('btn-start-example').click();
      document.getElementById('btn-mode-tabletop').click();
      document.getElementById('btn-open-example-ar').click();
      document.getElementById('btn-example-ar-pick').click();
      return {
        headline: document.getElementById('decision-headline-turn')?.textContent,
        playLabel: document.getElementById('btn-play')?.textContent,
        estPillVisible: !document.getElementById('replay-estimate-pill')?.hidden,
        estPillText: document.getElementById('replay-estimate-pill')?.textContent,
        replayDisabled: document.getElementById('btn-play')?.disabled,
      };
    })()`);
    assert.equal(exStep1.headline, "Measure this width again");
    assert.equal(exStep1.playLabel, "Preview at estimated width");
    assert.equal(exStep1.estPillVisible, true);
    assert.match(exStep1.estPillText, /not route approval|not approve/i);
    assert.equal(exStep1.replayDisabled, false);

    if (SCREENSHOT_DIR) {
      await evalJS(`window.scrollTo(0, 0)`);
      await timers.setTimeout(150);
      const ssEx = await pipe.send("Page.captureScreenshot", { format: "png" }, sessionId);
      writeFileSync(path.join(SCREENSHOT_DIR, "t06_desktop_example_remeasure.png"), Buffer.from(ssEx.data, "base64"));
    }

    const exStep2 = await evalJS(`(() => {
      document.getElementById('btn-example-ruler-refined').click();
      const scrub = document.getElementById('replay-scrubber');
      scrub.value = '55';
      scrub.dispatchEvent(new Event('input'));
      return {
        headline: document.getElementById('decision-headline-turn')?.textContent,
        estPillHidden: document.getElementById('replay-estimate-pill')?.hidden,
        poseReadout: document.getElementById('pose-readout')?.textContent,
        cmpText: document.getElementById('example-wall-comparison')?.textContent || '',
      };
    })()`);
    assert.equal(exStep2.headline, "Demonstrated across stated interval");
    assert.equal(exStep2.estPillHidden, true);
    assert.match(exStep2.poseReadout, /Min wall clearance/);
    assert.match(exStep2.cmpText, /contained within Reading 1/i);

    // 5. Return to Custom Delivery -> verify ZERO synthetic/historical values leaked into custom delivery
    const returnedCustom = await evalJS(`(() => {
      document.getElementById('btn-start-delivery').click();
      return {
        workflowMode: window.__routePlannerUI.latestBundle.workflowMode,
        unit: window.__routePlannerUI.latestBundle.unitSystem,
        lenVal: document.getElementById('inp-case-length').value,
        doorVal: document.getElementById('inp-door-w').value,
        w1Val: document.getElementById('inp-w1').value,
        w2Val: document.getElementById('inp-w2').value,
        afterWidthIn: window.__routePlannerUI.latestBundle.corridor.afterWidthIn,
        cmpHidden: document.getElementById('example-wall-comparison')?.hidden,
        exBarHidden: document.getElementById('example-controls-bar')?.hidden,
      };
    })()`);
    assert.equal(returnedCustom.workflowMode, "custom");
    assert.equal(returnedCustom.unit, "cm");
    assert.equal(returnedCustom.lenVal, "130");
    assert.equal(returnedCustom.doorVal, "290");
    assert.equal(returnedCustom.w1Val, "118");
    assert.equal(returnedCustom.w2Val, "");
    assert.equal(returnedCustom.afterWidthIn, null);
    assert.equal(returnedCustom.cmpHidden, true);
    assert.equal(returnedCustom.exBarHidden, true);

    // 5b. Copy venue request, Save check, reopen browser page, Resume Saved, and enter missing W2 in cm
    const reqAndSave = await evalJS(`(async () => {
      document.getElementById('btn-copy-request').click();
      await new Promise(r => setTimeout(r, 80));
      const reqText = document.getElementById('measurement-request-text')?.value || '';
      const copyStatus = document.getElementById('copy-request-status')?.textContent || '';
      document.getElementById('btn-save-session').click();
      const saveStatus = document.getElementById('session-status')?.textContent || '';
      return { reqText, copyStatus, saveStatus };
    })()`);
    assert.match(reqAndSave.reqText, /PIVOTPROOF — VENUE MEASUREMENT REQUEST/);
    assert.match(reqAndSave.reqText, /Custom Booth Crate/);
    assert.match(reqAndSave.reqText, /130 cm × 99 cm × 61 cm/);
    assert.match(reqAndSave.reqText, /Post-doorway \/ turning corridor width \(W2\)/);
    assert.match(reqAndSave.reqText, /Units to use: centimetres \(cm\)/);
    assert.match(reqAndSave.reqText, /Opposite outer wall face straight across the hallway after the turn/);
    assert.doesNotMatch(reqAndSave.reqText, /Required clearance target R/);
    assert.match(reqAndSave.reqText, /measured span\(s\) in centimetres \(cm\)/);
    assert.ok(reqAndSave.copyStatus.length > 0, "Copy feedback status should populate");
    assert.match(reqAndSave.saveStatus, /Saved at|Autosaving/i);

    // Reopen page in fresh navigation (localStorage persists) -> click Resume Saved
    await pipe.send("Page.navigate", { url: srv.url }, sessionId);
    await waitFor(`window.__routePlannerUI && document.getElementById('btn-resume-session') && !document.getElementById('btn-resume-session').disabled`);
    const afterResume = await evalJS(`(() => {
      document.getElementById('btn-resume-session').click();
      return {
        workflowMode: window.__routePlannerUI.latestBundle.workflowMode,
        unit: window.__routePlannerUI.latestBundle.unitSystem,
        lenVal: document.getElementById('inp-case-length').value,
        doorVal: document.getElementById('inp-door-w').value,
        w1Val: document.getElementById('inp-w1').value,
        w2Val: document.getElementById('inp-w2').value,
      };
    })()`);
    assert.equal(afterResume.workflowMode, "custom");
    assert.equal(afterResume.unit, "cm");
    assert.equal(afterResume.lenVal, "130");
    assert.equal(afterResume.doorVal, "290");
    assert.equal(afterResume.w1Val, "118");
    assert.equal(afterResume.w2Val, "");

    // Enter missing H2 = 120 cm (~47.24" > 46.58") -> Turn flips to DEMONSTRATED
    const afterH2 = await evalJS(`(() => {
      const el = document.getElementById('inp-w2');
      el.value = '120';
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return {
        turnBadge: document.getElementById('badge-turn')?.textContent,
        turnHeadline: document.getElementById('decision-headline-turn')?.textContent,
        playDisabled: document.getElementById('btn-play')?.disabled,
      };
    })()`);
    assert.equal(afterH2.turnBadge, "DEMONSTRATED");
    assert.match(afterH2.turnHeadline, /Demonstrated/i);
    assert.equal(afterH2.playDisabled, false);

    // Switch to demo and back after complete delivery -> custom 120 cm persists intact
    const preservedAfterDemo = await evalJS(`(() => {
      document.getElementById('btn-start-example').click();
      document.getElementById('btn-mode-tabletop').click();
      document.getElementById('btn-start-delivery').click();
      return {
        workflowMode: window.__routePlannerUI.latestBundle.workflowMode,
        unit: window.__routePlannerUI.latestBundle.unitSystem,
        lenVal: document.getElementById('inp-case-length').value,
        w1Val: document.getElementById('inp-w1').value,
        w2Val: document.getElementById('inp-w2').value,
        turnBadge: document.getElementById('badge-turn')?.textContent,
      };
    })()`);
    assert.equal(preservedAfterDemo.workflowMode, "custom");
    assert.equal(preservedAfterDemo.unit, "cm");
    assert.equal(preservedAfterDemo.lenVal, "130");
    assert.equal(preservedAfterDemo.w1Val, "118");
    assert.equal(preservedAfterDemo.w2Val, "120");
    assert.equal(preservedAfterDemo.turnBadge, "DEMONSTRATED");

    // 6. Narrow Mobile viewport (390x844): diagram and next action easily visible without horizontal overflow
    await pipe.send(
      "Emulation.setDeviceMetricsOverride",
      { width: 390, height: 844, deviceScaleFactor: 2, mobile: true },
      sessionId
    );
    await evalJS(`window.scrollTo(0, 0)`);
    await timers.setTimeout(150);

    const mobileMetrics = await evalJS(`(() => {
      const nextAct = document.getElementById('decision-next-action-turn').getBoundingClientRect();
      const svgRect = document.getElementById('blueprint-svg').getBoundingClientRect();
      const inputsRect = document.getElementById('measurements-panel').getBoundingClientRect();
      return {
        scrollW: document.documentElement.scrollWidth,
        innerW: window.innerWidth,
        nextActionTop: nextAct.top,
        svgTop: svgRect.top,
        inputsTop: inputsRect.top,
      };
    })()`);
    assert.ok(
      mobileMetrics.scrollW <= mobileMetrics.innerW,
      `Mobile horizontal overflow detected: scrollWidth=${mobileMetrics.scrollW} > innerWidth=${mobileMetrics.innerW}`
    );
    assert.ok(
      mobileMetrics.nextActionTop < mobileMetrics.inputsTop && mobileMetrics.svgTop < mobileMetrics.inputsTop,
      `Expected mobile Next Action (${mobileMetrics.nextActionTop}) and 2D Diagram (${mobileMetrics.svgTop}) above long inputs (${mobileMetrics.inputsTop})`
    );

    if (SCREENSHOT_DIR) {
      const ssMob = await pipe.send("Page.captureScreenshot", { format: "png" }, sessionId);
      writeFileSync(path.join(SCREENSHOT_DIR, "t06_mobile_390px.png"), Buffer.from(ssMob.data, "base64"));
    }

    // 7. Verify declining a venue peer clears ONLY its peer-sourced measurements while preserving user-provided measurements
    const afterVenueDecline = await evalJS(`(async () => {
      const { RoutePlannerApp } = await import('/state.js');
      const harbor = {
        venue: {
          consented: true,
          data: {
            publisherNetwork: 'harbor_venue_adapter',
            networkUrl: 'http://localhost:8085/harbor_venue_adapter',
            recordType: 'synthetic-template-example',
            venue: {
              name: 'Harbor Expo',
              doorway: { widthIn: 100, heightIn: 86 },
              corridor: { approachWidthIn: 50, afterWidthIn: 52, ceilingHeightIn: null },
            },
          },
        },
      };
      RoutePlannerApp.page.selectVenue('harbor_venue_adapter');
      const consented = RoutePlannerApp.page.applyPeerFacts(harbor);
      const consentSnapshot = {
        approachWidthIn: consented.corridor.approachWidthIn,
        afterWidthIn: consented.corridor.afterWidthIn,
        approachRaw: document.getElementById('inp-w1').value,
        afterRaw: document.getElementById('inp-w2').value,
      };
      const elW1 = document.getElementById('inp-w1');
      elW1.value = '118';
      elW1.dispatchEvent(new Event('change', { bubbles: true }));
      const readLedger = () =>
        [...document.querySelectorAll('#provenance-rows tr')].map((tr) =>
          [...tr.querySelectorAll('td')].map((td) => td.textContent.trim())
        );
      const declined = RoutePlannerApp.page.applyPeerFacts({
        venue: { consented: false, declined: true },
      });
      const declineSnapshot = {
        doorWidthIn: declined.doorway.widthIn,
        afterWidthIn: declined.corridor.afterWidthIn,
        approachRaw: document.getElementById('inp-w1').value,
        afterInputRaw: document.getElementById('inp-w2').value,
        doorProv: declined.provenance.doorway,
        afterProv: declined.provenance.afterWidthIn,
        approachProv: declined.provenance.approachWidthIn,
        venueMode: declined.peerStatus.venueMode,
        ledger: readLedger(),
      };
      const retried = RoutePlannerApp.page.applyPeerFacts(harbor);
      return {
        consentSnapshot,
        declineSnapshot,
        retry: {
          doorWidthIn: retried.doorway.widthIn,
          approachWidthIn: retried.corridor.approachWidthIn,
          afterWidthIn: retried.corridor.afterWidthIn,
          approachRaw: document.getElementById('inp-w1').value,
          afterRaw: document.getElementById('inp-w2').value,
          approachProv: retried.provenance.approachWidthIn,
          afterProv: retried.provenance.afterWidthIn,
          rawW1: retried.rawInputs.approachWidthIn,
          rawW2: retried.rawInputs.afterWidthIn,
          ledger: readLedger(),
        },
      };
    })()`);
    assert.equal(afterVenueDecline.consentSnapshot.approachWidthIn, 50);
    assert.equal(afterVenueDecline.consentSnapshot.afterWidthIn, 52);
    assert.equal(Number(afterVenueDecline.consentSnapshot.approachRaw), 127);
    assert.equal(Number(afterVenueDecline.consentSnapshot.afterRaw), 132.08);
    assert.equal(afterVenueDecline.declineSnapshot.venueMode, "cognizant-peer-declined");
    assert.equal(afterVenueDecline.declineSnapshot.doorWidthIn, null, "Peer-sourced doorway must clear when venue is declined");
    assert.equal(afterVenueDecline.declineSnapshot.afterWidthIn, null, "Peer-sourced W2 must clear when venue is declined");
    assert.equal(afterVenueDecline.declineSnapshot.approachRaw, "118", "User-provided W1 must be preserved");
    assert.equal(afterVenueDecline.declineSnapshot.afterInputRaw, "", "Peer-sourced W2 input must clear");
    assert.match(afterVenueDecline.declineSnapshot.doorProv, /UNRESOLVED/);
    assert.match(afterVenueDecline.declineSnapshot.afterProv, /UNRESOLVED/);
    assert.match(afterVenueDecline.declineSnapshot.approachProv, /User-provided/);
    // Rendered provenance ledger checks on decline
    const declineByFact = Object.fromEntries(afterVenueDecline.declineSnapshot.ledger.map((r) => [r[0], r]));
    assert.match(declineByFact["Doorway Clear Span (D-W × D-H)"][1], /UNRESOLVED/);
    assert.match(declineByFact["Doorway Clear Span (D-W × D-H)"][2], /DECLINED \/ UNRESOLVED/);
    assert.equal(declineByFact["Hallway Before the Turn (H1)"][1], "118 cm");
    assert.match(declineByFact["Hallway Before the Turn (H1)"][2], /User-provided/);
    assert.match(declineByFact["Hallway After the Turn (H2)"][1], /UNRESOLVED/);
    assert.match(declineByFact["Hallway After the Turn (H2)"][2], /DECLINED \/ UNRESOLVED/);

    assert.equal(afterVenueDecline.retry.doorWidthIn, 100);
    assert.equal(afterVenueDecline.retry.approachWidthIn, 50);
    assert.equal(afterVenueDecline.retry.afterWidthIn, 52);
    assert.equal(Number(afterVenueDecline.retry.approachRaw), 127, "Retry must refresh the W1 input after a manual override");
    assert.equal(Number(afterVenueDecline.retry.afterRaw), 132.08);
    assert.equal(afterVenueDecline.retry.rawW1, null, "Peer-sourced W1 must clear the stale raw input");
    assert.equal(afterVenueDecline.retry.rawW2, null, "Peer-sourced W2 must clear the stale raw input");
    assert.match(afterVenueDecline.retry.approachProv, /Consented peer fetch/);
    assert.match(afterVenueDecline.retry.afterProv, /Consented peer fetch/);
    // Rendered provenance ledger checks on retry consent
    const retryByFact = Object.fromEntries(afterVenueDecline.retry.ledger.map((r) => [r[0], r]));
    assert.match(retryByFact["Doorway Clear Span (D-W × D-H)"][1], /254 cm × 218\.44 cm/);
    assert.match(retryByFact["Doorway Clear Span (D-W × D-H)"][2], /harbor_venue_adapter.*CONSENTED/);
    assert.equal(retryByFact["Hallway Before the Turn (H1)"][1], "127 cm");
    assert.match(retryByFact["Hallway Before the Turn (H1)"][2], /harbor_venue_adapter/);
    assert.match(retryByFact["Hallway Before the Turn (H1)"][3], /Consented peer fetch/);
    assert.equal(retryByFact["Hallway After the Turn (H2)"][1], "132.08 cm");
    assert.match(retryByFact["Hallway After the Turn (H2)"][2], /harbor_venue_adapter/);
    assert.match(retryByFact["Hallway After the Turn (H2)"][3], /Consented peer fetch/);

    // Check keyboard toggle of Technical details <summary>
    await evalJS(`document.querySelector('#technical-details > summary').focus()`);
    await pipe.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: 13 }, sessionId);
    await pipe.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 }, sessionId);
    await timers.setTimeout(100);
    const techAfterKey = await evalJS(`document.getElementById('technical-details')?.open`);
    assert.equal(techAfterKey, true, "Enter key must expand Technical details summary");
  } finally {
    browser?.close();
    await new Promise((resolve) => srv.server.close(resolve));
  }
});
