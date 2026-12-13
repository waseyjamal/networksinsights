import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { permissionsPolicy } from "../../config/headers";
import { cspHash } from "./hash";
import { headerPolicy, headerRules, readPage, renderHeadersFile } from "./headers-file";

// The per-tool override (ADR 0047) behind Cloudflare's own static-asset engine: `wrangler dev`
// over a tiny site with one approved override. It proves what the unit tests can only assume:
// that `! Content-Security-Policy` then a new value replaces the site-wide policy on that page
// alone, instead of adding a second policy that could only narrow it, and that
// `! Permissions-Policy` does the same for a page allowed the camera (ADR 0079): two such headers
// would both apply, and the site-wide one would keep the camera off. Slow tier: it starts a
// process (ADR 0043).

const web = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const PORT = 8797;
const SITE = `default-src 'none'; script-src 'self' '${cspHash("x()")}'`;
const WIDER = `${SITE}; connect-src 'self' https://api.example.com`;
const html = (policy: string, marker = "") =>
  `<!doctype html><html><head><meta http-equiv="content-security-policy" content="${policy}">${marker}</head><body><script>x()</script></body></html>`;

let root = "";
let server: ChildProcess | undefined;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "ni-override-"));
  const dist = join(root, "dist");
  mkdirSync(join(dist, "big-tool"), { recursive: true });
  mkdirSync(join(dist, "camera-tool"), { recursive: true });
  writeFileSync(join(dist, "index.html"), html(SITE));
  const marker = '<meta name="ni-security-override" content="adr=0051; cross-origin-isolated">';
  writeFileSync(join(dist, "big-tool", "index.html"), html(WIDER, marker));
  const camera = '<meta name="ni-security-override" content="adr=0079; permissions=camera">';
  writeFileSync(join(dist, "camera-tool", "index.html"), html(SITE, camera));
  const pages = [
    readPage("/", html(SITE)),
    readPage("/big-tool/", html(WIDER, marker)),
    readPage("/camera-tool/", html(SITE, camera)),
  ];
  writeFileSync(join(dist, "_headers"), renderHeadersFile(headerRules(pages)));
  writeFileSync(
    join(root, "wrangler.jsonc"),
    JSON.stringify({
      name: "override-test",
      compatibility_date: "2026-09-16",
      assets: { directory: "./dist" },
    }),
  );
  server = spawn(
    "pnpm",
    [
      "exec",
      "wrangler",
      "dev",
      "--config",
      join(root, "wrangler.jsonc"),
      "--ip",
      "127.0.0.1",
      "--port",
      String(PORT),
    ],
    {
      cwd: web,
      shell: process.platform === "win32",
      env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
    },
  );
  for (let attempt = 0; attempt < 120; attempt++) {
    try {
      await fetch(`http://127.0.0.1:${PORT}/`);
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  throw new Error("wrangler dev did not start");
}, 90_000);

afterAll(async () => {
  const exited = new Promise((resolve) => {
    server?.once("exit", resolve);
    setTimeout(resolve, 10_000);
  });
  // On Windows the shell's child (workerd) outlives a plain kill; end the whole tree, and wait for
  // taskkill to return: the shell can exit before workerd lets go of `.wrangler/state` in `root`.
  if (process.platform === "win32" && server?.pid) {
    const killer = spawn("taskkill", ["/pid", String(server.pid), "/t", "/f"]);
    await new Promise((resolve) => {
      killer.once("exit", resolve);
      killer.once("error", resolve);
    });
  } else {
    server?.kill();
  }
  await exited;
  // Windows releases the files a moment after the process ends, and a workerd stopped while it
  // starts can still add files to `.wrangler/state`. rmSync's own retries repeat only the last
  // rmdir, never the walk, so retry the whole removal: 20 tries, 250 ms apart, as before.
  for (let attempt = 1; ; attempt++) {
    try {
      rmSync(root, { recursive: true, force: true });
      break;
    } catch (error) {
      if (attempt === 20) throw error;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
}, 30_000);

describe("a per-tool security override behind Cloudflare's engine", { tags: ["slow"] }, () => {
  it("leaves every other page on the site-wide policy", async () => {
    const response = await fetch(`http://127.0.0.1:${PORT}/`);
    expect(response.headers.get("content-security-policy")).toBe(headerPolicy(SITE));
    expect(response.headers.get("cross-origin-embedder-policy")).toBe(null);
    expect(response.headers.get("permissions-policy")).toBe(permissionsPolicy());
  });

  it("allows the camera on the page that asked for it, with one Permissions-Policy", async () => {
    const response = await fetch(`http://127.0.0.1:${PORT}/camera-tool/`);
    expect(response.headers.get("permissions-policy")).toBe(permissionsPolicy(["camera"]));
    expect(response.headers.get("permissions-policy")).toContain("camera=(self), ");
    expect(response.headers.get("content-security-policy")).toBe(headerPolicy(SITE));
  });

  it("replaces the policy on the override page, with one policy, and isolates it", async () => {
    const response = await fetch(`http://127.0.0.1:${PORT}/big-tool/`);
    // One header value: a second, appended policy would show as a comma-joined pair.
    expect(response.headers.get("content-security-policy")).toBe(headerPolicy(WIDER));
    expect(response.headers.get("cross-origin-embedder-policy")).toBe("require-corp");
    expect(response.headers.get("cross-origin-opener-policy")).toBe("same-origin");
  });
});
