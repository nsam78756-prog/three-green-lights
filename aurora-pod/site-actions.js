// Registers Aurora GPU Pod's local site actions with the Open Agentic Web browser runtime.
import { AuroraProvider, DEFAULT_WINDOW_ID } from "./script.js";

class SiteActions {
  static registerActions(actions) {
    actions.register(SiteActions.querySlotCommitmentsAction());
    actions.register(SiteActions.getProviderStatusAction());
    actions.register(SiteActions.lockDemoHoldAction());
  }

  static querySlotCommitmentsAction() {
    return {
      name: "query_slot_commitments",
      description: "Query Aurora GPU Pod for a minimal-disclosure, digest-signed commitment snapshot listing opaque eligible GPU slot tokens for each requested lab job in the given window. Never discloses hostnames or costs.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          window_id: {
            type: "string",
            description: `Reservation window identifier, e.g. "${DEFAULT_WINDOW_ID}".`,
          },
          jobs: {
            type: "array",
            description: "Optional list of jobs with job_id and requirements (min_vram_gb, interconnect, precision, region).",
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
      execute: (args) => AuroraProvider.querySlotCommitments(args || {}),
    };
  }

  static getProviderStatusAction() {
    return {
      name: "get_provider_status",
      description: "Read Aurora GPU Pod's current snapshot version, authorization state, completeness flag, and online slot count without exposing private infrastructure.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: () => AuroraProvider.getPublicStatus(),
    };
  }

  static lockDemoHoldAction() {
    return {
      name: "lock_demo_hold",
      description: "Place a simulated demo hold on one opaque GPU slot token for a job. Requires visitor confirmation and matching snapshot_version. No real billing occurs.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["job_id", "slot_token", "expected_version"],
        properties: {
          job_id: { type: "string", maxLength: 80 },
          slot_token: { type: "string", enum: ["tok-a1", "tok-a2", "tok-a3"] },
          expected_version: { type: "string", maxLength: 24 },
          window_id: { type: "string", maxLength: 64 },
        },
      },
      execute: (args) => AuroraProvider.lockDemoHold(args || {}),
    };
  }
}

export const registerActions = SiteActions.registerActions;
