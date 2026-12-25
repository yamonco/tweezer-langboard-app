// The panel SDK the package ships, against the official host runtime, without a browser.
//
// A board page and its sandboxed frame talk over a MessageChannel: the host's
// `@langboard/host-runtime` on one side, the package's `panel/sdk/index.mjs` on the other.
// Two windows standing in for them are enough to run that handshake here, so CI covers it
// without a Chrome. panel-preview/check.mjs runs the whole package in a real Chrome.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const MODULE = "package/dist/index.mjs";
const packaged = (artifact) => execFileSync("tar", ["-xOzf", execFileSync("python3", [join(root, "scripts", "sdk_artifacts.py"), "path", artifact], { encoding: "utf8" }).trim(), MODULE], { maxBuffer: 1 << 24 });

const panel = await import(pathToFileURL(join(root, "panel", "sdk", "index.mjs")).href);
const runtime = await import(`data:text/javascript;base64,${packaged("host-runtime").toString("base64")}`);

const BOARD = "https://board.example";
const LEGACY = ["signals.list", "resources.list", "interactions.list", "interactions.open", "runtimes.open"];
const tokens = (light) => Object.fromEntries(panel.PANEL_DESIGN_TOKENS.map((name) => [name, name === "--radius" ? "0.5rem" : light ? "0 0% 100%" : "240 6% 10%"]));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(read) {
  for (let i = 0; i < 200; i++) {
    const value = read();
    if (value) return value;
    await sleep(10);
  }
  assert.fail("the host runtime did not answer in time");
}

// A window is its origin, the window above it and who listens to its messages. A message
// carries its sender, as a browser adds it.
class Window {
  constructor(origin, parent = null) {
    this.origin = origin;
    this.parent = parent;
    this.listeners = new Map();
  }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(listener);
  }
  removeEventListener(type, listener) {
    this.listeners.get(type)?.delete(listener);
  }
  postMessage(data, targetOrigin, transfer = []) {
    const event = { data, origin: globalThis.window.origin, source: globalThis.window, ports: transfer };
    for (const listener of this.listeners.get("message") ?? []) listener(event);
  }
}

// The package's panel in a frame on a board page, connected through the official runtime.
// What the runtime answers — ready, a state write, a removal — comes a message later.
async function mount(t, { binding = true, state = null, dark = false, supportedOperations = LEGACY } = {}) {
  const board = new Window(BOARD);
  const frame = {
    contentWindow: new Window("null", board), sandbox: undefined, removed: 0,
    setAttribute(name, value) { this[name === "sandbox" ? "sandbox" : name] = value; },
    remove() { this.removed += 1; },
  };
  const seen = { states: [], requests: [], ready: 0, closed: 0, errors: [] };
  globalThis.window = frame.contentWindow;
  const connecting = panel.connectPanel({ expectedHostOrigin: BOARD });
  globalThis.window = board;
  const dispose = runtime.createPanelHost({
    frame,
    supportedOperations,
    context: { project_uid: "Board000001", app_key: "tweezer", app_version: "0.3.2", language: "ko", ...(binding ? { binding: { uid: "Binding0001", revision: "b".repeat(64) } } : {}) },
    state,
    design: { mode: dark ? "dark" : "light", tokens: tokens(!dark) },
    onState: (next) => seen.states.push(next),
    onRequest: async (operation, params) => {
      seen.requests.push({ operation, params });
      return { items: [], next_cursor: null };
    },
    onReady: () => { seen.ready += 1; },
    onClose: () => { seen.closed += 1; },
    onError: (error) => seen.errors.push(String(error?.message ?? error)),
  });
  const session = await connecting;
  t.after(() => session.dispose());
  return { session, dispose, seen, frame };
}

test("the panel SDK in the package is the official module, byte for byte", () => {
  assert.deepEqual(readFileSync(join(root, "panel", "sdk", "index.mjs")), packaged("panel"));
});

test("a panel connects to the official runtime and receives what the board sends", async (t) => {
  const { session, seen, frame } = await mount(t, { state: { captures: [{ id: "cap-1", title: "Saved before" }], draftUrl: "https://shop.example" } });
  assert.equal(await until(() => seen.ready), 1);
  assert.deepEqual(frame.sandbox, "allow-scripts allow-forms");
  assert.deepEqual(session.context.binding, { uid: "Binding0001", revision: "b".repeat(64) });
  assert.equal(session.context.app_key, "tweezer");
  assert.equal(session.context.language, "ko");
  assert.deepEqual(session.supportedOperations, LEGACY);
  assert.equal(session.state.captures[0].title, "Saved before");
  assert.equal(session.design.mode, "light");
  // No widget resources were sent, so there is nothing to load.
  assert.equal(await session.widgets, null);
  session.dispose();
  assert.equal(await until(() => frame.removed), 1);
});

test("a board without a binding connects as it did before bindings existed", async (t) => {
  const { session, seen } = await mount(t, { binding: false });
  assert.equal(await until(() => seen.ready), 1);
  assert.equal(session.context.binding, undefined);
  session.dispose();
});

test("what the panel saves is what the board receives", async (t) => {
  const { session, seen } = await mount(t);
  const saved = { captures: [{ id: "cap-2", title: "주문 취소 버튼이 안 눌려요", url: "https://shop.example/orders/1042", selector: 'button[data-testid="cancel-order"]', cardUid: "" }], draftUrl: "", draftSelector: "", draftTitle: "", draftElementText: "", draftNote: "" };
  session.saveState(saved);
  assert.deepEqual(await until(() => seen.states[0]), saved);
  session.dispose();
});

test("a request the board advertises is answered there; one it does not advertise is refused on the spot", async (t) => {
  const { session, seen } = await mount(t);
  assert.deepEqual(await session.request("resources.list", { cursor: null }), { items: [], next_cursor: null });
  assert.deepEqual(seen.requests, [{ operation: "resources.list", params: { cursor: null } }]);
  assert.equal(session.supportedOperations.includes("connections.read"), false);
  await assert.rejects(session.request("connections.read", { connection_uid: "Connection0001" }), /Unsupported panel operation/);
  assert.equal(seen.requests.length, 1);
  session.dispose();
});

test("a board that advertises connection reads reaches the panel as such", async (t) => {
  const { session, seen } = await mount(t, { supportedOperations: [...LEGACY, "connections.read"] });
  assert.equal(session.supportedOperations.includes("connections.read"), true);
  assert.equal(session.supportedOperations.length, LEGACY.length + 1);
  session.dispose();
});

test("the design follows the board, and a panel that closes takes its frame with it", async (t) => {
  const { session, dispose, seen, frame } = await mount(t, { dark: true });
  assert.equal(session.design.mode, "dark");
  assert.equal(session.design.tokens["--background"], "240 6% 10%");
  dispose.updateDesign({ mode: "light", tokens: tokens(true) });
  await until(() => session.design.mode === "light");
  assert.equal(session.design.tokens["--background"], "0 0% 100%");
  session.close();
  assert.equal(await until(() => seen.closed), 1);
  assert.equal(frame.removed, 1);
  assert.equal(session.signal.aborted, true);
  await assert.rejects(session.request("resources.list", {}), /disposed/);
});
