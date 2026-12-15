// Accessibility preferences for the Tweezer panel: persistence, application to the
// document root, and gentle sound cues. Everything is feature-detected so this
// module also imports cleanly under plain Node (unit tests, no chrome APIs).

export const PREFS_KEY = "tweezer.prefs";

// includeTypedValues is a privacy-sensitive opt-in: when off (the default), a
// screen recording only stores field names and text lengths, never typed text.
export const DEFAULT_PREFS = Object.freeze({
  largeText: false,
  highContrast: false,
  sounds: true,
  voiceReadback: false,
  confirmBeforeSend: true,
  includeTypedValues: false,
});

// In-memory stand-in with the same surface as chrome.storage.local (promise API,
// onChanged events), so stores agree even where the chrome API is missing.
export function createMemoryStorage() {
  const values = new Map();
  const watchers = new Set();
  const emitChange = (changes) => {
    for (const listener of [...watchers]) {
      try { listener(changes, "memory"); } catch { /* one broken watcher must not block others */ }
    }
  };
  const names = (keys) => {
    if (typeof keys === "string") return [keys];
    if (Array.isArray(keys)) return keys.filter((name) => typeof name === "string");
    if (keys && typeof keys === "object") return Object.keys(keys);
    return [...values.keys()];
  };
  return {
    areaName: "memory",
    async get(keys) {
      const found = {};
      for (const name of names(keys)) {
        if (values.has(name)) found[name] = values.get(name);
      }
      return found;
    },
    async set(items) {
      const changes = {};
      for (const [name, value] of Object.entries(items ?? {})) {
        changes[name] = { oldValue: values.get(name), newValue: value };
        values.set(name, value);
      }
      if (Object.keys(changes).length) emitChange(changes);
    },
    async remove(keys) {
      const changes = {};
      for (const name of names(keys)) {
        if (!values.has(name)) continue;
        changes[name] = { oldValue: values.get(name), newValue: undefined };
        values.delete(name);
      }
      if (Object.keys(changes).length) emitChange(changes);
    },
    onChanged: {
      addListener: (listener) => { if (typeof listener === "function") watchers.add(listener); },
      removeListener: (listener) => watchers.delete(listener),
    },
  };
}

let memoryFallback = null;

export function defaultStorage() {
  // chrome.storage.local keeps prefs across panel reloads; outside the extension
  // (tests) one shared in-memory area stands in so stores still agree.
  const area = typeof chrome === "undefined" ? null : chrome?.storage?.local;
  if (area) return area;
  memoryFallback ??= createMemoryStorage();
  return memoryFallback;
}

// Unknown keys and non-boolean values never survive; known keys keep the value
// they already have in `base` (defaults when reading, current prefs when writing).
function pickKnown(raw, base) {
  const prefs = { ...base };
  if (!raw || typeof raw !== "object") return prefs;
  for (const name of Object.keys(DEFAULT_PREFS)) {
    if (typeof raw[name] === "boolean") prefs[name] = raw[name];
  }
  return prefs;
}

export function createPrefStore({ storage = defaultStorage(), key = PREFS_KEY, onChange } = {}) {
  const listeners = new Set();
  let unwatchStorage = null;
  let lastEmitted = null;

  // Works with promise- and callback-style storages; failures fall back to defaults.
  const readRaw = () => new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value && typeof value === "object" ? value : null);
    };
    try {
      const result = storage.get(key, (value) => finish(value));
      if (result && typeof result.then === "function") result.then(finish, () => finish(null));
      else if (result !== undefined) finish(result);
    } catch {
      finish(null);
    }
  });

  const writeRaw = (value) => new Promise((resolve) => {
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      resolve(Boolean(ok));
    };
    try {
      const result = storage.set({ [key]: value }, () => finish(true));
      if (result && typeof result.then === "function") result.then(() => finish(true), () => finish(false));
      else if (result !== undefined) finish(true);
    } catch {
      finish(false);
    }
  });

  const readMerged = async () => pickKnown((await readRaw())?.[key], DEFAULT_PREFS);

  const emit = (prefs) => {
    for (const listener of [...listeners]) {
      try { listener({ ...prefs }); } catch { /* one broken listener must not block the others */ }
    }
    if (typeof onChange === "function") {
      try { onChange({ ...prefs }); } catch { /* same: reporting must not throw */ }
    }
  };

  const watchStorage = () => {
    if (unwatchStorage || !storage.onChanged?.addListener) return;
    const onStorageChange = (changes, areaName) => {
      if (!changes || !(key in changes)) return;
      // Real storages expose areaName; ignore events from any other area.
      if (typeof areaName === "string" && storage.areaName && areaName !== storage.areaName) return;
      void (async () => {
        const prefs = await readMerged();
        const fingerprint = JSON.stringify(prefs);
        // Writes echo back through onChanged; skip notifications that change nothing.
        if (fingerprint === lastEmitted) return;
        lastEmitted = fingerprint;
        emit(prefs);
      })();
    };
    storage.onChanged.addListener(onStorageChange);
    unwatchStorage = () => storage.onChanged.removeListener(onStorageChange);
  };

  const get = () => readMerged();

  // Writes run one at a time: two quick toggles must not both read the same
  // base state and let the later write undo the earlier change.
  let queue = Promise.resolve();
  const set = (patch) => {
    const run = async () => {
      const current = await readMerged();
      const next = pickKnown(patch, current);
      lastEmitted = JSON.stringify(next);
      const stored = await writeRaw(next);
      const prefs = stored ? next : await readMerged();
      lastEmitted = JSON.stringify(prefs);
      emit(prefs);
      return { ...prefs };
    };
    const result = queue.then(run, run);
    queue = result.catch(() => {});
    return result;
  };

  const subscribe = (listener) => {
    if (typeof listener !== "function") return () => {};
    listeners.add(listener);
    watchStorage();
    return () => {
      listeners.delete(listener);
      if (!listeners.size && unwatchStorage) {
        unwatchStorage();
        unwatchStorage = null;
      }
    };
  };

  return { get, set, subscribe };
}

// One-shot helpers for call sites that do not keep a store around. Each call
// creates its own store, which is fine because every store targets the same
// underlying chrome.storage.local area.
export const loadPrefs = () => createPrefStore().get();
export const savePrefs = (patch) => createPrefStore().set(patch);

// Toggles the data attributes prefs.css keys on. Tolerates a null root so
// callers can apply prefs early in startup without extra guards.
export function applyPrefs(root, prefs) {
  if (!root) return;
  const isOn = (name) => prefs?.[name] === true;
  if (isOn("largeText")) root.setAttribute("data-large-text", "");
  else root.removeAttribute("data-large-text");
  if (isOn("highContrast")) root.setAttribute("data-high-contrast", "");
  else root.removeAttribute("data-high-contrast");
}

// Gentle sound cues: soft, short, never louder than gain 0.09.
const CUES = {
  // C6 → E6 pop when an element is picked.
  pick: { notes: [1046.5, 1318.5], duration: 0.12, gain: 0.08 },
  // C5-E5-G5 chime when a card goes out.
  send: { notes: [523.25, 659.25, 783.99], duration: 0.45, gain: 0.09 },
  // Low double G3 when something failed.
  error: { notes: [196.0, 196.0], duration: 0.3, gain: 0.08 },
};

// One AudioContext per class: the real one is reused across cues, test fakes stay isolated.
const cueContexts = new WeakMap();

export function playCue(kind, { enabled = true, AudioContextClass = globalThis.AudioContext ?? globalThis.webkitAudioContext } = {}) {
  const cue = CUES[kind];
  if (!enabled || !cue || typeof AudioContextClass !== "function") return;
  try {
    let ctx = cueContexts.get(AudioContextClass);
    if (!ctx) {
      ctx = new AudioContextClass();
      cueContexts.set(AudioContextClass, ctx);
    }
    // Contexts start suspended until a user gesture; cues play from click
    // handlers, but resume defensively anyway.
    if (ctx.state === "suspended" && typeof ctx.resume === "function") {
      const resumed = ctx.resume();
      if (resumed && typeof resumed.catch === "function") resumed.catch(() => {});
    }
    const now = typeof ctx.currentTime === "number" ? ctx.currentTime : 0;
    const step = cue.duration / cue.notes.length;
    cue.notes.forEach((frequency, index) => {
      const start = now + index * step;
      // The last note ends exactly at the cue length; earlier ones overlap slightly.
      const end = index === cue.notes.length - 1 ? now + cue.duration : start + step * 1.5;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(cue.gain, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, end);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(end);
    });
  } catch {
    // Sound is a nicety; it must never break the action it accompanies.
  }
}
