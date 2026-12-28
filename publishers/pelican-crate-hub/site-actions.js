import { PelicanCrateApp } from "./script.js";

class PelicanSiteActions {
  static registerActions(actions) {
    actions.register({
      name: "list_freight_crates",
      description:
        "Return this external supplier's freight crate catalog under the pivotproof-case-supplier/v1 contract.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: () => PelicanCrateApp.page.listCrates(),
    });
  }
}

export const registerActions = PelicanSiteActions.registerActions;
