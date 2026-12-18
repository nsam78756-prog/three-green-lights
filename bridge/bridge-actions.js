// Exposes read-only audit summary over the Open Agentic Web action bridge.
// Reads the live persisted summary written by the open Commitment Auditor tab on localhost:8090.
import { AuditorApp } from "../script.js";

class BridgeActions {
  static CALLERS = [
    "https://nsam78756-prog.github.io",
    
  ];

  static registerActions(actions) {
    actions.register({
      name: "get_audit_state",
      description: "Read the latest joint commitment verdict, independent verifier result, and active mode from the Commitment Auditor page.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.CALLERS,
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: () => AuditorApp.readSyncedAuditState(),
    });
  }
}

export const registerActions = BridgeActions.registerActions;
