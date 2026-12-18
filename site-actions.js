// Registers Three Green Lights, Two GPUs local actions with the Open Agentic Web runtime.
import { AuditorApp } from "./script.js";

class SiteActions {
  static registerActions(actions) {
    actions.register(SiteActions.getAuditStateAction());
    actions.register(SiteActions.runJointAuditAction());
    actions.register(SiteActions.applyRelaxationAction());
    actions.register(SiteActions.injectDemoScenarioAction());
    actions.register(SiteActions.proposeBatchDispatchAction());
  }

  static getAuditStateAction() {
    return {
      name: "get_audit_state",
      description: "Read the current mode (live cross-origin providers vs offline replay), lab jobs, provider snapshots, latest deterministic verdict (FEASIBLE, INFEASIBLE with Hall witness, or CANNOT_CONFIRM), and independent verifier result.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: () => AuditorApp.getAuditState(),
    };
  }

  static runJointAuditAction() {
    return {
      name: "run_joint_audit",
      description: "Run the browser-native bipartite matcher and solver-independent verifier. Pass mode 'replay' to re-audit the current offline fixture, 'live' to query live cross-origin provider bridges, or pass provider_snapshots_json (raw JSON array of commitment-snapshot/v1 objects) and optional expected_versions_json to audit external provider snapshots directly.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          mode: {
            type: "string",
            enum: ["live", "replay"],
            description: "Audit mode: 'live' queries cross-origin provider bridges; 'replay' re-audits the loaded offline fixture.",
          },
          now_iso: {
            type: "string",
            maxLength: 40,
            description: "Optional ISO-8601 audit timestamp.",
          },
          provider_snapshots_json: {
            type: "string",
            maxLength: 32000,
            description: "Optional JSON-encoded array of raw commitment-snapshot/v1 objects returned by partner providers.",
          },
          expected_versions_json: {
            type: "string",
            maxLength: 2000,
            description: "Optional JSON-encoded object mapping provider_id to expected snapshot_version.",
          },
        },
      },
      execute: (args) => AuditorApp.runAudit(args || {}),
    };
  }

  static applyRelaxationAction() {
    return {
      name: "apply_relaxation",
      description: "Toggle a relaxable constraint on a lab job (for example, allowing PCIe interconnect on job-kernel-bench), force a fresh re-query, and re-verify the joint commitment.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["job_id", "relaxation_id"],
        properties: {
          job_id: {
            type: "string",
            enum: ["job-kernel-bench", "job-vision-eval", "job-rlhf-rollout"],
            description: "Job identifier to relax.",
          },
          relaxation_id: {
            type: "string",
            enum: ["relax-interconnect"],
            description: "Relaxation option identifier.",
          },
          enabled: {
            type: "boolean",
            description: "True to enable the relaxation, false to revert to strict requirement.",
          },
        },
      },
      execute: (args) => AuditorApp.applyRelaxation(args.job_id, args.relaxation_id, args.enabled !== false),
    };
  }

  static injectDemoScenarioAction() {
    return {
      name: "inject_demo_scenario",
      description: "Switch to Offline Replay Lab mode and load one of the built-in deterministic commitment or adversarial fail-closed fault fixtures.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["scenario_id"],
        properties: {
          scenario_id: {
            type: "string",
            enum: [
              "paradox_three_green_two_gpus",
              "rescue_relax_kernel_pcie",
              "cascade_drop_boreal_b1",
              "min_churn_four_jobs",
              "fault_auth_revoked",
              "fault_incomplete_candidates",
              "fault_version_mismatch",
              "fault_tampered_digest",
              "fault_expired_snapshot",
              "fault_provider_timeout",
            ],
            description: "Replayable offline scenario identifier.",
          },
        },
      },
      execute: (args) => AuditorApp.loadScenario(args.scenario_id),
    };
  }

  static proposeBatchDispatchAction() {
    return {
      name: "propose_batch_dispatch",
      description: "Propose a simulated simultaneous batch dispatch for the currently verified FEASIBLE allocation. Refuses if the latest audit is not VERIFIED FEASIBLE. Requires explicit visitor confirmation in the browser dialog.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["batch_name"],
        properties: {
          batch_name: {
            type: "string",
            maxLength: 80,
            description: "Short name for this simulated lab batch run.",
          },
        },
      },
      execute: (args) => AuditorApp.dispatchSimulatedBatch(args || {}),
    };
  }
}

export const registerActions = SiteActions.registerActions;
