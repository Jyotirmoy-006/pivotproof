import { PelicanCrateApp } from "../script.js";

class PelicanBridgeActions {
  static CALLERS = ["http://127.0.0.1:8080"];

  static registerActions(actions) {
    actions.register({
      name: "list_freight_crates",
      description:
        "Return this external supplier's freight crate catalog under the pivotproof-case-supplier/v1 contract.",
      effect: "read",
      availability: "bridge",
      callerOrigins: PelicanBridgeActions.CALLERS,
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: () => PelicanCrateApp.page.listCrates(),
    });
  }
}

export const registerActions = PelicanBridgeActions.registerActions;
