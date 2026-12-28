export class AssistantMount {
  static GREETING =
    "This is a team-operated historical demo adapter referencing the Lucky Leaf Expo 2023 Exhibitor Manual at Albany Capital Center. Ask me for documented freight elevator/doorway dimensions and which corridor measurements are missing.";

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
        status.textContent = "Team-operated Historical Venue Adapter network connected.";
      }
      const first = document.querySelector("#ns-msgs .ns-msg.bot");
      if (first) first.textContent = AssistantMount.GREETING;
      return booted.engine;
    } catch (error) {
      if (status) status.textContent = "Assistant failed to boot; published table above remains available.";
      console.error("Venue adapter startup failed", error);
      return null;
    }
  }
}

if (typeof document !== "undefined" && document.querySelector("#agent-app")) {
  AssistantMount.start();
}
