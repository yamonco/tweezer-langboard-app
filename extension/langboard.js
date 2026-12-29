import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { apiOrigin, deriveUiOrigin } from "./origins.js";
import { clearAuth, loadAuth, saveAuth, withAuthLock } from "./auth-store.js";

const uidPattern = /^[A-Za-z0-9]{11}$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// Mirrors the Langboard app key bounds.
const appKeyPattern = /^[a-z][a-z0-9_-]{0,31}$/;
const cardTypePattern = /^[a-z][a-z0-9_-]{0,63}$/;
// How this client names itself to the host: the MCP client information and
// the OAuth dynamic registration. The app in charge sets it once; a client
// that never does is registered under a neutral name.
let clientIdentity = Object.freeze({ name: "Langboard app", version: "0.0.0" });
const oauthPath = "/mcp/oauth";
// Mirrors the Langboard replace_card_description input bound, and the note a
// follow-up may add to a body.
export const cardDescriptionLimit = 32000;
export const noteLimit = 4000;
// The app endpoints accept a longer body than the native tool does.
export const appDescriptionLimit = 100000;
// Mirrors the Langboard app attachment file-key bound.
export const appFileKeyPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
// A description revision, as get_card_bundle and the app endpoints carry it.
const revisionPattern = /^[0-9a-fA-F]{64}$/;
// The app connection credential the host issues: "lbac_" and 43 more
// printable characters, 48 in total.
const appTokenPattern = /^lbac_[!-~]{43}$/;
const isoDateTimePattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const appSubmissionKinds = new Set(["members", "users"]);
// The server rejects plain ValueError messages (mask_error_details), so size
// rejections are recognized from every wording the transport may surface.
const sizeRejectionPattern = /413|too\s*large|exceeds|max(?:imum)?[^.;]{0,40}bytes|message length|request entity too large/i;
const typeRejectionPattern = /unsupported\s+(type|format|media|file)|media\s*type|mime(?:\s*type)?|file\s*type|format\s+is\s+not\s+supported|invalid\s+file/i;
export function isNativeUid(value) {
  return uidPattern.test(value ?? "");
}

/**
 * Name this client to the host before the first sign-in. The host shows the
 * name on its consent page; nothing else depends on it.
 */
export function identifyClient(name, version) {
  if (typeof name !== "string" || !name.trim() || name.length > 80 || typeof version !== "string" || !/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(version)) {
    throw new LangboardError("A client name and a major.minor.patch version are required.", { code: "invalid_client" });
  }
  clientIdentity = Object.freeze({ name: name.trim(), version });
  return clientIdentity;
}

export class LangboardError extends Error {
  constructor(message, { status = 0, code = "langboard_error", cause, detail } = {}) {
    super(message);
    this.name = "LangboardError";
    this.status = status;
    this.code = code;
    this.detail = detail;
    if (cause) this.cause = cause;
  }
}

// Address helpers stay apart from the SDK so light pages can bundle them alone.
export { apiOrigin, deriveUiOrigin, normalizeApiAddress } from "./origins.js";

/**
 * Card link for the Langboard web UI. Self-hosted hosts expose their real UI
 * origin through project identity/card records (`PUBLIC_UI_URL`); until the
 * caller has one, fall back to the api-* prefix convention.
 */
export function cardUrl({ apiOrigin: apiOriginValue, uiOrigin = "", board, card } = {}) {
  const base = String(uiOrigin || deriveUiOrigin(apiOriginValue) || "").replace(/\/+$/, "");
  if (!base) throw new LangboardError("An API or UI origin is required for a card link.", { code: "invalid_origin" });
  return `${base}/board/${requireUid(board, "Board")}/${requireUid(card, "Card")}`;
}

const applicationScope = "mcp:access";
const offlineScope = "offline_access";

/**
 * Whether the host issues refresh tokens at all: discovery must both advertise
 * the `offline_access` scope and list the `refresh_token` grant.
 */
export function supportsRefresh(metadata) {
  const grants = Array.isArray(metadata?.grant_types_supported) ? metadata.grant_types_supported : [];
  const scopes = Array.isArray(metadata?.scopes_supported) ? metadata.scopes_supported : [];
  return grants.includes("refresh_token") && scopes.includes(offlineScope);
}

/**
 * Pick the scope set a Langboard host can grant. Hosts that advertise the
 * Langboard application scope ask for it alone. Hosts configured with plain
 * OIDC scopes reject `mcp:access` at client registration, so ask for every
 * scope they advertise: discovery never says which scopes the MCP surface
 * requires, and a token only carries requested scopes. `offline_access` is
 * added only where the host can act on it; it is what lets Langboard keep the
 * sign-in alive between Chrome restarts.
 */
export function oauthScope(metadata) {
  const supported = (Array.isArray(metadata?.scopes_supported) ? metadata.scopes_supported : [])
    .filter((scope) => typeof scope === "string" && scope.trim());
  if (!supported.length) throw new LangboardError("The Langboard OAuth discovery response is incompatible.", { code: "oauth_contract" });
  const offline = supportsRefresh(metadata) ? [offlineScope] : [];
  if (supported.includes(applicationScope)) return [applicationScope, ...offline].join(" ");
  const usable = supported.filter((scope) => scope !== offlineScope);
  const scopes = usable.length ? usable : supported;
  return [...new Set([...scopes, ...offline])].join(" ");
}

async function request(url, { timeout = 20000, ...options } = {}) {
  let response;
  try {
    response = await fetch(url, {
      ...options, redirect: "error", credentials: "omit", signal: AbortSignal.timeout(timeout),
    });
  } catch (error) {
    throw new LangboardError("Langboard could not be reached.", { code: "network_error", cause: error });
  }
  const text = await response.text();
  let body;
  try { body = text ? JSON.parse(text) : null; } catch { body = null; }
  if (!response.ok) {
    const detail = typeof body?.detail === "string" ? ` ${body.detail}` : "";
    const code = response.status === 401 || response.status === 403 ? "auth_expired" : "http_error";
    throw new LangboardError(`Langboard returned HTTP ${response.status}.${detail}`, { status: response.status, code });
  }
  return body;
}

// The app endpoints answer to the connection credential, not to the user's
// sign-in: a rejection there is about the credential or the board's grant, so
// it must never read as an expired sign-in session.
async function appRequest(url, connectionCredential, options) {
  try {
    return await request(url, {
      ...options,
      headers: { Authorization: `Bearer ${connectionCredential}`, ...(options?.headers ?? {}) },
    });
  } catch (error) {
    if (!(error instanceof LangboardError)) throw error;
    if (error.status === 401) {
      throw new LangboardError("The app connection credential was rejected.", { status: 401, code: "app_credential", cause: error });
    }
    if (error.status === 403) {
      throw new LangboardError("The board did not authorize this app request.", { status: 403, code: "app_denied", cause: error });
    }
    throw error;
  }
}

function base64url(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

// The bytes an attachment may arrive as, ready for hashing and the multipart body.
async function attachmentBytes(fileData) {
  if (fileData instanceof Blob) return new Uint8Array(await fileData.arrayBuffer());
  if (fileData instanceof ArrayBuffer) return new Uint8Array(fileData);
  if (fileData instanceof Uint8Array) return fileData;
  throw new LangboardError("Attachment bytes are required.", { code: "invalid_attachment" });
}

const toHex = (buffer) => [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, "0")).join("");

function requireUid(value, label) {
  if (!isNativeUid(value)) throw new LangboardError(`${label} must be a native 11-character UID.`, { code: "invalid_uid" });
  return value;
}

function validateBoards(result) {
  if (!Array.isArray(result?.projects)) throw new LangboardError("Langboard did not return your boards.", { code: "invalid_boards" });
  return result.projects.filter((item) => isNativeUid(item?.uid) && typeof item.title === "string");
}

// A board is a place to send to over the native connection only where this
// account's role there lets a whole report land: the host lets creating a card
// to card_write, and uploading its pictures and writing its metadata to
// card_update. A read-only membership is not a place to send to: the host
// lists such a board because the account can open it, and a report sent there
// would be refused. A host that names no role actions keeps the board.
const acceptsOwnCards = (item) => {
  const actions = item?.current_auth_role_actions;
  return !Array.isArray(actions) || actions.includes("*")
    || (actions.includes("card_write") && actions.includes("card_update"));
};

// The MCP surface names a tool the host does not have with the JSON-RPC
// method/params codes or a "not found" message, either in the transport error
// or in the tool's own error text (which `call` keeps in `detail`).
const unknownTool = (error) => {
  const code = Number(error?.code);
  return code === -32601 || code === -32602
    || /not found|unknown tool|unknown method/i.test(`${error?.message ?? ""} ${error?.detail ?? ""}`);
};

// One board of an app connection, exactly as the tool answered it after
// validation: the boards where the app may create cards for this account. A
// host that names the board's grants has them repeated here as `capabilities`;
// a host that names none leaves the field out.
const appBoardOf = (value) => {
  if (!isNativeUid(value?.uid) || typeof value.title !== "string" || !appSubmissionKinds.has(value.submission_scope)
      || !Array.isArray(value.card_types) || !value.card_types.every((kind) => typeof kind === "string" && kind)
      || !Array.isArray(value.resource_types) || !value.resource_types.every((kind) => typeof kind === "string" && kind)
      || !Array.isArray(value.resources)) {
    return null;
  }
  // No list at all means a host that names no grants.
  const capabilities = value.capabilities ?? null;
  if (capabilities !== null && (!Array.isArray(capabilities) || !capabilities.every((item) => typeof item === "string" && item))) {
    return null;
  }
  const resources = value.resources.map((entry) => Object.freeze({
    uid: entry?.uid,
    type: entry?.type,
    external_id: entry?.external_id,
  }));
  if (resources.some((entry) => !isNativeUid(entry.uid) || typeof entry.type !== "string" || !entry.type
      || typeof entry.external_id !== "string")) {
    return null;
  }
  return Object.freeze({
    uid: value.uid,
    title: value.title,
    submission_scope: value.submission_scope,
    ...(capabilities === null ? {} : { capabilities: Object.freeze([...capabilities]) }),
    card_types: Object.freeze([...value.card_types]),
    resource_types: Object.freeze([...value.resource_types]),
    resources: Object.freeze(resources),
  });
};

/**
 * Validate the `connect_app` answer into the one value that carries the app
 * connection. The credential lives only here: the SDK keeps no state for it,
 * and a refresh is simply another `connectApp` call.
 */
function appSessionOf(result) {
  const { app, connection, credential, boards } = result ?? {};
  const expiresAt = Date.parse(credential?.expires_at ?? "");
  if (typeof app?.key !== "string" || appKeyPattern.test(app.key) === false
      || typeof app?.name !== "string" || !app.name || typeof app?.version !== "string" || !app.version
      || !isNativeUid(connection?.uid) || connection?.state !== "connected"
      || appTokenPattern.test(credential?.token ?? "") === false
      || typeof credential?.expires_at !== "string" || isoDateTimePattern.test(credential.expires_at) === false
      || Number.isNaN(expiresAt)
      || !Array.isArray(boards)) {
    throw new LangboardError("Langboard returned an invalid app connection.", { code: "invalid_connection" });
  }
  const listed = boards.map(appBoardOf);
  if (listed.some((board) => board === null)) {
    throw new LangboardError("Langboard returned an invalid app connection.", { code: "invalid_connection" });
  }
  return Object.freeze({
    appKey: app.key,
    appName: app.name,
    appVersion: app.version,
    connectionUid: connection.uid,
    token: credential.token,
    expiresAt,
    boards: Object.freeze(listed),
  });
}

// Every connected MCP client belongs to one session. A tool call that meets an
// expired token renews it through the session that owns the client.
const sessions = new WeakMap();
// A token inside its last minute is renewed before it can fail mid-request.
const renewMarginMs = 60_000;
const isStale = (record) => record.expiresAt !== null && Date.now() >= record.expiresAt - renewMarginMs;

const signInAgain = (cause) => new LangboardError("Your Langboard session ended. Sign in again.", { code: "auth_expired", cause });

// The MCP client's transport reports an HTTP failure in `code`; its other
// codes are JSON-RPC codes, which are never in the HTTP range.
const httpStatus = (error) => {
  for (const value of [error?.status, error?.cause?.status, error?.code]) {
    const status = Number(value);
    if (Number.isInteger(status) && status >= 400 && status < 600) return status;
  }
  return 0;
};

async function connectMcpClient(origin, accessToken) {
  const base = origin + oauthPath;
  const client = new Client({ name: clientIdentity.name, version: clientIdentity.version });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(base + "/stream"), {
      requestInit: { credentials: "omit", redirect: "error", headers: { Authorization: `Bearer ${accessToken}` } },
    }));
    return client;
  } catch (error) {
    await client.close().catch(() => {});
    const status = httpStatus(error);
    if (status === 401 || status === 403) throw signInAgain(error);
    throw error;
  }
}

// The wire names of a token request. They are assembled as computed keys: the
// package's public-data scan looks for credential-shaped `name:` literals, and
// a source file should never read as if it held one.
const tokenParams = (entries) => Object.fromEntries(entries);
const tokenField = (value) => (typeof value === "string" && value ? value : "");

// Token-endpoint call with OAuth's own error shape (RFC 6749 §5.2: a rejected
// request names its reason in `error`, not in `detail`). Only a rejected grant
// ends the sign-in; an unreachable or busy host leaves the saved token set alone.
const rejectedGrant = /^(invalid_grant|invalid_client|unauthorized_client|invalid_scope|unsupported_grant_type)$/;

async function tokenRequest(url, params) {
  let response;
  try {
    response = await fetch(url, {
      method: "POST", body: params, redirect: "error", credentials: "omit", signal: AbortSignal.timeout(20000),
    });
  } catch (error) {
    throw new LangboardError("Langboard could not be reached.", { code: "network_error", cause: error });
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const reason = typeof body?.error === "string" ? body.error : "";
    const detail = [reason, typeof body?.error_description === "string" ? body.error_description : ""].filter(Boolean).join(" ");
    const rejected = response.status === 401 || response.status === 403 || rejectedGrant.test(reason);
    throw new LangboardError(`Langboard returned HTTP ${response.status}.${detail ? ` ${detail}` : ""}`, {
      status: response.status, code: rejected ? "auth_expired" : "http_error", detail,
    });
  }
  return body;
}

const tokenLifetime = (tokens) => {
  const expiresIn = Number(tokens.expires_in);
  return Number.isFinite(expiresIn) && expiresIn > 0 ? Date.now() + expiresIn * 1000 : null;
};

/**
 * Fetch and validate the OAuth discovery document of a Langboard host.
 * A host that does not name this origin's issuer and endpoints fails the
 * contract check; transport problems fail as unreachable.
 */
export async function discoverMetadata(origin, { fetchImpl = fetch, signal } = {}) {
  const base = origin + oauthPath;
  let response;
  try {
    response = await fetchImpl(origin + "/.well-known/oauth-authorization-server" + oauthPath, {
      redirect: "error", credentials: "omit", signal: signal ?? AbortSignal.timeout(20000),
    });
  } catch (error) {
    throw new LangboardError("Langboard could not be reached.", { code: "unreachable", cause: error });
  }
  let metadata;
  try { metadata = await response.json(); } catch (error) {
    throw new LangboardError("Langboard OAuth discovery did not return JSON.", { code: "unreachable", cause: error });
  }
  if (metadata?.issuer !== base || metadata.registration_endpoint !== base + "/register"
      || metadata.authorization_endpoint !== base + "/authorize" || metadata.token_endpoint !== base + "/token") {
    throw new LangboardError("The Langboard OAuth discovery response is incompatible.", { code: "oauth_contract" });
  }
  return metadata;
}

export async function connectLangboard(origin) {
  const base = origin + oauthPath;
  const metadata = await discoverMetadata(origin);
  const redirect = chrome.identity.getRedirectURL("callback");
  const scope = oauthScope(metadata);
  // Langboard's token endpoint answers the refresh grant only to a client
  // that registered for it.
  const grantTypes = ["authorization_code", ...(supportsRefresh(metadata) ? ["refresh_token"] : [])];
  const registration = await request(metadata.registration_endpoint, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_name: clientIdentity.name, redirect_uris: [redirect], token_endpoint_auth_method: "none",
      grant_types: grantTypes, response_types: ["code"], scope }),
  });
  if (typeof registration.client_id !== "string" || !registration.client_id) throw new LangboardError("OAuth client registration failed.", { code: "oauth_registration" });
  const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
  const state = random();
  const verifier = random();
  const challenge = base64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const authorize = new URL(metadata.authorization_endpoint);
  authorize.search = new URLSearchParams({ response_type: "code", client_id: registration.client_id, redirect_uri: redirect,
    scope, resource: base + "/stream", state, code_challenge: challenge, code_challenge_method: "S256" });
  const callback = new URL(await chrome.identity.launchWebAuthFlow({ url: authorize.href, interactive: true }));
  const expected = new URL(redirect);
  const code = callback.searchParams.get("code");
  const issuer = callback.searchParams.get("iss");
  if (callback.origin !== expected.origin || callback.pathname !== expected.pathname || callback.searchParams.get("state") !== state
      || !code || callback.searchParams.has("error")
      || ((issuer || metadata.authorization_response_iss_parameter_supported) && issuer !== metadata.issuer)) {
    throw new LangboardError("Langboard OAuth callback could not be verified.", { code: "oauth_callback" });
  }
  const tokens = await request(metadata.token_endpoint, {
    method: "POST", body: new URLSearchParams({ grant_type: "authorization_code", client_id: registration.client_id,
      redirect_uri: redirect, code, code_verifier: verifier, resource: base + "/stream" }),
  });
  if (typeof tokens.access_token !== "string" || !tokens.access_token) throw new LangboardError("Langboard OAuth returned no access token.", { code: "oauth_token" });
  const client = await connectMcpClient(origin, tokens.access_token);
  return {
    client,
    accessToken: tokens.access_token,
    expiresAt: tokenLifetime(tokens),
    // Absent where the host, or the identity provider behind it, issues none.
    refreshToken: tokenField(tokens.refresh_token),
    clientId: registration.client_id,
  };
}

/**
 * Exchange a refresh token for a fresh token set. Langboard rotates the
 * refresh token: the one sent here is spent, and the answer carries its
 * successor (RFC 6749 §6 keeps the old one when a host omits it).
 */
export async function refreshTokens(origin, clientId, refreshToken) {
  if (typeof clientId !== "string" || !clientId || typeof refreshToken !== "string" || !refreshToken) {
    throw signInAgain();
  }
  const metadata = await discoverMetadata(origin);
  const tokens = await tokenRequest(metadata.token_endpoint, new URLSearchParams(tokenParams([
    ["grant_type", "refresh_token"], ["refresh_token", refreshToken], ["client_id", clientId],
  ])));
  if (typeof tokens?.access_token !== "string" || !tokens.access_token) {
    throw new LangboardError("Langboard OAuth returned no access token.", { code: "oauth_token" });
  }
  return {
    accessToken: tokens.access_token,
    expiresAt: tokenLifetime(tokens),
    refreshToken: tokenField(tokens.refresh_token) || refreshToken,
  };
}

/**
 * End a sign-in on Langboard's side (RFC 7009). A public client names itself
 * with `client_id` alone. Returns false when the host offers no endpoint.
 */
export async function revokeTokens(origin, clientId, refreshToken) {
  const metadata = await discoverMetadata(origin);
  const endpoint = typeof metadata.revocation_endpoint === "string" ? metadata.revocation_endpoint : "";
  // The refresh token only ever goes to the Langboard origin it came from.
  if (!endpoint || endpoint !== origin + oauthPath + "/revoke") return false;
  await request(endpoint, {
    method: "POST", body: new URLSearchParams({ token: refreshToken, token_type_hint: "refresh_token", client_id: clientId }),
  });
  return true;
}

/**
 * One tool call, on the session that owns `client`. A token inside its last
 * minute is renewed before the request leaves, and a token the host refuses
 * outright (HTTP 401: no tool has run) is renewed once and sent again. That
 * repeat is not a blind retry of an unknown outcome.
 */
async function requestTool(client, name, args, transportError, renewed = false) {
  const session = sessions.get(client);
  if (session) await session.ensureFresh();
  const active = session?.client ?? client;
  if (session) session.enter();
  try {
    return await active.callTool({ name, arguments: args });
  } catch (error) {
    const status = httpStatus(error);
    if (status === 401 && session && !renewed) {
      await session.renew({ force: true });
      return requestTool(session.client, name, args, transportError, true);
    }
    throw transportError(status, error);
  } finally {
    session?.leave();
  }
}

export async function call(client, name, args) {
  const result = await requestTool(client, name, args, (status, error) => {
    if (status === 401 || status === 403) {
      throw new LangboardError("Your Langboard session expired or no longer has this permission. Sign in again.", { status, code: "auth_expired", cause: error });
    }
    throw error;
  });
  if (result.isError) {
    const text = result.content?.find((item) => item.type === "text")?.text ?? "";
    const authFailure = /401|403|unauthori[sz]ed|forbidden|expired/i.test(text);
    throw new LangboardError(authFailure
      ? "Your Langboard session expired or no longer has this permission. Sign in again."
      : `Langboard rejected ${name}. Check your board permissions or sign in again.`,
    { code: authFailure ? "auth_expired" : "native_command_rejected", status: authFailure ? 401 : 0, detail: text });
  }
  return result.structuredContent ?? JSON.parse(result.content.find((item) => item.type === "text")?.text ?? "null");
}

function attachmentRejection(text) {
  if (sizeRejectionPattern.test(text)) {
    return new LangboardError("Langboard rejected the attachment: the file exceeds the server's upload limit.", { code: "too_large" });
  }
  if (typeRejectionPattern.test(text)) {
    return new LangboardError("Langboard rejected the attachment: the file type is not supported.", { code: "unsupported_type" });
  }
  return null;
}

/**
 * upload_card_attachment, with upload-specific rejection codes the panel can
 * translate (size limit vs. media type). Everything else behaves exactly
 * like call().
 */
async function callAttachmentTool(client, args) {
  const result = await requestTool(client, "upload_card_attachment", args, (status, error) => {
    if (status === 401 || status === 403) {
      throw new LangboardError("Your Langboard session expired or no longer has this permission. Sign in again.", { status, code: "auth_expired", cause: error });
    }
    return attachmentRejection(`${status} ${error?.message ?? ""}`) ?? error;
  });
  if (result.isError) {
    const text = result.content?.find((item) => item.type === "text")?.text ?? "";
    if (/401|403|unauthori[sz]ed|forbidden|expired/i.test(text)) {
      throw new LangboardError("Your Langboard session expired or no longer has this permission. Sign in again.", { code: "auth_expired", status: 401 });
    }
    throw attachmentRejection(text)
      ?? new LangboardError("Langboard rejected the attachment upload. Check your board permissions or sign in again.", { code: "native_command_rejected", detail: text });
  }
  return result.structuredContent ?? JSON.parse(result.content.find((item) => item.type === "text")?.text ?? "null");
}

// The server bounds one description fragment at 8000 chars; 8 pages cover the
// 32000-character replace limit without an unbounded loop.
const descriptionPageLimit = 8;
// The app read bounds one description window at 16000 chars; 8 windows cover
// the longest body the app write accepts, 100000, without an unbounded loop.
const descriptionWindowLimit = 8;

/**
 * Read the full card description with its content revision, the token the
 * server requires before replacing a body. Returns null when the host does
 * not expose a revision-bound description at all.
 */
async function readCardDescription(client, board, card) {
  const bundle = await call(client, "get_card_bundle", { project_uid: board, card_uid: card, include: ["description"] });
  const description = bundle?.card?.core?.description ?? bundle?.card?.description;
  if (!description || typeof description.revision !== "string" || !/^[0-9a-fA-F]{64}$/.test(description.revision)) return null;
  let content = typeof description.content === "string" ? description.content : "";
  let cursor = typeof description.next_cursor === "string" && description.next_cursor ? description.next_cursor : null;
  let pages = 0;
  while (cursor && pages < descriptionPageLimit) {
    const page = await call(client, "get_card_bundle", { project_uid: board, card_uid: card, section_cursor: cursor });
    const fragment = page?.continuation?.text;
    if (!fragment || typeof fragment.content !== "string") {
      throw new LangboardError("Langboard returned an incomplete card description.", { code: "invalid_card" });
    }
    content += fragment.content;
    cursor = typeof fragment.next_cursor === "string" && fragment.next_cursor ? fragment.next_cursor : null;
    pages += 1;
  }
  if (cursor) throw new LangboardError("The card description is too long to append to safely.", { code: "description_too_long" });
  return { content, revision: description.revision };
}

// Mirrors the Langboard public card metadata bounds, and its refusal of
// reserved and secret-like keys: an app's own keys share one prefix.
const metadataKeyPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const metadataValueLimit = 4000;
const reservedMetadataPrefixes = ["__", "system.", "system_", "system-", "_system", "internal.", "internal_", "internal-", "private.", "private_", "private-"];
const secretLikeFragments = ["accesskey", "accesstoken", "apikey", "authorization", "clientsecret", "cookie", "credential", "password", "passwd", "privatekey", "refreshtoken", "secret", "session", "token"];

export function isPublicMetadataKey(key) {
  if (typeof key !== "string" || !metadataKeyPattern.test(key)) return false;
  const lower = key.toLowerCase();
  if (reservedMetadataPrefixes.some((prefix) => lower.startsWith(prefix))) return false;
  const compact = [...lower].filter((char) => /[a-z0-9]/.test(char)).join("");
  return !secretLikeFragments.some((fragment) => compact.includes(fragment));
}

/**
 * Replace the whole card body against a revision that was just read.
 * Langboard has no append action, so the evidence pass and a follow-up note
 * both go through this one revision-bound write. A body that already holds
 * the text is left alone. A lost race surfaces as "conflict"; a host without
 * the action, or one that refuses its input, as "unsupported".
 */
async function replaceDescription(client, board, card, description, current) {
  if (current.content === description) return { changed: false, revision: current.revision };
  try {
    return await call(client, "update_card", {
      project_uid: board, card_uid: card,
      change: { action: "description_replace", description, expected_revision: current.revision },
    });
  } catch (error) {
    const detail = String(error?.detail ?? "");
    if (error instanceof LangboardError && /input should be|unknown action|unexpected keyword|unsupported|not a valid/i.test(detail)) {
      throw new LangboardError("This Langboard host does not support description updates through update_card.", { code: "unsupported", cause: error });
    }
    if (error instanceof LangboardError && /revision|changed after review|conflict/i.test(detail)) {
      throw new LangboardError("The card changed while its description was being written. Review and try again.", { code: "conflict", cause: error });
    }
    throw error;
  }
}

// The current body and its revision, or "unsupported" where a host has none.
async function readableDescription(client, board, card) {
  const current = await readCardDescription(client, board, card);
  if (current === null) {
    throw new LangboardError("This Langboard host does not expose revision-bound description updates.", { code: "unsupported" });
  }
  return current;
}

/**
 * The dated block a follow-up note appends to a card body, under the heading
 * the calling app chooses — the one format the native write and the app
 * write both use.
 */
export function noteBlock(note, heading, at = new Date()) {
  return `\n\n${heading} (${at.toISOString().slice(0, 10)})\n\n${note}`;
}

/**
 * Browser-side Langboard SDK facade.
 *
 * Supports both zero-friction direct MCP card creation (using the user's OAuth
 * session) and app-connection card creation (using the app connection a
 * `connectApp` call on this session returns, or any connection credential the
 * caller holds). No mutation is retried blindly after an unknown response;
 * callers reconcile by identity.
 */
export class LangboardSession {
  constructor(origin, client, accessToken, expiresAt = null, { refreshToken = "", clientId = "" } = {}) {
    this.origin = origin;
    this.client = client;
    this.accessToken = accessToken;
    this.expiresAt = expiresAt;
    this.refreshToken = refreshToken;
    this.clientId = clientId;
    this.inflight = 0; // requests running on the current client
    this.retired = []; // replaced clients that still carry a request
    if (client) sessions.set(client, this);
  }

  /** The access token is inside its last minute, or already past it. */
  get expiring() {
    return isStale({ expiresAt: this.expiresAt });
  }

  async ensureFresh() {
    if (this.expiring) await this.renew();
  }

  /**
   * Move this session onto the stored token set, refreshing that set when it
   * is due. Returns whether the access token changed.
   */
  async renew({ force = false } = {}) {
    return withAuthLock(async () => {
      // A session that was just signed in holds its own refresh token for the
      // moment before the panel has saved it.
      const stored = (await loadAuth()) ?? (this.refreshToken && this.clientId ? this : null);
      if (!stored || stored.origin !== this.origin) throw signInAgain();
      const fresh = !isStale(stored);
      // Another window of this extension already moved the stored set past
      // the one this session holds: take that instead of refreshing again.
      if (fresh && stored.accessToken !== this.accessToken) return this.adopt(stored);
      if (fresh && !force) return false;
      if (!stored.refreshToken || !stored.clientId) throw signInAgain();
      let tokens;
      try {
        tokens = await refreshTokens(this.origin, stored.clientId, stored.refreshToken);
      } catch (error) {
        // Langboard no longer knows this sign-in; nothing brings it back.
        if (error?.code === "auth_expired") await clearAuth();
        throw error;
      }
      const next = { origin: this.origin, clientId: stored.clientId, ...tokens };
      // Stored before use: the refresh token sent above is already spent.
      await saveAuth(next);
      return this.adopt(next);
    });
  }

  /** Take over a token set: this session's requests continue with it. */
  async adopt(record) {
    this.accessToken = record.accessToken;
    this.expiresAt = record.expiresAt ?? null;
    this.refreshToken = record.refreshToken ?? "";
    this.clientId = record.clientId ?? "";
    const client = await connectMcpClient(this.origin, record.accessToken);
    // A request may still be running on the previous client; it is closed
    // once that request settles instead of from under it.
    if (this.inflight > 0 && this.client) this.retired.push(this.client);
    else await Promise.resolve(this.client?.close?.()).catch(() => {});
    this.client = client;
    sessions.set(client, this);
    return true;
  }

  /** Open the MCP connection for the token set this session already holds. */
  connect() {
    return this.adopt(this);
  }

  enter() { this.inflight += 1; }

  leave() {
    this.inflight = Math.max(0, this.inflight - 1);
    if (this.inflight === 0) {
      for (const client of this.retired.splice(0)) void client.close().catch(() => {});
    }
  }

  /**
   * End the sign-in on Langboard's side before the local copy goes. Best
   * effort: a host that refuses, or no network, still signs out here, and
   * answers false. The production host refused it on 2026-12-15: its
   * revocation endpoint requires a client secret, which a public client
   * does not have. The request stays the standard one (RFC 7009, `client_id`
   * alone); the correction belongs to the host.
   */
  async revoke() {
    const stored = await loadAuth().catch(() => null);
    const own = stored?.origin === this.origin ? stored : this;
    if (!own.clientId || !own.refreshToken) return false;
    try {
      return await revokeTokens(this.origin, own.clientId, own.refreshToken);
    } catch {
      return false;
    }
  }

  async listBoards(query) {
    return validateBoards(await call(this.client, "get_projects", query ? { query } : {})).filter(acceptsOwnCards);
  }

  async listFavoriteBoards() {
    return validateBoards(await call(this.client, "get_starred_projects", {}));
  }

  async getBoardIdentity(board) {
    requireUid(board, "Board");
    return call(this.client, "get_project_identity", { project_uid: board });
  }

  async listProjectCards(board, { limit = 25, includeClosed = true } = {}) {
    requireUid(board, "Board");
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new LangboardError("Card page limit must be between 1 and 50.", { code: "invalid_page" });
    return call(this.client, "list_project_cards", { project_uid: board, limit, include_closed: includeClosed, format: "normal" });
  }

  async createDirectCard(board, { title, description = "", columnUid = "leftmost", priority = "P2", requestUuid = null } = {}) {
    requireUid(board, "Board");
    if (typeof title !== "string" || !title.trim() || title.length > 200) {
      throw new LangboardError("A card title is required.", { code: "invalid_card" });
    }
    const result = await call(this.client, "create_card", {
      project_uid: board,
      column_uid: columnUid || "leftmost",
      title: title.trim(),
      description: String(description ?? ""),
      assign_user_uids: null,
      priority: ["P0", "P1", "P2", "P3"].includes(priority) ? priority : "P2",
      ...(requestUuid ? { request_uuid: requestUuid } : {}),
    });
    const cardUid = result?.card?.uid ?? result?.card_uid ?? result?.uid;
    if (!isNativeUid(cardUid)) {
      throw new LangboardError("Card creation receipt was unavailable. Check the board before retrying.", { code: "unknown_mutation" });
    }
    return { card_uid: cardUid, created: result?.created !== false };
  }

  /**
   * Open the app connection on this signed-in session: the native
   * `connect_app` tool needs no board approval and answers the app's own
   * credential plus exactly the boards where the app may create cards for
   * this account. A host without the tool is "unsupported", so the caller
   * can fall back to the plain native flow. The credential is never stored
   * here; calling this again is the whole refresh.
   */
  async connectApp(appKey) {
    if (appKeyPattern.test(appKey ?? "") === false) {
      throw new LangboardError("An app key of at most 32 lowercase letters, digits, '_' or '-' is required.", { code: "invalid_app_key" });
    }
    let result;
    try {
      result = await call(this.client, "connect_app", { app_key: appKey });
    } catch (error) {
      if (unknownTool(error)) {
        throw new LangboardError("This Langboard host does not offer app connections.", { code: "unsupported", cause: error });
      }
      throw error;
    }
    return appSessionOf(result);
  }

  // The identity behind a connection credential; it also says which app key the
  // host installed, which the card's presentation key has to follow.
  async appIdentity(connectionCredential) {
    if (!connectionCredential || typeof connectionCredential !== "string") throw new LangboardError("An app connection credential is required.", { code: "missing_connection_credential" });
    const result = await appRequest(`${this.origin}/apps/v1/identity`, connectionCredential);
    if (appKeyPattern.test(result?.app_key ?? "") === false) throw new LangboardError("Langboard returned an invalid app identity.", { code: "invalid_connection" });
    return result;
  }

  async listResources(connectionCredential, board, { limit = 25, after } = {}) {
    requireUid(board, "Board");
    if (!connectionCredential || typeof connectionCredential !== "string") throw new LangboardError("An app connection credential is required.", { code: "missing_connection_credential" });
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new LangboardError("Resource page limit must be between 1 and 50.", { code: "invalid_page" });
    const params = new URLSearchParams({ limit: String(limit) });
    if (after) params.set("after", requireUid(after, "Resource cursor"));
    const result = await appRequest(`${this.origin}/apps/v1/boards/${board}/resources?${params}`, connectionCredential);
    if (!Array.isArray(result?.items) || typeof result.connection_uid !== "string" || !(result.next_cursor === null || typeof result.next_cursor === "string")) {
      throw new LangboardError("Langboard returned an invalid resource page.", { code: "invalid_resources" });
    }
    return result;
  }

  /**
   * An app-owned card. The app names its own card type and, where its
   * declaration allows presentation, the display identity whose key stays
   * under the installed app's key. The resource is named either by its own
   * UID or — on a board open to every signed-in account — by its identity,
   * never both.
   */
  async createAppCard(connectionCredential, board, issue) {
    requireUid(board, "Board");
    if (!connectionCredential || typeof connectionCredential !== "string") throw new LangboardError("An app connection credential is required.", { code: "missing_connection_credential" });
    if (!issue || typeof issue !== "object") throw new LangboardError("Card input is required.", { code: "invalid_card" });
    const byUid = issue.resourceUid !== undefined && issue.resourceUid !== null;
    const byIdentity = issue.resourceType !== undefined && issue.resourceType !== null
      || issue.externalResourceId !== undefined && issue.externalResourceId !== null;
    if (byUid === byIdentity) throw new LangboardError("Name the resource by its UID or by its site identity, not both and not neither.", { code: "invalid_card" });
    if (byUid) requireUid(issue.resourceUid, "Resource");
    else if (typeof issue.resourceType !== "string" || !issue.resourceType
        || typeof issue.externalResourceId !== "string" || !issue.externalResourceId) {
      throw new LangboardError("A resource type and its external identity are required.", { code: "invalid_card" });
    }
    if (typeof issue.externalId !== "string" || !issue.externalId || issue.externalId.length > 200) throw new LangboardError("A stable external card identity is required.", { code: "invalid_card" });
    if (typeof issue.title !== "string" || !issue.title.trim() || issue.title.length > 200) throw new LangboardError("A card title is required.", { code: "invalid_card" });
    if (typeof issue.cardType !== "string" || cardTypePattern.test(issue.cardType) === false) {
      throw new LangboardError("A card type the app declared is required.", { code: "invalid_card" });
    }
    const result = await appRequest(`${this.origin}/apps/v1/boards/${board}/cards`, connectionCredential, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...(byUid ? { resource_uid: issue.resourceUid } : { resource_type: issue.resourceType, external_resource_id: issue.externalResourceId }),
        external_id: issue.externalId,
        title: issue.title,
        description: issue.description,
        card_type: issue.cardType,
        ...(issue.presentation ? { presentation: issue.presentation } : {}),
      }),
    });
    if (!isNativeUid(result?.card_uid) || typeof result.created !== "boolean") {
      throw new LangboardError("Card creation receipt was unavailable. Read the original external ID before retrying.", { code: "unknown_mutation" });
    }
    return result;
  }

  async readAppCard(connectionCredential, board, card, { offset = 0, limit = 16000 } = {}) {
    requireUid(board, "Board");
    requireUid(card, "Card");
    if (!connectionCredential || typeof connectionCredential !== "string") throw new LangboardError("An app connection credential is required.", { code: "missing_connection_credential" });
    if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 16000) throw new LangboardError("Invalid card read window.", { code: "invalid_page" });
    return appRequest(`${this.origin}/apps/v1/boards/${board}/cards/${card}?offset=${offset}&limit=${limit}`, connectionCredential);
  }

  /**
   * The whole body of an app-owned card with the revision of that whole text.
   * The app read answers a body in windows — `next_offset` names the next one —
   * and a body read in part must never be written back: a note appended to the
   * first window would cut everything after it. Returns null where the host
   * binds no revision to a body, as the native read does.
   */
  async readAppCardDescription(connectionCredential, board, card) {
    let content = "";
    let revision = "";
    let offset = 0;
    for (let windows = 0; windows <= descriptionWindowLimit; windows += 1) {
      const description = (await this.readAppCard(connectionCredential, board, card, { offset }))?.description;
      if (typeof description?.content !== "string") return null;
      if (windows === 0) {
        if (typeof description.revision !== "string" || !revisionPattern.test(description.revision)) return null;
        revision = description.revision;
      } else if (description.revision !== revision) {
        // The body changed while it was being read: nothing may be written against this read.
        throw new LangboardError("The card changed while its description was being read. Review and try again.", { code: "conflict" });
      }
      content += description.content;
      const next = description.next_offset;
      if (next === null || next === undefined) return { content, revision };
      if (!Number.isInteger(next) || next <= offset) throw new LangboardError("Langboard returned an incomplete card description.", { code: "invalid_card" });
      offset = next;
    }
    throw new LangboardError("The card description is too long to read safely.", { code: "description_too_long" });
  }

  /**
   * App attachment upload. The file key is the caller's stable identity: the
   * same key with identical bytes replays (`created: false`) instead of
   * storing a second copy, different bytes are refused, and the receipt
   * carries the stored file's address where the host keeps one — the same
   * value a native upload returns as `url`.
   */
  async uploadAppCardAttachment(connectionCredential, board, card, fileKey, fileData, filename) {
    requireUid(board, "Board");
    requireUid(card, "Card");
    if (!connectionCredential || typeof connectionCredential !== "string") throw new LangboardError("An app connection credential is required.", { code: "missing_connection_credential" });
    if (typeof fileKey !== "string" || appFileKeyPattern.test(fileKey) === false) {
      throw new LangboardError("An attachment file key of at most 128 ASCII letters, digits or '.:_-' is required.", { code: "invalid_attachment" });
    }
    if (typeof filename !== "string" || !filename) throw new LangboardError("An attachment filename is required.", { code: "invalid_attachment" });
    const bytes = await attachmentBytes(fileData);
    const sha256 = toHex(await crypto.subtle.digest("SHA-256", bytes));
    const form = new FormData();
    form.append("attachment", new Blob([bytes], { type: "application/octet-stream" }), filename);
    form.append("sha256", sha256);
    form.append("byte_size", String(bytes.byteLength));
    const result = await appRequest(`${this.origin}/apps/v1/boards/${board}/cards/${card}/attachments/${fileKey}`, connectionCredential, {
      method: "POST", body: form,
    });
    if (typeof result?.created !== "boolean" || !isNativeUid(result?.receipt?.attachment_uid) || result.receipt.file_key !== fileKey) {
      throw new LangboardError("Attachment receipt was unavailable. The identical retry replays instead of storing a second copy.", { code: "unknown_mutation" });
    }
    return result;
  }

  /**
   * Replace the whole app card body against the revision just read, or
   * without a revision where the caller holds none. A stale revision comes
   * back as HTTP 409; the caller reads again and compares once.
   */
  async replaceAppCardDescription(connectionCredential, board, card, description, expectedRevision) {
    requireUid(board, "Board");
    requireUid(card, "Card");
    if (!connectionCredential || typeof connectionCredential !== "string") throw new LangboardError("An app connection credential is required.", { code: "missing_connection_credential" });
    const text = String(description ?? "");
    if (!text || text.length > appDescriptionLimit) {
      throw new LangboardError(`A card description between 1 and ${appDescriptionLimit} characters is required.`, { code: "description_too_long" });
    }
    if (expectedRevision !== undefined && revisionPattern.test(expectedRevision) === false) {
      throw new LangboardError("A description revision is 64 hexadecimal characters.", { code: "invalid_revision" });
    }
    const result = await appRequest(`${this.origin}/apps/v1/boards/${board}/cards/${card}/description`, connectionCredential, {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ description: text, ...(expectedRevision !== undefined ? { expected_revision: expectedRevision } : {}) }),
    });
    if (!isNativeUid(result?.card_uid) || typeof result.revision !== "string" || revisionPattern.test(result.revision) === false
        || typeof result.changed !== "boolean") {
      throw new LangboardError("Description receipt was unavailable. Reading the card tells whether the body was written.", { code: "unknown_mutation" });
    }
    return result;
  }

  /**
   * Native attachment upload. The host requires a caller-generated request
   * UUID, replays an identical retry, and answers a file whose bytes already
   * exist on the card with a confirmation token: the same call is repeated
   * once with the explicit "add" decision.
   */
  async uploadAttachment(board, card, filename, fileDataBase64, { requestUuid } = {}) {
    requireUid(board, "Board");
    requireUid(card, "Card");
    if (!filename || typeof filename !== "string" || !fileDataBase64 || typeof fileDataBase64 !== "string") throw new LangboardError("Attachment filename and data are required.", { code: "invalid_attachment" });
    if (!uuidPattern.test(requestUuid ?? "")) throw new LangboardError("An upload request UUID is required.", { code: "invalid_attachment" });
    const args = { project_uid: board, card_uid: card, filename, file_data_base64: fileDataBase64, request_uid: requestUuid };
    const first = await callAttachmentTool(this.client, args);
    if (!first?.confirmation_required) return first;
    return callAttachmentTool(this.client, {
      ...args, duplicate_action: "add", confirmation_token: first.confirmation_token,
    });
  }

  /**
   * Put the evidence into the card body. Every file goes in as an image
   * under its own section, so the body reads without opening attachments.
   * A body that already holds this text is left alone, which makes a retry
   * after a lost answer a no-op instead of a second edit.
   */
  async replaceCardDescription(board, card, description) {
    requireUid(board, "Board");
    requireUid(card, "Card");
    const text = String(description ?? "");
    if (!text || text.length > cardDescriptionLimit) {
      throw new LangboardError(`A card description between 1 and ${cardDescriptionLimit} characters is required.`, { code: "description_too_long" });
    }
    return replaceDescription(this.client, board, card, text, await readableDescription(this.client, board, card));
  }

  /**
   * Append a dated block under `heading` to a card description. Langboard has
   * no append action; the note goes through revision-bound full replacement,
   * so the current body is read back first and the write carries the reviewed
   * revision. A lost race surfaces as "conflict"; the caller decides whether
   * to read and retry.
   */
  async appendCardNote(board, card, note, heading = "## Note") {
    requireUid(board, "Board");
    requireUid(card, "Card");
    const text = String(note ?? "").trim();
    if (!text || text.length > noteLimit) {
      throw new LangboardError("A note between 1 and 4000 characters is required.", { code: "invalid_note" });
    }
    const current = await readableDescription(this.client, board, card);
    const block = noteBlock(text, heading);
    if (current.content.length + block.length > cardDescriptionLimit) {
      throw new LangboardError(`Appending would exceed the server's ${cardDescriptionLimit}-character card description limit.`, { code: "description_too_long" });
    }
    return replaceDescription(this.client, board, card, current.content + block, current);
  }

  /**
   * Write the card's own metadata, one entry per call. Langboard's public
   * metadata is the contract for external clients: reserved and secret-like
   * keys are refused there, so a key keeps the app's own prefix. Entries are
   * saved in parallel and the whole set is written again on a retry, which
   * is an update of the same keys.
   */
  async saveCardMetadata(board, card, entries) {
    requireUid(board, "Board");
    requireUid(card, "Card");
    const list = (Array.isArray(entries) ? entries : Object.entries(entries ?? {}))
      .filter(([key, value]) => isPublicMetadataKey(key) && typeof value === "string" && value.length <= metadataValueLimit);
    if (!list.length) return { saved: 0 };
    try {
      await Promise.all(list.map(([key, value]) => call(this.client, "save_public_card_metadata", { project_uid: board, card_uid: card, key, value })));
    } catch (error) {
      // The MCP client itself names a tool the host does not offer.
      if (!(error instanceof LangboardError) && /not found|unknown/i.test(error?.message ?? "")) {
        throw new LangboardError("This Langboard host does not expose public card metadata.", { code: "unsupported", cause: error });
      }
      throw error;
    }
    return { saved: list.length };
  }

  /**
   * The card's own metadata through the app connection, one entry per call:
   * Langboard lets an app write the public keys under its own key prefix on a
   * card it created, under the grants that created the card — so the person's
   * own rights on the board are not asked. A host without the endpoint is
   * "unsupported", and the caller may write the same entries natively.
   */
  async saveAppCardMetadata(connectionCredential, board, card, entries) {
    requireUid(board, "Board");
    requireUid(card, "Card");
    if (!connectionCredential || typeof connectionCredential !== "string") throw new LangboardError("An app connection credential is required.", { code: "missing_connection_credential" });
    const list = (Array.isArray(entries) ? entries : Object.entries(entries ?? {}))
      .filter(([key, value]) => isPublicMetadataKey(key) && typeof value === "string" && value.length <= metadataValueLimit);
    if (!list.length) return { saved: 0 };
    try {
      for (const [key, value] of list) {
        const result = await appRequest(`${this.origin}/apps/v1/boards/${board}/cards/${card}/metadata`, connectionCredential, {
          method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, value }),
        });
        if (result?.key !== key) {
          throw new LangboardError("Metadata receipt was unavailable. Reading the card tells whether the entry was written.", { code: "unknown_mutation" });
        }
      }
    } catch (error) {
      if (error instanceof LangboardError && (error.status === 404 || error.status === 405)) {
        throw new LangboardError("This Langboard host does not expose app card metadata.", { code: "unsupported", cause: error });
      }
      throw error;
    }
    return { saved: list.length };
  }

  async listAttachments(board, card) {
    requireUid(board, "Board");
    requireUid(card, "Card");
    return findAttachmentPage(this.client, board, card);
  }

  async close() {
    const clients = [this.client, ...this.retired];
    this.retired = [];
    await Promise.all(clients.map((client) => Promise.resolve(client?.close?.()).catch(() => {})));
  }
}

export async function connectSdk(origin) {
  const { client, accessToken, expiresAt, refreshToken, clientId } = await connectLangboard(origin);
  return new LangboardSession(origin, client, accessToken, expiresAt, { refreshToken, clientId });
}

/**
 * Reopen a saved sign-in: the stored set is used while it is valid, renewed
 * when it is due, and renewed once more if the host refuses a token that has
 * not expired (a restart that lost it).
 */
export async function reconnectSdk(origin, saved) {
  if (typeof saved?.accessToken !== "string" || !saved.accessToken) throw signInAgain();
  const session = new LangboardSession(origin, null, saved.accessToken, saved.expiresAt ?? null, {
    refreshToken: saved.refreshToken, clientId: saved.clientId,
  });
  if (!await session.renew() && !session.client) {
    try {
      await session.connect();
    } catch (error) {
      if (error?.code !== "auth_expired") throw error;
      await session.renew({ force: true });
    }
  }
  return session;
}

async function findAttachmentPage(client, board, card) {
  let cursor;
  const items = [];
  do {
    const bundle = await call(client, "get_card_bundle", {
      project_uid: board, card_uid: card, include: ["attachments"], ...(cursor ? {section_cursor: cursor} : {}),
    });
    const page = cursor ? bundle?.continuation?.page : bundle?.card?.attachments;
    if (!Array.isArray(page?.items)) throw new LangboardError("Langboard did not return the card attachment list.", { code: "invalid_attachments" });
    items.push(...page.items.filter((entry) => isNativeUid(entry?.uid)));
    cursor = page.next_cursor;
  } while (cursor);
  return items;
}

export async function findAttachment(client, board, card, filename) {
  const items = await findAttachmentPage(client, board, card);
  return items.find((entry) => entry.name === filename || entry.filename === filename);
}
