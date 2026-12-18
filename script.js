// Three Green Lights, Two GPUs — Joint Commitment Auditor controller.
// Separates two explicit modes:
//   1. "live": Queries real cross-origin provider bridges (nsam78756-prog.github.io/three-green-lights/aurora-pod & nsam78756-prog.github.io/three-green-lights/boreal-grid)
//      with canonical request_digest binding and pre-agreed expectedVersions. Never silently
//      falls back to local fixtures on timeout, auth revocation, or binding mismatch.
//   2. "replay": Deterministic offline fixture replay from commitment-core/fixtures.mjs.
import { SCHEMA_VERSION, computeSnapshotDigest, signSnapshot } from "./core/schema.mjs";
import { evaluateJointCommitment } from "./core/matcher.mjs";
import { verifyCommitmentResult } from "./core/verifier.mjs";
import {
  BASE_NOW_ISO,
  DEFAULT_WINDOW_ID,
  createDemoScenario,
  createFaultScenario,
} from "./core/fixtures.mjs";

const SYNC_STORAGE_KEY = "commitment_auditor_summary_v1";
const LATEST_BUNDLE_KEY = "commitment_auditor_latest_bundle_v1";

const LIVE_PROVIDERS = [
  {
    provider_id: "aurora-pod",
    provider_name: "Aurora GPU Pod",
    baseUrl: "https://nsam78756-prog.github.io/three-green-lights/aurora-pod",
    origin: new URL("https://nsam78756-prog.github.io/three-green-lights/aurora-pod").origin,
    expected_version: "v1",
    slots: [
      { token: "tok-a1", tier: "80G NVLink", vram: 80, link: "nvlink" },
      { token: "tok-a2", tier: "80G PCIe", vram: 80, link: "pcie" },
      { token: "tok-a3", tier: "48G PCIe", vram: 48, link: "pcie" },
    ],
  },
  {
    provider_id: "boreal-grid",
    provider_name: "Boreal Compute Grid",
    baseUrl: "https://nsam78756-prog.github.io/three-green-lights/boreal-grid",
    origin: new URL("https://nsam78756-prog.github.io/three-green-lights/boreal-grid").origin,
    expected_version: "v1",
    slots: [
      { token: "tok-b1", tier: "80G NVLink", vram: 80, link: "nvlink" },
      { token: "tok-b2", tier: "48G PCIe", vram: 48, link: "pcie" },
    ],
  },
];

const REPLAY_PROVIDERS = [
  {
    provider_id: "aurora",
    provider_name: "Aurora GPU Pod (Fixture)",
    baseUrl: "https://nsam78756-prog.github.io/three-green-lights/aurora-pod",
    origin: new URL("https://nsam78756-prog.github.io/three-green-lights/aurora-pod").origin,
    expected_version: "v1",
    slots: [
      { token: "tok-a1", tier: "80G NVLink", vram: 80, link: "nvlink" },
      { token: "tok-a2", tier: "80G PCIe", vram: 80, link: "pcie" },
    ],
  },
  {
    provider_id: "boreal",
    provider_name: "Boreal Grid (Fixture)",
    baseUrl: "https://nsam78756-prog.github.io/three-green-lights/boreal-grid",
    origin: new URL("https://nsam78756-prog.github.io/three-green-lights/boreal-grid").origin,
    expected_version: "v1",
    slots: [
      { token: "tok-b1", tier: "80G NVLink", vram: 80, link: "nvlink" },
      { token: "tok-b2", tier: "48G PCIe", vram: 48, link: "pcie" },
    ],
  },
];

const SCENARIO_CATALOG = [
  {
    id: "paradox_three_green_two_gpus",
    title: "Paradox: 3 Green Lights, 2 GPUs",
    desc: "All 3 jobs pass individually; Hall witness proves |S|=3 > |N(S)|=2.",
    kind: "demo",
  },
  {
    id: "rescue_relax_kernel_pcie",
    title: "Rescue: Relax Kernel Bench → PCIe",
    desc: "Unlocks aurora::tok-a2 and flips to VERIFIED FEASIBLE.",
    kind: "demo",
  },
  {
    id: "cascade_drop_boreal_b1",
    title: "Cascade: Drop boreal::tok-b1",
    desc: "Isolates tight 2-job conflict {Vision, RLHF} vs {aurora::tok-a1}.",
    kind: "demo",
  },
  {
    id: "min_churn_four_jobs",
    title: "Min-Churn: 4 Jobs + Prior Hold",
    desc: "Adds 48G Smoke Test while preserving prior allocations with min churn.",
    kind: "demo",
  },
  {
    id: "fault_auth_revoked",
    title: "Fault: Revoke Boreal Auth",
    desc: "Fail-closed CANNOT_CONFIRM (AUTH_REVOKED).",
    kind: "fault",
    faultKey: "auth_revoked",
  },
  {
    id: "fault_incomplete_candidates",
    title: "Fault: Incomplete Snapshot",
    desc: "complete: false → CANNOT_CONFIRM (INCOMPLETE_CANDIDATES).",
    kind: "fault",
    faultKey: "incomplete_candidates",
  },
  {
    id: "fault_version_mismatch",
    title: "Fault: Version Skew (v1 vs v9)",
    desc: "Expected version mismatch → CANNOT_CONFIRM.",
    kind: "fault",
    faultKey: "version_mismatch",
  },
  {
    id: "fault_tampered_digest",
    title: "Fault: Tampered SHA-256 Checksum",
    desc: "Corrupted integrity digest → CANNOT_CONFIRM (DIGEST_MISMATCH).",
    kind: "fault",
    faultKey: "tampered_digest",
  },
  {
    id: "fault_expired_snapshot",
    title: "Fault: Expired Snapshot TTL",
    desc: "Stale expires_at → CANNOT_CONFIRM (SNAPSHOT_EXPIRED).",
    kind: "fault",
    faultKey: "expired_snapshot",
  },
  {
    id: "fault_provider_timeout",
    title: "Fault: Provider Timeout",
    desc: "timed_out: true → CANNOT_CONFIRM (PROVIDER_TIMEOUT).",
    kind: "fault",
    faultKey: "provider_timeout",
  },
];

const RELAXABLE_META = {
  "job-kernel-bench": {
    id: "relax-interconnect",
    label: "Allow PCIe (instead of NVLink)",
  },
};

function makeCleanJob(job_id, label, min_vram_gb = 80, interconnect = "nvlink") {
  return {
    job_id,
    label,
    requirements: {
      min_vram_gb,
      interconnect,
      precision: "bf16",
      region: "us-east",
    },
  };
}

// Persistent cross-origin RPC client over hidden provider iframes.
class LiveProviderBridgeClient {
  constructor() {
    this.frames = new Map();
    this.readyPromises = new Map();
    this.pending = new Map();
    this.seq = 0;
    if (typeof window !== "undefined") {
      window.addEventListener("message", (event) => this.onMessage(event));
    }
  }

  onMessage(event) {
    const msg = event.data;
    if (!msg || typeof msg !== "object") return;
    // Match exact iframe window + origin so both multi-origin and same-origin subpath deployments work reliably.
    const prov = LIVE_PROVIDERS.find(
      (p) => p.origin === event.origin && this.frames.get(p.provider_id)?.contentWindow === event.source
    );
    if (!prov) return;
    if (msg.type === "commitment_bridge_ready" && msg.provider_id === prov.provider_id) {
      const ready = this.readyPromises.get(prov.provider_id);
      if (ready && !ready.resolved) {
        ready.resolved = true;
        ready.resolve();
      }
      return;
    }
    if (msg.type === "commitment_response" && typeof msg.request_id === "string") {
      const req = this.pending.get(msg.request_id);
      if (!req || req.providerId !== prov.provider_id || req.origin !== event.origin) return;
      this.pending.delete(msg.request_id);
      clearTimeout(req.timer);
      if (msg.ok && msg.envelope) req.resolve(msg.envelope);
      else req.reject(new Error(msg.error || `Provider ${prov.provider_id} rejected request.`));
    }
  }

  ensureFrame(prov, timeoutMs = 4000) {
    if (typeof document === "undefined") {
      return Promise.reject(new Error("Browser DOM unavailable for cross-origin bridge."));
    }
    const existing = this.readyPromises.get(prov.provider_id);
    if (existing) return existing.promise;

    let resolveReady, rejectReady;
    const entry = { resolved: false };
    entry.promise = new Promise((res, rej) => {
      resolveReady = res;
      rejectReady = rej;
    });
    entry.resolve = resolveReady;
    entry.reject = rejectReady;
    this.readyPromises.set(prov.provider_id, entry);

    const iframe = document.createElement("iframe");
    iframe.src = `${prov.baseUrl}/bridge/commitment-rpc.html`;
    iframe.style.display = "none";
    iframe.setAttribute("aria-hidden", "true");
    document.body.append(iframe);
    this.frames.set(prov.provider_id, iframe);

    setTimeout(() => {
      if (!entry.resolved) {
        this.readyPromises.delete(prov.provider_id);
        iframe.remove();
        this.frames.delete(prov.provider_id);
        rejectReady(new Error(`Cross-origin bridge timeout for ${prov.provider_id} (${prov.baseUrl}).`));
      }
    }, timeoutMs);

    return entry.promise;
  }

  async queryProvider(prov, { window_id, jobs, request_id, timeoutMs = 4000 }) {
    await this.ensureFrame(prov, timeoutMs);
    const iframe = this.frames.get(prov.provider_id);
    if (!iframe?.contentWindow) {
      throw new Error(`Bridge frame unavailable for ${prov.provider_id}.`);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(request_id);
        reject(new Error(`Timed out waiting for ${prov.provider_id} commitment response.`));
      }, timeoutMs);
      this.pending.set(request_id, { providerId: prov.provider_id, origin: prov.origin, resolve, reject, timer });
      iframe.contentWindow.postMessage(
        { type: "commitment_query", request_id, window_id, jobs },
        prov.origin
      );
    });
  }
}

const bridgeClient = new LiveProviderBridgeClient();

class AuditorState {
  constructor() {
    this.mode = "live"; // "live" | "replay"
    this.activeScenarioId = "live_cross_origin";
    this.onlineReplaySlots = {
      "aurora::tok-a1": true,
      "aurora::tok-a2": true,
      "boreal::tok-b1": true,
      "boreal::tok-b2": true,
    };
    this.relaxedKernelPcie = false;
    this.includeJob4 = false;
    this.customJobs = [];
    this.customSeq = 0;
    this.tourIndex = -1;
    this.previousAssignment = null;
    this.faultInput = null;
    this.forgedClaim = null;
    this.liveSnapshots = null;
    this.liveBindingErrors = [];
    this.lastRequestId = null;
    this.lastRequestDigest = null;
    this.lastInput = null;
    this.lastResult = null;
    this.lastVerification = null;
    this.dispatches = [];
  }

  currentJobs() {
    const jobs = [
      makeCleanJob("job-vision-eval", "Vision Eval", 80, "nvlink"),
      makeCleanJob("job-rlhf-rollout", "RLHF Rollout", 80, "nvlink"),
      makeCleanJob("job-kernel-bench", "Kernel Bench", 80, this.relaxedKernelPcie ? "any" : "nvlink"),
    ];
    if (this.includeJob4) {
      jobs.push(makeCleanJob("job-smoke", "Smoke Test", 48, "any"));
    }
    for (const cj of this.customJobs) {
      jobs.push(makeCleanJob(cj.job_id, cj.label, cj.min_vram_gb, cj.interconnect));
    }
    return jobs;
  }

  // Only remember history when the verdict is strictly VERIFIED FEASIBLE.
  recordVerifiedHistoryIfFeasible() {
    if (
      !this.forgedClaim &&
      this.lastVerification?.verified === true &&
      this.lastResult?.status === "FEASIBLE" &&
      this.lastResult.assignment
    ) {
      this.previousAssignment = { ...this.lastResult.assignment };
    }
  }

  buildReplayInput() {
    if (this.faultInput) {
      return structuredClone(this.faultInput);
    }
    const jobs = this.currentJobs();
    const providerSnapshots = REPLAY_PROVIDERS.map((prov) => {
      const job_eligibility = jobs.map((job) => {
        const req = job.requirements;
        const tokens = prov.slots
          .filter((slot) => {
            const globalId = `${prov.provider_id}::${slot.token}`;
            if (!this.onlineReplaySlots[globalId]) return false;
            return slot.vram >= req.min_vram_gb && (req.interconnect === "any" || slot.link === req.interconnect);
          })
          .map((slot) => slot.token);
        return {
          job_id: job.job_id,
          individual_green_light: tokens.length > 0,
          candidate_slot_tokens: tokens,
        };
      });
      return signSnapshot({
        schema_version: SCHEMA_VERSION,
        provider_id: prov.provider_id,
        provider_name: prov.provider_name,
        window_id: DEFAULT_WINDOW_ID,
        snapshot_version: prov.expected_version,
        issued_at: "2026-12-19T01:00:00Z",
        expires_at: "2026-12-19T04:00:00Z",
        auth_status: "authorized",
        complete: true,
        timed_out: false,
        job_eligibility,
      });
    });
    const expectedVersions = Object.fromEntries(REPLAY_PROVIDERS.map((p) => [p.provider_id, p.expected_version]));
    const input = { jobs, providerSnapshots, expectedVersions, nowIso: BASE_NOW_ISO };
    if (this.previousAssignment) {
      input.previousAssignment = { ...this.previousAssignment };
    }
    return input;
  }

  evaluateInput(input) {
    const result = evaluateJointCommitment(input);
    const claimedResult = this.forgedClaim || result;
    const verification = verifyCommitmentResult({
      ...input,
      claimedResult,
    });
    this.lastInput = input;
    this.lastResult = claimedResult;
    this.lastVerification = verification;
    this.persistSyncedSummary();
    return { input, result: claimedResult, verification };
  }

  persistSyncedSummary() {
    if (typeof localStorage === "undefined") return;
    try {
      const summary = {
        mode: this.mode,
        scenario_id: this.activeScenarioId,
        window_id: DEFAULT_WINDOW_ID,
        request_id: this.lastRequestId,
        request_digest: this.lastRequestDigest,
        forged_claim_active: Boolean(this.forgedClaim),
        status: this.lastResult?.status ?? null,
        verified: Boolean(this.lastVerification?.verified),
        updated_at: new Date().toISOString(),
      };
      localStorage.setItem(SYNC_STORAGE_KEY, JSON.stringify(summary));
    } catch {
      // Ignore storage write errors.
    }
  }
}

const state = new AuditorState();

function makeFailClosedTransportSnapshot(prov, jobs, detailCode) {
  // Construct a strictly fail-closed timed_out snapshot when a live provider cannot be reached
  // or violates request-binding, so the core evaluator and verifier both enforce CANNOT_CONFIRM.
  return signSnapshot({
    schema_version: SCHEMA_VERSION,
    provider_id: prov.provider_id,
    provider_name: prov.provider_name,
    window_id: DEFAULT_WINDOW_ID,
    snapshot_version: prov.expected_version,
    issued_at: "2026-12-19T01:00:00Z",
    expires_at: "2026-12-19T04:00:00Z",
    auth_status: detailCode === "REQUEST_BINDING_MISMATCH" ? "denied" : "authorized",
    complete: false,
    timed_out: detailCode !== "REQUEST_BINDING_MISMATCH",
    job_eligibility: jobs.map((j) => ({
      job_id: j.job_id,
      individual_green_light: false,
      candidate_slot_tokens: [],
    })),
  });
}

export class AuditorApp {
  static readSyncedAuditState() {
    if (typeof localStorage !== "undefined") {
      try {
        const raw = localStorage.getItem(SYNC_STORAGE_KEY);
        if (raw) return JSON.parse(raw);
      } catch {
        // Fall through to in-memory summary.
      }
    }
    return AuditorApp.getAuditState();
  }

  static getAuditState() {
    if (!state.lastResult) {
      state.evaluateInput(state.buildReplayInput());
    }
    const providerCatalog = state.mode === "live" ? LIVE_PROVIDERS : REPLAY_PROVIDERS;
    return {
      mode: state.mode,
      scenario_id: state.activeScenarioId,
      window_id: DEFAULT_WINDOW_ID,
      request_id: state.lastRequestId,
      request_digest: state.lastRequestDigest,
      binding_errors: [...state.liveBindingErrors],
      forged_claim_active: Boolean(state.forgedClaim),
      jobs: state.lastInput.jobs,
      providers: state.lastInput.providerSnapshots.map((s) => ({
        provider_id: s.provider_id,
        provider_name: s.provider_name,
        origin_url: providerCatalog.find((p) => p.provider_id === s.provider_id)?.origin || null,
        snapshot_version: s.snapshot_version,
        auth_status: s.auth_status,
        complete: s.complete,
        timed_out: s.timed_out,
        expires_at: s.expires_at,
        digest: s.integrity?.digest,
      })),
      verdict: state.lastResult,
      independent_verification: state.lastVerification,
      relaxable_options: RELAXABLE_META,
      simulated_dispatches: state.dispatches,
    };
  }

  // Real cross-origin live provider query with request_digest binding and pre-agreed expectedVersions.
  static async queryLiveProviders({ nowIso = BASE_NOW_ISO } = {}) {
    state.recordVerifiedHistoryIfFeasible();
    state.mode = "live";
    state.activeScenarioId = "live_cross_origin";
    state.faultInput = null;
    state.forgedClaim = null;
    state.liveBindingErrors = [];

    const jobs = state.currentJobs();
    const requestDigest = computeSnapshotDigest({ window_id: DEFAULT_WINDOW_ID, jobs });
    const batchId = `req-${Date.now()}-${++bridgeClient.seq}`;
    state.lastRequestId = batchId;
    state.lastRequestDigest = requestDigest;

    // Pre-agreed expected versions (NEVER derived from provider responses!).
    const expectedVersions = Object.fromEntries(LIVE_PROVIDERS.map((p) => [p.provider_id, p.expected_version]));
    const snapshots = [];

    for (const prov of LIVE_PROVIDERS) {
      const perProviderReqId = `${batchId}:${prov.provider_id}`;
      try {
        const envelope = await bridgeClient.queryProvider(prov, {
          window_id: DEFAULT_WINDOW_ID,
          jobs,
          request_id: perProviderReqId,
        });
        // Strict P1-1 Request-Binding Check: reject stale/mismatched quotes!
        const validBinding =
          envelope &&
          envelope.envelope_version === "commitment-response-envelope/v1" &&
          envelope.request_id === perProviderReqId &&
          envelope.request_digest === requestDigest &&
          envelope.provider_id === prov.provider_id &&
          envelope.snapshot &&
          envelope.snapshot.provider_id === prov.provider_id;
        if (!validBinding) {
          state.liveBindingErrors.push({
            code: "REQUEST_BINDING_MISMATCH",
            provider_id: prov.provider_id,
            detail: `Response envelope from ${prov.provider_id} did not match active request_id or request_digest.`,
          });
          snapshots.push(makeFailClosedTransportSnapshot(prov, jobs, "REQUEST_BINDING_MISMATCH"));
        } else {
          snapshots.push(envelope.snapshot);
        }
      } catch (err) {
        state.liveBindingErrors.push({
          code: "PROVIDER_UNREACHABLE",
          provider_id: prov.provider_id,
          detail: err instanceof Error ? err.message : String(err),
        });
        snapshots.push(makeFailClosedTransportSnapshot(prov, jobs, "PROVIDER_UNREACHABLE"));
      }
    }

    const input = {
      jobs,
      providerSnapshots: snapshots,
      expectedVersions,
      nowIso,
    };
    if (state.previousAssignment) {
      // Only carry previousAssignment if provider IDs match live mode.
      const matchesLiveNamespace = Object.values(state.previousAssignment).every(
        (slotId) => slotId.startsWith("aurora-pod::") || slotId.startsWith("boreal-grid::")
      );
      if (matchesLiveNamespace) {
        input.previousAssignment = { ...state.previousAssignment };
      }
    }

    state.liveSnapshots = snapshots;
    state.evaluateInput(input);
    renderAll();
    return AuditorApp.getAuditState();
  }

  // Accepts caller-supplied providerSnapshots directly (array or JSON string) OR queries live/replay mode.
  static async runAudit(args = {}) {
    state.forgedClaim = null;
    const nowIso = args.now_iso || BASE_NOW_ISO;

    let suppliedSnapshots = Array.isArray(args.providerSnapshots) ? args.providerSnapshots : null;
    if (!suppliedSnapshots && typeof args.provider_snapshots_json === "string" && args.provider_snapshots_json.trim()) {
      try {
        const parsed = JSON.parse(args.provider_snapshots_json);
        if (!Array.isArray(parsed)) {
          return { ok: false, reason: "provider_snapshots_json must decode to a JSON array." };
        }
        suppliedSnapshots = parsed;
      } catch (err) {
        return { ok: false, reason: `Invalid provider_snapshots_json: ${err.message}` };
      }
    }

    let suppliedExpectedVersions = args.expectedVersions || null;
    if (!suppliedExpectedVersions && typeof args.expected_versions_json === "string" && args.expected_versions_json.trim()) {
      try {
        suppliedExpectedVersions = JSON.parse(args.expected_versions_json);
      } catch (err) {
        return { ok: false, reason: `Invalid expected_versions_json: ${err.message}` };
      }
    }

    if (suppliedSnapshots) {
      state.recordVerifiedHistoryIfFeasible();
      state.liveBindingErrors = [];
      const jobs = Array.isArray(args.jobs) && args.jobs.length ? args.jobs : state.currentJobs();
      const expectedVersions =
        suppliedExpectedVersions ||
        Object.fromEntries(
          (state.mode === "live" ? LIVE_PROVIDERS : REPLAY_PROVIDERS).map((p) => [p.provider_id, p.expected_version])
        );
      if (Array.isArray(args.envelopes)) {
        const expectedDigest = computeSnapshotDigest({ window_id: DEFAULT_WINDOW_ID, jobs });
        for (const env of args.envelopes) {
          if (env?.request_digest !== expectedDigest) {
            state.liveBindingErrors.push({
              code: "REQUEST_BINDING_MISMATCH",
              provider_id: env?.provider_id || "unknown",
              detail: "Supplied quote envelope does not match current job requirements digest.",
            });
          }
        }
      }
      const input = { jobs, providerSnapshots: suppliedSnapshots, expectedVersions, nowIso };
      if (state.previousAssignment) {
        input.previousAssignment = { ...state.previousAssignment };
      }
      if (state.liveBindingErrors.length > 0) {
        input.providerSnapshots = LIVE_PROVIDERS.map((prov) =>
          makeFailClosedTransportSnapshot(prov, jobs, "REQUEST_BINDING_MISMATCH")
        );
      }
      state.evaluateInput(input);
      renderAll();
      return AuditorApp.getAuditState();
    }

    if (args.mode === "replay" || (args.mode !== "live" && state.mode === "replay")) {
      const input = state.buildReplayInput();
      input.nowIso = nowIso;
      state.evaluateInput(input);
      renderAll();
      return AuditorApp.getAuditState();
    }

    await probePeers();
    return AuditorApp.queryLiveProviders({ nowIso });
  }

  static async applyRelaxation(jobId, relaxationId, enabled = true) {
    if (state.faultInput) {
      return {
        ok: false,
        reason: "Active fault replay is locked. Exit Offline Replay Lab explicitly before changing constraints.",
      };
    }
    if (jobId === "job-kernel-bench" && relaxationId === "relax-interconnect") {
      state.recordVerifiedHistoryIfFeasible();
      state.forgedClaim = null;
      state.relaxedKernelPcie = Boolean(enabled);
      if (state.mode === "live") {
        // Force a fresh live cross-origin provider re-query with new request_digest!
        return AuditorApp.queryLiveProviders();
      }
      state.activeScenarioId = state.relaxedKernelPcie ? "rescue_relax_kernel_pcie" : "paradox_three_green_two_gpus";
      state.evaluateInput(state.buildReplayInput());
      renderAll();
      return AuditorApp.getAuditState();
    }
    return { ok: false, reason: `Unsupported relaxation "${relaxationId}" for "${jobId}".` };
  }

  static loadScenario(scenarioId) {
    state.mode = "replay";
    state.forgedClaim = null;
    state.liveBindingErrors = [];
    state.activeScenarioId = scenarioId;
    const entry = SCENARIO_CATALOG.find((s) => s.id === scenarioId);
    if (!entry) {
      return { ok: false, reason: `Unknown scenario "${scenarioId}".` };
    }
    if (entry.kind === "fault") {
      state.faultInput = createFaultScenario(entry.faultKey);
      state.previousAssignment = null;
    } else {
      state.faultInput = null;
      state.onlineReplaySlots = {
        "aurora::tok-a1": true,
        "aurora::tok-a2": true,
        "boreal::tok-b1": true,
        "boreal::tok-b2": true,
      };
      if (scenarioId === "paradox_three_green_two_gpus") {
        state.relaxedKernelPcie = false;
        state.includeJob4 = false;
        state.previousAssignment = null;
      } else if (scenarioId === "rescue_relax_kernel_pcie") {
        state.relaxedKernelPcie = true;
        state.includeJob4 = false;
        state.previousAssignment = null;
      } else if (scenarioId === "cascade_drop_boreal_b1") {
        state.relaxedKernelPcie = true;
        state.includeJob4 = false;
        state.onlineReplaySlots["boreal::tok-b1"] = false;
        state.previousAssignment = null;
      } else if (scenarioId === "min_churn_four_jobs") {
        const fixture = createDemoScenario("fourth");
        state.relaxedKernelPcie = true;
        state.includeJob4 = true;
        state.previousAssignment = { ...fixture.previousAssignment };
      }
    }
    state.evaluateInput(state.buildReplayInput());
    renderAll();
    return AuditorApp.getAuditState();
  }

  static toggleReplaySlot(globalSlotId) {
    if (state.mode !== "replay" || state.faultInput) return;
    state.recordVerifiedHistoryIfFeasible();
    state.forgedClaim = null;
    state.onlineReplaySlots[globalSlotId] = !state.onlineReplaySlots[globalSlotId];
    state.activeScenarioId = "custom_replay";
    state.evaluateInput(state.buildReplayInput());
    renderAll();
  }

  static async toggleJob4() {
    if (state.faultInput) return;
    state.recordVerifiedHistoryIfFeasible();
    state.forgedClaim = null;
    state.includeJob4 = !state.includeJob4;
    if (state.mode === "live") {
      return AuditorApp.queryLiveProviders();
    }
    state.activeScenarioId = state.includeJob4 ? "min_churn_four_jobs" : "custom_replay";
    state.evaluateInput(state.buildReplayInput());
    renderAll();
  }

  static async resetConstraints() {
    state.forgedClaim = null;
    state.faultInput = null;
    state.relaxedKernelPcie = false;
    state.includeJob4 = false;
    state.customJobs = [];
    state.previousAssignment = null;
    if (state.mode === "live") {
      return AuditorApp.queryLiveProviders();
    }
    return AuditorApp.loadScenario("paradox_three_green_two_gpus");
  }

  static async addCustomJob({ label, min_vram_gb, interconnect }) {
    if (state.faultInput) return;
    const cleanLabel = String(label || "").trim().slice(0, 32);
    if (!cleanLabel) return;
    const slug = cleanLabel.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "job";
    const job_id = `job-custom-${++state.customSeq}-${slug.slice(0, 16)}`;
    state.recordVerifiedHistoryIfFeasible();
    state.forgedClaim = null;
    state.customJobs.push({
      job_id,
      label: cleanLabel,
      min_vram_gb: Number(min_vram_gb) === 80 ? 80 : 48,
      interconnect: ["nvlink", "pcie", "any"].includes(interconnect) ? interconnect : "any",
    });
    if (state.mode === "live") {
      return AuditorApp.queryLiveProviders();
    }
    state.activeScenarioId = "custom_replay";
    state.evaluateInput(state.buildReplayInput());
    renderAll();
  }

  static async removeCustomJob(jobId) {
    if (state.faultInput) return;
    state.recordVerifiedHistoryIfFeasible();
    state.forgedClaim = null;
    state.customJobs = state.customJobs.filter((j) => j.job_id !== jobId);
    if (state.mode === "live") {
      return AuditorApp.queryLiveProviders();
    }
    state.activeScenarioId = "custom_replay";
    state.evaluateInput(state.buildReplayInput());
    renderAll();
  }

  static injectForgedFeasibleClaim() {
    if (!state.lastInput) {
      state.evaluateInput(state.buildReplayInput());
    }
    const input = state.lastInput;
    const real = evaluateJointCommitment(input);
    const fakeSlot = state.mode === "live" ? "aurora-pod::tok-a1" : "aurora::tok-a1";
    const fakeAssignment = Object.fromEntries(input.jobs.map((j) => [j.job_id, fakeSlot]));
    const fakeEdges = input.jobs.map((j) => ({ job_id: j.job_id, slot_id: fakeSlot }));
    state.forgedClaim = {
      status: "FEASIBLE",
      audit_meta: real.audit_meta,
      graph: real.graph,
      individual_green_lights: real.individual_green_lights,
      max_matching_size: input.jobs.length,
      assignment: fakeAssignment,
      assignment_list: fakeEdges,
      reassignment_diff: { kept: [], moved: [], newly_assigned: fakeEdges, churn_count: 0 },
      proof: { kind: "MATCHING", edges: fakeEdges },
    };
    state.evaluateInput(input);
    renderAll();
  }

  static checkBatchDispatch(args = {}) {
    if (!state.lastResult || !state.lastVerification) {
      return { ok: false, reason: "Refused: No verified audit result is available yet." };
    }
    if (state.forgedClaim || state.lastVerification.verified !== true) {
      return {
        ok: false,
        reason: "Refused: Independent verifier did not verify the current commitment result.",
      };
    }
    if (state.lastResult.status !== "FEASIBLE") {
      return {
        ok: false,
        reason: `Refused: Cannot dispatch because joint commitment status is ${state.lastResult.status}.`,
      };
    }
    const batchName = String(args.batch_name || "").trim();
    if (!batchName) {
      return { ok: false, reason: "Please supply a batch_name." };
    }
    return {
      ok: true,
      batch_name: batchName,
      window_id: DEFAULT_WINDOW_ID,
      assignment: state.lastResult.assignment,
    };
  }

  static dispatchSimulatedBatch(args = {}) {
    const check = AuditorApp.checkBatchDispatch(args);
    if (!check.ok) return check;
    const record = {
      dispatch_id: `SIM-BATCH-${state.dispatches.length + 1}`,
      batch_name: check.batch_name,
      window_id: check.window_id,
      assignment: check.assignment,
      verified: true,
      simulated: true,
      note: "Simulated local batch dispatch only; no real compute was booked or billed.",
    };
    state.dispatches.push(record);
    return { ok: true, dispatch: record };
  }
}

function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderModeBar() {
  const badge = document.querySelector("#mode-badge");
  const detail = document.querySelector("#mode-detail");
  const exitBtn = document.querySelector("#btn-exit-replay");
  const graphHint = document.querySelector("#graph-hint");
  if (!badge || !detail) return;

  if (state.mode === "live") {
    const isCrossOrigin =
      typeof window !== "undefined" &&
      LIVE_PROVIDERS.some((p) => p.origin !== window.location.origin);
    badge.className = "mode-badge mode-live";
    badge.textContent = isCrossOrigin ? "LIVE CROSS-ORIGIN PROVIDERS" : "LIVE PROVIDER BRIDGES";
    const topologyLabel = isCrossOrigin ? "Live cross-origin" : "Live subpath-bridge";
    detail.textContent = `${topologyLabel} request-bound query to nsam78756-prog.github.io/three-green-lights/aurora-pod (aurora-pod) & nsam78756-prog.github.io/three-green-lights/boreal-grid (boreal-grid) · expected v1 · digest ${state.lastRequestDigest ? state.lastRequestDigest.slice(0, 12) + "…" : "pending"}`;
    if (exitBtn) exitBtn.hidden = true;
    if (graphHint) {
      graphHint.textContent = "Live mode: toggle GPUs or faults on the Aurora/Boreal tabs, then click Query Live Providers to verify live provider state.";
    }
  } else {
    badge.className = "mode-badge mode-replay";
    badge.textContent = state.faultInput ? "OFFLINE REPLAY LAB · FAULT LOCKED" : "OFFLINE REPLAY LAB (FIXTURES)";
    detail.textContent = state.faultInput
      ? "Viewing an offline fail-closed fault fixture. Click Exit Replay to return to live cross-origin provider queries."
      : "Deterministic local fixtures from commitment-core/fixtures.mjs (separate from live provider sites).";
    if (exitBtn) exitBtn.hidden = false;
    if (graphHint) {
      graphHint.textContent = state.faultInput
        ? "Fault fixture active — exit replay to resume interactive controls."
        : "Offline Replay mode: click any GPU slot node on the right to simulate drops locally.";
    }
  }
}

function renderVerdictBanner() {
  const banner = document.querySelector("#verdict-banner");
  const kicker = document.querySelector("#verdict-kicker");
  const title = document.querySelector("#verdict-title");
  const subtitle = document.querySelector("#verdict-subtitle");
  const seal = document.querySelector("#verifier-seal");
  const sealText = document.querySelector("#verifier-seal-text");
  if (!banner) return;

  const res = state.lastResult;
  const ver = state.lastVerification;
  const jobs = state.lastInput.jobs;
  const greenCount = Object.values(res.individual_green_lights || {}).filter(Boolean).length;

  if (!ver.verified) {
    banner.className = "verdict-banner state-infeasible";
    kicker.textContent = "ADVERSARIAL RED-TEAM TEST · UNVERIFIED CLAIM REJECTED";
    title.textContent = "FORGED PROOF CAUGHT BY INDEPENDENT VERIFIER";
    subtitle.textContent = `Claim rejected: verifier.mjs rebuilt the graph from raw checksummed snapshots and caught ${ver.errors.length} violation${ver.errors.length === 1 ? "" : "s"}. All allocation badges and simulated dispatch are blocked.`;
    seal.className = "verifier-seal seal-fail";
    sealText.textContent = "REJECTED · INVALID CLAIM";
    return;
  }

  seal.className = "verifier-seal seal-pass";
  sealText.textContent = `VERIFIED (${ver.checks.length}/${ver.checks.length} CHECKS)`;

  if (res.status === "INFEASIBLE") {
    banner.className = "verdict-banner state-infeasible";
    kicker.textContent = `${greenCount}/${jobs.length} INDIVIDUAL GREEN LIGHTS · ${state.mode.toUpperCase()} AUDIT`;
    title.textContent = `JOINTLY INFEASIBLE — ${res.hall_witness.human_summary.toUpperCase()}`;
    const leadPhrase =
      greenCount === jobs.length
        ? "Individually every job received a green light,"
        : `${greenCount} of ${jobs.length} jobs received an individual green light,`;
    subtitle.textContent = `${leadPhrase} yet Hall witness proves jobs [${res.hall_witness.job_ids.join(", ")}] only reach ${res.hall_witness.neighbor_slot_ids.length} distinct GPU slot(s): [${res.hall_witness.neighbor_slot_ids.join(", ")}].`;
  } else if (res.status === "FEASIBLE") {
    banner.className = "verdict-banner state-feasible";
    const churn = res.reassignment_diff?.churn_count ?? 0;
    kicker.textContent = `${greenCount}/${jobs.length} INDIVIDUAL GREEN LIGHTS · ${state.mode.toUpperCase()} AUDIT`;
    title.textContent = `VERIFIED FEASIBLE — ALL ${jobs.length} JOBS ASSIGNED EXCLUSIVELY`;
    subtitle.textContent = `Every job received a distinct, authorized opaque GPU slot token (reassignment diff: ${churn} moved, ${res.reassignment_diff?.kept?.length ?? 0} kept, ${res.reassignment_diff?.newly_assigned?.length ?? 0} newly assigned).`;
  } else {
    banner.className = "verdict-banner state-cannot";
    kicker.textContent = `FAIL-CLOSED INTEGRITY GATE · ${state.mode.toUpperCase()} AUDIT`;
    const codes = [...new Set([
      ...(res.reasons || []).map((r) => r.code),
      ...state.liveBindingErrors.map((e) => e.code),
    ])].join(", ");
    title.textContent = `CANNOT CONFIRM — ${codes}`;
    subtitle.textContent = "One or more provider snapshots failed integrity, authorization, version, TTL, completeness, or request-binding preconditions. Simulated dispatch is blocked; no global feasibility or infeasibility claim is made.";
  }
}

function renderJobsList() {
  const root = document.querySelector("#jobs-list");
  const toggleBtn = document.querySelector("#toggle-job4-btn");
  const resetBtn = document.querySelector("#reset-demo-btn");
  if (!root) return;

  const input = state.lastInput;
  const res = state.lastResult;
  const verified = state.lastVerification?.verified === true;
  const witnessJobs = new Set(verified && res.status === "INFEASIBLE" ? res.hall_witness?.job_ids || [] : []);
  const matchedAssignment = verified ? (res.assignment || res.partial_assignment || {}) : {};
  const locked = Boolean(state.faultInput);

  if (toggleBtn) {
    toggleBtn.textContent = state.includeJob4 ? "− Remove 4th Job (Smoke Test)" : "+ Add 4th Job (Smoke Test)";
    toggleBtn.disabled = locked;
  }
  if (resetBtn) {
    resetBtn.disabled = locked;
  }

  root.innerHTML = "";
  for (const job of input.jobs) {
    const green = verified && res.status !== "CANNOT_CONFIRM" && Boolean(res.individual_green_lights?.[job.job_id]);
    const inWitness = witnessJobs.has(job.job_id);
    const assignedSlot = matchedAssignment[job.job_id];
    const card = document.createElement("div");
    card.className = `job-card ${inWitness ? "in-witness" : verified && assignedSlot && res.status === "FEASIBLE" ? "is-matched" : ""}`;

    const quotesHtml = input.providerSnapshots
      .map((snap) => {
        const row = snap.job_eligibility?.find((r) => r.job_id === job.job_id);
        const count = row?.candidate_slot_tokens?.length ?? 0;
        const ok = snap.auth_status === "authorized" && !snap.timed_out && snap.complete === true && count > 0;
        return `<span class="quote-chip">${escapeHtml(snap.provider_id)}: ${ok ? `${count} slot${count === 1 ? "" : "s"}` : "0 / unconfirmed"}</span>`;
      })
      .join("");

    const relaxMeta = RELAXABLE_META[job.job_id];
    const relaxHtml = relaxMeta && !locked
      ? `<label class="relax-toggle"><input type="checkbox" data-relax-job="${job.job_id}" ${state.relaxedKernelPcie ? "checked" : ""}> ${escapeHtml(relaxMeta.label)}</label>`
      : "";

    const badgeText = !verified
      ? "UNVERIFIED"
      : res.status === "CANNOT_CONFIRM"
        ? "UNCONFIRMED"
        : green
          ? "● GREEN LIGHT"
          : "○ NO SLOT";

    const isCustom = job.job_id.startsWith("job-custom-");
    const removeBtnHtml = isCustom && !locked
      ? `<button type="button" class="job-remove-btn" data-remove-job="${escapeHtml(job.job_id)}">× Remove</button>`
      : "";

    card.innerHTML = `
      <div class="job-head">
        <span class="job-name">${escapeHtml(job.label)}</span>
        <div class="btn-row" style="align-items:center;">
          ${removeBtnHtml}
          <span class="green-badge ${green ? "green-on" : "green-off"}">${badgeText}</span>
        </div>
      </div>
      <div class="job-reqs">${job.requirements.min_vram_gb}G · ${escapeHtml(job.requirements.interconnect)} · ${escapeHtml(job.requirements.precision)} · ${escapeHtml(job.requirements.region)}</div>
      <div class="job-quotes">${quotesHtml}</div>
      ${verified && assignedSlot ? `<div class="job-reqs">${res.status === "FEASIBLE" ? "Assigned" : "Partial match (not dispatchable)"} → <strong>${escapeHtml(assignedSlot)}</strong></div>` : ""}
      ${relaxHtml}
    `;
    root.append(card);
  }
}

function renderBipartiteGraph() {
  const canvas = document.querySelector("#bipartite-canvas");
  const metricPill = document.querySelector("#graph-metric-pill");
  const callout = document.querySelector("#witness-callout");
  if (!canvas || !callout) return;

  const input = state.lastInput;
  const res = state.lastResult;
  const ver = state.lastVerification;

  // P1-2: Never display MATCHED / Verified Exclusive Allocation when verifier rejected the claim!
  if (!ver.verified) {
    metricPill.textContent = "VERIFICATION FAILED · REJECTED";
    const errs = ver.errors.map((e) => `<li><code>${escapeHtml(e)}</code></li>`).join("");
    canvas.innerHTML = `
      <svg viewBox="0 0 560 280" role="img" aria-label="Claim rejected by independent verifier">
        <rect x="24" y="34" width="512" height="212" rx="14" fill="#2a1219" stroke="#f43f5e" stroke-width="2.5" stroke-dasharray="6 5"/>
        <text x="280" y="114" text-anchor="middle" fill="#fda4af" font-size="18" font-weight="800" font-family="ui-monospace, monospace">CLAIM REJECTED BY INDEPENDENT VERIFIER</text>
        <text x="280" y="148" text-anchor="middle" fill="#e2e8f0" font-size="13" font-family="sans-serif">The claimed allocation violated raw snapshot constraints or exclusivity.</text>
        <text x="280" y="172" text-anchor="middle" fill="#e2e8f0" font-size="13" font-family="sans-serif">No allocation is displayed and simulated dispatch is blocked.</text>
      </svg>
    `;
    callout.className = "witness-callout callout-err";
    callout.innerHTML = `<strong>Rejected Forged/Invalid Claim (forensic view only):</strong><ul style="margin:6px 0 0;padding-left:18px;">${errs}</ul>`;
    return;
  }

  if (res.status === "CANNOT_CONFIRM") {
    metricPill.textContent = "FAIL-CLOSED · CANNOT_CONFIRM";
    const allReasons = [
      ...(res.reasons || []),
      ...state.liveBindingErrors,
    ];
    const reasonHtml = allReasons
      .map((r) => `<li><code>${escapeHtml(r.code)}</code> (${escapeHtml(r.provider_id || "batch")}): ${escapeHtml(r.detail)}</li>`)
      .join("");
    canvas.innerHTML = `
      <svg viewBox="0 0 560 280" role="img" aria-label="Verification halted due to snapshot precondition failure">
        <rect x="24" y="34" width="512" height="212" rx="14" fill="#1e293b" stroke="#f59e0b" stroke-width="2" stroke-dasharray="6 5"/>
        <text x="280" y="118" text-anchor="middle" fill="#fbbf24" font-size="18" font-weight="800" font-family="ui-monospace, monospace">CANNOT_CONFIRM (FAIL-CLOSED)</text>
        <text x="280" y="150" text-anchor="middle" fill="#cbd5e1" font-size="13" font-family="sans-serif">Graph withheld: untrusted, stale, or incomplete snapshot data must never</text>
        <text x="280" y="172" text-anchor="middle" fill="#cbd5e1" font-size="13" font-family="sans-serif">paint false green lights or claim global market infeasibility.</text>
      </svg>
    `;
    callout.className = "witness-callout callout-warn";
    callout.innerHTML = `<strong>Why confirmation stopped:</strong><ul style="margin:6px 0 0;padding-left:18px;">${reasonHtml}</ul>`;
    return;
  }

  const jobs = input.jobs;
  const providerList = state.mode === "live" ? LIVE_PROVIDERS : REPLAY_PROVIDERS;
  const activeSlotSet = new Set(res.graph?.slot_ids || []);
  const allSlots = providerList.flatMap((p) =>
    p.slots.map((s) => {
      const id = `${p.provider_id}::${s.token}`;
      const online =
        state.mode === "live"
          ? activeSlotSet.has(id) || input.providerSnapshots.some((snap) =>
              snap.provider_id === p.provider_id &&
              snap.job_eligibility.some((row) => row.candidate_slot_tokens.includes(s.token))
            )
          : Boolean(state.onlineReplaySlots[id]);
      return { id, provider: p.provider_id, token: s.token, tier: s.tier, online };
    })
  );

  const witnessJobs = new Set(res.hall_witness?.job_ids || []);
  const witnessSlots = new Set(res.hall_witness?.neighbor_slot_ids || []);
  const matchMap = res.assignment || res.partial_assignment || {};
  const adjacency = res.graph?.adjacency || {};

  const width = 560;
  const rowH = 62;
  const height = Math.max(310, Math.max(jobs.length, allSlots.length) * rowH + 54);
  const leftX = 24;
  const leftW = 174;
  const rightX = 336;
  const rightW = 200;

  const jobPos = new Map();
  jobs.forEach((j, idx) => {
    const y = 44 + idx * rowH;
    jobPos.set(j.job_id, { x: leftX, y, cy: y + 21 });
  });

  const slotPos = new Map();
  allSlots.forEach((s, idx) => {
    const y = 44 + idx * rowH;
    slotPos.set(s.id, { x: rightX, y, cy: y + 21 });
  });

  let edgesSvg = "";
  for (const job of jobs) {
    const from = jobPos.get(job.job_id);
    const candidates = adjacency[job.job_id] || [];
    for (const slotId of candidates) {
      const to = slotPos.get(slotId);
      if (!to) continue;
      const isMatched = matchMap[job.job_id] === slotId;
      const isWitnessEdge = witnessJobs.has(job.job_id) && witnessSlots.has(slotId);
      const stroke = isMatched ? "#10b981" : isWitnessEdge ? "#f43f5e" : "#475569";
      const strokeW = isMatched ? 3.2 : isWitnessEdge ? 2.2 : 1.3;
      const dash = isMatched ? "" : isWitnessEdge ? 'stroke-dasharray="5 4"' : "";
      edgesSvg += `<line x1="${from.x + leftW}" y1="${from.cy}" x2="${to.x}" y2="${to.cy}" stroke="${stroke}" stroke-width="${strokeW}" ${dash} opacity="${isMatched || isWitnessEdge ? 0.95 : 0.45}"/>`;
    }
  }

  let jobsSvg = "";
  for (const job of jobs) {
    const p = jobPos.get(job.job_id);
    const inW = witnessJobs.has(job.job_id);
    const matched = Boolean(matchMap[job.job_id]) && res.status === "FEASIBLE";
    const stroke = inW ? "#f43f5e" : matched ? "#10b981" : "#64748b";
    const fill = inW ? "#2a1219" : matched ? "#0d2821" : "#1e293b";
    jobsSvg += `
      <g>
        <rect x="${p.x}" y="${p.y}" width="${leftW}" height="42" rx="10" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>
        <circle cx="${p.x + 14}" cy="${p.cy}" r="4.5" fill="${res.individual_green_lights?.[job.job_id] ? "#10b981" : "#64748b"}"/>
        <text x="${p.x + 26}" y="${p.y + 18}" fill="#f8fafc" font-size="12" font-weight="700" font-family="sans-serif">${escapeHtml(job.label)}</text>
        <text x="${p.x + 26}" y="${p.y + 33}" fill="#94a3b8" font-size="10" font-family="ui-monospace, monospace">${job.requirements.min_vram_gb}G · ${escapeHtml(job.requirements.interconnect)}</text>
      </g>
    `;
  }

  let slotsSvg = "";
  const clickable = state.mode === "replay" && !state.faultInput;
  for (const slot of allSlots) {
    const p = slotPos.get(slot.id);
    const inW = witnessSlots.has(slot.id);
    const usedBy = Object.entries(matchMap).find(([, s]) => s === slot.id)?.[0];
    const provColor = slot.provider.startsWith("aurora") ? "#38bdf8" : "#2dd4bf";
    const stroke = !slot.online ? "#475569" : inW ? "#f43f5e" : usedBy && res.status === "FEASIBLE" ? "#10b981" : provColor;
    const fill = !slot.online ? "#0f172a" : inW ? "#2a1219" : "#1e293b";
    const opacity = slot.online ? "1" : "0.45";
    const statusLabel = slot.online
      ? slot.tier
      : state.mode === "live"
        ? "NOT ELIGIBLE / OFFLINE"
        : "OFFLINE (click to restore)";
    slotsSvg += `
      <g class="${clickable ? "svg-slot-node" : ""}" ${clickable ? `data-slot-toggle="${escapeHtml(slot.id)}"` : ""} opacity="${opacity}">
        <rect x="${p.x}" y="${p.y}" width="${rightW}" height="42" rx="10" fill="${fill}" stroke="${stroke}" stroke-width="1.8" ${slot.online ? "" : 'stroke-dasharray="4 3"'}/>
        <text x="${p.x + 12}" y="${p.y + 18}" fill="${slot.online ? "#f8fafc" : "#94a3b8"}" font-size="11.5" font-weight="700" font-family="ui-monospace, monospace">${escapeHtml(slot.id)}</text>
        <text x="${p.x + 12}" y="${p.y + 33}" fill="#94a3b8" font-size="10" font-family="sans-serif">${escapeHtml(statusLabel)}</text>
      </g>
    `;
  }

  canvas.innerHTML = `
    <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Bipartite commitment graph">
      <text x="${leftX}" y="24" fill="#94a3b8" font-size="10.5" font-weight="700" font-family="ui-monospace, monospace">LAB JOBS</text>
      <text x="${rightX}" y="24" fill="#94a3b8" font-size="10.5" font-weight="700" font-family="ui-monospace, monospace">${clickable ? "OPAQUE SLOTS (CLICK TO DROP)" : "LIVE OPAQUE PROVIDER SLOTS"}</text>
      ${edgesSvg}
      ${jobsSvg}
      ${slotsSvg}
    </svg>
  `;

  if (res.status === "INFEASIBLE") {
    const w = res.hall_witness;
    const vc = res.proof?.vertex_cover;
    metricPill.textContent = `|S| = ${w.job_ids.length} > |N(S)| = ${w.neighbor_slot_ids.length}`;
    callout.className = "witness-callout callout-err";
    callout.innerHTML = `
      <strong>Hall Conflict Witness:</strong>
      Subset <code>S = {${w.job_ids.join(", ")}}</code> (${w.job_ids.length} jobs) only connects to
      <code>N(S) = {${w.neighbor_slot_ids.join(", ")}}</code> (${w.neighbor_slot_ids.length} distinct GPUs) → short by <strong>${w.deficiency}</strong>.
      <br><span class="small">Dual Kőnig vertex cover size = ${res.max_matching_size} (equal to maximum matching size; jobs: [${(vc?.job_ids || []).join(", ")}], slots: [${(vc?.slot_ids || []).join(", ")}]).</span>
    `;
  } else {
    const diff = res.reassignment_diff;
    metricPill.textContent = `MATCHED ${res.max_matching_size}/${jobs.length} · CHURN ${diff?.churn_count ?? 0}`;
    callout.className = "witness-callout callout-ok";
    const lines = res.assignment_list
      .map((e) => `<code>${escapeHtml(e.job_id)}</code> → <code>${escapeHtml(e.slot_id)}</code>`)
      .join(" &nbsp;|&nbsp; ");
    callout.innerHTML = `
      <strong>Verified Exclusive Allocation:</strong> ${lines}
      <br><span class="small">Reassignment diff: ${diff.kept.length} kept, ${diff.moved.length} moved, ${diff.newly_assigned.length} newly assigned.</span>
    `;
  }
}

function renderVerifierPanel() {
  const list = document.querySelector("#verifier-checks");
  if (!list) return;
  const ver = state.lastVerification;
  list.innerHTML = "";
  for (const chk of ver.checks) {
    const li = document.createElement("li");
    li.className = chk.ok ? "chk-pass" : "chk-fail";
    li.innerHTML = `
      <span class="chk-icon">${chk.ok ? "✓" : "✗"}</span>
      <div><strong>${escapeHtml(chk.id)}</strong> — ${escapeHtml(chk.detail)}</div>
    `;
    list.append(li);
  }
}

function renderScenarios() {
  const root = document.querySelector("#scenario-buttons");
  if (!root) return;
  root.innerHTML = "";
  for (const sc of SCENARIO_CATALOG) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `scenario-btn ${state.mode === "replay" && state.activeScenarioId === sc.id && !state.forgedClaim ? "active" : ""}`;
    btn.setAttribute("data-scenario-id", sc.id);
    btn.innerHTML = `<strong>${escapeHtml(sc.title)}</strong><span>${escapeHtml(sc.desc)}</span>`;
    root.append(btn);
  }
}

function renderProofBundle() {
  const pre = document.querySelector("#proof-json");
  if (!pre) return;
  // P1-3: Export self-contained whitelisted input + claimedResult for independent round-trip replay.
  const bundle = {
    protocol: "three-green-lights/v1",
    mode: state.mode,
    scenario_id: state.activeScenarioId,
    request_id: state.lastRequestId,
    request_digest: state.lastRequestDigest,
    input: {
      jobs: state.lastInput.jobs,
      providerSnapshots: state.lastInput.providerSnapshots,
      expectedVersions: state.lastInput.expectedVersions,
      nowIso: state.lastInput.nowIso,
      ...(state.lastInput.previousAssignment ? { previousAssignment: state.lastInput.previousAssignment } : {}),
    },
    claimedResult: state.lastResult,
    advisory_verifier_output: state.lastVerification,
  };
  const serialized = JSON.stringify(bundle, null, 2);
  pre.textContent = serialized;
  try {
    localStorage.setItem(LATEST_BUNDLE_KEY, serialized);
  } catch {
    // Ignore storage quota issues.
  }
}

const TOUR_STEPS = [
  {
    title: "1. Live Paradox — Three Green Lights, Two GPUs",
    desc: "Queries both live provider bridges (Aurora GPU Pod & Boreal Compute Grid). Every job passes individually, yet the Hall witness proves |S| = 3 > |N(S)| = 2 and Kőnig vertex cover certifies no larger matching exists.",
    run: async () => {
      state.relaxedKernelPcie = false;
      state.includeJob4 = false;
      state.customJobs = [];
      state.previousAssignment = null;
      await probePeers();
      await AuditorApp.queryLiveProviders();
    },
  },
  {
    title: "2. One-Constraint Relaxation Rescue (Live Re-Query)",
    desc: "Allows PCIe interconnect on Kernel Bench, sends a fresh request_digest to both providers, unlocks aurora-pod::tok-a2, and flips to VERIFIED FEASIBLE (3 distinct GPUs).",
    run: async () => {
      state.mode = "live";
      await AuditorApp.applyRelaxation("job-kernel-bench", "relax-interconnect", true);
    },
  },
  {
    title: "3. Solver-Independent Verifier Catches a Forged Claim",
    desc: "Injects a forged FEASIBLE proof that secretly assigns all jobs to aurora-pod::tok-a1. verifier.mjs rebuilds the graph from raw snapshots without importing matcher.mjs and rejects the lie.",
    run: async () => {
      AuditorApp.injectForgedFeasibleClaim();
    },
  },
  {
    title: "4. Fail-Closed Integrity on Revoked Authorization",
    desc: "Replays an AUTH_REVOKED snapshot: the system refuses to paint false green lights, blocks simulated dispatch, and outputs CANNOT_CONFIRM. You can also test live revocation on the Boreal Grid page!",
    run: async () => {
      AuditorApp.loadScenario("fault_auth_revoked");
    },
  },
];

function renderTourBanner() {
  const banner = document.querySelector("#tour-banner");
  if (!banner) return;
  if (state.tourIndex < 0 || state.tourIndex >= TOUR_STEPS.length) {
    banner.hidden = true;
    return;
  }
  const step = TOUR_STEPS[state.tourIndex];
  banner.hidden = false;
  document.querySelector("#tour-step-badge").textContent = `STEP ${state.tourIndex + 1} / ${TOUR_STEPS.length}`;
  document.querySelector("#tour-step-title").textContent = step.title;
  document.querySelector("#tour-step-desc").textContent = step.desc;
  document.querySelector("#tour-prev").disabled = state.tourIndex === 0;
  document.querySelector("#tour-next").textContent =
    state.tourIndex === TOUR_STEPS.length - 1 ? "Restart Live Paradox ↻" : "Next Step →";
}

async function goToTourStep(idx) {
  state.tourIndex = idx;
  renderTourBanner();
  if (idx >= 0 && idx < TOUR_STEPS.length) {
    await TOUR_STEPS[idx].run();
    renderTourBanner();
  }
}

function renderAll() {
  if (typeof document === "undefined") return;
  renderModeBar();
  renderTourBanner();
  renderVerdictBanner();
  renderJobsList();
  renderBipartiteGraph();
  renderVerifierPanel();
  renderScenarios();
  renderProofBundle();
}

async function probePeers() {
  if (typeof fetch === "undefined") return;
  const peers = [
    { id: "peer-aurora", url: `${LIVE_PROVIDERS[0].baseUrl}/agent-manifest.json` },
    { id: "peer-boreal", url: `${LIVE_PROVIDERS[1].baseUrl}/agent-manifest.json` },
  ];
  for (const peer of peers) {
    const el = document.querySelector(`#${peer.id}`);
    if (!el) continue;
    try {
      const resp = await fetch(peer.url, { mode: "cors" });
      el.classList.remove("online", "offline");
      el.classList.add(resp.ok ? "online" : "offline");
    } catch {
      el.classList.remove("online", "offline");
      el.classList.add("offline");
    }
  }
}

function bindEvents() {
  if (typeof document === "undefined") return;
  document.addEventListener("click", (event) => {
    const removeJob = event.target.closest("[data-remove-job]");
    if (removeJob) {
      AuditorApp.removeCustomJob(removeJob.getAttribute("data-remove-job"));
      return;
    }
    const slotNode = event.target.closest("[data-slot-toggle]");
    if (slotNode) {
      AuditorApp.toggleReplaySlot(slotNode.getAttribute("data-slot-toggle"));
      return;
    }
    const scBtn = event.target.closest("[data-scenario-id]");
    if (scBtn) {
      AuditorApp.loadScenario(scBtn.getAttribute("data-scenario-id"));
      return;
    }
    if (event.target.id === "btn-judge-tour") {
      goToTourStep(0);
      return;
    }
    if (event.target.id === "tour-prev") {
      if (state.tourIndex > 0) goToTourStep(state.tourIndex - 1);
      return;
    }
    if (event.target.id === "tour-next") {
      goToTourStep((state.tourIndex + 1) % TOUR_STEPS.length);
      return;
    }
    if (event.target.id === "tour-close") {
      state.tourIndex = -1;
      renderTourBanner();
      return;
    }
    if (event.target.id === "btn-query-live" || event.target.id === "btn-exit-replay") {
      probePeers();
      AuditorApp.queryLiveProviders();
      return;
    }
    if (event.target.id === "toggle-job4-btn") {
      AuditorApp.toggleJob4();
      return;
    }
    if (event.target.id === "reset-demo-btn") {
      AuditorApp.resetConstraints();
      return;
    }
    if (event.target.id === "forge-proof-btn") {
      AuditorApp.injectForgedFeasibleClaim();
      return;
    }
    if (event.target.id === "copy-bundle-btn") {
      const pre = document.querySelector("#proof-json");
      if (pre && navigator.clipboard) {
        navigator.clipboard.writeText(pre.textContent).then(() => {
          event.target.textContent = "Copied!";
          setTimeout(() => { event.target.textContent = "Copy JSON"; }, 1400);
        }).catch(() => {});
      }
      return;
    }
    if (event.target.id === "download-bundle-btn") {
      const pre = document.querySelector("#proof-json");
      if (pre) {
        const blob = new Blob([pre.textContent], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `commitment-proof-${state.activeScenarioId}.json`;
        a.click();
        URL.revokeObjectURL(url);
      }
    }
  });

  document.addEventListener("change", (event) => {
    const relax = event.target.closest("[data-relax-job]");
    if (relax) {
      AuditorApp.applyRelaxation(relax.getAttribute("data-relax-job"), "relax-interconnect", relax.checked);
    }
  });

  document.addEventListener("submit", (event) => {
    if (event.target.id === "custom-job-form") {
      event.preventDefault();
      const labelEl = document.querySelector("#cj-label");
      const vramEl = document.querySelector("#cj-vram");
      const linkEl = document.querySelector("#cj-link");
      if (labelEl?.value.trim()) {
        AuditorApp.addCustomJob({
          label: labelEl.value,
          min_vram_gb: Number(vramEl?.value || 48),
          interconnect: linkEl?.value || "any",
        });
        labelEl.value = "";
      }
    }
  });
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", () => {
    bindEvents();
    // Respect §3.2 consent-before-contact: do not contact partner origins on initial load.
    // Start in Offline Replay Lab; clicking "Query Live Providers" explicitly initiates cross-origin RPC.
    AuditorApp.loadScenario("paradox_three_green_two_gpus");
  });
}
