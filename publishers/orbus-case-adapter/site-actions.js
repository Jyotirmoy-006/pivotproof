import { CasePublisherApp } from "./script.js";

class CaseSiteActions {
  static registerActions(actions) {
    actions.register({
      name: "get_case_catalog",
      description:
        "Read the published Orbus OCF freight case specifications, exact dimension labels, units, weights, and source URLs from this team-operated adapter.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: () => CasePublisherApp.page.getCatalog(),
    });
  }
}

export const registerActions = CaseSiteActions.registerActions;
