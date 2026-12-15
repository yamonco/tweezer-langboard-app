// Builds the frozen card draft (attachment files, markdown body with an
// environment block) and the plain-language summary for the confirm sheet.
// Pure assembly: the session calls stay in composer.js.
import { describeBrowser, describeSend } from "./friendly.js";
import { formatPayloadMarkdown } from "./langboard.js";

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
  resourceUid,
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
  return {
    mode: appMode ? "app" : "direct",
    board,
    title,
    columnUid: columnValue || "leftmost",
    priority: priorityValue || "P2",
    externalId,
    resourceUid: appMode ? resourceUid : null,
    card: null,
    files,
    description: formatPayloadMarkdown({
      feedback: details,
      items: items.map((item, index) => ({ selection: item.selection, comment: item.comment, attachment: files[index].filename })),
      actions,
      recording: recording ? { duration_ms: recording.duration_ms, bytes: recording.bytes } : null,
      environment: describeEnvironment(items),
    }),
  };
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
