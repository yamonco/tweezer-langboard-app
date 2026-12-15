import assert from "node:assert/strict";
import { test } from "node:test";
import { QUOTA_BYTES, WORKSPACE_KEY, clearWorkspace, estimateBytes, fitWorkspace, loadWorkspace, saveWorkspace } from "./persist.js";

// Chrome-like fake: async get/set/remove, and set rejects when the whole area
// would exceed the quota (that is how session storage fails on oversized writes).
function fakeStorage({ quotaBytes = Number.POSITIVE_INFINITY } = {}) {
  const store = new Map();
  const sizeOf = (value) => {
    try {
      return JSON.stringify(value)?.length ?? 0;
    } catch {
      return 0;
    }
  };
  return {
    store,
    async get(key) {
      return store.has(key) ? { [key]: store.get(key) } : {};
    },
    async set(entries) {
      const next = new Map(store);
      for (const [key, value] of Object.entries(entries ?? {})) next.set(key, value);
      let usage = 0;
      for (const value of next.values()) usage += sizeOf(value);
      if (usage > quotaBytes) throw new Error("quota exceeded");
      for (const [key, value] of next) store.set(key, value);
    },
    async remove(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) store.delete(key);
    },
  };
}

// sourceBytes mirrors a full-viewport JPEG data URL: 23 chars of
// "data:image/jpeg;base64," prefix plus the base64 body.
const makeItem = (id, sourceBytes = 0) => ({
  id,
  selection: { tag: "button", text: "확인", selector: "#ok", viewport_rect: { x: 4, y: 8, width: 80, height: 32 } },
  comment: "",
  source: sourceBytes
    ? { width: 800, height: 600, viewport: { width: 400, height: 300 }, data_url: `data:image/jpeg;base64,${"A".repeat(sourceBytes)}` }
    : null,
  crop: { x: 0, y: 0, width: 80, height: 32 },
  highlight: null,
  shapes: [],
  image: { data_url: `data:image/jpeg;base64,${"E".repeat(64)}` },
});

// Quota that forces exactly one source drop: the fitted payload must pass the
// 92% threshold while the untouched payload must fail it.
function quotaForDrop(full, sourceDataUrl) {
  const after = full - (estimateBytes(sourceDataUrl) - 4) + 24;
  const quota = Math.ceil(after / 0.92);
  assert.ok(full > quota * 0.92, "untouched payload must exceed the threshold");
  return quota;
}

test("estimateBytes counts ASCII as one byte, Korean as three, non-serializable as zero", () => {
  assert.equal(estimateBytes("abcdefghij"), 12);
  assert.equal(estimateBytes("가".repeat(10)), 32);
  assert.equal(estimateBytes("가"), 5);
  assert.equal(estimateBytes({ a: "가" }), 11);
  assert.equal(estimateBytes(undefined), 0);
  assert.equal(estimateBytes(() => "nope"), 0);
  assert.equal(estimateBytes(1n), 0);
  const cyclic = {};
  cyclic.self = cyclic;
  assert.equal(estimateBytes(cyclic), 0);
});

test("fitWorkspace keeps every item untouched when the payload is small", () => {
  const items = [makeItem("a", 100), makeItem("b", 100)];
  const before = structuredClone(items);
  const { items: fitted, droppedSourceFor } = fitWorkspace(items);
  assert.deepEqual(droppedSourceFor, []);
  assert.deepEqual(fitted, items);
  assert.equal(fitted[0].source.data_url, items[0].source.data_url);
  // Pure and deep-copied: mutating the fit never reaches the caller's items.
  assert.notEqual(fitted[0], items[0]);
  assert.notEqual(fitted[0].source, items[0].source);
  fitted[0].comment = "changed";
  assert.deepEqual(items, before);
});

test("fitWorkspace drops the oldest sources first and flags them sourceDropped", () => {
  const items = [makeItem("old", 900), makeItem("new", 100)];
  const quota = quotaForDrop(estimateBytes({ items }), items[0].source.data_url);
  const { items: fitted, droppedSourceFor } = fitWorkspace(items, { quotaBytes: quota });
  assert.deepEqual(droppedSourceFor, ["old"]);
  assert.equal(fitted[0].source.data_url, null);
  assert.equal(fitted[0].sourceDropped, true);
  assert.equal(fitted[1].source.data_url, items[1].source.data_url);
  assert.equal("sourceDropped" in fitted[1], false);
  // Images survive every drop, and the fit ends inside the threshold.
  assert.deepEqual(fitted[0].image, items[0].image);
  assert.deepEqual(fitted[1].image, items[1].image);
  assert.ok(estimateBytes({ items: fitted }) <= quota * 0.92);
  // Purity: the input items still carry their original sources.
  assert.equal(items[0].source.data_url, `data:image/jpeg;base64,${"A".repeat(900)}`);
  assert.equal("sourceDropped" in items[0], false);
});

test("fitWorkspace skips items without a source when fitting", () => {
  const items = [makeItem("plain", 0), makeItem("big", 900)];
  const quota = quotaForDrop(estimateBytes({ items }), items[1].source.data_url);
  const { items: fitted, droppedSourceFor } = fitWorkspace(items, { quotaBytes: quota });
  assert.deepEqual(droppedSourceFor, ["big"]);
  assert.equal(fitted[0].source, null);
  assert.equal("sourceDropped" in fitted[0], false);
  assert.equal(fitted[1].source.data_url, null);
  assert.equal(fitted[1].sourceDropped, true);
});

test("fitWorkspace never drops the image, even when one item alone is over quota", () => {
  // The cropped image alone (~2 KB) exceeds the 920-byte threshold, so nothing
  // can bring the item under quota — the image must still survive.
  const items = [{ ...makeItem("huge", 3_000_000), image: { data_url: `data:image/jpeg;base64,${"E".repeat(2000)}` } }];
  const { items: fitted, droppedSourceFor } = fitWorkspace(items, { quotaBytes: 1000 });
  assert.deepEqual(droppedSourceFor, ["huge"]);
  assert.equal(fitted[0].source.data_url, null);
  assert.equal(fitted[0].sourceDropped, true);
  assert.equal(fitted[0].image.data_url, items[0].image.data_url);
  assert.ok(estimateBytes({ items: fitted }) > 1000 * 0.92);
});

test("saveWorkspace then loadWorkspace round-trips items and the draft with savedAt", async () => {
  const storage = fakeStorage();
  const items = [makeItem("a", 100), makeItem("b", 0)];
  const draft = { title: "버튼 겹침", details: "설명 텍스트", board: "board-1", column: "col-1", priority: "P2" };
  const result = await saveWorkspace({ items, draft, storage });
  assert.equal(result.ok, true);
  assert.deepEqual(result.droppedSourceFor, []);
  assert.ok(result.bytes > 0);
  const loaded = await loadWorkspace({ storage });
  assert.ok(loaded);
  assert.deepEqual(loaded.items, items);
  assert.equal(loaded.draft.title, "버튼 겹침");
  assert.equal(loaded.draft.details, "설명 텍스트");
  assert.equal(loaded.draft.board, "board-1");
  assert.equal(loaded.draft.column, "col-1");
  assert.equal(loaded.draft.priority, "P2");
  assert.equal(typeof loaded.draft.savedAt, "number");
  assert.equal(loaded.draft.savedAt, loaded.savedAt);
});

test("saveWorkspace retries with half the quota after a rejection and then fits", async () => {
  const storage = fakeStorage({ quotaBytes: 2_000_000 });
  const items = [makeItem("big", 3_000_000)];
  const result = await saveWorkspace({ items, draft: { title: "t" }, storage });
  assert.equal(result.ok, true);
  assert.deepEqual(result.droppedSourceFor, ["big"]);
  assert.ok(result.bytes <= 2_000_000);
  const record = storage.store.get(WORKSPACE_KEY);
  assert.equal(record.items[0].source.data_url, null);
  assert.equal(record.items[0].sourceDropped, true);
  assert.equal(record.items[0].image.data_url, items[0].image.data_url);
});

test("saveWorkspace reports ok:false when even half the quota is not enough", async () => {
  const storage = fakeStorage({ quotaBytes: 500 });
  const items = [{ ...makeItem("huge", 3_000_000), image: { data_url: `data:image/jpeg;base64,${"E".repeat(2000)}` } }];
  const result = await saveWorkspace({ items, draft: { title: "t" }, storage });
  assert.deepEqual(result, { ok: false, bytes: 0, droppedSourceFor: [] });
  assert.equal(storage.store.has(WORKSPACE_KEY), false);
});

test("saveWorkspace removes the key for an empty payload", async () => {
  const storage = fakeStorage();
  await saveWorkspace({ items: [makeItem("a", 10)], draft: { title: "t" }, storage });
  assert.equal(storage.store.has(WORKSPACE_KEY), true);
  const result = await saveWorkspace({ items: [], draft: {}, storage });
  assert.deepEqual(result, { ok: true, bytes: 0, droppedSourceFor: [] });
  assert.equal(storage.store.has(WORKSPACE_KEY), false);
  // Board metadata without typed text still counts as empty.
  await saveWorkspace({ items: [], draft: { board: "b1", column: "c1", priority: "P3" }, storage });
  assert.equal(storage.store.has(WORKSPACE_KEY), false);
  // Missing arguments behave like an empty payload too.
  const bare = await saveWorkspace({ storage });
  assert.equal(bare.ok, true);
  assert.equal(storage.store.has(WORKSPACE_KEY), false);
});

test("saveWorkspace with a draft only still round-trips through loadWorkspace", async () => {
  const storage = fakeStorage();
  const result = await saveWorkspace({ items: [], draft: { title: "제목만" }, storage });
  assert.equal(result.ok, true);
  const loaded = await loadWorkspace({ storage });
  assert.ok(loaded);
  assert.deepEqual(loaded.items, []);
  assert.equal(loaded.draft.title, "제목만");
});

test("loadWorkspace drops malformed items and unknown keys", async () => {
  const storage = fakeStorage();
  const valid = makeItem("keep", 10);
  valid.extra = "strip me";
  const malformed = [
    null,
    "nope",
    42,
    [],
    { selection: { tag: "div" }, image: { data_url: "data:image/png;base64,AA" } },
    { id: 7, selection: { tag: "div" }, image: { data_url: "data:image/png;base64,AA" } },
    { id: "no-selection", image: { data_url: "data:image/png;base64,AA" } },
    { id: "bad-selection", selection: "rect", image: { data_url: "data:image/png;base64,AA" } },
    { id: "no-image", selection: { tag: "div" } },
    { id: "bad-image", selection: { tag: "div" }, image: { data_url: "data:video/webm;base64,AA" } },
  ];
  storage.store.set(WORKSPACE_KEY, { items: [valid, ...malformed], draft: { title: "t", junk: "x", savedAt: 1234 }, savedAt: 1234, junk: true });
  const loaded = await loadWorkspace({ storage });
  assert.ok(loaded);
  assert.equal(loaded.items.length, 1);
  assert.equal(loaded.items[0].id, "keep");
  assert.equal("extra" in loaded.items[0], false);
  assert.equal("junk" in loaded.items[0], false);
  assert.deepEqual(loaded.draft, { title: "t", details: "", board: "", column: "", priority: "", savedAt: 1234 });
});

test("loadWorkspace returns null for an empty or broken workspace", async () => {
  assert.equal(await loadWorkspace({ storage: fakeStorage() }), null);
  const storage = fakeStorage();
  storage.store.set(WORKSPACE_KEY, { items: [], draft: {}, savedAt: 1 });
  assert.equal(await loadWorkspace({ storage }), null);
  storage.store.set(WORKSPACE_KEY, { items: [{ id: "x", selection: {} }], draft: { title: "" }, savedAt: 1 });
  assert.equal(await loadWorkspace({ storage }), null);
  storage.store.set(WORKSPACE_KEY, { items: [], draft: { board: "b1" }, savedAt: 1 });
  assert.equal(await loadWorkspace({ storage }), null);
  storage.store.set(WORKSPACE_KEY, "garbage");
  assert.equal(await loadWorkspace({ storage }), null);
  const broken = { get: async () => { throw new Error("gone"); }, set: async () => {}, remove: async () => {} };
  assert.equal(await loadWorkspace({ storage: broken }), null);
});

test("clearWorkspace removes the snapshot and swallows storage errors", async () => {
  const storage = fakeStorage();
  await saveWorkspace({ items: [makeItem("a", 10)], draft: { title: "t" }, storage });
  await clearWorkspace({ storage });
  assert.equal(storage.store.has(WORKSPACE_KEY), false);
  assert.equal(await loadWorkspace({ storage }), null);
  await clearWorkspace({ storage: fakeStorage() });
  const failing = { get: async () => ({}), set: async () => {}, remove: async () => { throw new Error("nope"); } };
  await assert.doesNotReject(() => clearWorkspace({ storage: failing }));
});

test("the module-level in-memory store backs the workspace when chrome is absent", async () => {
  const savedChrome = globalThis.chrome;
  globalThis.chrome = undefined;
  try {
    const result = await saveWorkspace({ items: [makeItem("a", 10)], draft: { title: "t" } });
    assert.equal(result.ok, true);
    const loaded = await loadWorkspace();
    assert.equal(loaded.items[0].id, "a");
    assert.equal(loaded.draft.title, "t");
    await clearWorkspace();
    assert.equal(await loadWorkspace(), null);
  } finally {
    if (savedChrome !== undefined) globalThis.chrome = savedChrome;
  }
});

test("the exported quota matches the documented session budget", () => {
  assert.equal(QUOTA_BYTES, 6 * 1024 * 1024);
  assert.equal(WORKSPACE_KEY, "tweezer.workspace");
});
