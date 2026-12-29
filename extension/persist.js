// The side panel is destroyed whenever it closes, so the picked items and typed
// text need a snapshot in chrome.storage.session to survive until the next panel.
// Everything here is feature-detected and never throws: a failed save must not
// take the panel down, it only means the workspace is not restored next time.

export const WORKSPACE_KEY = "tweezer.workspace";
export const QUOTA_BYTES = 6 * 1024 * 1024;

// Session storage holds a 10 MB quota shared with the auth session, so we aim
// at 92% of our budget to leave headroom for draft metadata and escaping drift.
const FIT_RATIO = 0.92;

const DRAFT_KEYS = ["title", "details", "board", "column", "priority"];
const IMAGE_PREFIX = "data:image/";
// Fields the editor and markdown renderer actually read; anything else saved by
// an older build is stripped on load instead of leaking into the live panel.
// `tabId` is the tab of the pick: the overview of the report is shot there.
const ITEM_KEYS = ["id", "tabId", "selection", "comment", "source", "crop", "highlight", "shapes", "image", "sourceDropped"];

// Fallback for browsers without chrome.storage.session: the snapshot then only
// lives as long as this module, which is still better than losing it outright.
const memoryStorage = (() => {
  const store = new Map();
  return {
    async get(keys) {
      const result = {};
      for (const key of Array.isArray(keys) ? keys : [keys]) {
        if (store.has(key)) result[key] = store.get(key);
      }
      return result;
    },
    async set(entries) {
      for (const [key, value] of Object.entries(entries ?? {})) store.set(key, value);
    },
    async remove(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) store.delete(key);
    },
  };
})();

function usableStorage(candidate) {
  return Boolean(
    candidate
      && typeof candidate.get === "function"
      && typeof candidate.set === "function"
      && typeof candidate.remove === "function",
  );
}

function resolveStorage(storage) {
  if (usableStorage(storage)) return storage;
  const session = globalThis.chrome?.storage?.session;
  if (usableStorage(session)) return session;
  return memoryStorage;
}

function deepCopy(value) {
  if (typeof structuredClone === "function") {
    try {
      return structuredClone(value);
    } catch {
      // Non-cloneable values fall through to the JSON copy below.
    }
  }
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return value;
  }
}

// UTF-8-ish estimate: one byte per ASCII character, three per non-ASCII one.
// Non-serializable input (functions, BigInt, cycles) counts as zero bytes.
export function estimateBytes(value) {
  let json;
  try {
    json = JSON.stringify(value);
  } catch {
    return 0;
  }
  if (typeof json !== "string") return 0;
  let bytes = 0;
  for (let index = 0; index < json.length; index += 1) {
    bytes += json.charCodeAt(index) < 128 ? 1 : 3;
  }
  return bytes;
}

// Pure: returns deep-copied items with `source.data_url` nulled for the oldest
// items until the payload fits the quota. Images are never dropped — a source
// is just the re-crop reference, the item's own image is what gets attached.
export function fitWorkspace(items, { quotaBytes = QUOTA_BYTES } = {}) {
  const source = Array.isArray(items) ? items : [];
  const copied = [];
  for (const entry of source) {
    const copy = entry && typeof entry === "object" && !Array.isArray(entry) ? deepCopy(entry) : null;
    if (!copy || typeof copy !== "object" || Array.isArray(copy)) continue;
    copied.push(copy);
  }
  const droppedSourceFor = [];
  const threshold = quotaBytes * FIT_RATIO;
  for (const item of copied) {
    if (estimateBytes({ items: copied }) <= threshold) break;
    const dataUrl = item.source?.data_url;
    if (typeof dataUrl !== "string" || !dataUrl) continue;
    item.source.data_url = null;
    item.sourceDropped = true;
    if (typeof item.id === "string") droppedSourceFor.push(item.id);
  }
  return { items: copied, droppedSourceFor };
}

function sanitizeDraft(draft) {
  const result = { title: "", details: "", board: "", column: "", priority: "" };
  if (!draft || typeof draft !== "object" || Array.isArray(draft)) return result;
  for (const key of DRAFT_KEYS) {
    if (typeof draft[key] === "string") result[key] = draft[key];
  }
  return result;
}

function draftHasText(draft) {
  return Boolean(draft.title.trim() || draft.details.trim());
}

function sanitizeItem(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (typeof raw.id !== "string" || !raw.id) return null;
  if (!raw.selection || typeof raw.selection !== "object" || Array.isArray(raw.selection)) return null;
  const dataUrl = raw.image?.data_url;
  if (typeof dataUrl !== "string" || !dataUrl.startsWith(IMAGE_PREFIX)) return null;
  const item = {};
  for (const key of ITEM_KEYS) {
    if (key in raw && key !== "image" && key !== "comment") item[key] = raw[key];
  }
  item.comment = typeof raw.comment === "string" ? raw.comment : "";
  item.image = { data_url: dataUrl };
  return item;
}

// A workspace with neither items nor typed text carries nothing restorable.
function isEmptyPayload(items, draft) {
  return !items.length && !draftHasText(draft);
}

export async function saveWorkspace({ items, draft, storage } = {}) {
  const resolved = resolveStorage(storage);
  const safeDraft = sanitizeDraft(draft);
  const safeItems = Array.isArray(items) ? items : [];
  const savedAt = Date.now();

  if (isEmptyPayload(safeItems, safeDraft)) {
    try {
      await resolved.remove(WORKSPACE_KEY);
    } catch {
      // Nothing restorable anyway; an empty payload never fails the caller.
    }
    return { ok: true, bytes: 0, droppedSourceFor: [] };
  }

  // Session storage rejects oversized writes, so halve the budget once before
  // giving up: dropping more sources is preferable to losing the whole card.
  for (const quotaBytes of [QUOTA_BYTES, Math.floor(QUOTA_BYTES / 2)]) {
    const fitted = fitWorkspace(safeItems, { quotaBytes });
    const payload = {
      items: fitted.items,
      draft: { ...safeDraft, savedAt },
      savedAt,
    };
    try {
      await resolved.set({ [WORKSPACE_KEY]: payload });
      return { ok: true, bytes: estimateBytes(payload), droppedSourceFor: fitted.droppedSourceFor };
    } catch {
      // Retry with the reduced quota, then report failure without throwing.
    }
  }
  return { ok: false, bytes: 0, droppedSourceFor: [] };
}

export async function loadWorkspace({ storage } = {}) {
  const resolved = resolveStorage(storage);
  let record;
  try {
    const stored = await resolved.get(WORKSPACE_KEY);
    record = stored?.[WORKSPACE_KEY];
  } catch {
    return null;
  }
  if (!record || typeof record !== "object" || Array.isArray(record)) return null;
  const items = (Array.isArray(record.items) ? record.items : [])
    .map(sanitizeItem)
    .filter(Boolean);
  const draft = sanitizeDraft(record.draft);
  if (Number.isFinite(record.draft?.savedAt)) draft.savedAt = record.draft.savedAt;
  if (isEmptyPayload(items, draft)) return null;
  return {
    items,
    draft,
    savedAt: Number.isFinite(record.savedAt) ? record.savedAt : null,
  };
}

export async function clearWorkspace({ storage } = {}) {
  const resolved = resolveStorage(storage);
  try {
    await resolved.remove(WORKSPACE_KEY);
  } catch {
    // Clearing is best-effort; the next save overwrites a stale snapshot anyway.
  }
}
