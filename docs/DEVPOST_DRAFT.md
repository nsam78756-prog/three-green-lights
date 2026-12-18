# Devpost Submission Draft — Three Green Lights, Two GPUs

> **Author note**: Draft engineering notes to personalize in your own words before submitting on Devpost. Confirm live HTTPS deployment and participant-narrated video (< 2 minutes) before submission.

## Project Title
**Three Green Lights, Two GPUs — Verifiable Cross-Site Resource Commitments on the Open Agentic Web**

## Tagline (under 140 chars)
Catch hidden cross-provider GPU conflicts in the browser with bipartite matching, Hall conflict witnesses, and a solver-independent verifier.

## Problem
In multi-job GPU scheduling (such as AWS EC2 Capacity Blocks and Kubernetes Kueue all-or-nothing gang scheduling), a lab needs multiple exclusive GPU slots simultaneously for the same time window. Querying independent compute providers one job at a time can return a **"Green Light"** for every job individually—yet simultaneous launch still fails when all three jobs share only two distinct eligible GPUs.

## What It Does
**Three Green Lights, Two GPUs** is a browser-native, three-site Open Agentic Web prototype:
1. **Two Independent Provider Agentic Websites (`Aurora GPU Pod` & `Boreal Compute Grid`)**:
   - Each publishes a standard Open Agentic Web `agent-manifest.json`, resolved Neuro SAN `.network.json`, CORS headers, origin-checked Action Bridge (`bridge/action-bridge.html`), and a request-bound cross-origin commitment RPC bridge.
   - Minimal-disclosure wire schema: returns opaque per-provider slot tokens (`tok-a1`, `tok-b1`, etc.), version stamps, declared TTL/authorization/completeness flags, and canonical unkeyed SHA-256 checksums—no hostnames or pricing fields.
   - Live fault toggles let judges revoke authorization, truncate candidate lists (`complete: false`), bump snapshot versions, expire TTLs, simulate timeouts, or corrupt checksums on the provider site itself and observe the Auditor fail closed live.
2. **Joint Commitment Auditor (`Commitment Auditor`)**:
   - Clearly separates **Live Cross-Origin Providers** (live bridge RPC with canonical `request_digest` binding and pre-agreed expected versions) from **Offline Replay Lab** (4 demo flows + 6 fail-closed faults; core test suite covers all 10 faults).
   - Connects to both partner networks via Open Agentic Web peer links with browser consent cards and BYOK (keys go only to the visitor's chosen LLM router, never to partner sites).
   - Runs a zero-dependency deterministic engine (`packages/commitment-core/`) computing maximum bipartite matching with minimum-churn reassignment, compact **Hall conflict witnesses** (`|S| > |N(S)|`), and dual **Kőnig vertex covers** of size equal to the maximum matching.
3. **Solver-Independent Verifier (`verifier.mjs`)**:
   - Imports zero solver code from `matcher.mjs` (shares `schema.mjs` validation).
   - Independently rebuilds edges from raw checksummed snapshots to check matching feasibility, lower/upper cardinality bounds, Hall neighborhoods, or `CANNOT_CONFIRM` refusal codes.
   - Exports self-contained JSON proof bundles (`input` + `claimedResult`) that any third party can independently re-verify, plus a one-click **"Forge Fake 'Feasible' Proof"** red-team button.

## Explicit Boundaries & Limitations
- Unkeyed canonical SHA-256 checksums detect tampering and bind replays against declared timestamps on a fixed demo clock; they do not authenticate a remote provider against simultaneous payload+checksum replacement or lock inventory prior to explicit booking.
- Hall witnesses are compact proofs of `|S| > |N(S)|` on the audited snapshots, not claimed to be globally unique-minimal; `verifier.mjs` does not independently certify global minimum-churn optimality.
- All pools, slot tokens, and batch dispatches are synthetic static demo data.
