import assert from "node:assert/strict";
import { test } from "node:test";
import { applyPrefs, createMemoryStorage, createPrefStore, DEFAULT_PREFS, PREFS_KEY, playCue } from "./prefs.js";

// Lets async storage notifications (microtasks) settle before asserting.
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("a fresh store merges stored values with the defaults", async () => {
  const storage = createMemoryStorage();
  const store = createPrefStore({ storage });
  assert.deepEqual(await store.get(), { ...DEFAULT_PREFS });
  await storage.set({ [PREFS_KEY]: { largeText: true, sounds: false, junk: "x" } });
  assert.deepEqual(await store.get(), { ...DEFAULT_PREFS, largeText: true, sounds: false });
});

test("patches ignore unknown keys and non-boolean values", async () => {
  const storage = createMemoryStorage();
  const store = createPrefStore({ storage });
  const next = await store.set({ largeText: "yes", sounds: 1, voiceReadback: true, nope: true });
  assert.deepEqual(next, { ...DEFAULT_PREFS, voiceReadback: true });
  assert.deepEqual(await store.get(), { ...DEFAULT_PREFS, voiceReadback: true });
  const raw = (await storage.get(PREFS_KEY))[PREFS_KEY];
  assert.equal("nope" in raw, false);
  // A wrong-typed patch must not clobber values already stored.
  await store.set({ sounds: false });
  const mixed = await store.set({ sounds: "off", largeText: 3 });
  assert.equal(mixed.sounds, false);
  assert.equal(mixed.largeText, false);
});

test("set and get round-trip through a minimal fake storage", async () => {
  const backing = {};
  const fake = {
    async get(key) { return { [key]: backing[key] }; },
    async set(items) { Object.assign(backing, items); },
  };
  const store = createPrefStore({ storage: fake });
  const prefs = await store.set({ largeText: true, sounds: false });
  assert.equal(prefs.largeText, true);
  assert.equal(prefs.sounds, false);
  assert.deepEqual(await store.get(), prefs);
});

test("subscribers hear storage.onChanged updates and can unsubscribe", async () => {
  const storage = createMemoryStorage();
  const store = createPrefStore({ storage });
  const seen = [];
  assert.equal(typeof store.subscribe("not a listener"), "function");
  const unsubscribe = store.subscribe((prefs) => seen.push(prefs));
  await storage.set({ [PREFS_KEY]: { highContrast: true } });
  await settle();
  assert.equal(seen.length, 1);
  assert.equal(seen[0].highContrast, true);
  // Writing the same value again must not notify a second time.
  await storage.set({ [PREFS_KEY]: { highContrast: true } });
  await settle();
  assert.equal(seen.length, 1);
  unsubscribe();
  await storage.set({ [PREFS_KEY]: { highContrast: false } });
  await settle();
  assert.equal(seen.length, 1);
});

test("change events from other storage areas are ignored", async () => {
  const watchers = new Set();
  const storage = {
    areaName: "local",
    async get(key) { return { [key]: { sounds: false } }; },
    async set() {},
    onChanged: {
      addListener: (listener) => watchers.add(listener),
      removeListener: (listener) => watchers.delete(listener),
    },
  };
  const store = createPrefStore({ storage });
  const seen = [];
  store.subscribe((prefs) => seen.push(prefs));
  for (const listener of [...watchers]) listener({ [PREFS_KEY]: { newValue: { sounds: true } } }, "sync");
  await settle();
  assert.equal(seen.length, 0);
  for (const listener of [...watchers]) listener({ [PREFS_KEY]: { newValue: { sounds: true } } }, "local");
  await settle();
  assert.equal(seen.length, 1);
  // The value re-read from storage wins over the event payload.
  assert.equal(seen[0].sounds, false);
});

test("two stores over one in-memory storage stay in sync", async () => {
  const storage = createMemoryStorage();
  const first = createPrefStore({ storage });
  const second = createPrefStore({ storage });
  const seen = [];
  first.subscribe((prefs) => seen.push(prefs));
  const next = await second.set({ sounds: false });
  await settle();
  assert.equal(next.sounds, false);
  assert.deepEqual(await first.get(), next);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].sounds, false);
});

test("applyPrefs toggles data attributes and tolerates a null root", () => {
  const attrs = new Map();
  const root = {
    setAttribute: (name, value) => attrs.set(name, value),
    removeAttribute: (name) => attrs.delete(name),
    hasAttribute: (name) => attrs.has(name),
    getAttribute: (name) => (attrs.has(name) ? attrs.get(name) : null),
  };
  applyPrefs(root, { largeText: true, highContrast: false });
  assert.equal(root.getAttribute("data-large-text"), "");
  assert.equal(root.hasAttribute("data-high-contrast"), false);
  applyPrefs(root, { largeText: false, highContrast: true });
  assert.equal(root.hasAttribute("data-large-text"), false);
  assert.equal(root.getAttribute("data-high-contrast"), "");
  applyPrefs(root, DEFAULT_PREFS);
  assert.equal(root.hasAttribute("data-large-text"), false);
  assert.equal(root.hasAttribute("data-high-contrast"), false);
  assert.doesNotThrow(() => applyPrefs(null, { largeText: true, highContrast: true }));
});

test("set resolves with the current prefs when the write fails", async () => {
  const store = createPrefStore({ storage: {
    async get(key) { return { [key]: { largeText: true } }; },
    async set() { throw new Error("quota exceeded"); },
  } });
  const prefs = await store.set({ sounds: false });
  assert.deepEqual(prefs, { ...DEFAULT_PREFS, largeText: true });
});

test("reads and writes survive storages that fail or lack the API", async () => {
  const failing = createPrefStore({ storage: { async get() { throw new Error("boom"); } } });
  assert.deepEqual(await failing.get(), { ...DEFAULT_PREFS });
  const bare = createPrefStore({ storage: {} });
  assert.deepEqual(await bare.get(), { ...DEFAULT_PREFS });
  assert.deepEqual(await bare.set({ sounds: false }), { ...DEFAULT_PREFS });
});

function makeAudioFake({ state = "running" } = {}) {
  const log = { contexts: [], resumeCalls: 0 };
  class FakeAudioContext {
    constructor() {
      this.currentTime = 0;
      this.state = state;
      this.destination = { channelCount: 2 };
      this.oscillators = [];
      this.gains = [];
      log.contexts.push(this);
    }
    resume() {
      log.resumeCalls += 1;
      this.state = "running";
      return { catch() {} };
    }
    createOscillator() {
      const osc = { type: "", frequency: { value: 0 }, connected: [], startedAt: null, stoppedAt: null };
      osc.connect = (node) => osc.connected.push(node);
      osc.start = (time) => { osc.startedAt = time; };
      osc.stop = (time) => { osc.stoppedAt = time; };
      this.oscillators.push(osc);
      return osc;
    }
    createGain() {
      const gainNode = { connected: [], envelope: [] };
      gainNode.connect = (node) => gainNode.connected.push(node);
      gainNode.gain = {
        setValueAtTime: (value, time) => gainNode.envelope.push(["set", value, time]),
        linearRampToValueAtTime: (value, time) => gainNode.envelope.push(["linear", value, time]),
        exponentialRampToValueAtTime: (value, time) => gainNode.envelope.push(["exp", value, time]),
      };
      this.gains.push(gainNode);
      return gainNode;
    }
  }
  return { FakeAudioContext, log };
}

const noteFrequencies = (fake) => fake.log.contexts[0].oscillators.map((osc) => osc.frequency.value);

function assertCueShape(fake, { count, duration, peak }) {
  const ctx = fake.log.contexts[0];
  assert.equal(ctx.oscillators.length, count);
  assert.equal(ctx.gains.length, count);
  ctx.oscillators.forEach((osc, index) => {
    assert.equal(osc.type, "sine");
    assert.equal(typeof osc.startedAt, "number");
    assert.equal(typeof osc.stoppedAt, "number");
    assert.ok(osc.stoppedAt <= duration + 1e-9);
    assert.equal(osc.connected[0], ctx.gains[index]);
  });
  for (const gain of ctx.gains) {
    const ramps = gain.envelope.filter(([phase]) => phase !== "set");
    const exponential = ramps.filter(([phase]) => phase === "exp");
    assert.equal(exponential.length, 1);
    assert.equal(exponential[0][1], 0.0001);
    const linear = ramps.filter(([phase]) => phase === "linear").map(([, value]) => value);
    assert.equal(Math.max(...linear), peak);
    assert.equal(gain.connected[0], ctx.destination);
  }
  // The final note fades out exactly at the cue length.
  const lastFade = ctx.gains.at(-1).envelope.filter(([phase]) => phase === "exp").at(-1);
  assert.equal(lastFade[2], duration);
}

test("each cue keeps its gentle shape", () => {
  const run = (kind) => {
    const fake = makeAudioFake();
    playCue(kind, { AudioContextClass: fake.FakeAudioContext });
    return fake;
  };
  const pick = run("pick");
  assert.deepEqual(noteFrequencies(pick), [1046.5, 1318.5]);
  assertCueShape(pick, { count: 2, duration: 0.12, peak: 0.08 });
  const send = run("send");
  assert.deepEqual(noteFrequencies(send), [523.25, 659.25, 783.99]);
  assertCueShape(send, { count: 3, duration: 0.45, peak: 0.09 });
  const error = run("error");
  assert.deepEqual(noteFrequencies(error), [196, 196]);
  assertCueShape(error, { count: 2, duration: 0.3, peak: 0.08 });
});

test("the audio context is created lazily and reused per class", () => {
  const { FakeAudioContext, log } = makeAudioFake();
  playCue("pick", { AudioContextClass: FakeAudioContext });
  playCue("send", { AudioContextClass: FakeAudioContext });
  assert.equal(log.contexts.length, 1);
  assert.equal(log.contexts[0].oscillators.length, 5);
});

test("playCue stays silent when disabled, unknown, or audio is unavailable", () => {
  const { FakeAudioContext, log } = makeAudioFake();
  playCue("pick", { enabled: false, AudioContextClass: FakeAudioContext });
  playCue("nope", { AudioContextClass: FakeAudioContext });
  assert.equal(log.contexts.length, 0);
  assert.doesNotThrow(() => playCue("pick"));
  assert.doesNotThrow(() => playCue("pick", { AudioContextClass: null }));
  class BrokenContext {
    createOscillator() { throw new Error("no audio device"); }
  }
  assert.doesNotThrow(() => playCue("pick", { AudioContextClass: BrokenContext }));
});

test("a suspended context is resumed before the cue plays", () => {
  const { FakeAudioContext, log } = makeAudioFake({ state: "suspended" });
  playCue("send", { AudioContextClass: FakeAudioContext });
  assert.equal(log.resumeCalls, 1);
  assert.equal(log.contexts[0].oscillators.length, 3);
});

test("two quick toggles are serialized so neither write undoes the other", async () => {
  const storage = createMemoryStorage();
  const store = createPrefStore({ storage });
  await Promise.all([store.set({ largeText: true }), store.set({ highContrast: true })]);
  const saved = await store.get();
  assert.equal(saved.largeText, true);
  assert.equal(saved.highContrast, true);
});
