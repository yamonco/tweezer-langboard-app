import assert from "node:assert/strict";
import { test } from "node:test";
import { apiOrigin, deriveUiOrigin, findAttachment, formatFeedbackMarkdown, LangboardError, LangboardSession, normalizeApiAddress, TWEEZER_CARD_PRESENTATION } from "./langboard.js";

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

test("resource reads expose HTTP 401 so the panel can preserve the draft", async (context) => {
  context.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify({ detail: "token expired" }), {
    status: 401,
    headers: { "content-type": "application/json" },
  }));
  const session = new LangboardSession("https://board.example", null, null);
  await assert.rejects(
    session.listResources("expired-token", "Board000001"),
    (error) => error.code === "auth_expired" && error.status === 401,
  );
});

test("app card retries retain the same external identity and API destination", async (context) => {
  const bodies = [];
  context.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://board.example/apps/v1/boards/Board000001/cards");
    assert.equal(options.redirect, "error");
    assert.equal(options.method, "POST");
    assert.equal(options.headers.Authorization, "Bearer fixture");
    bodies.push(JSON.parse(options.body));
    return Response.json({ card_uid: "Card0000001", created: bodies.length === 1 });
  });
  const issue = { external_id: "fixture-issue", resource_uid: "Site0000001", title: "Sample", card_type: "element_feedback", presentation: TWEEZER_CARD_PRESENTATION };
  const session = new LangboardSession("https://board.example", null, null);
  assert.equal((await session.createAppCard("fixture", "Board000001", issue)).card_uid, "Card0000001");
  assert.equal((await session.createAppCard("fixture", "Board000001", issue)).card_uid, "Card0000001");
  assert.deepEqual(bodies, [issue, issue]);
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

test("app card creation preserves the stable identity and sends only the app credential", async (context) => {
  let request;
  context.mock.method(globalThis, "fetch", async (url, options) => {
    request = { url, options };
    return Response.json({ card_uid: "Card0000001", created: true, receipt_uid: "Receipt00001" }, { status: 201 });
  });
  const session = new LangboardSession("https://board.example", null, null);
  const receipt = await session.createAppCard("fixture-token", "Board000001", {
    resource_uid: "Site0000001", external_id: "tweezer-issue-1", title: "Selected element",
    description: "Details", card_type: "element_feedback",
  });
  assert.equal(receipt.card_uid, "Card0000001");
  assert.equal(request.options.headers.Authorization, "Bearer fixture-token");
  assert.deepEqual(JSON.parse(request.options.body), {
    resource_uid: "Site0000001", external_id: "tweezer-issue-1", title: "Selected element",
    description: "Details", card_type: "element_feedback",
  });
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

test("formatFeedbackMarkdown produces readable Markdown instead of raw JSON", () => {
  const md = formatFeedbackMarkdown({
    feedback: "버튼 정렬이 어긋납니다.",
    selection: {
      tag: "button",
      selector: "#save-btn",
      text: "저장하기",
      url: "https://app.example/settings",
      page_title: "설정",
      rect: { x: 120, y: 340, width: 88, height: 36 },
      viewport: { width: 1440, height: 900 },
    },
    actions: [{ at: "2026-12-11T04:00:00.000Z", type: "click", tag: "button", name: "#save-btn" }],
  });
  assert.match(md, /버튼 정렬이 어긋납니다\./);
  assert.match(md, /### 대상 요소/);
  assert.match(md, /#save-btn/);
  assert.match(md, /88×36px/);
  assert.match(md, /### 사용자 흐름 로그/);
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
