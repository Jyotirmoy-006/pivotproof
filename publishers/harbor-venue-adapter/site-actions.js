import { VenuePublisherApp } from "./script.js";

class VenueSiteActions {
  static registerActions(actions) {
    actions.register({
      name: "get_venue_route_facts",
      description:
        "Read Harbor Expo Center (Synthetic Example) doorway dimensions, corridor widths W1/W2 (including explicit null/unspecified values), measurement endpoint notes, missing dimensions, and source URLs.",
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
