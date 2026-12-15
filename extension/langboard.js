import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { apiOrigin, deriveUiOrigin } from "./origins.js";

const uidPattern = /^[A-Za-z0-9]{11}$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// Mirrors the Langboard app attachment file_key and app key bounds.
const fileKeyPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const appKeyPattern = /^[a-z][a-z0-9_-]{0,31}$/;
const uploadTimeoutMs = 120000;
const appName = "Tweezer";
const appVersion = "0.4.2";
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

/**
 * Pick the scope set a Langboard host can grant. Hosts that advertise the
 * Langboard application scope keep asking for it alone. Hosts configured with
 * plain OIDC scopes reject `mcp:access` at client registration, so ask for
 * every scope they advertise: discovery never says which scopes the MCP
 * surface requires, and a token only carries requested scopes. `offline_access`
 * is left out because Tweezer never refreshes a token.
 */
export function oauthScope(metadata) {
  const supported = (Array.isArray(metadata?.scopes_supported) ? metadata.scopes_supported : [])
    .filter((scope) => typeof scope === "string" && scope.trim());
  if (!supported.length) throw new LangboardError("The Langboard OAuth discovery response is incompatible.", { code: "oauth_contract" });
  if (supported.includes(applicationScope)) return applicationScope;
  const usable = supported.filter((scope) => scope !== "offline_access");
  return [...new Set(usable.length ? usable : supported)].join(" ");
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

/**
 * Describe a card built from a payload: one section per picked element, in the
 * order the items were attached, each with its comment and attachment name.
 */
export function formatPayloadMarkdown({ feedback = "", items = [], actions = [], recording = null, environment: env = null } = {}) {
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
      ].join("\n\n");
    });
    parts.push([`### 선택한 요소 ${items.length}개`, ...blocks].join("\n\n"));
  }
  if (recording && Number.isFinite(recording.duration_ms)) {
    const seconds = (recording.duration_ms / 1000).toFixed(1);
    parts.push(`### 화면 녹화\n- **형식**: \`video/webm\` · ${seconds}초 (첨부 파일 확인)`);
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
    const status = Number(error?.status ?? error?.cause?.status ?? 0);
    if (status === 401 || status === 403) {
      throw new LangboardError("Your Langboard session expired. Sign in again.", { status, code: "auth_expired", cause: error });
    }
    throw error;
  }
}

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
  const registration = await request(metadata.registration_endpoint, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_name: appName, redirect_uris: [redirect], token_endpoint_auth_method: "none",
      grant_types: ["authorization_code"], response_types: ["code"], scope }),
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
  const expiresIn = Number(tokens.expires_in);
  const expiresAt = Number.isFinite(expiresIn) && expiresIn > 0 ? Date.now() + expiresIn * 1000 : null;
  const client = await connectMcpClient(origin, tokens.access_token);
  return { client, accessToken: tokens.access_token, expiresAt };
}

export async function call(client, name, args) {
  let result;
  try {
    result = await client.callTool({ name, arguments: args });
  } catch (error) {
    const status = Number(error?.status ?? error?.cause?.status ?? 0);
    if (status === 401 || status === 403) {
      throw new LangboardError("Your Langboard session expired or no longer has this permission. Sign in again.", { status, code: "auth_expired", cause: error });
    }
    throw error;
  }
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
  let result;
  try {
    result = await client.callTool({ name: "upload_card_attachment", arguments: args });
  } catch (error) {
    const status = Number(error?.status ?? error?.cause?.status ?? 0);
    if (status === 401 || status === 403) {
      throw new LangboardError("Your Langboard session expired or no longer has this permission. Sign in again.", { status, code: "auth_expired", cause: error });
    }
    throw attachmentRejection(`${status} ${error?.message ?? ""}`) ?? error;
  }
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

/**
 * Browser-side Langboard SDK facade.
 *
 * Supports both zero-friction direct MCP card creation (using the user's OAuth
 * session) and app-connection card creation (using an explicit app connection
 * credential and approved site resource). No mutation is retried blindly after
 * an unknown response; callers reconcile by identity.
 */
export class LangboardSession {
  constructor(origin, client, accessToken, expiresAt = null) {
    this.origin = origin;
    this.client = client;
    this.accessToken = accessToken;
    this.expiresAt = expiresAt;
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
   * Attachment of an app-owned card, sent by the owning app connection. The
   * host checks the bytes against the declared SHA-256 and size, and answers
   * an already stored file_key with the same receipt instead of a second copy.
   */
  async uploadAppAttachment(connectionCredential, board, card, fileKey, blob, filename = fileKey) {
    requireUid(board, "Board");
    requireUid(card, "Card");
    if (!connectionCredential || typeof connectionCredential !== "string") throw new LangboardError("An app connection credential is required.", { code: "missing_connection_credential" });
    if (fileKeyPattern.test(fileKey ?? "") === false) throw new LangboardError("An attachment file key is required.", { code: "invalid_attachment" });
    if (typeof blob?.arrayBuffer !== "function" || typeof blob.size !== "number" || blob.size <= 0) throw new LangboardError("Attachment file data is required.", { code: "invalid_attachment" });
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()));
    const sha256 = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
    const body = new FormData();
    body.append("attachment", blob, filename);
    body.append("sha256", sha256);
    body.append("byte_size", String(blob.size));
    const result = await appRequest(
      `${this.origin}/apps/v1/boards/${board}/cards/${card}/attachments/${encodeURIComponent(fileKey)}`,
      connectionCredential,
      { method: "POST", body, timeout: uploadTimeoutMs },
    );
    if (typeof result?.created !== "boolean" || result.receipt?.available !== true || !isNativeUid(result.receipt?.attachment_uid)) {
      throw new LangboardError("Attachment upload receipt was unavailable. Read the card before retrying.", { code: "unknown_mutation" });
    }
    return result;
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
    const current = await readCardDescription(this.client, board, card);
    if (current === null) {
      throw new LangboardError("This Langboard host does not expose revision-bound description updates.", { code: "unsupported" });
    }
    const block = `\n\n## 추가 설명 (${new Date().toISOString().slice(0, 10)})\n\n${text}`;
    if (current.content.length + block.length > descriptionLimit) {
      throw new LangboardError("Appending would exceed the server's 32000-character card description limit.", { code: "description_too_long" });
    }
    try {
      return await call(this.client, "update_card", {
        project_uid: board, card_uid: card,
        change: { action: "description_replace", description: current.content + block, expected_revision: current.revision },
      });
    } catch (error) {
      const detail = String(error?.detail ?? "");
      if (error instanceof LangboardError && /input should be|unknown action|unexpected keyword|unsupported|not a valid/i.test(detail)) {
        throw new LangboardError("This Langboard host does not support description updates through update_card.", { code: "unsupported", cause: error });
      }
      if (error instanceof LangboardError && /revision|changed after review|conflict/i.test(detail)) {
        throw new LangboardError("The card changed while the note was being appended. Review and try again.", { code: "conflict", cause: error });
      }
      throw error;
    }
  }

  async listAttachments(board, card) {
    requireUid(board, "Board");
    requireUid(card, "Card");
    return findAttachmentPage(this.client, board, card);
  }

  close() { return this.client?.close(); }
}

export async function connectSdk(origin) {
  const { client, accessToken, expiresAt } = await connectLangboard(origin);
  return new LangboardSession(origin, client, accessToken, expiresAt);
}

export async function reconnectSdk(origin, accessToken, expiresAt = null) {
  if (!accessToken || typeof accessToken !== "string") {
    throw new LangboardError("No cached session token.", { code: "auth_expired" });
  }
  const client = await connectMcpClient(origin, accessToken);
  return new LangboardSession(origin, client, accessToken, expiresAt);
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
