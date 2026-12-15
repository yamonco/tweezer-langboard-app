import { apiOrigin, deriveUiOrigin, normalizeApiAddress } from "./origins.js";

// ACTIVE_SERVER_KEY must stay identical to composer.js's STORAGE_API_ORIGIN:
// the panel reads this key as a plain origin string, so it can never become an
// object without breaking the existing connection form.
export const SERVERS_KEY = "tweezer.servers";
export const ACTIVE_SERVER_KEY = "tweezer.apiOrigin";
export const SERVER_EXTRA_KEY = "tweezer.serverExtra";
export const DEFAULT_SERVER = "https://api-langboard.yamon.io";
// The published store item has no manifest "key", so the store assigned its own
// ID; unpacked/QA builds resolve theirs through chrome.runtime.id at runtime.
export const STORE_EXTENSION_ID = "ipfidfcpmmjbeeejfiidbalbaholffio";
export const VERIFY_TIMEOUT_MS = 8000;
export const MAX_SERVERS = 6;

const SETUP_PAGE = "setup.html";
const HELP_LIMIT = 80;
const unsafeHelpPattern = /[<>&"'\u0000-\u001f\u007f]/g;

function sanitizeHelp(value) {
  return String(value ?? "")
    .replace(unsafeHelpPattern, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, HELP_LIMIT);
}

function safeOrigin(value) {
  try {
    return apiOrigin(value);
  } catch {
    return "";
  }
}

// A setup payload can arrive as a bare hash/query ("#server=…", "?server=…"),
// a full URL carrying one, or a plain server address with no "#" or "?" at all.
function setupParams(text) {
  if (text.startsWith("#") || text.startsWith("?")) return text.slice(1);
  const hashAt = text.indexOf("#");
  if (hashAt >= 0) return text.slice(hashAt + 1);
  const queryAt = text.indexOf("?");
  if (queryAt >= 0) return text.slice(queryAt + 1);
  return null;
}

/**
 * Read a setup link (or a bare address) into { server, ui, help }. Returns
 * null for anything that is not a usable https server, so the setup page can
 * fall back to manual entry. Never throws.
 */
export function parseSetup(input) {
  try {
    const text = String(input ?? "").trim();
    if (!text) return null;
    const query = setupParams(text);
    const params = new URLSearchParams(query ?? "");
    const serverParam = params.get("server");
    // Without a hash/query the whole text is the server address itself; with
    // one, a link that omits "server" is not a setup link.
    const serverText = serverParam !== null ? serverParam : (query === null ? text : "");
    const server = safeOrigin(serverText);
    if (!server) return null;
    const uiRaw = String(params.get("ui") ?? "").trim();
    const ui = safeOrigin(uiRaw);
    if (uiRaw && !ui) return null;
    return { server, ui, help: sanitizeHelp(params.get("help") ?? "") };
  } catch {
    return null;
  }
}

/**
 * Build the link self-hosters distribute. chrome.runtime.id wins at runtime so
 * unpacked builds link to themselves; the store ID is only a fallback.
 */
export function buildSetupLink({ server, ui = "", help = "" } = {}, extensionId) {
  const id = String(extensionId ?? globalThis.chrome?.runtime?.id ?? STORE_EXTENSION_ID);
  const parts = [`server=${encodeURIComponent(apiOrigin(server))}`];
  const uiOrigin = safeOrigin(ui);
  if (uiOrigin) parts.push(`ui=${encodeURIComponent(uiOrigin)}`);
  const helpText = sanitizeHelp(help);
  if (helpText) parts.push(`help=${encodeURIComponent(helpText)}`);
  return `chrome-extension://${id}/${SETUP_PAGE}#${parts.join("&")}`;
}

function isOnOrigin(value, origin, parseUrl) {
  if (typeof value !== "string" || !value) return false;
  try {
    const url = parseUrl(value);
    return url.protocol === "https:" && url.origin === origin;
  } catch {
    return false;
  }
}

async function discoveryRequest(origin, { fetchImpl, signal }) {
  // One controller covers both the 8 s ceiling and a caller-supplied signal.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), VERIFY_TIMEOUT_MS);
  const forward = () => controller.abort();
  signal?.addEventListener?.("abort", forward);
  try {
    const response = await fetchImpl(`${origin}/.well-known/oauth-authorization-server/mcp/oauth`, {
      redirect: "error",
      credentials: "omit",
      signal: controller.signal,
    });
    if (!response?.ok) throw new Error(`discovery HTTP ${response?.status ?? 0}`);
    const text = await response.text();
    try {
      return JSON.parse(text || "null");
    } catch {
      // A non-JSON answer (proxy login page, HTML 404) reads as unreachable.
      throw new Error("discovery response was not JSON");
    }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener?.("abort", forward);
  }
}

/**
 * Cheap reassurance that an address really is a LangBoard: discovery must name
 * issuer/authorize/token endpoints on the server's own origin. Never throws.
 */
export async function verifyServer(address, { fetchImpl = globalThis.fetch, discover, signal, parseUrl = (value) => new URL(value) } = {}) {
  const raw = normalizeApiAddress(address);
  let origin;
  try {
    origin = apiOrigin(address);
  } catch {
    return { ok: false, server: raw, reason: "invalid" };
  }
  let metadata;
  try {
    metadata = await (discover
      ? discover(origin, { fetchImpl, signal })
      : discoveryRequest(origin, { fetchImpl, signal }));
  } catch {
    return { ok: false, server: origin, reason: "unreachable" };
  }
  const known = isOnOrigin(metadata?.issuer, origin, parseUrl)
    && isOnOrigin(metadata?.authorization_endpoint, origin, parseUrl)
    && isOnOrigin(metadata?.token_endpoint, origin, parseUrl);
  return known
    ? { ok: true, server: origin, issuer: metadata.issuer }
    : { ok: false, server: origin, reason: "not_langboard" };
}

let memoryStore = null;

function createMemoryStorage() {
  const store = new Map();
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

export function defaultStorage() {
  const local = globalThis.chrome?.storage?.local;
  if (local) return local;
  // Plain Node (tests, preview harness) has no chrome storage; a module-level
  // Map keeps the same async surface so every helper still works.
  memoryStore ??= createMemoryStorage();
  return memoryStore;
}

function toEntry(entry) {
  const origin = safeOrigin(entry?.origin);
  if (!origin) return null;
  return {
    origin,
    ui: safeOrigin(entry?.ui),
    help: sanitizeHelp(entry?.help),
    at: Number.isFinite(entry?.at) ? entry.at : 0,
  };
}

export async function listServers(storage = defaultStorage()) {
  try {
    const stored = await storage.get(SERVERS_KEY);
    const list = Array.isArray(stored?.[SERVERS_KEY]) ? stored[SERVERS_KEY] : [];
    // Array#sort is stable, so equal timestamps keep the stored (newest-first) order.
    return list.map(toEntry).filter(Boolean).sort((a, b) => b.at - a.at).slice(0, MAX_SERVERS);
  } catch {
    return [];
  }
}

export async function rememberServer(server = {}, storage = defaultStorage()) {
  const current = await listServers(storage);
  const entry = toEntry({ origin: server?.origin ?? server, ui: server?.ui, help: server?.help, at: Date.now() });
  // An unusable origin is a no-op, never a throw.
  if (!entry) return current;
  const previous = current.find((item) => item.origin === entry.origin);
  // Re-remembering a bare origin must not wipe a stored contact line.
  const merged = { ...entry, ui: entry.ui || previous?.ui || "", help: entry.help || previous?.help || "" };
  const next = [merged, ...current.filter((item) => item.origin !== merged.origin)].slice(0, MAX_SERVERS);
  try {
    await storage.set({ [SERVERS_KEY]: next });
  } catch {
    // The computed list is still useful in memory even if persistence failed.
  }
  return next;
}

export async function forgetServer(origin, storage = defaultStorage()) {
  const current = await listServers(storage);
  const target = safeOrigin(origin);
  if (!target) return current;
  const next = current.filter((item) => item.origin !== target);
  try {
    await storage.set({ [SERVERS_KEY]: next });
  } catch {
    // Report the computed list even when persistence failed.
  }
  return next;
}

export async function setActiveServer(server = {}, storage = defaultStorage()) {
  const origin = safeOrigin(server?.origin ?? server);
  if (!origin) return null;
  const list = await listServers(storage);
  const previous = list.find((item) => item.origin === origin);
  const ui = safeOrigin(server?.ui) || previous?.ui || "";
  const help = sanitizeHelp(server?.help) || previous?.help || "";
  const at = Date.now();
  try {
    // The active key stays a bare origin string because composer.js reads
    // exactly that today; details live beside it under serverExtra.
    await storage.set({ [ACTIVE_SERVER_KEY]: origin, [SERVER_EXTRA_KEY]: { ui, help, at } });
  } catch {
    // Report success shape anyway; the panel falls back to defaults on failure.
  }
  return rememberServer({ origin, ui, help }, storage);
}

export async function getActiveServerExtra(storage = defaultStorage()) {
  const defaults = { ui: "", help: "", at: 0 };
  try {
    const stored = await storage.get(SERVER_EXTRA_KEY);
    const extra = stored?.[SERVER_EXTRA_KEY];
    if (!extra || typeof extra !== "object") return defaults;
    return {
      ui: safeOrigin(extra.ui),
      help: sanitizeHelp(extra.help),
      at: Number.isFinite(extra.at) ? extra.at : 0,
    };
  } catch {
    return defaults;
  }
}

export function cardLink({ apiOrigin: apiOriginValue, uiOrigin = "", board, card } = {}) {
  const base = String(uiOrigin || deriveUiOrigin(apiOriginValue)).replace(/\/+$/, "");
  return `${base}/board/${board}/${card}`;
}
