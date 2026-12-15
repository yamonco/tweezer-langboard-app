// The LangBoard sign-in outlives Chrome restarts and extension reloads: its
// token set lives in chrome.storage.local, which Chrome keeps for as long as
// the extension is installed and empties when it is uninstalled. It is kept
// out of chrome.storage.sync on purpose. Langboard answers every refresh with
// a new single-use refresh token, so one set copied to a second device would
// be spent there and end the sign-in on both.
//
// Panel windows must never refresh the same set at once either. A renewal
// therefore runs under a Web Lock that every context of this extension origin
// shares, and starts by re-reading the set that is stored now.
//
// Everything is feature-detected and never throws on a missing API: without
// Chrome storage the sign-in lasts only as long as this page.

export const AUTH_KEY = "tweezer.auth";
const LOCK_NAME = "tweezer.auth.renew";

const memory = new Map();
const memoryArea = {
  async get(keys) {
    const result = {};
    for (const key of Array.isArray(keys) ? keys : [keys]) {
      if (memory.has(key)) result[key] = memory.get(key);
    }
    return result;
  },
  async set(entries) {
    for (const [key, value] of Object.entries(entries ?? {})) memory.set(key, value);
  },
  async remove(keys) {
    for (const key of Array.isArray(keys) ? keys : [keys]) memory.delete(key);
  },
};

function usable(candidate) {
  return Boolean(candidate && typeof candidate.get === "function" && typeof candidate.set === "function" && typeof candidate.remove === "function");
}

function area() {
  return usable(globalThis.chrome?.storage?.local) ? globalThis.chrome.storage.local : memoryArea;
}

// The picker script runs inside web pages. It has no use for the stored
// sign-in, and keeping the area to extension pages means a page that ever got
// a foothold in that script could not read the token set from there.
export function keepAuthOutOfContentScripts() {
  const local = globalThis.chrome?.storage?.local;
  if (typeof local?.setAccessLevel !== "function") return;
  local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" }).catch(() => {});
}

// Only a complete record is a sign-in; anything else stored under the key
// (an older shape, a partial write) is treated as signed out.
export function validAuth(record) {
  return Boolean(
    record
      && typeof record === "object"
      && typeof record.origin === "string"
      && /^https:\/\/[^/]+$/.test(record.origin)
      && typeof record.accessToken === "string"
      && record.accessToken,
  );
}

export async function loadAuth() {
  const stored = await area().get(AUTH_KEY).catch(() => ({}));
  const record = stored?.[AUTH_KEY];
  if (!validAuth(record)) return null;
  return {
    origin: record.origin,
    accessToken: record.accessToken,
    expiresAt: Number.isFinite(record.expiresAt) ? record.expiresAt : null,
    refreshToken: typeof record.refreshToken === "string" ? record.refreshToken : "",
    clientId: typeof record.clientId === "string" ? record.clientId : "",
  };
}

export async function saveAuth(record) {
  if (!validAuth(record)) throw new TypeError("A complete sign-in record is required.");
  await area().set({ [AUTH_KEY]: {
    origin: record.origin,
    accessToken: record.accessToken,
    expiresAt: Number.isFinite(record.expiresAt) ? record.expiresAt : null,
    refreshToken: record.refreshToken ?? "",
    clientId: record.clientId ?? "",
  } });
}

export async function clearAuth() {
  await area().remove(AUTH_KEY).catch(() => {});
}

export function withAuthLock(task) {
  const locks = globalThis.navigator?.locks;
  return typeof locks?.request === "function" ? locks.request(LOCK_NAME, task) : task();
}
