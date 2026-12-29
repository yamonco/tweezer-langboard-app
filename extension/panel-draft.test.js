import assert from "node:assert/strict";
import { test } from "node:test";
import { buildDraft, cardMetadata, draftDescription } from "./panel-draft.js";
import { isPublicMetadataKey } from "./langboard.js";
import { formatPayloadMarkdown } from "./report-format.js";

// The A2UI surfaces of a body, and the texts of one, as the card reads them.
const surfacesOf = (body) => body.split("\n").filter((line) => line.startsWith('[{"version"')).map((line) => JSON.parse(line)[0].createSurface);
const textsOf = (surface) => surface.components.filter((component) => component.component === "Text").map((component) => component.text);

const JPEG = "data:image/jpeg;base64,/9j/2Q==";

const ITEM = (overrides = {}) => ({
  id: "item-1",
  image: { data_url: JPEG },
  comment: "로그인 버튼이 안 눌려요",
  selection: {
    tag: "button",
    selector: "#login > form > button[type=submit]",
    text: "로그인",
    url: "https://shop.example/products?page=3",
    page_title: "행복마트 · 주문 내역",
    rect: { x: 120.4, y: 340.6, width: 300.2, height: 48 },
    viewport_rect: { x: 120, y: 100, width: 300, height: 48 },
    viewport: { width: 1440, height: 900 },
    ...overrides,
  },
});

async function draftOf({ items = [ITEM()], recording = null, recordingFiles = async () => [], overview = [], wantOverview = overview.length > 0 } = {}) {
  return buildDraft({
    items,
    wantOverview,
    captureOverview: async () => overview,
    recording,
    recordingFiles,
    board: "Board000001",
    columnValue: "",
    priorityValue: "P2",
    title: "로그인 버튼이 안 눌려요",
    details: "이렇게 고쳐 주세요",
    actions: recording ? [{ type: "click", at: "2026-12-15T10:00:00.000Z", tag: "button", name: "로그인" }] : [],
    appMode: false,
  });
}

const metadataOf = (entries) => Object.fromEntries(entries);

test("the draft keeps what the card says about each file, without the image bytes", async () => {
  const draft = await draftOf({
    overview: [
      { kind: "viewport", status: "complete", data_url: JPEG },
      { kind: "full_page", status: "complete", data_url: JPEG },
    ],
    recording: { duration_ms: 4200, bytes: 2048 },
    recordingFiles: async (externalId) => [
      { filename: `tweezer-${externalId}-interaction.webm`, data_url: "data:video/webm;base64,AAAA" },
      { filename: `tweezer-${externalId}-storyboard.jpg`, data_url: JPEG },
    ],
  });
  const id = draft.externalId;
  assert.deepEqual(draft.files.map((file) => file.filename), [
    `tweezer-${id}-01.jpg`, `tweezer-${id}-viewport.jpg`, `tweezer-${id}-full_page.jpg`,
    `tweezer-${id}-interaction.webm`, `tweezer-${id}-storyboard.jpg`,
  ]);
  assert.equal(new Set(draft.files.map((file) => file.requestUuid)).size, draft.files.length);
  assert.deepEqual(draft.evidence, [{ selection: ITEM().selection, comment: "로그인 버튼이 안 눌려요", attachment: `tweezer-${id}-01.jpg` }]);
  assert.deepEqual(draft.overview, [{ kind: "viewport", attachment: `tweezer-${id}-viewport.jpg`}, { kind: "full_page", attachment:`tweezer-${id}-full_page.jpg` }]);
  assert.deepEqual(draft.recording, { duration_ms: 4200, bytes: 2048, attachment: `tweezer-${id}-interaction.webm`, storyboard: `tweezer-${id}-storyboard.jpg` });
  assert.equal(JSON.stringify(draft.evidence).includes("base64"), false);
  assert.equal(draft.feedback, "이렇게 고쳐 주세요");
  assert.deepEqual(draft.environment, { browser: draft.environment.browser, platform: draft.environment.platform, viewport: "1440×900", language: draft.environment.language });
  // Before any address is known the body is one surface that names what was picked; no picture is promised.
  const [only] = surfacesOf(draft.description);
  assert.deepEqual(textsOf(only).slice(0, 2), ["### 행복마트 · 주문 내역", "[https://shop.example/products?page=3](https://shop.example/products?page=3)"]);
  assert.ok(textsOf(only).includes("이렇게 고쳐 주세요") && textsOf(only).includes("**선택한 요소 1개**"));
  assert.doesNotMatch(draft.description, /!\[/);
  // Without a recording there is no recording section and no storyboard.
  const plain = await draftOf();
  assert.equal(plain.recording, null);
  assert.deepEqual(plain.overview, []);
});

test("the body names every file first and shows it once its address is known", async () => {
  const draft = await draftOf();
  const [pick] = draft.evidence;
  const url = `https://board.example/file/T0K/EN==/card_attachment/${pick.attachment}`;
  const final = draftDescription(draft, { [pick.attachment]: url });
  assert.equal(draftDescription(draft), draft.description);
  // With its address known, the picture stands as Markdown between a surface of the request and one of the details.
  assert.ok(final.startsWith("```a2ui\n"), "the body opens with a surface");
  const [summary, details] = surfacesOf(final);
  assert.equal(summary.surfaceId, "tweezer_summary");
  assert.deepEqual(textsOf(summary), ["### 행복마트 · 주문 내역", "[https://shop.example/products?page=3](https://shop.example/products?page=3)", "요청 내용", "이렇게 고쳐 주세요"]);
  assert.ok(final.includes(`\n\n### 사진\n\n![1번 사진 · 로그인](${url})\n\n\`\`\`a2ui\n`), "the picture lies between the two surfaces");
  assert.equal(final.split(`![1번 사진 · 로그인](${url})`).length, 2, "the picture appears exactly once");
  assert.equal(details.surfaceId, "tweezer_details");
  assert.ok(textsOf(details).includes(`\`tweezer-${draft.externalId}-01.jpg\``), "the file is named with its pick");
  // The environment ends the details: a row of four tiles, the browser the first.
  const byId = new Map(details.components.map((component) => [component.id, component]));
  const last = byId.get(byId.get("root").children.at(-1));
  assert.equal(last.component, "Row");
  assert.deepEqual(last.children.map((id) => byId.get(id)?.component), ["Card", "Card", "Card", "Card"]);
});

test("card metadata carries the selector, position and size of every pick under tweezer keys", async () => {
  const draft = await draftOf({
    items: [ITEM(), { ...ITEM(), id: "item-2", comment: "", selection: { ...ITEM().selection, tag: "region", selector: undefined, text: "", rect: { x: 0, y: 0, width: 800, height: 600 } } }],
    overview: [{ kind: "viewport", status: "complete", data_url: JPEG }, { kind: "full_page", status: "complete", data_url: JPEG }],
    recording: { duration_ms: 1500, bytes: 1000 },
    recordingFiles: async (externalId) => [{ filename: `tweezer-${externalId}-interaction.webm`, data_url: "data:video/webm;base64,AAAA" }],
  });
  const entries = cardMetadata(draft, { version: "9.9.9" });
  const meta = metadataOf(entries);
  assert.deepEqual(entries.map(([key]) => key), [
    "tweezer.source", "tweezer.request_id", "tweezer.page_url", "tweezer.page_title", "tweezer.environment", "tweezer.picks",
    "tweezer.pick.1", "tweezer.pick.2", "tweezer.overview", "tweezer.recording",
  ]);
  assert.equal(meta["tweezer.source"], "tweezer-chrome/9.9.9");
  assert.equal(meta["tweezer.request_id"], draft.externalId);
  assert.equal(meta["tweezer.page_url"], "https://shop.example/products?page=3");
  assert.equal(meta["tweezer.page_title"], "행복마트 · 주문 내역");
  assert.equal(meta["tweezer.picks"], "2");
  assert.deepEqual(JSON.parse(meta["tweezer.pick.1"]), {
    kind: "button",
    selector: "#login > form > button[type=submit]",
    rect: { x: 120, y: 341, width: 300, height: 48 },
    viewport_rect: { x: 120, y: 100, width: 300, height: 48 },
    viewport: { width: 1440, height: 900 },
    page_url: "https://shop.example/products?page=3",
    page_title: "행복마트 · 주문 내역",
    text: "로그인",
    comment: "로그인 버튼이 안 눌려요",
    attachment: draft.evidence[0].attachment,
  });
  // A dragged region has no selector; the position and size are the whole pick.
  assert.deepEqual(JSON.parse(meta["tweezer.pick.2"]), {
    kind: "region", selector: null, rect: { x: 0, y: 0, width: 800, height: 600 },
    viewport_rect: { x: 120, y: 100, width: 300, height: 48 }, viewport: { width: 1440, height: 900 },
    page_url: "https://shop.example/products?page=3", page_title: "행복마트 · 주문 내역", text: null, comment: null,
    attachment: draft.evidence[1].attachment,
  });
  assert.deepEqual(JSON.parse(meta["tweezer.overview"]), draft.overview);
  assert.equal(draft.overviewMissed.length, 0);
  assert.deepEqual(JSON.parse(meta["tweezer.recording"]), { duration_ms: 1500, bytes: 1000, attachment: draft.recording.attachment, storyboard: null });
  assert.equal(JSON.parse(meta["tweezer.environment"]).viewport, "1440×900");
});

test("every metadata key is one Langboard accepts, and every value fits its limit", async () => {
  const long = "x".repeat(5000);
  const draft = await draftOf({
    items: [{ ...ITEM(), comment: long, selection: { ...ITEM().selection, selector: `#${long}`, text: long, url: `https://shop.example/${long}` } }],
    overview: [{ kind: "viewport", status: "complete", data_url: JPEG }],
    recording: { duration_ms: 100, bytes: 10 },
    recordingFiles: async (externalId) => [
      { filename: `tweezer-${externalId}-interaction.webm`, data_url: "data:video/webm;base64,AAAA" },
      { filename: `tweezer-${externalId}-storyboard.jpg`, data_url: JPEG },
    ],
  });
  for (const [key, value] of cardMetadata(draft)) {
    assert.equal(isPublicMetadataKey(key), true, key);
    assert.ok(typeof value === "string" && value.length > 0 && value.length <= 4000, `${key} is ${value.length} characters`);
  }
  const pick = JSON.parse(metadataOf(cardMetadata(draft))["tweezer.pick.1"]);
  assert.ok(pick.selector.length <= 600 && pick.selector.endsWith("…"));
  assert.ok(pick.comment.length <= 500 && pick.text.length <= 200 && pick.page_url.length <= 1000);
  // A page-less draft still writes its own facts.
  const bare = await draftOf({ items: [{ ...ITEM(), comment: "", selection: {} }] });
  assert.deepEqual(cardMetadata(bare).map(([key]) => key), ["tweezer.source", "tweezer.request_id", "tweezer.environment", "tweezer.picks", "tweezer.pick.1"]);
  assert.deepEqual(JSON.parse(metadataOf(cardMetadata(bare))["tweezer.pick.1"]), {
    kind: null, selector: null, rect: null, viewport_rect: null, viewport: null, page_url: null, page_title: null, text: null, comment: null,
    attachment: bare.evidence[0].attachment,
  });
});

test("the body builder and the metadata agree about every file", async () => {
  const draft = await draftOf({
    overview: [{ kind: "viewport", status: "complete", data_url: JPEG }],
    recording: { duration_ms: 3000, bytes: 5000 },
    recordingFiles: async (externalId) => [
      { filename: `tweezer-${externalId}-interaction.webm`, data_url: "data:video/webm;base64,AAAA" },
      { filename: `tweezer-${externalId}-storyboard.jpg`, data_url: JPEG },
    ],
  });
  const sources = Object.fromEntries(draft.files.map((file) => [file.filename, `https://board.example/file/T0K==/card_attachment/${file.filename}`]));
  const body = draftDescription(draft, sources);
  for (const file of draft.files.filter((item) => item.filename.endsWith(".jpg"))) {
    assert.ok(body.includes(`card_attachment/${file.filename})`), `${file.filename} is shown in the body`);
  }
  // A video is named, never shown as an image.
  assert.ok(!body.includes("interaction.webm)"));
  const named = [...draft.files, ...draft.overview.map((item) => ({ filename: item.attachment })), draft.recording]
    .map((item) => item.filename ?? item.attachment ?? item.storyboard)
    .filter(Boolean);
  for (const name of named) assert.ok(body.includes(name), `${name} is named in the body`);
  assert.equal(formatPayloadMarkdown({ items: draft.evidence }).includes("### 선택한 요소 1개"), true);
});

test("a shot of the page that could not be taken is said on the card and in its metadata", async () => {
  const shot = await draftOf({ overview: [
    { kind: "viewport", status: "complete", data_url: JPEG },
    { kind: "full_page", status: "failed", reason: "too_large" },
  ] });
  assert.deepEqual(shot.files.map((file) => file.filename), [`tweezer-${shot.externalId}-01.jpg`, `tweezer-${shot.externalId}-viewport.jpg`]);
  assert.deepEqual(shot.overviewMissed, [{ kind: "full_page", reason: "too_large" }]);
  assert.match(shot.description, /전체 화면 사진을 담지 못했어요/);
  assert.deepEqual(JSON.parse(metadataOf(cardMetadata(shot))["tweezer.overview_missed"]), [{ kind: "full_page", reason: "too_large" }]);
  // A capture that came back with nothing says both shots as not taken.
  const nothing = await draftOf({ overview: [], wantOverview: true });
  assert.deepEqual(nothing.overviewMissed.map((shot) => shot.kind), ["viewport", "full_page"]);
  assert.ok(nothing.overviewMissed.every((shot) => shot.reason === "capture_failed"));
  assert.match(nothing.description, /현재 화면: 페이지가 응답하지 않았어요/);
});

test("an app draft keeps a long report whole where a native draft has to drop facts", async () => {
  const rich = (index) => ({
    ...ITEM(), id: `item-${index}`, comment: `${index + 1}번 버튼이 안 눌려요`,
    selection: {
      ...ITEM().selection, selector: `#list > item:nth-child(${index + 1}) > button`, classes: ["btn", "btn-danger"], states: ["disabled"],
      xpath: `//item[${index + 1}]/button`, path: ["html", "body", "main"], section: ["주문", "진행 중"], landmark: "main", item: `주문 #${index + 1}`,
      scroll: { x: 0, y: 500 }, dpr: 2, relative: { x: 10, y: 50 }, document: { width: 1440, height: 5000 }, matches: { count: 1, index: 1 },
    },
  });
  const build = (appMode) => buildDraft({
    items: Array.from({ length: 10 }, (_, index) => rich(index)), wantOverview: false, captureOverview: async () => [], recording: null, recordingFiles: async () => [],
    board: "Board000001", columnValue: "", priorityValue: "P2", title: "주문 취소 버튼", details: "이렇게 고쳐 주세요", actions: [], appMode,
  });
  const native = await build(false);
  const app = await build(true);
  assert.ok(native.description.length <= 28000 && app.description.length > 28000);
  assert.equal(native.description.includes("btn-danger"), false);
  assert.equal(app.description.includes("btn-danger"), true);
  // The final body of each follows the budget of its own path.
  assert.equal(draftDescription(app).includes("btn-danger"), true);
  assert.equal(draftDescription(native).includes("btn-danger"), false);
});
