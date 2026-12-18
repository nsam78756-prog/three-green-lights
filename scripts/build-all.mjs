// Build all three Open Agentic Websites: sync official browser runtime, commitment-core,
// and run Cognizant's official build_network.mjs + --check on every site.
import { execFileSync } from "node:child_process";
import { cp, mkdir, rm } from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const VENDOR = path.join(ROOT, "vendor/agentic-web");
const RUNTIME_SRC = path.join(VENDOR, "skills/agentify-website/runtime");
const BUILD_NET = path.join(VENDOR, "skills/agentify-website/scripts/build_network.mjs");
const CHAT_FOLLOW_SRC = path.join(VENDOR, "examples/marrow_point_pizza_agentified/chat-follow.js");
const CORE_SRC = path.join(ROOT, "packages/commitment-core");
const CORE_FILES = ["schema.mjs", "matcher.mjs", "verifier.mjs", "fixtures.mjs"];

const SITES = [
  { dir: "sites/aurora-pod", hocon: "aurora_pod.hocon" },
  { dir: "sites/boreal-grid", hocon: "boreal_grid.hocon" },
  { dir: "sites/commitment-auditor", hocon: "commitment_auditor.hocon" },
];

for (const site of SITES) {
  const siteDir = path.join(ROOT, site.dir);
  const runtimeDst = path.join(siteDir, "runtime");
  const coreDst = path.join(siteDir, "core");

  await rm(runtimeDst, { recursive: true, force: true });
  await cp(RUNTIME_SRC, runtimeDst, { recursive: true });
  await cp(CHAT_FOLLOW_SRC, path.join(siteDir, "chat-follow.js"));

  await rm(coreDst, { recursive: true, force: true });
  await mkdir(coreDst, { recursive: true });
  for (const file of CORE_FILES) {
    await cp(path.join(CORE_SRC, file), path.join(coreDst, file));
  }

  console.log(`\n=== Building ${site.dir} ===`);
  execFileSync(
    process.execPath,
    [BUILD_NET, path.join(siteDir, site.hocon), "--manifest", path.join(siteDir, "agent-manifest.json")],
    { stdio: "inherit" }
  );
  execFileSync(
    process.execPath,
    [BUILD_NET, path.join(siteDir, site.hocon), "--manifest", path.join(siteDir, "agent-manifest.json"), "--check"],
    { stdio: "inherit" }
  );
}

console.log("\nAll 3 Open Agentic Websites built and verified (--check PASS).");
