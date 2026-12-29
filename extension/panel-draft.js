// Builds the frozen card draft (attachment files, the evidence they belong to,
// and a markdown body with an environment block) and the plain-language summary
// for the confirm sheet. Pure assembly: the session calls stay in composer.js.
import { describeBrowser, describeSend } from "./friendly.js";
import { formatPayloadBody } from "./report-format.js";
import { APP_VERSION } from "./app-info.js";
import { appDescriptionLimit, cardDescriptionLimit, noteLimit } from "./langboard.js";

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

// What the path that writes the body accepts, less the room kept for one
// follow-up note. An app connection takes far more than the native tool, so a
// long report keeps every fact there where the native tool would drop them.
const bodyLimit = (mode) => (mode === "app" ? appDescriptionLimit : cardDescriptionLimit) - noteLimit;

/**
 * The card body as Langboard draws it best: one A2UI surface (see
 * `formatPayloadBody`). Without `sources` it names every file; with the
 * addresses Langboard returned for those files it shows each one as an image.
 * A shot of the page that could not be taken is said in the body.
 */
export const draftDescription = (draft, sources = null) => formatPayloadBody({
  feedback: draft.feedback,
  items: draft.evidence,
  actions: draft.actions,
  recording: draft.recording,
  environment: draft.environment,
  overview: draft.overview,
  overviewMissed: draft.overviewMissed,
  sources,
}, { limit: bodyLimit(draft.mode) });

// A rectangle in page pixels, as the picker measured it. Only the edges that
// were measured are written: a viewport has a size and no position.
const rectOf = (rect, digits = 0) => {
  if (!rect || typeof rect !== "object") return null;
  const out = {};
  for (const edge of ["x", "y", "width", "height"]) {
    if (Number.isFinite(rect[edge])) out[edge] = Math.round(rect[edge] * 10 ** digits) / 10 ** digits;
  }
  return Object.keys(out).length ? out : null;
};

// Text that goes into a metadata value is cut, never dropped: a long selector
// or comment still tells the reader where to look.
const clip = (value, limit) => {
  const text = typeof value === "string" ? value.trim() : "";
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
};
// Lists and maps are read as null when nothing of them is there, like a missing fact.
const clipList = (value, limit, max) => {
  const list = (Array.isArray(value) ? value : []).slice(0, max).map((item) => clip(item, limit)).filter(Boolean);
  return list.length ? list : null;
};
const clipMap = (value, limit) => {
  if (!value || typeof value !== "object") return null;
  const out = Object.fromEntries(Object.entries(value).map(([key, item]) => [clip(key, 40), clip(item, limit)]).filter(([, item]) => item));
  return Object.keys(out).length ? out : null;
};

// What else the picker learned about a pick, least important first: when the
// entry would pass Langboard's limit for one value, these are left out from the
// front, so a long page address or comment never costs the whole entry.
const PICK_FACTS = [
  ["classes", (value) => clipList(value, 40, 6)],
  ["rules", (value) => clipList(value, 60, 12)],
  ["path", (value) => clipList(value, 80, 5)],
  ["item", (value) => clip(value, 160)],
  ["landmark", (value) => clip(value, 100)],
  ["states", (value) => clipList(value, 24, 12)],
  ["placeholder", (value) => clip(value, 160)],
  ["form", (value) => clip(value, 120)],
  ["test_id", (value) => clipMap(value, 120)],
  ["section", (value) => clipList(value, 80, 3)],
  ["scroll", (value) => rectOf(value)],
  ["document", (value) => rectOf(value)],
  ["relative", (value) => rectOf(value, 1)],
  ["dpr", (value) => (Number.isFinite(value) ? value : null)],
  ["matches", (value) => (Number.isFinite(value?.count) ? { count: Math.round(value.count), ...(Number.isFinite(value.index) ? { index: Math.round(value.index) } : {}) } : null)],
  ["xpath", (value) => clip(value, 400)],
  ["href", (value) => clip(value, 500)],
  ["name", (value) => clip(value, 120)],
  ["type", (value) => clip(value, 40)],
  ["role", (value) => clip(value, 40)],
  ["label", (value) => clip(value, 160)],
  ["label_source", (value) => clip(value, 24)],
  ["id", (value) => clip(value, 120)],
];

/**
 * One `tweezer.pick.N` value: everything known about one pick — its CSS
 * selector, position and size, the viewport it was seen in, the page, the text
 * and the file that shows it — as one JSON object of at most 4000 characters.
 */
export function pickMetadata({ selection = {}, comment = "", attachment = "" } = {}) {
  const entry = {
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
  };
  const facts = PICK_FACTS.flatMap(([key, read]) => {
    const value = read(selection[key]);
    return value === null || value === undefined || value === "" ? [] : [[key, value]];
  });
  const withFacts = (kept) => JSON.stringify({ ...entry, ...Object.fromEntries(kept) });
  // The entry alone never reaches the limit: every part of it is cut.
  let kept = facts.length;
  let json = withFacts(facts);
  while (json.length > 4000 && kept > 0) json = withFacts(facts.slice(0, --kept));
  return json;
}

/**
 * The card's own metadata, as [key, value] pairs. One `tweezer.pick.N` entry
 * holds everything known about one pick, see `pickMetadata`.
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
  picks.forEach((pick, index) => entries.push([`tweezer.pick.${index + 1}`, pickMetadata(pick)]));
  if (draft.overview?.length) entries.push(["tweezer.overview", JSON.stringify(draft.overview)]);
  if (draft.overviewMissed?.length) entries.push(["tweezer.overview_missed", JSON.stringify(draft.overviewMissed)]);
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
  // A shot of the page that was wanted and not taken is said on the card — with
  // why — instead of being left out without a trace.
  const overviewMissed = [];
  if (wantOverview && items.length) {
    report?.("전체 화면 사진도 담는 중...");
    const shots = await captureOverview();
    for (const image of shots) {
      if (image.status === "failed") {
        overviewMissed.push({ kind: image.kind, reason: image.reason });
      } else if (image.status === "complete" || image.status === "partial") {
        files.push(withRequestUuid({
          filename: `tweezer-${externalId}-${image.kind}.jpg`,
          data_url: image.data_url,
          label: image.kind === "viewport" ? "현재 화면" : "전체 화면",
        }));
      }
    }
    for (const kind of ["viewport", "full_page"]) {
      if (!shots.some((image) => image.kind === kind)) overviewMissed.push({ kind, reason: "capture_failed" });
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
    overviewMissed,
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
