import assert from "node:assert/strict";
import { test } from "node:test";
import { clearLastBoard, LAST_BOARD_KEY, readLastBoard, writeLastBoard } from "./board-memory.js";

const ORIGIN = "https://board.example";
const OTHER = "https://other.example";
const A = "Board000001";
const B = "Board000002";

const memoryStorage = (initial = {}) => {
  const data = structuredClone(initial);
  return {
    data,
    async get(key) { return key in data ? { [key]: structuredClone(data[key]) } : {}; },
    async set(values) { Object.assign(data, structuredClone(values)); },
  };
};

test("nothing read is empty: no entry, another Langboard's entry, and a malformed one", async () => {
  const storage = memoryStorage({ [LAST_BOARD_KEY]: { [OTHER]: { board: A, sites: { "shop.example": A } }, [ORIGIN]: { board: "not a uid", sites: { "shop.example": "x", "": A } } } });
  assert.deepEqual(await readLastBoard(memoryStorage(), ORIGIN), { board: "", sites: {} });
  assert.deepEqual(await readLastBoard(storage, ORIGIN), { board: "", sites: {} });
  // The other Langboard's entry is read where it belongs.
  assert.deepEqual(await readLastBoard(storage, OTHER), { board: A, sites: { "shop.example": A } });
});

test("a board is remembered as the last one used, and as the one used from a named site", async () => {
  const storage = memoryStorage();
  assert.deepEqual(await writeLastBoard(storage, ORIGIN, { board: A, host: "shop.example" }), { board: A, sites: { "shop.example": A } });
  assert.deepEqual(await writeLastBoard(storage, ORIGIN, { board: B }), { board: B, sites: { "shop.example": A } });
  assert.deepEqual(await writeLastBoard(storage, ORIGIN, { board: A, host: "help.example" }), { board: A, sites: { "shop.example": A, "help.example": A } });
  assert.deepEqual(await readLastBoard(storage, ORIGIN), { board: A, sites: { "shop.example": A, "help.example": A } });
  // Each Langboard keeps its own.
  await writeLastBoard(storage, OTHER, { board: B });
  assert.deepEqual((await readLastBoard(storage, ORIGIN)).board, A);
  assert.deepEqual(await readLastBoard(storage, OTHER), { board: B, sites: {} });
});

test("a board Langboard would not list is never remembered, and other Langboards' entries are kept", async () => {
  const storage = memoryStorage({ [LAST_BOARD_KEY]: { [OTHER]: { board: B, sites: {} } } });
  assert.equal(await writeLastBoard(storage, ORIGIN, { board: "", host: "shop.example" }), null);
  assert.equal(await writeLastBoard(storage, ORIGIN, { board: "not a uid" }), null);
  assert.deepEqual(storage.data, { [LAST_BOARD_KEY]: { [OTHER]: { board: B, sites: {} } } });
  await clearLastBoard(storage, ORIGIN);
  assert.deepEqual(storage.data, { [LAST_BOARD_KEY]: { [OTHER]: { board: B, sites: {} } } });
  await clearLastBoard(storage, OTHER);
  assert.deepEqual(storage.data, { [LAST_BOARD_KEY]: {} });
});

test("an old entry regains nothing of what an earlier version left half-written", async () => {
  const storage = memoryStorage({ [LAST_BOARD_KEY]: { [ORIGIN]: { board: A, sites: "none" } } });
  assert.deepEqual(await readLastBoard(storage, ORIGIN), { board: A, sites: {} });
  assert.deepEqual(await writeLastBoard(storage, ORIGIN, { board: B, host: "shop.example" }), { board: B, sites: { "shop.example": B } });
});
