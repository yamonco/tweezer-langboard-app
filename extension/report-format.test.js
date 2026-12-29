import assert from "node:assert/strict";
import { test } from "node:test";
import { formatPayloadBody, formatPayloadMarkdown } from "./report-format.js";

const CATALOG = "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json";
const FILE = "https://board.example/file/T0K==/card_attachment/";
const page = {
  url: "https://shop.example/orders/1234?tab=history", page_title: "행복마트 · 주문 내역", viewport: { width: 1440, height: 900 },
  scroll: { x: 0, y: 1280 }, document: { width: 1440, height: 5200 }, relative: { x: 34.7, y: 61.5 }, dpr: 2,
};
const input = {
  ...page, tag: "input", selector: "#login > form > input[type=email]", text: "",
  rect: { x: 120.4, y: 340.6, width: 300.2, height: 48 }, viewport_rect: { x: 120, y: 100, width: 300, height: 48 },
  id: "email", name: "email", type: "email", role: "textbox", label: "이메일 주소", label_source: "label", placeholder: "name@example.com",
  form: "login-form", test_id: { "data-testid": "login-email" }, xpath: "//form[@id='login']/input[2]",
  path: ["main#content", "section[data-testid=\"checkout\"]", "form#login"], section: ["주문 내역", "배송지 변경"], landmark: "form › region: 배송지 변경",
  item: "주문 #1234 · 갤럭시 S24 · 1개", classes: ["input", "form-control"], states: ["required"], rules: ["maxlength=254", "autocomplete=email"],
  matches: { count: 1, index: 1 },
};
const button = {
  ...page, tag: "button", selector: "table.orders > tbody > tr:nth-of-type(3) > button", text: "주문 취소",
  rect: { x: 980, y: 2140, width: 96, height: 36 }, viewport_rect: { x: 980, y: 860, width: 96, height: 36 },
  role: "button", label: "주문을 취소합니다", label_source: "title", test_id: { "data-testid": "cancel-order" },
  xpath: "//table[@id='orders']/tbody/tr[3]/td[5]/button", section: ["주문 내역", "진행 중인 주문"], landmark: "main",
  item: "주문 #1234 · 갤럭시 S24 · 1개 · 배송 중", classes: ["btn", "btn-danger"], states: ["disabled"], matches: { count: 12, index: 3 }, relative: { x: 71.4, y: 41.4 },
};
const region = { ...page, tag: "region", text: "", rect: { x: 300, y: 640, width: 800, height: 420 }, viewport_rect: { x: 300, y: 200, width: 800, height: 420 }, section: ["주문 내역"] };
const REPORT = {
  feedback: "로그인 화면을 수정해 주세요.",
  items: [
    { selection: input, comment: "여백을 12px 늘려 주세요.", attachment: "tweezer-1-01.jpg" },
    { selection: button, comment: "", attachment: "tweezer-1-02.jpg" },
    { selection: region, comment: "여기가 잘려요", attachment: "tweezer-1-03.jpg" },
  ],
  overview: [{ kind: "viewport", attachment: "tweezer-1-viewport.jpg" }, { kind: "full_page", attachment: "tweezer-1-full_page.jpg" }],
  recording: { duration_ms: 4200, bytes: 2100000, attachment: "tweezer-1-interaction.webm", storyboard: "tweezer-1-storyboard.jpg" },
  actions: [
    { at: "2026-12-22T09:30:00.000Z", type: "click", tag: "a", name: "#nav-orders" },
    { at: "2026-12-22T09:30:01.000Z", type: "input", tag: "input", name: "email", payload: false },
  ],
  environment: { browser: "Chrome 142", platform: "Windows", viewport: "1440×900", language: "ko" },
};
const SOURCES = new Map(["01", "02", "03", "viewport", "full_page", "storyboard"].map((name) => [`tweezer-1-${name}.jpg`, `${FILE}tweezer-1-${name}.jpg`]));

// Langboard's own cut of a description into blocks: a fenced block ends at the
// first three backticks, wherever they stand.
const LANGBOARD_FENCED = /```([\w+#.-]*)[ \t]*\n([\s\S]*?)```/g;
const fenced = (body) => [...body.matchAll(LANGBOARD_FENCED)].map(([, language, code]) => ({ language, code }));
const surfacesOf = (body) => fenced(body).filter((block) => block.language === "a2ui").map((block) => JSON.parse(block.code)[0].createSurface);
const textsOf = (surface) => surface.components.filter((component) => component.component === "Text").map((component) => component.text);
// The Markdown around two fenced blocks: what stands between them, and after the last.
const around = (body) => {
  const [first, second] = [...body.matchAll(LANGBOARD_FENCED)];
  return { between: body.slice(first.index + first[0].length, second.index).trim(), after: body.slice(second.index + second[0].length).trim() };
};

// What Langboard requires of every surface it draws.
const assertWellFormed = (surface) => {
  assert.equal(surface.catalogId, CATALOG);
  const ids = surface.components.map((component) => component.id);
  assert.equal(new Set(ids).size, ids.length, "component ids are unique");
  assert.ok(ids.every((id) => /^[A-Za-z0-9_]+$/.test(id)), "ids are letters, digits and underscores");
  const byId = new Map(surface.components.map((component) => [component.id, component]));
  const referenced = surface.components.flatMap((component) => [...(component.children ?? []), ...(component.child ? [component.child] : [])]);
  assert.ok(referenced.every((id) => byId.has(id)), "no component refers to one that is not there");
  assert.equal(byId.get("root").component, "Column");
  assert.ok(surface.components.filter((component) => component.component === "Text").every((component) => ["body", "caption"].includes(component.variant ?? "body")));
  // A picture has its own Markdown, never an A2UI component: Langboard refuses a card's files to one.
  // No component asks for a picture: only the four that carry words and shape.
  assert.ok(surface.components.every((component) => ["Column", "Row", "Card", "Text"].includes(component.component)));
};

test("the body is a surface of the request, the pictures, and a surface of the details", () => {
  const body = formatPayloadBody({ ...REPORT, sources: SOURCES });
  const blocks = fenced(body);
  assert.deepEqual(blocks.map((block) => block.language), ["a2ui", "a2ui"]);
  const [summary, details] = surfacesOf(body);
  assertWellFormed(summary);
  assertWellFormed(details);
  assert.deepEqual(textsOf(summary), [
    "### 행복마트 · 주문 내역", "[https://shop.example/orders/1234?tab=history](https://shop.example/orders/1234?tab=history)", "주문 내역 › 배송지 변경",
    "요청 내용", "로그인 화면을 수정해 주세요.",
  ]);
  // The pictures stand between the surfaces, named after their picks; the storyboard and the long one come last.
  const { between, after } = around(body);
  assert.equal(between, [
    "### 사진",
    `![1번 사진 · 이메일 주소](${FILE}tweezer-1-01.jpg)`,
    `![2번 사진 · 주문 취소](${FILE}tweezer-1-02.jpg)`,
    `![3번 사진 · 드래그해서 고른 영역](${FILE}tweezer-1-03.jpg)`,
    `![현재 화면](${FILE}tweezer-1-viewport.jpg)`,
  ].join("\n\n"));
  assert.equal(after, [`![영상 갈피](${FILE}tweezer-1-storyboard.jpg)`, `![전체 화면](${FILE}tweezer-1-full_page.jpg)`].join("\n\n"));
  // Every surface is whole under Langboard's cut, and the body leaves room for a follow-up note.
  assert.ok(body.length <= 28000, `${body.length} characters`);
});

test("every pick tells its element and its place: what names it, where it lies, and how it is found again", () => {
  const [, details] = surfacesOf(formatPayloadBody({ ...REPORT, sources: SOURCES }));
  const texts = textsOf(details);
  const has = (text) => assert.ok(texts.includes(text), text);
  // The first pick: a field with a label.
  has("**1번** `<input>` **이메일 주소**");
  has("💬 여백을 12px 늘려 주세요.");
  has("(120, 341) · 300×48px");
  has("`email`");
  has("`#login > form > input[type=email]` · 이 페이지에서 하나뿐");
  has("label 태그에서");
  has("textbox · type=email");
  has("`data-testid=\"login-email\"`");
  has("주문 내역 › 배송지 변경");
  has("`//form[@id='login']/input[2]`");
  has("`main#content` › `section[data-testid=\"checkout\"]` › `form#login`");
  has("form › region: 배송지 변경");
  has("주문 #1234 · 갤럭시 S24 · 1개");
  has("required");
  has("`maxlength=254` `autocomplete=email`");
  has("(120, 100) · 1440×900px 화면");
  has("가로 34.7% · 세로 61.5% (1440×5200px 문서)");
  has("아래로 1280px 내린 상태");
  has("2배");
  has("`tweezer-1-01.jpg`");
  // The second pick: one of twelve buttons, whose label is its tooltip.
  has("**2번** `<button>` **주문 취소**");
  has("_의견 없음_");
  has("`table.orders > tbody > tr:nth-of-type(3) > button` · 12개 중 3번째");
  has("주문을 취소합니다");
  has("disabled");
  // A dragged region has a place and a section, and nothing that names an element.
  has("**3번** 드래그해서 고른 영역 · 800×420px");
  // Nothing between that title and the recording names an element.
  const dragged = texts.slice(texts.indexOf("**3번** 드래그해서 고른 영역 · 800×420px"), texts.indexOf("**화면 녹화**"));
  assert.equal(dragged.some((text) => ["id", "CSS 선택자", "역할"].includes(text)), false);
  // The flow and the environment close the details.
  has("**사용자 흐름**");
  has("- `09:30:00` **click** — <a> #nav-orders\n- `09:30:01` **input** — <input> email \"false\"");
  has("**Chrome 142**");
});

test("without addresses the body is one surface that names the files, and with only some it shows those", () => {
  const whole = formatPayloadBody(REPORT);
  assert.equal(fenced(whole).length, 1, "one surface");
  const [surface] = surfacesOf(whole);
  assertWellFormed(surface);
  const texts = textsOf(surface);
  assert.ok(texts[0] === "### 행복마트 · 주문 내역" && texts.includes("**선택한 요소 3개**") && texts.includes("**ko**"), "request and details share the surface");
  assert.ok(texts.includes("**첨부 파일**"));
  assert.ok(texts.includes("- 현재 화면: `tweezer-1-viewport.jpg`\n- 전체 화면: `tweezer-1-full_page.jpg`\n- 영상 갈피: `tweezer-1-storyboard.jpg`"));
  assert.doesNotMatch(whole, /!\[/);
  // One address known: that one picture alone, and it already splits the surfaces around it.
  const one = formatPayloadBody({ ...REPORT, sources: new Map([["tweezer-1-02.jpg", `${FILE}tweezer-1-02.jpg`]]) });
  assert.equal(fenced(one).length, 2);
  assert.deepEqual(around(one), { between: `### 사진\n\n![2번 사진 · 주문 취소](${FILE}tweezer-1-02.jpg)`, after: "" });
});

test("three backticks in a row never stand inside a surface, wherever the words came from", () => {
  const body = formatPayloadBody({
    feedback: "이렇게 고쳐 주세요\n```js\nalert(1)\n```",
    items: [{ selection: { ...input, id: "a```b" }, comment: "```\ncode\n```", attachment: "" }],
  });
  for (const block of fenced(body)) {
    assert.equal((block.code.match(/```/g) ?? []).length, 0, "Langboard's cut leaves the whole surface");
  }
  const texts = textsOf(surfacesOf(body)[0]);
  assert.ok(texts.some((text) => text.includes("`\u200b`\u200b`js\nalert(1)\n`\u200b`\u200b`")), "a fence in the request stays words, not a fence");
  assert.ok(texts.some((text) => text.includes("`\u200b`\u200b`\ncode\n`\u200b`\u200b`")));
  assert.ok(texts.includes("**1번** `<input>` **이메일 주소**") && texts.includes("`a´b`"), "backticks in an id are shown as accents");
});

test("a report too large for every fact is written with fewer facts, then as lines, then as Markdown", () => {
  const heavy = (count) => ({
    ...REPORT,
    items: Array.from({ length: count }, (_, index) => ({ selection: { ...input, id: `email-${index}`, matches: { count: 2, index: 1 } }, comment: "x".repeat(300), attachment: `tweezer-1-${String(index + 1).padStart(2, "0")}.jpg` })),
    sources: new Map(Array.from({ length: count }, (_, index) => [`tweezer-1-${String(index + 1).padStart(2, "0")}.jpg`, `${FILE}${index}.jpg`]).concat([...SOURCES])),
  });
  const few = formatPayloadBody(heavy(3));
  assert.equal(fenced(few).length, 2);
  assert.ok(few.includes('"클래스"') && few.includes('"입력 규칙"'), "every fact, as two aligned columns");
  const many = formatPayloadBody(heavy(6));
  assert.equal(fenced(many).length, 2);
  assert.ok(many.includes('"위치 / 크기"') && many.includes('"CSS 선택자"') && many.includes('"XPath"'), "the facts that matter stay");
  assert.equal(many.includes('"클래스"'), false, "the least ones go first");
  const more = formatPayloadBody(heavy(9));
  assert.equal(fenced(more).length, 2);
  assert.ok(more.includes("**클래스**") && more.includes("- **위치 / 크기**:"), "as lines of one text, every fact again");
  const tooMany = formatPayloadBody(heavy(28));
  assert.equal(fenced(tooMany).length, 0, "plain Markdown at last");
  assert.equal(tooMany, formatPayloadMarkdown(heavy(28)));
  assert.ok(tooMany.includes("### 선택한 요소 28개") && tooMany.length <= 28000);
});

test("a body with nothing to draw is the placeholder, and a request alone is one card", () => {
  assert.equal(formatPayloadBody({}), "Tweezer에서 캡처한 피드백입니다.");
  const only = formatPayloadBody({ feedback: "요청만 있습니다." });
  const [surface] = surfacesOf(only);
  assert.deepEqual(textsOf(surface), ["요청 내용", "요청만 있습니다."]);
});

test("a long report keeps every fact under the limit of the path that writes it, where the native limit drops some", () => {
  // Ten picks as rich as the report's button: past the native budget as a whole layout.
  const picks = Array.from({ length: 10 }, (_, index) => ({ selection: { ...button, selector: `table.orders > tbody > tr:nth-of-type(${index + 1}) > button` }, comment: "이 버튼이 안 눌려요. 두 번 눌러야 해요.", attachment: `tweezer-1-${String(index + 1).padStart(2, "0")}.jpg` }));
  const report = { ...REPORT, items: picks, sources: new Map(picks.map((pick, index) => [pick.attachment, `${FILE}${index}.jpg`])) };
  const native = formatPayloadBody(report);
  const wide = formatPayloadBody(report, { limit: 96000 });
  assert.ok(native.length <= 28000, `the native body is ${native.length} characters`);
  assert.ok(wide.length > 28000, `the wide body is ${wide.length} characters`);
  for (const body of [native, wide]) {
    assert.equal(surfacesOf(body).length, 2);
    assert.equal(body.split("![10번 사진").length, 2, "every picture is in either body");
  }
  // The native body had to leave out the classes of every pick; the wide one keeps them.
  assert.equal(native.includes("btn-danger"), false);
  assert.equal(wide.includes("btn-danger"), true);
  // A limit too small for the layout is answered by the plain Markdown, as before.
  assert.equal(formatPayloadBody(report, { limit: 5000 }).includes("```a2ui"), false);
});

test("a shot of the page that could not be taken is said in the body, with why", () => {
  const missed = { ...REPORT, items: [], overview: [], overviewMissed: [{ kind: "full_page", reason: "too_large" }] };
  const md = formatPayloadMarkdown(missed);
  assert.match(md, /### 전체 화면\n\n- \*\*전체 화면\*\*: 담지 못했어요 \(페이지가 너무 커요\)/);
  const body = formatPayloadBody(missed);
  assert.match(body, /전체 화면 사진을 담지 못했어요/);
  assert.match(body, /- 전체 화면: 페이지가 너무 커요/);
  for (const surface of surfacesOf(body)) assertWellFormed(surface);
  // Next to a shot that was taken, under the same heading, and nothing is said without a miss.
  const both = formatPayloadMarkdown({ ...missed, overview: [{ kind: "viewport", attachment: "tweezer-1-viewport.jpg" }], sources: SOURCES });
  assert.match(both, /### 전체 화면\n\n!\[현재 화면\]\(https:\/\/board\.example\/file\/T0K==\/card_attachment\/tweezer-1-viewport\.jpg\)\n\n- \*\*전체 화면\*\*: 담지 못했어요 \(페이지가 너무 커요\)/);
  assert.doesNotMatch(formatPayloadBody({ ...REPORT, sources: SOURCES }), /담지 못했어요/);
  assert.doesNotMatch(formatPayloadBody({ ...missed, overviewMissed: "nonsense" }), /담지 못했어요/);
});
