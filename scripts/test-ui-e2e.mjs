// End-to-End Headless Chrome + Red-Team + Deploy Safety verification for Three Green Lights, Two GPUs.
// Zero npm deps: uses Node 22 built-in fetch + WebSocket over Chrome DevTools Protocol.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { verifyCommitmentResult } from "../packages/commitment-core/verifier.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const SERVE = path.join(ROOT, "vendor/agentic-web/skills/agentify-website/scripts/serve_site.mjs");
const DEPLOY = path.join(ROOT, "scripts/build-deploy.mjs");
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const SCREENSHOT_PATH = process.argv[2] || null;

async function waitForUrl(url, timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return res;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class CDPClient {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.events = [];
    ws.addEventListener("message", (evt) => {
      const msg = JSON.parse(evt.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
      }
    });
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Page eval exception: ${res.exceptionDetails.text}`);
    }
    return res.result?.value;
  }

  close() {
    this.ws.close();
  }
}

async function waitForCondition(cdp, expr, timeoutMs = 6000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const val = await cdp.eval(expr);
    if (val) return val;
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`Timed out waiting for condition: ${expr}`);
}

// 0. Test P0-1 deploy script safety BEFORE browser tests
console.log("=== [A] Testing build-deploy.mjs safety guards (P0-1) ===");
const safetyTmp = await mkdtemp(path.join(os.tmpdir(), "tgl-deploy-safety-"));
try {
  const sentinelPath = path.join(safetyTmp, "KEEP_ME.txt");
  await writeFile(sentinelPath, "must-not-be-deleted", "utf8");

  // Must refuse existing directory and keep sentinel file intact
  let refusedExisting = false;
  try {
    execFileSync(process.execPath, [DEPLOY, safetyTmp, "a.example.org", "b.example.org", "c.example.org"], {
      stdio: "pipe",
    });
  } catch {
    refusedExisting = true;
  }
  assert.equal(refusedExisting, true, "build-deploy.mjs MUST refuse an existing output directory");
  assert.equal(await readFile(sentinelPath, "utf8"), "must-not-be-deleted", "Existing files must remain intact");

  // Must refuse invalid hostnames with path traversal or duplicates
  const freshTarget = path.join(safetyTmp, "fresh-out");
  for (const badArgs of [
    [freshTarget, "../evil.org", "b.example.org", "c.example.org"],
    [freshTarget, "same.example.org", "same.example.org", "c.example.org"],
    [freshTarget, "http://a.example.org", "b.example.org", "c.example.org"],
  ]) {
    let rejected = false;
    try {
      execFileSync(process.execPath, [DEPLOY, ...badArgs], { stdio: "pipe" });
    } catch {
      rejected = true;
    }
    assert.equal(rejected, true, `Should reject bad deploy args: ${badArgs.join(" ")}`);
  }

  // Must succeed into a brand-new path and rewrite bare localhost:8091/8092 references
  execFileSync(process.execPath, [DEPLOY, freshTarget, "auditor.example.org", "aurora.example.org", "boreal.example.org"], {
    stdio: "pipe",
  });
  const deployedHtml = await readFile(path.join(freshTarget, "auditor.example.org/index.html"), "utf8");
  assert.doesNotMatch(deployedHtml, /localhost:809[012]|127\.0\.0\.1:809[012]/, "Deployed HTML must not retain loopback addresses");
  assert.match(deployedHtml, /https:\/\/aurora\.example\.org/);
  const headers = await readFile(path.join(freshTarget, "auditor.example.org/_headers"), "utf8");
  assert.match(headers, /Access-Control-Allow-Origin: \*/);
  console.log("P0-1 deploy safety & HTTPS rewrite checks PASSED.");
} finally {
  await rm(safetyTmp, { recursive: true, force: true });
}

// 1. Live multi-origin browser E2E tests
console.log("\n=== [B] Running Headless Chrome live cross-origin + red-team E2E tests ===");
const servers = [
  { dir: "sites/commitment-auditor", host: "localhost", port: "8090" },
  { dir: "sites/aurora-pod", host: "localhost", port: "8091" },
  { dir: "sites/boreal-grid", host: "localhost", port: "8092" },
];

const procs = servers.map((s) =>
  spawn(process.execPath, [SERVE, path.join(ROOT, s.dir), "--host", s.host, "--port", s.port], {
    stdio: "ignore",
  })
);

const profileDir = await mkdtemp(path.join(os.tmpdir(), "tgl-chrome-"));
const chromePort = 9298;
let chromeProc = null;
let cdp = null;

try {
  for (const s of servers) {
    await waitForUrl(`http://${s.host}:${s.port}/agent-manifest.json`);
  }

  chromeProc = spawn(
    CHROME,
    [
      "--headless=new",
      `--remote-debugging-port=${chromePort}`,
      `--user-data-dir=${profileDir}`,
      "--window-size=1440,1080",
      "--no-first-run",
      "--no-default-browser-check",
      "about:blank",
    ],
    { stdio: "ignore" }
  );

  const listRes = await waitForUrl(`http://127.0.0.1:${chromePort}/json/list`, 10000);
  const targets = await listRes.json();
  const pageTarget = targets.find((t) => t.type === "page");
  assert.ok(pageTarget?.webSocketDebuggerUrl, "Expected Chrome page target");

  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  cdp = new CDPClient(ws);
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");

  // Step 1: Open Commitment Auditor -> starts cleanly in Offline Replay (zero unsolicited partner traffic),
  // then visitor explicitly clicks "Query Live Providers" -> live cross-origin query to aurora-pod (8091) & boreal-grid (8092)
  await cdp.send("Page.navigate", { url: "http://localhost:8090/" });
  await waitForCondition(cdp, `Boolean(document.querySelector('#btn-query-live')) && Boolean(document.querySelector('#ns-msgs'))`);
  await cdp.eval(`document.querySelector('#btn-query-live').click()`);
  await waitForCondition(
    cdp,
    `document.querySelector('#mode-badge')?.textContent === 'LIVE CROSS-ORIGIN PROVIDERS' && document.querySelector('#verdict-title')?.textContent?.includes('JOINTLY INFEASIBLE')`
  );
  await waitForCondition(
    cdp,
    `document.querySelector('#peer-aurora')?.classList.contains('online') && document.querySelector('#peer-boreal')?.classList.contains('online')`
  );

  const initial = await cdp.eval(`({
    mode: document.querySelector('#mode-badge')?.textContent,
    title: document.querySelector('#verdict-title')?.textContent,
    seal: document.querySelector('#verifier-seal-text')?.textContent,
    metric: document.querySelector('#graph-metric-pill')?.textContent,
    bundle: document.querySelector('#proof-json')?.textContent,
    assistantMounted: Boolean(document.querySelector('#ns-msgs')),
  })`);
  console.log("1. Live initial paradox:", { mode: initial.mode, title: initial.title, seal: initial.seal, metric: initial.metric });
  assert.equal(initial.mode, "LIVE CROSS-ORIGIN PROVIDERS");
  assert.equal(initial.metric, "|S| = 3 > |N(S)| = 2");
  assert.match(initial.seal, /VERIFIED/i);
  assert.equal(initial.assistantMounted, true);

  // Verify P1-3: Exported JSON bundle independently round-trips through verifyCommitmentResult!
  const parsedInitBundle = JSON.parse(initial.bundle);
  assert.deepEqual(
    parsedInitBundle.input.providerSnapshots.map((s) => s.provider_id),
    ["aurora-pod", "boreal-grid"],
    "Live audit must use real provider IDs aurora-pod and boreal-grid"
  );
  const independentInitCheck = verifyCommitmentResult({
    ...parsedInitBundle.input,
    claimedResult: parsedInitBundle.claimedResult,
  });
  assert.equal(independentInitCheck.verified, true, "Exported live paradox bundle must verify independently");

  if (SCREENSHOT_PATH) {
    const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
    await writeFile(SCREENSHOT_PATH, Buffer.from(shot.data, "base64"));
    console.log("Saved screenshot:", SCREENSHOT_PATH);
  }

  // Step 2: Relax Kernel Bench to PCIe in LIVE mode -> forces fresh cross-origin query -> VERIFIED FEASIBLE
  await cdp.eval(`document.querySelector('[data-relax-job="job-kernel-bench"]').click()`);
  await waitForCondition(cdp, `document.querySelector('#verdict-title')?.textContent?.includes('VERIFIED FEASIBLE')`);
  const afterLiveRelax = await cdp.eval(`(async () => {
    const m = await import('/script.js');
    return {
      title: document.querySelector('#verdict-title')?.textContent,
      metric: document.querySelector('#graph-metric-pill')?.textContent,
      dispatchCheck: m.AuditorApp.checkBatchDispatch({ batch_name: 'lab-run-1' }),
    };
  })()`);
  console.log("2. After live PCIe relaxation:", afterLiveRelax);
  assert.match(afterLiveRelax.metric, /MATCHED 3\/3/);
  assert.equal(afterLiveRelax.dispatchCheck.ok, true);

  // Step 3: CODEX KEY COUNTEREXAMPLE — Revoke Boreal Auth on http://localhost:8092/ directly!
  await cdp.send("Page.navigate", { url: "http://localhost:8092/" });
  await waitForCondition(cdp, `document.querySelector('#snapshot-preview')?.textContent?.includes('boreal-grid')`);
  await cdp.eval(`document.querySelector('#fault-auth').click()`);
  const borealRevokedSnap = await cdp.eval(`document.querySelector('#snapshot-preview')?.textContent`);
  assert.match(borealRevokedSnap, /"auth_status": "revoked"/);

  // Return to Auditor (localhost:8090) and click Query Live Providers -> MUST fail closed to CANNOT_CONFIRM!
  await cdp.send("Page.navigate", { url: "http://localhost:8090/" });
  await waitForCondition(cdp, `document.querySelector('#verdict-title')?.textContent?.includes('JOINTLY INFEASIBLE') && Boolean(document.querySelector('#btn-query-live'))`);
  await cdp.eval(`document.querySelector('#btn-query-live').click()`);
  await waitForCondition(cdp, `document.querySelector('#verdict-title')?.textContent?.includes('CANNOT CONFIRM')`);
  const afterRemoteRevoke = await cdp.eval(`(async () => {
    const m = await import('/script.js');
    return {
      mode: document.querySelector('#mode-badge')?.textContent,
      title: document.querySelector('#verdict-title')?.textContent,
      seal: document.querySelector('#verifier-seal-text')?.textContent,
      bundle: document.querySelector('#proof-json')?.textContent,
      dispatchCheck: m.AuditorApp.checkBatchDispatch({ batch_name: 'should-fail' }),
    };
  })()`);
  console.log("3. After remote Boreal revoke (live cross-origin):", {
    mode: afterRemoteRevoke.mode,
    title: afterRemoteRevoke.title,
    seal: afterRemoteRevoke.seal,
    dispatchOk: afterRemoteRevoke.dispatchCheck.ok,
  });
  assert.equal(afterRemoteRevoke.mode, "LIVE CROSS-ORIGIN PROVIDERS");
  assert.match(afterRemoteRevoke.title, /CANNOT CONFIRM.*AUTH_REVOKED/);
  assert.match(afterRemoteRevoke.seal, /VERIFIED/i);
  assert.equal(afterRemoteRevoke.dispatchCheck.ok, false, "Simulated dispatch MUST be refused when Boreal is revoked");
  const parsedRevokeBundle = JSON.parse(afterRemoteRevoke.bundle);
  const independentRevokeCheck = verifyCommitmentResult({
    ...parsedRevokeBundle.input,
    claimedResult: parsedRevokeBundle.claimedResult,
  });
  assert.equal(independentRevokeCheck.verified, true, "Exported CANNOT_CONFIRM bundle must verify independently");
  assert.equal(independentRevokeCheck.verdict_checked, "CANNOT_CONFIRM");

  // Restore Boreal auth on http://localhost:8092/ and verify live recovery!
  await cdp.send("Page.navigate", { url: "http://localhost:8092/" });
  await waitForCondition(cdp, `document.querySelector('#snapshot-preview')?.textContent?.includes('revoked')`);
  await cdp.eval(`document.querySelector('#fault-auth').click()`);
  await waitForCondition(cdp, `document.querySelector('#snapshot-preview')?.textContent?.includes('"auth_status": "authorized"')`);
  await cdp.send("Page.navigate", { url: "http://localhost:8090/" });
  await waitForCondition(cdp, `document.querySelector('#verdict-title')?.textContent?.includes('JOINTLY INFEASIBLE') && Boolean(document.querySelector('#btn-query-live'))`);
  await cdp.eval(`document.querySelector('#btn-query-live').click()`);
  await waitForCondition(cdp, `document.querySelector('#mode-badge')?.textContent === 'LIVE CROSS-ORIGIN PROVIDERS' && document.querySelector('#verdict-title')?.textContent?.includes('JOINTLY INFEASIBLE')`);
  await cdp.eval(`document.querySelector('[data-relax-job="job-kernel-bench"]').click()`);
  await waitForCondition(cdp, `document.querySelector('#verdict-title')?.textContent?.includes('VERIFIED FEASIBLE')`);
  const recoveredDispatch = await cdp.eval(`(async () => { const m = await import('/script.js'); return m.AuditorApp.checkBatchDispatch({ batch_name: 'recovered-run' }); })()`);
  assert.equal(recoveredDispatch.ok, true, "Dispatch must succeed again only after remote Boreal auth is restored");
  console.log("4. Live recovery after restoring Boreal auth: VERIFIED FEASIBLE + dispatch ok=true.");

  // Step 4: P1-2 Forged proof rejection — MUST NOT display MATCHED 3/3 or corrupt history!
  await cdp.eval(`document.querySelector('#forge-proof-btn').click()`);
  const afterForge = await cdp.eval(`(async () => {
    const m = await import('/script.js');
    return {
      title: document.querySelector('#verdict-title')?.textContent,
      seal: document.querySelector('#verifier-seal-text')?.textContent,
      metric: document.querySelector('#graph-metric-pill')?.textContent,
      callout: document.querySelector('#witness-callout')?.textContent,
      dispatchCheck: m.AuditorApp.checkBatchDispatch({ batch_name: 'forged-run' }),
    };
  })()`);
  console.log("5. After forging fake Feasible proof:", { title: afterForge.title, seal: afterForge.seal, metric: afterForge.metric, dispatchOk: afterForge.dispatchCheck.ok });
  assert.match(afterForge.title, /FORGED PROOF CAUGHT/i);
  assert.match(afterForge.seal, /REJECTED/i);
  assert.equal(afterForge.metric, "VERIFICATION FAILED · REJECTED");
  assert.doesNotMatch(afterForge.callout, /Verified Exclusive Allocation/i, "Rejected claim must NEVER display Verified Exclusive Allocation");
  assert.equal(afterForge.dispatchCheck.ok, false, "Rejected claim must block dispatch");

  // Step 5: Offline Replay Lab + Fault Lock + Self-contained replay check
  await cdp.eval(`document.querySelector('[data-scenario-id="fault_incomplete_candidates"]').click()`);
  const afterFault = await cdp.eval(`({
    mode: document.querySelector('#mode-badge')?.textContent,
    title: document.querySelector('#verdict-title')?.textContent,
    job4Disabled: document.querySelector('#toggle-job4-btn')?.disabled,
    exitVisible: !document.querySelector('#btn-exit-replay')?.hidden,
  })`);
  console.log("6. Offline fault replay lock:", afterFault);
  assert.match(afterFault.mode, /OFFLINE REPLAY LAB/);
  assert.match(afterFault.title, /CANNOT CONFIRM.*INCOMPLETE_CANDIDATES/);
  assert.equal(afterFault.job4Disabled, true, "Interactive job toggle must lock during fault replay");
  assert.equal(afterFault.exitVisible, true, "Exit Replay button must be visible");

  const exceptions = cdp.events.filter((e) => e.method === "Runtime.exceptionThrown");
  assert.equal(exceptions.length, 0, `Unexpected runtime exceptions: ${JSON.stringify(exceptions)}`);

  console.log("\nALL LIVE CROSS-ORIGIN, RED-TEAM, ROUND-TRIP, AND DEPLOY SAFETY E2E CHECKS PASSED.");
} finally {
  if (cdp) cdp.close();
  if (chromeProc && !chromeProc.killed) {
    await new Promise((resolve) => {
      chromeProc.once("exit", resolve);
      chromeProc.kill("SIGTERM");
      setTimeout(resolve, 2000);
    });
  }
  for (const p of procs) {
    if (!p.killed) p.kill("SIGTERM");
  }
  await rm(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
