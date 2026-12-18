// Aurora GPU Pod (Provider Alpha) — Independent Open Agentic Website.
// Minimal-disclosure wire format: exports ONLY opaque slot tokens, version stamps,
// TTL, authorization/completeness flags, and canonical SHA-256 checksums.
import { computeSnapshotDigest, signSnapshot } from "./core/schema.mjs";

const STORAGE_KEY = "aurora_pod_state_v1";

export const DEFAULT_WINDOW_ID = "2027-01-15T14:00Z/2h";
export const BASE_NOW_ISO = "2026-12-19T01:30:00Z";
export const DEFAULT_ISSUED_AT = "2026-12-19T01:00:00Z";
export const DEFAULT_EXPIRES_AT = "2026-12-19T04:00:00Z";
export const EXPIRED_AT = "2026-12-19T01:15:00Z";

export const DEFAULT_JOBS = [
  {
    job_id: "job-vision-eval",
    label: "Vision Eval",
    requirements: { min_vram_gb: 80, interconnect: "nvlink", precision: "bf16", region: "us-east" },
  },
  {
    job_id: "job-rlhf-rollout",
    label: "RLHF Rollout",
    requirements: { min_vram_gb: 80, interconnect: "nvlink", precision: "bf16", region: "us-east" },
  },
  {
    job_id: "job-kernel-bench",
    label: "Kernel Bench",
    requirements: { min_vram_gb: 80, interconnect: "nvlink", precision: "bf16", region: "us-east" },
  },
];

// Synthetic local demo pool — never exports hostnames or pricing.
export const DEMO_POOL = [
  {
    slot_token: "tok-a1",
    tier_label: "80 GB · NVLink · BF16 · us-east",
    vram_gb: 80,
    interconnect: "nvlink",
    precisions: ["bf16", "fp16", "fp8"],
    region: "us-east",
  },
  {
    slot_token: "tok-a2",
    tier_label: "80 GB · PCIe · BF16 · us-east",
    vram_gb: 80,
    interconnect: "pcie",
    precisions: ["bf16", "fp16", "fp8"],
    region: "us-east",
  },
  {
    slot_token: "tok-a3",
    tier_label: "48 GB · PCIe · FP16/BF16 · us-east",
    vram_gb: 48,
    interconnect: "pcie",
    precisions: ["bf16", "fp16", "fp8"],
    region: "us-east",
  },
];

function defaultState() {
  return {
    onlineSlots: {
      "tok-a1": true,
      "tok-a2": true,
      "tok-a3": true,
    },
    auth_status: "authorized",
    complete: true,
    timed_out: false,
    snapshot_version: "v1",
    expired_ttl: false,
    tamper_digest: false,
    storage_error: false,
    holds: [],
  };
}

function failClosedStorageState() {
  return {
    ...defaultState(),
    auth_status: "revoked",
    complete: false,
    storage_error: true,
  };
}

function loadState() {
  if (typeof localStorage === "undefined") {
    return defaultState();
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return failClosedStorageState();
    return {
      ...defaultState(),
      ...parsed,
      onlineSlots: { ...defaultState().onlineSlots, ...(parsed.onlineSlots || {}) },
      holds: Array.isArray(parsed.holds) ? parsed.holds : [],
      storage_error: false,
    };
  } catch {
    // Fail closed if browser storage read or JSON parse throws — never fall back to authorized.
    return failClosedStorageState();
  }
}

function saveState(state) {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...state, storage_error: false }));
  } catch {
    // Ignore write failures; subsequent reads remain guarded.
  }
}

function slotMatchesJob(slot, req = {}) {
  const minVram = Number(req.min_vram_gb ?? 48);
  if (slot.vram_gb < minVram) return false;
  if (req.interconnect && req.interconnect !== "any" && slot.interconnect !== req.interconnect) {
    return false;
  }
  if (req.precision && req.precision !== "any" && !slot.precisions.includes(req.precision)) {
    return false;
  }
  if (req.region && req.region !== "any" && slot.region !== req.region) {
    return false;
  }
  return true;
}

export class AuroraProvider {
  static PROVIDER_ID = "aurora-pod";
  static PROVIDER_NAME = "Aurora GPU Pod";

  static getState() {
    return loadState();
  }

  static updateState(patch) {
    const next = { ...loadState(), ...patch };
    saveState(next);
    return next;
  }

  static resetState() {
    const next = defaultState();
    saveState(next);
    return next;
  }

  static getPublicStatus() {
    const st = loadState();
    const heldSet = new Set(st.holds.filter((h) => h.window_id === DEFAULT_WINDOW_ID).map((h) => h.slot_token));
    const onlineCount = Object.entries(st.onlineSlots).filter(([tok, on]) => on && !heldSet.has(tok)).length;
    return {
      provider_id: AuroraProvider.PROVIDER_ID,
      provider_name: AuroraProvider.PROVIDER_NAME,
      window_id: DEFAULT_WINDOW_ID,
      snapshot_version: st.snapshot_version,
      auth_status: st.auth_status,
      complete: st.complete,
      timed_out: st.timed_out,
      expired_ttl: st.expired_ttl,
      tamper_digest: st.tamper_digest,
      storage_error: st.storage_error,
      available_slot_count: onlineCount,
      disclosure_policy: "Minimal-disclosure wire schema: opaque per-provider slot tokens only; no hostnames or pricing fields.",
      demo_holds_count: st.holds.length,
    };
  }

  static querySlotCommitments(args = {}) {
    const st = loadState();
    const windowId = args.window_id || DEFAULT_WINDOW_ID;
    const jobs = Array.isArray(args.jobs) && args.jobs.length ? args.jobs : DEFAULT_JOBS;
    const heldForWindow = new Set(st.holds.filter((h) => h.window_id === windowId).map((h) => h.slot_token));

    const jobEligibility = jobs.map((job) => {
      if (st.auth_status !== "authorized" || st.timed_out || st.storage_error) {
        return {
          job_id: job.job_id,
          individual_green_light: false,
          candidate_slot_tokens: [],
        };
      }
      const tokens = [];
      for (const slot of DEMO_POOL) {
        if (!st.onlineSlots[slot.slot_token] || heldForWindow.has(slot.slot_token)) continue;
        if (slotMatchesJob(slot, job.requirements)) {
          tokens.push(slot.slot_token);
        }
      }
      const exportedTokens = st.complete ? tokens : tokens.slice(0, Math.max(0, tokens.length - 1));
      return {
        job_id: job.job_id,
        individual_green_light: exportedTokens.length > 0,
        candidate_slot_tokens: exportedTokens,
      };
    });

    const unsigned = {
      schema_version: "commitment-snapshot/v1",
      provider_id: AuroraProvider.PROVIDER_ID,
      provider_name: AuroraProvider.PROVIDER_NAME,
      window_id: windowId,
      snapshot_version: st.snapshot_version,
      issued_at: DEFAULT_ISSUED_AT,
      expires_at: st.expired_ttl ? EXPIRED_AT : DEFAULT_EXPIRES_AT,
      auth_status: st.auth_status,
      complete: st.complete,
      timed_out: st.timed_out,
      job_eligibility: jobEligibility,
    };

    const checksummed = signSnapshot(unsigned);
    if (st.tamper_digest && checksummed.integrity && typeof checksummed.integrity.digest === "string") {
      const first = checksummed.integrity.digest[0] === "f" ? "0" : "f";
      checksummed.integrity = {
        ...checksummed.integrity,
        digest: first + checksummed.integrity.digest.slice(1),
      };
    }
    return checksummed;
  }

  // Request-bound response envelope (keeps inner commitment-snapshot/v1 strictly pure).
  static queryCommitmentEnvelope(args = {}) {
    const window_id = args.window_id || DEFAULT_WINDOW_ID;
    const jobs = Array.isArray(args.jobs) && args.jobs.length ? args.jobs : DEFAULT_JOBS;
    const request_digest = computeSnapshotDigest({ window_id, jobs });
    const snapshot = AuroraProvider.querySlotCommitments({ window_id, jobs });
    return {
      envelope_version: "commitment-response-envelope/v1",
      request_id: typeof args.request_id === "string" ? args.request_id : null,
      request_digest,
      provider_id: AuroraProvider.PROVIDER_ID,
      snapshot,
    };
  }

  static checkDemoHold(args = {}) {
    const st = loadState();
    const windowId = args.window_id || DEFAULT_WINDOW_ID;
    if (st.storage_error || st.auth_status !== "authorized") {
      return { ok: false, reason: "Authorization is currently revoked or storage failed closed on Aurora GPU Pod." };
    }
    if (st.timed_out || st.expired_ttl) {
      return { ok: false, reason: "Provider snapshot is expired or timed out; hold refused." };
    }
    const slot = DEMO_POOL.find((s) => s.slot_token === args.slot_token);
    if (!slot) {
      return { ok: false, reason: `Unknown opaque slot token "${args.slot_token}".` };
    }
    if (!st.onlineSlots[slot.slot_token]) {
      return { ok: false, reason: `Slot "${slot.slot_token}" is currently offline.` };
    }
    if (st.holds.some((h) => h.window_id === windowId && h.slot_token === slot.slot_token)) {
      return { ok: false, reason: `Slot "${slot.slot_token}" is already held for window ${windowId}.` };
    }
    if (args.expected_version && args.expected_version !== st.snapshot_version) {
      return {
        ok: false,
        reason: `Snapshot version mismatch: expected ${args.expected_version}, current is ${st.snapshot_version}.`,
      };
    }
    const knownJob = DEFAULT_JOBS.find((j) => j.job_id === args.job_id);
    const reqs = args.requirements || knownJob?.requirements;
    if (reqs && !slotMatchesJob(slot, reqs)) {
      return {
        ok: false,
        reason: `Slot "${slot.slot_token}" (${slot.tier_label}) does not satisfy requirements for ${args.job_id}.`,
      };
    }
    return {
      ok: true,
      slot_token: slot.slot_token,
      job_id: String(args.job_id || ""),
      window_id: windowId,
      snapshot_version: st.snapshot_version,
    };
  }

  static lockDemoHold(args = {}) {
    const check = AuroraProvider.checkDemoHold(args);
    if (!check.ok) return check;
    const st = loadState();
    const hold = {
      hold_id: `HOLD-AURORA-${st.holds.length + 1}`,
      job_id: check.job_id,
      slot_token: check.slot_token,
      window_id: check.window_id,
      snapshot_version: check.snapshot_version,
      simulated: true,
      note: "Simulated local demo hold (excludes slot from subsequent demo queries on this origin until reset; no real GPU booked).",
    };
    st.holds.push(hold);
    saveState(st);
    return { ok: true, hold };
  }
}

function renderPage() {
  if (typeof document === "undefined") return;
  const slotsRoot = document.querySelector("#slot-list");
  const snapshotPre = document.querySelector("#snapshot-preview");
  const statusPill = document.querySelector("#provider-health-pill");
  if (!slotsRoot || !snapshotPre) return;

  const st = AuroraProvider.getState();
  const heldSet = new Set(st.holds.filter((h) => h.window_id === DEFAULT_WINDOW_ID).map((h) => h.slot_token));
  const snapshot = AuroraProvider.querySlotCommitments();

  if (statusPill) {
    const ok = !st.storage_error && st.auth_status === "authorized" && st.complete && !st.timed_out && !st.expired_ttl && !st.tamper_digest;
    statusPill.textContent = ok
      ? `AUTHORIZED · ${st.snapshot_version} · COMPLETE`
      : `FAULT ACTIVE · ${st.snapshot_version}`;
    statusPill.className = `pill ${ok ? "pill-ok" : "pill-warn"}`;
  }

  slotsRoot.innerHTML = "";
  for (const slot of DEMO_POOL) {
    const online = Boolean(st.onlineSlots[slot.slot_token]);
    const held = heldSet.has(slot.slot_token);
    const card = document.createElement("div");
    card.className = `slot-card ${online && !held ? "online" : "offline"}`;

    const head = document.createElement("div");
    head.className = "slot-head";
    const strong = document.createElement("strong");
    strong.textContent = slot.slot_token;
    const badge = document.createElement("span");
    badge.className = `badge ${online && !held ? "badge-ok" : "badge-err"}`;
    badge.textContent = held ? "HELD (SIM)" : online ? "ONLINE" : "OFFLINE";
    head.append(strong, badge);

    const meta = document.createElement("div");
    meta.className = "slot-meta";
    meta.textContent = slot.tier_label;

    const priv = document.createElement("div");
    priv.className = "slot-private";
    priv.textContent = "Wire schema exports opaque token only (no hostnames or pricing fields)";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn-secondary";
    btn.setAttribute("data-toggle-slot", slot.slot_token);
    btn.textContent = online ? "Take Slot Offline" : "Restore Slot Online";

    card.append(head, meta, priv, btn);
    slotsRoot.append(card);
  }

  for (const [id, checked] of [
    ["fault-auth", st.auth_status !== "authorized"],
    ["fault-incomplete", !st.complete],
    ["fault-version", st.snapshot_version !== "v1"],
    ["fault-tamper", st.tamper_digest],
    ["fault-expired", st.expired_ttl],
    ["fault-timeout", st.timed_out],
  ]) {
    const el = document.querySelector(`#${id}`);
    if (el) el.checked = checked;
  }

  snapshotPre.textContent = JSON.stringify(snapshot, null, 2);
}

function bindEvents() {
  if (typeof document === "undefined") return;
  document.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-toggle-slot]");
    if (btn) {
      const tok = btn.getAttribute("data-toggle-slot");
      const st = AuroraProvider.getState();
      st.onlineSlots[tok] = !st.onlineSlots[tok];
      AuroraProvider.updateState({ onlineSlots: st.onlineSlots });
      renderPage();
    }
    if (event.target.id === "reset-provider") {
      AuroraProvider.resetState();
      renderPage();
    }
  });

  const bindToggle = (id, updater) => {
    const el = document.querySelector(`#${id}`);
    if (!el) return;
    el.addEventListener("change", () => {
      AuroraProvider.updateState(updater(el.checked));
      renderPage();
    });
  };

  bindToggle("fault-auth", (c) => ({ auth_status: c ? "revoked" : "authorized" }));
  bindToggle("fault-incomplete", (c) => ({ complete: !c }));
  bindToggle("fault-version", (c) => ({ snapshot_version: c ? "v2" : "v1" }));
  bindToggle("fault-tamper", (c) => ({ tamper_digest: c }));
  bindToggle("fault-expired", (c) => ({ expired_ttl: c }));
  bindToggle("fault-timeout", (c) => ({ timed_out: c }));
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", () => {
    bindEvents();
    renderPage();
  });
}
