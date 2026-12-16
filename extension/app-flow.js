// Pure decisions of the app-owned card flow: which resource names the report
// on its board, which stable key names each file, and whether the card body
// still needs its final write. No DOM and no chrome APIs; the session calls
// stay in composer.js.
import { LangboardError } from "./langboard.js";

const revisionPattern = /^[0-9a-fA-F]{64}$/;
const fileKeyLimit = 128;

/**
 * Whether one board of an app connection can carry this client's whole flow.
 * A host that names the board's grants is read strictly: the board must grant
 * every capability the flow needs, whatever its submission kind. A host that
 * names none is trusted only for a board opened to every signed-in account,
 * where the sign-in alone is meant to be enough; any other board then keeps the
 * plain native flow, which needs no grant from the board.
 */
export function appBoardSupported(board, required) {
  if (!Array.isArray(board?.capabilities)) return board?.submission_scope === "users";
  return required.every((capability) => board.capabilities.includes(capability));
}

/**
 * How the report names its resource on one app board. A site resource the
 * host already mapped to this hostname is used by UID; a board opened to every
 * signed-in account (`submission_scope: "users"`) accepts the site by identity instead; any other board
 * falls back to its first resource. Null where even that is impossible —
 * the board cannot receive the report.
 */
export function resolveAppResource(board, host) {
  const resources = Array.isArray(board?.resources) ? board.resources : [];
  const site = resources.find((entry) => entry?.type === "site" && entry?.external_id === host);
  if (site) return { resourceUid: site.uid };
  if (board?.submission_scope === "users" && host) return { resourceType: "site", externalResourceId: host };
  const first = resources[0];
  if (first && typeof first.uid === "string") return { resourceUid: first.uid };
  return null;
}

/**
 * The stable file key of one evidence file: request UUID and file name, so
 * an identical retry derives the same key and replays instead of storing a
 * second copy; the file's position keeps duplicate names apart. Always
 * inside the host's file-key pattern and 128-character bound.
 */
export function appFileKey(requestUuid, filename, index = 0) {
  const safeName = String(filename ?? "").replace(/[^A-Za-z0-9._:-]+/g, "-").replace(/^[._:-]+/, "");
  const key = `${String(requestUuid ?? "")}-${Number(index) + 1}-${safeName}`.slice(0, fileKeyLimit);
  return /^[A-Za-z0-9]/.test(key) ? key : `f${key.slice(0, fileKeyLimit - 1)}`;
}

export const isRevision = (value) => typeof value === "string" && revisionPattern.test(value);

/**
 * The next description move after one read of the card. The body that
 * already holds the final text is left alone. After a conflict only the
 * initial or the final text may be written once more; anything else is
 * another person's edit and stays untouched.
 */
export function planDescription(content, revision, { initial, final, conflicted = false } = {}) {
  if (content === final) return { action: "done" };
  if (conflicted && content !== initial) return { action: "stop" };
  return { action: "replace", expectedRevision: revision };
}

/**
 * The bytes of a data URL, for the app upload's SHA-256 and multipart body.
 */
export function dataUrlBytes(dataUrl) {
  const base64 = String(dataUrl ?? "").split(",", 2)[1] ?? "";
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

// The error for a board that cannot receive the report, worded like the
// other app refusals the panel translates.
export const appBoardUnavailable = () => new LangboardError("This board does not accept app submissions.", { code: "app_denied", status: 403 });
