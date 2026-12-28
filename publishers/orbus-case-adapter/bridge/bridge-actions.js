import { CasePublisherApp } from "../script.js";

class CaseBridgeActions {
  // Exact origin of the Route Planner caller (plus "*" not needed since caller origin is known)
  static CALLERS = ["http://127.0.0.1:8080"];

  static registerActions(actions) {
    actions.register({
      name: "get_case_catalog",
      description:
        "Read the published Orbus OCF freight case specifications, exact dimension labels, units, weights, and source URLs from this team-operated adapter.",
      effect: "read",
      availability: "bridge",
      callerOrigins: CaseBridgeActions.CALLERS,
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: () => CasePublisherApp.page.getCatalog(),
    });
  }
}

export const registerActions = CaseBridgeActions.registerActions;
