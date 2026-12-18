// Verifies the LIVE public HTTPS GitHub Pages deployment:
// 1. Official check_partner.mjs against both HTTPS partner networks
// 2. Official Stage 1 conformance/check_site.mjs (--scripted-only, NO --local-site!) on all 3 HTTPS sites
// 3. Real Headless Chrome E2E on public HTTPS:
//    - Live Paradox -> Guided Judge Tour -> Custom Job Builder -> Relaxation Rescue
//    - Real cross-page Boreal revoke -> CANNOT_CONFIRM -> recovery
//    - Standalone verify.html (zero solver import) + tamper rejection
//    - Captures 4 publication-ready Devpost screenshots in docs/screenshots/
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const VENDOR = path.join(ROOT, "vendor/agentic-web");
const CHECK_PARTNER = path.join(VENDOR, "skills/agentify-website/scripts/check_partner.mjs");
const CHECK_SITE = path.join(VENDOR, "conformance/check_site.mjs");
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const positionalArgs = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const OWNER = positionalArgs[0] || "nsam78756-prog";
const REPO = positionalArgs[1] || "three-green-lights";
const ORIGIN = `https://${OWNER}.github.io`;
const BASE = `${ORIGIN}/${REPO}`;
const AUDITOR_URL = `${BASE}/`;
const VERIFIER_URL = `${BASE}/verify.html`;
const AURORA_URL = `${BASE}/aurora-pod/`;
const BOREAL_URL = `${BASE}/boreal-grid/`;
const SHOTS_DIR = path.join(ROOT, "docs/screenshots");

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
    const res = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (res.exceptionDetails) throw new Error(`Page eval exception: ${res.exceptionDetails.text}`);
    return res.result?.value;
  }
  close() {
    this.ws.close();
  }
}

async function waitForUrl(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return res;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function waitForCondition(cdp, expr, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const val = await cdp.eval(expr);
    if (val) return val;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for condition: ${expr}`);
}

async function snap(cdp, filename) {
  const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
  const out = path.join(SHOTS_DIR, filename);
  await writeFile(out, Buffer.from(shot.data, "base64"));
  console.log("Captured screenshot:", out);
}

const SKIP_CHECK_SITE = process.argv.includes("--skip-check-site");

console.log("=== [1/3] Official Public HTTPS Partner & Cross-Origin CORS Checks ===");
for (const partner of [`${BASE}/aurora-pod/aurora_pod`, `${BASE}/boreal-grid/boreal_grid`]) {
  console.log(`\nChecking HTTPS partner (cross-origin CORS): ${partner}`);
  execFileSync(process.execPath, [CHECK_PARTNER, partner, "--origin", "https://caller.example"], { stdio: "inherit" });
}

if (!SKIP_CHECK_SITE) {
  console.log("\n=== [2/3] Official Public HTTPS Stage 1 Conformance (scripted-only, NO --local-site) ===");
  for (const siteUrl of [AUDITOR_URL, AURORA_URL, BOREAL_URL]) {
    console.log(`\nChecking public HTTPS site: ${siteUrl}`);
    execFileSync(process.execPath, [CHECK_SITE, siteUrl, "--scripted-only"], { stdio: "inherit" });
  }
} else {
  console.log("\n=== [2/3] Skipping local-machine check_site.mjs (fake-IP VPN DNS); see GitHub Actions / non-VPN run ===");
}

console.log("\n=== [3/3] Live Public HTTPS Headless Chrome E2E + Devpost Screenshots ===");
await mkdir(SHOTS_DIR, { recursive: true });
const profileDir = await mkdtemp(path.join(os.tmpdir(), "tgl-https-chrome-"));
const chromePort = 9297;
let chromeProc = null;
let cdp = null;

try {
  chromeProc = spawn(
    CHROME,
    [
      "--headless=new",
      `--remote-debugging-port=${chromePort}`,
      `--user-data-dir=${profileDir}`,
      "--window-size=1440,1240",
      "--no-first-run",
      "--no-default-browser-check",
      "about:blank",
    ],
    { stdio: "ignore" }
  );

  const listRes = await waitForUrl(`http://127.0.0.1:${chromePort}/json/list`, 10000);
  const targets = await listRes.json();
  const pageTarget = targets.find((t) => t.type === "page");
  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  cdp = new CDPClient(ws);
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");

  // 1. Live HTTPS Paradox + Guided Tour Step 1
  await cdp.send("Page.navigate", { url: AUDITOR_URL });
  await waitForCondition(cdp, `Boolean(document.querySelector('#btn-query-live')) && Boolean(document.querySelector('#ns-msgs'))`);
  await cdp.eval(`document.querySelector('#btn-query-live').click()`);
  await waitForCondition(cdp, `document.querySelector('#mode-badge')?.textContent === 'LIVE CROSS-ORIGIN PROVIDERS' && document.querySelector('#verdict-title')?.textContent?.includes('JOINTLY INFEASIBLE')`);
  await waitForCondition(cdp, `document.querySelector('#peer-aurora')?.classList.contains('online') && document.querySelector('#peer-boreal')?.classList.contains('online')`);
  await snap(cdp, "01-paradox-hall-witness.png");

  // 2. Live HTTPS Relaxation Rescue
  await cdp.eval(`document.querySelector('[data-relax-job="job-kernel-bench"]').click()`);
  await waitForCondition(cdp, `document.querySelector('#verdict-title')?.textContent?.includes('VERIFIED FEASIBLE')`);
  await snap(cdp, "02-relaxed-feasible.png");

  // 3. Test Custom Job Builder live on HTTPS
  await cdp.eval(`(() => {
    document.querySelector('#custom-job-drawer').open = true;
    document.querySelector('#cj-label').value = 'Diffusion Eval';
    document.querySelector('#cj-vram').value = '48';
    document.querySelector('#cj-link').value = 'any';
    document.querySelector('#cj-submit').click();
  })()`);
  await waitForCondition(cdp, `document.querySelector('#graph-metric-pill')?.textContent?.includes('MATCHED 4/4')`);
  console.log("Live HTTPS Custom Job Builder PASSED (MATCHED 4/4).");

  // 4. Live HTTPS Boreal Revoke -> CANNOT_CONFIRM
  await cdp.send("Page.navigate", { url: BOREAL_URL });
  await waitForCondition(cdp, `document.querySelector('#snapshot-preview')?.textContent?.includes('boreal-grid')`);
  await cdp.eval(`document.querySelector('#fault-auth').click()`);
  await waitForCondition(cdp, `document.querySelector('#snapshot-preview')?.textContent?.includes('"auth_status": "revoked"')`);

  await cdp.send("Page.navigate", { url: AUDITOR_URL });
  await waitForCondition(cdp, `document.querySelector('#verdict-title')?.textContent?.includes('JOINTLY INFEASIBLE') && Boolean(document.querySelector('#btn-query-live'))`);
  await cdp.eval(`document.querySelector('#btn-query-live').click()`);
  await waitForCondition(cdp, `document.querySelector('#verdict-title')?.textContent?.includes('CANNOT CONFIRM')`);
  await snap(cdp, "03-live-remote-revoke.png");

  // Restore Boreal clean state on live browser profile
  await cdp.send("Page.navigate", { url: BOREAL_URL });
  await waitForCondition(cdp, `document.querySelector('#snapshot-preview')?.textContent?.includes('revoked')`);
  await cdp.eval(`document.querySelector('#fault-auth').click()`);
  await waitForCondition(cdp, `document.querySelector('#snapshot-preview')?.textContent?.includes('"auth_status": "authorized"')`);

  // 5. Guided Judge Tour live check
  await cdp.send("Page.navigate", { url: AUDITOR_URL });
  await waitForCondition(cdp, `Boolean(document.querySelector('#btn-judge-tour'))`);
  await cdp.eval(`document.querySelector('#btn-judge-tour').click()`);
  await waitForCondition(cdp, `!document.querySelector('#tour-banner')?.hidden && document.querySelector('#tour-step-badge')?.textContent === 'STEP 1 / 4'`);
  await cdp.eval(`document.querySelector('#tour-next').click()`);
  await waitForCondition(cdp, `document.querySelector('#tour-step-badge')?.textContent === 'STEP 2 / 4' && document.querySelector('#verdict-title')?.textContent?.includes('VERIFIED FEASIBLE')`);
  console.log("Live HTTPS Guided Judge Tour PASSED.");

  // 6. Standalone Third-Party Verifier Page (verify.html) + Tamper Rejection Screenshot
  await cdp.send("Page.navigate", { url: VERIFIER_URL });
  await waitForCondition(cdp, `document.querySelector('#verify-title')?.textContent?.includes('INDEPENDENTLY VERIFIED')`);
  await cdp.eval(`document.querySelector('#tamper-duplicate-gpu').click()`);
  await waitForCondition(cdp, `document.querySelector('#verify-title')?.textContent?.includes('VERIFICATION FAILED')`);
  await snap(cdp, "04-standalone-verifier-tamper.png");
  console.log("Live HTTPS Standalone verify.html + Tamper Catch PASSED.");

  const exceptions = cdp.events.filter((e) => e.method === "Runtime.exceptionThrown");
  assert.equal(exceptions.length, 0, `Unexpected public HTTPS runtime exceptions: ${JSON.stringify(exceptions)}`);
  console.log("\nALL PUBLIC HTTPS CONFORMANCE, LIVE E2E, AND SCREENSHOT CHECKS PASSED.");
} finally {
  if (cdp) cdp.close();
  if (chromeProc && !chromeProc.killed) {
    await new Promise((resolve) => {
      chromeProc.once("exit", resolve);
      chromeProc.kill("SIGTERM");
      setTimeout(resolve, 2000);
    });
  }
  await rm(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
