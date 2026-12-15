import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ACTIVE_SERVER_KEY,
  DEFAULT_SERVER,
  MAX_SERVERS,
  SERVER_EXTRA_KEY,
  SERVERS_KEY,
  STORE_EXTENSION_ID,
  VERIFY_TIMEOUT_MS,
  buildSetupLink,
  cardLink,
  defaultStorage,
  forgetServer,
  getActiveServerExtra,
  listServers,
  parseSetup,
  rememberServer,
  setActiveServer,
  verifyServer,
} from "./server.js";

const API = "https://api.example.com";
const UI = "https://board.example.com";

// chrome.storage.local-like fake: get(null/""/undefined) returns everything,
// get("key") only an existing key, get([..]) filters, set merges, remove takes
// a string or an array.
function fakeStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    async get(keys) {
      if (keys === null || keys === undefined || keys === "") return Object.fromEntries(store);
      if (typeof keys === "string") return store.has(keys) ? { [keys]: store.get(keys) } : {};
      if (Array.isArray(keys)) {
        const found = {};
        for (const key of keys) if (store.has(key)) found[key] = store.get(key);
        return found;
      }
      const merged = {};
      for (const [key, fallback] of Object.entries(keys)) merged[key] = store.has(key) ? store.get(key) : fallback;
      return merged;
    },
    async set(items) {
      for (const [key, value] of Object.entries(items ?? {})) store.set(key, value);
    },
    async remove(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) store.delete(key);
    },
  };
}

const discovery = (origin = API) => ({
  issuer: `${origin}/mcp/oauth`,
  authorization_endpoint: `${origin}/mcp/oauth/authorize`,
  token_endpoint: `${origin}/mcp/oauth/token`,
});

test("the default server is the maintainer-hosted LangBoard", () => {
  assert.equal(DEFAULT_SERVER, "https://api-langboard.yamon.io");
  assert.equal(parseSetup(DEFAULT_SERVER)?.server, DEFAULT_SERVER);
});

test("parseSetup reads full setup URLs, bare hash or query strings, and plain addresses", () => {
  assert.deepEqual(parseSetup(API), { server: API, ui: "", help: "" });
  assert.deepEqual(parseSetup(`${API}/`), { server: API, ui: "", help: "" });
  assert.deepEqual(parseSetup(`#server=${API}&ui=${UI}&help=1600-1234`), { server: API, ui: UI, help: "1600-1234" });
  assert.deepEqual(parseSetup(`?server=${API}&ui=${UI}`), { server: API, ui: UI, help: "" });
  assert.deepEqual(parseSetup(`https://invite.example.com/setup#server=${API}&help=${encodeURIComponent("내선 123")}`),
    { server: API, ui: "", help: "내선 123" });
});

test("parseSetup rejects non-https, paths, bare hosts, non-https ui, and missing servers", () => {
  for (const bad of [
    "http://api.example.com",
    `${API}/path`,
    "api.example.com",
    "",
    "   ",
    null,
    undefined,
    "#ui=https://board.example.com",
    "https://invite.example.com/?x=1",
  ]) {
    assert.equal(parseSetup(bad), null);
  }
  assert.equal(parseSetup(`#server=${API}&ui=http://board.example.com`), null);
  assert.equal(parseSetup("#server=http://api.example.com"), null);
});

test("parseSetup strips markup, quotes and control characters from help", () => {
  const raw = encodeURIComponent('<공지> & "전화" \u0007주세요');
  const parsed = parseSetup(`#server=${API}&help=${raw}`);
  assert.equal(parsed.help, "공지 전화 주세요");
  assert.equal(parseSetup(`#server=${API}&help=${"가".repeat(90)}`).help.length, 80);
});

test("buildSetupLink round-trips through parseSetup, including Korean help text", () => {
  const help = "어려우면 1600-1234로 전화 주세요";
  const link = buildSetupLink({ server: `${API}/`, ui: UI, help });
  assert.ok(link.startsWith(`chrome-extension://${STORE_EXTENSION_ID}/setup.html#`));
  assert.deepEqual(parseSetup(link), { server: API, ui: UI, help });
});

test("buildSetupLink omits empty params, prefers chrome.runtime.id, and accepts an explicit id", () => {
  assert.equal(
    buildSetupLink({ server: API }),
    `chrome-extension://${STORE_EXTENSION_ID}/setup.html#server=${encodeURIComponent(API)}`,
  );
  globalThis.chrome = { runtime: { id: "runtime0000id" } };
  try {
    assert.ok(buildSetupLink({ server: API }).startsWith("chrome-extension://runtime0000id/setup.html#"));
  } finally {
    delete globalThis.chrome;
  }
  assert.equal(
    buildSetupLink({ server: API }, "explicit0000d"),
    `chrome-extension://explicit0000d/setup.html#server=${encodeURIComponent(API)}`,
  );
});

test("verifyServer accepts a host whose discovery names that origin", async () => {
  const calls = [];
  const result = await verifyServer(API, {
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return new Response(JSON.stringify(discovery()), { status: 200, headers: { "content-type": "application/json" } });
    },
  });
  assert.deepEqual(result, { ok: true, server: API, issuer: `${API}/mcp/oauth` });
  assert.equal(calls[0].url, `${API}/.well-known/oauth-authorization-server/mcp/oauth`);
  assert.equal(calls[0].options.signal instanceof AbortSignal, true);
  assert.equal(calls[0].options.credentials, "omit");
});

test("verifyServer rejects hosts whose discovery points elsewhere or is incomplete", async () => {
  const json = (body) => async () => new Response(JSON.stringify(body), { status: 200 });
  const wrongOrigin = await verifyServer(API, {
    fetchImpl: json({ ...discovery(), token_endpoint: "https://other.example.com/mcp/oauth/token" }),
  });
  assert.deepEqual(wrongOrigin, { ok: false, server: API, reason: "not_langboard" });
  const incomplete = await verifyServer(API, { fetchImpl: json({ issuer: `${API}/mcp/oauth` }) });
  assert.equal(incomplete.reason, "not_langboard");
  const httpPeer = await verifyServer(API, {
    fetchImpl: json({ issuer: `http://api.example.com/mcp/oauth`, authorization_endpoint: `${API}/mcp/oauth/authorize`, token_endpoint: `${API}/mcp/oauth/token` }),
  });
  assert.equal(httpPeer.reason, "not_langboard");
});

test("verifyServer reports network failures and bad payloads as unreachable", async () => {
  const down = await verifyServer(API, { fetchImpl: async () => { throw new Error("ECONNREFUSED"); } });
  assert.deepEqual(down, { ok: false, server: API, reason: "unreachable" });
  const html = await verifyServer(API, { fetchImpl: async () => new Response("<html>login</html>", { status: 200 }) });
  assert.equal(html.reason, "unreachable");
  const http404 = await verifyServer(API, { fetchImpl: async () => new Response("nope", { status: 404 }) });
  assert.equal(http404.reason, "unreachable");
});

test("verifyServer rejects non-https addresses before any request", async () => {
  // The failure result echoes the trimmed input for display.
  const cases = [
    ["http://api.example.com", "http://api.example.com"],
    [`${API}/path`, `${API}/path`],
    ["", ""],
    ["api.example.com", "api.example.com"],
  ];
  for (const [address, echoed] of cases) {
    const result = await verifyServer(address, { fetchImpl: async () => { throw new Error("must not fetch"); } });
    assert.deepEqual(result, { ok: false, server: echoed, reason: "invalid" });
  }
});

test("verifyServer delegates to an injected discover implementation", async () => {
  const seen = [];
  const ok = await verifyServer(API, {
    discover: async (origin, options) => {
      seen.push({ origin, options });
      return discovery();
    },
  });
  assert.equal(ok.ok, true);
  assert.equal(seen[0].origin, API);
  const unreachable = await verifyServer(API, { discover: async () => { throw new Error("down"); } });
  assert.equal(unreachable.reason, "unreachable");
  const mismatch = await verifyServer(API, {
    discover: async () => ({ ...discovery(), issuer: "https://other.example.com/mcp/oauth" }),
  });
  assert.equal(mismatch.reason, "not_langboard");
});

test("verifyServer aborts a hanging discovery after 8 seconds", async (context) => {
  context.mock.timers.enable();
  const hanging = async (url, options = {}) => new Promise((resolve, reject) => {
    options.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
  });
  const pending = verifyServer("https://slow.example.com", { fetchImpl: hanging });
  context.mock.timers.tick(VERIFY_TIMEOUT_MS);
  assert.deepEqual(await pending, { ok: false, server: "https://slow.example.com", reason: "unreachable" });
});

test("list/remember keep a deduplicated newest-first list capped at six", async () => {
  const storage = fakeStorage();
  assert.deepEqual(await listServers(storage), []);
  await rememberServer({ origin: "https://a.example.com" }, storage);
  await rememberServer({ origin: "https://b.example.com/", ui: "https://b-ui.example.com" }, storage);
  await rememberServer({ origin: "https://c.example.com", help: "02-123-4567" }, storage);
  let list = await listServers(storage);
  assert.deepEqual(list.map((item) => item.origin), ["https://c.example.com", "https://b.example.com", "https://a.example.com"]);
  assert.deepEqual(list[1], { origin: "https://b.example.com", ui: "https://b-ui.example.com", help: "", at: list[1].at });

  await rememberServer({ origin: "https://a.example.com", ui: "https://a-ui.example.com", help: "연락처" }, storage);
  list = await listServers(storage);
  assert.equal(list[0].origin, "https://a.example.com");
  assert.equal(list.length, 3);

  for (let round = 0; round < 5; round += 1) {
    await rememberServer({ origin: `https://n${round}.example.com` }, storage);
  }
  list = await listServers(storage);
  assert.equal(list.length, MAX_SERVERS);
  assert.equal(list[0].origin, "https://n4.example.com");
  assert.ok(!list.some((item) => item.origin === "https://b.example.com"));

  assert.deepEqual((await forgetServer("https://n4.example.com/", storage)).map((item) => item.origin),
    ["https://n3.example.com", "https://n2.example.com", "https://n1.example.com", "https://n0.example.com", "https://a.example.com"]);
  assert.equal((await forgetServer("http://not-a-server.example.com", storage)).length, 5);
  assert.equal((await forgetServer("https://missing.example.com", storage)).length, 5);
});

test("remembering again keeps stored contact info when the new call omits it", async () => {
  const storage = fakeStorage();
  await rememberServer({ origin: API, help: "1600-1234" }, storage);
  const list = await rememberServer({ origin: `${API}/` }, storage);
  assert.equal(list.length, 1);
  assert.equal(list[0].help, "1600-1234");
});

test("an unusable origin is a no-op, and storage failures never throw", async () => {
  const storage = fakeStorage();
  assert.deepEqual(await rememberServer({ origin: "http://bad.example.com" }, storage), []);
  assert.deepEqual(await rememberServer({}, storage), []);
  assert.equal(await setActiveServer({ origin: "http://bad.example.com" }, storage), null);
  const broken = {
    async get() { throw new Error("boom"); },
    async set() { throw new Error("boom"); },
    async remove() { throw new Error("boom"); },
  };
  assert.deepEqual(await listServers(broken), []);
  assert.deepEqual(await getActiveServerExtra(broken), { ui: "", help: "", at: 0 });
  const computed = await rememberServer({ origin: API }, broken);
  assert.equal(computed[0].origin, API);
  assert.deepEqual(await forgetServer(API, broken), []);
});

test("setActiveServer stores the plain origin string composer reads plus extra details", async () => {
  const storage = fakeStorage();
  const list = await setActiveServer({ origin: `${API}/`, ui: UI, help: "1600-1234" }, storage);
  const stored = await storage.get(null);
  assert.equal(stored[ACTIVE_SERVER_KEY], API);
  assert.equal(typeof stored[ACTIVE_SERVER_KEY], "string");
  assert.equal(typeof stored[SERVER_EXTRA_KEY].at, "number");
  assert.deepEqual(await getActiveServerExtra(storage), { ui: UI, help: "1600-1234", at: stored[SERVER_EXTRA_KEY].at });
  assert.equal(list[0].origin, API);
  assert.equal(stored[SERVERS_KEY][0].origin, API);
  await forgetServer(API, storage);
  assert.deepEqual(await getActiveServerExtra(storage), { ui: UI, help: "1600-1234", at: stored[SERVER_EXTRA_KEY].at });
});

test("getActiveServerExtra falls back to defaults and sanitizes corrupt values", async () => {
  assert.deepEqual(await getActiveServerExtra(fakeStorage()), { ui: "", help: "", at: 0 });
  const storage = fakeStorage({ [SERVER_EXTRA_KEY]: { ui: "http://bad.example.com", help: "<script>x</script>", at: "soon" } });
  assert.deepEqual(await getActiveServerExtra(storage), { ui: "", help: "scriptx/script", at: 0 });
});

test("cardLink prefers an explicit ui origin and falls back to the derived one", () => {
  assert.equal(cardLink({ apiOrigin: "https://api-langboard.yamon.io", board: "Board000001", card: "Card0000001" }),
    "https://langboard.yamon.io/board/Board000001/Card0000001");
  assert.equal(cardLink({ apiOrigin: API, uiOrigin: UI, board: "Board000001", card: "Card0000001" }),
    `${UI}/board/Board000001/Card0000001`);
});

test("defaultStorage falls back to an in-memory store without chrome and prefers chrome.storage.local", async () => {
  delete globalThis.chrome;
  const memory = defaultStorage();
  await setActiveServer({ origin: API }, memory);
  const list = await listServers(memory);
  assert.equal(list[0]?.origin, API);
  const fake = fakeStorage();
  globalThis.chrome = { storage: { local: fake } };
  try {
    assert.equal(defaultStorage(), fake);
  } finally {
    delete globalThis.chrome;
  }
});
