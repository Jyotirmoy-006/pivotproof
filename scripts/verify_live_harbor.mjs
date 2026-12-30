/**
 * Repeatable fresh-browser verification for the published Harbor venue adapter
 * using ONLY visible UI controls (no direct calls to applyPeerFacts).
 *
 * Usage:
 *   node scripts/verify_live_harbor.mjs [--config deployment-config.vercel.json] [--screenshots-dir <dir>]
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
const PLANNER_ORIGIN = new URL(cfg.services.planner.origin).origin;
const harborEntry = (cfg.additionalVenues || []).find((v) => v.network === "harbor_venue_adapter");
if (!harborEntry) {
  throw new Error(`No harbor_venue_adapter entry found under additionalVenues in ${CFG_PATH}`);
}
const HARBOR_ORIGIN = new URL(harborEntry.origin).origin;
const HARBOR_NETWORK_URL = `${HARBOR_ORIGIN}/${harborEntry.network}`;
const LOOPBACK_RE = /\bhttps?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?/i;

async function main() {
  const profileDir = mkdtempSync(path.join(os.tmpdir(), "pivotproof-live-harbor-"));
  let browser = null;

  try {
    browser = await launchHeadlessChrome({ profileDir });
    const { pipe, sessionId } = browser;
    await pipe.send(
      "Emulation.setDeviceMetricsOverride",
      { width: 1360, height: 1200, deviceScaleFactor: 1, mobile: false },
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

    const waitFor = async (expression, timeoutMs = 45000) => {
      const t0 = Date.now();
      while (Date.now() - t0 < timeoutMs) {
        if (await evalJS(`Boolean(${expression})`)) return;
        await timers.setTimeout(150);
      }
      throw new Error(`waitFor timed out: ${expression}`);
    };

    const waitForTurnDone = async () => {
      await timers.setTimeout(250);
      await waitFor(
        `document.querySelector('.ns-inputbar')?.dataset.turnActive === 'false' && !document.querySelector('#ns-newchat')?.disabled && !document.querySelector('#ns-send')?.classList.contains('ns-send-steering')`,
        60000
      );
    };

    const handleNextConsent = async (decisionText) => {
      await waitFor(`document.querySelector('#ns-msgs .ns-consent:not([data-handled])')`, 45000);
      return await evalJS(`(() => {
        const c = document.querySelector('#ns-msgs .ns-consent:not([data-handled])');
        c.setAttribute('data-handled', '1');
        const txt = c.textContent;
        const btn = [...c.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(decisionText)});
        if (!btn) throw new Error('Missing consent button ' + ${JSON.stringify(decisionText)});
        btn.click();
        return txt;
      })()`);
    };

    const readLedger = () =>
      evalJS(`(() =>
        [...document.querySelectorAll('#provenance-rows tr')].map(tr =>
          [...tr.querySelectorAll('td')].map(td => td.textContent.trim())
        )
      )()`);

    const t0 = Date.now();
    await pipe.send("Page.navigate", { url: `${PLANNER_ORIGIN}/` }, sessionId);
    await waitFor(
      `window.__routePlannerUI && document.querySelector('#ns-input') && document.getElementById('venue-select') && document.querySelector('#assistant-status')?.textContent.includes('active')`,
      60000
    );

    // 1. Switch to centimetres (cm) and select Harbor using only visible controls
    const initialSelect = await evalJS(`(() => {
      document.getElementById('btn-unit-cm').click();
      const sel = document.getElementById('venue-select');
      const options = [...sel.options].map(o => ({ value: o.value, text: o.textContent.trim() }));
      sel.value = 'harbor_venue_adapter';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return {
        origin: location.origin,
        unitActive: document.getElementById('btn-unit-cm').classList.contains('active'),
        options,
        selectedVenue: sel.value,
        w1: document.getElementById('inp-w1').value,
        w2: document.getElementById('inp-w2').value,
      };
    })()`);
    assert.equal(initialSelect.origin, PLANNER_ORIGIN);
    assert.equal(initialSelect.unitActive, true);
    assert.ok(initialSelect.options.some((o) => o.value === "harbor_venue_adapter"));
    assert.equal(initialSelect.selectedVenue, "harbor_venue_adapter");

    // 2. Click Verify Supplier & Venue Peers -> Allow Orbus -> Allow Harbor
    const reqCountBeforeAllow = networkUrls.length;
    await evalJS(`document.getElementById('btn-verify-peers').click()`);
    await handleNextConsent("Allow");
    const harborCardAllow1 = await handleNextConsent("Allow");
    await waitForTurnDone();
    await waitFor(`document.getElementById('inp-w1').value === '127' && document.getElementById('inp-w2').value === '132.08'`);

    const harborRequests = networkUrls
      .slice(reqCountBeforeAllow)
      .filter((u) => u.startsWith(HARBOR_ORIGIN));
    assert.ok(
      harborRequests.length > 0,
      `Expected actual browser network request(s) to Harbor origin ${HARBOR_ORIGIN}, got none`
    );

    // Expand Technical details via its visible summary to verify provenance ledger and capture screenshot
    await evalJS(`(() => {
      const det = document.getElementById('technical-details');
      if (det && !det.open) det.querySelector('summary').click();
    })()`);
    await timers.setTimeout(150);

    const allow1Inputs = await evalJS(`({
      w1: document.getElementById('inp-w1').value,
      w2: document.getElementById('inp-w2').value,
      doorW: document.getElementById('inp-door-w').value,
      doorH: document.getElementById('inp-door-h').value,
      venuePublishersLine: document.getElementById('venue-publishers-line')?.textContent?.trim(),
    })`);
    const allow1Ledger = await readLedger();
    const allow1ByFact = Object.fromEntries(allow1Ledger.map((r) => [r[0], r]));
    assert.equal(allow1Inputs.w1, "127");
    assert.equal(allow1Inputs.w2, "132.08");
    assert.equal(allow1Inputs.doorW, "254");
    assert.equal(allow1Inputs.doorH, "218.44");
    assert.equal(allow1ByFact["Hallway Before the Turn (H1)"][1], "127 cm");
    assert.match(allow1ByFact["Hallway Before the Turn (H1)"][2], /harbor_venue_adapter/);
    assert.equal(allow1ByFact["Hallway After the Turn (H2)"][1], "132.08 cm");
    assert.match(allow1ByFact["Hallway After the Turn (H2)"][2], /harbor_venue_adapter/);
    assert.match(allow1ByFact["Doorway Clear Span (D-W × D-H)"][2], /harbor_venue_adapter.*CONSENTED/);

    if (screenshotsDir) {
      mkdirSync(screenshotsDir, { recursive: true });
      await evalJS(`window.scrollTo(0, 0)`);
      await timers.setTimeout(150);
      const ss = await pipe.send("Page.captureScreenshot", { format: "png" }, sessionId);
      writeFileSync(path.join(screenshotsDir, "live_harbor_selected_cm.png"), Buffer.from(ss.data, "base64"));
    }

    // 3. Override first hallway width (H1/W1) to 118 cm via visible input, then Decline Harbor consent
    await evalJS(`(() => {
      const el = document.getElementById('inp-w1');
      el.focus();
      el.value = '118';
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.blur();
    })()`);
    await evalJS(`document.getElementById('btn-verify-peers').click()`);
    await handleNextConsent("Allow");
    await handleNextConsent("Decline");
    await waitForTurnDone();
    await waitFor(`document.getElementById('provenance-rows').textContent.includes('DECLINED / UNRESOLVED')`);

    const declinedInputs = await evalJS(`({
      w1: document.getElementById('inp-w1').value,
      w2: document.getElementById('inp-w2').value,
      doorW: document.getElementById('inp-door-w').value,
      doorH: document.getElementById('inp-door-h').value,
      selectedVenue: document.getElementById('venue-select').value,
    })`);
    const declinedLedger = await readLedger();
    const declinedByFact = Object.fromEntries(declinedLedger.map((r) => [r[0], r]));
    assert.equal(declinedInputs.selectedVenue, "harbor_venue_adapter");
    assert.equal(declinedInputs.w1, "118");
    assert.equal(declinedInputs.w2, "");
    assert.equal(declinedInputs.doorW, "");
    assert.equal(declinedInputs.doorH, "");
    assert.equal(declinedByFact["Hallway Before the Turn (H1)"][1], "118 cm");
    assert.match(declinedByFact["Hallway Before the Turn (H1)"][2], /User-provided measurement \(cm\)/);
    assert.match(declinedByFact["Hallway After the Turn (H2)"][1], /UNRESOLVED/);
    assert.match(declinedByFact["Hallway After the Turn (H2)"][2], /harbor_venue_adapter.*DECLINED \/ UNRESOLVED/);
    assert.match(declinedByFact["Doorway Clear Span (D-W × D-H)"][2], /harbor_venue_adapter.*DECLINED \/ UNRESOLVED/);

    // 4. Retry consent via visible controls -> both Harbor values & source labels return
    const reqCountBeforeRetry = networkUrls.length;
    await evalJS(`document.getElementById('btn-verify-peers').click()`);
    await handleNextConsent("Allow");
    await handleNextConsent("Allow");
    await waitForTurnDone();
    await waitFor(`document.getElementById('inp-w1').value === '127' && document.getElementById('inp-w2').value === '132.08'`);

    const harborRetryRequests = networkUrls
      .slice(reqCountBeforeRetry)
      .filter((u) => u.startsWith(HARBOR_ORIGIN));
    assert.ok(harborRetryRequests.length > 0, "Expected actual network requests to Harbor on consent retry");

    const retryInputs = await evalJS(`({
      w1: document.getElementById('inp-w1').value,
      w2: document.getElementById('inp-w2').value,
      doorW: document.getElementById('inp-door-w').value,
      doorH: document.getElementById('inp-door-h').value,
    })`);
    const retryLedger = await readLedger();
    const retryByFact = Object.fromEntries(retryLedger.map((r) => [r[0], r]));
    assert.equal(retryInputs.w1, "127");
    assert.equal(retryInputs.w2, "132.08");
    assert.equal(retryInputs.doorW, "254");
    assert.equal(retryInputs.doorH, "218.44");
    assert.equal(retryByFact["Hallway Before the Turn (H1)"][1], "127 cm");
    assert.match(retryByFact["Hallway Before the Turn (H1)"][2], /harbor_venue_adapter/);
    assert.match(retryByFact["Hallway Before the Turn (H1)"][3], /Consented peer fetch/);
    assert.equal(retryByFact["Hallway After the Turn (H2)"][1], "132.08 cm");
    assert.match(retryByFact["Hallway After the Turn (H2)"][2], /harbor_venue_adapter/);
    assert.match(retryByFact["Hallway After the Turn (H2)"][3], /Consented peer fetch/);
    assert.match(retryByFact["Doorway Clear Span (D-W × D-H)"][2], /harbor_venue_adapter.*CONSENTED/);

    // 5. Switch back to Albany (acc_venue_adapter) -> Harbor's widths disappear
    const afterAlbanySwitch = await evalJS(`(() => {
      const sel = document.getElementById('venue-select');
      sel.value = 'acc_venue_adapter';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return {
        selectedVenue: sel.value,
        w1: document.getElementById('inp-w1').value,
        w2: document.getElementById('inp-w2').value,
        doorW: document.getElementById('inp-door-w').value,
        doorH: document.getElementById('inp-door-h').value,
      };
    })()`);
    const albanyLedger = await readLedger();
    const albanyByFact = Object.fromEntries(albanyLedger.map((r) => [r[0], r]));
    assert.equal(afterAlbanySwitch.selectedVenue, "acc_venue_adapter");
    assert.equal(afterAlbanySwitch.w1, "");
    assert.equal(afterAlbanySwitch.w2, "");
    assert.equal(afterAlbanySwitch.doorW, "");
    assert.equal(afterAlbanySwitch.doorH, "");
    assert.match(albanyByFact["Hallway Before the Turn (H1)"][1], /Unknown/i);
    assert.match(albanyByFact["Hallway After the Turn (H2)"][1], /NOT OBSERVED/i);

    if (PLANNER_ORIGIN.startsWith("https://") && !LOOPBACK_RE.test(PLANNER_ORIGIN)) {
      const loopbackHits = networkUrls.filter((u) => LOOPBACK_RE.test(u));
      assert.deepEqual(loopbackHits, [], `Unexpected loopback browser requests: ${loopbackHits.join(", ")}`);
    }
    assert.equal(consoleErrors.length, 0, `Unexpected browser console errors: ${consoleErrors.join(" | ")}`);

    console.log(
      JSON.stringify(
        {
          ok: true,
          elapsedSec: Number(((Date.now() - t0) / 1000).toFixed(2)),
          plannerOrigin: PLANNER_ORIGIN,
          harborOrigin: HARBOR_ORIGIN,
          harborNetworkUrl: HARBOR_NETWORK_URL,
          harborRequestsCount: harborRequests.length,
          harborRequestSample: harborRequests.slice(0, 6),
          harborCardExcerpt: harborCardAllow1.slice(0, 120),
          allow1Inputs,
          declinedInputs,
          retryInputs,
          afterAlbanySwitch,
          loopbackHits: 0,
          consoleErrorCount: consoleErrors.length,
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
  console.error("LIVE HARBOR VERIFY FAILED:", err);
  process.exit(1);
});
