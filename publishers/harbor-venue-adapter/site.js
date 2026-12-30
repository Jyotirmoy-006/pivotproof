export class AssistantMount {
  static GREETING =
    "This is a team-operated venue adapter for Harbor Expo Center (Synthetic Example) (synthetic-template-example). Ask me for documented doorway dimensions, corridor widths W1/W2, which measurements are missing, and the endpoints to measure.";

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
        status.textContent = "Team-operated venue adapter network connected.";
      }
      const first = document.querySelector("#ns-msgs .ns-msg.bot");
      if (first) first.textContent = AssistantMount.GREETING;
      return booted.engine;
    } catch (error) {
      if (status) status.textContent = "Assistant failed to boot; the published record above remains available.";
      console.error("Venue adapter startup failed", error);
      return null;
    }
  }
}

if (typeof document !== "undefined" && document.querySelector("#agent-app")) {
  AssistantMount.start();
}
