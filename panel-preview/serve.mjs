// A Langboard host in miniature, to run this package's panel the way the real one does.
//
// The real host (Langboard/langboard: `AppPanel.tsx` on the board page and
// `AppPackageSettingsApi.py` for the files) serves a package under a content-addressed
// address with strict headers, swaps in its own `panel/host.mjs`, mounts the entry in a
// sandboxed iframe and drives it with `@langboard/host-runtime`. This does the same on
// two loopback ports — one for the UI, one for the package files, as in a real
// deployment — with the official runtime pinned in scripts/sdk_artifacts.py, so the
// panel can be exercised without a Langboard account.
//
//   node panel-preview/serve.mjs [--zip dist/tweezer-0.3.2.zip] [--assets dist/sdk/prod-assets]
//
// `--assets` holds the widget module and stylesheet of a real host with a manifest naming
// them; panel-preview/check.mjs mirrors them from production. Without them the panel
// connects but gets no widgets. Open the printed address to use the panel by hand.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const root = join(here, "..");
const APP = "tweezer";
const BOARD = "Board000001";
// What Python's mimetypes answers for these, which is what the host sends.
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
const CORS = { "Access-Control-Allow-Origin": "*" };

const sdkFile = (artifact) => execFileSync("python3", [join(root, "scripts", "sdk_artifacts.py"), "path", artifact], { encoding: "utf8" }).trim();
// One file read straight out of an official package, without unpacking it anywhere.
const packaged = (artifact, name) => execFileSync("tar", ["-xOzf", sdkFile(artifact), name], { maxBuffer: 1 << 24 });

function readPackage(zip) {
  const dir = mkdtempSync(join(tmpdir(), "tweezer-panel-"));
  execFileSync("python3", ["-m", "zipfile", "-e", zip, dir]);
  const files = new Map();
  const walk = (relative = "") => {
    for (const entry of readdirSync(join(dir, relative), { withFileTypes: true })) {
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(name);
      else files.set(name, readFileSync(join(dir, name)));
    }
  };
  walk();
  rmSync(dir, { recursive: true, force: true });
  return files;
}

function readAssets(directory) {
  const files = new Map();
  if (!directory) return { files, manifest: null };
  const walk = (relative = "") => {
    for (const entry of readdirSync(join(directory, relative), { withFileTypes: true })) {
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(name);
      else files.set(name, readFileSync(join(directory, name)));
    }
  };
  walk();
  return { files, manifest: files.has("manifest.json") ? JSON.parse(files.get("manifest.json")) : null };
}

const json = (value) => Buffer.from(JSON.stringify(value));

export async function startHost({ zip, assets }) {
  const body = readFileSync(zip);
  const digest = createHash("sha256").update(body).digest("hex");
  const files = readPackage(zip);
  const manifest = JSON.parse(files.get("manifest.json"));
  const { files: mirrored, manifest: resources } = readAssets(assets);
  const runtime = packaged("host-runtime", "package/dist/index.mjs");
  const panelSdk = packaged("panel", "package/dist/index.mjs");
  const origin = { ui: "", api: "" };
  const revision = { app: "a".repeat(64), binding: "b".repeat(64) };
  const permission = () => ({
    key: APP, version: manifest.declaration.version,
    panel: { url: `${origin.api}/apps/packages/${APP}/${digest}/${manifest.panel_entry}`, name: manifest.declaration.panel.name },
    app_revision: revision.app, binding_revision: revision.binding, binding_uid: "Binding0001",
  });
  const created = [];

  const handle = async (request, response) => {
    const path = decodeURIComponent(new URL(request.url, "http://stand-in").pathname);
    const send = (status, type, payload, headers = {}) => {
      response.writeHead(status, { "Content-Type": type, "Content-Length": payload.length, ...headers });
      response.end(payload);
    };
    const notFound = () => send(404, "text/plain", Buffer.from("Not found"));
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    try {
      // The package files, on the address the panel entry names.
      const asset = path.match(/^\/apps\/packages\/tweezer\/([0-9a-f]{64})\/(panel\/[A-Za-z0-9_./-]+)$/);
      if (asset) {
        if (asset[1] !== digest || !files.has(asset[2])) return notFound();
        const name = asset[2];
        const payload = name === "panel/host.mjs" ? Buffer.from(`export const hostOrigin = ${JSON.stringify(origin.ui)};`) : files.get(name);
        return send(200, TYPES[name.slice(name.lastIndexOf("."))] ?? "application/octet-stream", payload, {
          ...CORS, "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
          "Content-Security-Policy": `sandbox allow-scripts; default-src 'none'; script-src 'self' ${origin.ui}; style-src 'self' ${origin.ui}; img-src 'self' data:; font-src 'self' ${origin.ui}; connect-src 'none'; frame-ancestors ${origin.ui}; base-uri 'none'; form-action 'none'`,
        });
      }
      if (path === "/") return send(200, "text/html; charset=utf-8", readFileSync(join(here, "host.html")));
      if (path === "/vendor/host-runtime.mjs") return send(200, "text/javascript; charset=utf-8", runtime, CORS);
      if (path === "/vendor/app-panel.mjs") return send(200, "text/javascript; charset=utf-8", panelSdk, CORS);
      if (path === "/panel-sdk-resources.json") {
        return send(200, "application/json", json({ version: 1, ...(resources ?? {}) }));
      }
      if (path.startsWith("/assets/")) {
        const payload = mirrored.get(path.slice("/assets/".length));
        return payload ? send(200, path.endsWith(".css") ? "text/css; charset=utf-8" : "text/javascript; charset=utf-8", payload, CORS) : notFound();
      }
      if (path === `/board/${BOARD}/apps/${APP}/panel`) return send(200, "application/json", json(permission()));
      // The board's answer to a panel read; Tweezer's panel asks for none today.
      if (path === `/board/${BOARD}/apps/${APP}/panel/resources` && request.method === "POST") {
        return send(200, "application/json", json({ items: [], next_cursor: null }));
      }
      // A card made from the panel, by the rules of the host's PanelCreateCardForm.
      if (path === `/board/${BOARD}/apps/${APP}/panel/cards` && request.method === "POST") {
        const form = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
        if (form.app_revision !== revision.app || form.binding_revision !== revision.binding) return send(409, "application/json", json({ detail: "Conflict" }));
        const title = typeof form.title === "string" ? form.title.trim() : "";
        if (!title || title.length > 300 || (form.description ?? "").length > 65536) return send(400, "application/json", json({ detail: "Bad Request" }));
        const card = { uid: `Card${String(created.length + 1).padStart(7, "0")}`, project_column_uid: "Column0001", title, owner_app_key: APP };
        created.push({ title, description: form.description ?? "" });
        return send(200, "application/json", json({ card, created: true }));
      }
      return notFound();
    } catch (error) {
      return send(500, "text/plain", Buffer.from(String(error?.stack ?? error)));
    }
  };

  const listen = () => new Promise((done) => {
    const server = createServer((request, response) => void handle(request, response));
    server.listen(0, "127.0.0.1", () => done(server));
  });
  const [ui, api] = [await listen(), await listen()];
  origin.ui = `http://127.0.0.1:${ui.address().port}`;
  origin.api = `http://127.0.0.1:${api.address().port}`;
  return {
    origin, digest, created, permission,
    package: { version: manifest.declaration.version, panelModuleSha256: createHash("sha256").update(files.get("panel/sdk/index.mjs")).digest("hex") },
    close: () => Promise.all([ui, api].map((server) => new Promise((done) => server.close(done)))),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = Object.fromEntries(process.argv.slice(2).map((argument, index, all) => argument.startsWith("--") && [argument.slice(2), all[index + 1]]).filter(Boolean));
  const version = JSON.parse(readFileSync(join(root, "manifest.json"))).declaration.version;
  const host = await startHost({ zip: join(root, args.zip ?? `dist/tweezer-${version}.zip`), assets: args.assets });
  console.log(`${host.origin.ui}/  (package files on ${host.origin.api})`);
}
