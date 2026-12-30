/**
 * Two-pass deployment script for all 5 PivotProof services on free Vercel Hobby tier.
 *
 * Pass 1: Creates/deploys 5 projects (router + 4 static sites) in isolated temp staging
 *         folders to lock down exact production *.vercel.app URLs.
 * Pass 2: Generates deployment-config.vercel.json with the 5 real HTTPS origins, runs
 *         apply_deployment.mjs --audit-no-loopback to cross-link manifests, HOCON/network
 *         JSONs, links.json, bridge CALLERS, client deployment-config.js, and catalogs,
 *         and redeploys --prod --yes cleanly with zero loopback references.
 *
 * Usage:
 *   node scripts/deploy_vercel.mjs [--scope k-nothing] [--out-config deployment-config.vercel.json]
 */

import { execFileSync, execSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { applyDeployment } from "./apply_deployment.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const scopeIdx = process.argv.indexOf("--scope");
const SCOPE = scopeIdx >= 0 ? process.argv[scopeIdx + 1] : "k-nothing";
const outCfgIdx = process.argv.indexOf("--out-config");
const OUT_CFG_PATH = path.resolve(
  ROOT,
  outCfgIdx >= 0 ? process.argv[outCfgIdx + 1] : "deployment-config.vercel.json"
);

function vercelProjectNameForVenue(entry) {
  const shortName = String(entry.network || "venue").split("_")[0];
  return `pivotproof-${shortName}`.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
}

async function readExistingAdditionalVenues() {
  try {
    const existing = JSON.parse(await readFile(OUT_CFG_PATH, "utf8"));
    return Array.isArray(existing.additionalVenues) ? existing.additionalVenues : [];
  } catch {
    return [];
  }
}

const STATIC_VERCEL_JSON = JSON.stringify(
  {
    version: 2,
    headers: [
      {
        source: "/runtime/sandbox-worker.js",
        headers: [
          {
            key: "Content-Security-Policy",
            value: "default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'",
          },
          { key: "Cache-Control", value: "no-store" },
        ],
      },
      {
        source: "/(.*)",
        headers: [
          { key: "Access-Control-Allow-Origin", value: "*" },
          { key: "Access-Control-Allow-Methods", value: "GET, HEAD, OPTIONS" },
          { key: "Cache-Control", value: "no-store" },
        ],
      },
    ],
  },
  null,
  2
);

const ROUTER_VERCEL_JSON = JSON.stringify(
  {
    version: 2,
    rewrites: [
      { source: "/v1/(.*)", destination: "/api/index" },
      { source: "/v1", destination: "/api/index" },
      { source: "/", destination: "/api/index" },
    ],
  },
  null,
  2
);

function runVercel(args, cwd) {
  const cmd = process.platform === "win32" ? "vercel.ps1" : "vercel";
  if (process.platform === "win32") {
    const escaped = args.map((a) => `'${String(a).replace(/'/g, "''")}'`).join(" ");
    return execSync(`powershell -NoProfile -ExecutionPolicy Bypass -Command "vercel ${escaped}"`, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  }
  return execFileSync(cmd, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

async function resolveProjectProdOrigin(projectName, stageDir) {
  // Prefer `vercel inspect <deployUrl>` or project production alias from deploy output
  const out = runVercel(["deploy", "--prod", "--yes", "--scope", SCOPE], stageDir);
  const urls = out.match(/https:\/\/[a-z0-9.-]+\.vercel\.app/gi) || [];
  // Last non-inspect vercel.app URL, or query `vercel project ls` / `vercel ls <projectName>`
  let prodOrigin = urls.find((u) => !u.includes("-k-nothing") && !u.includes("-jyotirmoy")) || urls[urls.length - 1];
  try {
    const inspectOut = runVercel(["inspect", prodOrigin || projectName, "--scope", SCOPE], stageDir);
    const aliases = inspectOut.match(/https:\/\/[a-z0-9.-]+\.vercel\.app/gi) || [];
    const cleanAlias = aliases.find((a) => a.startsWith(`https://${projectName}`));
    if (cleanAlias) prodOrigin = cleanAlias;
  } catch {}
  if (!prodOrigin) {
    throw new Error(`Could not parse production URL for ${projectName}. Output:\n${out}`);
  }
  return new URL(prodOrigin).origin;
}

async function prepareRouterFolder(srcRoot, destDir) {
  await mkdir(path.join(destDir, "api"), { recursive: true });
  await mkdir(path.join(destDir, "router"), { recursive: true });
  await cp(path.join(srcRoot, "router", "local-router.mjs"), path.join(destDir, "router", "local-router.mjs"));
  await cp(path.join(srcRoot, "deployment-config.json"), path.join(destDir, "deployment-config.json"));
  await writeFile(
    path.join(destDir, "package.json"),
    JSON.stringify({ name: "pivotproof-router", private: true, type: "module" }, null, 2) + "\n",
    "utf8"
  );
  await writeFile(path.join(destDir, "vercel.json"), ROUTER_VERCEL_JSON + "\n", "utf8");
  await writeFile(
    path.join(destDir, "api", "index.js"),
    [
      'import path from "node:path";',
      'import { fileURLToPath } from "node:url";',
      'import { createRouterHandler } from "../router/local-router.mjs";',
      "",
      'const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");',
      'const { handler } = createRouterHandler({ configPath: path.join(root, "deployment-config.json") });',
      "",
      "export default async function (req, res) {",
      "  return handler(req, res);",
      "}",
      "",
    ].join("\n"),
    "utf8"
  );
}

async function deployProject(projectName, sourceDir, isRouter = false, srcRootForRouter = ROOT) {
  const stageDir = await mkdtemp(path.join(os.tmpdir(), `vp-${projectName}-`));
  try {
    if (isRouter) {
      await prepareRouterFolder(srcRootForRouter, stageDir);
    } else {
      await cp(sourceDir, stageDir, { recursive: true, force: true });
      await writeFile(path.join(stageDir, "vercel.json"), STATIC_VERCEL_JSON + "\n", "utf8");
    }
    try {
      runVercel(["link", "--yes", "--project", projectName, "--scope", SCOPE], stageDir);
    } catch {
      // If project doesn't exist yet on Vercel Hobby, `vercel deploy --prod --yes` creates it with `--name`
    }
    const deployOut = runVercel(
      ["deploy", "--prod", "--yes", "--name", projectName, "--scope", SCOPE],
      stageDir
    );
    const matches = deployOut.match(/https:\/\/[a-z0-9.-]+\.vercel\.app/gi) || [];
    let prodUrl = null;
    // Check `vercel inspect` on the deployed URL to read canonical production alias
    const deployedUrl = matches[matches.length - 1];
    if (deployedUrl) {
      try {
        const inspectOut = runVercel(["inspect", deployedUrl, "--scope", SCOPE], stageDir);
        const aliases = inspectOut.match(/https:\/\/[a-z0-9.-]+\.vercel\.app/gi) || [];
        // Shortest alias matching projectName is the production domain (`https://pivotproof-planner.vercel.app`)
        aliases.sort((a, b) => a.length - b.length);
        prodUrl = aliases.find((u) => u.includes(projectName)) || deployedUrl;
      } catch {
        prodUrl = deployedUrl;
      }
    }
    if (!prodUrl) {
      throw new Error(`No *.vercel.app URL returned for ${projectName}:\n${deployOut}`);
    }
    return new URL(prodUrl).origin;
  } finally {
    await rm(stageDir, { recursive: true, force: true });
  }
}

async function main() {
  const configuredAdditionalVenues = await readExistingAdditionalVenues();
  console.log("=== PASS 1: Provision/deploy PivotProof Vercel Hobby projects to lock exact HTTPS origins ===");
  const routerOrigin = await deployProject("pivotproof-router", null, true, ROOT);
  const orbusOrigin = await deployProject("pivotproof-orbus", path.join(ROOT, "publishers", "orbus-case-adapter"));
  const accOrigin = await deployProject("pivotproof-acc", path.join(ROOT, "publishers", "acc-venue-adapter"));
  const pelicanOrigin = await deployProject("pivotproof-pelican", path.join(ROOT, "publishers", "pelican-crate-hub"));
  const additionalVenueEntries = [];
  for (const venue of configuredAdditionalVenues) {
    if (!venue.folder) continue;
    const projectName = vercelProjectNameForVenue(venue);
    const origin = await deployProject(projectName, path.resolve(ROOT, venue.folder));
    additionalVenueEntries.push({
      network: venue.network,
      origin,
      frontMan: venue.frontMan || `${venue.network}_specialist`,
      label: venue.label,
      folder: venue.folder,
    });
  }
  const plannerOrigin = await deployProject("pivotproof-planner", path.join(ROOT, "planner"));

  const vercelCfg = {
    profile: "vercel-production",
    description: "Live Vercel Hobby HTTPS origins for PivotProof services and registered venue adapters.",
    cors: {
      publicArtifactsOrigin: "*",
      routerAllowOrigin: "*",
    },
    services: {
      planner: {
        origin: plannerOrigin,
        host: new URL(plannerOrigin).hostname,
        port: 443,
        openAs: new URL(plannerOrigin).hostname,
        network: "route_planner",
        frontMan: "route_planner_assistant",
      },
      supplier: {
        origin: orbusOrigin,
        host: new URL(orbusOrigin).hostname,
        port: 443,
        openAs: new URL(orbusOrigin).hostname,
        network: "orbus_case_adapter",
        frontMan: "orbus_case_specialist",
      },
      venue: {
        origin: accOrigin,
        host: new URL(accOrigin).hostname,
        port: 443,
        openAs: new URL(accOrigin).hostname,
        network: "acc_venue_adapter",
        frontMan: "acc_venue_specialist",
      },
      externalSupplier: {
        origin: pelicanOrigin,
        host: new URL(pelicanOrigin).hostname,
        port: 443,
        openAs: new URL(pelicanOrigin).hostname,
        network: "pelican_crate_hub",
        frontMan: "pelican_crate_advisor",
      },
      router: {
        origin: routerOrigin,
        host: new URL(routerOrigin).hostname,
        port: 443,
        v1Path: "/v1",
        model: "pivotproof/deterministic-route-router-v1",
      },
    },
    ...(additionalVenueEntries.length ? { additionalVenues: additionalVenueEntries } : {}),
  };

  await writeFile(OUT_CFG_PATH, JSON.stringify(vercelCfg, null, 2) + "\n", "utf8");
  console.log("Wrote live Vercel deployment config:", OUT_CFG_PATH);

  const builtRoot = await mkdtemp(path.join(os.tmpdir(), "pivotproof-vercel-dist-"));
  try {
    console.log("=== BUILDING CROSS-LINKED ZERO-LOOPBACK HTTPS BUNDLE ===");
    const buildRes = await applyDeployment({
      configPath: OUT_CFG_PATH,
      outDir: builtRoot,
      check: true,
      verifyNoLoopback: true,
    });
    console.log("Audit result:", JSON.stringify({ ok: buildRes.ok, loopbackFindings: buildRes.loopbackFindings }));

    console.log("=== PASS 2: Redeploy cross-linked zero-loopback HTTPS bundles ===");
    const additionalOrigins = {};
    for (const venue of additionalVenueEntries) {
      const projectName = vercelProjectNameForVenue(venue);
      additionalOrigins[venue.network] = await deployProject(projectName, path.resolve(builtRoot, venue.folder));
    }
    const finalOrigins = {
      router: await deployProject("pivotproof-router", null, true, builtRoot),
      orbus: await deployProject("pivotproof-orbus", path.join(builtRoot, "publishers", "orbus-case-adapter")),
      acc: await deployProject("pivotproof-acc", path.join(builtRoot, "publishers", "acc-venue-adapter")),
      pelican: await deployProject("pivotproof-pelican", path.join(builtRoot, "publishers", "pelican-crate-hub")),
      ...additionalOrigins,
      planner: await deployProject("pivotproof-planner", path.join(builtRoot, "planner")),
    };
    console.log("FINAL_VERCEL_ORIGINS=" + JSON.stringify(finalOrigins, null, 2));
  } finally {
    await rm(builtRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("DEPLOY FAILED:", err);
  process.exit(1);
});
