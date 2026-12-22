// The board a person last used on one Langboard, by site and in all: what the
// panel offers again when it is reopened. Pure storage — the panel decides when
// to read and write it, and Langboard decides which boards are listed at all.
import { isNativeUid } from "./langboard.js";

export const LAST_BOARD_KEY = "tweezer.lastBoard";
// An installation that lives for years must not keep every site it ever met.
const MAX_SITES = 50;

const readStored = async (storage, origin) => {
  const stored = (await storage.get(LAST_BOARD_KEY))?.[LAST_BOARD_KEY];
  const entry = stored?.[origin];
  // Only what is well-formed is read back: the entry was written by an earlier version or by nobody.
  const sites = Object.fromEntries(Object.entries(entry?.sites ?? {})
    .filter(([host, uid]) => typeof host === "string" && host.length > 0 && host.length <= 253 && isNativeUid(uid)));
  return { board: isNativeUid(entry?.board) ? entry.board : "", sites };
};

/** What was remembered for one Langboard: `{ board, sites }`, with no entry as empty. */
export async function readLastBoard(storage, origin) {
  return readStored(storage, origin);
}

/**
 * Remember a board for one Langboard: as the last one used, and as the one used
 * from `host` when a site is named.
 */
export async function writeLastBoard(storage, origin, { board, host = "" } = {}) {
  if (!isNativeUid(board)) return null;
  const current = await readStored(storage, origin);
  const sites = { ...current.sites };
  if (typeof host === "string" && host) {
    if (!sites[host] && Object.keys(sites).length >= MAX_SITES) {
      for (const key of Object.keys(sites).slice(0, 10)) delete sites[key];
    }
    sites[host] = board;
  }
  const next = { board, sites };
  const stored = (await storage.get(LAST_BOARD_KEY))?.[LAST_BOARD_KEY] ?? {};
  await storage.set({ [LAST_BOARD_KEY]: { ...stored, [origin]: next } });
  return next;
}

/** Forget one Langboard's boards, as when the person signs out there. */
export async function clearLastBoard(storage, origin) {
  const stored = (await storage.get(LAST_BOARD_KEY))?.[LAST_BOARD_KEY] ?? {};
  if (!(origin in stored)) return;
  delete stored[origin];
  await storage.set({ [LAST_BOARD_KEY]: stored });
}
