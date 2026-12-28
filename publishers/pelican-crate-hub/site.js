export class AssistantMount {
  static GREETING =
    "I am the External Freight Crate Hub (team-operated 3rd publisher on localhost:8084) implementing pivotproof-case-supplier/v1 with synthetic fixtures and official Pelican 0550 specs.";

  static async start() {
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    try {
      const { boot } = await import("./runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      AssistantMount.engine = booted.engine;
      if (status) status.textContent = "External Freight Crate Hub network connected.";
      const first = document.querySelector("#ns-msgs .ns-msg.bot");
      if (first) first.textContent = AssistantMount.GREETING;
      return booted.engine;
    } catch (error) {
      if (status) status.textContent = "Assistant failed to boot; catalog table above remains available.";
      console.error("Pelican hub startup failed", error);
      return null;
    }
  }
}

if (typeof document !== "undefined" && document.querySelector("#agent-app")) {
  AssistantMount.start();
}
