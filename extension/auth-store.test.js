import assert from "node:assert/strict";
import { test } from "node:test";
import { AUTH_KEY, clearAuth, keepAuthOutOfContentScripts, loadAuth, saveAuth, validAuth, withAuthLock } from "./auth-store.js";

const RECORD = Object.freeze({
  origin: "https://board.example",
  accessToken: "at-1",
  expiresAt: 1_900_000_000_000,
  refreshToken: "rt-1",
  clientId: "native-client",
});

// A chrome.storage.local stand-in: the promise surface the panel code uses.
function localStorageArea() {
  const data = new Map();
  return {
    data,
    async get(keys) {
      const result = {};
      for (const key of Array.isArray(keys) ? keys : [keys]) {
        if (data.has(key)) result[key] = structuredClone(data.get(key));
      }
      return result;
    },
    async set(entries) {
      for (const [key, value] of Object.entries(entries)) data.set(key, structuredClone(value));
    },
    async remove(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) data.delete(key);
    },
  };
}

test("only a complete sign-in counts as saved", () => {
  assert.equal(validAuth(RECORD), true);
  for (const broken of [null, undefined, "token", {}, { ...RECORD, accessToken: "" }, { ...RECORD, origin: "board.example" }, { ...RECORD, origin: "http://board.example" }, { ...RECORD, origin: "https://board.example/mcp" }]) {
    assert.equal(validAuth(broken), false);
  }
});

test("the sign-in is saved whole and read back in chrome.storage.local, and cleared with it", async () => {
  const area = localStorageArea();
  const previous = globalThis.chrome;
  globalThis.chrome = { storage: { local: area } };
  try {
    assert.equal(await loadAuth(), null);
    await saveAuth(RECORD);
    assert.deepEqual(area.data.get(AUTH_KEY), RECORD);
    assert.deepEqual(await loadAuth(), RECORD);
    await clearAuth();
    assert.equal(area.data.has(AUTH_KEY), false);
    assert.equal(await loadAuth(), null);
  } finally {
    globalThis.chrome = previous;
  }
});

test("a record stored by another build is read as far as it is complete", async () => {
  const area = localStorageArea();
  const previous = globalThis.chrome;
  globalThis.chrome = { storage: { local: area } };
  try {
    // An access token alone (no expiry, no refresh grant) is still a sign-in.
    area.data.set(AUTH_KEY, { origin: "https://board.example", accessToken: "at-1" });
    assert.deepEqual(await loadAuth(), { origin: "https://board.example", accessToken: "at-1", expiresAt: null, refreshToken: "", clientId: "" });
    area.data.set(AUTH_KEY, { ...RECORD, expiresAt: "soon", refreshToken: 7 });
    assert.deepEqual(await loadAuth(), { ...RECORD, expiresAt: null, refreshToken: "" });
    await assert.rejects(saveAuth({ origin: "https://board.example" }), TypeError);
  } finally {
    globalThis.chrome = previous;
  }
});

test("without Chrome storage the sign-in still lasts for this page", async () => {
  const previous = globalThis.chrome;
  globalThis.chrome = undefined;
  try {
    await clearAuth();
    assert.equal(await loadAuth(), null);
    await saveAuth(RECORD);
    assert.deepEqual(await loadAuth(), RECORD);
    await clearAuth();
    assert.equal(await loadAuth(), null);
  } finally {
    globalThis.chrome = previous;
  }
});

test("renewals take turns under the lock every window of the extension shares", async () => {
  const events = [];
  // Node exposes `navigator` as a getter-only property; define over it, then put it back.
  const hadNavigator = Object.prototype.hasOwnProperty.call(globalThis, "navigator");
  const previous = globalThis.navigator;
  Object.defineProperty(globalThis, "navigator", { value: { locks: { request: async (name, task) => { events.push(`lock ${name}`); return task(); } } }, configurable: true, writable: true });
  try {
    assert.equal(await withAuthLock(async () => { events.push("task"); return 7; }), 7);
    assert.deepEqual(events, ["lock tweezer.auth.renew", "task"]);
  } finally {
    if (hadNavigator) Object.defineProperty(globalThis, "navigator", { value: previous, configurable: true, writable: true });
    else delete globalThis.navigator;
  }
  // No Web Locks (plain Node here): the task simply runs.
  assert.equal(await withAuthLock(async () => 3), 3);
});

test("the stored sign-in is kept away from the picker script wherever Chrome can", async () => {
  const calls = [];
  const previous = globalThis.chrome;
  globalThis.chrome = { storage: { local: { setAccessLevel: async (options) => { calls.push(options); } } } };
  try {
    keepAuthOutOfContentScripts();
    assert.deepEqual(calls, [{ accessLevel: "TRUSTED_CONTEXTS" }]);
  } finally {
    globalThis.chrome = previous;
  }
  // An older Chrome, or a page without the API: nothing happens and nothing throws.
  for (const chrome of [undefined, { storage: {} }, { storage: { local: {} } }]) {
    globalThis.chrome = chrome;
    assert.doesNotThrow(() => keepAuthOutOfContentScripts());
  }
  globalThis.chrome = { storage: { local: { setAccessLevel: async () => { throw new Error("unsupported"); } } } };
  assert.doesNotThrow(() => keepAuthOutOfContentScripts());
  globalThis.chrome = previous;
  await new Promise((resolve) => setImmediate(resolve));
});
