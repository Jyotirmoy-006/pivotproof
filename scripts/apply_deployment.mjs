/**
 * Apply one deployment configuration (default: deployment-config.json) across all five
 * PivotProof services: planner, supplier (orbus), venue (acc), externalSupplier (pelican),
 * and router.
 *
 * Updates:
 *  - planner/deployment-config.js (runtime client URLs & UI banners)
 *  - router discovery config copy (deployment-config.json at root)
 *  - agent-manifest.json on all 4 sites (llm_router.base_url, allowed_peers, descriptions)
 *  - planner/route_planner.hocon + publishers/pelican-crate-hub/pelican_crate_hub.hocon
 *  - Recompiles *.network.json, agent-mcp.json, .well-known/*, bridge/* via build_network.mjs
 *  - planner/links.json (default peer network bindings)
 *  - publishers/<site>/bridge/bridge-actions.js (static CALLERS allowlist)
 *  - publishers/pelican-crate-hub/crate-catalog.json (synthetic fixture source URLs)
 *  - publishers/<site>/index.html & publishers/pelican-crate-hub/site.js (badge/origin notices)
 *
 * Usage:
 *   node scripts/apply_deployment.mjs [--config path] [--out-dir dir] [--audit-no-loopback] [--check]
 */

import { execFileSync } from "node:child_process";
import { cp, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LOOPBACK_URL_RE = /\bhttps?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?|\b(?:127\.0\.0\.1|localhost|\[::1\]):\d{2,5}\b/gi;

function normOrigin(raw) {
  return new URL(String(raw)).origin;
}

function networkUrl(svc) {
  return `${normOrigin(svc.origin)}/${svc.network}`;
}

export async function auditNoLoopbackInBuild(targetRoot) {
  const rootsToScan = [
    path.join(targetRoot, "planner"),
    path.join(targetRoot, "publishers"),
    path.join(targetRoot, "router"),
    path.join(targetRoot, "deployment-config.json"),
  ];
  const findings = [];
  const exts = new Set([".html", ".js", ".mjs", ".json", ".hocon"]);

  async function walk(entry) {
    let st;
    try {
      st = await stat(entry);
    } catch {
      return;
    }
    if (st.isDirectory()) {
      const base = path.basename(entry);
      if (base === "runtime") return; // organizer unmodified runtime copy inspected separately if desired
      const children = await readdir(entry);
      for (const ch of children) {
        await walk(path.join(entry, ch));
      }
      return;
    }
    if (!exts.has(path.extname(entry).toLowerCase())) return;
    const text = await readFile(entry, "utf8");
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      // Skip doc/comments explaining CORS/loopback rules in scripts; inspect actual runtime values
      const matches = line.match(LOOPBACK_URL_RE);
      if (matches) {
        findings.push({
          file: path.relative(targetRoot, entry).replace(/\\/g, "/"),
          line: i + 1,
          matches,
          snippet: line.trim().slice(0, 180),
        });
      }
    }
  }

  for (const r of rootsToScan) {
    await walk(r);
  }
  return findings;
}

export async function copyServiceTree(srcRoot, outRoot) {
  await mkdir(outRoot, { recursive: true });
  for (const rel of [
    "planner",
    "publishers/orbus-case-adapter",
    "publishers/acc-venue-adapter",
    "publishers/pelican-crate-hub",
    "router",
    "templates",
    "scripts/build_network.mjs",
    "scripts/serve_site.mjs",
    "scripts/start_all.mjs",
    "scripts/apply_deployment.mjs",
    "deployment-config.json",
  ]) {
    const src = path.join(srcRoot, rel);
    const dst = path.join(outRoot, rel);
    await mkdir(path.dirname(dst), { recursive: true });
    await cp(src, dst, { recursive: true, force: true });
  }
}

export async function applyDeployment({
  configPath = path.join(REPO_ROOT, "deployment-config.json"),
  outDir = null,
  check = true,
  verifyNoLoopback = false,
} = {}) {
  const cfgRaw = await readFile(configPath, "utf8");
  const cfg = JSON.parse(cfgRaw);
  const { planner, supplier, venue, externalSupplier, router } = cfg.services || {};
  if (!planner || !supplier || !venue || !externalSupplier || !router) {
    throw new Error("Deployment config must define services: planner, supplier, venue, externalSupplier, router.");
  }

  const additionalVenues = (Array.isArray(cfg.additionalVenues) ? cfg.additionalVenues : []).map((entry, i) => {
    if (!entry || !entry.origin || !entry.network) {
      throw new Error(`additionalVenues[${i}] must define "origin" and "network".`);
    }
    const origin = normOrigin(entry.origin);
    return {
      network: entry.network,
      frontMan: entry.frontMan || `${entry.network}_specialist`,
      label: entry.label || `${entry.network} (Team-Operated Venue Adapter)`,
      origin,
      url: `${origin}/${entry.network}`,
      folder: entry.folder || null,
    };
  });

  const targetRoot = outDir ? path.resolve(outDir) : REPO_ROOT;
  if (outDir) {
    await copyServiceTree(REPO_ROOT, targetRoot);
  }

  for (const v of additionalVenues) {
    if (!v.folder) continue;
    const sourceFolder = path.isAbsolute(v.folder) ? v.folder : path.resolve(REPO_ROOT, v.folder);
    const sourceStat = await stat(sourceFolder).catch(() => null);
    if (!sourceStat || !sourceStat.isDirectory()) {
      throw new Error(`additionalVenues folder not found: ${sourceFolder}`);
    }
    if (outDir) {
      const relative = path.relative(REPO_ROOT, sourceFolder);
      const insideRepo = relative && !relative.startsWith("..") && !path.isAbsolute(relative);
      v.targetDir = insideRepo
        ? path.join(targetRoot, relative)
        : path.join(targetRoot, "publishers", path.basename(sourceFolder));
      const targetStat = await stat(v.targetDir).catch(() => null);
      if (!insideRepo || !targetStat) {
        await cp(sourceFolder, v.targetDir, { recursive: true, force: true });
      }
    } else {
      v.targetDir = sourceFolder;
    }
  }

  const plannerOrigin = normOrigin(planner.origin);
  const supplierOrigin = normOrigin(supplier.origin);
  const supplierNetUrl = networkUrl(supplier);
  const venueOrigin = normOrigin(venue.origin);
  const venueNetUrl = networkUrl(venue);
  const extOrigin = normOrigin(externalSupplier.origin);
  const extNetUrl = networkUrl(externalSupplier);
  const routerOrigin = normOrigin(router.origin);
  const v1Path = router.v1Path || "/v1";
  const routerBaseUrl = `${routerOrigin}${v1Path}`;
  const routerHost = new URL(routerOrigin).host;
  const routerModel = router.model || "pivotproof/deterministic-route-router-v1";

  // 1. Write resolved deployment-config.json into targetRoot & planner/deployment-config.js
  await writeFile(path.join(targetRoot, "deployment-config.json"), JSON.stringify(cfg, null, 2) + "\n", "utf8");
  const clientConfigJs = [
    "// Auto-generated from deployment-config.json by scripts/apply_deployment.mjs.",
    "// Do not edit manually; update deployment-config.json and re-run apply_deployment.mjs.",
    "export const DEPLOYMENT_CONFIG = Object.freeze({",
    `  profile: ${JSON.stringify(cfg.profile || "local-dev")},`,
    `  plannerOrigin: ${JSON.stringify(plannerOrigin)},`,
    `  supplierOrigin: ${JSON.stringify(supplierOrigin)},`,
    `  supplierNetworkUrl: ${JSON.stringify(supplierNetUrl)},`,
    `  venueOrigin: ${JSON.stringify(venueOrigin)},`,
    `  venueNetworkUrl: ${JSON.stringify(venueNetUrl)},`,
    `  externalSupplierOrigin: ${JSON.stringify(extOrigin)},`,
    `  externalSupplierNetworkUrl: ${JSON.stringify(extNetUrl)},`,
    `  routerOrigin: ${JSON.stringify(routerOrigin)},`,
    `  routerBaseUrl: ${JSON.stringify(routerBaseUrl)},`,
    `  routerHost: ${JSON.stringify(routerHost)},`,
    `  routerModel: ${JSON.stringify(routerModel)},`,
    `  additionalVenues: ${JSON.stringify(
      additionalVenues.map((v) => ({ network: v.network, frontMan: v.frontMan, label: v.label, url: v.url })),
      null,
      2
    ).replace(/\n/g, "\n  ")},`,
    "});",
    "",
  ].join("\n");
  await writeFile(path.join(targetRoot, "planner", "deployment-config.js"), clientConfigJs, "utf8");

  // 2. Update agent-manifest.json files across all 4 static sites
  const plannerManifestPath = path.join(targetRoot, "planner", "agent-manifest.json");
  const plannerManifest = JSON.parse(await readFile(plannerManifestPath, "utf8"));
  plannerManifest.llm_router.base_url = routerBaseUrl;
  plannerManifest.allowed_peers = [supplierOrigin, venueOrigin, ...additionalVenues.map((v) => v.origin)];
  await writeFile(plannerManifestPath, JSON.stringify(plannerManifest, null, 2) + "\n", "utf8");

  const orbusDir = path.join(targetRoot, "publishers", "orbus-case-adapter");
  const accDir = path.join(targetRoot, "publishers", "acc-venue-adapter");
  const pelicanDir = path.join(targetRoot, "publishers", "pelican-crate-hub");

  for (const dir of [orbusDir, accDir, pelicanDir]) {
    const mp = path.join(dir, "agent-manifest.json");
    const m = JSON.parse(await readFile(mp, "utf8"));
    m.llm_router.base_url = routerBaseUrl;
    if (dir === pelicanDir && m.networks?.[0]) {
      const extHost = new URL(extOrigin).host;
      m.networks[0].description =
        `Team-operated external 3rd case publisher on ${extHost} implementing pivotproof-case-supplier/v1 with fictional synthetic fixtures and official Pelican 0550 specs.`;
    }
    await writeFile(mp, JSON.stringify(m, null, 2) + "\n", "utf8");
  }

  // 3. Update planner/links.json default peer bindings
  const linksPath = path.join(targetRoot, "planner", "links.json");
  const linksDoc = {
    version: 1,
    networks: {
      [planner.network || "route_planner"]: {
        [supplier.network || "orbus_case_adapter"]: supplierNetUrl,
        [venue.network || "acc_venue_adapter"]: venueNetUrl,
        ...Object.fromEntries(additionalVenues.map((v) => [v.network, v.url])),
      },
    },
  };
  await writeFile(linksPath, JSON.stringify(linksDoc, null, 2) + "\n", "utf8");

  // 4. Update HOCON files (link_labels, partner URLs, pelican description) & recompile
  const plannerHoconPath = path.join(targetRoot, "planner", "route_planner.hocon");
  let plannerHocon = await readFile(plannerHoconPath, "utf8");
  const linkLabels = {
    [supplierNetUrl]: "Orbus OCF Case Adapter (Team-Operated)",
    [venueNetUrl]: "Albany Capital Center Venue Adapter (Historical 2023 — Team-Operated)",
    ...Object.fromEntries(additionalVenues.map((v) => [v.url, v.label])),
  };
  plannerHocon = plannerHocon.replace(
    /"link_labels"\s*:\s*\{[\s\S]*?\n\s*\}/,
    `"link_labels": ${JSON.stringify(linkLabels, null, 4).replace(/\n/g, "\n    ")}`
  );
  const plannerManifestForTools = JSON.parse(await readFile(plannerManifestPath, "utf8"));
  const plannerTools = [
    ...(plannerManifestForTools.actions?.agentTools || []).map((name) => `website_${name}`),
    supplierNetUrl,
    venueNetUrl,
    ...additionalVenues.map((v) => v.url),
    "external_case_supplier",
  ];
  plannerHocon = plannerHocon.replace(
    /"website_get_route_state",[\s\S]*?(\n\s*\]\s*\n\s*\})/,
    (_match, close) => `${plannerTools.map((t) => JSON.stringify(t)).join(",\n                ")}${close}`
  );
  await writeFile(plannerHoconPath, plannerHocon, "utf8");

  const pelicanHoconPath = path.join(pelicanDir, "pelican_crate_hub.hocon");
  let pelicanHocon = await readFile(pelicanHoconPath, "utf8");
  pelicanHocon = pelicanHocon.replace(
    /"description"\s*:\s*"Team-operated external 3rd case publisher on [^"]* implementing pivotproof-case-supplier\/v1[^"]*"/,
    `"description": "Team-operated external 3rd case publisher on ${new URL(extOrigin).host} implementing pivotproof-case-supplier/v1 with fictional synthetic fixtures and official Pelican 0550 specs."`
  );
  await writeFile(pelicanHoconPath, pelicanHocon, "utf8");

  // 5. Update bridge CALLERS on all 3 publishers and any additional venue adapters
  for (const dir of [orbusDir, accDir, pelicanDir]) {
    const bp = path.join(dir, "bridge", "bridge-actions.js");
    let bt = await readFile(bp, "utf8");
    bt = bt.replace(/static CALLERS\s*=\s*\[[^\]]*\];/, `static CALLERS = [${JSON.stringify(plannerOrigin)}];`);
    await writeFile(bp, bt, "utf8");
  }
  for (const v of additionalVenues) {
    if (!v.targetDir) continue;
    const mp = path.join(v.targetDir, "agent-manifest.json");
    const manifestStat = await stat(mp).catch(() => null);
    if (manifestStat) {
      const m = JSON.parse(await readFile(mp, "utf8"));
      m.llm_router = { ...(m.llm_router || {}), base_url: routerBaseUrl };
      await writeFile(mp, JSON.stringify(m, null, 2) + "\n", "utf8");
    }
    const bp = path.join(v.targetDir, "bridge", "bridge-actions.js");
    const bridgeStat = await stat(bp).catch(() => null);
    if (bridgeStat) {
      let bt = await readFile(bp, "utf8");
      bt = bt.replace(/static CALLERS\s*=\s*\[[^\]]*\];/, `static CALLERS = [${JSON.stringify(plannerOrigin)}];`);
      await writeFile(bp, bt, "utf8");
    }
    const idxPath = path.join(v.targetDir, "index.html");
    const idxStat = await stat(idxPath).catch(() => null);
    if (idxStat) {
      let html = await readFile(idxPath, "utf8");
      html = html.replace(
        /<div class="badge">TEAM-OPERATED VENUE ADAPTER[^<]*<\/div>/,
        `<div class="badge">TEAM-OPERATED VENUE ADAPTER · ${new URL(v.origin).host}</div>`
      );
      await writeFile(idxPath, html, "utf8");
    }
    const specsPath = path.join(v.targetDir, "venue-specs.json");
    const specsStat = await stat(specsPath).catch(() => null);
    if (specsStat) {
      const specs = JSON.parse(await readFile(specsPath, "utf8"));
      if (specs.recordType === "synthetic-template-example" && Array.isArray(specs.sources)) {
        for (const src of specs.sources) {
          if (typeof src.url === "string" && src.url.endsWith("/venue-specs.json")) {
            src.url = `${v.origin}/venue-specs.json`;
          }
        }
        await writeFile(specsPath, JSON.stringify(specs, null, 2) + "\n", "utf8");
      }
    }
  }

  // 6. Update publisher HTML/JS origin & port banners + synthetic catalog URLs
  const orbusIdxPath = path.join(orbusDir, "index.html");
  let orbusHtml = await readFile(orbusIdxPath, "utf8");
  orbusHtml = orbusHtml.replace(
    /<div class="badge">TEAM-OPERATED ADAPTER[^<]*<\/div>/,
    `<div class="badge">TEAM-OPERATED ADAPTER · ${new URL(supplierOrigin).host}</div>`
  );
  await writeFile(orbusIdxPath, orbusHtml, "utf8");

  const accIdxPath = path.join(accDir, "index.html");
  let accHtml = await readFile(accIdxPath, "utf8");
  accHtml = accHtml.replace(
    /<div class="badge">TEAM-OPERATED HISTORICAL ADAPTER[^<]*<\/div>/,
    `<div class="badge">TEAM-OPERATED HISTORICAL ADAPTER · ${new URL(venueOrigin).host}</div>`
  );
  await writeFile(accIdxPath, accHtml, "utf8");

  const pelIdxPath = path.join(pelicanDir, "index.html");
  let pelHtml = await readFile(pelIdxPath, "utf8");
  pelHtml = pelHtml
    .replace(
      /<div class="badge">UNFAMILIAR 3RD PUBLISHER[^<]*<\/div>/,
      `<div class="badge">UNFAMILIAR 3RD PUBLISHER · ${new URL(extOrigin).host} · CONTRACT pivotproof-case-supplier/v1</div>`
    )
    .replace(
      /Team-operated external 3rd publisher on a fresh origin \(<code>[^<]*<\/code>\)/,
      `Team-operated external 3rd publisher on a fresh origin (<code>${extNetUrl}</code>)`
    );
  await writeFile(pelIdxPath, pelHtml, "utf8");

  const pelSitePath = path.join(pelicanDir, "site.js");
  let pelSite = await readFile(pelSitePath, "utf8");
  pelSite = pelSite.replace(
    /"I am the External Freight Crate Hub \(team-operated 3rd publisher on [^)]*\) implementing/,
    `"I am the External Freight Crate Hub (team-operated 3rd publisher on ${new URL(extOrigin).host}) implementing`
  );
  await writeFile(pelSitePath, pelSite, "utf8");

  const pelCatPath = path.join(pelicanDir, "crate-catalog.json");
  const pelCat = JSON.parse(await readFile(pelCatPath, "utf8"));
  for (const c of pelCat.cases || []) {
    if (!c.isRealRecord && Array.isArray(c.sourceUrls)) {
      c.sourceUrls = [`${extOrigin}/crate-catalog.json`];
    }
  }
  await writeFile(pelCatPath, JSON.stringify(pelCat, null, 2) + "\n", "utf8");

  // 7. Recompile all 4 networks via build_network.mjs
  const buildScript = path.join(targetRoot, "scripts", "build_network.mjs");
  const sites = [
    [path.join(targetRoot, "planner"), "route_planner.hocon"],
    [orbusDir, "orbus_case_adapter.hocon"],
    [accDir, "acc_venue_adapter.hocon"],
    [pelicanDir, "pelican_crate_hub.hocon"],
    ...additionalVenues
      .filter((v) => v.targetDir)
      .map((v) => [v.targetDir, `${v.network}.hocon`]),
  ];
  for (const [siteDir, hoconName] of sites) {
    const hoconFile = path.join(siteDir, hoconName);
    const manifestFile = path.join(siteDir, "agent-manifest.json");
    execFileSync(process.execPath, [buildScript, hoconFile, "--manifest", manifestFile], {
      cwd: targetRoot,
      stdio: "pipe",
    });
    if (check) {
      execFileSync(process.execPath, [buildScript, hoconFile, "--manifest", manifestFile, "--check"], {
        cwd: targetRoot,
        stdio: "pipe",
      });
    }
  }

  let loopbackFindings = [];
  if (verifyNoLoopback) {
    loopbackFindings = await auditNoLoopbackInBuild(targetRoot);
    if (loopbackFindings.length > 0) {
      const sample = loopbackFindings.map((f) => `${f.file}:${f.line} [${f.matches.join(", ")}]`).join("; ");
      throw new Error(`Accidental loopback references found in production build: ${sample}`);
    }
  }

  return {
    ok: true,
    profile: cfg.profile,
    targetRoot,
    origins: {
      planner: plannerOrigin,
      supplier: supplierNetUrl,
      venue: venueNetUrl,
      externalSupplier: extNetUrl,
      router: routerBaseUrl,
      additionalVenues: additionalVenues.map((v) => ({ network: v.network, url: v.url })),
    },
    loopbackFindings,
  };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/"))) {
  const argv = process.argv.slice(2);
  const argVal = (flag) => {
    const idx = argv.indexOf(flag);
    return idx >= 0 ? argv[idx + 1] : null;
  };
  const cfgPath = argVal("--config") ? path.resolve(argVal("--config")) : path.join(REPO_ROOT, "deployment-config.json");
  const outDir = argVal("--out-dir") ? path.resolve(argVal("--out-dir")) : null;
  const verifyNoLoopback = argv.includes("--audit-no-loopback");
  const check = !argv.includes("--no-check");

  const res = await applyDeployment({ configPath: cfgPath, outDir, check, verifyNoLoopback });
  console.log(JSON.stringify(res, null, 2));
}
