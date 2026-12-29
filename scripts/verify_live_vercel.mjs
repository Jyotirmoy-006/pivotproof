/**
 * Verify the live public Vercel deployment from a fresh headless Chromium profile.
 * Navigates directly to the deployed planner HTTPS origin (reads origins from
 * deployment-config.vercel.app unless --config is specified) and exercises:
 *   1. Visitor consent + live router + cross-origin Orbus & ACC peer execution
 *   2. Denied consent -> verifies stale supplier/venue data is purged
 *   3. Unfamiliar 3rd supplier on live Vercel origin (pelican_crate_hub -> pelican-0550)
 *   4. Re-consented Orbus/ACC -> Tabletop -> Sample 1 ("Measure this width again") +
 *      Sample 2 finer ruler refinement (3.92 in @ 1:12 = 47.04") + path replay
 *   5. Captures submission screenshots if --screenshots-dir is supplied.
 */

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import timers from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { launchHeadlessChrome } from "./chrome_harness.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cfgIdx = process.argv.indexOf("--config");
const CFG_PATH = path.resolve(ROOT, cfgIdx >= 0 ? process.argv[cfgIdx + 1] : "deployment-config.vercel.json");
const ssIdx = process.argv.indexOf("--screenshots-dir");
const screenshotsDir = ssIdx >= 0 ? path.resolve(process.argv[ssIdx + 1]) : null;

const cfg = JSON.parse(readFileSync(CFG_PATH, "utf8"));
const PLANNER_ORIGIN = cfg.services.planner.origin;
const PELICAN_NET_URL = `${cfg.services.externalSupplier.origin}/${cfg.services.externalSupplier.network}`;
const LOOPBACK_RE = /\bhttps?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?/i;

async function main() {
  const profileDir = mkdtempSync(path.join(os.tmpdir(), "pivotproof-live-vercel-"));
  let browser = null;

  try {
    browser = await launchHeadlessChrome({ profileDir });
    const { pipe, sessionId } = browser;
    await pipe.send(
      "Emulation.setDeviceMetricsOverride",
      { width: 1360, height: 1180, deviceScaleFactor: 1, mobile: false },
      sessionId
    );

    const networkUrls = [];
    const consoleErrors = [];
    await pipe.send("Network.enable", {}, sessionId);
    await pipe.send("Log.enable", {}, sessionId);
    pipe.onEvent((msg) => {
      if (msg.method === "Network.requestWillBeSent") {
        networkUrls.push(msg.params.request.url);
      } else if (msg.method === "Runtime.exceptionThrown") {
        consoleErrors.push(JSON.stringify(msg.params.exceptionDetails));
      }
    });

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

    const waitFor = async (expression, timeoutMs = 20000) => {
      const t0 = Date.now();
      while (Date.now() - t0 < timeoutMs) {
        const v = await evalJS(expression);
        if (v) return v;
        await timers.setTimeout(150);
      }
      throw new Error(`waitFor timed out: ${expression}`);
    };

    const waitForTurnDone = async () => {
      await timers.setTimeout(200);
      await waitFor(
        `document.querySelector('.ns-inputbar')?.dataset.turnActive === 'false' && !document.querySelector('#ns-newchat')?.disabled && !document.querySelector('#ns-send')?.classList.contains('ns-send-steering')`,
        30000
      );
    };

    const handleNextConsent = async (decisionText) => {
      await waitFor(`document.querySelector('#ns-msgs .ns-consent:not([data-handled])')`, 20000);
      await evalJS(`(() => {
        const c = document.querySelector('#ns-msgs .ns-consent:not([data-handled])');
        c.setAttribute('data-handled', '1');
        const btn = [...c.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(decisionText)});
        if (!btn) throw new Error('Missing consent button ' + ${JSON.stringify(decisionText)});
        btn.click();
      })()`);
    };

    const t0 = Date.now();
    await pipe.send("Page.navigate", { url: `${PLANNER_ORIGIN}/` }, sessionId);
    await waitFor(`window.__routePlannerUI && document.querySelector('#ns-input')`);

    // 1. Default Supplier & Venue with consent over live public HTTPS
    await evalJS(`document.getElementById('btn-verify-peers').click()`);
    await handleNextConsent("Allow");
    await handleNextConsent("Allow");
    await waitForTurnDone();
    await waitFor(`document.getElementById('provenance-rows').textContent.includes('[CONSENTED]')`);

    const step1 = await evalJS(`({
      origin: location.origin,
      doorway: document.getElementById('badge-doorway').textContent,
      turn: document.getElementById('badge-turn').textContent,
      provenance: document.getElementById('provenance-rows').textContent,
      traceCount: window.__routePlannerUI.latestBundle.peerTraceEvents.length,
    })`);
    assert.equal(step1.origin, PLANNER_ORIGIN);
    assert.equal(step1.doorway, "DEMONSTRATED");
    assert.equal(step1.turn, "UNRESOLVED");
    assert.match(step1.provenance, /orbus_case_adapter/);
    assert.match(step1.provenance, /acc_venue_adapter/);
    assert.ok(step1.traceCount >= 2);

    // 2. Denied consent clears stale supplier/venue results cleanly
    await evalJS(`document.getElementById('btn-verify-peers').click()`);
    await handleNextConsent("Decline");
    await handleNextConsent("Decline");
    await waitForTurnDone();
    await waitFor(`document.getElementById('provenance-rows').textContent.includes('DECLINED / UNRESOLVED')`);
    const denied = await evalJS(`({
      casesLen: window.__routePlannerUI.latestBundle.cases.length,
      doorWidth: window.__routePlannerUI.latestBundle.doorway.widthIn,
      doorway: document.getElementById('badge-doorway').textContent,
      turn: document.getElementById('badge-turn').textContent,
    })`);
    assert.equal(denied.casesLen, 0);
    assert.equal(denied.doorWidth, null);
    assert.equal(denied.doorway, "UNRESOLVED");
    assert.equal(denied.turn, "UNRESOLVED");

    // 3. Unfamiliar supplier by live URL (Pelican Hub)
    await evalJS(`(() => {
      document.getElementById('btn-fill-pelican').click();
      document.getElementById('btn-connect-supplier').click();
    })()`);
    await handleNextConsent("Allow");
    await handleNextConsent("Allow");
    await waitForTurnDone();
    await waitFor(`document.getElementById('case-select').options.length >= 2`);
    const pelican = await evalJS(`(() => {
      const sel = document.getElementById('case-select');
      const inpVal = document.getElementById('external-supplier-url').value;
      sel.value = 'pelican-0550';
      sel.dispatchEvent(new Event('change'));
      return {
        inpVal,
        activeCaseId: window.__routePlannerUI.latestBundle.activeCaseId,
        doorWidth: window.__routePlannerUI.latestBundle.doorway.widthIn,
        provenance: document.getElementById('provenance-rows').textContent,
      };
    })()`);
    assert.equal(pelican.inpVal, PELICAN_NET_URL);
    assert.equal(pelican.activeCaseId, "pelican-0550");
    assert.equal(pelican.doorWidth, 114);
    assert.match(pelican.provenance, /pelican_crate_hub/);

    // 4. Restore default Orbus & ACC with consent -> Camera-optional Tabletop flow + Replay + Screenshots
    await evalJS(`(() => {
      document.getElementById('btn-use-orbus').click();
      document.getElementById('btn-verify-peers').click();
    })()`);
    await handleNextConsent("Allow");
    await handleNextConsent("Allow");
    await waitForTurnDone();

    // Scroll top for clean screenshot 1 at "Measure this width again"
    const r1 = await evalJS(`(() => {
      document.getElementById('btn-mode-tabletop').click();
      document.getElementById('btn-open-example-ar').click();
      document.getElementById('btn-example-ar-pick').click();
      const scrub = document.getElementById('replay-scrubber');
      scrub.value = '55';
      scrub.dispatchEvent(new Event('input'));
      document.getElementById('card-turn').scrollIntoView({ block: 'start' });
      return {
        w2: window.__routePlannerUI.latestBundle.corridor.afterWidthIn,
        interval: window.__routePlannerUI.latestBundle.decision.interval,
        headline: document.getElementById('decision-headline-turn').textContent,
        replayAvailable: !document.getElementById('btn-play').disabled,
        poseReadout: document.getElementById('pose-readout').textContent,
      };
    })()`);
    assert.equal(r1.headline, "Measure this width again");
    assert.equal(r1.replayAvailable, true);
    await timers.setTimeout(250);

    if (screenshotsDir) {
      mkdirSync(screenshotsDir, { recursive: true });
      const ss1 = await pipe.send("Page.captureScreenshot", { format: "png" }, sessionId);
      writeFileSync(path.join(screenshotsDir, "live_vercel_01_remeasure.png"), Buffer.from(ss1.data, "base64"));
    }

    // Refine with Sample 2 (3.92 in @ 1:12 -> 47.04") and verify path replay + interval containment
    const r2 = await evalJS(`(() => {
      document.getElementById('btn-example-ruler-refined').click();
      document.getElementById('btn-play').click();
      return {
        w2: window.__routePlannerUI.latestBundle.corridor.afterWidthIn,
        interval: window.__routePlannerUI.latestBundle.decision.interval,
        headline: document.getElementById('decision-headline-turn').textContent,
        comparison: document.getElementById('example-wall-comparison')?.textContent || '',
        readout: document.getElementById('example-reading-readout')?.textContent || '',
      };
    })()`);
    await timers.setTimeout(700);
    const replayPoseAfterPlay = await evalJS(`(() => {
      document.getElementById('card-turn').scrollIntoView({ block: 'start' });
      return document.getElementById('pose-readout').textContent;
    })()`);
    assert.equal(r2.w2, 47.04);
    assert.equal(r2.headline, "Demonstrated across stated interval");
    assert.match(r2.comparison, /contained within Reading 1/i);
    assert.match(replayPoseAfterPlay, /Pose:/);

    if (screenshotsDir) {
      const ss2 = await pipe.send("Page.captureScreenshot", { format: "png" }, sessionId);
      writeFileSync(path.join(screenshotsDir, "live_vercel_02_refined_replay.png"), Buffer.from(ss2.data, "base64"));
    }

    const loopbackHits = networkUrls.filter((u) => LOOPBACK_RE.test(u));
    assert.deepEqual(loopbackHits, [], `Unexpected loopback browser requests: ${loopbackHits.join(", ")}`);

    console.log(
      JSON.stringify(
        {
          ok: true,
          elapsedSec: Number(((Date.now() - t0) / 1000).toFixed(2)),
          plannerOrigin: PLANNER_ORIGIN,
          loopbackHits: 0,
          consoleErrorCount: consoleErrors.length,
          step1Summary: { doorway: step1.doorway, turn: step1.turn, traceCount: step1.traceCount },
          deniedSummary: denied,
          pelicanSummary: { activeCaseId: pelican.activeCaseId, doorWidth: pelican.doorWidth },
          reading1: r1,
          reading2: { ...r2, replayPoseAfterPlay },
        },
        null,
        2
      )
    );
  } finally {
    try {
      browser?.close();
    } catch {}
    rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

main().catch((err) => {
  console.error("LIVE VERCEL VERIFY FAILED:", err);
  process.exit(1);
});
