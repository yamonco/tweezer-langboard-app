// How this extension writes a report as a card body. Pure text: no host
// calls and no browser APIs. The Langboard client itself stays app-agnostic.
const elementLines = (selection) => {
  const lines = [];
  const pageUrl = selection.url || selection.page || "";
  if (pageUrl) lines.push(`- **페이지**: ${pageUrl}`);
  if (selection.page_title) lines.push(`- **문서 제목**: ${selection.page_title}`);
  if (selection.selector) lines.push(`- **CSS 선택자**: \`${selection.selector}\``);
  else if (selection.tag && selection.tag !== "page" && selection.tag !== "region") lines.push(`- **요소**: \`${selection.tag}\``);
  if (selection.id) lines.push(`- **id**: \`${selection.id}\``);
  if (selection.role) lines.push(`- **역할**: ${selection.role}`);
  if (selection.xpath) lines.push(`- **XPath**: \`${selection.xpath}\``);
  if (Array.isArray(selection.section) && selection.section.length) lines.push(`- **구간**: ${selection.section.join(" › ")}`);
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

const environmentFacts = (environment) => {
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
    .map(([label, value]) => [label, value.trim()]);
};

const environmentLines = (environment) => environmentFacts(environment).map(([label, value]) => `- **${label}**: ${value}`);

// A body image is a reference to a file the card already holds, so it needs
// the address Langboard returned for that file. Only a plain address is
// written: whitespace, parentheses and angle brackets would end a Markdown
// link destination early.
const isAddress = (url) => typeof url === "string" && /^(https?:\/\/|\/)[^\s()<>]+$/.test(url);

const sourceOf = (attachment, sources) => {
  const url = sources instanceof Map ? sources.get(attachment) : sources?.[attachment];
  return typeof attachment === "string" && isAddress(url) ? url : "";
};

const imageLine = (attachment, sources, alt) => {
  const url = sourceOf(attachment, sources);
  return url ? `![${alt}](${url})` : "";
};

const shotName = (kind) => (kind === "viewport" ? "현재 화면" : "전체 화면");

// Why a shot of the page could not be taken, in words a reader of the card
// understands. A shot that was wanted and not taken is said, never left out.
const MISSED_SHOT_REASONS = {
  too_large: "페이지가 너무 커요",
  page_changed: "찍는 동안 페이지가 바뀌었어요",
  tab_inactive: "찍는 동안 다른 탭으로 이동했어요",
  capture_failed: "페이지가 응답하지 않았어요",
  memory_limit: "사진이 너무 커요",
  page_closed: "고른 페이지가 닫혔어요",
  page_moved: "고른 페이지가 다른 주소로 이동했어요",
  other_window: "고른 페이지가 다른 창에 있어요",
  no_page: "고른 페이지를 찾지 못했어요",
};
export const missedShotReason = (reason) => MISSED_SHOT_REASONS[reason] ?? "찍지 못했어요";
const missedShots = (list) => (Array.isArray(list) ? list : [])
  .filter((shot) => shot && typeof shot === "object")
  .map((shot) => ({ kind: shot.kind, reason: missedShotReason(shot.reason) }));

/**
 * Describe a card built from a payload: one section per picked element, in the
 * order the items are attached, each with its comment and attachment name.
 * `sources` maps an attachment name to the file address Langboard returned;
 * every file it knows is shown in the body as an image. `overviewMissed` names
 * the shots of the page that were wanted and could not be taken.
 */
export function formatPayloadMarkdown({ feedback = "", items = [], actions = [], recording = null, environment: env = null, overview = [], overviewMissed = [], sources = null } = {}) {
  const parts = [];
  const missed = missedShots(overviewMissed);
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
  if (Array.isArray(overview) && overview.length || missed.length) {
    const shots = [
      ...overview.map(({ kind, attachment } = {}) => imageLine(attachment, sources, shotName(kind))).filter(Boolean),
      ...missed.map((shot) => `- **${shotName(shot.kind)}**: 담지 못했어요 (${shot.reason})`),
    ];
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

// ---- The same report as A2UI surfaces and Markdown pictures ----
//
// Langboard draws a ```a2ui block with its own components, so the body becomes
// cards: the page and the request, then one card per pick with its facts, the
// recording, the flow and the environment. The pictures stay Markdown between
// two surfaces: Langboard shows the files of a card only from Markdown images,
// which it fetches with the person's sign-in, while a picture that an A2UI
// component asks for is refused like any private file.

// The limits are Langboard's: a card description takes 32,000 characters through
// the native tool and 100,000 through an app connection, of which one follow-up
// note of 4,000 must still fit, and a surface takes 64 KiB of UTF-8. BODY_LIMIT
// is the native one; a caller whose path takes more passes its own limit.
const A2UI_CATALOG = "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json";
const BODY_LIMIT = 32000 - 4000;
const SURFACE_LIMIT = 64 * 1024;

const bytes = (text) => (typeof TextEncoder === "undefined" ? text.length * 3 : new TextEncoder().encode(text).length);

// Inline code. A backtick inside a value would need a longer delimiter, and three in a
// row would end the block for Langboard; it is shown as an accent instead.
const code = (value) => `\`${String(value).replace(/`+/g, "´")}\``;
const codeOf = (value) => (value ? code(value) : "");

// Plain text inside Markdown: none of its own marks may show, and it stays on one line.
const plain = (value) => String(value ?? "").replace(/\s+/g, " ").trim().replace(/[[\\`*_[\]<>|~]/g, "\\$&");
const oneLine = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

// A link whose target stays whole: the shown text is cut, the address is not.
const link = (url, limit = 96) => {
  if (!isAddress(url)) return "";
  return `[${plain(url.length > limit ? `${url.slice(0, limit - 1)}…` : url)}](${url})`;
};

// A picture of a file the card holds, as Langboard alone can show it.
const picture = (label, url) => (url ? `![${String(label).replace(/[[\]]/g, "")}](${url})` : "");

const sizeText = (rect) => rect && Number.isFinite(rect.width) && Number.isFinite(rect.height)
  ? `${Math.round(rect.width)}×${Math.round(rect.height)}px`
  : "";
const pointText = (rect) => rect && Number.isFinite(rect.x) && Number.isFinite(rect.y)
  ? `(${Math.round(rect.x)}, ${Math.round(rect.y)})`
  : "";

// Langboard cuts a fenced block of a description at the first three backticks in a
// row, wherever they stand, when it files the block away — inside the JSON too. A
// run is broken up with a zero-width space, which draws nothing.
const unFence = (value) => value.replace(/`{3,}/g, (run) => run.split("").join("\u200b"));

// A surface under construction. Component ids are a letter and a number: the
// ids Langboard's A2UI guide allows are letters, digits and underscores.
const surface = () => {
  const components = [];
  const add = (component) => {
    const id = `c${components.length + 1}`;
    components.push({ id, ...component });
    return id;
  };
  const present = (ids) => ids.filter(Boolean);
  return {
    components,
    text: (value, variant = "body") => (value ? add({ component: "Text", text: unFence(value), variant }) : ""),
    column: (ids, extra = {}) => add({ component: "Column", children: present(ids), ...extra }),
    row: (ids, extra = {}) => add({ component: "Row", children: present(ids), ...extra }),
    card: (child) => add({ component: "Card", child }),
  };
};

// The components a set of roots reaches, in the order they were made, when two
// surfaces share one builder.
const reachedBy = (components, roots) => {
  const byId = new Map(components.map((component) => [component.id, component]));
  const seen = new Set();
  const reached = [];
  const visit = (id) => {
    const component = byId.get(id);
    if (!component || seen.has(id)) return;
    seen.add(id);
    reached.push(component);
    for (const child of [...(component.children ?? []), ...(component.tabs ?? []).map((tab) => tab.child), ...(component.child ? [component.child] : [])]) visit(child);
  };
  roots.forEach(visit);
  return reached;
};

const fencedSurface = (surfaceId, children, components) => `\`\`\`a2ui\n${JSON.stringify([{
  version: "1.0",
  createSurface: { surfaceId, catalogId: A2UI_CATALOG, components: [{ id: "root", component: "Column", children }, ...components] },
}])}\n\`\`\``;

// Facts as two aligned columns — the names as wide as the longest of them, then
// their values — or, for a body that must stay small, as the lines of one text.
const factGrid = (b, facts) => [b.row([
  // A column alone wants the whole row; inside a row it keeps the width of its longest name.
  b.row([b.column(facts.map((fact) => b.text(fact.label, "caption")))]),
  b.column(facts.map((fact) => b.text(fact.value)), { weight: 1 }),
])];
const factLines = (b, facts) => (facts.length
  ? [b.text(facts.map((fact) => `- **${fact.label}**: ${fact.value}`).join("\n"))]
  : []);

const NAMED_PICKS = { page: "현재 화면", region: "드래그해서 고른 영역" };
const LABEL_SOURCES = {
  label: "label 태그", legend: "legend", title: "title 속성", "aria-labelledby": "aria-labelledby",
  "aria-label": "aria-label", alt: "alt", placeholder: "placeholder",
};

// What a pick is called: its visible text, or else its label; a whole page or a dragged region by its kind.
const pickHeadline = (selection = {}) => (NAMED_PICKS[selection.tag]
  ? NAMED_PICKS[selection.tag]
  : oneLine(selection.text).slice(0, 140) || oneLine(selection.label));

// What one pick tells about its element and its place. Each fact carries how
// much it matters: when the body must shrink, the lower ones go first.
const pickFacts = (selection = {}, attachment = "", pageUrl = "") => {
  const facts = [];
  const add = (rank, label, value) => { if (value) facts.push({ rank, label, value }); };
  const list = (value) => (Array.isArray(value) ? value : []);
  const headline = pickHeadline(selection);
  const page = selection.url || selection.page || "";
  if (page && page !== pageUrl) add(9, "페이지", link(page) || code(page));
  const point = pointText(selection.rect);
  const size = sizeText(selection.rect);
  if (point || size) add(10, "위치 / 크기", `${point ? `${point} · ` : ""}${size}`);
  if (NAMED_PICKS[selection.tag]) {
    add(8, "구간", plain(list(selection.section).join(" › ")));
  } else {
    add(10, "id", codeOf(selection.id));
    if (selection.selector) {
      const { count, index } = selection.matches ?? {};
      const found = !Number.isFinite(count) ? ""
        : count === 1 ? " · 이 페이지에서 하나뿐"
          : ` · ${count}개 중 ${Number.isFinite(index) ? `${index}번째` : "하나"}`;
      add(10, "CSS 선택자", `${code(selection.selector)}${found}`);
    }
    const label = oneLine(selection.label);
    // A name the element does not show is a fact of its own; the name it shows as its title only tells where that came from.
    if (label && label !== headline) add(9, `라벨 (${LABEL_SOURCES[selection.label_source] ?? "이름"})`, plain(label));
    else if (label) add(9, "라벨", `${LABEL_SOURCES[selection.label_source] ?? "이름"}에서`);
    const shown = oneLine(selection.text);
    if (shown && shown !== headline) add(8, "표시 텍스트", plain(shown));
    const type = selection.type && ["input", "button"].includes(selection.tag) ? ` · type=${plain(selection.type)}` : "";
    if (selection.role || type) add(9, "역할", `${plain(selection.role)}${type}`);
    add(9, "링크", link(selection.href, 120) || codeOf(selection.href));
    add(8, "name", codeOf(selection.name));
    add(8, "테스트 ID", Object.entries(selection.test_id ?? {}).map(([key, value]) => code(`${key}="${value}"`)).join(" "));
    add(8, "구간", plain(list(selection.section).join(" › ")));
    add(8, "속한 항목", plain(selection.item));
    add(7, "XPath", codeOf(selection.xpath));
    add(7, "상위 경로", list(selection.path).map(code).join(" › "));
    add(7, "영역", plain(selection.landmark));
    add(7, "placeholder", plain(selection.placeholder));
    add(7, "폼", codeOf(selection.form));
    add(7, "상태", plain(list(selection.states).join(", ")));
    add(6, "클래스", list(selection.classes).map(code).join(" "));
    add(6, "입력 규칙", list(selection.rules).map(code).join(" "));
  }
  const onScreen = [pointText(selection.viewport_rect), sizeText(selection.viewport) && `${sizeText(selection.viewport)} 화면`].filter(Boolean).join(" · ");
  if (onScreen) add(6, "화면 기준", onScreen);
  const relative = selection.relative;
  if (Number.isFinite(relative?.x) && Number.isFinite(relative?.y)) {
    const whole = sizeText(selection.document);
    add(6, "문서 기준", `가로 ${relative.x}% · 세로 ${relative.y}%${whole ? ` (${whole} 문서)` : ""}`);
  }
  const scroll = selection.scroll ?? {};
  if (scroll.x || scroll.y) add(5, "스크롤", scroll.x ? `${pointText(scroll)}까지 내린 상태` : `아래로 ${Math.round(scroll.y)}px 내린 상태`);
  if (Number.isFinite(selection.dpr) && selection.dpr !== 1) add(5, "화면 배율", `${selection.dpr}배`);
  add(5, "첨부", codeOf(attachment));
  return facts;
};

const pickCard = (b, { selection = {}, comment = "", attachment = "" } = {}, index, { grid, floor, pageUrl }) => {
  const named = NAMED_PICKS[selection.tag];
  const headline = pickHeadline(selection);
  const size = named ? sizeText(selection.rect) : "";
  const title = named ? `${named}${size ? ` · ${size}` : ""}`
    : `${code(`<${selection.tag ?? "요소"}>`)}${headline ? ` **${plain(headline)}**` : ""}`;
  const note = String(comment ?? "").trim();
  const facts = pickFacts(selection, attachment, pageUrl).filter((fact) => fact.rank >= floor);
  return b.card(b.column([
    b.text(`**${index + 1}번** ${title}`),
    b.text(note ? `💬 ${note}` : "_의견 없음_"),
    ...(grid ? factGrid(b, facts) : factLines(b, facts)),
  ]));
};

// The flow log as one line per step: the time, the kind of step, and what it hit.
// Presence, not truthiness: typed values such as false or 0 are shown.
const flowLines = (actions) => actions.slice(-25).map((item) => {
  const time = item.at ? String(item.at).slice(11, 19) : "";
  const typed = item.payload === undefined || item.payload === null ? "" : `"${String(item.payload).replace(/\s+/g, " ").trim().slice(0, 60)}"`;
  const detail = [item.tag ? `<${item.tag}>` : "", plain(item.name), typed].filter(Boolean).join(" ");
  return `- \`${time}\` **${plain(item.type || "event")}**${detail ? ` — ${detail}` : ""}`;
});

// The report in three parts: what leads (`lead` components), what goes into
// detail (`details` components), and the pictures as Markdown — `between` the
// two surfaces, and `after` the last. Every fact is written in `grid` form, or
// keeping only the facts ranked `floor` and above.
const reportParts = ({ feedback = "", items = [], actions = [], recording = null, environment: env = null, overview = [], overviewMissed = [], sources = null } = {}, grid, floor) => {
  const b = surface();
  const lead = [];
  const details = [];
  const picks = Array.isArray(items) ? items : [];
  const page = picks.map((item) => item?.selection ?? {}).find((selection) => selection.url || selection.page) ?? {};
  const pageUrl = page.url || page.page || "";
  const title = oneLine(page.page_title);
  const section = Array.isArray(page.section) ? page.section.join(" › ") : "";
  if (pageUrl || title) {
    lead.push(b.card(b.column([
      b.text(title ? `### ${plain(title)}` : ""),
      b.text(link(pageUrl) || ""),
      b.text(section ? plain(section) : "", "caption"),
    ])));
  }
  const request = String(feedback ?? "").trim();
  if (request) lead.push(b.card(b.column([b.text("요청 내용", "caption"), b.text(request)])));
  if (picks.length) {
    details.push(b.text(`**선택한 요소 ${picks.length}개**`));
    picks.forEach((item, index) => details.push(pickCard(b, item ?? {}, index, { grid, floor, pageUrl })));
  }
  const shotUrl = (kind) => (Array.isArray(overview) ? overview : [])
    .map((shot) => (shot?.kind === kind ? sourceOf(shot?.attachment, sources) : "")).find(Boolean) ?? "";
  const viewport = shotUrl("viewport");
  const fullPage = shotUrl("full_page");
  const storyboard = sourceOf(recording?.storyboard, sources);
  // Until their addresses are known, the files are only named.
  const unnamed = [
    ...(Array.isArray(overview) ? overview : []).map((shot) => ({ label: shotName(shot?.kind), attachment: String(shot?.attachment ?? ""), url: sourceOf(shot?.attachment, sources) })),
    ...(recording?.storyboard ? [{ label: "영상 갈피", attachment: String(recording.storyboard), url: storyboard }] : []),
  ].filter((file) => file.attachment && !file.url);
  if (unnamed.length) {
    details.push(b.card(b.column([
      b.text("**첨부 파일**"),
      b.text(unnamed.map((file) => `- ${file.label}: ${code(file.attachment)}`).join("\n"), "caption"),
    ])));
  }
  const missed = missedShots(overviewMissed);
  if (missed.length) {
    details.push(b.card(b.column([
      b.text(`**${missed.some((shot) => shot.kind === "full_page") ? "전체 화면" : "현재 화면"} 사진을 담지 못했어요**`),
      b.text(missed.map((shot) => `- ${shotName(shot.kind)}: ${plain(shot.reason)}`).join("\n"), "caption"),
    ])));
  }
  if (recording && Number.isFinite(recording.duration_ms)) {
    const seconds = (recording.duration_ms / 1000).toFixed(1);
    details.push(b.card(b.column([
      b.text(`**화면 녹화** ${seconds}초${Number.isFinite(recording.bytes) ? ` · ${(recording.bytes / 1048576).toFixed(1)}MB` : ""}`),
      b.text(recording.attachment ? `영상 ${code(recording.attachment)}` : "", "caption"),
    ])));
  }
  if (Array.isArray(actions) && actions.length > 0) {
    details.push(b.card(b.column([
      b.text(`**사용자 흐름**${actions.length > 25 ? ` 최근 25개` : ""}`),
      b.text(flowLines(actions).join("\n")),
    ])));
  }
  const environment = environmentFacts(env);
  if (environment.length) {
    details.push(grid
      ? b.row(environment.map(([label, value]) => b.card(b.column([b.text(label, "caption"), b.text(`**${plain(value)}**`)]))))
      : b.text(environment.map(([label, value]) => `- **${label}**: ${plain(value)}`).join("\n")));
  }
  const between = picks
    .map((item, index) => picture(`${index + 1}번 사진 · ${pickHeadline(item?.selection)}`, sourceOf(item?.attachment, sources)))
    .filter(Boolean);
  if (viewport) between.push(picture("현재 화면", viewport));
  const after = [picture("영상 갈피", storyboard), picture("전체 화면", fullPage)].filter(Boolean);
  return {
    components: b.components,
    lead,
    details,
    between: between.length ? ["### 사진", ...between].join("\n\n") : "",
    after: after.join("\n\n"),
  };
};

// Whether the body fits Langboard under the limit of the path that writes it,
// and whether each surface is whole: its fence opens and closes once, so three
// backticks stand nowhere inside it.
const fits = (body, blocks, limit) => body.length <= limit
  && blocks.every((block) => bytes(block) <= SURFACE_LIMIT && (block.match(/```/g) ?? []).length === 2);

// The body in one of its forms, or "" when that would not fit under `limit`.
const bodyIn = (report, grid, floor, limit) => {
  const { components, lead, details, between, after } = reportParts(report, grid, floor);
  if (!lead.length && !details.length) return "";
  const blocks = [];
  // With pictures in between, the lead is its own surface and the rest comes after them.
  const split = Boolean(between) && lead.length > 0 && details.length > 0;
  let text = "";
  if (split) {
    blocks.push(fencedSurface("tweezer_summary", lead, reachedBy(components, lead)));
    text = `${blocks[0]}\n\n${between}\n\n`;
    blocks.push(fencedSurface("tweezer_details", details, reachedBy(components, details)));
    text += blocks[1];
  } else {
    blocks.push(fencedSurface("tweezer_report", [...lead, ...details], components));
    text = blocks[0];
  }
  return fits(text, blocks, limit) ? [text, split ? "" : between, after].filter(Boolean).join("\n\n") : "";
};

/**
 * The card body as Langboard draws it best: A2UI surfaces with the pictures
 * between them as Markdown images. A report too large for it — many picks, long
 * text — is written with fewer facts, then as lines, and at last as plain
 * Markdown (`formatPayloadMarkdown`), which every host shows the same way.
 * `limit` is what the path that writes the body accepts: an app connection
 * takes far more than the native tool, and every fact of a long report stays.
 */
export function formatPayloadBody(report, { limit = BODY_LIMIT } = {}) {
  for (const [grid, floor] of [[true, 0], [true, 7], [false, 0], [false, 7]]) {
    const body = bodyIn(report, grid, floor, limit);
    if (body) return body;
  }
  return formatPayloadMarkdown(report);
}
