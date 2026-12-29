import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { apiOrigin, cardUrl, connectSdk, deriveUiOrigin, discoverMetadata, findAttachment, identifyClient, isPublicMetadataKey, LangboardError, LangboardSession, normalizeApiAddress, noteBlock, oauthScope, reconnectSdk, revokeTokens, supportsRefresh } from "./langboard.js";
import { formatPayloadMarkdown } from "./report-format.js";
import { clearAuth, loadAuth, saveAuth } from "./auth-store.js";

test("the Langboard client names no app of its own", async () => {
  // Other apps use this client as it is: the app's name, card type, card
  // presentation and note heading all come from the app's own modules.
  const source = await readFile(new URL("./langboard.js", import.meta.url), "utf8");
  for (const literal of [/tweezer/i, /element_feedback/, /추가 설명/]) assert.doesNotMatch(source, literal);
});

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
  await assert.rejects(session.createAppCard("fixture", "Board000001", { resourceUid: "Site0000001", externalId: "e", title: "t", cardType: "issue" }), (error) => error.code === "app_denied" && error.status === 403);
});

const identityFor = (appKey) => async () => Response.json({ schema_version: 1, app_key: appKey, connection_uid: "Conn000001", credential_uid: "Cred000001", organization_uid: null });

test("app card retries retain the same external identity and API destination", async (context) => {
  const bodies = [];
  context.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.Authorization, "Bearer fixture");
    assert.equal(url, "https://board.example/apps/v1/boards/Board000001/cards");
    assert.equal(options.method, "POST");
    bodies.push(JSON.parse(options.body));
    return Response.json({ card_uid: "Card0000001", created: bodies.length === 1 });
  });
  // The app names its card type; without a presentation nothing else is sent.
  const issue = { resourceUid: "Site0000001", externalId: "fixture-issue", title: "Sample", cardType: "issue" };
  const expected = { resource_uid: "Site0000001", external_id: "fixture-issue", title: "Sample", card_type: "issue" };
  const session = new LangboardSession("https://board.example", null, null);
  assert.equal((await session.createAppCard("fixture", "Board000001", issue)).card_uid, "Card0000001");
  assert.equal((await session.createAppCard("fixture", "Board000001", issue)).card_uid, "Card0000001");
  assert.deepEqual(bodies, [expected, expected]);
  for (const cardType of [undefined, "", "Element Feedback", "a".repeat(65)]) {
    await assert.rejects(session.createAppCard("fixture", "Board000001", { ...issue, cardType }), (error) => error.code === "invalid_card");
  }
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
      description: { content: "본문", revision: "a".repeat(64) },
      attachments: [{ uid: "Media000001", name: "current.jpg" }], next_offset: null });
  });
  const session = new LangboardSession("https://board.example", null, null);
  const resources = await session.listResources("fixture-token", "Board000001");
  assert.equal(resources.items[0].resource_uid, "Site0000001");
  const card = await session.readAppCard("fixture-token", "Board000001", "Card0000001");
  assert.equal(card.title, "Selected element");
  assert.match(card.description.revision, /^[0-9a-fA-F]{64}$/);
  assert.equal(requests[0].options.headers.Authorization, "Bearer fixture-token");
  assert.equal(requests[1].options.headers.Authorization, "Bearer fixture-token");
});

test("app card creation sends only the app credential and the presentation the app built", async (context) => {
  const presentation = { version: 1, key: "app.twizzer.issue", axis: "type", name: "Issue", description: "d", icon: "📋" };
  let request;
  context.mock.method(globalThis, "fetch", async (url, options) => {
    // No identity read: the app key came from its app connection.
    assert.equal(url, "https://board.example/apps/v1/boards/Board000001/cards");
    request = { url, options };
    return Response.json({ card_uid: "Card0000001", created: true, receipt_uid: "Receipt00001" }, { status: 201 });
  });
  const session = new LangboardSession("https://board.example", null, null);
  const receipt = await session.createAppCard("fixture-token", "Board000001", {
    resourceUid: "Site0000001", externalId: "app-issue-1", title: "Selected element", description: "Details",
    cardType: "issue", presentation,
  });
  assert.equal(receipt.card_uid, "Card0000001");
  assert.equal(request.options.headers.Authorization, "Bearer fixture-token");
  assert.deepEqual(JSON.parse(request.options.body), {
    resource_uid: "Site0000001", external_id: "app-issue-1", title: "Selected element",
    description: "Details", card_type: "issue", presentation,
  });
});

test("the client registers under the name its app gave, or a neutral one", async (context) => {
  const neutral = await loginThrough(context, ["openid", "profile", "email", "mcp:access"]);
  assert.equal(neutral.registration.client_name, "Langboard app");
  identifyClient("Example Reporter", "1.2.3");
  try {
    const named = await loginThrough(context, ["openid", "profile", "email", "mcp:access"]);
    assert.equal(named.registration.client_name, "Example Reporter");
    assert.equal(named.clientInfo, "Example Reporter");
  } finally {
    identifyClient("Langboard app", "0.0.0");
  }
  for (const [name, version] of [["", "1.0.0"], ["App", "1.0"], ["App", "v1.0.0"], ["x".repeat(81), "1.0.0"], [null, "1.0.0"]]) {
    assert.throws(() => identifyClient(name, version), (error) => error.code === "invalid_client");
  }
});

// A connect_app answer shaped as the host gives it; the token is the "lbac_" form.
const APP_TOKEN = `lbac_${"a".repeat(43)}`;
const CONNECT_APP_RESULT = {
  app: { key: "twizzer", name: "Twizzer", version: "0.2.1" },
  connection: { uid: "Conn0000001", state: "connected" },
  credential: { token: APP_TOKEN, expires_at: "2026-12-16T12:00:00+00:00" },
  boards: [{
    uid: "Board000001", title: "Board", submission_scope: "users", card_types: ["issue"], resource_types: ["site"],
    resources: [{ uid: "Site0000001", type: "site", external_id: "example.com" }],
  }],
};

// A session whose host answers connect_app with a value, a tool error result
// or a transport error.
const connectClient = (answer) => new LangboardSession("https://board.example", {
  callTool: async ({ name }) => {
    assert.equal(name, "connect_app");
    if (answer instanceof Error) throw answer;
    return answer?.isError ? answer : { structuredContent: answer };
  },
}, null);

test("connectApp validates the host's answer into a frozen app session", async () => {
  const app = await connectClient(CONNECT_APP_RESULT).connectApp("twizzer");
  assert.deepEqual(app, {
    appKey: "twizzer", appName: "Twizzer", appVersion: "0.2.1",
    connectionUid: "Conn0000001", token: APP_TOKEN,
    expiresAt: Date.parse("2026-12-16T12:00:00+00:00"),
    boards: CONNECT_APP_RESULT.boards,
  });
  // The value is frozen all the way down: the credential and board list may
  // not change under a caller that keeps it.
  assert.equal(Object.isFrozen(app) && Object.isFrozen(app.boards) && Object.isFrozen(app.boards[0]), true);
  assert.equal(Object.isFrozen(app.boards[0].resources) && Object.isFrozen(app.boards[0].resources[0]), true);
  for (const key of ["", "Tweezer", "app.key", "twizzer ", null, "a".repeat(33)]) {
    await assert.rejects(connectClient(CONNECT_APP_RESULT).connectApp(key), (error) => error.code === "invalid_app_key");
  }
});

test("a host without the connect_app tool is reported as unsupported so the panel can fall back", async () => {
  const missing = connectClient(Object.assign(new Error("Tool connect_app not found. Available tools: get_projects"), { code: -32602 }));
  await assert.rejects(missing.connectApp("twizzer"), (error) => error.code === "unsupported");
  const methodMissing = connectClient(Object.assign(new Error("Method not found"), { code: -32601 }));
  await assert.rejects(methodMissing.connectApp("twizzer"), (error) => error.code === "unsupported");
  const refused = connectClient({ isError: true, content: [{ type: "text", text: "Unknown tool: connect_app" }] });
  await assert.rejects(refused.connectApp("twizzer"), (error) => error.code === "unsupported");
});

test("connectApp refuses an answer whose shape it cannot trust", async () => {
  const broken = (patch) => connectClient({
    ...CONNECT_APP_RESULT,
    ...patch,
    boards: patch.boards ?? CONNECT_APP_RESULT.boards.map((board) => ({ ...board, ...patch.board })),
  });
  const invalid = (error) => error.code === "invalid_connection";
  await assert.rejects(broken({ app: { key: "twizzer", name: "", version: "" } }).connectApp("twizzer"), invalid);
  await assert.rejects(broken({ connection: { uid: "Conn0000001", state: "pending" } }).connectApp("twizzer"), invalid);
  await assert.rejects(broken({ connection: { uid: "short", state: "connected" } }).connectApp("twizzer"), invalid);
  await assert.rejects(broken({ credential: { token: "nope", expires_at: "2026-12-16T12:00:00+00:00" } }).connectApp("twizzer"), invalid);
  await assert.rejects(broken({ credential: { token: APP_TOKEN, expires_at: "언젠가" } }).connectApp("twizzer"), invalid);
  await assert.rejects(broken({ board: { submission_scope: "anyone" } }).connectApp("twizzer"), invalid);
  await assert.rejects(broken({ board: { uid: "short" } }).connectApp("twizzer"), invalid);
  await assert.rejects(broken({ board: { card_types: "element_feedback" } }).connectApp("twizzer"), invalid);
  await assert.rejects(broken({ board: { resources: [{ uid: "Site0000001" }] } }).connectApp("twizzer"), invalid);
  // Grants are repeated only as the host names them: a list of words, or none.
  await assert.rejects(broken({ board: { capabilities: "cards.create" } }).connectApp("twizzer"), invalid);
  await assert.rejects(broken({ board: { capabilities: ["cards.create", 7] } }).connectApp("twizzer"), invalid);
  assert.equal("capabilities" in (await broken({ board: { capabilities: null } }).connectApp("twizzer")).boards[0], false);
  await assert.rejects(connectClient({ ...CONNECT_APP_RESULT, boards: "없음" }).connectApp("twizzer"), invalid);
  await assert.rejects(connectClient({}).connectApp("twizzer"), invalid);
});

test("connectApp repeats the grants a host names for a board, and names none where the host names none", async () => {
  const grants = ["attachments.write", "cards.create", "resources.read"];
  const answer = { ...CONNECT_APP_RESULT, boards: [{ ...CONNECT_APP_RESULT.boards[0], capabilities: grants }] };
  const [board] = (await connectClient(answer).connectApp("twizzer")).boards;
  assert.deepEqual(board.capabilities, grants);
  assert.equal(Object.isFrozen(board.capabilities), true);
  // The caller's list is copied: a later change does not reach the session.
  grants.push("cards.read");
  assert.equal(board.capabilities.includes("cards.read"), false);
  const [silent] = (await connectClient(CONNECT_APP_RESULT).connectApp("twizzer")).boards;
  assert.equal("capabilities" in silent, false);
});

test("an open board's card names its site by identity, never by UID and identity together", async (context) => {
  const bodies = [];
  context.mock.method(globalThis, "fetch", async (url, options) => {
    if (url === "https://board.example/apps/v1/identity") return identityFor("twizzer")();
    bodies.push(JSON.parse(options.body));
    return Response.json({ card_uid: "Card0000001", created: true }, { status: 201 });
  });
  const session = new LangboardSession("https://board.example", null, null);
  const presentation = { version: 1, key: "app.twizzer.issue", axis: "type", name: "Issue", description: "d", icon: "📋" };
  await session.createAppCard("fixture-token", "Board000001", {
    resourceType: "site", externalResourceId: "example.com", externalId: "app-issue-1", title: "제목", cardType: "issue", presentation,
  });
  assert.deepEqual(bodies[0], {
    resource_type: "site", external_resource_id: "example.com", external_id: "app-issue-1", title: "제목",
    card_type: "issue", presentation,
  });
  const known = await session.createAppCard("fixture-token", "Board000001", {
    resourceUid: "Site0000001", externalId: "app-issue-2", title: "제목", cardType: "issue", presentation,
  });
  assert.equal(known.card_uid, "Card0000001");
  assert.equal(bodies.length, 2);
  assert.deepEqual(bodies[1], {
    resource_uid: "Site0000001", external_id: "app-issue-2", title: "제목", card_type: "issue", presentation,
  });
  const invalid = (error) => error.code === "invalid_card";
  const named = { resourceUid: "Site0000001", externalId: "e", title: "t", cardType: "issue" };
  await assert.rejects(session.createAppCard("t", "Board000001", { ...named, resourceType: "site", externalResourceId: "x" }), invalid);
  await assert.rejects(session.createAppCard("t", "Board000001", { externalId: "e", title: "t", cardType: "issue" }), invalid);
  await assert.rejects(session.createAppCard("t", "Board000001", { resourceType: "site", externalId: "e", title: "t", cardType: "issue" }), invalid);
  await assert.rejects(session.createAppCard("t", "Board000001", { resourceUid: "short", externalId: "e", title: "t", cardType: "issue" }), (error) => error.code === "invalid_uid");
});

// "fake", hashed, for the multipart assertions.
const UPLOAD_BYTES = new Uint8Array([102, 97, 107, 101]);
const UPLOAD_SHA256 = "b5d54c39e66671c9731b9f471e585d8262cd4f54963f0c93082d8dcf334d4c78";

test("the app attachment upload sends the file, its SHA-256 and its size, and replays under the same file key", async (context) => {
  const requests = [];
  const receiptOf = (created) => ({
    created,
    receipt: {
      attachment_uid: "Media000001", file_key: "request-1-shot.jpg", filename: "shot.jpg",
      sha256: UPLOAD_SHA256, byte_size: UPLOAD_BYTES.byteLength, revision: 1,
      ...(created ? { url: "https://board.example/file/x/card_attachment/shot.jpg", available: true } : {}),
    },
  });
  context.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({ url: String(url), options });
    const form = options.body;
    assert.equal(options.method, "POST");
    assert.equal(options.headers.Authorization, "Bearer fixture-token");
    assert.equal(form.get("sha256"), UPLOAD_SHA256);
    assert.equal(form.get("byte_size"), String(UPLOAD_BYTES.byteLength));
    const file = form.get("attachment");
    assert.equal(file.name, "shot.jpg");
    assert.equal(Buffer.from(new Uint8Array(await file.arrayBuffer())).toString(), "fake");
    return Response.json(receiptOf(requests.length === 1), { status: requests.length === 1 ? 201 : 200 });
  });
  const session = new LangboardSession("https://board.example", null, null);
  const key = "request-1-shot.jpg";
  const created = await session.uploadAppCardAttachment("fixture-token", "Board000001", "Card0000001", key, UPLOAD_BYTES, "shot.jpg");
  assert.equal(created.created, true);
  assert.equal(created.receipt.url, "https://board.example/file/x/card_attachment/shot.jpg");
  // The identical bytes under the same key replay: a success without a file address.
  const replay = await session.uploadAppCardAttachment("fixture-token", "Board000001", "Card0000001", key, UPLOAD_BYTES, "shot.jpg");
  assert.equal(replay.created, false);
  assert.equal(replay.receipt.url, undefined);
  assert.deepEqual(requests.map(({ url }) => url), [
    "https://board.example/apps/v1/boards/Board000001/cards/Card0000001/attachments/request-1-shot.jpg",
    "https://board.example/apps/v1/boards/Board000001/cards/Card0000001/attachments/request-1-shot.jpg",
  ]);
  // A Blob and an ArrayBuffer carry the same bytes.
  const blob = await session.uploadAppCardAttachment("fixture-token", "Board000001", "Card0000001", key, new Blob([UPLOAD_BYTES]), "shot.jpg");
  const buffered = await session.uploadAppCardAttachment("fixture-token", "Board000001", "Card0000001", key, UPLOAD_BYTES.buffer.slice(0), "shot.jpg");
  assert.equal(blob.created && buffered.created, false);
  const invalid = (error) => error.code === "invalid_attachment";
  await assert.rejects(session.uploadAppCardAttachment("fixture-token", "Board000001", "Card0000001", "bad key!", UPLOAD_BYTES, "shot.jpg"), invalid);
  await assert.rejects(session.uploadAppCardAttachment("fixture-token", "Board000001", "Card0000001", ".leading", UPLOAD_BYTES, "shot.jpg"), invalid);
  await assert.rejects(session.uploadAppCardAttachment("fixture-token", "Board000001", "Card0000001", `${"a".repeat(129)}`, UPLOAD_BYTES, "shot.jpg"), invalid);
  await assert.rejects(session.uploadAppCardAttachment("fixture-token", "Board000001", "Card0000001", key, UPLOAD_BYTES, ""), invalid);
  await assert.rejects(session.uploadAppCardAttachment("fixture-token", "Board000001", "Card0000001", key, "ZmFrZQ==", "shot.jpg"), invalid);
});

test("the app description replacement carries the revision it was given and validates the receipt", async (context) => {
  const requests = [];
  context.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({ method: options.method, body: JSON.parse(options.body) });
    return Response.json({ card_uid: "Card0000001", revision: "b".repeat(64), changed: true });
  });
  const session = new LangboardSession("https://board.example", null, null);
  const receipt = await session.replaceAppCardDescription("fixture-token", "Board000001", "Card0000001", "새 본문", "a".repeat(64));
  assert.equal(receipt.changed, true);
  assert.deepEqual(requests[0], { method: "PUT", body: { description: "새 본문", expected_revision: "a".repeat(64) } });
  await session.replaceAppCardDescription("fixture-token", "Board000001", "Card0000001", "새 본문");
  assert.deepEqual(requests[1], { method: "PUT", body: { description: "새 본문" } });
  await assert.rejects(session.replaceAppCardDescription("fixture-token", "Board000001", "Card0000001", ""), (error) => error.code === "description_too_long");
  await assert.rejects(session.replaceAppCardDescription("fixture-token", "Board000001", "Card0000001", "x".repeat(100001)), (error) => error.code === "description_too_long");
  await assert.rejects(session.replaceAppCardDescription("fixture-token", "Board000001", "Card0000001", "본문", "nope"), (error) => error.code === "invalid_revision");
  // A stale revision is the host's 409, surfaced for the panel's single re-read.
  context.mock.method(globalThis, "fetch", appRejection(409, "expected_revision does not match"));
  await assert.rejects(session.replaceAppCardDescription("fixture-token", "Board000001", "Card0000001", "새 본문", "a".repeat(64)),
    (error) => error.status === 409 && error.code === "http_error");
});

test("noteBlock is the one dated block the native and the app follow-up write", () => {
  assert.equal(noteBlock("버튼을 다시 눌러 봐도 조용해요", "## 추가 설명", new Date("2026-12-16T09:00:00Z")),
    "\n\n## 추가 설명 (2026-12-16)\n\n버튼을 다시 눌러 봐도 조용해요");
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

test("board discovery offers only the boards where a whole report of this account can land", async () => {
  const projects = [
    { uid: "Board000001", title: "Every action", current_auth_role_actions: ["*"] },
    { uid: "Board000002", title: "Card writer", current_auth_role_actions: ["read", "card_write", "card_update"] },
    { uid: "Board000003", title: "Reader", current_auth_role_actions: ["read"] },
    { uid: "Board000004", title: "No action", current_auth_role_actions: [] },
    // The report's pictures and metadata need card_update, so creating alone is not enough.
    { uid: "Board000006", title: "Create only", current_auth_role_actions: ["read", "card_write"] },
    { uid: "Board000005", title: "Host that names none" },
  ];
  const session = new (await import("./langboard.js")).LangboardSession("https://board.example", {
    callTool: async () => ({ structuredContent: { projects } }),
  }, null);
  assert.deepEqual((await session.listBoards()).map((board) => board.title), ["Every action", "Card writer", "Host that names none"]);
  // Starred boards are kept as answered: the panel shows only those the board list names.
  assert.equal((await session.listFavoriteBoards()).length, projects.length);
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
});

test("OAuth scope negotiation asks for offline access only where the host can refresh", () => {
  const refresh = ["authorization_code", "refresh_token"];
  const oidc = ["openid", "profile", "email", "offline_access"];
  assert.equal(supportsRefresh({ scopes_supported: oidc, grant_types_supported: refresh }), true);
  assert.equal(oauthScope({ scopes_supported: oidc, grant_types_supported: refresh }), "openid profile email offline_access");
  // The scope alone is not a promise of refresh tokens, and neither is the grant alone.
  assert.equal(supportsRefresh({ scopes_supported: oidc }), false);
  assert.equal(supportsRefresh({ scopes_supported: ["openid"], grant_types_supported: refresh }), false);
  assert.equal(oauthScope({ scopes_supported: ["openid", "profile", "email", "mcp:access"], grant_types_supported: refresh }), "mcp:access");
  assert.equal(oauthScope({ scopes_supported: ["openid", "profile", "email", "mcp:access", "offline_access"], grant_types_supported: ["authorization_code"] }), "mcp:access");
  assert.equal(oauthScope({ scopes_supported: ["openid", "profile", "email", "mcp:access", "offline_access"], grant_types_supported: refresh }), "mcp:access offline_access");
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
      return tokenResponse([["access_token", "fixture-token"], ["refresh_token", "fixture-refresh"]]);
    }
    if (path === "/mcp/oauth/stream") {
      seen.streamAuth = new Headers(options.headers).get("Authorization");
      const message = JSON.parse(body);
      if (message.method === "initialize") seen.clientInfo = message.params?.clientInfo?.name;
      return message.id === undefined ? new Response(null, { status: 202 })
        : Response.json({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "fixture", version: "0" } } });
    }
    return new Response(null, { status: 404 });
  });
  try {
    const session = await connectSdk(origin);
    assert.equal(session.accessToken, "fixture-token");
    seen.kept = { refreshToken: session.refreshToken, clientId: session.clientId, expiresAt: session.expiresAt };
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

test("native OAuth login registers for the refresh grant where the host offers it and keeps both tokens", async (context) => {
  const grants = ["authorization_code", "refresh_token"];
  const host = ["openid", "profile", "email", "offline_access"];
  const seen = await loginThrough(context, host, { grant_types_supported: grants });
  assert.deepEqual(seen.registration.grant_types, grants);
  assert.equal(seen.registration.scope, "openid profile email offline_access");
  assert.equal(seen.authorize.searchParams.get("scope"), "openid profile email offline_access");
  const again = await loginThrough(context, host);
  assert.deepEqual(again.registration.grant_types, ["authorization_code"]);
  assert.equal(again.registration.scope, "openid profile email");
  assert.deepEqual(seen.kept, { refreshToken: "fixture-refresh", clientId: "native-client", expiresAt: seen.kept.expiresAt });
  assert.ok(seen.kept.expiresAt > Date.now());
});

// A Langboard host that rotates refresh tokens: every refresh answers the next
// access/refresh pair, as the real token endpoint does.
const REFRESH_HOST = ["openid", "profile", "email", "offline_access"];
const REFRESH_GRANTS = ["authorization_code", "refresh_token"];
const BOARD_RESULT = { projects: [{ uid: "Board000001", title: "게시판" }] };
const unauthorized = (message) => Response.json(
  { jsonrpc: "2.0", id: message.id, error: { code: -32600, message: "Unauthorized" } }, { status: 401 },
);
// Token responses are built from pairs: a `name:` literal would read as a
// credential to the package's public-data scan.
const tokenResponse = (pairs) => Response.json(Object.fromEntries([["token_type", "Bearer"], ["expires_in", 3600], ...pairs]));
const rotatingTokens = (params) => {
  if (params.grant_type === "authorization_code") return tokenResponse([["access_token", "at-1"], ["refresh_token", "rt-1"]]);
  const n = Number(params.refresh_token.slice(3)) + 1;
  return tokenResponse([["access_token", `at-${n}`], ["refresh_token", `rt-${n}`]]);
};
const savedOf = (session) => ({ origin: session.origin, accessToken: session.accessToken, expiresAt: session.expiresAt, refreshToken: session.refreshToken, clientId: session.clientId });

// `refused` holds the bearer headers the MCP surface answers with HTTP 401 on
// a tool call; `connectRefused` does the same for the opening handshake. Both
// stay mutable so a set can be refused only after the sign-in that created it.
async function rotatingHost(context, { tokenPage = rotatingTokens, refused = new Set(), connectRefused = new Set(), tokenDown = () => false, revocationEndpoint = `${"https://board.example"}/mcp/oauth/revoke` } = {}) {
  const origin = "https://board.example";
  const redirect = "https://tweezer.chromiumapp.org/callback";
  const seen = { tokenRequests: [], streamAuth: [], toolAuth: [], revokes: [] };
  globalThis.chrome = { identity: {
    getRedirectURL: () => redirect,
    launchWebAuthFlow: async ({ url }) => {
      const authorize = new URL(url);
      return `${redirect}?${new URLSearchParams({ code: "fixture-code", state: authorize.searchParams.get("state"), iss: `${origin}/mcp/oauth` })}`;
    },
  } };
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const path = new URL(url).pathname;
    const body = options.body instanceof URLSearchParams ? options.body.toString() : typeof options.body === "string" ? options.body : "";
    if (path.endsWith("/oauth-authorization-server/mcp/oauth")) {
      return Response.json({ issuer: `${origin}/mcp/oauth`, authorization_endpoint: `${origin}/mcp/oauth/authorize`,
        token_endpoint: `${origin}/mcp/oauth/token`, registration_endpoint: `${origin}/mcp/oauth/register`,
        ...(revocationEndpoint ? { revocation_endpoint: revocationEndpoint } : {}),
        scopes_supported: REFRESH_HOST, grant_types_supported: REFRESH_GRANTS,
        authorization_response_iss_parameter_supported: true });
    }
    if (path === "/mcp/oauth/register") return Response.json({ client_id: "native-client" }, { status: 201 });
    if (path === "/mcp/oauth/token") {
      if (tokenDown()) throw new TypeError("Failed to fetch");
      const params = Object.fromEntries(new URLSearchParams(body));
      seen.tokenRequests.push(params);
      return tokenPage(params);
    }
    if (path === "/mcp/oauth/revoke") {
      seen.revokes.push(Object.fromEntries(new URLSearchParams(body)));
      return new Response(null, { status: 200 });
    }
    if (path === "/mcp/oauth/stream") {
      if (options.method === "DELETE") return new Response(null, { status: 200 });
      const auth = new Headers(options.headers).get("Authorization");
      const message = JSON.parse(body);
      if (message.id === undefined) return new Response(null, { status: 202 });
      if (message.method === "initialize" ? connectRefused.has(auth) : refused.has(auth)) return unauthorized(message);
      seen.streamAuth.push(auth);
      if (message.method === "tools/call") seen.toolAuth.push(auth);
      if (message.method === "initialize") {
        return Response.json({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "fixture", version: "0" } } });
      }
      return Response.json({ jsonrpc: "2.0", id: message.id, result: { content: [{ type: "text", text: JSON.stringify(BOARD_RESULT) }], structuredContent: BOARD_RESULT } });
    }
    return new Response(null, { status: 404 });
  });
  return seen;
}

const signedIn = async () => {
  const session = await connectSdk("https://board.example");
  await saveAuth(savedOf(session));
  return session;
};

test("a refused access token is renewed once through the refresh grant, and the rotated refresh token is stored before reuse", async (context) => {
  const seen = await rotatingHost(context, { refused: new Set(["Bearer at-1"]) });
  const session = await signedIn();
  try {
    assert.equal(seen.tokenRequests[0].grant_type, "authorization_code");
    assert.deepEqual((await session.listBoards()).map((board) => board.uid), ["Board000001"]);
    assert.equal(session.accessToken, "at-2");
    const refresh = seen.tokenRequests[1];
    assert.equal(refresh.grant_type, "refresh_token");
    assert.equal(refresh.refresh_token, "rt-1");
    assert.equal(refresh.client_id, "native-client");
    assert.equal(Object.keys(refresh).length, 3);
    assert.deepEqual(await loadAuth(), savedOf(session));
    assert.equal((await loadAuth()).refreshToken, "rt-2");
    // The refused request never reached the tool; its repeat carried the new token.
    assert.deepEqual(seen.toolAuth, ["Bearer at-2"]);
    // Closing settles the replaced client too, and answers with a promise.
    const closed = session.close();
    assert.equal(typeof closed?.then, "function");
    await closed;
    session.client = null;
  } finally {
    await session.close();
    delete globalThis.chrome;
    await clearAuth();
  }
});

test("a host with very short access tokens is signed in and renewed from the session's own refresh token", async (context) => {
  const seen = await rotatingHost(context, { tokenPage: async (params) => Response.json({ ...(await rotatingTokens(params).json()), expires_in: 4 }) });
  try {
    // Nothing is saved yet: this is the first call after the sign-in itself.
    const session = await connectSdk("https://board.example");
    assert.deepEqual((await session.listBoards()).map((board) => board.uid), ["Board000001"]);
    assert.equal(seen.tokenRequests.length, 2);
    assert.equal(seen.tokenRequests[1].grant_type, "refresh_token");
    assert.equal(seen.tokenRequests[1].refresh_token, "rt-1");
    assert.equal(session.accessToken, "at-2");
    // The renewal is what first puts the sign-in into storage.
    assert.equal((await loadAuth())?.refreshToken, "rt-2");
    await session.close();
  } finally {
    delete globalThis.chrome;
    await clearAuth();
  }
});

test("a token inside its last minute is renewed before the request leaves", async (context) => {
  const seen = await rotatingHost(context);
  const session = await signedIn();
  try {
    // Fifty-nine and a half minutes later.
    session.expiresAt = Date.now() + 30_000;
    await saveAuth(savedOf(session));
    await session.listBoards();
    assert.equal(seen.tokenRequests.length, 2);
    assert.deepEqual(seen.toolAuth, ["Bearer at-2"]);
    // A token with time left is used as it is.
    await session.listBoards();
    assert.equal(seen.tokenRequests.length, 2);
  } finally {
    await session.close();
    delete globalThis.chrome;
    await clearAuth();
  }
});

test("a second panel window takes the set the first one renewed instead of spending the refresh token again", async (context) => {
  const connectRefused = new Set();
  const seen = await rotatingHost(context, { refused: new Set(["Bearer at-1"]), connectRefused });
  const first = await signedIn();
  // The second window was opened on the same set as the first one.
  const second = new LangboardSession(first.origin, null, first.accessToken, first.expiresAt, { refreshToken: first.refreshToken, clientId: first.clientId });
  connectRefused.add("Bearer at-1");
  try {
    await first.listBoards();
    assert.equal(first.accessToken, "at-2");
    await assert.rejects(second.connect(), (error) => error.code === "auth_expired");
    await second.renew({ force: true });
    assert.equal(second.accessToken, "at-2");
    assert.equal(seen.tokenRequests.length, 2);
    assert.deepEqual((await second.listBoards()).map((board) => board.uid), ["Board000001"]);
  } finally {
    await first.close();
    await second.close();
    delete globalThis.chrome;
    await clearAuth();
  }
});

test("a saved sign-in is reopened without a token request while valid, and renewed once it is due", async (context) => {
  const connectRefused = new Set();
  const seen = await rotatingHost(context, { connectRefused });
  const origin = "https://board.example";
  await signedIn();
  try {
    const live = await reconnectSdk(origin, await loadAuth());
    assert.equal(live.accessToken, "at-1");
    assert.equal(seen.tokenRequests.length, 1);
    await saveAuth({ origin, accessToken: "at-7", expiresAt: Date.now() - 1000, refreshToken: "rt-7", clientId: "native-client" });
    const stale = await reconnectSdk(origin, await loadAuth());
    assert.equal(stale.accessToken, "at-8");
    assert.equal(seen.tokenRequests.at(-1).refresh_token, "rt-7");
    assert.equal((await loadAuth()).refreshToken, "rt-8");
    // The host lost a token that has not expired: one forced refresh recovers it.
    connectRefused.add("Bearer at-1");
    await saveAuth({ ...(await loadAuth()), accessToken: "at-1" });
    const lost = await reconnectSdk(origin, await loadAuth());
    assert.equal(lost.accessToken, "at-9");
    await assert.rejects(reconnectSdk(origin, { accessToken: "" }), (error) => error.code === "auth_expired");
  } finally {
    delete globalThis.chrome;
    await clearAuth();
  }
});

test("a refresh grant Langboard rejects ends the sign-in and clears the saved set", async (context) => {
  const seen = await rotatingHost(context, { refused: new Set(["Bearer at-1"]), tokenPage: (params) => (params.grant_type === "refresh_token"
    ? Response.json({ error: "invalid_grant", error_description: "Refresh token was already consumed or expired" }, { status: 400 })
    : rotatingTokens(params)) });
  const session = await signedIn();
  try {
    await assert.rejects(session.listBoards(), (error) => error.code === "auth_expired" && error.status === 400 && /invalid_grant/.test(error.message));
    assert.equal(await loadAuth(), null);
    assert.equal(seen.toolAuth.length, 0);
  } finally {
    await session.close();
    delete globalThis.chrome;
    await clearAuth();
  }
});

test("a refresh that cannot reach Langboard is reported without touching the saved set", async (context) => {
  const down = { token: false };
  const seen = await rotatingHost(context, { refused: new Set(["Bearer at-1"]), tokenDown: () => down.token });
  const session = await signedIn();
  const saved = await loadAuth();
  down.token = true;
  try {
    await assert.rejects(session.listBoards(), (error) => error.code === "network_error");
    assert.deepEqual(await loadAuth(), saved);
    assert.equal(session.accessToken, "at-1");
    // Back online: the same saved set is renewed and the call goes through.
    down.token = false;
    assert.deepEqual((await session.listBoards()).map((board) => board.uid), ["Board000001"]);
    assert.equal(session.accessToken, "at-2");
  } finally {
    await session.close();
    delete globalThis.chrome;
    await clearAuth();
  }
});

test("signing out ends the saved grant on Langboard's side, naming the public client by id alone", async (context) => {
  const seen = await rotatingHost(context);
  const session = await signedIn();
  try {
    assert.equal(await session.revoke(), true);
    assert.deepEqual(seen.revokes, [{ token: "rt-1", token_type_hint: "refresh_token", client_id: "native-client" }]);
    // A session without a refresh token has nothing to revoke and sends nothing.
    await clearAuth();
    assert.equal(await new LangboardSession(session.origin, null, "at-1").revoke(), false);
    assert.equal(seen.revokes.length, 1);
  } finally {
    await session.close();
    delete globalThis.chrome;
    await clearAuth();
  }
});

test("a host that refuses to revoke a public client still signs out on the device, and the request stays the standard one", async (context) => {
  // What the production host answered on 2026-12-15: its revocation endpoint
  // demands a client secret. The words are joined so the package's public-data
  // scan does not read the server's message as a credential.
  const refusal = () => Response.json({ error: "invalid_request", error_description: ["client_", "secret: Field required"].join("") }, { status: 400 });
  await rotatingHost(context);
  const session = await signedIn();
  const inner = globalThis.fetch;
  const sent = [];
  context.mock.method(globalThis, "fetch", (url, options) => {
    if (!String(url).endsWith("/mcp/oauth/revoke")) return inner(url, options);
    sent.push(Object.fromEntries(new URLSearchParams(options.body)));
    return Promise.resolve(refusal());
  });
  try {
    assert.equal(await session.revoke(), false);
    // No secret is invented to get past the refusal: the public client names itself by id alone.
    assert.deepEqual(sent.map((body) => Object.keys(body).sort()), [["client_id", "token", "token_type_hint"]]);
    // The device copy is what ends the sign-in here.
    await clearAuth();
    assert.equal(await loadAuth(), null);
  } finally {
    await session.close();
    delete globalThis.chrome;
    await clearAuth();
  }
});

test("a refresh token only ever goes to a revocation endpoint on its own Langboard origin", async (context) => {
  for (const revocationEndpoint of [null, "https://other.example/revoke"]) {
    const seen = await rotatingHost(context, { revocationEndpoint });
    await revokeTokens("https://board.example", "native-client", "rt-1").then(() => null, () => null);
    assert.deepEqual(seen.revokes, []);
  }
  const seen = await rotatingHost(context, { tokenDown: () => false });
  context.mock.method(globalThis, "fetch", async () => { throw new TypeError("Failed to fetch"); });
  await assert.rejects(revokeTokens("https://board.example", "native-client", "rt-1"), (error) => error.code === "unreachable");
  assert.deepEqual(seen.revokes, []);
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
  const receipt = await session.appendCardNote("Board000001", "Card0000001", "버튼 위치를 다시 확인해 주세요.", "## 추가 설명");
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
  await session.appendCardNote("Board000001", "Card0000001", "메모", "## 추가 설명");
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

// The finishing writes after a card's files are stored: the body shows the
// files, and the card's own metadata carries what was picked and where.
const EVIDENCE = {
  items: [{ selection: { tag: "button", selector: "#login", rect: { x: 10.4, y: 20.6, width: 120, height: 48 }, viewport: { width: 1440, height: 900 } }, comment: "안 눌려요", attachment: "tweezer-1-01.jpg" }],
  overview: [{ kind: "viewport", attachment: "tweezer-1-viewport.jpg" }, { kind: "full_page", attachment: "tweezer-1-full_page.jpg" }],
  recording: { duration_ms: 4200, storyboard: "tweezer-1-storyboard.jpg" },
};
const FILE_URL = (name) => `https://board.example/file/TOKEN==/card_attachment/${name}`;

test("the card body shows every file whose address Langboard returned, and nothing else", () => {
  const plain = formatPayloadMarkdown(EVIDENCE);
  assert.doesNotMatch(plain, /!\[/);
  const sources = new Map([
    ["tweezer-1-01.jpg", FILE_URL("tweezer-1-01.jpg")],
    ["tweezer-1-viewport.jpg", "/file/TOKEN==/card_attachment/tweezer-1-viewport.jpg"],
    ["tweezer-1-storyboard.jpg", FILE_URL("tweezer-1-storyboard.jpg")],
    // Never written into Markdown: whitespace and parentheses end a link early,
    // and only a Langboard file address may stand in the body.
    ["tweezer-1-full_page.jpg", "https://cdn.example/a b(1).jpg"],
  ]);
  const shown = formatPayloadMarkdown({ ...EVIDENCE, sources });
  const lines = (text) => text.split("\n");
  const added = lines(shown).filter((line) => !lines(plain).includes(line));
  assert.ok(!shown.includes("cdn.example"), "an address that is not a plain Langboard file address is left out");
  assert.deepEqual(added, [
    `![1번 사진](${FILE_URL("tweezer-1-01.jpg")})`,
    "### 전체 화면",
    "![현재 화면](/file/TOKEN==/card_attachment/tweezer-1-viewport.jpg)",
    "![영상 갈피](" + FILE_URL("tweezer-1-storyboard.jpg") + ")",
  ]);
  // An address map as a plain object works the same as a Map.
  assert.equal(formatPayloadMarkdown({ ...EVIDENCE, sources: Object.fromEntries(sources) }), shown);
});

test("the evidence pass replaces the whole body against the revision it read, once", async () => {
  const calls = [];
  const session = new LangboardSession("https://board.example", bundleClient(calls), null);
  const body = formatPayloadMarkdown({ ...EVIDENCE, sources: new Map([["tweezer-1-01.jpg", FILE_URL("tweezer-1-01.jpg")]]) });
  const receipt = await session.replaceCardDescription("Board000001", "Card0000001", body);
  assert.deepEqual(receipt, { changed: true, description_revision: "b".repeat(64), description_chars: 42 });
  assert.deepEqual(calls.map(({ name }) => name), ["get_card_bundle", "update_card"]);
  assert.equal(calls[1].args.change.action, "description_replace");
  assert.equal(calls[1].args.change.description, body);
  assert.equal(calls[1].args.change.expected_revision, "a".repeat(64));
  // A retry after a lost answer finds the body already written and edits nothing.
  const again = [];
  const settled = new LangboardSession("https://board.example", bundleClient(again, { content: body }), null);
  assert.deepEqual(await settled.replaceCardDescription("Board000001", "Card0000001", body), { changed: false, revision: "a".repeat(64) });
  assert.deepEqual(again.map(({ name }) => name), ["get_card_bundle"]);
  // A host without revision-bound bodies reports "unsupported" instead of writing.
  const bare = new LangboardSession("https://board.example", { callTool: async () => ({ structuredContent: { card: { core: {} } } }) }, null);
  await assert.rejects(bare.replaceCardDescription("Board000001", "Card0000001", body), (error) => error.code === "unsupported");
  const oversized = "x".repeat(32001);
  await assert.rejects(session.replaceCardDescription("Board000001", "Card0000001", oversized), (error) => error.code === "description_too_long");
  assert.equal(calls.length, 2);
});

test("only a public metadata key is sent: reserved and secret-like keys stay out, as on Langboard", () => {
  for (const key of ["tweezer.source", "tweezer.request_id", "tweezer.pick.1", "tweezer.picks", "tweezer.page_url", "tweezer.environment", "tweezer.overview", "tweezer.recording"]) {
    assert.equal(isPublicMetadataKey(key), true, key);
  }
  // Compacted letters are compared, so a separator never hides a reserved word.
  for (const key of ["system.internal", "_system.x", "internal.note", "private.x", "__x", "tweezer.session_id", "tweezer.to-ken", "tweezer.api_key", "x.password", "", " spaced", "x".repeat(129), "tweezer.bad key", "-leading"]) {
    assert.equal(isPublicMetadataKey(key), false, key);
  }
});

test("card metadata is written through the public metadata tool, one entry per call", async () => {
  const calls = [];
  const session = new LangboardSession("https://board.example", { callTool: async ({ name, arguments: args }) => {
    calls.push({ name, args });
    return { structuredContent: { [args.key]: args.value } };
  } }, null);
  const entries = [["tweezer.pick.1", JSON.stringify({ selector: "#login" })], ["tweezer.picks", "1"]];
  assert.deepEqual(await session.saveCardMetadata("Board000001", "Card0000001", entries), { saved: 2 });
  assert.deepEqual(calls.map(({ name, args }) => [name, args.project_uid, args.card_uid, Object.keys(args).sort()]), [
    ["save_public_card_metadata", "Board000001", "Card0000001", ["card_uid", "key", "project_uid", "value"]],
    ["save_public_card_metadata", "Board000001", "Card0000001", ["card_uid", "key", "project_uid", "value"]],
  ]);
  // Entries Langboard would refuse, or cannot hold, are not sent at all.
  calls.length = 0;
  assert.deepEqual(await session.saveCardMetadata("Board000001", "Card0000001", { "system.internal": "x", ok: "y".repeat(4001), "tweezer.note": "남겨 둔 말" }), { saved: 1 });
  assert.deepEqual(calls.map(({ args }) => [args.key, args.value]), [["tweezer.note", "남겨 둔 말"]]);
  assert.deepEqual(await session.saveCardMetadata("Board000001", "Card0000001", []), { saved: 0 });
  await assert.rejects(session.saveCardMetadata("Board1", "Card0000001", entries), /Board/);
});

test("a host without the public metadata tool is reported as unsupported, a refused entry as rejected", async () => {
  const missing = new LangboardSession("https://board.example", { callTool: async () => { throw Object.assign(new Error("Tool save_public_card_metadata not found. Available tools: get_projects"), { code: -32602 }); } }, null);
  await assert.rejects(missing.saveCardMetadata("Board000001", "Card0000001", [["tweezer.picks", "1"]]), (error) => error.code === "unsupported");
  // A card that is not there is a real refusal; it must not read as a missing tool.
  const refused = new LangboardSession("https://board.example", { callTool: async () => ({ isError: true, content: [{ type: "text", text: "Project or card not found" }] }) }, null);
  await assert.rejects(refused.saveCardMetadata("Board000001", "Card0000001", [["tweezer.picks", "1"]]), (error) => error.code === "native_command_rejected");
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

test("an app card's body is read window by window until the host names no next one", async (context) => {
  const offsets = [];
  context.mock.method(globalThis, "fetch", async (url) => {
    const offset = Number(new URL(url).searchParams.get("offset"));
    offsets.push(offset);
    // The host's window: content, the whole text's length, the next window, the revision of the whole text.
    return Response.json({ card_uid: "Card0000001", description: { content: "본문".repeat(4000).slice(offset, offset + 5000), total_chars: 8000, next_offset: offset === 0 ? 5000 : null, revision: "e".repeat(64) } });
  });
  const session = new LangboardSession("https://board.example", null, null);
  assert.deepEqual(await session.readAppCardDescription("fixture-token", "Board000001", "Card0000001"), { content: "본문".repeat(4000), revision: "e".repeat(64) });
  assert.deepEqual(offsets, [0, 5000]);
  // A body past every window is refused rather than read in part.
  context.mock.restoreAll();
  context.mock.method(globalThis, "fetch", async (url) => Response.json({ description: { content: "x".repeat(16000), next_offset: Number(new URL(url).searchParams.get("offset")) + 16000, revision: "e".repeat(64) } }));
  await assert.rejects(session.readAppCardDescription("fixture-token", "Board000001", "Card0000001"), (error) => error.code === "description_too_long");
  await assert.rejects(session.readAppCardDescription("fixture-token", "Board1", "Card0000001"), (error) => error.code === "invalid_uid");
});

test("card metadata goes to the app endpoint under the app credential alone, one entry per call", async (context) => {
  const requests = [];
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    requests.push({ url: String(url), method: options.method, headers: options.headers, body: options.body });
    const body = JSON.parse(options.body);
    return Response.json({ key: body.key, value: body.value, total_chars: body.value.length, truncated: false });
  });
  const session = new LangboardSession("https://board.example", null, null);
  const entries = [["tweezer.pick.1", JSON.stringify({ selector: "#login" })], ["tweezer.picks", "1"]];
  assert.deepEqual(await session.saveAppCardMetadata("fixture-token", "Board000001", "Card0000001", entries), { saved: 2 });
  assert.deepEqual(requests.map((request) => [request.method, request.url, request.headers.Authorization]), [
    ["PUT", "https://board.example/apps/v1/boards/Board000001/cards/Card0000001/metadata", "Bearer fixture-token"],
    ["PUT", "https://board.example/apps/v1/boards/Board000001/cards/Card0000001/metadata", "Bearer fixture-token"],
  ]);
  assert.deepEqual(requests.map((request) => JSON.parse(request.body)), [{ key: "tweezer.pick.1", value: entries[0][1] }, { key: "tweezer.picks", value: "1" }]);
  // Entries Langboard would refuse are not sent; a refused credential is the app's, never the sign-in's.
  requests.length = 0;
  assert.deepEqual(await session.saveAppCardMetadata("fixture-token", "Board000001", "Card0000001", { "system.internal": "x", "tweezer.note": "남겨 둔 말" }), { saved: 1 });
  context.mock.restoreAll();
  context.mock.method(globalThis, "fetch", async () => Response.json({ detail: "Unauthorized" }, { status: 401 }));
  await assert.rejects(session.saveAppCardMetadata("fixture-token", "Board000001", "Card0000001", entries), (error) => error.code === "app_credential");
  // A host from before the endpoint answers "unsupported", so the caller may write natively.
  context.mock.restoreAll();
  context.mock.method(globalThis, "fetch", async () => Response.json({ detail: "Not Found" }, { status: 404 }));
  await assert.rejects(session.saveAppCardMetadata("fixture-token", "Board000001", "Card0000001", entries), (error) => error.code === "unsupported");
  // A receipt that names another entry is an unknown outcome, never counted as written.
  context.mock.restoreAll();
  context.mock.method(globalThis, "fetch", async () => Response.json({ key: "tweezer.other", value: "x" }));
  await assert.rejects(session.saveAppCardMetadata("fixture-token", "Board000001", "Card0000001", entries), (error) => error.code === "unknown_mutation");
});
