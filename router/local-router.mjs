/**
 * Local publisher-funded deterministic OpenAI-compatible SSE router (port 8089).
 *
 * Serves:
 *   GET  /v1/models
 *   POST /v1/chat/completions  (streaming SSE + non-streaming JSON)
 *
 * NOTE ON INFERENCE MODE:
 * This is a deterministic rule-based router (NOT a neural LLM). It supports
 * zero-key local execution of the Cognizant browser runtime (spec §4
 * "Default inference", publisher_funded: true). Any unfamiliar peer network
 * implementing the Cognizant Open Agentic Web bridge & pivotproof-case-supplier/v1
 * contract is handled generically via its advertised website_* read tool(s) with
 * zero publisher-specific hardcoding.
 *
 * Visitors can switch to real neural LLM inference anytime in "⚙ AI model settings"
 * using their own BYOK key (e.g., Otari, OpenRouter, Gemini, OpenAI, Anthropic).
 */

import { appendFileSync, readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function loadDeploymentConfig(configPath = path.join(ROOT, "deployment-config.json")) {
  try {
    return JSON.parse(readFileSync(configPath, "utf8"));
  } catch {
    return {};
  }
}

const DEFAULT_MODEL_ID = "pivotproof/deterministic-route-router-v1";

function sendJson(res, status, data, corsOrigin = "*") {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": corsOrigin,
    "Access-Control-Allow-Headers": "Content-Type, Authorization, anthropic-dangerous-direct-browser-access",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function sendSse(res, chunks, corsOrigin = "*") {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Access-Control-Allow-Origin": corsOrigin,
    "Access-Control-Allow-Headers": "Content-Type, Authorization, anthropic-dangerous-direct-browser-access",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Expose-Headers": "X-Nsdeploy-LLM-Route",
    "X-Nsdeploy-LLM-Route": "publisher-funded-deterministic",
    "Cache-Control": "no-store",
    Connection: "keep-alive",
  });
  for (const chunk of chunks) {
    res.write(`data: ${JSON.stringify(chunk)}\n\n`);
  }
  res.write("data: [DONE]\n\n");
  res.end();
}

function parseArgs(str) {
  try {
    return typeof str === "string" ? JSON.parse(str) : str || {};
  } catch {
    return {};
  }
}

function getLastUserMessage(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role === "user") {
      return typeof messages[i].content === "string"
        ? messages[i].content
        : JSON.stringify(messages[i].content || "");
    }
  }
  return "";
}

function getTurnToolCalls(messages) {
  let lastUserIdx = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role === "user") {
      lastUserIdx = i;
      break;
    }
  }
  const slice = lastUserIdx >= 0 ? messages.slice(lastUserIdx + 1) : messages;
  const toolResults = [];
  for (const m of slice) {
    if (m?.role === "tool") {
      toolResults.push({ name: m.name || "", content: String(m.content || ""), parsed: parseArgs(m.content) });
    }
  }
  return toolResults;
}

function makeToolDecision(messages, tools) {
  const sys = String(messages[0]?.content || "");
  const userText = getLastUserMessage(messages);
  const lower = userText.toLowerCase();
  const toolNames = new Set((tools || []).map((t) => t?.function?.name).filter(Boolean));
  const calls = getTurnToolCalls(messages);
  const calledNames = calls.map((c) => c.name);
  const lastResultFor = (n) => [...calls].reverse().find((c) => c.name === n);

  const isPlanner =
    sys.includes("route_planner_assistant") ||
    toolNames.has("website_get_route_state") ||
    toolNames.has("website_apply_peer_facts");

  // 1. Generic handler for ANY peer publisher network (Orbus, ACC, or any unfamiliar publisher!)
  if (!isPlanner) {
    const websiteReadTool = [...toolNames].find(
      (n) => n.startsWith("website_") && !calledNames.includes(n)
    );
    if (websiteReadTool && calls.length === 0) {
      return {
        toolCalls: [{ id: `call_${websiteReadTool}_1`, name: websiteReadTool, arguments: "{}" }],
      };
    }
    const firstResult = calls[0];
    const payload = firstResult?.parsed?.result || firstResult?.parsed || {};
    return {
      text: JSON.stringify(payload),
    };
  }

  // 2. Planner front agent (route_planner_assistant)
  const stateRes = lastResultFor("website_get_route_state");
  if (!stateRes && toolNames.has("website_get_route_state")) {
    return {
      toolCalls: [{ id: "call_planner_state_1", name: "website_get_route_state", arguments: "{}" }],
    };
  }

  const routeState = stateRes?.parsed?.result || {};
  const useExternalSupplier = routeState.supplierPeer?.mode === "external-link";
  const supplierTool =
    useExternalSupplier && toolNames.has("external_case_supplier")
      ? "external_case_supplier"
      : "orbus_case_adapter";
  const selectedVenueNetwork = routeState.venueSelection || "acc_venue_adapter";
  const venueTool =
    (toolNames.has(selectedVenueNetwork) && selectedVenueNetwork) ||
    (toolNames.has("acc_venue_adapter") && "acc_venue_adapter") ||
    null;

  if (
    (lower.includes("reset") || lower.includes("clear peer")) &&
    toolNames.has("website_reset_route_state") &&
    !calledNames.includes("website_reset_route_state")
  ) {
    return {
      toolCalls: [{ id: "call_reset_1", name: "website_reset_route_state", arguments: "{}" }],
    };
  }

  if (toolNames.has("website_select_case") && !calledNames.includes("website_select_case")) {
    if (lower.includes("switch") || lower.includes("select") || lower.includes("case ")) {
      const m = userText.match(/(?:switch|select|case)\s+(?:to\s+)?([a-z0-9_-]+)/i);
      const candidate = m?.[1]?.toLowerCase();
      if (candidate && !["dimensions", "supplier", "peer", "facts"].includes(candidate)) {
        return {
          toolCalls: [
            {
              id: "call_select_case_1",
              name: "website_select_case",
              arguments: JSON.stringify({ caseId: candidate }),
            },
          ],
        };
      }
    }
  }

  if (toolNames.has("website_update_measurement") && !calledNames.includes("website_update_measurement")) {
    const mW2 = lower.match(/\bw2\s*(?:=|to|is|:)?\s*(\d+(?:\.\d+)?)/);
    const mW1 = lower.match(/\bw1\s*(?:=|to|is|:)?\s*(\d+(?:\.\d+)?)/);
    if (mW2 || mW1) {
      const args = {};
      if (mW1) args.approachWidthIn = Number(mW1[1]);
      if (mW2) args.afterWidthIn = Number(mW2[1]);
      return {
        toolCalls: [
          {
            id: "call_measure_1",
            name: "website_update_measurement",
            arguments: JSON.stringify(args),
          },
        ],
      };
    }
  }

  const wantsPeers =
    lower.includes("fetch") ||
    lower.includes("verify") ||
    lower.includes("peer") ||
    lower.includes("check") ||
    lower.includes("route") ||
    lower.includes("orbus") ||
    lower.includes("albany") ||
    lower.includes("supplier") ||
    lower.includes("external") ||
    lower.includes("measure") ||
    lower.includes("plan") ||
    lower.includes("automated check");

  if (wantsPeers) {
    if (toolNames.has(supplierTool) && !calledNames.includes(supplierTool)) {
      return {
        toolCalls: [
          {
            id: "call_peer_supplier",
            name: supplierTool,
            arguments: JSON.stringify({
              request: "Provide rigid shipping case exterior dimensions (in), labels, and source provenance.",
            }),
          },
        ],
      };
    }

    if (venueTool && !calledNames.includes(venueTool)) {
      return {
        toolCalls: [
          {
            id: "call_peer_venue",
            name: venueTool,
            arguments: JSON.stringify({
              request: `Provide doorway/elevator dimensions and missing corridor facts for the selected receiving venue ${venueTool}.`,
            }),
          },
        ],
      };
    }

    if (toolNames.has("website_apply_peer_facts") && !calledNames.includes("website_apply_peer_facts")) {
      const supplierRes = lastResultFor(supplierTool);
      const venueRes = venueTool ? lastResultFor(venueTool) : null;

      const parsePeer = (res, kind) => {
        if (!res) return { consented: false, declined: false, error: "Not contacted" };
        const txt = res.content;
        if (txt.startsWith("The user declined to contact") || txt.startsWith("The user did not link")) {
          return { consented: false, declined: true, error: txt };
        }
        if (txt.startsWith("Skipped") || txt.startsWith("Error from")) {
          return { consented: false, declined: false, error: txt };
        }
        let inner = res.parsed?.text ?? txt;
        if (typeof inner === "string") {
          try {
            inner = JSON.parse(inner);
          } catch {
            return { consented: true, declined: false };
          }
        }
        if (!inner || typeof inner !== "object") {
          return { consented: true, declined: false };
        }
        if (kind === "supplier") {
          const cases = (inner.cases || []).map((c) => {
            const out = {
              id: String(c.id),
              name: String(c.name),
            };
            if (typeof c.lengthIn === "number" && Number.isFinite(c.lengthIn)) out.lengthIn = c.lengthIn;
            if (typeof c.widthIn === "number" && Number.isFinite(c.widthIn)) out.widthIn = c.widthIn;
            if (typeof c.heightIn === "number" && Number.isFinite(c.heightIn)) out.heightIn = c.heightIn;
            if (typeof c.weightLbs === "number" && Number.isFinite(c.weightLbs)) out.weightLbs = c.weightLbs;
            if (c.publishedDate) out.publishedDate = String(c.publishedDate);
            if (c.recordType) out.recordType = String(c.recordType);
            if (Array.isArray(c.sourceUrls)) out.sourceUrls = c.sourceUrls.map(String);
            return out;
          });
          return {
            consented: true,
            declined: false,
            data: {
              publisher: String(inner.publisher || inner.publisherNetwork || supplierTool),
              adapterNotice: String(inner.adapterNotice || ""),
              retrievedAt: String(inner.retrievedAt || ""),
              cases,
            },
          };
        }
        const venue = inner.venue || {};
        const doorway = venue.doorway || {};
        const corridor = venue.corridor || null;
        const elevator = venue.freightElevator || null;
        return {
          consented: true,
          declined: false,
          data: {
            publisher: String(inner.publisher || inner.publisherNetwork || venueTool),
            publisherNetwork: String(inner.publisherNetwork || venueTool),
            networkUrl: inner.networkUrl ? String(inner.networkUrl) : undefined,
            adapterNotice: String(inner.adapterNotice || ""),
            historical: Boolean(inner.historical ?? true),
            recordType: inner.recordType ? String(inner.recordType) : undefined,
            historicalLabel: inner.historicalLabel ? String(inner.historicalLabel) : undefined,
            retrievedAt: String(inner.retrievedAt || ""),
            retrievedDate: inner.retrievedDate ? String(inner.retrievedDate) : undefined,
            venue: {
              name: String(venue.name || inner.publisher || venueTool),
              loadingDockAddress: venue.loadingDockAddress ? String(venue.loadingDockAddress) : undefined,
              shippingAddress: venue.shippingAddress ? String(venue.shippingAddress) : undefined,
              exhibitHallLevel: venue.exhibitHallLevel ? String(venue.exhibitHallLevel) : undefined,
              units: venue.units ? String(venue.units) : undefined,
              doorway: {
                label: doorway.label ? String(doorway.label) : undefined,
                widthIn: doorway.widthIn ?? null,
                heightIn: doorway.heightIn ?? null,
              },
              corridor: corridor
                ? {
                    approachWidthIn: corridor.approachWidthIn ?? null,
                    afterWidthIn: corridor.afterWidthIn ?? null,
                    ceilingHeightIn: corridor.ceilingHeightIn ?? null,
                  }
                : undefined,
              freightElevator: elevator
                ? {
                    cabWidthIn: elevator.cabWidthIn ?? null,
                    cabDepthIn: elevator.cabDepthIn ?? null,
                    doorWidthIn: elevator.doorWidthIn ?? null,
                    doorHeightIn: elevator.doorHeightIn ?? null,
                    capacityLbs: elevator.capacityLbs ?? null,
                  }
                : undefined,
            },
            sources: (inner.sources || []).map((source) => ({
              title: String(source.title || ""),
              url: String(source.url || ""),
              date: source.date ? String(source.date) : undefined,
              historical: Boolean(source.historical),
            })),
            missingDimensions: (inner.missingDimensions || [])
              .filter((m) => m?.key)
              .map((m) => ({
                key: String(m.key),
                label: String(m.label || m.key),
                reason: String(m.reason || ""),
                endpoints:
                  m.endpoints?.a && m.endpoints?.b
                    ? { a: String(m.endpoints.a), b: String(m.endpoints.b) }
                    : undefined,
              })),
            nonClaims: (inner.nonClaims || []).map(String),
          },
        };
      };

      return {
        toolCalls: [
          {
            id: "call_apply_peers",
            name: "website_apply_peer_facts",
            arguments: JSON.stringify({
              supplier: parsePeer(supplierRes, "supplier"),
              venue: parsePeer(venueRes, "venue"),
            }),
          },
        ],
      };
    }
  }

  const finalState =
    lastResultFor("website_apply_peer_facts")?.parsed?.result ||
    lastResultFor("website_update_measurement")?.parsed?.result ||
    lastResultFor("website_select_case")?.parsed?.result ||
    lastResultFor("website_reset_route_state")?.parsed?.result ||
    stateRes?.parsed?.result ||
    {};

  const ev = finalState.evaluation || {};
  const door = ev.doorwayResult || {};
  const turn = ev.turnResult || {};
  const guidance = ev.measurementGuidance || null;
  const prov = finalState.provenance || {};

  const lines = [
    `_[Deterministic local router: ${DEFAULT_MODEL_ID} — no neural LLM inference]_`,
  ];
  if (finalState.activeCase) {
    const dimsStr = `${finalState.activeCase.lengthIn ?? "?"}" × ${finalState.activeCase.widthIn ?? "?"}" × ${finalState.activeCase.heightIn ?? "?"}"`;
    lines.push(`**Active Case:** ${finalState.activeCase.name} (${dimsStr}) — Source: ${prov.caseDims || "Local state"}.`);
  } else {
    lines.push(`**Active Case:** Unresolved — ${prov.caseDims || "No consented supplier case loaded."}`);
  }
  if (door.outcome) {
    lines.push(`**Documented Doorway:** \`${door.outcome}\` — ${door.sentence} ${door.reason || ""}`);
  }
  if (turn.outcome) {
    lines.push(`**Complete Modeled Turn:** \`${turn.outcome}\` — ${turn.sentence} ${turn.reason || ""}`);
  }
  if (guidance?.headline) {
    lines.push(`**What to Measure:** ${guidance.headline}`);
  }
  if (prov.doorway) {
    lines.push(`**Venue Record:** ${prov.doorway}`);
  }

  return { text: lines.join("\n\n") };
}

function streamCompletion(res, model, decision, corsOrigin = "*") {
  const id = `chatcmpl_${Date.now()}`;
  const created = Math.floor(Date.now() / 1000);
  const chunks = [];

  if (decision.toolCalls && decision.toolCalls.length > 0) {
    decision.toolCalls.forEach((tc, idx) => {
      chunks.push({
        id,
        object: "chat.completion.chunk",
        created,
        model,
        choices: [
          {
            index: 0,
            delta: {
              role: "assistant",
              tool_calls: [
                {
                  index: idx,
                  id: tc.id,
                  type: "function",
                  function: {
                    name: tc.name,
                    arguments: tc.arguments,
                  },
                },
              ],
            },
            finish_reason: null,
          },
        ],
      });
    });
    chunks.push({
      id,
      object: "chat.completion.chunk",
      created,
      model,
      choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
    });
  } else {
    const text = decision.text || "";
    const step = 64;
    for (let i = 0; i < text.length; i += step) {
      chunks.push({
        id,
        object: "chat.completion.chunk",
        created,
        model,
        choices: [
          {
            index: 0,
            delta: i === 0 ? { role: "assistant", content: text.slice(i, i + step) } : { content: text.slice(i, i + step) },
            finish_reason: null,
          },
        ],
      });
    }
    chunks.push({
      id,
      object: "chat.completion.chunk",
      created,
      model,
      choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
    });
  }

  sendSse(res, chunks, corsOrigin);
}

async function readRequestJson(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") return JSON.parse(req.body || "{}");
  let body = "";
  for await (const chunk of req) {
    body += chunk;
  }
  return JSON.parse(body || "{}");
}

export function createRouterHandler(options = {}) {
  const cfg = loadDeploymentConfig(options.configPath);
  const routerCfg = cfg.services?.router || {};
  const port = options.port != null ? options.port : Number(routerCfg.port ?? 8089);
  const host = options.host || routerCfg.host || "127.0.0.1";
  const corsOrigin = options.corsOrigin || cfg.cors?.routerAllowOrigin || "*";
  const modelId = options.model || routerCfg.model || DEFAULT_MODEL_ID;
  const publicOrigin =
    options.publicOrigin ||
    routerCfg.origin ||
    `${options.tlsCert && options.tlsKey ? "https" : "http"}://${host}:${port}`;
  const v1Path = routerCfg.v1Path || "/v1";
  const logFile = options.logPath || null;

  const logEvent = (req, extra) => {
    if (!logFile) return;
    try {
      appendFileSync(
        logFile,
        JSON.stringify({
          time: new Date().toISOString(),
          method: req.method,
          path: req.url,
          origin: req.headers.origin || null,
          ...extra,
        }) + "\n"
      );
    } catch {}
  };

  const handler = async (req, res) => {
    const reqOrigin = req.headers?.host ? `https://${req.headers.host}` : publicOrigin;
    const url = new URL(req.url || "/", reqOrigin);
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": corsOrigin,
        "Access-Control-Allow-Headers": "Content-Type, Authorization, anthropic-dangerous-direct-browser-access",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      });
      res.end();
      return;
    }

    if (req.method === "GET" && (url.pathname === "/" || url.pathname === v1Path)) {
      logEvent(req, { status: 200, kind: "discovery" });
      sendJson(
        res,
        200,
        {
          service: "pivotproof-deterministic-router",
          profile: cfg.profile || "local-dev",
          base_url: `${publicOrigin.replace(/\/$/, "")}${v1Path}`,
          model: modelId,
          inference: "deterministic-rule-based-no-neural-llm",
        },
        corsOrigin
      );
      return;
    }

    if (req.method === "GET" && (url.pathname === "/v1/models" || url.pathname === "/models")) {
      logEvent(req, { status: 200, kind: "models" });
      sendJson(
        res,
        200,
        {
          object: "list",
          router_origin: publicOrigin,
          data: [{ id: modelId, object: "model", owned_by: "pivotproof-deterministic-router" }],
        },
        corsOrigin
      );
      return;
    }

    if (req.method === "POST" && (url.pathname === "/v1/chat/completions" || url.pathname === "/chat/completions")) {
      try {
        const reqJson = await readRequestJson(req);
        const model = reqJson.model || modelId;
        const decision = makeToolDecision(reqJson.messages || [], reqJson.tools || []);
        logEvent(req, {
          status: 200,
          kind: "chat_completion",
          model,
          stream: reqJson.stream !== false,
          toolCalls: (decision.toolCalls || []).map((tc) => ({ name: tc.name, arguments: tc.arguments })),
          hasFinalText: Boolean(decision.text),
        });
        if (reqJson.stream !== false) {
          streamCompletion(res, model, decision, corsOrigin);
        } else {
          const msg = decision.toolCalls
            ? {
                role: "assistant",
                content: null,
                tool_calls: decision.toolCalls.map((tc) => ({
                  id: tc.id,
                  type: "function",
                  function: { name: tc.name, arguments: tc.arguments },
                })),
              }
            : { role: "assistant", content: decision.text || "" };
          sendJson(
            res,
            200,
            {
              id: `chatcmpl_${Date.now()}`,
              object: "chat.completion",
              model,
              choices: [
                {
                  index: 0,
                  message: msg,
                  finish_reason: decision.toolCalls ? "tool_calls" : "stop",
                },
              ],
            },
            corsOrigin
          );
        }
      } catch (err) {
        logEvent(req, { status: 400, kind: "error", message: err.message });
        sendJson(res, 400, { error: { message: err.message } }, corsOrigin);
      }
      return;
    }

    logEvent(req, { status: 404, kind: "not_found" });
    sendJson(res, 404, { error: "Not found" }, corsOrigin);
  };

  return { handler, cfg, publicOrigin, host, port, v1Path, modelId };
}

export function startLocalRouter(portArg = null, options = {}) {
  const { handler, host, port, publicOrigin, v1Path } = createRouterHandler({ ...options, port: portArg });
  const server =
    options.tlsCert && options.tlsKey
      ? https.createServer(
          { cert: readFileSync(options.tlsCert), key: readFileSync(options.tlsKey) },
          handler
        )
      : http.createServer(handler);

  return new Promise((resolve) => {
    server.listen(port, host, () => {
      const boundPort = server.address().port;
      console.log(`Deterministic OpenAI-compatible router listening at ${publicOrigin.replace(/:\d+$/, `:${boundPort}`)}${v1Path} (bound ${host}:${boundPort})`);
      resolve(server);
    });
  });
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/"))) {
  const portArgIdx = process.argv.indexOf("--port");
  const hostArgIdx = process.argv.indexOf("--host");
  const cfgArgIdx = process.argv.indexOf("--config");
  const corsArgIdx = process.argv.indexOf("--cors-origin");
  const tlsCertIdx = process.argv.indexOf("--tls-cert");
  const tlsKeyIdx = process.argv.indexOf("--tls-key");
  const logIdx = process.argv.indexOf("--log");
  const port = portArgIdx >= 0 ? Number(process.argv[portArgIdx + 1]) : null;
  startLocalRouter(port, {
    host: hostArgIdx >= 0 ? process.argv[hostArgIdx + 1] : null,
    configPath: cfgArgIdx >= 0 ? process.argv[cfgArgIdx + 1] : undefined,
    corsOrigin: corsArgIdx >= 0 ? process.argv[corsArgIdx + 1] : null,
    tlsCert: tlsCertIdx >= 0 ? process.argv[tlsCertIdx + 1] : null,
    tlsKey: tlsKeyIdx >= 0 ? process.argv[tlsKeyIdx + 1] : null,
    logPath: logIdx >= 0 ? process.argv[logIdx + 1] : null,
  });
}
