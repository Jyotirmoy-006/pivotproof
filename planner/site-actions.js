import { RoutePlannerApp } from "./state.js";
import { buildMeasurementRequest } from "./measurement-request.js";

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
      name: "get_missing_measurement_request",
      description:
        "Read a human-ready Venue Measurement Request listing the case provenance, documented doorway clearance status, every missing or ambiguous corridor span with its endpoints, the minimum clearance needed, and any span marked 'Remeasure this span'. Read-only; it never changes measurements or consent.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: () => buildMeasurementRequest(RoutePlannerApp.getEvaluationBundle()),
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
                  publisherNetwork: { type: "string" },
                  networkUrl: { type: "string" },
                  adapterNotice: { type: "string" },
                  historical: { type: "boolean" },
                  recordType: { type: "string" },
                  historicalLabel: { type: "string" },
                  retrievedAt: { type: "string" },
                  retrievedDate: { type: "string" },
                  doorWidthIn: { type: "number" },
                  doorHeightIn: { type: "number" },
                  missingLabels: { type: "array", items: { type: "string" } },
                  missingDimensions: {
                    type: "array",
                    items: {
                      type: "object",
                      additionalProperties: false,
                      properties: {
                        key: { type: "string" },
                        label: { type: "string" },
                        reason: { type: "string" },
                        endpoints: {
                          type: "object",
                          additionalProperties: false,
                          properties: {
                            a: { type: "string" },
                            b: { type: "string" },
                          },
                        },
                      },
                    },
                  },
                  nonClaims: { type: "array", items: { type: "string" } },
                  sources: {
                    type: "array",
                    items: {
                      type: "object",
                      additionalProperties: false,
                      properties: {
                        title: { type: "string" },
                        url: { type: "string" },
                        date: { type: "string" },
                        historical: { type: "boolean" },
                      },
                    },
                  },
                  venue: {
                    type: "object",
                    additionalProperties: false,
                    properties: {
                      name: { type: "string" },
                      loadingDockAddress: { type: "string" },
                      shippingAddress: { type: "string" },
                      exhibitHallLevel: { type: "string" },
                      units: { type: "string" },
                      doorway: {
                        type: "object",
                        additionalProperties: false,
                        properties: {
                          label: { type: "string" },
                          widthIn: { anyOf: [{ type: "number" }, { type: "null" }] },
                          heightIn: { anyOf: [{ type: "number" }, { type: "null" }] },
                        },
                      },
                      corridor: {
                        type: "object",
                        additionalProperties: false,
                        properties: {
                          approachWidthIn: { anyOf: [{ type: "number" }, { type: "null" }] },
                          afterWidthIn: { anyOf: [{ type: "number" }, { type: "null" }] },
                          ceilingHeightIn: { anyOf: [{ type: "number" }, { type: "null" }] },
                        },
                      },
                      freightElevator: {
                        type: "object",
                        additionalProperties: false,
                        properties: {
                          cabWidthIn: { anyOf: [{ type: "number" }, { type: "null" }] },
                          cabDepthIn: { anyOf: [{ type: "number" }, { type: "null" }] },
                          doorWidthIn: { anyOf: [{ type: "number" }, { type: "null" }] },
                          doorHeightIn: { anyOf: [{ type: "number" }, { type: "null" }] },
                          capacityLbs: { anyOf: [{ type: "number" }, { type: "null" }] },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      execute: (args) => {
        // Accept both the nested venue contract shape and legacy flat doorway fields.
        const normalized = { ...args };
        const data = normalized.venue?.data;
        if (data) {
          const nested = data.venue || {};
          const doorway = {
            ...(nested.doorway || {}),
            ...(data.doorWidthIn !== undefined ? { widthIn: data.doorWidthIn } : {}),
            ...(data.doorHeightIn !== undefined ? { heightIn: data.doorHeightIn } : {}),
          };
          if (Object.keys(doorway).length > 0) {
            normalized.venue = {
              ...normalized.venue,
              data: {
                ...data,
                venue: {
                  ...nested,
                  doorway,
                  corridor: nested.corridor || {
                    approachWidthIn: null,
                    afterWidthIn: null,
                    ceilingHeightIn: null,
                  },
                },
              },
            };
          }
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
