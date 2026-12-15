import { access, copyFile, mkdir, readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { build } from "esbuild";

const source = new URL("../extension/", import.meta.url);
const output = new URL("../dist/extension/", import.meta.url);
const exists = async (path) => access(path).then(() => true, () => false);
await mkdir(output, { recursive: true });
const manifest = JSON.parse(await readFile(new URL("manifest.json", source), "utf8"));
// The manifest, pages, the service worker and the content script ship as they
// are; everything the pages import is bundled from the entry points below.
const copied = ["manifest.json", "index.html", "mic.html", manifest["background"]["service_worker"], "content.js", ...Object.values(manifest.icons),
  ...manifest.web_accessible_resources?.flatMap((entry) => entry.resources) ?? []];
for (const path of new Set(copied)) {
  if (!(await exists(new URL(path, source)))) throw new Error(`missing extension file: ${path}`);
  await copyFile(new URL(path, source), new URL(path, output));
}
const entries = ["composer.js", "setup.js", "mic.js"].filter((path) => exists(new URL(path, source)));
await build({ entryPoints: entries.map((path) => `extension/${path}`), outdir: "dist/extension",
  bundle: true, format: "esm", target: "chrome116", minify: true });
execFileSync("tailwindcss", ["-i", "extension/style.css", "-o", "dist/extension/style.css", "--minify"], { stdio: "inherit" });
