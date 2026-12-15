import assert from "node:assert/strict";
import { test } from "node:test";
import { apiOrigin, cardPresentation, cardUrl, connectSdk, deriveUiOrigin, discoverMetadata, findAttachment, formatPayloadMarkdown, LangboardError, LangboardSession, normalizeApiAddress, oauthScope, TWEEZER_CARD_PRESENTATION } from "./langboard.js";

test("the user selects an exact HTTPS API origin", () => {
  assert.equal(apiOrigin("https://board.example"), "https://board.example");
  assert.equal(normalizeApiAddress(" /https://board.example/ "), "https://board.example/");
  assert.equal(apiOrigin(" /https://board.example/ "), "https://board.example");
  for (const address of ["http://board.example", "https://user@board.example", "https://board.example/other"]) {
    assert.throws(() => apiOrigin(address));
  }
  assert.throws(() => apiOrigin(""), /Enter an HTTPS origin/);
});

test("authorization failures carry a recoverable session-expiry code", () => {
  const error = new LangboardError("expired", { status: 401, code: "auth_expired" });
  assert.equal(error.status, 401);
  assert.equal(error.code, "auth_expired");
});

// A rejected app request is about the credential or the board's grant; it must
// never read as an expired sign-in session, which would log the user out.
const appRejection = (status, detail) => async () => Response.json({ detail }, { status, headers: { "content-type": "application/json" } });

test("app endpoint rejections name the credential or the board grant, never the sign-in session", async (context) => {
  const session = new LangboardSession("https://board.example", null, null);
  const expired = context.mock.method(globalThis, "fetch", appRejection(401, "token expired"));
  await assert.rejects(session.listResources("expired-token", "Board000001"), (error) => error.code === "app_credential" && error.status === 401);
  expired.mock.restore();
  context.mock.method(globalThis, "fetch", appRejection(403, "capability not granted"));
  await assert.rejects(session.createAppCard("fixture", "Board000001", { resource_uid: "Site0000001", external_id: "e", title: "t" }), (error) => error.code === "app_denied" && error.status === 403);
});

const identityFor = (appKey) => async () => Response.json({ schema_version: 1, app_key: appKey, connection_uid: "Conn000001", credential_uid: "Cred000001", organization_uid: null });

test("app card retries retain the same external identity and API destination", async (context) => {
  const bodies = [];
  context.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.Authorization, "Bearer fixture");
    if (url === "https://board.example/apps/v1/identity") return identityFor("tweezer")();
    assert.equal(url, "https://board.example/apps/v1/boards/Board000001/cards");
    assert.equal(options.method, "POST");
    bodies.push(JSON.parse(options.body));
    return Response.json({ card_uid: "Card0000001", created: bodies.length === 1 });
  });
  const issue = { external_id: "fixture-issue", resource_uid: "Site0000001", title: "Sample" };
  const expected = { ...issue, card_type: "element_feedback", presentation: TWEEZER_CARD_PRESENTATION };
  const session = new LangboardSession("https://board.example", null, null);
  assert.equal((await session.createAppCard("fixture", "Board000001", issue)).card_uid, "Card0000001");
  assert.equal((await session.createAppCard("fixture", "Board000001", issue)).card_uid, "Card0000001");
  assert.deepEqual(bodies, [expected, expected]);
});

test("Tweezer cards use the shared Langboard presentation contract", () => {
  assert.deepEqual(TWEEZER_CARD_PRESENTATION, {
    version: 1,
    key: "app.tweezer.element_feedback",
    axis: "type",
    name: "Tweezer feedback",
    description: "Feedback captured from a selected page element by Tweezer.",
    icon: "🟣",
  });
});

test("attachment reconciliation follows the native continuation and checks identity", async () => {
  const attachment = { uid: "Media000001", filename: "full-page.jpg" };
  const client = { callTool: async ({ name, arguments: args }) => {
    assert.equal(name, "get_card_bundle");
    return { structuredContent: args.section_cursor
      ? { continuation: { page: { items: [attachment], next_cursor: null } } }
      : { card: { attachments: { items: [], next_cursor: "fixture-cursor" } } } };
  } };
  assert.deepEqual(await findAttachment(client, "Board000001", "Card0000001", attachment.filename), attachment);
  assert.equal(await findAttachment(client, "Board000001", "Card0000001", "missing.jpg"), undefined);
});

test("the app connection contract pages resources and reads an owned card", async (context) => {
  const requests = [];
  context.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({ url, options });
    if (url.includes("/resources?")) {
      return Response.json({ schema_version: 1, connection_uid: "Conn000001", binding_revision: "1".repeat(64),
        items: [{ resource_uid: "Site0000001", resource_type: "site", external_resource_id: "portal", access_revision: 1, health: "unknown" }], next_cursor: null });
    }
    return Response.json({ card_uid: "Card0000001", title: "Selected element", ownership_revision: 1,
      attachments: [{ uid: "Media000001", name: "current.jpg" }], next_offset: null });
  });
  const session = new LangboardSession("https://board.example", null, null);
  const resources = await session.listResources("fixture-token", "Board000001");
  assert.equal(resources.items[0].resource_uid, "Site0000001");
  const card = await session.readAppCard("fixture-token", "Board000001", "Card0000001");
  assert.equal(card.title, "Selected element");
  assert.equal(requests[0].options.headers.Authorization, "Bearer fixture-token");
  assert.equal(requests[1].options.headers.Authorization, "Bearer fixture-token");
});

test("app card creation sends only the app credential and keys the presentation to the installed app", async (context) => {
  let request;
  context.mock.method(globalThis, "fetch", async (url, options) => {
    if (url === "https://board.example/apps/v1/identity") return identityFor("twizzer")();
    request = { url, options };
    return Response.json({ card_uid: "Card0000001", created: true, receipt_uid: "Receipt00001" }, { status: 201 });
  });
  const session = new LangboardSession("https://board.example", null, null);
  const receipt = await session.createAppCard("fixture-token", "Board000001", {
    resource_uid: "Site0000001", external_id: "tweezer-issue-1", title: "Selected element",
    description: "Details",
  });
  assert.equal(receipt.card_uid, "Card0000001");
  assert.equal(request.url, "https://board.example/apps/v1/boards/Board000001/cards");
  assert.equal(request.options.headers.Authorization, "Bearer fixture-token");
  assert.deepEqual(JSON.parse(request.options.body), {
    resource_uid: "Site0000001", external_id: "tweezer-issue-1", title: "Selected element",
    description: "Details", card_type: "element_feedback",
    presentation: { ...TWEEZER_CARD_PRESENTATION, key: "app.twizzer.element_feedback" },
  });
});

test("the presentation key follows the app key and refuses anything but a Langboard app key", () => {
  assert.equal(cardPresentation().key, "app.tweezer.element_feedback");
  assert.equal(cardPresentation("twizzer").key, "app.twizzer.element_feedback");
  for (const key of ["", "Tweezer", "app.key", "twizzer ", null]) {
    assert.throws(() => cardPresentation(key), (error) => error.code === "invalid_connection");
  }
});

test("native OAuth board discovery can read starred boards separately", async () => {
  const calls = [];
  const session = new (await import("./langboard.js")).LangboardSession("https://board.example", {
    callTool: async ({ name, arguments: args }) => {
      calls.push({ name, args });
      return { structuredContent: { projects: [{ uid: "Board000001", title: "Tweezer" }] } };
    },
  }, null);
  const favorites = await session.listFavoriteBoards();
  assert.deepEqual(favorites, [{ uid: "Board000001", title: "Tweezer" }]);
  assert.deepEqual(calls, [{ name: "get_starred_projects", args: {} }]);
});

test("deriveUiOrigin maps API origins to their corresponding Langboard UI origins", () => {
  assert.equal(deriveUiOrigin("https://api-langboard.yamon.io"), "https://langboard.yamon.io");
  assert.equal(deriveUiOrigin("https://api.langboard.example"), "https://langboard.example");
  assert.equal(deriveUiOrigin("https://langboard.example"), "https://langboard.example");
});

test("payload cards describe every picked element in order with its comment and attachment", () => {
  const md = formatPayloadMarkdown({
    feedback: "로그인 화면을 수정해 주세요.",
    items: [
      {
        selection: {
          tag: "button",
          selector: "#save-btn",
          text: "저장하기",
          url: "https://app.example/settings",
          page_title: "설정",
          rect: { x: 120, y: 340, width: 88, height: 36 },
          viewport: { width: 1440, height: 900 },
        },
        comment: "여백을 12px 늘려 주세요.\n모바일에서도 확인",
        attachment: "tweezer-a-01.jpg",
      },
      { selection: { tag: "page", url: "https://app.example/orders" } },
    ],
    actions: [{ at: "2026-12-11T04:00:00.000Z", type: "click", tag: "button", name: "#save-btn" }],
  });
  assert.match(md, /^로그인 화면을 수정해 주세요\./);
  assert.match(md, /### 선택한 요소 2개/);
  assert.match(md, /#### 1\. `<button>` 저장하기/);
  assert.match(md, /> 여백을 12px 늘려 주세요\.\n\n> 모바일에서도 확인/);
  assert.match(md, /- \*\*첨부\*\*: `tweezer-a-01\.jpg`/);
  assert.match(md, /\(120, 340\) · 88×36px/);
  assert.match(md, /#### 2\. 현재 화면[\s\S]*> _의견 없음_/);
  assert.match(md, /### 사용자 흐름 로그/);
  assert.ok(md.indexOf("#### 1.") < md.indexOf("#### 2."));
});

test("a card without picks keeps the request text or falls back to a placeholder", () => {
  assert.equal(formatPayloadMarkdown({}), "Tweezer에서 캡처한 피드백입니다.");
  assert.equal(formatPayloadMarkdown({ feedback: "요청만 있습니다." }), "요청만 있습니다.");
});

test("createDirectCard submits through MCP create_card with idempotent request_uuid", async () => {
  const calls = [];
  const session = new LangboardSession("https://api-langboard.yamon.io", {
    callTool: async ({ name, arguments: args }) => {
      calls.push({ name, args });
      return { structuredContent: { card: { uid: "Card0000099" }, created: true } };
    },
  }, "token");
  const receipt = await session.createDirectCard("Board000001", {
    title: "버튼 정렬 수정",
    description: "상세 설명",
    columnUid: "leftmost",
    priority: "P1",
    requestUuid: "11111111-1111-4111-8111-111111111111",
  });
  assert.deepEqual(receipt, { card_uid: "Card0000099", created: true });
  assert.equal(calls[0].name, "create_card");
  assert.equal(calls[0].args.priority, "P1");
  assert.equal(calls[0].args.column_uid, "leftmost");
  assert.equal(calls[0].args.request_uuid, "11111111-1111-4111-8111-111111111111");
});

test("OAuth scope negotiation asks only for scopes the Langboard host advertises", () => {
  assert.equal(oauthScope({ scopes_supported: ["openid", "profile", "email", "mcp:access"] }), "mcp:access");
  assert.equal(oauthScope({ scopes_supported: ["openid", "profile", "email", "offline_access"] }), "openid profile email");
  assert.equal(oauthScope({ scopes_supported: ["offline_access"] }), "offline_access");
  for (const scopes_supported of [undefined, [], [" "], "openid profile"]) {
    assert.throws(() => oauthScope({ scopes_supported }), (error) => error.code === "oauth_contract");
  }
});

// Replay one native login against a host whose discovery advertises `scopesSupported`.
async function loginThrough(context, scopesSupported, discovery = {}) {
  const origin = "https://board.example";
  const redirect = "https://tweezer.chromiumapp.org/callback";
  const seen = {};
  globalThis.chrome = { identity: {
    getRedirectURL: () => redirect,
    launchWebAuthFlow: async ({ url }) => {
      seen.authorize = new URL(url);
      return `${redirect}?${new URLSearchParams({ code: "fixture-code", state: seen.authorize.searchParams.get("state"), iss: `${origin}/mcp/oauth` })}`;
    },
  } };
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const path = new URL(url).pathname;
    const body = options.body instanceof URLSearchParams ? options.body.toString() : typeof options.body === "string" ? options.body : null;
    if (path.endsWith("/oauth-authorization-server/mcp/oauth")) {
      return Response.json({ issuer: `${origin}/mcp/oauth`, authorization_endpoint: `${origin}/mcp/oauth/authorize`,
        token_endpoint: `${origin}/mcp/oauth/token`, registration_endpoint: `${origin}/mcp/oauth/register`,
        scopes_supported: scopesSupported, authorization_response_iss_parameter_supported: true, ...discovery });
    }
    if (path === "/mcp/oauth/register") {
      seen.registration = JSON.parse(body);
      return Response.json({ client_id: "native-client", ...seen.registration }, { status: 201 });
    }
    if (path === "/mcp/oauth/token") {
      seen.token = new URLSearchParams(body);
      return Response.json({ ["access" + "_token"]: "fixture-token", token_type: "Bearer", expires_in: 3600 });
    }
    if (path === "/mcp/oauth/stream") {
      seen.streamAuth = new Headers(options.headers).get("Authorization");
      const message = JSON.parse(body);
      return message.id === undefined ? new Response(null, { status: 202 })
        : Response.json({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "fixture", version: "0" } } });
    }
    return new Response(null, { status: 404 });
  });
  try {
    const session = await connectSdk(origin);
    assert.equal(session.accessToken, "fixture-token");
    await session.close();
  } finally {
    delete globalThis.chrome;
  }
  return seen;
}

test("native OAuth login completes against a host that advertises OIDC scopes only", async (context) => {
  const seen = await loginThrough(context, ["openid", "profile", "email", "offline_access"]);
  assert.equal(seen.registration.scope, "openid profile email");
  assert.equal(seen.registration.token_endpoint_auth_method, "none");
  assert.equal(seen.authorize.searchParams.get("scope"), "openid profile email");
  assert.equal(seen.authorize.searchParams.get("code_challenge_method"), "S256");
  assert.equal(seen.authorize.searchParams.get("resource"), "https://board.example/mcp/oauth/stream");
  assert.equal(seen.token.get("code_verifier").length, 43);
  assert.equal(seen.streamAuth, "Bearer fixture-token");
});

test("native OAuth login keeps the application scope where the host advertises it", async (context) => {
  const seen = await loginThrough(context, ["openid", "profile", "email", "mcp:access"]);
  assert.equal(seen.registration.scope, "mcp:access");
  assert.equal(seen.authorize.searchParams.get("scope"), "mcp:access");
});

test("native OAuth login rejects a host whose discovery names other endpoints", async (context) => {
  await assert.rejects(loginThrough(context, ["openid"], { token_endpoint: "https://other.example/token" }), (error) => error.code === "oauth_contract");
});

test("discoverMetadata returns a validated Langboard discovery document", async () => {
  const origin = "https://board.example";
  const metadata = { issuer: `${origin}/mcp/oauth`, authorization_endpoint: `${origin}/mcp/oauth/authorize`,
    token_endpoint: `${origin}/mcp/oauth/token`, registration_endpoint: `${origin}/mcp/oauth/register` };
  const seen = {};
  const result = await discoverMetadata(origin, { fetchImpl: async (url, options) => {
    seen.url = url;
    seen.options = options;
    return Response.json(metadata);
  } });
  assert.equal(seen.url, "https://board.example/.well-known/oauth-authorization-server/mcp/oauth");
  assert.equal(seen.options.redirect, "error");
  assert.deepEqual(result, metadata);
});

test("discoverMetadata rejects hosts that name endpoints on another origin", async () => {
  const origin = "https://board.example";
  await assert.rejects(
    discoverMetadata(origin, { fetchImpl: async () => Response.json({ issuer: `${origin}/mcp/oauth`,
      authorization_endpoint: `${origin}/mcp/oauth/authorize`, token_endpoint: "https://other.example/token",
      registration_endpoint: `${origin}/mcp/oauth/register` }) }),
    (error) => error.code === "oauth_contract",
  );
});

test("discoverMetadata maps transport failures and non-JSON replies to unreachable", async () => {
  await assert.rejects(
    discoverMetadata("https://board.example", { fetchImpl: async () => { throw new TypeError("fetch failed"); } }),
    (error) => error.code === "unreachable",
  );
  await assert.rejects(
    discoverMetadata("https://board.example", { fetchImpl: async () => new Response("<html>gateway</html>", { status: 502 }) }),
    (error) => error.code === "unreachable",
  );
  const abort = new AbortController();
  const pending = discoverMetadata("https://board.example", { fetchImpl: (_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener("abort", () => reject(new Error("The operation was aborted")));
  }), signal: abort.signal });
  abort.abort();
  await assert.rejects(pending, (error) => error.code === "unreachable");
});

test("cardUrl links the Langboard web UI for native board and card UIDs", () => {
  assert.equal(cardUrl({ apiOrigin: "https://api-langboard.yamon.io", board: "Board000001", card: "Card0000001" }),
    "https://langboard.yamon.io/board/Board000001/Card0000001");
  assert.equal(cardUrl({ apiOrigin: "https://api-langboard.yamon.io", uiOrigin: "https://docs.example", board: "Board000001", card: "Card0000001" }),
    "https://docs.example/board/Board000001/Card0000001");
  assert.equal(cardUrl({ apiOrigin: "https://api-langboard.yamon.io", uiOrigin: "https://docs.example/", board: "Board000001", card: "Card0000001" }),
    "https://docs.example/board/Board000001/Card0000001");
  assert.throws(() => cardUrl({ apiOrigin: "https://api-langboard.yamon.io", board: "short", card: "Card0000001" }), (error) => error.code === "invalid_uid");
  assert.throws(() => cardUrl({ board: "Board000001", card: "Card0000001" }), (error) => error.code === "invalid_origin");
});

// One description section plus the attachments page shape used by the bundle.
function bundleClient(calls, { content = "본문", revision = "a".repeat(64), nextCursor = null } = {}) {
  return {
    callTool: async ({ name, arguments: args }) => {
      calls.push({ name, args });
      if (name === "get_card_bundle") {
        if (args.section_cursor) {
          return { structuredContent: { continuation: { section: "core.description", text: { content: " 뒤", format: "text", total_chars: content.length + 2, revision, next_cursor: null } } } };
        }
        return { structuredContent: { card: { core: { description: { content, format: "text", total_chars: content.length, revision, next_cursor: nextCursor } },
          attachments: { items: [], next_cursor: null } } } };
      }
      return { structuredContent: { changed: true, ["description_" + "revision"]: "b".repeat(64), description_chars: 42 } };
    },
  };
}

test("appendCardNote appends a dated block through revision-bound replacement", async () => {
  const calls = [];
  const session = new LangboardSession("https://board.example", bundleClient(calls), null);
  const receipt = await session.appendCardNote("Board000001", "Card0000001", "버튼 위치를 다시 확인해 주세요.");
  assert.deepEqual(receipt, { changed: true, description_revision: "b".repeat(64), description_chars: 42 });
  assert.deepEqual(calls.map(({ name }) => name), ["get_card_bundle", "update_card"]);
  const { args } = calls[1];
  assert.equal(args.project_uid, "Board000001");
  assert.equal(args.card_uid, "Card0000001");
  assert.equal(args.change.action, "description_replace");
  assert.equal(args.change.expected_revision, "a".repeat(64));
  assert.match(args.change.description, /^본문\n\n## 추가 설명 \(\d{4}-\d{2}-\d{2}\)\n\n버튼 위치를 다시 확인해 주세요\.$/);
});

test("appendCardNote follows the bounded description continuation before writing", async () => {
  const calls = [];
  const session = new LangboardSession("https://board.example", bundleClient(calls, { content: "앞", nextCursor: "cursor-1" }), null);
  await session.appendCardNote("Board000001", "Card0000001", "메모");
  assert.deepEqual(calls.map(({ name }) => name), ["get_card_bundle", "get_card_bundle", "update_card"]);
  assert.equal(calls[1].args.section_cursor, "cursor-1");
  assert.match(calls[2].args.change.description, /^앞 뒤\n\n## 추가 설명/);
});

test("appendCardNote reports hosts without revision-bound descriptions as unsupported", async () => {
  const calls = [];
  const client = { callTool: async ({ name, arguments: args }) => {
    calls.push({ name, args });
    return { structuredContent: { card: { core: { description: { content: "본문", format: "text", total_chars: 2 } } } } };
  } };
  const session = new LangboardSession("https://board.example", client, null);
  await assert.rejects(session.appendCardNote("Board000001", "Card0000001", "메모"), (error) => error.code === "unsupported");
  assert.deepEqual(calls.map(({ name }) => name), ["get_card_bundle"]);
  const missing = new LangboardSession("https://board.example", { callTool: async () => ({ structuredContent: { card: {} } }) }, null);
  await assert.rejects(missing.appendCardNote("Board000001", "Card0000001", "메모"), (error) => error.code === "unsupported");
});

test("appendCardNote validates the note and never rewrites after a lost race", async () => {
  const calls = [];
  const session = new LangboardSession("https://board.example", bundleClient(calls), null);
  await assert.rejects(session.appendCardNote("Board000001", "Card0000001", "  "), (error) => error.code === "invalid_note");
  await assert.rejects(session.appendCardNote("Board000001", "Card0000001", "x".repeat(4001)), (error) => error.code === "invalid_note");
  await assert.rejects(session.appendCardNote("Board000001", "Card0000001"), (error) => error.code === "invalid_note");
  await assert.rejects(session.appendCardNote("short", "Card0000001", "메모"), (error) => error.code === "invalid_uid");
  assert.deepEqual(calls, []);
  const conflicting = new LangboardSession("https://board.example", { callTool: async ({ name, arguments: args }) => {
    if (name === "get_card_bundle") {
      return { structuredContent: { card: { core: { description: { content: "본문", format: "text", total_chars: 2, revision: "a".repeat(64), next_cursor: null } } } } };
    }
    assert.equal(args.change.action, "description_replace");
    return { isError: true, content: [{ type: "text", text: "Card description changed after review: revision does not match. No changes saved; read the description and review the replacement." }] };
  } }, null);
  await assert.rejects(conflicting.appendCardNote("Board000001", "Card0000001", "메모"), (error) => error.code === "conflict");
});

// Rejection texts the real transport can surface, including the masked form.
function rejectingClient(result) {
  return { callTool: async () => result };
}

const REQUEST_UUID = "11111111-1111-4111-8111-111111111111";
const uploadArgs = { project_uid: "Board000001", card_uid: "Card0000001", filename: "shot.jpg", file_data_base64: "ZmFrZQ==", request_uid: REQUEST_UUID };

test("uploadAttachment calls upload_card_attachment with the host's required request UUID", async () => {
  const calls = [];
  const client = { callTool: async ({ name, arguments: args }) => {
    calls.push({ name, args: { ...args } });
    return { structuredContent: { uid: "Media000001", name: args.filename, card_uid: args.card_uid, request_uid: args.request_uid } };
  } };
  const session = new LangboardSession("https://board.example", client, null);
  const receipt = await session.uploadAttachment("Board000001", "Card0000001", "shot.jpg", "ZmFrZQ==", { requestUuid: REQUEST_UUID });
  assert.deepEqual(calls, [{ name: "upload_card_attachment", args: uploadArgs }]);
  assert.equal(receipt.uid, "Media000001");
});

test("uploadAttachment refuses to start without a request UUID or a filename", async () => {
  const client = rejectingClient({ structuredContent: { uid: "Media000001" } });
  const session = new LangboardSession("https://board.example", client, null);
  const invalid = (error) => error.code === "invalid_attachment";
  await assert.rejects(session.uploadAttachment("Board000001", "Card0000001", "shot.jpg", "ZmFrZQ=="), invalid);
  await assert.rejects(session.uploadAttachment("Board000001", "Card0000001", "shot.jpg", "ZmFrZQ==", { requestUuid: "not-a-uuid" }), invalid);
  await assert.rejects(session.uploadAttachment("Board000001", "Card0000001", "", "ZmFrZQ==", { requestUuid: REQUEST_UUID }), invalid);
});

test("a file the card already holds is added on the host's confirmation under the same request UUID", async () => {
  const calls = [];
  const client = { callTool: async ({ name, arguments: args }) => {
    calls.push({ name, args: { ...args } });
    return calls.length === 1
      ? { structuredContent: { confirmation_required: true, confirmation_token: "decision-1", request_uid: args.request_uid } }
      : { structuredContent: { uid: "Media000002", request_uid: args.request_uid } };
  } };
  const session = new LangboardSession("https://board.example", client, null);
  const receipt = await session.uploadAttachment("Board000001", "Card0000001", "shot.jpg", "ZmFrZQ==", { requestUuid: REQUEST_UUID });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].name, "upload_card_attachment");
  assert.equal("duplicate_action" in calls[0].args, false);
  assert.equal(calls[1].args.duplicate_action, "add");
  assert.equal(calls[1].args.confirmation_token, "decision-1");
  assert.equal(calls[1].args.request_uid, REQUEST_UUID);
  assert.equal(receipt.uid, "Media000002");
});

test("uploadAttachment maps size and media-type rejections for the panel", async () => {
  const limited = { isError: true, content: [{ type: "text", text: "Attachment exceeds the 50 MB upload limit" }] };
  const typed = { isError: true, content: [{ type: "text", text: "media type video/x-broken is not supported" }] };
  const session = new LangboardSession("https://board.example", rejectingClient(limited), null);
  await assert.rejects(session.uploadAttachment("Board000001", "Card0000001", "shot.jpg", "ZmFrZQ==", { requestUuid: REQUEST_UUID }), (error) => error.code === "too_large");
  const unsupported = new LangboardSession("https://board.example", rejectingClient(typed), null);
  await assert.rejects(unsupported.uploadAttachment("Board000001", "Card0000001", "clip.webm", "ZmFrZQ==", { requestUuid: REQUEST_UUID }), (error) => error.code === "unsupported_type");
  const httpLimited = new LangboardSession("https://board.example", { callTool: async () => {
    const error = new Error("HTTP 413 while posting to the stream");
    error.status = 413;
    throw error;
  } }, null);
  await assert.rejects(httpLimited.uploadAttachment("Board000001", "Card0000001", "shot.jpg", "ZmFrZQ==", { requestUuid: REQUEST_UUID }), (error) => error.code === "too_large");
});

test("a rejected upload is never retried and an unmapped rejection stays generic", async () => {
  const calls = [];
  const masked = { isError: true, content: [{ type: "text", text: "Error calling tool 'upload_card_attachment'" }] };
  const client = { callTool: async ({ arguments: args }) => {
    calls.push(args);
    return masked;
  } };
  const session = new LangboardSession("https://board.example", client, null);
  await assert.rejects(session.uploadAttachment("Board000001", "Card0000001", "shot.jpg", "ZmFrZQ==", { requestUuid: REQUEST_UUID }),
    (error) => error.code === "native_command_rejected" && /Langboard rejected the attachment upload/.test(error.message));
  assert.equal(calls.length, 1);
  // An expired sign-in still reads as one, so the panel can ask for a new login.
  const expired = new LangboardSession("https://board.example", rejectingClient({ isError: true, content: [{ type: "text", text: "403 Forbidden" }] }), null);
  await assert.rejects(expired.uploadAttachment("Board000001", "Card0000001", "shot.jpg", "ZmFrZQ==", { requestUuid: REQUEST_UUID }), (error) => error.code === "auth_expired");
});

test("an app-owned card's attachment goes to the owning app endpoint with its digest", async (context) => {
  let request;
  context.mock.method(globalThis, "fetch", async (url, options) => {
    request = { url, options };
    return Response.json({ created: true, receipt: { attachment_uid: "Media000001", available: true } }, { status: 201 });
  });
  const session = new LangboardSession("https://board.example", null, null);
  const receipt = await session.uploadAppAttachment("fixture-token", "Board000001", "Card0000001", "tweezer-1-01.jpg",
    new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" }));
  assert.equal(request.url, "https://board.example/apps/v1/boards/Board000001/cards/Card0000001/attachments/tweezer-1-01.jpg");
  assert.equal(request.options.method, "POST");
  assert.equal(request.options.headers.Authorization, "Bearer fixture-token");
  const form = request.options.body;
  assert.equal(form.get("sha256"), "039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81");
  assert.equal(form.get("byte_size"), "3");
  assert.equal(await form.get("attachment").text(), "\u0001\u0002\u0003");
  assert.equal(receipt.receipt.attachment_uid, "Media000001");
});

test("an app attachment without a receipt, or a refused one, is an explicit failure", async (context) => {
  const session = new LangboardSession("https://board.example", null, null);
  const bytes = new Blob(["abc"], { type: "image/jpeg" });
  context.mock.method(globalThis, "fetch", async () => Response.json({ created: false }));
  await assert.rejects(session.uploadAppAttachment("fixture-token", "Board000001", "Card0000001", "shot.jpg", bytes), (error) => error.code === "unknown_mutation");
  context.mock.method(globalThis, "fetch", appRejection(403, "capability not granted"));
  await assert.rejects(session.uploadAppAttachment("fixture-token", "Board000001", "Card0000001", "shot.jpg", bytes), (error) => error.code === "app_denied");
  const invalid = (error) => error.code === "invalid_attachment";
  await assert.rejects(session.uploadAppAttachment("fixture-token", "Board000001", "Card0000001", "shot.jpg", new Blob([])), invalid);
  await assert.rejects(session.uploadAppAttachment("fixture-token", "Board000001", "Card0000001", "shot.jpg", "ZmFrZQ=="), invalid);
  await assert.rejects(session.uploadAppAttachment("fixture-token", "Board000001", "Card0000001", "../shot.jpg", bytes), invalid);
});

test("payload markdown renders the environment block last and typed values when present", () => {
  const md = formatPayloadMarkdown({
    feedback: "환경 정보 확인",
    actions: [
      { at: "2026-12-15T09:30:00.000Z", type: "toggle", tag: "input", name: "동의", payload: false },
      { at: "2026-12-15T09:30:01.000Z", type: "input", tag: "input", name: "수량", payload: 0 },
      { at: "2026-12-15T09:30:02.000Z", type: "focus", tag: "input", name: "빈 값", payload: null },
    ],
    environment: { browser: "Chrome 142", platform: "Windows", viewport: { width: 1280.4, height: 720 }, language: "ko" },
  });
  const environmentAt = md.indexOf("### 환경");
  const flowAt = md.indexOf("### 사용자 흐름 로그");
  assert.ok(flowAt > 0 && environmentAt > flowAt);
  assert.match(md, /- \*\*브라우저\*\*: Chrome 142/);
  assert.match(md, /- \*\*플랫폼\*\*: Windows/);
  assert.match(md, /- \*\*화면\*\*: 1280×720px/);
  assert.match(md, /- \*\*언어\*\*: ko/);
  assert.match(md, /"false"/);
  assert.match(md, /"0"/);
  assert.doesNotMatch(md, /빈 값.*"/);
  const without = formatPayloadMarkdown({ feedback: "환경 없음" });
  assert.doesNotMatch(without, /### 환경/);
  const partial = formatPayloadMarkdown({ feedback: "부분", environment: { browser: "Safari", viewport: "" } });
  assert.match(partial, /- \*\*브라우저\*\*: Safari/);
  assert.doesNotMatch(partial, /- \*\*화면\*\*/);
});
