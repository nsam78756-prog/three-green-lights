# Three Green Lights, Two GPUs

**Verifiable Cross-Site Resource Commitments on the Open Agentic Web (Reusable Prototype)**

Ask two independent GPU provider Agentic Websites one job at a time and every lab job can return a **green light**. Run a joint commitment audit and a browser-native bipartite matcher + **Hall conflict witness** + **dual Kőnig vertex cover** + **solver-independent verifier** proves that all three jobs share only two distinct GPUs—using minimal-disclosure opaque slot tokens in the wire schema (no hostnames or pricing fields).

## Architecture

- **`packages/commitment-core/`** — Zero-dependency ES modules (identical in Node.js 22 and modern browsers):
  - `schema.mjs`: Canonical UTF-8 JSON + unkeyed FIPS 180-4 SHA-256 checksum (`sha256-canonical-v1`), strict minimal-disclosure field allowlist, and fail-closed `CANNOT_CONFIRM` precondition checks (`DIGEST_MISMATCH`, `AUTH_REVOKED`, `AUTH_DENIED`, `INCOMPLETE_CANDIDATES`, `SNAPSHOT_VERSION_MISMATCH`, `SNAPSHOT_EXPIRED`, `PROVIDER_TIMEOUT`, `MISSING_REQUIRED_FIELD`, `WINDOW_MISMATCH`, `SCHEMA_VERSION_UNSUPPORTED`).
  - `matcher.mjs`: Deterministic maximum bipartite matching with minimum-churn reassignment (successive shortest augmenting paths with reverse-cost refund), compact Hall conflict witness (`|S| > |N(S)|`), and dual Kőnig vertex cover of size equal to the maximum matching.
  - `verifier.mjs`: Solver-independent verifier (imports zero code from `matcher.mjs`; shares `schema.mjs` input validation) that rebuilds edges from raw checksummed snapshots and checks matching feasibility, lower/upper cardinality bounds, Hall neighborhood, and `CANNOT_CONFIRM` failure codes. Does not independently certify global minimum-churn optimality.
  - `fixtures.mjs`: Canonical "Three Green Lights, Two GPUs" showcase scenarios + 10 fail-closed fault fixtures (the UI surfaces 4 demo flows + 6 fail-closed faults; the automated test suite covers all 10 faults).
  - `tests/commitment-core.test.mjs`: 20 automated tests including 512 seeded bipartite graphs (up to 6×6) cross-checked against an exhaustive brute-force oracle for cardinality, minimum churn, and raw Hall neighborhoods.
- **`sites/commitment-auditor/`** (`http://localhost:8090/`) — Main Open Agentic Website with two internal agents (`commitment_auditor_assistant` + `constraint_negotiator`), explicit separation between **Live Cross-Origin Providers** (origin-checked hidden bridge RPC to `localhost:8091` & `localhost:8092` with canonical `request_digest` binding and pre-agreed expected versions) and **Offline Replay Lab**, interactive SVG bipartite graph, solver-independent verifier panel, forged-proof red-team button, self-contained replayable proof bundle export, and official BYOK Open Agentic Web browser runtime.
- **`sites/aurora-pod/`** (`http://localhost:8091/`) — Independent Provider Alpha Agentic Website with opaque tokens (`tok-a1`, `tok-a2`, `tok-a3`), origin-checked Action Bridge + Commitment RPC bridge, fail-closed storage handling, and live fault injection console.
- **`sites/boreal-grid/`** (`http://localhost:8092/`) — Independent Provider Beta Agentic Website (`tok-b1`, `tok-b2`), origin-checked Action Bridge + Commitment RPC bridge, fail-closed storage handling, and live fault injection console.

## Quick Start (Local)

Requires **Node.js 22+** (no `npm install` needed).

```bash
# 1. Build all three Open Agentic Websites (syncs runtime, commitment-core, .network.json, bridges)
node scripts/build-all.mjs

# 2. Run all three sites locally on distinct origins with CORS headers
node scripts/serve-all.mjs
```

Then open:
- **Joint Commitment Auditor**: `http://localhost:8090/`
- **Aurora GPU Pod (Provider Alpha)**: `http://localhost:8091/`
- **Boreal Compute Grid (Provider Beta)**: `http://localhost:8092/`

The live cross-origin auditor, Hall witness graph, independent verifier, and offline replay lab work immediately with **no API key**. To test live LLM chat and cross-origin agent consent cards, open **⚙ AI model settings** and click **Connect with OpenRouter** (free tier `google/gemma-4-31b-it:free`) or enter your own BYOK key (sent only to your chosen LLM router, never to partner sites).

## Verification Commands

```bash
# Unit tests + build --check + official check_partner.mjs + official Stage 1 conformance (scripted-only local mode)
node scripts/verify-all.mjs

# Deploy safety checks + live cross-origin Headless Chrome E2E (including remote Boreal revoke -> CANNOT_CONFIRM -> recovery)
node scripts/test-ui-e2e.mjs
```

## Building Static HTTPS Deployment Bundles

When ready to publish to static HTTPS hosting (e.g., Cloudflare Pages or Netlify), provide a **new, non-existent output directory** and three distinct bare hostnames:

```bash
node scripts/build-deploy.mjs ./dist-deploy auditor.yourdomain.com aurora.yourdomain.com boreal.yourdomain.com
```

`build-deploy.mjs` refuses to overwrite or delete existing directories, validates hostnames strictly, rewrites loopback URLs and labels to your HTTPS origins, rebuilds `.network.json` + `.well-known/` + `bridge/action-bridge.html`, and writes `_headers` with CORS and worker CSP rules.

## Explicit Boundaries & Disclaimers
- **Unkeyed checksums & fixed demo clock**: Canonical SHA-256 checksums detect accidental corruption or partial tampering and bind replays against declared timestamps on a fixed demo clock; they do not defeat simultaneous payload+checksum replacement, cryptographically authenticate a remote provider's truthfulness, or lock inventory before explicit booking.
- **Verifier independence**: `verifier.mjs` does not import `matcher.mjs` and independently verifies matching validity, Hall neighborhoods, and Kőnig vertex cover cardinality bounds; it shares `schema.mjs` validation and does not certify global minimum-churn optimality.
- **Hall witness scope**: A verified Hall witness proves `|S| > |N(S)|` for the audited snapshots and is compact, not claimed to be globally unique-minimal across all subsets.
- **Synthetic static prototype**: All provider pools, slot tokens, and batch dispatches are synthetic static demo data (not confidential backend secrets). No open-source license has been added yet; select a license before public release.
- **Conformance scope**: Local `conformance/check_site.mjs --local-site --scripted-only` validates Stage 1 files, CORS, browser runtime, consent cards, and BYOK key isolation in scripted mode only (`--scripted-only` skips real model check `P2` and is not for official judging). Run against public HTTPS with a real BYOK key (e.g., `CONFORMANCE_OPENROUTER_API_KEY`) before submitting.
