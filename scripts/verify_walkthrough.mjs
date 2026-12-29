/**
 * Self-contained T05 end-to-end judge walkthrough verification inside PivotProof.
 * Launches the 5-service stack via scripts/start_all.mjs and drives headless Chromium
 * from a fresh browser profile through:
 *   1. Denied peer consent -> dependent turn check stays UNRESOLVED
 *   2. Unavailable peer URL -> clean UNAVAILABLE / UNRESOLVED without silent fallback
 *   3. Unfamiliar 3rd supplier (:8084/pelican_crate_hub) -> consent, fetch, case switch
 *   4. Default consented published records -> Tabletop -> Camera-Optional Fixed-Wall Route
 *      (Reading 1 AR pick -> "Measure this width again" + midpoint replay, then Reading 2
 *       refined 3.92 in @ 1:12 -> "Demonstrated across stated interval")
 *
 * Optional flags:
 *   --screenshots-dir <dir>   Save t05_remeasure_this_span.png and t05_refined_demonstrated.png
 *
 * Usage:
 *   node .\scripts\verify_walkthrough.mjs [--screenshots-dir <dir>]
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import timers from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { launchHeadlessChrome } from "./chrome_harness.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const chromeProfile = mkdtempSync(path.join(os.tmpdir(), "pivotproof-t05-walkthrough-"));

const ssIdx = process.argv.indexOf("--screenshots-dir");
const screenshotsDir = ssIdx >= 0 ? path.resolve(process.argv[ssIdx + 1]) : null;

function httpProbe(url, timeoutMs = 2000) {
  return new Promise((resolve) => {
    const parsed = new URL(url);
    const mod = parsed.protocol === "https:" ? https : http;
    const req = mod.get(
      {
        hostname: parsed.hostname.replace(/^\[|\]$/g, ""),
        port: parsed.port || (parsed.protocol === "https:" ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        timeout: timeoutMs,
      },
      (res) => {
        res.resume();
        resolve(res.statusCode >= 200 && res.statusCode < 300);
      }
    );
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
    req.on("error", () => resolve(false));
  });
}

async function waitForHttp(url, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await httpProbe(url)) return true;
    await timers.setTimeout(150);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function main() {
  const stack = spawn(process.execPath, [path.join(ROOT, "scripts", "start_all.mjs")], {
    stdio: ["ignore", "pipe", "pipe"],
  });

  let browser = null;
  let pipe = null;
  let sessionId = null;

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

  const waitFor = async (expression, timeoutMs = 15000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      const v = await evalJS(expression);
      if (v) return v;
      await timers.setTimeout(120);
    }
    throw new Error(`waitFor timed out: ${expression}`);
  };

  const waitForTurnDone = async () => {
    await timers.setTimeout(150);
    await waitFor(
      `document.querySelector('.ns-inputbar')?.dataset.turnActive === 'false' && !document.querySelector('#ns-newchat')?.disabled && !document.querySelector('#ns-send')?.classList.contains('ns-send-steering')`
    );
  };

  const handleNextConsent = async (decisionText = "Allow") => {
    await waitFor(`document.querySelector('#ns-msgs .ns-consent:not([data-handled])')`);
    await evalJS(`(() => {
      const c = document.querySelector('#ns-msgs .ns-consent:not([data-handled])');
      c.setAttribute('data-handled', '1');
      const btn = [...c.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(decisionText)});
      if (!btn) throw new Error('Consent button not found: ' + ${JSON.stringify(decisionText)});
      btn.click();
    })()`);
  };

  try {
    await Promise.all([
      waitForHttp("http://127.0.0.1:8089/v1/models"),
      waitForHttp("http://127.0.0.1:8080/agent-manifest.json"),
      waitForHttp("http://localhost:8081/agent-manifest.json"),
      waitForHttp("http://[::1]:8083/agent-manifest.json"),
      waitForHttp("http://localhost:8084/agent-manifest.json"),
    ]);

    browser = await launchHeadlessChrome({ profileDir: chromeProfile });
    pipe = browser.pipe;
    sessionId = browser.sessionId;
    await pipe.send(
      "Emulation.setDeviceMetricsOverride",
      { width: 1360, height: 1180, deviceScaleFactor: 1, mobile: false },
      sessionId
    );

    const walkthroughStartMs = Date.now();
    await pipe.send("Page.navigate", { url: "http://127.0.0.1:8080/" }, sessionId);
    await waitFor(`window.__routePlannerUI && document.querySelector('#ns-input')`);

    // A. Denied consent scenario (decline supplier, allow venue)
    await evalJS(`document.getElementById('btn-verify-peers').click()`);
    await handleNextConsent("Decline");
    await handleNextConsent("Allow");
    await waitForTurnDone();
    await waitFor(`document.getElementById('provenance-rows').textContent.includes('DECLINED / UNRESOLVED')`);
    await timers.setTimeout(150);
    const deniedState = await evalJS(`({
      doorway: document.getElementById('badge-doorway').textContent,
      turnMidpoint: document.getElementById('badge-turn').textContent,
      provenance: document.getElementById('provenance-rows').textContent,
    })`);
    // Declining the Case Supplier leaves BOTH case-dependent doorway & turn checks UNRESOLVED
    assert.equal(deniedState.doorway, "UNRESOLVED");
    assert.equal(deniedState.turnMidpoint, "UNRESOLVED");
    assert.match(deniedState.provenance, /DECLINED \/ UNRESOLVED/);

    // B. Unavailable peer scenario (connect unreachable external supplier URL)
    await evalJS(`(() => {
      const inp = document.getElementById('external-supplier-url');
      inp.value = 'http://127.0.0.1:59999/unreachable_case_hub';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('btn-connect-supplier').click();
    })()`);
    await handleNextConsent("Allow");
    await handleNextConsent("Allow");
    await waitForTurnDone();
    await timers.setTimeout(150);
    const unavailableState = await evalJS(`({
      supplierMode: window.__routePlannerUI.latestBundle.peerStatus.supplierMode,
      supplierConsented: window.__routePlannerUI.latestBundle.peerStatus.supplierConsented,
      provenance: document.getElementById('provenance-rows').textContent,
      turnMidpoint: document.getElementById('badge-turn').textContent,
    })`);
    assert.equal(unavailableState.supplierConsented, false);
    assert.equal(unavailableState.turnMidpoint, "UNRESOLVED");
    assert.match(unavailableState.provenance, /UNRESOLVED/);

    // C. Unfamiliar 3rd supplier (:8084/pelican_crate_hub)
    await evalJS(`(() => {
      document.getElementById('btn-fill-pelican').click();
      document.getElementById('btn-connect-supplier').click();
    })()`);
    await handleNextConsent("Allow");
    await handleNextConsent("Allow");
    await waitForTurnDone();
    await waitFor(`document.getElementById('case-select').options.length >= 2`);
    await timers.setTimeout(150);
    const unfamiliarState = await evalJS(`(() => {
      const sel = document.getElementById('case-select');
      const ids = [...sel.options].map(o => o.value);
      sel.value = 'pelican-0550';
      sel.dispatchEvent(new Event('change'));
      return {
        ids,
        activeCaseId: window.__routePlannerUI.latestBundle.activeCaseId,
        provenance: document.getElementById('provenance-rows').textContent,
      };
    })()`);
    assert.ok(unfamiliarState.ids.includes("pelican-0550"));
    assert.equal(unfamiliarState.activeCaseId, "pelican-0550");
    assert.match(unfamiliarState.provenance, /pelican_crate_hub/);

    // D. Restore default Orbus peer, consent both peers cleanly, then run Camera-Optional First-Time Judge Route
    await evalJS(`(() => {
      document.getElementById('btn-use-orbus').click();
      document.getElementById('btn-verify-peers').click();
    })()`);
    await handleNextConsent("Allow");
    await handleNextConsent("Allow");
    await waitForTurnDone();
    await waitFor(`document.getElementById('provenance-rows').textContent.includes('orbus_case_adapter')`);

    const publishedState = await evalJS(`({
      doorway: document.getElementById('badge-doorway').textContent,
      turnMidpoint: document.getElementById('badge-turn').textContent,
      turnHeadline: document.getElementById('decision-headline-turn').textContent,
    })`);
    assert.equal(publishedState.doorway, "DEMONSTRATED");
    assert.equal(publishedState.turnMidpoint, "UNRESOLVED");
    assert.equal(publishedState.turnHeadline, "Insufficient information");

    // First-time judge camera-optional route using purely normal UI buttons
    const reading1_ar = await evalJS(`(() => {
      document.getElementById('btn-mode-tabletop').click();
      document.getElementById('btn-open-example-ar').click();
      document.getElementById('btn-example-ar-pick').click();
      return {
        observedW2: window.__routePlannerUI.latestBundle.corridor.afterWidthIn,
        interval: window.__routePlannerUI.latestBundle.decision.interval,
        code: window.__routePlannerUI.latestBundle.decision.code,
        headline: document.getElementById('decision-headline-turn').textContent,
        midpointVerdict: document.getElementById('badge-turn').textContent,
        replayAvailable: !document.getElementById('btn-play').disabled,
        trackingPill: document.getElementById('ar-tracking-pill').textContent,
        explanation: document.getElementById('decision-explanation-turn').textContent,
      };
    })()`);
    assert.equal(reading1_ar.headline, "Measure this width again");
    assert.equal(reading1_ar.replayAvailable, true);
    assert.ok(reading1_ar.interval.w2Lo <= 47.04 && 47.04 <= reading1_ar.interval.w2Hi);

    // Inspect midpoint replay before refining measurement
    await evalJS(`(() => {
      const scrub = document.getElementById('replay-scrubber');
      scrub.value = '55';
      scrub.dispatchEvent(new Event('input'));
      document.getElementById('card-turn').scrollIntoView({ block: 'start' });
    })()`);
    await timers.setTimeout(200);

    if (screenshotsDir) {
      mkdirSync(screenshotsDir, { recursive: true });
      const ss1 = await pipe.send("Page.captureScreenshot", { format: "png" }, sessionId);
      writeFileSync(path.join(screenshotsDir, "t05_remeasure_this_span.png"), Buffer.from(ss1.data, "base64"));
    }

    // Refine with Sample 2 ruler reading (3.92 in @ 1:12 = 47.04")
    const reading2_ruler = await evalJS(`(() => {
      document.getElementById('btn-example-ruler-refined').click();
      const scrub = document.getElementById('replay-scrubber');
      scrub.value = '55';
      scrub.dispatchEvent(new Event('input'));
      document.getElementById('card-turn').scrollIntoView({ block: 'center' });
      return {
        observedW2: window.__routePlannerUI.latestBundle.corridor.afterWidthIn,
        interval: window.__routePlannerUI.latestBundle.decision.interval,
        code: window.__routePlannerUI.latestBundle.decision.code,
        headline: document.getElementById('decision-headline-turn').textContent,
        midpointVerdict: document.getElementById('badge-turn').textContent,
        comparisonText: document.getElementById('example-wall-comparison')?.textContent || '',
      };
    })()`);
    await timers.setTimeout(200);

    assert.equal(reading2_ruler.observedW2, 47.04);
    assert.equal(reading2_ruler.headline, "Demonstrated across stated interval");
    assert.equal(reading2_ruler.code, "FIT_INTERVAL_DEMONSTRATED");
    assert.match(reading2_ruler.comparisonText, /contained within Reading 1/i);
    assert.ok(
      reading1_ar.interval.w2Lo <= reading2_ruler.interval.w2Lo + 1e-9 &&
        reading2_ruler.interval.w2Hi <= reading1_ar.interval.w2Hi + 1e-9
    );

    if (screenshotsDir) {
      const ss2 = await pipe.send("Page.captureScreenshot", { format: "png" }, sessionId);
      writeFileSync(path.join(screenshotsDir, "t05_refined_demonstrated.png"), Buffer.from(ss2.data, "base64"));
    }

    const elapsedMs = Date.now() - walkthroughStartMs;
    console.log(
      JSON.stringify(
        {
          ok: true,
          elapsedMs,
          elapsedSec: Number((elapsedMs / 1000).toFixed(2)),
          evidenceLabel: "CAMERA_OPTIONAL_GENERATED_EXAMPLE_FIXED_WALL_47_04",
          deniedState: { doorway: deniedState.doorway, turnMidpoint: deniedState.turnMidpoint },
          unavailableState: {
            supplierConsented: unavailableState.supplierConsented,
            turnMidpoint: unavailableState.turnMidpoint,
          },
          unfamiliarState: { activeCaseId: unfamiliarState.activeCaseId, caseCount: unfamiliarState.ids.length },
          publishedState,
          reading1_ar,
          reading2_ruler,
        },
        null,
        2
      )
    );
  } finally {
    try { await pipe?.send("Browser.close"); } catch {}
    try { browser?.close(); } catch {}
    stack.kill();
    try { rmSync(chromeProfile, { recursive: true, force: true }); } catch {}
  }
}

main().catch((err) => {
  console.error("WALKTHROUGH FAILED:", err);
  process.exit(1);
});
