import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const uidPattern = /^[A-Za-z0-9]{11}$/;
const appName = "Tweezer";
const appVersion = "0.2.0";
const oauthPath = "/mcp/oauth";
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

export class LangboardError extends Error {
  constructor(message, { status = 0, code = "langboard_error", cause } = {}) {
    super(message);
    this.name = "LangboardError";
    this.status = status;
    this.code = code;
    if (cause) this.cause = cause;
  }
}

export function normalizeApiAddress(address) {
  return String(address ?? "").trim().replace(/^\/+?(?=https?:\/\/)/i, "");
}

export function apiOrigin(address) {
  let url;
  try {
    url = new URL(normalizeApiAddress(address));
  } catch {
    throw new Error("Enter an HTTPS origin such as https://api-langboard.yamon.io.");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Enter an HTTPS origin such as https://api-langboard.yamon.io.");
  }
  return url.origin;
}

export function deriveUiOrigin(apiOriginValue) {
  try {
    const url = new URL(apiOriginValue);
    if (url.hostname.startsWith("api-")) {
      url.hostname = url.hostname.slice(4);
    } else if (url.hostname.startsWith("api.")) {
      url.hostname = url.hostname.slice(4);
    }
    return url.origin;
  } catch {
    return apiOriginValue;
  }
}

export function formatFeedbackMarkdown({ feedback = "", selection = null, actions = [], recording = null } = {}) {
  const parts = [];
  const trimmed = String(feedback ?? "").trim();
  if (trimmed) {
    parts.push(trimmed);
  }
  if (selection && typeof selection === "object") {
    const lines = ["### 대상 요소"];
    const pageUrl = selection.url || selection.page || "";
    if (pageUrl) lines.push(`- **페이지**: ${pageUrl}`);
    if (selection.page_title) lines.push(`- **문서 제목**: ${selection.page_title}`);
    if (selection.tag) lines.push(`- **요소**: \`<${selection.tag}>\``);
    if (selection.selector) lines.push(`- **CSS 선택자**: \`${selection.selector}\``);
    if (selection.text) {
      const preview = String(selection.text).replace(/\s+/g, " ").trim().slice(0, 140);
      if (preview) lines.push(`- **텍스트**: ${preview}`);
    }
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
    parts.push(lines.join("\n"));
  }
  if (recording && Number.isFinite(recording.duration_ms)) {
    const seconds = (recording.duration_ms / 1000).toFixed(1);
    parts.push(`### 화면 녹화\n- **형식**: \`video/webm\` · ${seconds}초 (첨부 파일 확인)`);
  }
  if (Array.isArray(actions) && actions.length > 0) {
    const recent = actions.slice(-25).map((item) => {
      const time = item.at ? String(item.at).slice(11, 19) : "";
      const detail = [item.tag ? `<${item.tag}>` : "", item.name || "", item.payload ? `"${String(item.payload).slice(0, 60)}"` : ""]
        .filter(Boolean)
        .join(" ");
      return `- \`${time}\` **${item.type || "event"}**${detail ? ` — ${detail}` : ""}`;
    });
    parts.push(["### 사용자 흐름 로그", ...recent].join("\n"));
  }
  return parts.join("\n\n").trim() || "Tweezer에서 캡처한 피드백입니다.";
}

async function request(url, options = {}) {
  let response;
  try {
    response = await fetch(url, {
      ...options, redirect: "error", credentials: "omit", signal: AbortSignal.timeout(20000),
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

export async function connectLangboard(origin) {
  const base = origin + oauthPath;
  const metadata = await request(origin + "/.well-known/oauth-authorization-server" + oauthPath);
  if (metadata.issuer !== base || metadata.registration_endpoint !== base + "/register"
      || metadata.authorization_endpoint !== base + "/authorize" || metadata.token_endpoint !== base + "/token"
      || !metadata.scopes_supported?.includes("mcp:access")) {
    throw new LangboardError("The Langboard OAuth discovery response is incompatible.", { code: "oauth_contract" });
  }
  const redirect = chrome.identity.getRedirectURL("callback");
  const scope = "mcp:access";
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
    { code: authFailure ? "auth_expired" : "native_command_rejected", status: authFailure ? 401 : 0 });
  }
  return result.structuredContent ?? JSON.parse(result.content.find((item) => item.type === "text")?.text ?? "null");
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

  async listResources(connectionCredential, board, { limit = 25, after } = {}) {
    requireUid(board, "Board");
    if (!connectionCredential || typeof connectionCredential !== "string") throw new LangboardError("An app connection credential is required.", { code: "missing_connection_credential" });
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new LangboardError("Resource page limit must be between 1 and 50.", { code: "invalid_page" });
    const params = new URLSearchParams({ limit: String(limit) });
    if (after) params.set("after", requireUid(after, "Resource cursor"));
    const result = await request(`${this.origin}/apps/v1/boards/${board}/resources?${params}`, {
      headers: { Authorization: `Bearer ${connectionCredential}` },
    });
    if (!Array.isArray(result?.items) || typeof result.connection_uid !== "string" || !(result.next_cursor === null || typeof result.next_cursor === "string")) {
      throw new LangboardError("Langboard returned an invalid resource page.", { code: "invalid_resources" });
    }
    return result;
  }

  async createAppCard(connectionCredential, board, issue) {
    requireUid(board, "Board");
    if (!connectionCredential || typeof connectionCredential !== "string") throw new LangboardError("An app connection credential is required.", { code: "missing_connection_credential" });
    if (!issue || typeof issue !== "object") throw new LangboardError("Card input is required.", { code: "invalid_card" });
    requireUid(issue.resource_uid, "Resource");
    if (typeof issue.external_id !== "string" || !issue.external_id || issue.external_id.length > 200) throw new LangboardError("A stable external card identity is required.", { code: "invalid_card" });
    if (typeof issue.title !== "string" || !issue.title.trim() || issue.title.length > 200) throw new LangboardError("A card title is required.", { code: "invalid_card" });
    const result = await request(`${this.origin}/apps/v1/boards/${board}/cards`, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${connectionCredential}` },
      body: JSON.stringify(issue),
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
    return request(`${this.origin}/apps/v1/boards/${board}/cards/${card}?offset=${offset}&limit=${limit}`, {
      headers: { Authorization: `Bearer ${connectionCredential}` },
    });
  }

  async uploadAttachment(board, card, filename, fileDataBase64) {
    requireUid(board, "Board");
    requireUid(card, "Card");
    if (!filename || typeof filename !== "string" || !fileDataBase64 || typeof fileDataBase64 !== "string") throw new LangboardError("Attachment filename and data are required.", { code: "invalid_attachment" });
    return call(this.client, "update_card", { project_uid: board, card_uid: card,
      change: { action: "attachment_upload", filename, file_data_base64: fileDataBase64 } });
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
