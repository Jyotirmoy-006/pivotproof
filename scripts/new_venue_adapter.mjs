/**
 * Scaffold a second-venue publisher from templates/venue-adapter.
 *
 * Usage:
 *   node scripts/new_venue_adapter.mjs --out <dir> --network <name> [options]
 *
 * Options:
 *   --label <text>            Human-readable venue name (default: "Second Venue")
 *   --origin <url>            Public origin of the new site (default: http://localhost:8085)
 *   --front-man <name>        Front agent name (default: <network>_specialist)
 *   --planner-origin <url>    Planner origin allowed by the bridge (default: http://127.0.0.1:8080)
 *   --router-base-url <url>   Publisher-funded router base URL (default: http://127.0.0.1:8089/v1)
 *   --model <name>            Router model name (default: pivotproof/deterministic-route-router-v1)
 *   --record-type <text>      historical | current | synthetic-template-example (default: synthetic-template-example)
 *   --adapter-notice <text>   Adapter notice shown on the page and returned by the read action
 *   --historical-label <text> Record label (default: a clearly synthetic template label)
 *   --door-width <inches>     Documented doorway width (default: 96)
 *   --door-height <inches>    Documented doorway height (default: 84)
 *   --retrieved-date <date>   Retrieval/record date (default: today, YYYY-MM-DD)
 *   --runtime-source <dir>    Runtime folder to copy (default: <repo>/runtime)
 *   --no-runtime              Do not copy runtime/ (skips the network build)
 *   --no-build                Skip build_network.mjs after scaffolding
 *   --force                   Write into a non-empty output directory
 */

import { execFileSync } from "node:child_process";
import { cp, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TEMPLATE_DIR = path.join(REPO_ROOT, "templates", "venue-adapter");

function parseArgs(argv) {
  const opts = {
    out: null,
    network: null,
    label: "Second Venue",
    origin: "http://localhost:8085",
    frontMan: null,
    plannerOrigin: "http://127.0.0.1:8080",
    routerBaseUrl: "http://127.0.0.1:8089/v1",
    model: "pivotproof/deterministic-route-router-v1",
    recordType: "synthetic-template-example",
    adapterNotice: null,
    historicalLabel: "SYNTHETIC TEMPLATE EXAMPLE — replace with the real record label",
    doorWidth: "96",
    doorHeight: "84",
    retrievedDate: new Date().toISOString().slice(0, 10),
    runtimeSource: path.join(REPO_ROOT, "runtime"),
    copyRuntime: true,
    build: true,
    force: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const take = () => {
      const v = argv[i + 1];
      if (v === undefined) throw new Error(`${arg} needs a value.`);
      i += 1;
      return v;
    };
    if (arg === "--out") opts.out = take();
    else if (arg === "--network") opts.network = take();
    else if (arg === "--label") opts.label = take();
    else if (arg === "--origin") opts.origin = take();
    else if (arg === "--front-man") opts.frontMan = take();
    else if (arg === "--planner-origin") opts.plannerOrigin = take();
    else if (arg === "--router-base-url") opts.routerBaseUrl = take();
    else if (arg === "--model") opts.model = take();
    else if (arg === "--record-type") opts.recordType = take();
    else if (arg === "--adapter-notice") opts.adapterNotice = take();
    else if (arg === "--historical-label") opts.historicalLabel = take();
    else if (arg === "--door-width") opts.doorWidth = take();
    else if (arg === "--door-height") opts.doorHeight = take();
    else if (arg === "--retrieved-date") opts.retrievedDate = take();
    else if (arg === "--runtime-source") opts.runtimeSource = take();
    else if (arg === "--no-runtime") opts.copyRuntime = false;
    else if (arg === "--no-build") opts.build = false;
    else if (arg === "--force") opts.force = true;
    else throw new Error(`Unexpected argument: ${arg}`);
  }
  if (!opts.out) throw new Error("--out is required.");
  if (!opts.network) throw new Error("--network is required.");
  return opts;
}

function validatePlain(name, value) {
  if (value == null) return;
  if (/["\\<>&\r\n]/.test(String(value))) {
    throw new Error(`${name} must not contain quotes, backslashes, angle brackets, ampersands, or newlines.`);
  }
}

async function collectFiles(dir, base = dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await collectFiles(full, base)));
    } else {
      out.push(path.relative(base, full));
    }
  }
  return out;
}

function isDirectoryEmpty(dir) {
  return readdir(dir).then((items) => items.length === 0).catch(() => true);
}

export async function scaffoldVenueAdapter(opts) {
  const network = String(opts.network);
  if (!/^[a-z][a-z0-9_]*$/.test(network)) {
    throw new Error("--network must be a lowercase identifier such as harbor_venue_adapter.");
  }
  const frontMan = opts.frontMan || `${network}_specialist`;
  if (!/^[a-z][a-z0-9_]*$/.test(frontMan)) {
    throw new Error("--front-man must be a lowercase identifier.");
  }
  const outDir = path.resolve(opts.out);
  const existing = await stat(outDir).catch(() => null);
  if (existing && !(await isDirectoryEmpty(outDir)) && !opts.force) {
    throw new Error(`Output directory is not empty: ${outDir}. Pass --force to overwrite.`);
  }
  await mkdir(outDir, { recursive: true });

  const adapterNotice =
    opts.adapterNotice ||
    `Team-operated venue adapter for ${opts.label}. Replace this synthetic template record with a sourced public venue record before use.`;
  const doorWidth = Number(opts.doorWidth);
  const doorHeight = Number(opts.doorHeight);
  if (!Number.isFinite(doorWidth) || doorWidth <= 0 || !Number.isFinite(doorHeight) || doorHeight <= 0) {
    throw new Error("--door-width and --door-height must be positive numbers of inches.");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(opts.retrievedDate)) {
    throw new Error("--retrieved-date must use YYYY-MM-DD.");
  }

  const tokens = {
    NETWORK_NAME: network,
    FRONT_MAN: frontMan,
    VENUE_NAME: opts.label,
    VENUE_ORIGIN: opts.origin,
    ADAPTER_NOTICE: adapterNotice,
    RECORD_TYPE: opts.recordType,
    HISTORICAL_LABEL: opts.historicalLabel,
    PLANNER_ORIGIN: opts.plannerOrigin,
    ROUTER_BASE_URL: opts.routerBaseUrl,
    MODEL_NAME: opts.model,
    RETRIEVED_DATE: opts.retrievedDate,
    DOOR_WIDTH: String(doorWidth),
    DOOR_HEIGHT: String(doorHeight),
  };
  for (const [key, value] of Object.entries(tokens)) validatePlain(key, value);

  const templateFiles = await collectFiles(TEMPLATE_DIR);
  const written = [];
  for (const rel of templateFiles) {
    const source = path.join(TEMPLATE_DIR, rel);
    let text = await readFile(source, "utf8");
    for (const [key, value] of Object.entries(tokens)) {
      text = text.split(`{{${key}}}`).join(value);
    }
    if (!rel.endsWith(".md") && text.includes("{{")) {
      throw new Error(`Unreplaced token left in ${rel}.`);
    }
    const targetRel = rel === "venue_adapter.hocon" ? `${network}.hocon` : rel;
    const target = path.join(outDir, targetRel);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, text, "utf8");
    written.push(targetRel);
  }

  let runtimeCopied = false;
  if (opts.copyRuntime) {
    const runtimeSource = path.resolve(opts.runtimeSource);
    const runtimeStat = await stat(runtimeSource).catch(() => null);
    if (!runtimeStat || !runtimeStat.isDirectory()) {
      throw new Error(`Runtime folder not found: ${runtimeSource}`);
    }
    await cp(runtimeSource, path.join(outDir, "runtime"), { recursive: true, force: true });
    runtimeCopied = true;
  }

  let buildOutput = null;
  if (opts.build && runtimeCopied) {
    const buildArgs = [
      path.join(REPO_ROOT, "scripts", "build_network.mjs"),
      path.join(outDir, `${network}.hocon`),
      "--manifest",
      path.join(outDir, "agent-manifest.json"),
    ];
    buildOutput = execFileSync(process.execPath, buildArgs, { cwd: REPO_ROOT, encoding: "utf8", stdio: "pipe" });
    execFileSync(process.execPath, [...buildArgs, "--check"], { cwd: REPO_ROOT, encoding: "utf8", stdio: "pipe" });
  }

  return {
    ok: true,
    outDir,
    network,
    frontMan,
    label: opts.label,
    origin: opts.origin,
    runtimeCopied,
    built: Boolean(buildOutput),
    files: written,
    nextSteps: [
      "Edit venue-specs.json with the real record, sources, and null corridor widths.",
      "Add this folder to additionalVenues in your deployment config.",
      "Run node scripts/apply_deployment.mjs --config <config> [--out-dir dist-prod --audit-no-loopback].",
    ],
  };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/"))) {
  try {
    const result = await scaffoldVenueAdapter(parseArgs(process.argv.slice(2)));
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(`Scaffold failed: ${error.message}`);
    process.exitCode = 1;
  }
}
