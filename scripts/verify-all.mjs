// Full local verification harness:
// 1. Unit + brute-force differential + tamper tests (commitment-core)
// 2. Build + --check all 3 Open Agentic Websites
// 3. Spin up all 3 CORS servers on distinct origins (localhost:8090 / 8091 / 8092)
// 4. Run official check_partner.mjs on both cross-origin provider links
// 5. Run official conformance/check_site.mjs (--local-site --scripted-only) on all 3 sites
import { execFileSync, spawn } from "node:child_process";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const VENDOR = path.join(ROOT, "vendor/agentic-web");
const SERVE = path.join(VENDOR, "skills/agentify-website/scripts/serve_site.mjs");
const CHECK_PARTNER = path.join(VENDOR, "skills/agentify-website/scripts/check_partner.mjs");
const CHECK_SITE = path.join(VENDOR, "conformance/check_site.mjs");

async function waitForUrl(url, timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

console.log("=== [1/4] Running commitment-core + CLI + fuzz test suites ===");
execFileSync(
  process.execPath,
  [
    "--test",
    path.join(ROOT, "packages/commitment-core/tests/commitment-core.test.mjs"),
    path.join(ROOT, "packages/commitment-core/tests/cli-and-fuzz.test.mjs"),
  ],
  {
    stdio: "inherit",
    env: { ...process.env, NODE_NO_WARNINGS: "1" },
  }
);

console.log("\n=== [2/4] Building and checking all 3 Open Agentic Websites ===");
execFileSync(process.execPath, [path.join(ROOT, "scripts/build-all.mjs")], {
  stdio: "inherit",
});

const servers = [
  { name: "commitment-auditor", dir: "sites/commitment-auditor", host: "localhost", port: "8090" },
  { name: "aurora-pod", dir: "sites/aurora-pod", host: "localhost", port: "8091" },
  { name: "boreal-grid", dir: "sites/boreal-grid", host: "localhost", port: "8092" },
];

const procs = servers.map((srv) =>
  spawn(process.execPath, [SERVE, path.join(ROOT, srv.dir), "--host", srv.host, "--port", srv.port], {
    stdio: "ignore",
  })
);

let failed = false;
try {
  for (const srv of servers) {
    await waitForUrl(`http://${srv.host}:${srv.port}/agent-manifest.json`);
  }

  console.log("\n=== [3/4] Official cross-origin partner checks (check_partner.mjs) ===");
  for (const partnerUrl of [
    "http://localhost:8091/aurora_pod",
    "http://localhost:8092/boreal_grid",
  ]) {
    console.log(`\nChecking partner: ${partnerUrl}`);
    execFileSync(
      process.execPath,
      [CHECK_PARTNER, partnerUrl, "--origin", "http://localhost:8090"],
      { stdio: "inherit" }
    );
  }

  console.log("\n=== [4/4] Official Stage 1 conformance checks (scripted-only local mode) ===");
  for (const siteUrl of [
    "http://localhost:8090/",
    "http://localhost:8091/",
    "http://localhost:8092/",
  ]) {
    console.log(`\nChecking conformance: ${siteUrl}`);
    execFileSync(
      process.execPath,
      [CHECK_SITE, siteUrl, "--local-site", "--scripted-only"],
      { stdio: "inherit" }
    );
  }
} catch (error) {
  failed = true;
  console.error(`\nVerification failed: ${error.message}`);
} finally {
  for (const proc of procs) {
    if (!proc.killed) proc.kill("SIGTERM");
  }
}

if (failed) {
  process.exit(1);
}
console.log("\nALL LOCAL VERIFICATION CHECKS PASSED (scripted-only Stage 1 mode).");
