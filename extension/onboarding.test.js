import assert from "node:assert/strict";
import { test } from "node:test";
import { markTourSeen, shouldShowTour, TOUR_VERSION } from "./onboarding.js";

// A chrome.storage.local stand-in that records what the module reads and writes.
function fakeStorage(initial = {}) {
  const box = { ...initial };
  const calls = { gets: 0, sets: [] };
  return {
    calls,
    get: async (key) => {
      calls.gets += 1;
      return { [key]: box[key] };
    },
    set: async (values) => {
      calls.sets.push(values);
      Object.assign(box, values);
    },
  };
}

test("the tour shows until the stored version reaches the current one", async () => {
  assert.equal(TOUR_VERSION, 1);
  const KEY = "tweezer.tourSeen";
  assert.equal(await shouldShowTour({ storage: fakeStorage() }), true); // key missing
  assert.equal(await shouldShowTour({ storage: fakeStorage({ [KEY]: 0 }) }), true); // older version
  assert.equal(await shouldShowTour({ storage: fakeStorage({ [KEY]: 1 }) }), false); // current version
  assert.equal(await shouldShowTour({ storage: fakeStorage({ [KEY]: 2 }) }), false); // never goes back
  assert.equal(await shouldShowTour({ storage: fakeStorage({ [KEY]: "yes" }) }), true); // garbage
  assert.equal(await shouldShowTour({ storage: fakeStorage({ [KEY]: null }) }), true); // cleared
});

test("markTourSeen writes the current version so the tour stays closed", async () => {
  const storage = fakeStorage();
  await markTourSeen({ storage });
  assert.deepEqual(storage.calls.sets, [{ "tweezer.tourSeen": TOUR_VERSION }]);
  assert.equal(await shouldShowTour({ storage }), false);
  // Both helpers read and write under the same key.
  assert.equal(storage.calls.gets, 1);
});

test("without chrome.storage an in-memory store keeps the mark for the session", async () => {
  // Plain `node --test` has no global chrome.storage, so this exercises the fallback.
  assert.equal(await shouldShowTour(), true);
  await assert.doesNotReject(markTourSeen());
  assert.equal(await shouldShowTour(), false);
});

test("a failing or broken storage never throws and keeps the tour visible", async () => {
  const broken = {
    get: async () => { throw new Error("storage down"); },
    set: async () => { throw new Error("storage down"); },
  };
  assert.equal(await shouldShowTour({ storage: broken }), true);
  await assert.doesNotReject(markTourSeen({ storage: broken }));
  // Odd return shapes count as unseen instead of crashing the panel.
  assert.equal(await shouldShowTour({ storage: { get: async () => undefined } }), true);
  assert.equal(await shouldShowTour({ storage: { get: async () => ({}) } }), true);
});
