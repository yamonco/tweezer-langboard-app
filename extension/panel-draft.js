// Builds the frozen card draft (attachment files, the evidence they belong to,
// and a markdown body with an environment block) and the plain-language summary
// for the confirm sheet. Pure assembly: the session calls stay in composer.js.
import { describeBrowser, describeSend } from "./friendly.js";
import { formatPayloadMarkdown } from "./report-format.js";
import { APP_VERSION } from "./app-info.js";

// The page's viewport as it was when the last element was picked; the panel's
// own size says nothing about the page the report is about.
const pageViewport = (items = []) => {
  const viewport = items.findLast((item) => item.selection?.viewport?.width)?.selection.viewport;
  return viewport ? `${viewport.width}×${viewport.height}` : "";
};

// Viewer facts rendered as the card's "### 환경" block.
export function describeEnvironment(items = []) {
  const { name, version, os } = describeBrowser(navigator.userAgent);
  return {
    browser: [name, version].filter(Boolean).join(" "),
    platform: os,
    viewport: pageViewport(items),
    language: navigator.language ?? "",
  };
}

// The file list for the confirm sheet, without doing any capture work: the
// overview is only shot when the user really sends.
export function previewFiles({ items, recording }) {
  const files = items.map((item, index) => ({ filename: `preview-${index + 1}.jpg`, data_url: item.image.data_url }));
  if (recording?.blob) files.push({ filename: "preview-interaction.webm", data_url: "" });
  return files;
}

const withRequestUuid = (file) => ({
  ...file,
  // One request id per file, frozen with the draft so retries replay the same upload.
  requestUuid: crypto.randomUUID(),
});

// The overview shots and the recording files are named after the request, so
// each one is recognized by its name however the recorder ordered it.
const overviewKind = (filename) => (filename.endsWith("-viewport.jpg") ? "viewport" : filename.endsWith("-full_page.jpg") ? "full_page" : null);
const isRecordingVideo = (filename) => filename.endsWith("-interaction.webm");
const isStoryboard = (filename) => filename.endsWith("-storyboard.jpg");

/**
 * The card body. Without `sources` it names every file; with the addresses
 * Langboard returned for those files it shows each one as an image too.
 */
export const draftDescription = (draft, sources = null) => formatPayloadMarkdown({
  feedback: draft.feedback,
  items: draft.evidence,
  actions: draft.actions,
  recording: draft.recording,
  environment: draft.environment,
  overview: draft.overview,
  sources,
});

// A rectangle in page pixels, as the picker measured it. Only the edges that
// were measured are written: a viewport has a size and no position.
const rectOf = (rect) => {
  if (!rect || typeof rect !== "object") return null;
  const out = {};
  for (const edge of ["x", "y", "width", "height"]) {
    if (Number.isFinite(rect[edge])) out[edge] = Math.round(rect[edge]);
  }
  return Object.keys(out).length ? out : null;
};

// Text that goes into a metadata value is cut, never dropped: a long selector
// or comment still tells the reader where to look.
const clip = (value, limit) => {
  const text = typeof value === "string" ? value.trim() : "";
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
};

/**
 * The card's own metadata, as [key, value] pairs. One `tweezer.pick.N` entry
 * holds everything known about one pick: its CSS selector, position and size,
 * the viewport it was seen in, the page, the text and the file that shows it.
 * Keys stay under `tweezer.` and away from words Langboard reserves
 * (token, secret, session, ...), which its public metadata refuses.
 */
export function cardMetadata(draft, { version = APP_VERSION } = {}) {
  const picks = Array.isArray(draft.evidence) ? draft.evidence : [];
  const entries = [
    ["tweezer.source", `tweezer-chrome/${version}`],
    ["tweezer.request_id", draft.externalId],
  ];
  const first = picks[0]?.selection ?? {};
  const pageUrl = clip(first.url || first.page, 1000);
  const pageTitle = clip(first.page_title, 200);
  if (pageUrl) entries.push(["tweezer.page_url", pageUrl]);
  if (pageTitle) entries.push(["tweezer.page_title", pageTitle]);
  if (draft.environment && Object.keys(draft.environment).length) entries.push(["tweezer.environment", JSON.stringify(draft.environment)]);
  entries.push(["tweezer.picks", String(picks.length)]);
  picks.forEach(({ selection = {}, comment = "", attachment = "" } = {}, index) => {
    entries.push([`tweezer.pick.${index + 1}`, JSON.stringify({
      kind: clip(selection.tag, 40) || null,
      selector: clip(selection.selector, 600) || null,
      rect: rectOf(selection.rect),
      viewport_rect: rectOf(selection.viewport_rect),
      viewport: rectOf(selection.viewport),
      page_url: clip(selection.url || selection.page, 1000) || null,
      page_title: clip(selection.page_title, 200) || null,
      text: clip(selection.text, 200) || null,
      comment: clip(comment, 500) || null,
      attachment: attachment || null,
    })]);
  });
  if (draft.overview?.length) entries.push(["tweezer.overview", JSON.stringify(draft.overview)]);
  if (draft.recording) entries.push(["tweezer.recording", JSON.stringify(draft.recording)]);
  return entries;
}

export async function buildDraft({
  items,
  wantOverview,
  captureOverview,
  recording,
  recordingFiles,
  board,
  columnValue,
  priorityValue,
  title,
  details,
  actions,
  appMode,
  report,
}) {
  const externalId = crypto.randomUUID();
  const files = items.map((item, index) => withRequestUuid({
    filename: `tweezer-${externalId}-${String(index + 1).padStart(2, "0")}.jpg`,
    data_url: item.image.data_url,
    label: `${index + 1}번 사진`,
  }));
  if (wantOverview && items.length) {
    report?.("전체 화면 사진도 담는 중...");
    for (const image of await captureOverview()) {
      if (image.status === "complete" || image.status === "partial") {
        files.push(withRequestUuid({
          filename: `tweezer-${externalId}-${image.kind}.jpg`,
          data_url: image.data_url,
          label: image.kind === "viewport" ? "현재 화면" : "전체 화면",
        }));
      }
    }
  }
  for (const file of await recordingFiles(externalId)) files.push(withRequestUuid(file));
  // What the card says about each file, kept without the image bytes so the
  // body and the metadata can be written again after the files are stored.
  const evidence = items.map((item, index) => ({ selection: item.selection, comment: item.comment, attachment: files[index].filename }));
  const overview = files.flatMap((file) => {
    const kind = overviewKind(file.filename);
    return kind ? [{ kind, attachment: file.filename }] : [];
  });
  const recordingFile = files.find((file) => isRecordingVideo(file.filename));
  const storyboard = files.find((file) => isStoryboard(file.filename));
  const draft = {
    // "app" is decided by the panel's automatic app connection; the resource
    // on the board is resolved when the card is created.
    mode: appMode ? "app" : "direct",
    board,
    title,
    columnUid: columnValue || "leftmost",
    priority: priorityValue || "P2",
    externalId,
    card: null,
    files,
    feedback: details,
    evidence,
    overview,
    recording: recording
      ? {
        duration_ms: recording.duration_ms,
        bytes: recording.bytes,
        attachment: recordingFile?.filename ?? null,
        storyboard: storyboard?.filename ?? null,
      }
      : null,
    actions,
    environment: describeEnvironment(items),
  };
  draft.description = draftDescription(draft);
  return draft;
}

// Plain sentences the confirm sheet shows before anything leaves the panel.
export function confirmSummary({ items, files, overview, recording, flowLog, pageTitle, pageUrl }) {
  return describeSend({
    items,
    files,
    overview,
    recording,
    flowLog,
    browserText: describeBrowser(navigator.userAgent, {
      viewport: pageViewport(items),
      language: navigator.language,
    }).text,
    pageTitle,
    pageUrl,
  });
}
