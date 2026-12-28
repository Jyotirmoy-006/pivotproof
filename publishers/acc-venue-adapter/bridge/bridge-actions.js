import { VenuePublisherApp } from "../script.js";

class VenueBridgeActions {
  static CALLERS = ["http://127.0.0.1:8080"];

  static registerActions(actions) {
    actions.register({
      name: "get_venue_route_facts",
      description:
        "Read the historical April 2023 Lucky Leaf Expo / Albany Capital Center exhibitor manual receiving facts, doorway and freight elevator dimensions, missing corridor dimensions, and source PDF URLs.",
      effect: "read",
      availability: "bridge",
      callerOrigins: VenueBridgeActions.CALLERS,
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: () => VenuePublisherApp.page.getVenueFacts(),
    });
  }
}

export const registerActions = VenueBridgeActions.registerActions;
