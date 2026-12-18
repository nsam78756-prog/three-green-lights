# Under-2-Minute Demo Video Storyboard & Voiceover Script

> **Hackathon Requirement**: Public YouTube video under 2 minutes, narrated by the participant in English (or with English subtitles), showing the live application working in a browser.

## Recording Setup (1920×1080, 100% browser zoom)
- Open **Commitment Auditor** (`http://localhost:8090/` or your deployed HTTPS URL) and **Boreal Compute Grid** (`http://localhost:8092/` or your deployed HTTPS URL) side by side or in adjacent tabs.

---

### [0:00 – 0:20] The Hook: Three Green Lights, Two GPUs
- **On screen**: Commitment Auditor in `LIVE CROSS-ORIGIN PROVIDERS` mode (`3/3 INDIVIDUAL GREEN LIGHTS` -> `JOINTLY INFEASIBLE`, `|S| = 3 > |N(S)| = 2`).
- **Voiceover**:
  > "Imagine a lab launching three simultaneous GPU jobs across two independent compute providers on the Open Agentic Web—Aurora GPU Pod and Boreal Compute Grid. Ask about each job individually, and all three get a green light. Yet the batch fails because all three jobs share only two eligible GPUs."

### [0:20 – 0:45] Live Cross-Origin Relaxation Rescue
- **On screen**: Highlight the Hall conflict witness (`|S| = 3 > |N(S)| = 2`), the Kőnig vertex cover size (2), and the green Solver-Independent Verifier seal.
- **Action 1**: Click **"Allow PCIe (instead of NVLink)"** on Kernel Bench.
- **Voiceover**:
  > "Instead of trusting an LLM to guess feasibility, our browser-native matcher queries live checksummed snapshots using opaque slot tokens—no hostnames or pricing in the wire schema—and produces an independently checkable Hall conflict witness plus a Kőnig vertex cover of equal size to the maximum matching. Relax one constraint—allowing PCIe on Kernel Bench—and it re-queries both sites live and flips to Verified Feasible."

### [0:45 – 1:15] Real Cross-Origin Revocation (`CANNOT_CONFIRM`) & Forgery Catch
- **Action 2**: Switch to the **Boreal Compute Grid** tab and check **"Revoke caller authorization"**. Switch back to **Commitment Auditor** and click **"Query Live Providers"**.
- **On screen**: Immediately fails closed to **`CANNOT CONFIRM — AUTH_REVOKED`** and blocks simulated dispatch. Uncheck revoke on Boreal, re-query to recover, then click **"Forge Fake 'Feasible' Proof"**.
- **On screen**: Crimson **`FORGED PROOF CAUGHT BY INDEPENDENT VERIFIER`**—no allocation shown, dispatch blocked.
- **Voiceover**:
  > "Now watch what happens if Boreal revokes authorization on its own site: when the Auditor re-queries across origins, it fails closed to `CANNOT_CONFIRM` and blocks dispatch—never falling back to stale data or falsely claiming the market is empty. And even if a buggy solver forges a fake 'Feasible' claim reusing one GPU twice, our solver-independent verifier catches and rejects it immediately."

### [1:15 – 1:55] Offline Replay Lab, Proof Bundle & Open Agentic Web Runtime
- **Action 3**: Briefly show the Offline Replay Lab (4 demo flows + 6 fail-closed faults), the self-contained replayable Proof Bundle JSON, and scroll to the **Open Agentic Web Multi-Agent Assistant** (`⚙ AI model settings` showing BYOK—key goes only to the visitor's chosen LLM router, never to partner sites).
- **Voiceover**:
  > "Every verdict exports a self-contained JSON proof bundle you can re-verify offline, and the zero-dependency matching and verification core runs natively in the browser alongside the Open Agentic Web BYOK runtime. Thanks for watching!"
