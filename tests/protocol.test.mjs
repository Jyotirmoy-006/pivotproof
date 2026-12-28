import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { ActionRegistry } from "../planner/runtime/actions.js";
import { AgentNetwork, validateNetwork } from "../planner/runtime/kernel.js";
import { buildToolTable } from "../planner/runtime/runner.js";
import { TraceBus } from "../planner/runtime/trace.js";

const PLANNER_DIR = new URL("../planner/", import.meta.url);
const ORBUS_DIR = new URL("../publishers/orbus-case-adapter/", import.meta.url);
const ACC_DIR = new URL("../publishers/acc-venue-adapter/", import.meta.url);

async function loadNetworkBundle(dir, name) {
  const config = JSON.parse(await readFile(new URL(`${name}.network.json`, dir), "utf8"));
  const manifest = JSON.parse(await readFile(new URL("agent-manifest.json", dir), "utf8"));
  const network = new AgentNetwork(config, name);
  return { config, manifest, network };
}

test("All three Cognizant networks validate cleanly with expected manifests and policies", async () => {
  for (const [dir, name, expectedPolicy] of [
    [PLANNER_DIR, "route_planner", "open"],
    [ORBUS_DIR, "orbus_case_adapter", "closed"],
    [ACC_DIR, "acc_venue_adapter", "closed"],
  ]) {
    const { manifest, network } = await loadNetworkBundle(dir, name);
    const v = validateNetwork(network);
    assert.deepEqual(v.errors, [], `${name} validation errors: ${v.errors.join("; ")}`);
    assert.equal(manifest.deployment.mode, "static");
    assert.equal(manifest.peer_policy.mode, expectedPolicy);
    assert.equal(manifest.llm_router.publisher_funded, true);
    assert.ok(manifest.llm_router.byok_router);
  }

  const plannerManifest = JSON.parse(await readFile(new URL("agent-manifest.json", PLANNER_DIR), "utf8"));
  assert.deepEqual(plannerManifest.allowed_peers, ["http://localhost:8081", "http://[::1]:8083"]);
});

test("Planner site-actions expose local tools and mark reset_route_state irreversible", async () => {
  const { registerActions } = await import("../planner/site-actions.js");
  const { manifest, network } = await loadNetworkBundle(PLANNER_DIR, "route_planner");
  const scope = { base: "http://127.0.0.1:8080", network: "route_planner" };
  const registry = new ActionRegistry();
  await registerActions({ register: registry.register.bind(registry, scope) });

  const catalog = registry.catalog(scope);
  const byName = new Map(catalog.map((a) => [a.name, a]));
  assert.equal(byName.get("get_route_state").effect, "read");
  assert.equal(byName.get("apply_peer_facts").effect, "write");
  assert.equal(byName.get("update_measurement").effect, "write");
  assert.equal(byName.get("reset_route_state").effect, "irreversible");

  const ctx = {
    network,
    manifest,
    actions: registry,
    baseOrigin: "http://127.0.0.1:8080",
    displayOrigin: "127.0.0.1:8080",
    trace: new TraceBus(),
    isTop: true,
    frontMan: network.findFrontMan(),
    confirmWebsiteActions: async () => false,
  };
  const spec = network.getAgentSpec(network.findFrontMan());
  const table = await buildToolTable(ctx, spec, [], null);
  assert.ok(table.toolByName.has("website_get_route_state"));
  assert.ok(table.toolByName.has("orbus_case_adapter"));
  assert.ok(table.toolByName.has("acc_venue_adapter"));
});

test("Both publisher bridges share read actions for planner origin and return live JSON specs", async () => {
  const { registerActions: regOrbus } = await import("../publishers/orbus-case-adapter/bridge/bridge-actions.js");
  const { registerActions: regAcc } = await import("../publishers/acc-venue-adapter/bridge/bridge-actions.js");

  const reg1 = new ActionRegistry();
  const s1 = { base: "http://localhost:8081", network: "orbus_case_adapter" };
  await regOrbus({ register: reg1.register.bind(reg1, s1) });
  const cat1 = reg1.catalog(s1);
  assert.equal(cat1.length, 1);
  assert.equal(cat1[0].availability, "bridge");
  assert.deepEqual(reg1.entries.get(cat1[0].ref).callerOrigins, ["http://127.0.0.1:8080"]);
  const r1 = await reg1.execute(
    reg1.prepare({ kind: "action", action: cat1[0].ref, arguments: {} }),
    Boolean,
    "test-orbus-bridge"
  );
  assert.match(r1[0].result.adapterNotice, /team-operated/i);
  assert.equal(r1[0].result.cases[0].lengthIn, 51);

  const reg2 = new ActionRegistry();
  const s2 = { base: "http://[::1]:8083", network: "acc_venue_adapter" };
  await regAcc({ register: reg2.register.bind(reg2, s2) });
  const cat2 = reg2.catalog(s2);
  assert.equal(cat2.length, 1);
  assert.equal(cat2[0].availability, "bridge");
  assert.deepEqual(reg2.entries.get(cat2[0].ref).callerOrigins, ["http://127.0.0.1:8080"]);
  const r2 = await reg2.execute(
    reg2.prepare({ kind: "action", action: cat2[0].ref, arguments: {} }),
    Boolean,
    "test-acc-bridge"
  );
  assert.equal(r2[0].result.historical, true);
  assert.equal(r2[0].result.venue.doorway.widthIn, 114);
  assert.equal(r2[0].result.venue.doorway.heightIn, 92);
  assert.equal(r2[0].result.venue.corridor.approachWidthIn, null);
});
