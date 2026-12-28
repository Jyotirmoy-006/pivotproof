export class AssistantMount {
  static GREETING =
    "This is a team-operated demo adapter referencing official public Orbus OCF freight-case specs. Ask me for Orbus OCF, OCF2, or OCFM exterior dimensions and source URLs.";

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
      if (status) {
        status.textContent = "Team-operated Orbus Case Adapter network connected.";
      }
      const first = document.querySelector("#ns-msgs .ns-msg.bot");
      if (first) first.textContent = AssistantMount.GREETING;
      return booted.engine;
    } catch (error) {
      if (status) status.textContent = "Assistant failed to boot; published table above remains available.";
      console.error("Orbus adapter startup failed", error);
      return null;
    }
  }
}

if (typeof document !== "undefined" && document.querySelector("#agent-app")) {
  AssistantMount.start();
}
