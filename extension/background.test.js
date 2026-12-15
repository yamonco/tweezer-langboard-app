// The service worker is a classic script, so the tests run its source in a fresh
// node:vm context against a fake chrome and drive the captured event handlers.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";

const source = await readFile(new URL("./background.js", import.meta.url), "utf8");

const MENU_OPTIONS = { id: "tweezer-report", title: "Tweezer로 문의하기", contexts: ["page"] };
const AUTOSTART_KEY = "tweezer.autostart";

// A fake chrome that records every call and hands the captured listeners back.
// Arguments arrive from the vm realm, so they are JSON-cloned into plain objects
// that deepStrictEqual can compare against test-realm literals.
function makeChrome({ activeTabs, failOpenWithTabId = false } = {}) {
  const plain = (value) => JSON.parse(JSON.stringify(value));
  const log = { setPanelBehavior: [], open: [], createdMenus: [], stored: [], removed: [], sent: [] };
  const sessionStore = new Map();
  const listeners = {};
  const chrome = {
    action: { onClicked: { addListener: (fn) => { listeners.action = fn; } } },
    commands: { onCommand: { addListener: (fn) => { listeners.command = fn; } } },
    contextMenus: {
      create: (options, callback) => {
        const duplicate = log.createdMenus.some((item) => item.id === options.id);
        log.createdMenus.push(plain(options));
        // Mimic Chrome: recreating the same id reports the error to the callback.
        if (duplicate) chrome.runtime.lastError = { message: "Cannot create item with duplicate id" };
        callback?.();
        delete chrome.runtime.lastError;
      },
      onClicked: { addListener: (fn) => { listeners.menu = fn; } },
    },
    runtime: {
      onInstalled: { addListener: (fn) => { listeners.installed = fn; } },
      onStartup: { addListener: (fn) => { listeners.startup = fn; } },
      sendMessage: async (message) => { log.sent.push(plain(message)); },
    },
    sidePanel: {
      setPanelBehavior: async (options) => {
        log.setPanelBehavior.push(plain(options));
      },
      open: async (options) => {
        if (failOpenWithTabId && "tabId" in options) throw new Error("open with tabId is not supported");
        log.open.push(plain(options));
      },
    },
    storage: {
      session: {
        get: async (key) => (sessionStore.has(key) ? { [key]: sessionStore.get(key) } : {}),
        set: async (items) => {
          for (const [key, value] of Object.entries(items)) sessionStore.set(key, plain(value));
          log.stored.push(plain(items));
        },
        remove: async (keys) => {
          for (const key of [].concat(keys)) sessionStore.delete(key);
          log.removed.push(...[].concat(keys));
        },
      },
    },
    tabs: { query: async () => activeTabs ?? [{ id: 42, windowId: 7 }] },
  };
  return { chrome, log, listeners, sessionStore };
}

function loadInstall() {
  const sandbox = {};
  vm.runInNewContext(source, sandbox, { filename: "background.js" });
  return sandbox.install;
}

test("installing disables the toolbar toggle and creates the report menu", () => {
  const { chrome, log, listeners } = makeChrome();
  const handlers = loadInstall()(chrome, { now: () => 1000 });
  assert.deepEqual(log.setPanelBehavior, [{ openPanelOnActionClick: false }]);
  assert.deepEqual(log.createdMenus, [MENU_OPTIONS]);
  assert.equal(typeof listeners.action, "function");
  assert.equal(typeof listeners.menu, "function");
  assert.equal(typeof listeners.command, "function");
  assert.equal(typeof listeners.installed, "function");
  assert.equal(typeof listeners.startup, "function");
  assert.equal(typeof handlers.startReport, "function");
});

test("the script installs itself when a chrome global is present", () => {
  const { chrome, log, listeners } = makeChrome();
  vm.runInNewContext(source, { chrome }, { filename: "background.js" });
  assert.equal(typeof listeners.action, "function");
  assert.deepEqual(log.setPanelBehavior, [{ openPanelOnActionClick: false }]);
  assert.deepEqual(log.createdMenus, [MENU_OPTIONS]);
});

test("every toolbar click opens the panel and none of them closes it", async () => {
  const { chrome, log, listeners } = makeChrome();
  loadInstall()(chrome, { now: () => 1000 });
  listeners.action({ id: 42, windowId: 7 });
  await listeners.action({ id: 42, windowId: 7 });
  await Promise.resolve();
  assert.deepEqual(log.open, [{ windowId: 7 }, { windowId: 7 }]);
  assert.deepEqual(log.setPanelBehavior, [{ openPanelOnActionClick: false }]);
});

test("a toolbar click tells an open panel which tab was just given access", async () => {
  const { chrome, log, listeners } = makeChrome();
  loadInstall()(chrome, { now: () => 1000 });
  listeners.action({ id: 42, windowId: 7 });
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(log.open, [{ windowId: 7 }]);
  assert.deepEqual(log.sent, [{ type: "tweezer:invoked", tabId: 42, windowId: 7 }]);
});

test("a toolbar click without a usable tab or API does not throw", () => {
  const { chrome } = makeChrome();
  const handlers = loadInstall()(chrome, { now: () => 1000 });
  assert.doesNotThrow(() => handlers.onActionClicked());
  assert.doesNotThrow(() => handlers.onActionClicked({ id: 1 }));
  const bare = loadInstall()({});
  assert.doesNotThrow(() => bare.onActionClicked({ id: 1, windowId: 1 }));
  assert.doesNotThrow(() => bare.onContextMenuClicked({ menuItemId: "tweezer-report" }, { id: 1 }));
});

test("the context menu click opens the panel for that tab and stores the autostart request", async () => {
  const { chrome, log, listeners, sessionStore } = makeChrome();
  loadInstall()(chrome, { now: () => 12345 });
  await listeners.menu({ menuItemId: "tweezer-report" }, { id: 42, windowId: 7 });
  assert.deepEqual(log.open, [{ tabId: 42 }]);
  assert.deepEqual(sessionStore.get(AUTOSTART_KEY), { tabId: 42, windowId: 7, at: 12345 });
});

test("context menu clicks for other menu items do nothing", async () => {
  const { chrome, log, listeners, sessionStore } = makeChrome();
  loadInstall()(chrome, { now: () => 1000 });
  await listeners.menu({ menuItemId: "other-extension-item" }, { id: 42, windowId: 7 });
  assert.deepEqual(log.open, []);
  assert.equal(sessionStore.size, 0);
});

test("when opening with tabId fails the panel opens for the window instead", async () => {
  const { chrome, log, listeners, sessionStore } = makeChrome({ failOpenWithTabId: true });
  loadInstall()(chrome, { now: () => 12345 });
  await listeners.menu({ menuItemId: "tweezer-report" }, { id: 42, windowId: 7 });
  assert.deepEqual(log.open, [{ windowId: 7 }]);
  assert.deepEqual(sessionStore.get(AUTOSTART_KEY), { tabId: 42, windowId: 7, at: 12345 });
});

test("the keyboard shortcut starts a report on the active tab", async () => {
  const { chrome, log, listeners, sessionStore } = makeChrome({ activeTabs: [{ id: 99, windowId: 3 }] });
  loadInstall()(chrome, { now: () => 6789 });
  await listeners.command("start-report");
  assert.deepEqual(log.open, [{ tabId: 99 }]);
  assert.deepEqual(sessionStore.get(AUTOSTART_KEY), { tabId: 99, windowId: 3, at: 6789 });
});

test("unknown commands are ignored", async () => {
  const { chrome, log, listeners, sessionStore } = makeChrome();
  loadInstall()(chrome, { now: () => 1000 });
  await listeners.command("_execute_action");
  assert.deepEqual(log.open, []);
  assert.equal(sessionStore.size, 0);
});

test("onInstalled recreates the menu without throwing on the duplicate id", async () => {
  const { chrome, log, listeners } = makeChrome();
  loadInstall()(chrome, { now: () => 1000 });
  await listeners.installed({ reason: "update" });
  assert.deepEqual(log.createdMenus, [MENU_OPTIONS, MENU_OPTIONS]);
});

test("startup removes a stale autostart request and a malformed one", async () => {
  const { chrome, log, listeners, sessionStore } = makeChrome();
  loadInstall()(chrome, { now: () => 200000 });
  sessionStore.set(AUTOSTART_KEY, { tabId: 1, windowId: 2, at: 200000 - 120001 });
  await listeners.startup();
  assert.equal(sessionStore.has(AUTOSTART_KEY), false);
  assert.deepEqual(log.removed, [AUTOSTART_KEY]);
  sessionStore.set(AUTOSTART_KEY, { tabId: 1, windowId: 2 });
  await listeners.startup();
  assert.equal(sessionStore.has(AUTOSTART_KEY), false);
});

test("startup keeps a fresh autostart request", async () => {
  const { chrome, log, listeners, sessionStore } = makeChrome();
  loadInstall()(chrome, { now: () => 200000 });
  const fresh = { tabId: 1, windowId: 2, at: 200000 - 30_000 };
  sessionStore.set(AUTOSTART_KEY, fresh);
  await listeners.startup();
  assert.deepEqual(sessionStore.get(AUTOSTART_KEY), fresh);
  assert.deepEqual(log.removed, []);
});

test("onInstalled prunes stale autostart requests too", async () => {
  const { chrome, listeners, sessionStore } = makeChrome();
  loadInstall()(chrome, { now: () => 200000 });
  sessionStore.set(AUTOSTART_KEY, { tabId: 1, windowId: 2, at: 200000 - 120001 });
  await listeners.installed({ reason: "update" });
  assert.equal(sessionStore.has(AUTOSTART_KEY), false);
});

// --- Microphone permission tab ------------------------------------------------------------------------
// Chrome shows no microphone prompt in a side panel; the worker opens the page that gets it.

const tick = () => new Promise((resolve) => setImmediate(resolve));

function makeMicChrome({ tabs = [{ id: 1 }, { id: 2 }, { id: 3 }] } = {}) {
  const { chrome, listeners } = makeChrome();
  const created = [];
  const relayed = [];
  chrome.runtime.getURL = (path) => `chrome-extension://tweezer/${path}`;
  chrome.runtime.onMessage = { addListener: (fn) => { listeners.message = fn; } };
  chrome.tabs.create = async (properties) => { created.push(JSON.parse(JSON.stringify(properties))); };
  chrome.tabs.query = async () => tabs;
  chrome.tabs.sendMessage = async (tabId, message) => {
    if (tabId === 2) throw new Error("no comment box in this tab");
    relayed.push([tabId, JSON.parse(JSON.stringify(message))]);
  };
  loadInstall()(chrome);
  return { created, relayed, listener: listeners.message };
}

test("any part of the extension can ask the worker to open the microphone page in a tab", async () => {
  const { created, relayed, listener } = makeMicChrome();
  assert.equal(typeof listener, "function");
  listener({ type: "tweezer:mic-open" });
  await tick();
  assert.deepEqual(created, [{ url: "chrome-extension://tweezer/mic.html" }]);
  assert.deepEqual(relayed, []);
});

test("the page's answer is passed on to every tab, skipping the ones without a comment box", async () => {
  const { created, relayed, listener } = makeMicChrome();
  listener({ type: "tweezer:mic-result", state: "granted" });
  await tick();
  assert.deepEqual(relayed, [[1, { type: "tweezer:mic-result", state: "granted" }], [3, { type: "tweezer:mic-result", state: "granted" }]]);
  assert.deepEqual(created, []);
});

test("other messages and a missing tabs API leave the worker untouched", async () => {
  const { created, relayed, listener } = makeMicChrome();
  listener({ type: "voice:start" });
  listener(undefined);
  await tick();
  assert.deepEqual(created, []);
  assert.deepEqual(relayed, []);
  const { chrome } = makeChrome();
  const handlers = loadInstall()(chrome);
  await handlers.openMicPage(); // no tabs.create, no runtime.getURL
  await handlers.relayMicResult("granted"); // no tabs.sendMessage
});
