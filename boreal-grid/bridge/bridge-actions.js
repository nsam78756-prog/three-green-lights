// Cross-origin Action Bridge for Boreal Compute Grid.
// Runs inside a hidden frame on Boreal's own origin (http://127.0.0.1:8092) and shares
// read-only minimal-disclosure slot commitment queries with authorized partner origins.
import { BorealProvider, DEFAULT_WINDOW_ID } from "../script.js";

class BridgeActions {
  static CALLERS = [
    "https://nsam78756-prog.github.io",
  ];

  static registerActions(actions) {
    actions.register(BridgeActions.querySlotCommitmentsAction());
    actions.register(BridgeActions.getProviderStatusAction());
  }

  static querySlotCommitmentsAction() {
    return {
      name: "query_slot_commitments",
      description: "Read Boreal Compute Grid's live minimal-disclosure, signed GPU slot commitment snapshot for the requested jobs and window.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.CALLERS,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          window_id: {
            type: "string",
            description: `Window identifier, default "${DEFAULT_WINDOW_ID}".`,
          },
          jobs: {
            type: "array",
            items: {
              type: "object",
              required: ["job_id"],
              properties: {
                job_id: { type: "string" },
                label: { type: "string" },
                requirements: {
                  type: "object",
                  properties: {
                    min_vram_gb: { type: "integer" },
                    interconnect: { type: "string" },
                    precision: { type: "string" },
                    region: { type: "string" },
                  },
                },
              },
            },
          },
        },
      },
      execute: (args) => BorealProvider.querySlotCommitments(args || {}),
    };
  }

  static getProviderStatusAction() {
    return {
      name: "get_provider_status",
      description: "Read Boreal Compute Grid's current snapshot version, authorization status, and completeness state.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.CALLERS,
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: () => BorealProvider.getPublicStatus(),
    };
  }
}

export const registerActions = BridgeActions.registerActions;
