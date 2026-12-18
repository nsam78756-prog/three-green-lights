# Devpost Submission Draft — Three Green Lights, Two GPUs

> **Author note**: Personalized engineering notes ready for Devpost submission. All live URLs below are deployed and verified on GitHub Pages HTTPS. Add your <2-minute participant-narrated YouTube demo video URL and upload the 4 screenshots in `docs/screenshots/`.

## Links to Paste on Devpost
- **Live Open Agentic Website (Primary URL)**: `https://nsam78756-prog.github.io/three-green-lights/`
- **Standalone Third-Party Proof Verifier**: `https://nsam78756-prog.github.io/three-green-lights/verify.html`
- **Partner Site 1 — Aurora GPU Pod**: `https://nsam78756-prog.github.io/three-green-lights/aurora-pod/`
- **Partner Site 2 — Boreal Compute Grid**: `https://nsam78756-prog.github.io/three-green-lights/boreal-grid/`
- **Public GitHub Repository (MIT License)**: `https://github.com/nsam78756-prog/three-green-lights`
- **Public HTTPS Official Conformance CI Run (PASS)**: `https://github.com/nsam78756-prog/three-green-lights/actions/runs/50366442701`
- **Devpost Gallery Screenshots**: `docs/screenshots/01-paradox-hall-witness.png`, `02-relaxed-feasible.png`, `03-live-remote-revoke.png`, `04-standalone-verifier-tamper.png`

## Project Title
**Three Green Lights, Two GPUs — Verifiable Cross-Site Resource Commitments on the Open Agentic Web**

## Tagline (under 140 chars)
Catch hidden cross-provider GPU conflicts in the browser with bipartite matching, Hall conflict witnesses, and a solver-independent verifier.

## Problem
In multi-job GPU scheduling (such as AWS EC2 Capacity Blocks and Kubernetes Kueue all-or-nothing gang scheduling), a lab needs multiple exclusive GPU slots simultaneously for the same time window. Querying independent compute providers one job at a time can return a **"Green Light"** for every job individually—yet simultaneous launch still fails when all three jobs share only two distinct eligible GPUs.

## What It Does
**Three Green Lights, Two GPUs** is a live, three-site Open Agentic Web application and reusable MIT-licensed verification library:
1. **Two Independent Provider Agentic Websites (`Aurora GPU Pod` & `Boreal Compute Grid`)**:
   - Each publishes a standard Open Agentic Web `agent-manifest.json`, resolved Neuro SAN `.network.json`, CORS (`Access-Control-Allow-Origin: *`), origin-checked Action Bridge (`bridge/action-bridge.html`), and a request-bound commitment RPC bridge.
   - Minimal-disclosure wire schema: returns opaque per-provider slot tokens (`tok-a1`, `tok-b1`, etc.), version stamps, declared TTL/authorization/completeness flags, and canonical unkeyed SHA-256 checksums—no hostnames or pricing fields.
   - Live fault toggles let judges revoke authorization, truncate candidate lists (`complete: false`), bump versions, expire TTLs, simulate timeouts, or corrupt checksums on the provider site and watch the Auditor fail closed live.
2. **Joint Commitment Auditor (`Commitment Auditor`)**:
   - Clearly separates **Live Cross-Origin Providers** (live bridge RPC with canonical `request_digest` binding and pre-agreed expected versions) from **Offline Replay Lab** (4 demo flows + 6 fail-closed faults; automated tests cover all 10 faults).
   - Includes a **4-Step Guided Judge Tour** and a **Custom GPU Job Builder** so judges can test arbitrary workloads live.
   - Connects to both partner networks via Open Agentic Web peer links with explicit browser consent cards and BYOK (keys go only to the visitor's chosen LLM router, never to partner sites).
   - Runs a zero-dependency deterministic engine (`packages/commitment-core/`) computing maximum bipartite matching with minimum-churn reassignment, compact **Hall conflict witnesses** (`|S| > |N(S)|`), and dual **Kőnig vertex covers** of size equal to the maximum matching.
3. **Solver-Independent Verifier (`verifier.mjs`, `verify.html`, & `cli.mjs`)**:
   - Imports zero solver code from `matcher.mjs` (shares `schema.mjs` validation).
   - Available both in-browser at `/verify.html` (with a 1-click Tamper Lab) and as a zero-dependency Node.js CLI (`node packages/commitment-core/cli.mjs verify proof.json`).
   - Verified by 28 automated tests: 512 seeded graphs up to 6×6 cross-checked against an exhaustive brute-force oracle, 30×30 and 40×40 stress tests (<7 ms), 256 seeded corruption fuzz tests across 8 families, and full CLI `demo | verify -` round-trips.

## Explicit Boundaries & Limitations
- Unkeyed canonical SHA-256 checksums detect tampering and bind replays against declared timestamps on a fixed demo clock; they do not authenticate a remote provider against simultaneous payload+checksum replacement or lock inventory prior to explicit booking.
- Hall witnesses are compact proofs of `|S| > |N(S)|` on the audited snapshots, not claimed to be globally unique-minimal; `verifier.mjs` does not independently certify global minimum-churn optimality.
- All pools, slot tokens, and batch dispatches are synthetic static demo data.
- On GitHub Pages, the three sites run under separate subpaths on `nsam78756-prog.github.io` (with CORS `*` verified for external callers); `scripts/serve-all.mjs` and `scripts/build-deploy.mjs` support full multi-origin subdomain deployments with identical code.
