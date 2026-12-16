// How this extension writes a report as a card body. Pure text: no host
// calls and no browser APIs. The Langboard client itself stays app-agnostic.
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
