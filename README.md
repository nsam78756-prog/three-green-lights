# Three Green Lights, Two GPUs

**Verifiable Cross-Site Resource Commitments on the Open Agentic Web**

- **Live Joint Commitment Auditor (HTTPS)**: https://nsam78756-prog.github.io/three-green-lights/
- **Standalone Third-Party Proof Verifier (zero solver import)**: https://nsam78756-prog.github.io/three-green-lights/verify.html
- **Provider Alpha — Aurora GPU Pod**: https://nsam78756-prog.github.io/three-green-lights/aurora-pod/
- **Provider Beta — Boreal Compute Grid**: https://nsam78756-prog.github.io/three-green-lights/boreal-grid/
- **Source Repository (MIT License)**: https://github.com/nsam78756-prog/three-green-lights
- **Public HTTPS Conformance CI (GitHub Actions)**: https://github.com/nsam78756-prog/three-green-lights/actions/runs/50366442701

![Three Green Lights, Two GPUs — Live HTTPS Hall Conflict Witness](docs/screenshots/01-paradox-hall-witness.png)

Ask two independent GPU provider Agentic Websites one job at a time and every lab job can return a **green light**. Run a joint commitment audit and a browser-native bipartite matcher + **Hall conflict witness** + **dual Kőnig vertex cover** + **solver-independent verifier** proves that all three jobs share only two distinct GPUs—using minimal-disclosure opaque slot tokens in the wire schema (no hostnames or pricing fields).

## Architecture

- **`packages/commitment-core/`** — Zero-dependency ES modules (identical in Node.js 22 and modern browsers, MIT licensed):
  - `schema.mjs`: Canonical UTF-8 JSON + unkeyed FIPS 180-4 SHA-256 checksum (`sha256-canonical-v1`), strict minimal-disclosure field allowlist, and fail-closed `CANNOT_CONFIRM` precondition checks across 10 fault codes (`DIGEST_MISMATCH`, `AUTH_REVOKED`, `AUTH_DENIED`, `INCOMPLETE_CANDIDATES`, `SNAPSHOT_VERSION_MISMATCH`, `SNAPSHOT_EXPIRED`, `PROVIDER_TIMEOUT`, `MISSING_REQUIRED_FIELD`, `WINDOW_MISMATCH`, `SCHEMA_VERSION_UNSUPPORTED`).
  - `matcher.mjs`: Deterministic maximum bipartite matching with minimum-churn reassignment (successive shortest augmenting paths with reverse-cost refund), compact Hall conflict witness (`|S| > |N(S)|`), and dual Kőnig vertex cover of size equal to the maximum matching.
  - `verifier.mjs`: Solver-independent verifier (imports zero code from `matcher.mjs`; shares `schema.mjs` validation) that rebuilds edges from raw checksummed snapshots and checks matching feasibility, lower/upper cardinality bounds, Hall neighborhood, and `CANNOT_CONFIRM` failure codes. Does not independently certify global minimum-churn optimality.
  - `cli.mjs`: Standalone zero-dependency CLI (`demo`, `audit`, `verify`) that independently re-verifies any exported JSON proof bundle from disk or stdin (ignoring any advisory verdict field).
  - `fixtures.mjs` & `tests/*.test.mjs`: 28 automated tests covering 512 seeded bipartite graphs (up to 6×6) against an exhaustive brute-force oracle, 30×30 & 40×40 performance/optimality stress tests (<7 ms solve + verify), 256 seeded corruption fuzz tests across 8 tamper families, and all 14 CLI `demo | verify -` round-trips.
- **`sites/commitment-auditor/`** — Main Open Agentic Website with two internal agents (`commitment_auditor_assistant` + `constraint_negotiator`), explicit separation between **Live Cross-Origin Providers** (origin-checked bridge RPC with canonical `request_digest` binding and pre-agreed expected versions) and **Offline Replay Lab** (4 demo flows + 6 fail-closed faults), **4-Step Guided Judge Tour**, **Custom GPU Job Builder**, interactive SVG bipartite graph, standalone **`verify.html`** page (zero import of `matcher.mjs`), and official BYOK Open Agentic Web browser runtime.
- **`sites/aurora-pod/`** & **`sites/boreal-grid/`** — Independent compute provider Agentic Websites exposing minimal-disclosure opaque slot tokens, official Action Bridges + commitment RPC bridges, fail-closed storage handling, and live fault injection consoles.

## Quick Start (Local)

Requires **Node.js 22+** (no `npm install` needed).

```bash
# 1. Build all three Open Agentic Websites (requires vendor/agentic-web or pre-built files)
node scripts/serve-all.mjs
```

Then open `http://localhost:8090/` (Auditor), `http://localhost:8091/` (Aurora), and `http://localhost:8092/` (Boreal).

## Standalone CLI Verification

```bash
# Run built-in paradox scenario and pipe straight into the standalone verifier
node packages/commitment-core/cli.mjs demo | node packages/commitment-core/cli.mjs verify -

# Independently verify a JSON proof bundle downloaded from the website
node packages/commitment-core/cli.mjs verify commitment-proof-live_cross_origin.json

# Run all 28 unit, brute-force, CLI, and 256-case corruption fuzz tests
node --test packages/commitment-core/tests/*.test.mjs
```

## Explicit Boundaries & Disclaimers
- **Unkeyed checksums & fixed demo clock**: Canonical SHA-256 checksums detect accidental corruption or partial tampering and bind replays against declared timestamps on a fixed demo clock; they do not defeat simultaneous payload+checksum replacement, cryptographically authenticate a remote provider's truthfulness, or lock inventory before explicit booking.
- **Verifier independence**: `verifier.mjs` does not import `matcher.mjs` and independently verifies matching validity, Hall neighborhoods, and Kőnig vertex cover cardinality bounds; it shares `schema.mjs` validation and does not certify global minimum-churn optimality.
- **Hall witness scope**: A verified Hall witness proves `|S| > |N(S)|` for the audited snapshots and is compact, not claimed to be globally unique-minimal across all subsets.
- **Synthetic demo data**: All provider pools, slot tokens, and batch dispatches are synthetic static demo data (not confidential backend secrets).
- **Hosting topology honesty**: Local `serve-all.mjs` (ports `8090/8091/8092`) and `build-deploy.mjs` (three distinct subdomains) run with full cross-origin browser isolation; the GitHub Pages demo hosts all three sites as separate subpaths under `nsam78756-prog.github.io` (same-origin subpath bridges, with public `Access-Control-Allow-Origin: *` verified for external callers via `--origin https://caller.example`).
- **Conformance scope**: Automated CI and local Stage 1 checks run `conformance/check_site.mjs --scripted-only` (which skips real LLM call `P2 page.model`). Test live LLM interaction by clicking **⚙ AI model settings → Connect with OpenRouter** (free tier) or supplying a BYOK key (sent only to your chosen LLM router, never to partner sites).
