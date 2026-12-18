// Rewrites local loopback origins to public HTTPS origins and generates _headers
// for static hosts (Cloudflare Pages / Netlify / GitHub Pages).
// Safety rules:
// - NEVER deletes an existing output directory (fails if target already exists).
// - Strictly validates all three hostnames as distinct bare RFC hostnames (no slashes/ports/schemes).
// Usage: node scripts/build-deploy.mjs <new-output-dir> <auditor-host> <aurora-host> <boreal-host>
import { execFileSync } from "node:child_process";
import { access, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const BUILD_NET = path.join(ROOT, "vendor/agentic-web/skills/agentify-website/scripts/build_network.mjs");
const HOST_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

function normalizeHost(raw, label) {
  if (typeof raw !== "string" || !raw.trim()) {
    throw new Error(`Missing ${label} hostname.`);
  }
  const host = raw.trim().toLowerCase();
  if (host.includes("/") || host.includes("\\") || host.includes(":") || host.includes("..") || !HOST_RE.test(host)) {
    throw new Error(`Invalid ${label} hostname "${raw}": must be a bare domain name like "auditor.example.org".`);
  }
  return host;
}

const [outArg, rawAuditor, rawAurora, rawBoreal, ...extra] = process.argv.slice(2);
if (!outArg || !rawAuditor || !rawAurora || !rawBoreal || extra.length) {
  console.error("Usage: node scripts/build-deploy.mjs <new-output-dir> <auditor-host> <aurora-host> <boreal-host>");
  process.exit(2);
}

let auditorHost, auroraHost, borealHost;
try {
  auditorHost = normalizeHost(rawAuditor, "auditor");
  auroraHost = normalizeHost(rawAurora, "aurora");
  borealHost = normalizeHost(rawBoreal, "boreal");
  if (new Set([auditorHost, auroraHost, borealHost]).size !== 3) {
    throw new Error("All three deployment hostnames must be distinct.");
  }
} catch (err) {
  console.error(`Argument error: ${err.message}`);
  process.exit(2);
}

const SITES = [
  { folder: "sites/commitment-auditor", network: "commitment_auditor", local: "http://localhost:8090", bareLocal: "localhost:8090", host: auditorHost },
  { folder: "sites/aurora-pod", network: "aurora_pod", local: "http://localhost:8091", bareLocal: "localhost:8091", host: auroraHost },
  { folder: "sites/boreal-grid", network: "boreal_grid", local: "http://localhost:8092", bareLocal: "localhost:8092", host: borealHost },
];

// Verify all source directories exist BEFORE touching filesystem.
for (const site of SITES) {
  const src = path.join(ROOT, site.folder);
  try {
    await access(path.join(src, "agent-manifest.json"));
    await access(path.join(src, `${site.network}.hocon`));
  } catch {
    console.error(`Missing required source files in ${src}`);
    process.exit(1);
  }
}

const outDir = path.resolve(outArg);
// Refuse if outDir already exists — never delete user directories.
try {
  await access(outDir);
  console.error(`Refused: output directory already exists (${outDir}). Provide a new, non-existent path.`);
  process.exit(2);
} catch (err) {
  if (err && err.code !== "ENOENT") {
    console.error(`Cannot inspect output path ${outDir}: ${err.message}`);
    process.exit(1);
  }
}

function deploymentHeaders(network) {
  const publicFiles = [
    "/agent-manifest.json",
    `/${network}.network.json`,
    "/links.json",
    "/agent-mcp.json",
    "/.well-known/nsdeploy.json",
    "/.well-known/nsdeploy-agent.json",
  ];
  return (
    publicFiles.map((f) => `${f}\n  Access-Control-Allow-Origin: *\n`).join("") +
    "/runtime/sandbox-worker.js\n" +
    "  Content-Security-Policy: default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'\n"
  );
}

await mkdir(outDir, { recursive: false });

for (const site of SITES) {
  const src = path.join(ROOT, site.folder);
  const dst = path.join(outDir, site.host);
  const resolvedDst = path.resolve(dst);
  if (path.dirname(resolvedDst) !== outDir) {
    throw new Error(`Unsafe target path computed for ${site.host}`);
  }
  await cp(src, dst, { recursive: true });

  const rewriteFiles = [
    "index.html",
    "agent-manifest.json",
    `${site.network}.hocon`,
    "script.js",
    "bridge/bridge-actions.js",
    "bridge/commitment-rpc.html",
  ];
  for (const rel of rewriteFiles) {
    const filePath = path.join(dst, rel);
    try {
      let content = await readFile(filePath, "utf8");
      for (const peer of SITES) {
        content = content
          .replaceAll(peer.local, `https://${peer.host}`)
          .replaceAll(peer.bareLocal, peer.host);
      }
      await writeFile(filePath, content, "utf8");
    } catch (err) {
      if (err && err.code !== "ENOENT") throw err;
    }
  }

  execFileSync(
    process.execPath,
    [BUILD_NET, path.join(dst, `${site.network}.hocon`), "--manifest", path.join(dst, "agent-manifest.json")],
    { stdio: "inherit" }
  );
  await rm(path.join(dst, `${site.network}.hocon`));
  await writeFile(path.join(dst, "_headers"), deploymentHeaders(site.network), "utf8");
}

console.log(`Static HTTPS deployment bundles ready in ${outDir}`);
