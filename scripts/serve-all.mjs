// Serve all three Open Agentic Websites locally on distinct origins (localhost:8090/8091/8092)
// with CORS enabled via the official serve_site.mjs.
import { spawn } from "node:child_process";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const SERVE = path.join(ROOT, "vendor/agentic-web/skills/agentify-website/scripts/serve_site.mjs");

const SERVERS = [
  { name: "commitment-auditor", dir: "sites/commitment-auditor", host: "localhost", port: "8090" },
  { name: "aurora-pod", dir: "sites/aurora-pod", host: "localhost", port: "8091" },
  { name: "boreal-grid", dir: "sites/boreal-grid", host: "localhost", port: "8092" },
];

const children = [];

for (const srv of SERVERS) {
  const child = spawn(
    process.execPath,
    [SERVE, path.join(ROOT, srv.dir), "--host", srv.host, "--port", srv.port],
    { stdio: "inherit" }
  );
  children.push(child);
  console.log(`[serve-all] ${srv.name} -> http://${srv.host}:${srv.port}/`);
}

function shutdown() {
  for (const child of children) {
    if (!child.killed) child.kill("SIGTERM");
  }
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
