import { VenuePublisherApp } from "./script.js";

class VenueSiteActions {
  static registerActions(actions) {
    actions.register({
      name: "get_venue_route_facts",
      description:
        "Read the historical April 2023 Lucky Leaf Expo / Albany Capital Center exhibitor manual receiving facts, doorway and freight elevator dimensions, missing corridor dimensions, and source PDF URLs.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: () => VenuePublisherApp.page.getVenueFacts(),
    });
  }
}

export const registerActions = VenueSiteActions.registerActions;
