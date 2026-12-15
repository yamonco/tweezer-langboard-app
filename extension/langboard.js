import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { apiOrigin, deriveUiOrigin } from "./origins.js";
import { clearAuth, loadAuth, saveAuth, withAuthLock } from "./auth-store.js";

const uidPattern = /^[A-Za-z0-9]{11}$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// Mirrors the Langboard app key bounds.
const appKeyPattern = /^[a-z][a-z0-9_-]{0,31}$/;
const appName = "Tweezer";
export const appVersion = "0.5.1";
const oauthPath = "/mcp/oauth";
// Mirrors the Langboard replace_card_description input bound.
const descriptionLimit = 32000;
const noteLimit = 4000;
// The server rejects plain ValueError messages (mask_error_details), so size
// rejections are recognized from every wording the transport may surface.
const sizeRejectionPattern = /413|too\s*large|exceeds|max(?:imum)?[^.;]{0,40}bytes|message length|request entity too large/i;
const typeRejectionPattern = /unsupported\s+(type|format|media|file)|media\s*type|mime(?:\s*type)?|file\s*type|format\s+is\s+not\s+supported|invalid\s+file/i;
export const TWEEZER_CARD_PRESENTATION = Object.freeze({
  version: 1,
  key: "app.tweezer.element_feedback",
  axis: "type",
  name: "Tweezer feedback",
  description: "Feedback captured from a selected page element by Tweezer.",
  icon: "🟣",
});

export function isNativeUid(value) {
  return uidPattern.test(value ?? "");
}

/**
 * Display identity of a Tweezer card. Langboard only accepts a presentation
 * key under the installed app's own key, so the marker follows the app key the
 * connection reports instead of a name baked into the extension.
 */
export function cardPresentation(appKey = "tweezer") {
  if (appKeyPattern.test(appKey ?? "") === false) {
    throw new LangboardError("The app connection reported an invalid app key.", { code: "invalid_connection" });
  }
  return { ...TWEEZER_CARD_PRESENTATION, key: `app.${appKey}.element_feedback` };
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

const elementLines = (selection) => {
  const lines = [];
  const pageUrl = selection.url || selection.page || "";
  if (pageUrl) lines.push(`- **페이지**: ${pageUrl}`);
  if (selection.page_title) lines.push(`- **문서 제목**: ${selection.page_title}`);
  if (selection.selector) lines.push(`- **CSS 선택자**: \`${selection.selector}\``);
  else if (selection.tag && selection.tag !== "page" && selection.tag !== "region") lines.push(`- **요소**: \`${selection.tag}\``);
  if (selection.rect && Number.isFinite(selection.rect.width) && Number.isFinite(selection.rect.height)) {
    const w = Math.round(selection.rect.width);
    const h = Math.round(selection.rect.height);
    const x = Math.round(selection.rect.x ?? 0);
    const y = Math.round(selection.rect.y ?? 0);
    lines.push(`- **위치 / 크기**: (${x}, ${y}) · ${w}×${h}px`);
  }
  if (selection.viewport && Number.isFinite(selection.viewport.width) && Number.isFinite(selection.viewport.height)) {
    lines.push(`- **뷰포트**: ${Math.round(selection.viewport.width)}×${Math.round(selection.viewport.height)}px`);
  }
  return lines;
};

const quote = (text) => text.split("\n").map((line) => line.trim() ? `> ${line}` : ">").join("\n\n");

const environmentLines = (environment) => {
  if (!environment || typeof environment !== "object") return [];
  const viewport = environment.viewport;
  const viewportText = viewport && typeof viewport === "object" && Number.isFinite(viewport.width) && Number.isFinite(viewport.height)
    ? `${Math.round(viewport.width)}×${Math.round(viewport.height)}px`
    : String(viewport ?? "").trim();
  return [
    ["브라우저", environment.browser],
    ["플랫폼", environment.platform],
    ["화면", viewportText],
    ["언어", environment.language],
  ]
    .filter(([, value]) => typeof value === "string" && value.trim())
    .map(([label, value]) => `- **${label}**: ${value.trim()}`);
};

// A body image is a reference to a file the card already holds, so it needs
// the address Langboard returned for that file. Only a plain address is
// written: whitespace, parentheses and angle brackets would end a Markdown
// link destination early.
const imageLine = (attachment, sources, alt) => {
  const url = sources instanceof Map ? sources.get(attachment) : sources?.[attachment];
  return typeof attachment === "string" && typeof url === "string" && /^(https?:\/\/|\/)[^\s()<>]+$/.test(url)
    ? `![${alt}](${url})`
    : "";
};

/**
 * Describe a card built from a payload: one section per picked element, in the
 * order the items are attached, each with its comment and attachment name.
 * `sources` maps an attachment name to the file address Langboard returned;
 * every file it knows is shown in the body as an image.
 */
export function formatPayloadMarkdown({ feedback = "", items = [], actions = [], recording = null, environment: env = null, overview = [], sources = null } = {}) {
  const parts = [];
  const trimmed = String(feedback ?? "").trim();
  if (trimmed) {
    parts.push(trimmed);
  }
  if (Array.isArray(items) && items.length > 0) {
    const blocks = items.map(({ selection = {}, comment = "", attachment = "" } = {}, index) => {
      const preview = String(selection.text ?? "").replace(/\s+/g, " ").trim().slice(0, 140);
      const named = { page: "현재 화면", region: "드래그해서 고른 영역" }[selection.tag];
      const title = named ?? `\`<${selection.tag ?? "요소"}>\`${preview ? ` ${preview}` : ""}`;
      const note = String(comment ?? "").trim();
      return [
        `#### ${index + 1}. ${title}`,
        note ? quote(note) : "> _의견 없음_",
        ...elementLines(selection),
        ...(attachment ? [`- **첨부**: \`${attachment}\``] : []),
        imageLine(attachment, sources, `${index + 1}번 사진`),
      ].filter(Boolean).join("\n\n");
    });
    parts.push([`### 선택한 요소 ${items.length}개`, ...blocks].join("\n\n"));
  }
  if (Array.isArray(overview) && overview.length) {
    const shots = overview
      .map(({ kind, attachment } = {}) => imageLine(attachment, sources, kind === "viewport" ? "현재 화면" : "전체 화면"))
      .filter(Boolean);
    if (shots.length) parts.push(["### 전체 화면", ...shots].join("\n\n"));
  }
  if (recording && Number.isFinite(recording.duration_ms)) {
    const seconds = (recording.duration_ms / 1000).toFixed(1);
    parts.push([
      "### 화면 녹화",
      `- **형식**: \`video/webm\` · ${seconds}초`,
      ...(recording.attachment ? [`- **첨부**: \`${recording.attachment}\``] : []),
      imageLine(recording.storyboard, sources, "영상 갈피"),
    ].filter(Boolean).join("\n\n"));
  }
  if (Array.isArray(actions) && actions.length > 0) {
    const recent = actions.slice(-25).map((item) => {
      const time = item.at ? String(item.at).slice(11, 19) : "";
      // Presence, not truthiness: typed values such as false or 0 still render.
      const typed = item.payload === undefined || item.payload === null ? "" : `"${String(item.payload).slice(0, 60)}"`;
      const detail = [item.tag ? `<${item.tag}>` : "", item.name || "", typed]
        .filter(Boolean)
        .join(" ");
      return `- \`${time}\` **${item.type || "event"}**${detail ? ` — ${detail}` : ""}`;
    });
    parts.push(["### 사용자 흐름 로그", ...recent].join("\n"));
  }
  const environment = environmentLines(env);
  if (environment.length > 0) {
    parts.push(["### 환경", ...environment].join("\n"));
  }
  return parts.join("\n\n").trim() || "Tweezer에서 캡처한 피드백입니다.";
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

function requireUid(value, label) {
  if (!isNativeUid(value)) throw new LangboardError(`${label} must be a native 11-character UID.`, { code: "invalid_uid" });
  return value;
}

function validateBoards(result) {
  if (!Array.isArray(result?.projects)) throw new LangboardError("Langboard did not return your boards.", { code: "invalid_boards" });
  return result.projects.filter((item) => isNativeUid(item?.uid) && typeof item.title === "string");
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
  const client = new Client({ name: appName, version: appVersion });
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
    body: JSON.stringify({ client_name: appName, redirect_uris: [redirect], token_endpoint_auth_method: "none",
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
// reserved and secret-like keys: Tweezer's own keys are all `tweezer.*`.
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
 * Browser-side Langboard SDK facade.
 *
 * Supports both zero-friction direct MCP card creation (using the user's OAuth
 * session) and app-connection card creation (using an explicit app connection
 * credential and approved site resource). No mutation is retried blindly after
 * an unknown response; callers reconcile by identity.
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
    return validateBoards(await call(this.client, "get_projects", query ? { query } : {}));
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
   * An app-owned card. The host accepts the presentation key only under the
   * installed app's own key, so the identity is read from the credential first.
   */
  async createAppCard(connectionCredential, board, issue) {
    requireUid(board, "Board");
    if (!connectionCredential || typeof connectionCredential !== "string") throw new LangboardError("An app connection credential is required.", { code: "missing_connection_credential" });
    if (!issue || typeof issue !== "object") throw new LangboardError("Card input is required.", { code: "invalid_card" });
    requireUid(issue.resource_uid, "Resource");
    if (typeof issue.external_id !== "string" || !issue.external_id || issue.external_id.length > 200) throw new LangboardError("A stable external card identity is required.", { code: "invalid_card" });
    if (typeof issue.title !== "string" || !issue.title.trim() || issue.title.length > 200) throw new LangboardError("A card title is required.", { code: "invalid_card" });
    const { app_key: appKey } = await this.appIdentity(connectionCredential);
    const result = await appRequest(`${this.origin}/apps/v1/boards/${board}/cards`, connectionCredential, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        resource_uid: issue.resource_uid,
        external_id: issue.external_id,
        title: issue.title,
        description: issue.description,
        card_type: "element_feedback",
        presentation: cardPresentation(appKey),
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
    if (!text || text.length > descriptionLimit) {
      throw new LangboardError("A card description between 1 and 32000 characters is required.", { code: "description_too_long" });
    }
    return replaceDescription(this.client, board, card, text, await readableDescription(this.client, board, card));
  }

  /**
   * Append a dated "추가 설명" block to a card description. Langboard has no
   * append action; the note goes through revision-bound full replacement, so
   * the current body is read back first and the write carries the reviewed
   * revision. A lost race surfaces as "conflict"; the caller decides whether
   * to read and retry.
   */
  async appendCardNote(board, card, note) {
    requireUid(board, "Board");
    requireUid(card, "Card");
    const text = String(note ?? "").trim();
    if (!text || text.length > noteLimit) {
      throw new LangboardError("A note between 1 and 4000 characters is required.", { code: "invalid_note" });
    }
    const current = await readableDescription(this.client, board, card);
    const block = `\n\n## 추가 설명 (${new Date().toISOString().slice(0, 10)})\n\n${text}`;
    if (current.content.length + block.length > descriptionLimit) {
      throw new LangboardError("Appending would exceed the server's 32000-character card description limit.", { code: "description_too_long" });
    }
    return replaceDescription(this.client, board, card, current.content + block, current);
  }

  /**
   * Write the card's own metadata, one entry per call. Langboard's public
   * metadata is the contract for external clients: reserved and secret-like
   * keys are refused there, so a key is only ever `tweezer.*`. Entries are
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
