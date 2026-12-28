import { RoutePlannerApp } from "./state.js";

class PlannerSiteActions {
  static registerActions(actions) {
    actions.register({
      name: "get_route_state",
      description:
        "Read the active shipping case, orientation, doorway dimensions, corridor measurements (including unknown/null values), peer consent provenance, and deterministic geometry evaluation.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: () => RoutePlannerApp.page.getState(),
    });

    actions.register({
      name: "apply_peer_facts",
      description:
        "Record facts or visitor consent/denial status returned by the Orbus Case Supplier and Albany Capital Center Receiving Venue peer networks.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          supplier: {
            type: "object",
            additionalProperties: false,
            properties: {
              consented: { type: "boolean" },
              declined: { type: "boolean" },
              error: { type: "string" },
              data: {
                type: "object",
                additionalProperties: false,
                properties: {
                  publisher: { type: "string" },
                  adapterNotice: { type: "string" },
                  retrievedAt: { type: "string" },
                  cases: {
                    type: "array",
                    items: {
                      type: "object",
                      additionalProperties: false,
                      properties: {
                        id: { type: "string" },
                        name: { type: "string" },
                        lengthIn: { type: "number" },
                        widthIn: { type: "number" },
                        heightIn: { type: "number" },
                        weightLbs: { type: "number" },
                        publishedDate: { type: "string" },
                        recordType: { type: "string" },
                        sourceUrls: { type: "array", items: { type: "string" } },
                      },
                    },
                  },
                },
              },
            },
          },
          venue: {
            type: "object",
            additionalProperties: false,
            properties: {
              consented: { type: "boolean" },
              declined: { type: "boolean" },
              error: { type: "string" },
              data: {
                type: "object",
                additionalProperties: false,
                properties: {
                  publisher: { type: "string" },
                  adapterNotice: { type: "string" },
                  historical: { type: "boolean" },
                  retrievedAt: { type: "string" },
                  doorWidthIn: { type: "number" },
                  doorHeightIn: { type: "number" },
                  missingLabels: { type: "array", items: { type: "string" } },
                },
              },
            },
          },
        },
      },
      execute: (args) => {
        // Normalize flat venue doorway fields into RoutePlannerApp's expected shape
        const normalized = { ...args };
        if (normalized.venue?.data && normalized.venue.data.doorWidthIn !== undefined) {
          normalized.venue = {
            ...normalized.venue,
            data: {
              ...normalized.venue.data,
              venue: {
                doorway: {
                  widthIn: normalized.venue.data.doorWidthIn,
                  heightIn: normalized.venue.data.doorHeightIn,
                },
                corridor: {
                  approachWidthIn: null,
                  afterWidthIn: null,
                  ceilingHeightIn: null,
                },
              },
            },
          };
        }
        return RoutePlannerApp.page.applyPeerFacts(normalized);
      },
    });

    actions.register({
      name: "update_measurement",
      description:
        "Call only when the coordinator enters or clears a route measurement (approachWidthIn, afterWidthIn, doorWidthIn, doorHeightIn). Unspecified dimensions remain preserved.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          approachWidthIn: { type: "number", minimum: 1, maximum: 600 },
          afterWidthIn: { type: "number", minimum: 1, maximum: 600 },
          doorWidthIn: { type: "number", minimum: 1, maximum: 600 },
          doorHeightIn: { type: "number", minimum: 1, maximum: 600 },
          ceilingHeightIn: { type: "number", minimum: 1, maximum: 600 },
          clearFields: {
            type: "array",
            items: {
              type: "string",
              enum: ["approachWidthIn", "afterWidthIn", "doorWidthIn", "doorHeightIn", "ceilingHeightIn"],
            },
          },
        },
      },
      execute: (args) => {
        const mapped = { ...args };
        for (const f of args.clearFields || []) mapped[f] = null;
        return RoutePlannerApp.page.updateMeasurement(mapped);
      },
    });

    actions.register({
      name: "select_case",
      description: "Call only when the coordinator asks to switch the active shipping case.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["caseId"],
        properties: {
          caseId: {
            type: "string",
            minLength: 1,
            maxLength: 80,
          },
        },
      },
      execute: (args) => RoutePlannerApp.page.selectCase(args.caseId),
    });

    actions.register({
      name: "set_scenario_mode",
      description: "Switch between real-records mode and tabletop test geometry mode.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["mode"],
        properties: {
          mode: {
            type: "string",
            enum: ["real-records", "tabletop"],
          },
        },
      },
      execute: (args) => RoutePlannerApp.page.setScenarioMode(args.mode),
    });

    actions.register({
      name: "reset_route_state",
      description:
        "Call only when the visitor explicitly asks to reset all peer provenance records and corridor measurements back to initial defaults.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: () => RoutePlannerApp.page.resetState(),
    });
  }
}

export const registerActions = PlannerSiteActions.registerActions;
