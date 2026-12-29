// Runs this package's panel in a real Chrome against the host production runs.
//
//   node panel-preview/check.mjs [--zip dist/tweezer-0.3.3.zip] [--host https://langboard.yamon.io]
//                               [--language ko] [--theme light] [--widgets auto]
//                               [--json dist/panel-check.json] [--png dist/panel-check.png]
//
// It reads the host's public panel SDK manifest and mirrors the widget module and
// stylesheet the host serves, starts the stand-in of serve.mjs with them, mounts the
// package in a sandboxed frame as the host does and exercises the panel through the
// official runtime: connecting, widgets and design, the queue and its draft state, the
// card request, and the drag payload. The user's own Chrome is never touched.
//
// The widget module is the host's published one when it has the names panels need. When
// it has not, --widgets decides: `auto`, the default, runs the panel against the reference
// module built from widgets.tsx under the host's stylesheet and still fails the check on
// the published module; `published` keeps the host's module, so the panel fails as it does
// for a user; `reference` always uses the reference module.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build as bundle } from "esbuild";
import { CHROME, attach, connect, evaluate, sleep } from "./cdp.mjs";
import { root, startHost } from "./serve.mjs";

const args = Object.fromEntries(process.argv.slice(2).map((argument, index, all) => argument.startsWith("--") && [argument.slice(2), all[index + 1]]).filter(Boolean));
const language = args.language ?? "ko";
const ko = language.startsWith("ko");
const here = dirname(fileURLToPath(import.meta.url));
// The names a host's widget module hands a panel, as the panel SDK's contract gives them.
const WIDGETS = ["React", "createRoot", "Button", "Textarea", "Badge", "Input", "mount", "mountNote"];
const labels = ko
  ? { queue: "큐에 담기", submit: "보드에 앱 카드 생성", create: "보드에 생성", created: "생성됨", queued: "캡처 큐에 추가했습니다" }
  : { queue: "Add to queue", submit: "Create app card", create: "Create", created: "Created", queued: "Added to capture queue" };
const sample = {
  url: "https://shop.example/orders/1042", selector: 'button[data-testid="cancel-order"]', title: "주문 취소 버튼이 안 눌려요",
  elementText: "주문 취소", note: "눌러도 아무 일도 일어나지 않습니다.",
};

const expect = (condition, message) => { if (!condition) throw new Error(message); };
async function until(probe, what, timeout = 15000) {
  const end = Date.now() + timeout;
  let last = "";
  while (Date.now() < end) {
    try {
      const value = await probe();
      if (value) return value;
    } catch (error) { last = ` (${error.message})`; }
    await sleep(100);
  }
  throw new Error(`timed out waiting for ${what}${last}`);
}

// The widget files the host serves, kept under their own names with a manifest that points at them.
async function mirror(host, manifest, directory) {
  mkdirSync(directory, { recursive: true });
  const saved = [];
  const read = async (url) => {
    const name = basename(new URL(url, host).pathname);
    if (saved.some((item) => item.name === name)) return;
    const response = await fetch(new URL(url, host), { signal: AbortSignal.timeout(60000) });
    expect(response.ok, `${url}: HTTP ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    writeFileSync(join(directory, name), bytes);
    saved.push({ name, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") });
    if (!name.endsWith(".css")) {
      // A module brings its own chunks by relative address.
      for (const specifier of new Set(bytes.toString("utf8").match(/(?:from|import)\s*\(?\s*"\.\/[^"]+"/g) ?? [])) {
        await read(new URL(specifier.match(/"\.\/([^"]+)"/)[1], new URL(url, host)).href);
      }
    }
  };
  await read(manifest.module_url);
  await read(manifest.css_url);
  const local = (url) => `/assets/${basename(new URL(url, host).pathname)}`;
  writeFileSync(join(directory, "manifest.json"), JSON.stringify({ module_url: local(manifest.module_url), css_url: local(manifest.css_url) }));
  return saved;
}

// A widget module of this repository when the host's published one is missing names, under
// the host's stylesheet: the panel is then run against the contract, not the host.
async function referenceWidgets(directory, stylesheet) {
  mkdirSync(directory, { recursive: true });
  await bundle({
    entryPoints: [join(here, "widgets.tsx")], bundle: true, format: "esm", minify: true, jsx: "automatic",
    outfile: join(directory, "widgets.js"), define: { "process.env.NODE_ENV": '"production"' }, logLevel: "silent",
  });
  copyFileSync(stylesheet, join(directory, "main.css"));
  writeFileSync(join(directory, "manifest.json"), JSON.stringify({ module_url: "/assets/widgets.js", css_url: "/assets/main.css" }));
}

// One headless Chrome in a private profile, with the panel's own script context at hand.
async function openChrome() {
  const profile = mkdtempSync(join(tmpdir(), "tweezer-panel-check-"));
  const child = spawn(CHROME, [
    `--user-data-dir=${profile}`, "--remote-debugging-port=0", "--headless=new", "--no-first-run", "--no-default-browser-check",
    "--disable-sync", "--hide-scrollbars", "--force-color-profile=srgb", "--window-size=1280,900", "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe"] });
  const portFile = join(profile, "DevToolsActivePort");
  const exists = (file) => { try { readFileSync(file, "utf8"); return true; } catch { return false; } };
  for (let i = 0; i < 200 && !exists(portFile); i++) await sleep(100);
  const [port, path] = readFileSync(portFile, "utf8").split("\n");
  // A sandboxed frame is its own process in Chrome: it attaches as a target of its own, and its
  // script context belongs to that session. The page's frame tree does not list it.
  const frames = new Set();
  const contexts = new Map();
  const console_ = [];
  const browser = await connect(`ws://127.0.0.1:${port}${path}`, (method, params, sessionId) => {
    if (method === "Target.attachedToTarget" && params.targetInfo.type === "iframe") {
      frames.add(params.sessionId);
      void browser.send("Runtime.enable", {}, params.sessionId).catch(() => {});
    }
    if (method === "Target.detachedFromTarget") {
      // A frame that navigates from its first empty document to the panel page is attached
      // twice: the first session goes away, and its context with it.
      frames.delete(params.sessionId);
      for (const key of [...contexts.keys()]) if (key.startsWith(`${params.sessionId}:`)) contexts.delete(key);
    }
    if (method === "Runtime.executionContextCreated") {
      // A frame shows one default context at a time: the document it holds now.
      if (params.context.auxData?.isDefault) {
        for (const key of [...contexts.keys()]) if (key.startsWith(`${sessionId}:`) && contexts.get(key).auxData?.isDefault) contexts.delete(key);
      }
      contexts.set(`${sessionId}:${params.context.id}`, { sessionId, ...params.context });
    }
    if (method === "Runtime.executionContextDestroyed") contexts.delete(`${sessionId}:${params.executionContextId}`);
    if (method === "Runtime.executionContextsCleared") for (const key of [...contexts.keys()]) if (key.startsWith(`${sessionId}:`)) contexts.delete(key);
    if (method === "Runtime.exceptionThrown") console_.push(`exception: ${params.exceptionDetails.exception?.description ?? params.exceptionDetails.text}`);
    if (method === "Log.entryAdded" && ["error", "warning"].includes(params.entry.level)) console_.push(`${params.entry.level}: ${params.entry.text} ${params.entry.url ?? ""}`.trim());
    if (method === "Runtime.consoleAPICalled" && ["error", "warning", "assert"].includes(params.type)) {
      console_.push(`console.${params.type}: ${params.args.map((argument) => argument.value ?? argument.description ?? "").join(" ")}`);
    }
  });
  const { targetId } = await browser.send("Target.createTarget", { url: "about:blank" });
  const sessionId = await attach(browser, targetId);
  for (const domain of ["Page", "Runtime", "Log"]) await browser.send(`${domain}.enable`, {}, sessionId);
  await browser.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, sessionId);
  await browser.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  const page = (expression) => evaluate(browser, sessionId, expression);
  // An expression in the panel's frame: the default context of the frame attached last.
  const frame = async (expression) => {
    const session = [...frames].at(-1);
    const context = [...contexts.values()].filter((item) => item.sessionId === session && item.auxData?.isDefault).at(-1);
    if (!context) {
      // A panel that cannot start says why as text and disposes itself; the host then takes its frame away.
      const state = await page("({ status: window.__host?.status, attached: window.__host?.frame?.isConnected ?? null, errors: window.__host?.errors ?? [] })");
      expect(state.attached !== false, `the panel removed itself after connecting (host status ${state.status}${state.errors.length ? `: ${state.errors.join("; ")}` : ""})`);
      expect(false, "the panel frame has no script context");
    }
    return evaluate(browser, context.sessionId, expression, { contextId: context.id });
  };
  // What the panel's frame holds when a check fails: the frames attached, their default
  // contexts, and the document each one shows.
  const diagnose = async () => {
    const lines = [`frames attached: ${frames.size}; contexts: ${contexts.size}`];
    for (const context of contexts.values()) {
      lines.push(`  context ${context.id} session ${context.sessionId.slice(0, 8)} origin ${context.origin} default ${Boolean(context.auxData?.isDefault)} frame ${JSON.stringify(context.auxData?.frameId ?? null)}`);
      if (!frames.has(context.sessionId) || !context.auxData?.isDefault) continue;
      try {
        lines.push("    " + await evaluate(browser, context.sessionId, "location.href + ' | ' + document.readyState + ' | children ' + (document.body?.children.length ?? -1) + ' | h1 ' + (document.querySelector('h1')?.textContent ?? 'none')", { contextId: context.id }));
      } catch (error) {
        lines.push(`    (not readable: ${error.message})`);
      }
    }
    lines.push(`  host: ${await page("JSON.stringify({ status: window.__host?.status, frames: document.querySelectorAll('iframe').length, errors: window.__host?.errors ?? [] })")}`);
    return lines.join("\n");
  };
  return {
    console: console_, page, frame, diagnose,
    open: async (url) => {
      await browser.send("Page.navigate", { url }, sessionId);
      await until(() => page("document.readyState === 'complete' && Boolean(window.__host)"), "the board page");
    },
    picture: async (out) => {
      const { data } = await browser.send("Page.captureScreenshot", { format: "png" }, sessionId);
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, Buffer.from(data, "base64"));
    },
    close: async () => {
      try { await browser.send("Browser.close"); } catch { /* already gone */ }
      browser.close();
      for (let i = 0; i < 30 && child.exitCode === null; i++) await sleep(100);
      if (child.exitCode === null) child.kill("SIGTERM");
      for (let i = 0; i < 10; i++) {
        try { rmSync(profile, { recursive: true, force: true }); break; } catch { await sleep(300); }
      }
    },
  };
}

const setValue = (name, value) => `(() => {
  const field = document.querySelector('[name="${name}"]');
  if (!field) throw new Error("no field ${name}");
  const kind = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(kind, "value").set.call(field, ${JSON.stringify(value)});
  field.dispatchEvent(new Event("input", { bubbles: true }));
  return true;
})()`;
const click = (label) => `(() => {
  const button = [...document.querySelectorAll("button")].find((item) => item.textContent.trim() === ${JSON.stringify(label)});
  if (!button) throw new Error("no button ${label}");
  button.click();
  return true;
})()`;

const hostOrigin = args.host ?? "https://langboard.yamon.io";
const version = JSON.parse(readFileSync(join(root, "manifest.json"))).declaration.version;
const zip = join(root, args.zip ?? `dist/tweezer-${version}.zip`);
const published = join(root, "dist", "sdk", "prod-assets");
const report = { at: new Date().toISOString(), host: hostOrigin, zip, sha256: createHash("sha256").update(readFileSync(zip)).digest("hex"), checks: [] };
let failed = false;
const check = async (name, run) => {
  try {
    report.checks.push({ name, ok: true, detail: await run() });
    console.log(`ok    ${name}: ${report.checks.at(-1).detail}`);
  } catch (error) {
    failed = true;
    // A check that read the panel's frame and found it not drawn says what the frame holds.
    if (/undefined|no field|no button|timed out waiting for the (queue|created)/.test(error.message) && chrome) console.log(`      ${String(await chrome.diagnose()).replaceAll("\n", "\n      ")}`);
    report.checks.push({ name, ok: false, detail: error.message });
    console.log(`FAIL  ${name}: ${error.message}`);
  }
};

const response = await fetch(`${hostOrigin}/panel-sdk-resources.json`, { signal: AbortSignal.timeout(20000) });
expect(response.ok, `${hostOrigin}/panel-sdk-resources.json: HTTP ${response.status}`);
const readback = await response.json();
report.host_panel_sdk = readback.host_panel_sdk;
report.host_runtime_sdk = readback.host_runtime_sdk;
report.mirrored = await mirror(hostOrigin, readback, published);
report.widget_module = { mode: args.widgets ?? "auto", url: new URL(readback.module_url, hostOrigin).href };

const chrome = await openChrome();
let host;
try {
  await check("the host publishes the widget module panels need", async () => {
    const exported = await chrome.page(`import(${JSON.stringify(report.widget_module.url)}).then((module) => Object.keys(module))`);
    const missing = WIDGETS.filter((name) => !exported.includes(name));
    report.widget_module.exports = exported;
    expect(!missing.length, `${readback.module_url} exports ${JSON.stringify(exported)}; panels need ${missing.join(", ")}`);
    return `${readback.module_url}: ${exported.length} names`;
  });
  let assets = published;
  report.widget_module.used = "published";
  if (report.widget_module.mode === "reference" || (report.widget_module.mode === "auto" && !report.checks.at(-1).ok)) {
    assets = join(root, "dist", "sdk", "reference-assets");
    await referenceWidgets(assets, join(published, basename(new URL(readback.css_url, hostOrigin).pathname)));
    report.widget_module.used = "reference";
    console.log("note  the panel runs against panel-preview/widgets.tsx under the host's stylesheet");
  }
  host = await startHost({ zip, assets });
  report.package = host.package;
  await chrome.open(`${host.origin.ui}/?language=${language}&theme=${args.theme ?? "light"}`);
  await check("the package ships the panel SDK the host runs", async () => {
    expect(report.host_panel_sdk.name === "@langboard/app-panel", `the host reports ${JSON.stringify(report.host_panel_sdk)}`);
    expect(host.package.panelModuleSha256 === report.host_panel_sdk.module_sha256,
      `the package's module is ${host.package.panelModuleSha256} and the host's is ${report.host_panel_sdk.module_sha256}`);
    return `@langboard/app-panel ${report.host_panel_sdk.version}, module ${report.host_panel_sdk.module_sha256.slice(0, 16)}… on both sides`;
  });
  await check("the panel connects through the host runtime", async () => {
    const status = await until(() => chrome.page("window.__host?.status === 'ready' ? 'ready' : window.__host?.status === 'error' ? 'error' : null"), "the panel to become ready");
    const errors = await chrome.page("window.__host.errors");
    expect(status === "ready", `status ${status}${errors.length ? `: ${errors.join("; ")}` : ""}`);
    return `ready under @langboard/host-runtime ${report.host_runtime_sdk.version}, package ${host.package.version}`;
  });
  await check("the panel is drawn with the host's widgets and design", async () => {
    // The host is ready a moment before the panel's first paint.
    const seen = await until(() => chrome.frame(`(() => ({
      title: document.querySelector("h1")?.textContent,
      fields: ["url", "selector", "elementText", "title", "note"].filter((name) => !document.querySelector('[name="' + name + '"]')),
      buttons: [...document.querySelectorAll("button")].map((button) => button.textContent.trim()),
      submit: document.querySelector("button[type=submit]")?.className ?? "",
      background: getComputedStyle(document.body).backgroundColor,
      token: document.documentElement.style.getPropertyValue("--background"),
      stylesheet: Boolean(document.querySelector("link[rel=stylesheet]")),
    }))()`).then((value) => (value.title === "Tweezer" ? value : null)).catch(() => null), "the panel to be drawn");
    expect(seen.title === "Tweezer", `title ${JSON.stringify(seen.title)}`);
    expect(!seen.fields.length, `fields missing: ${seen.fields.join(", ")}`);
    expect(seen.buttons.includes(labels.queue) && seen.buttons.includes(labels.submit), `buttons ${JSON.stringify(seen.buttons)}`);
    expect(/inline-flex/.test(seen.submit), `the submit button is not the host's: ${JSON.stringify(seen.submit)}`);
    expect(seen.token && seen.background !== "rgba(0, 0, 0, 0)", `no design: background ${seen.background}, token ${JSON.stringify(seen.token)}`);
    expect(seen.stylesheet, "the host stylesheet is not attached");
    return `host button, background ${seen.background}, token ${seen.token}`;
  });
  await check("a capture goes into the queue and into the host's session state", async () => {
    for (const [name, value] of Object.entries(sample)) await chrome.frame(setValue(name, value));
    await chrome.frame(click(labels.queue));
    const feedback = await chrome.frame(`document.querySelector('[role=status]')?.textContent ?? ""`);
    expect(feedback.includes(labels.queued), `feedback ${JSON.stringify(feedback)}`);
    const saved = await until(() => chrome.page("window.__host.states.at(-1)?.captures?.[0] ?? null"), "the host to receive the queue");
    for (const [name, value] of Object.entries(sample)) expect(saved[name] === value, `the host holds ${name} ${JSON.stringify(saved[name])}, not ${JSON.stringify(value)}`);
    return `${saved.title} · ${saved.selector}`;
  });
  await check("the queue comes back when the board remounts the panel", async () => {
    await chrome.page("window.__host.remount()");
    await until(() => chrome.page("window.__host.status === 'ready'"), "the remounted panel");
    const items = await until(() => chrome.frame("document.querySelectorAll('li[draggable=true]').length"), "the queue to be drawn");
    expect(items === 1, `${items} queued items after the remount`);
    return "one queued item restored from the host's session cache";
  });
  await check(`"${labels.create}" makes an app card through the host`, async () => {
    await chrome.frame(click(labels.create));
    const card = await until(() => chrome.page("window.__host.cards[0] ?? null"), "the host to make the card");
    const made = host.created[0];
    expect(card.title === sample.title, `card title ${JSON.stringify(card.title)}`);
    expect(made.description.includes(sample.url) && made.description.includes(sample.selector) && made.description.includes(sample.note), `description ${JSON.stringify(made.description)}`);
    // The badge is a host widget; only its text is this package's.
    await until(() => chrome.frame(`[...document.querySelectorAll("li[draggable=true] *")].some((node) => node.children.length === 0 && node.textContent.trim() === ${JSON.stringify(labels.created)})`), "the created badge");
    return `${card.uid} "${card.title}", description ${made.description.length} characters`;
  });
  await check("a queued item carries the card the board takes on drop", async () => {
    const carried = await chrome.frame(`(() => {
      const data = new DataTransfer();
      document.querySelector("li[draggable=true]").dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: data }));
      return { card: data.getData("application/x-langboard-app-card"), text: data.getData("text/plain") };
    })()`);
    const record = JSON.parse(carried.card);
    expect(record.app_key === "tweezer" && record.title === sample.title, `payload ${carried.card}`);
    expect(record.description.includes(sample.url) && carried.text === sample.title, "the payload and its plain text do not name the capture");
    return `${Object.keys(record).sort().join(", ")}`;
  });
  await chrome.picture(join(root, args.png ?? "dist/panel-check.png"));
  await check("nothing is refused or thrown in the panel", async () => {
    const console_ = [...new Set(chrome.console)];
    const refused = console_.filter((line) => /Refused|exception:|console\.error/.test(line));
    expect(!refused.length, refused.join(" | "));
    return console_.length ? `only ${console_.length} notices` : "no console output";
  });
  report.console = [...new Set(chrome.console)];
} finally {
  await chrome.close();
  await host?.close();
}
writeFileSync(join(root, args.json ?? "dist/panel-check.json"), `${JSON.stringify(report, null, 2)}\n`);
console.log(`${failed ? "FAILED" : "passed"}: ${report.checks.filter((item) => item.ok).length}/${report.checks.length} checks · ${args.json ?? "dist/panel-check.json"}`);
process.exit(failed ? 1 : 0);
