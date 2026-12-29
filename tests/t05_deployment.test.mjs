import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import timers from "node:timers/promises";
import tlsModule from "node:tls";
import { fileURLToPath } from "node:url";
import { applyDeployment, auditNoLoopbackInBuild } from "../scripts/apply_deployment.mjs";
import { createIsolatedTlsMaterial, launchHeadlessChrome } from "../scripts/chrome_harness.mjs";
import { AgentNetwork, validateNetwork } from "../planner/runtime/kernel.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PROD_CONFIG_PATH = path.join(ROOT, "deployment-config.production.example.json");
const LOOPBACK_RE = /\bhttps?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?/i;

async function getFreePort(host = "127.0.0.1") {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, host, () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
  });
}

async function waitForHttpsReady(url, agent, timeoutMs = 12000) {
  const https = await import("node:https");
  const u = new URL(url);
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const ok = await new Promise((resolve) => {
      const opts = {
        agent,
        checkServerIdentity(host, cert) {
          if (
            (host === "::1" || host === "[::1]" || host === "0:0:0:0:0:0:0:1") &&
            String(cert?.subjectaltname || "").match(/IP Address:(0:0:0:0:0:0:0:1|::1)\b/)
          ) {
            return undefined;
          }
          return tlsModule.checkServerIdentity(host, cert);
        },
      };
      const req = https.get(u, opts, (res) => {
        res.resume();
        resolve(res.statusCode >= 200 && res.statusCode < 500);
      });
      req.on("error", () => resolve(false));
      req.setTimeout(1500, () => {
        req.destroy();
        resolve(false);
      });
    });
    if (ok) return true;
    await timers.setTimeout(120);
  }
  throw new Error(`Timed out waiting for HTTPS server: ${url}`);
}

function readJsonl(filePath) {
  if (!existsSync(filePath)) return [];
  return readFileSync(filePath, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

test("T05 Production HTTPS profile build updates all 5 services cleanly with zero accidental loopback URLs", async () => {
  const outDir = mkdtempSync(path.join(os.tmpdir(), "pivotproof-prod-test-"));
  try {
    const res = await applyDeployment({
      configPath: PROD_CONFIG_PATH,
      outDir,
      check: true,
      verifyNoLoopback: true,
    });
    assert.equal(res.ok, true);
    assert.deepEqual(res.loopbackFindings, []);

    const extraAudit = await auditNoLoopbackInBuild(outDir);
    assert.deepEqual(extraAudit, []);

    const plannerManifest = JSON.parse(await readFile(path.join(outDir, "planner", "agent-manifest.json"), "utf8"));
    assert.equal(plannerManifest.llm_router.base_url, "https://router.pivotproof.example/v1");
    assert.deepEqual(plannerManifest.allowed_peers, [
      "https://orbus-adapter.pivotproof.example",
      "https://acc-venue.pivotproof.example",
    ]);

    const plannerNetwork = JSON.parse(await readFile(path.join(outDir, "planner", "route_planner.network.json"), "utf8"));
    const v = validateNetwork(new AgentNetwork(plannerNetwork, "route_planner"));
    assert.deepEqual(v.errors, []);
    assert.equal(
      plannerNetwork.link_labels["https://orbus-adapter.pivotproof.example/orbus_case_adapter"],
      "Orbus OCF Case Adapter (Team-Operated)"
    );
    assert.equal(
      plannerNetwork.link_labels["https://acc-venue.pivotproof.example/acc_venue_adapter"],
      "Albany Capital Center Venue Adapter (Historical 2023 — Team-Operated)"
    );

    const linksDoc = JSON.parse(await readFile(path.join(outDir, "planner", "links.json"), "utf8"));
    assert.equal(
      linksDoc.networks.route_planner.orbus_case_adapter,
      "https://orbus-adapter.pivotproof.example/orbus_case_adapter"
    );
    assert.equal(
      linksDoc.networks.route_planner.acc_venue_adapter,
      "https://acc-venue.pivotproof.example/acc_venue_adapter"
    );

    for (const relBridge of [
      "publishers/orbus-case-adapter/bridge/bridge-actions.js",
      "publishers/acc-venue-adapter/bridge/bridge-actions.js",
      "publishers/pelican-crate-hub/bridge/bridge-actions.js",
    ]) {
      const bridgeText = await readFile(path.join(outDir, relBridge), "utf8");
      assert.match(bridgeText, /"https:\/\/planner\.pivotproof\.example"/);
      assert.ok(!LOOPBACK_RE.test(bridgeText), `Unexpected loopback URL in ${relBridge}`);
    }

    const pelicanCatalog = await readFile(
      path.join(outDir, "publishers", "pelican-crate-hub", "crate-catalog.json"),
      "utf8"
    );
    assert.match(pelicanCatalog, /https:\/\/crate-hub\.pivotproof\.example\/crate-catalog\.json/);
    assert.match(pelicanCatalog, /https:\/\/www\.pelican\.com\/us\/en\/product\/cases\/transport-case\/0550/);
    assert.ok(!LOOPBACK_RE.test(pelicanCatalog));

    const clientCfgText = await readFile(path.join(outDir, "planner", "deployment-config.js"), "utf8");
    assert.match(clientCfgText, /https:\/\/router\.pivotproof\.example\/v1/);
    assert.ok(!LOOPBACK_RE.test(clientCfgText));

    execFileSync(
      process.execPath,
      [
        path.join(outDir, "scripts", "build_network.mjs"),
        path.join(outDir, "planner", "route_planner.hocon"),
        "--manifest",
        path.join(outDir, "planner", "agent-manifest.json"),
        "--check",
      ],
      { cwd: outDir, stdio: "pipe" }
    );
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

test("T05 HTTPS production browser requests & camera-optional UI workflow issue zero loopback requests (intercepted config check)", async () => {
  const outDir = mkdtempSync(path.join(os.tmpdir(), "pivotproof-prod-cdp-"));
  const profileDir = mkdtempSync(path.join(os.tmpdir(), "pivotproof-prod-prof-"));
  let browser = null;

  try {
    await applyDeployment({
      configPath: PROD_CONFIG_PATH,
      outDir,
      check: true,
      verifyNoLoopback: true,
    });

    const originRootMap = new Map([
      ["https://planner.pivotproof.example", path.join(outDir, "planner")],
      ["https://orbus-adapter.pivotproof.example", path.join(outDir, "publishers", "orbus-case-adapter")],
      ["https://acc-venue.pivotproof.example", path.join(outDir, "publishers", "acc-venue-adapter")],
      ["https://crate-hub.pivotproof.example", path.join(outDir, "publishers", "pelican-crate-hub")],
    ]);

    const mimeMap = {
      ".html": "text/html; charset=utf-8",
      ".js": "text/javascript; charset=utf-8",
      ".mjs": "text/javascript; charset=utf-8",
      ".json": "application/json; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".svg": "image/svg+xml",
    };

    browser = await launchHeadlessChrome({ profileDir });
    const { pipe, sessionId } = browser;

    const requestedUrls = [];
    await pipe.send("Fetch.enable", { patterns: [{ urlPattern: "*", requestStage: "Request" }] }, sessionId);

    pipe.onEvent(async (msg) => {
      if (msg.method !== "Fetch.requestPaused") return;
      const { requestId, request } = msg.params;
      requestedUrls.push(request.url);
      try {
        const u = new URL(request.url);
        if (u.origin === "https://router.pivotproof.example") {
          const body = JSON.stringify({
            object: "list",
            router_origin: "https://router.pivotproof.example",
            data: [{ id: "pivotproof/deterministic-route-router-v1", object: "model" }],
          });
          await pipe.send(
            "Fetch.fulfillRequest",
            {
              requestId,
              responseCode: 200,
              responseHeaders: [
                { name: "Content-Type", value: "application/json; charset=utf-8" },
                { name: "Access-Control-Allow-Origin", value: "*" },
              ],
              body: Buffer.from(body, "utf8").toString("base64"),
            },
            sessionId
          );
          return;
        }
        const rootDir = originRootMap.get(u.origin);
        if (rootDir) {
          const relPath = u.pathname === "/" ? "index.html" : u.pathname.replace(/^\/+/, "");
          let filePath = path.join(rootDir, relPath);
          if (!existsSync(filePath)) filePath = path.join(rootDir, "index.html");
          const bytes = await readFile(filePath);
          const ext = path.extname(filePath).toLowerCase();
          await pipe.send(
            "Fetch.fulfillRequest",
            {
              requestId,
              responseCode: 200,
              responseHeaders: [
                { name: "Content-Type", value: mimeMap[ext] || "application/octet-stream" },
                { name: "Access-Control-Allow-Origin", value: "*" },
              ],
              body: bytes.toString("base64"),
            },
            sessionId
          );
          return;
        }
      } catch {}
      await pipe.send("Fetch.failRequest", { requestId, errorReason: "Failed" }, sessionId).catch(() => {});
    });

    await pipe.send("Page.navigate", { url: "https://planner.pivotproof.example/" }, sessionId);
    for (let i = 0; i < 40; i++) {
      const r = await pipe.send(
        "Runtime.evaluate",
        { expression: "document.querySelector('#btn-open-example-ar') ? document.readyState : ''", returnByValue: true },
        sessionId
      );
      if (r.result.value === "complete") break;
      await timers.setTimeout(150);
    }

    // Verify neutral sample button labels & camera-optional UI workflow
    const step1 = await pipe.send(
      "Runtime.evaluate",
      {
        expression: `(() => {
          const b1Text = document.getElementById("btn-example-ar-pick")?.textContent || "";
          const b2Text = document.getElementById("btn-example-ruler-refined")?.textContent || "";
          document.getElementById("btn-mode-tabletop").click();
          document.getElementById("btn-open-example-ar").click();
          document.getElementById("btn-example-ar-pick").click();
          return {
            b1Text,
            b2Text,
            headline1: document.getElementById("decision-headline-turn")?.textContent,
            replayDisabled: document.getElementById("btn-play")?.disabled,
            trackingPill: document.getElementById("ar-tracking-pill")?.textContent,
            readout1: document.getElementById("example-reading-readout")?.textContent || "",
          };
        })()`,
        returnByValue: true,
      },
      sessionId
    );
    assert.ok(!/47\.0|47\.1|3\.92/.test(step1.result.value.b1Text), `Button 1 label should be neutral: ${step1.result.value.b1Text}`);
    assert.ok(!/47\.0|3\.92/.test(step1.result.value.b2Text), `Button 2 label should be neutral: ${step1.result.value.b2Text}`);
    assert.equal(step1.result.value.headline1, "Measure this width again");
    assert.equal(step1.result.value.replayDisabled, false);
    assert.match(step1.result.value.trackingPill, /LOCKED/);
    assert.match(step1.result.value.readout1, /47\.18"/);

    const step2 = await pipe.send(
      "Runtime.evaluate",
      {
        expression: `(() => {
          document.getElementById("btn-example-ruler-refined").click();
          return {
            headline2: document.getElementById("decision-headline-turn")?.textContent,
            cmpVisible: !document.getElementById("example-wall-comparison")?.hidden,
            cmpText: document.getElementById("example-wall-comparison")?.textContent || "",
            readout2: document.getElementById("example-reading-readout")?.textContent || "",
          };
        })()`,
        returnByValue: true,
      },
      sessionId
    );
    assert.equal(step2.result.value.headline2, "Demonstrated across stated interval");
    assert.equal(step2.result.value.cmpVisible, true);
    assert.match(step2.result.value.cmpText, /contained within Reading 1/i);
    assert.match(step2.result.value.readout2, /47\.04"/);

    assert.ok(requestedUrls.some((u) => u.startsWith("https://planner.pivotproof.example/")));
    const loopbackHits = requestedUrls.filter((u) => LOOPBACK_RE.test(u));
    assert.deepEqual(loopbackHits, [], `Unexpected loopback browser requests: ${loopbackHits.join(", ")}`);
  } finally {
    browser?.close();
    rmSync(outDir, { recursive: true, force: true });
    rmSync(profileDir, { recursive: true, force: true });
  }
});

test("T05.1 Real HTTPS socket rehearsal: 5 built TLS services, normal consent UI, unfamiliar supplier, stale-data guard, and fixed-wall walkthrough", async () => {
  const tls = createIsolatedTlsMaterial();
  const outDir = mkdtempSync(path.join(os.tmpdir(), "pivotproof-rehearsal-build-"));
  const logDir = mkdtempSync(path.join(os.tmpdir(), "pivotproof-rehearsal-logs-"));
  const profileDir = mkdtempSync(path.join(os.tmpdir(), "pivotproof-rehearsal-prof-"));
  const cfgFile = path.join(outDir, "rehearsal-config.json");
  const procs = [];
  let browser = null;

  try {
    const pPlanner = await getFreePort("127.0.0.1");
    const pSupplier = await getFreePort("127.0.0.1");
    const pVenue = await getFreePort("::1");
    const pExt = await getFreePort("127.0.0.1");
    const pRouter = await getFreePort("127.0.0.1");
    const pDead = await getFreePort("127.0.0.1");

    const rehearsalCfg = {
      profile: "local-https-rehearsal",
      cors: { publicArtifactsOrigin: "*", routerAllowOrigin: "*" },
      services: {
        planner: {
          origin: `https://127.0.0.1:${pPlanner}`,
          host: "127.0.0.1",
          port: pPlanner,
          openAs: "127.0.0.1",
          network: "route_planner",
          frontMan: "route_planner_assistant",
        },
        supplier: {
          origin: `https://localhost:${pSupplier}`,
          host: "127.0.0.1",
          port: pSupplier,
          openAs: "localhost",
          network: "orbus_case_adapter",
          frontMan: "orbus_case_specialist",
        },
        venue: {
          origin: `https://[::1]:${pVenue}`,
          host: "::1",
          port: pVenue,
          openAs: "[::1]",
          network: "acc_venue_adapter",
          frontMan: "acc_venue_specialist",
        },
        externalSupplier: {
          origin: `https://localhost:${pExt}`,
          host: "127.0.0.1",
          port: pExt,
          openAs: "localhost",
          network: "pelican_crate_hub",
          frontMan: "pelican_crate_advisor",
        },
        router: {
          origin: `https://127.0.0.1:${pRouter}`,
          host: "127.0.0.1",
          port: pRouter,
          v1Path: "/v1",
          model: "pivotproof/deterministic-route-router-v1",
        },
      },
    };

    const { writeFileSync } = await import("node:fs");
    writeFileSync(cfgFile, JSON.stringify(rehearsalCfg, null, 2), "utf8");

    await applyDeployment({ configPath: cfgFile, outDir, check: true, verifyNoLoopback: false });

    const routerLog = path.join(logDir, "router.jsonl");
    const plannerLog = path.join(logDir, "planner.jsonl");
    const orbusLog = path.join(logDir, "orbus.jsonl");
    const accLog = path.join(logDir, "acc.jsonl");
    const pelicanLog = path.join(logDir, "pelican.jsonl");

    const launch = (args) => {
      const p = spawn(process.execPath, args, { stdio: ["ignore", "pipe", "pipe"] });
      procs.push(p);
      return p;
    };

    launch([
      path.join(outDir, "router", "local-router.mjs"),
      "--config",
      cfgFile,
      "--host",
      "127.0.0.1",
      "--port",
      String(pRouter),
      "--tls-cert",
      tls.certPath,
      "--tls-key",
      tls.keyPath,
      "--log",
      routerLog,
    ]);

    for (const [siteRel, host, port, openAs, logPath] of [
      ["planner", "127.0.0.1", pPlanner, "127.0.0.1", plannerLog],
      ["publishers/orbus-case-adapter", "127.0.0.1", pSupplier, "localhost", orbusLog],
      ["publishers/acc-venue-adapter", "::1", pVenue, "[::1]", accLog],
      ["publishers/pelican-crate-hub", "127.0.0.1", pExt, "localhost", pelicanLog],
    ]) {
      launch([
        path.join(outDir, "scripts", "serve_site.mjs"),
        path.join(outDir, siteRel),
        "--host",
        host,
        "--port",
        String(port),
        "--open-as",
        openAs,
        "--cors-origin",
        "*",
        "--tls-cert",
        tls.certPath,
        "--tls-key",
        tls.keyPath,
        "--log",
        logPath,
      ]);
    }

    await Promise.all([
      waitForHttpsReady(`https://127.0.0.1:${pRouter}/v1/models`, tls.httpsAgent),
      waitForHttpsReady(`https://127.0.0.1:${pPlanner}/agent-manifest.json`, tls.httpsAgent),
      waitForHttpsReady(`https://localhost:${pSupplier}/agent-manifest.json`, tls.httpsAgent),
      waitForHttpsReady(`https://[::1]:${pVenue}/agent-manifest.json`, tls.httpsAgent),
      waitForHttpsReady(`https://localhost:${pExt}/agent-manifest.json`, tls.httpsAgent),
    ]);

    browser = await launchHeadlessChrome({
      profileDir,
      spkiPinBase64: tls.spkiSha256Base64,
    });
    const { pipe, sessionId } = browser;

    // Observe real socket network traffic without intercepting or altering responses
    const observedNetworkUrls = [];
    await pipe.send("Network.enable", {}, sessionId);
    pipe.onEvent((msg) => {
      if (msg.method === "Network.requestWillBeSent") {
        observedNetworkUrls.push(msg.params.request.url);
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

    const waitFor = async (expression, timeoutMs = 15000) => {
      const t0 = Date.now();
      while (Date.now() - t0 < timeoutMs) {
        const v = await evalJS(expression);
        if (v) return v;
        await timers.setTimeout(100);
      }
      throw new Error(`waitFor timed out: ${expression}`);
    };

    const waitForTurnDone = async () => {
      await timers.setTimeout(150);
      await waitFor(
        `document.querySelector('.ns-inputbar')?.dataset.turnActive === 'false' && !document.querySelector('#ns-newchat')?.disabled && !document.querySelector('#ns-send')?.classList.contains('ns-send-steering')`
      );
    };

    const handleNextConsent = async (decisionText) => {
      await waitFor(`document.querySelector('#ns-msgs .ns-consent:not([data-handled])')`);
      return evalJS(`(() => {
        const c = document.querySelector('#ns-msgs .ns-consent:not([data-handled])');
        const label = c.textContent || '';
        c.setAttribute('data-handled', '1');
        const btn = [...c.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(decisionText)});
        if (!btn) throw new Error('Missing consent button ' + ${JSON.stringify(decisionText)});
        btn.click();
        return label.slice(0, 140);
      })()`);
    };

    await pipe.send("Page.navigate", { url: `https://127.0.0.1:${pPlanner}/` }, sessionId);
    await waitFor(`window.__routePlannerUI && document.querySelector('#ns-input')`);

    // 1. Default Supplier (Orbus) & Venue (ACC) with consent over REAL HTTPS sockets
    await evalJS(`document.getElementById('btn-verify-peers').click()`);
    const consent1 = await handleNextConsent("Allow");
    const consent2 = await handleNextConsent("Allow");
    await waitForTurnDone();
    await waitFor(`document.getElementById('provenance-rows').textContent.includes('[CONSENTED]')`);

    const step1State = await evalJS(`({
      protocol: location.protocol,
      doorway: document.getElementById('badge-doorway').textContent,
      turn: document.getElementById('badge-turn').textContent,
      caseName: window.__routePlannerUI.latestBundle.activeCase?.name,
      provenance: document.getElementById('provenance-rows').textContent,
      traceCount: window.__routePlannerUI.latestBundle.peerTraceEvents.length,
    })`);
    assert.equal(step1State.protocol, "https:");
    assert.equal(step1State.doorway, "DEMONSTRATED");
    assert.equal(step1State.turn, "UNRESOLVED");
    assert.match(step1State.caseName, /Orbus OCF/);
    assert.ok(step1State.traceCount >= 2);
    assert.ok(consent1 && consent2);

    const orbusLogsStep1 = readJsonl(orbusLog);
    const accLogsStep1 = readJsonl(accLog);
    const routerLogsStep1 = readJsonl(routerLog);
    assert.ok(
      orbusLogsStep1.some((r) => r.path === "/agent-manifest.json" && r.status === 200),
      "Orbus server must log real HTTPS fetch from planner origin"
    );
    assert.ok(
      accLogsStep1.some((r) => r.path === "/agent-manifest.json" && r.status === 200),
      "ACC server must log real HTTPS fetch from planner origin"
    );
    assert.ok(
      routerLogsStep1.some((r) => r.kind === "chat_completion" && r.toolCalls.some((t) => t.name === "website_apply_peer_facts")),
      "Router log must record tool dispatch linking peer facts"
    );

    // 2. Denied Consent -> MUST purge stale Orbus cases & ACC doorway dimensions, zero peer HTTP fetches!
    const orbusCountBeforeDeny = orbusLogsStep1.length;
    const accCountBeforeDeny = accLogsStep1.length;
    await evalJS(`document.getElementById('btn-verify-peers').click()`);
    await handleNextConsent("Decline");
    await handleNextConsent("Decline");
    await waitForTurnDone();
    await waitFor(`document.getElementById('provenance-rows').textContent.includes('DECLINED / UNRESOLVED')`);

    const deniedState = await evalJS(`({
      casesLen: window.__routePlannerUI.latestBundle.cases.length,
      activeCase: window.__routePlannerUI.latestBundle.activeCase,
      doorWidth: window.__routePlannerUI.latestBundle.doorway.widthIn,
      doorway: document.getElementById('badge-doorway').textContent,
      turn: document.getElementById('badge-turn').textContent,
      selectVal: document.getElementById('case-select').value,
    })`);
    assert.equal(deniedState.casesLen, 0, "Declining supplier must clear previously fetched cases");
    assert.equal(deniedState.activeCase, null);
    assert.equal(deniedState.doorWidth, null, "Declining venue must clear previously fetched doorway width");
    assert.equal(deniedState.doorway, "UNRESOLVED");
    assert.equal(deniedState.turn, "UNRESOLVED");
    assert.equal(deniedState.selectVal, "");
    assert.equal(readJsonl(orbusLog).length, orbusCountBeforeDeny, "Declined supplier must not receive HTTP requests");
    assert.equal(readJsonl(accLog).length, accCountBeforeDeny, "Declined venue must not receive HTTP requests");

    // 3. Unfamiliar Supplier selected by URL (Pelican Hub on https://localhost:<pExt>/pelican_crate_hub)
    await evalJS(`(() => {
      document.getElementById('btn-fill-pelican').click();
      document.getElementById('btn-connect-supplier').click();
    })()`);
    await handleNextConsent("Allow");
    await handleNextConsent("Allow");
    await waitForTurnDone();
    await waitFor(`document.getElementById('case-select').options.length >= 2`);

    const unfamiliarState = await evalJS(`(() => {
      const sel = document.getElementById('case-select');
      const ids = [...sel.options].map(o => o.value);
      sel.value = 'pelican-0550';
      sel.dispatchEvent(new Event('change'));
      return {
        ids,
        activeCase: window.__routePlannerUI.latestBundle.activeCase,
        provenance: document.getElementById('provenance-rows').textContent,
        doorWidth: window.__routePlannerUI.latestBundle.doorway.widthIn,
      };
    })()`);
    assert.ok(unfamiliarState.ids.includes("pelican-0550"));
    assert.equal(unfamiliarState.activeCase.lengthIn, 51.05);
    assert.equal(unfamiliarState.doorWidth, 114);
    assert.match(unfamiliarState.provenance, /pelican_crate_hub/);
    assert.ok(
      readJsonl(pelicanLog).some((r) => r.path === "/agent-manifest.json" && r.status === 200),
      "Pelican server must log real HTTPS fetch"
    );

    // 4. Unavailable Peer -> clears prior Pelican results, refuses stale fallback, leaves route UNRESOLVED
    const deadUrl = `https://localhost:${pDead}/unreachable_case_hub`;
    await evalJS(`(() => {
      const inp = document.getElementById('external-supplier-url');
      inp.value = ${JSON.stringify(deadUrl)};
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('btn-connect-supplier').click();
    })()`);
    await handleNextConsent("Allow");
    await handleNextConsent("Allow");
    await waitForTurnDone();
    await timers.setTimeout(150);

    const unavailState = await evalJS(`({
      casesLen: window.__routePlannerUI.latestBundle.cases.length,
      activeCase: window.__routePlannerUI.latestBundle.activeCase,
      supplierConsented: window.__routePlannerUI.latestBundle.peerStatus.supplierConsented,
      doorway: document.getElementById('badge-doorway').textContent,
      turn: document.getElementById('badge-turn').textContent,
      provenance: document.getElementById('provenance-rows').textContent,
    })`);
    assert.equal(unavailState.supplierConsented, false);
    assert.equal(unavailState.casesLen, 0, "Unavailable supplier must not leave stale Pelican cases active");
    assert.equal(unavailState.activeCase, null);
    assert.equal(unavailState.doorway, "UNRESOLVED");
    assert.equal(unavailState.turn, "UNRESOLVED");
    assert.match(unavailState.provenance, /UNRESOLVED/);

    // 5. Camera-optional fixed-wall walkthrough on THAT SAME built HTTPS bundle (neutral sample buttons)
    await evalJS(`(() => {
      document.getElementById('btn-use-orbus').click();
      document.getElementById('btn-verify-peers').click();
    })()`);
    await handleNextConsent("Allow");
    await handleNextConsent("Allow");
    await waitForTurnDone();

    const walk = await evalJS(`(() => {
      const btn1 = document.getElementById('btn-example-ar-pick')?.textContent || '';
      const btn2 = document.getElementById('btn-example-ruler-refined')?.textContent || '';
      document.getElementById('btn-mode-tabletop').click();
      document.getElementById('btn-open-example-ar').click();
      document.getElementById('btn-example-ar-pick').click();
      const reading1Headline = document.getElementById('decision-headline-turn').textContent;
      const reading1Text = document.getElementById('example-reading-readout').textContent;
      const replayEnabled = !document.getElementById('btn-play').disabled;
      document.getElementById('btn-example-ruler-refined').click();
      const reading2Headline = document.getElementById('decision-headline-turn').textContent;
      const reading2Text = document.getElementById('example-reading-readout').textContent;
      const comparison = document.getElementById('example-wall-comparison').textContent;
      const scenarioBanner = document.getElementById('scenario-banner').textContent;
      return { btn1, btn2, reading1Headline, reading1Text, replayEnabled, reading2Headline, reading2Text, comparison, scenarioBanner };
    })()`);

    assert.ok(!/47\.0|47\.1|3\.92/.test(walk.btn1));
    assert.ok(!/47\.0|3\.92/.test(walk.btn2));
    assert.equal(walk.reading1Headline, "Measure this width again");
    assert.match(walk.reading1Text, /47\.18"/);
    assert.equal(walk.replayEnabled, true);
    assert.equal(walk.reading2Headline, "Demonstrated across stated interval");
    assert.match(walk.reading2Text, /47\.04"/);
    assert.match(walk.comparison, /contained within Reading 1/i);
    assert.match(walk.scenarioBanner, /TABLETOP SCENARIO/i);

    // Correlate browser observed HTTPS socket URLs across all 5 origins (zero non-HTTPS app calls)
    const originSet = new Set(
      observedNetworkUrls
        .filter((u) => u.startsWith("https://"))
        .map((u) => new URL(u).origin)
    );
    assert.ok(originSet.has(`https://127.0.0.1:${pPlanner}`));
    assert.ok(originSet.has(`https://127.0.0.1:${pRouter}`));
    assert.ok(originSet.has(`https://localhost:${pSupplier}`));
    assert.ok(originSet.has(`https://[::1]:${pVenue}`));
    assert.ok(originSet.has(`https://localhost:${pExt}`));
  } finally {
    browser?.close();
    for (const p of procs) {
      try {
        p.kill();
      } catch {}
    }
    tls.cleanup();
    rmSync(outDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    rmSync(logDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    try {
      rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {}
  }
});
