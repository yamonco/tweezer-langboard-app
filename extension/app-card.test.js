import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { writeCardMetadata, writeFinalBody } from "./app-card.js";
import { cardMetadata, draftDescription } from "./panel-draft.js";
import { LangboardError, LangboardSession, noteBlock } from "./langboard.js";

const BOARD = "Board000001";
const CARD = "Card0000001";
const TOKEN = `lbac_${"a".repeat(43)}`;
const REPORT = { board: BOARD, card: CARD, description: "처음 본문" };

// A card as Langboard holds it, behind the app endpoints and with their ways:
// the body is read in windows of 16,000 characters, its revision is the hash
// of the whole text, a write against another revision is refused with 409, and
// a write of the text already there changes nothing.
const WINDOW = 16000;
const revisionOf = (content) => createHash("sha256").update(JSON.stringify(content)).digest("hex");

function hostCard(context, content, { metadataEndpoint = true, refuseMetadata = false } = {}) {
  const card = { content, metadata: {}, calls: [] };
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const { pathname, searchParams } = new URL(url);
    const method = options.method ?? "GET";
    card.calls.push({ method, path: pathname, search: searchParams.toString() });
    const under = `/apps/v1/boards/${BOARD}/cards/${CARD}`;
    if (method === "GET" && pathname === under) {
      const offset = Number(searchParams.get("offset") ?? 0);
      const limit = Number(searchParams.get("limit") ?? WINDOW);
      const end = offset + limit;
      return Response.json({ card_uid: CARD, title: "Selected element", description: {
        content: card.content.slice(offset, end), format: "markdown", total_chars: card.content.length,
        next_offset: end < card.content.length ? end : null, revision: revisionOf(card.content),
      } });
    }
    if (method === "PUT" && pathname === `${under}/description`) {
      const body = JSON.parse(options.body);
      if (body.expected_revision !== undefined && body.expected_revision !== revisionOf(card.content)) {
        return Response.json({ detail: "conflict" }, { status: 409 });
      }
      if (card.content === body.description) return Response.json({ card_uid: CARD, revision: revisionOf(card.content), changed: false });
      card.content = body.description;
      return Response.json({ card_uid: CARD, revision: revisionOf(card.content), changed: true });
    }
    if (method === "PUT" && pathname === `${under}/metadata`) {
      if (!metadataEndpoint) return Response.json({ detail: "Not Found" }, { status: 404 });
      if (refuseMetadata) return Response.json({ detail: "denied" }, { status: 403 });
      const body = JSON.parse(options.body);
      card.metadata[body.key] = body.value;
      return Response.json({ key: body.key, value: body.value, total_chars: body.value.length, truncated: false });
    }
    throw new Error(`unexpected request ${method} ${pathname}`);
  });
  return card;
}

const SESSION = () => new LangboardSession("https://board.example", null, null);

test("a body longer than one window is read whole, and a note appended to it keeps every part", async (context) => {
  // Four picks of the 0.7 layout already run past one window; the tail holds the last pick's facts and the last picture.
  const head = "앞".repeat(WINDOW - 10);
  const middle = "중".repeat(WINDOW);
  const tail = "\n\n![전체 화면](https://board.example/file/full_page.jpg)";
  const card = hostCard(context, head + middle + tail);
  const session = SESSION();
  const body = await session.readAppCardDescription(TOKEN, BOARD, CARD);
  assert.equal(body.content, head + middle + tail);
  assert.equal(body.revision, revisionOf(card.content));
  assert.deepEqual(card.calls.map((call) => call.search), ["offset=0&limit=16000", "offset=16000&limit=16000", "offset=32000&limit=16000"]);

  // The follow-up note, written the way composer.js writes it: the whole body and the dated block.
  const note = noteBlock("버튼 위치를 다시 확인해 주세요.", "## 추가 설명", new Date("2026-12-29T00:00:00Z"));
  await session.replaceAppCardDescription(TOKEN, BOARD, CARD, body.content + note, body.revision);
  assert.equal(card.content, head + middle + tail + note);
  assert.ok(card.content.endsWith(tail + note), "the last picture is still on the card, before the note");
});

test("a body read in windows is not trusted when it changed under the read, and a window that does not advance is refused", async (context) => {
  let content = "a".repeat(WINDOW + 5);
  context.mock.method(globalThis, "fetch", async (url) => {
    const offset = Number(new URL(url).searchParams.get("offset"));
    if (offset === WINDOW) content = "b".repeat(WINDOW + 5);
    return Response.json({ description: { content: content.slice(offset, offset + WINDOW), next_offset: offset === 0 ? WINDOW : null, revision: revisionOf(content) } });
  });
  await assert.rejects(SESSION().readAppCardDescription(TOKEN, BOARD, CARD), (error) => error.code === "conflict");

  context.mock.restoreAll();
  context.mock.method(globalThis, "fetch", async () => Response.json({ description: { content: "a".repeat(10), next_offset: 0, revision: "a".repeat(64) } }));
  await assert.rejects(SESSION().readAppCardDescription(TOKEN, BOARD, CARD), (error) => error.code === "invalid_card");
});

test("a host that binds no revision to an app card's body answers null", async (context) => {
  context.mock.method(globalThis, "fetch", async () => Response.json({ card_uid: CARD, description: { content: "본문", format: "markdown" } }));
  assert.equal(await SESSION().readAppCardDescription(TOKEN, BOARD, CARD), null);
});

// The session as the finishing writes see it: what each call was given and what it answers.
function fakeSession({ content = REPORT.description, onReplace, onAppMetadata, onNativeMetadata } = {}) {
  const calls = [];
  let current = content;
  const replace = async (_token, _board, _card, text, revision) => {
    calls.push({ write: text, revision });
    if (onReplace) return onReplace(text, revision, (next) => { current = next; });
    if (revision !== undefined && revision !== revisionOf(current)) throw new LangboardError("conflict", { status: 409 });
    current = text;
    return { card_uid: CARD, revision: revisionOf(current), changed: true };
  };
  return {
    calls,
    readAppCardDescription: async () => (current === null ? null : { content: current, revision: revisionOf(current) }),
    replaceAppCardDescription: replace,
    saveAppCardMetadata: async (_token, _board, _card, entries) => {
      calls.push({ appMetadata: entries });
      return onAppMetadata ? onAppMetadata(entries) : { saved: entries.length };
    },
    saveCardMetadata: async (_board, _card, entries) => {
      calls.push({ nativeMetadata: entries });
      return onNativeMetadata ? onNativeMetadata(entries) : { saved: entries.length };
    },
  };
}

test("the final body is written once, against the revision of the body just read", async () => {
  const initial = "a".repeat(40000);
  const session = fakeSession({ content: initial });
  const report = { ...REPORT, description: initial };
  const finalBody = `${report.description} ![사진](https://board.example/1.jpg)`;
  assert.equal(await writeFinalBody({ session, app: { token: TOKEN }, report, finalBody }), "written");
  assert.deepEqual(session.calls.map((call) => [call.write, call.revision]), [[finalBody, revisionOf("a".repeat(40000))]]);
});

test("a final body that is already on the card is left alone, and one that lost a race is read and written once more", async () => {
  const done = fakeSession({ content: "final" });
  assert.equal(await writeFinalBody({ session: done, app: { token: TOKEN }, report: REPORT, finalBody: "final" }), "kept");
  assert.deepEqual(done.calls, []);

  // Another hand touched the card between the read and the write; it is the initial text still, so it is written again.
  let raced = false;
  const race = fakeSession({ onReplace: (text, revision, set) => {
    if (!raced) { raced = true; throw new LangboardError("conflict", { status: 409 }); }
    set(text);
    return { card_uid: CARD, revision: revisionOf(text), changed: true };
  } });
  assert.equal(await writeFinalBody({ session: race, app: { token: TOKEN }, report: REPORT, finalBody: "final" }), "written");
  assert.equal(race.calls.filter((call) => call.write).length, 2);

  // Somebody else wrote the body in that moment: their text stays, and nothing is written.
  let foreign = false;
  const edited = fakeSession({ onReplace: async () => {
    foreign = true;
    throw new LangboardError("conflict", { status: 409 });
  } });
  const session = { ...edited, readAppCardDescription: async () => (foreign ? { content: "다른 사람이 쓴 본문", revision: "c".repeat(64) } : { content: REPORT.description, revision: "d".repeat(64) }) };
  assert.equal(await writeFinalBody({ session, app: { token: TOKEN }, report: REPORT, finalBody: "final" }), "stopped");
  assert.equal(edited.calls.filter((call) => call.write).length, 1);
});

test("a host without revision-bound app bodies leaves the files as plain attachments and says so", async () => {
  const session = { ...fakeSession(), readAppCardDescription: async () => null };
  assert.equal(await writeFinalBody({ session, app: { token: TOKEN }, report: REPORT, finalBody: "final" }), "unbound");
  assert.deepEqual(session.calls, []);
});

test("the card's own metadata goes through the app connection, and natively only where that way is closed", async () => {
  const entries = [["tweezer.picks", "1"], ["tweezer.pick.1", "{}"]];
  const app = fakeSession();
  assert.equal(await writeCardMetadata({ session: app, app: { token: TOKEN }, report: REPORT, entries }), "app");
  assert.deepEqual(app.calls, [{ appMetadata: entries }]);

  // A host from before the endpoint, or a board that refuses the app there: the native session carries the same entries.
  for (const answer of [() => { throw new LangboardError("unsupported", { code: "unsupported" }); }, () => { throw new LangboardError("denied", { code: "app_denied", status: 403 }); }]) {
    const session = fakeSession({ onAppMetadata: answer });
    assert.equal(await writeCardMetadata({ session, app: { token: TOKEN }, report: REPORT, entries }), "native");
    assert.deepEqual(session.calls.map((call) => Object.keys(call)[0]), ["appMetadata", "nativeMetadata"]);
  }
  // Neither way: the card stands with its pictures, and the answer says its facts are missing.
  const none = fakeSession({ onAppMetadata: () => { throw new LangboardError("unsupported", { code: "unsupported" }); }, onNativeMetadata: () => { throw new LangboardError("refused", { code: "native_command_rejected" }); } });
  assert.equal(await writeCardMetadata({ session: none, app: { token: TOKEN }, report: REPORT, entries }), "none");
  // A refused credential has run nothing: it is handed back for the renewal and the repeat.
  const refused = fakeSession({ onAppMetadata: () => { throw new LangboardError("rejected", { code: "app_credential", status: 401 }); } });
  await assert.rejects(writeCardMetadata({ session: refused, app: { token: TOKEN }, report: REPORT, entries }), (error) => error.code === "app_credential");
  assert.equal(refused.calls.some((call) => call.nativeMetadata), false);
});

test("against the host's endpoints, a ten-pick app card keeps every fact, its pictures and its metadata", async (context) => {
  // A pick as the page script describes a button: every fact the body can hold.
  const pick = (n) => ({
    selection: {
      tag: "button", selector: `#list > item:nth-child(${n}) > button`, text: "삭제", url: "https://app.example.com/projects", page: "https://app.example.com/projects",
      page_title: "프로젝트", rect: { x: 10 * n, y: 900, width: 80, height: 30 }, viewport_rect: { x: 10 * n, y: 100, width: 80, height: 30 }, viewport: { width: 1480, height: 1000 },
      test_id: { "data-testid": `delete-${n}` }, label: "프로젝트 삭제", label_source: "aria-label", classes: ["btn", `btn-delete-${n}`], states: ["focused"],
      xpath: `//*[@id="list"]/item[${n}]/button`, path: ["html", "body", "main", "section"], section: ["프로젝트", "활성 보관함"], landmark: "main", item: `프로젝트 ${n}`,
      scroll: { x: 0, y: 540 }, dpr: 2, relative: { x: 11.2, y: 67.4 }, document: { width: 1480, height: 6400 }, matches: { count: 1, index: 1 },
    },
    comment: `${n}번 버튼이 안 눌려요`, attachment: `tweezer-5450abab-1111-4222-8333-444455556666-${String(n).padStart(2, "0")}.jpg`,
  });
  const id = "5450abab-1111-4222-8333-444455556666";
  const items = Array.from({ length: 10 }, (_, index) => pick(index + 1));
  const urls = Object.fromEntries(items.map((item, index) => [item.attachment, `/file/${id}/${index}.jpg`]));
  const draft = { mode: "app", board: BOARD, card: CARD, externalId: id, evidence: items, overview: [], overviewMissed: [], actions: [], recording: null, environment: { browser: "Chrome 159" }, feedback: "지워지지 않아요" };
  // The first body, written when the card was created: every fact, no picture yet.
  draft.description = draftDescription(draft);
  assert.ok(draft.description.length > 28000, `the report is past the native budget at ${draft.description.length} characters`);
  // The native tool could take it only with the least facts left out; the app connection takes it whole.
  assert.equal(draftDescription({ ...draft, mode: "direct" }, urls).includes("btn-delete-10"), false);
  const finalBody = draftDescription(draft, urls);
  assert.match(finalBody, /btn-delete-10/, "the tenth pick keeps its classes");
  assert.equal(finalBody.split("![10번 사진").length, 2, "the tenth picture is in the body");

  const card = hostCard(context, draft.description);
  const session = SESSION();
  assert.equal(await writeFinalBody({ session, app: { token: TOKEN }, report: draft, finalBody }), "written");
  assert.equal(card.content, finalBody);
  assert.equal(await writeCardMetadata({ session, app: { token: TOKEN }, report: draft, entries: cardMetadata(draft) }), "app");
  assert.equal(card.metadata["tweezer.picks"], "10");
  assert.equal(JSON.parse(card.metadata["tweezer.pick.10"]).selector, "#list > item:nth-child(10) > button");
  // The body is whole on a card past one window, read back through the same windows.
  assert.equal((await session.readAppCardDescription(TOKEN, BOARD, CARD)).content, finalBody);
});
