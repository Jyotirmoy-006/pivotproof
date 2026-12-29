/**
 * Config-driven launcher for the 5-service PivotProof Cognizant Open Agentic Web stack.
 * Reads all origins, bind hosts, ports, and CORS headers from deployment-config.json
 * (or --config <path>). Default local configuration preserves distinct loopback origins.
 */

import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const serveScript = path.join(ROOT, "scripts", "serve_site.mjs");
const routerScript = path.join(ROOT, "router", "local-router.mjs");

const logDirIdx = process.argv.indexOf("--log-dir");
const logDir = logDirIdx >= 0 ? process.argv[logDirIdx + 1] : null;
const cfgIdx = process.argv.indexOf("--config");
const cfgPath = cfgIdx >= 0 ? path.resolve(process.argv[cfgIdx + 1]) : path.join(ROOT, "deployment-config.json");
const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
const svc = cfg.services;
const corsArtifacts = cfg.cors?.publicArtifactsOrigin || "*";
const corsRouter = cfg.cors?.routerAllowOrigin || "*";

function launch(name, args) {
  const proc = spawn(process.execPath, args, { stdio: ["ignore", "pipe", "pipe"] });
  proc.stdout.on("data", (d) => process.stdout.write(`[${name}] ${d}`));
  proc.stderr.on("data", (d) => process.stderr.write(`[${name} ERR] ${d}`));
  proc.on("exit", (code) => console.log(`[${name}] exited (${code})`));
  return proc;
}

const siteArgs = (folder, key, logName) => {
  const s = svc[key];
  const args = [
    serveScript,
    folder,
    "--host",
    String(s.host || "127.0.0.1"),
    "--port",
    String(s.port),
    "--cors-origin",
    corsArtifacts,
  ];
  if (s.openAs) args.push("--open-as", String(s.openAs));
  if (logDir) args.push("--log", path.join(logDir, logName));
  return args;
};

const additionalVenueArgs = (venue) => {
  if (!venue?.folder) return null;
  const url = new URL(venue.origin);
  const bindHost = url.hostname.replace(/^\[|\]$/g, "");
  const port = url.port || (url.protocol === "https:" ? "443" : "80");
  const args = [
    serveScript,
    path.resolve(ROOT, venue.folder),
    "--host",
    bindHost,
    "--port",
    String(port),
    "--cors-origin",
    corsArtifacts,
  ];
  if (url.hostname) args.push("--open-as", url.hostname);
  if (logDir) args.push("--log", path.join(logDir, `${venue.network}.jsonl`));
  return args;
};

const procs = [
  launch("router", [
    routerScript,
    "--config",
    cfgPath,
    "--host",
    String(svc.router.host || "127.0.0.1"),
    "--port",
    String(svc.router.port || 8089),
    "--cors-origin",
    corsRouter,
  ]),
  launch("planner", siteArgs(path.join(ROOT, "planner"), "planner", "planner.jsonl")),
  launch("orbus-peer", siteArgs(path.join(ROOT, "publishers", "orbus-case-adapter"), "supplier", "orbus-peer.jsonl")),
  launch("acc-peer", siteArgs(path.join(ROOT, "publishers", "acc-venue-adapter"), "venue", "acc-peer.jsonl")),
  launch("pelican-peer", siteArgs(path.join(ROOT, "publishers", "pelican-crate-hub"), "externalSupplier", "pelican-peer.jsonl")),
];

for (const venue of cfg.additionalVenues || []) {
  const args = additionalVenueArgs(venue);
  if (args) procs.push(launch(`${venue.network}-peer`, args));
}

function shutdown() {
  for (const p of procs) p.kill();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
