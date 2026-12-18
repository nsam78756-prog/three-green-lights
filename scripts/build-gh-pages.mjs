// Builds a self-contained static GitHub Pages bundle for subpath hosting:
//   https://<owner>.github.io/<repo>/              (commitment-auditor + verify.html)
//   https://<owner>.github.io/<repo>/aurora-pod/   (aurora-pod)
//   https://<owner>.github.io/<repo>/boreal-grid/  (boreal-grid)
// Safety: refuses to overwrite/delete an existing output directory.
// Usage: node scripts/build-gh-pages.mjs <new-output-dir> <gh-owner> <gh-repo>
import { execFileSync } from "node:child_process";
import { access, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const BUILD_NET = path.join(ROOT, "vendor/agentic-web/skills/agentify-website/scripts/build_network.mjs");
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

const [outArg, rawOwner, rawRepo, ...extra] = process.argv.slice(2);
if (!outArg || !rawOwner || !rawRepo || extra.length) {
  console.error("Usage: node scripts/build-gh-pages.mjs <new-output-dir> <github-owner> <github-repo>");
  process.exit(2);
}

const owner = rawOwner.trim().toLowerCase();
const repo = rawRepo.trim();
if (!SLUG_RE.test(owner) || !/^[a-zA-Z0-9._-]+$/.test(repo) || repo.includes("..")) {
  console.error(`Invalid GitHub owner/repo: "${rawOwner}" / "${rawRepo}"`);
  process.exit(2);
}

const outDir = path.resolve(outArg);
try {
  await access(outDir);
  console.error(`Refused: output directory already exists (${outDir}). Provide a new, non-existent path.`);
  process.exit(2);
} catch (err) {
  if (err && err.code !== "ENOENT") throw err;
}

const ORIGIN = `https://${owner}.github.io`;
const AUDITOR_BASE = `${ORIGIN}/${repo}`;
const AURORA_BASE = `${ORIGIN}/${repo}/aurora-pod`;
const BOREAL_BASE = `${ORIGIN}/${repo}/boreal-grid`;

const SITES = [
  {
    src: path.join(ROOT, "sites/commitment-auditor"),
    dst: outDir,
    network: "commitment_auditor",
    isAuditor: true,
  },
  {
    src: path.join(ROOT, "sites/aurora-pod"),
    dst: path.join(outDir, "aurora-pod"),
    network: "aurora_pod",
    isAuditor: false,
  },
  {
    src: path.join(ROOT, "sites/boreal-grid"),
    dst: path.join(outDir, "boreal-grid"),
    network: "boreal_grid",
    isAuditor: false,
  },
];

// First ensure local build artifacts (runtime/, core/) are fresh.
execFileSync(process.execPath, [path.join(ROOT, "scripts/build-all.mjs")], { stdio: "inherit" });

await mkdir(outDir, { recursive: false });
// Critical for GitHub Pages: disable Jekyll so .well-known/ files are served.
await writeFile(path.join(outDir, ".nojekyll"), "", "utf8");

function rewriteGeneral(text) {
  return text
    .replaceAll("http://localhost:8091", AURORA_BASE)
    .replaceAll("http://localhost:8092", BOREAL_BASE)
    .replaceAll("http://localhost:8090", AUDITOR_BASE)
    .replaceAll("localhost:8091", `${owner}.github.io/${repo}/aurora-pod`)
    .replaceAll("localhost:8092", `${owner}.github.io/${repo}/boreal-grid`)
    .replaceAll("localhost:8090", `${owner}.github.io/${repo}`);
}

for (const site of SITES) {
  await cp(site.src, site.dst, { recursive: true });

  // 1. Rewrite manifest cleanly (exact origin in allowed_peers!)
  const manifestPath = path.join(site.dst, "agent-manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  if (site.isAuditor) {
    manifest.allowed_peers = [ORIGIN];
  } else {
    manifest.allowed_peers = [];
  }
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");

  // 2. Rewrite bridge-actions.js CALLERS to exact origin (not subpath!)
  const bridgeActionsPath = path.join(site.dst, "bridge/bridge-actions.js");
  try {
    let ba = await readFile(bridgeActionsPath, "utf8");
    ba = ba
      .replaceAll('"http://localhost:8090"', `"${ORIGIN}"`)
      .replaceAll('"http://localhost:8091"', `"${ORIGIN}"`)
      .replaceAll('"http://localhost:8092"', `"${ORIGIN}"`);
    // Deduplicate identical caller origin lines if two local ports mapped to the same GitHub Pages origin
    ba = ba.replace(new RegExp(`("${ORIGIN}",\\s*\\n\\s*)"${ORIGIN}",`, "g"), `$1`);
    await writeFile(bridgeActionsPath, ba, "utf8");
  } catch (err) {
    if (err?.code !== "ENOENT") throw err;
  }

  // 3. Rewrite commitment-rpc.html ALLOWED_CALLERS to exact origin
  const rpcPath = path.join(site.dst, "bridge/commitment-rpc.html");
  try {
    let rpc = await readFile(rpcPath, "utf8");
    rpc = rpc.replaceAll("http://localhost:8090", ORIGIN);
    await writeFile(rpcPath, rpc, "utf8");
  } catch (err) {
    if (err?.code !== "ENOENT") throw err;
  }

  // 4. Rewrite HTML, HOCON, and script.js URLs to exact GitHub Pages HTTPS subpaths
  for (const rel of ["index.html", `${site.network}.hocon`, "script.js"]) {
    const filePath = path.join(site.dst, rel);
    let content = await readFile(filePath, "utf8");
    content = rewriteGeneral(content);
    if (site.isAuditor && rel.endsWith(".hocon")) {
      const repoToolPrefix = repo.replace(/[^a-zA-Z0-9]+/g, "_");
      content = content
        .replaceAll("call aurora_pod (Aurora GPU Pod)", `call ${repoToolPrefix}_aurora_pod_aurora_pod (Aurora GPU Pod)`)
        .replaceAll("and/or boreal_grid (Boreal Compute Grid)", `and/or ${repoToolPrefix}_boreal_grid_boreal_grid (Boreal Compute Grid)`);
    }
    await writeFile(filePath, content, "utf8");
  }

  // 5. Rebuild resolved network JSON + .well-known/ + bridge/action-bridge.html with official builder
  const hoconPath = path.join(site.dst, `${site.network}.hocon`);
  execFileSync(process.execPath, [BUILD_NET, hoconPath, "--manifest", manifestPath], { stdio: "inherit" });
  execFileSync(process.execPath, [BUILD_NET, hoconPath, "--manifest", manifestPath, "--check"], { stdio: "inherit" });
  await rm(hoconPath);
}

console.log(`\nGitHub Pages HTTPS bundle ready in ${outDir}`);
console.log(`  Auditor: ${AUDITOR_BASE}/`);
console.log(`  Verifier: ${AUDITOR_BASE}/verify.html`);
console.log(`  Aurora:  ${AURORA_BASE}/`);
console.log(`  Boreal:  ${BOREAL_BASE}/`);
