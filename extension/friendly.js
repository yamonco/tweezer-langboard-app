// Plain-language copy and error translation shared by the panel and the page
// script. Pure functions only: no DOM and no chrome APIs, safe to import under
// plain Node. The Korean copy is what an elderly, non-technical user actually
// reads, so it stays short, polite and free of jargon.
import { missedShotReason } from "./report-format.js";

const SENTENCE_END = /(?:요[.!?]|습니다|니다|에요|해요|해 주세요)(?=\s|$)/;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;
const IMAGE_FILE = /\.(jpe?g|png)$/i;
const VIDEO_FILE = /\.webm$/i;
const KB = 1024;
const MB = 1024 * 1024;

// Error patterns are matched from specific to generic: capture hiccups arrive
// as exact one-word messages and must be checked before the loose patterns,
// and auth codes must win over bare HTTP statuses.
const NETWORK_MESSAGE = /failed to fetch|networkerror/i;
const ADDRESS_MESSAGE = /discovery|issuer|registration endpoint/i;
const RECORD_MESSAGE = /getDisplayMedia|Display media|NotAllowedError|permission dismissed|MediaRecorder|Unsupported video type|not supported/i;
const SIZE_MESSAGE = /too large|exceeds|message length|quota/i;
// Chrome's own pages can never be picked, however the person invokes Tweezer; a
// web page Tweezer has not been invoked on yet can, once its icon is pressed.
const CHROME_PAGE_MESSAGE = /chrome:\/\/ URL|Cannot access contents of url "chrome:/i;
const PERMISSION_MESSAGE = /activeTab|Cannot access contents of|Cannot access|missing host permission|scripting|executeScript/i;
const PORT_MESSAGE = /The message port closed|Could not establish connection|Receiving end does not exist/i;
const CANCEL_MESSAGE = /user rejected|cancelled|canceled|AbortError/i;
// Bare one-word messages thrown by the capture code; matched exactly so they
// are never confused with look-alike server or permission errors.
const CAPTURE_MESSAGES = new Set(["unsupported_scroll", "too_large", "memory_limit", "capture_failed"]);

export const QUICK_PHRASES = Object.freeze({
  element: Object.freeze([
    "안 눌러져요",
    "글자가 작아요",
    "여기가 이상해요",
    "너무 느려요",
    "헷갈려요",
    "누른 뒤에 아무 일도 없어요",
  ]),
  request: Object.freeze([
    "이렇게 고쳐 주세요",
    "처음 쓰는 사람도 쓸 수 있게 해 주세요",
    "어디로 눌러야 할지 모르겠어요",
    "이 화면에서 멈췄어요",
    "들어갈 때마다 다시 로그인해야 해요",
    "글씨를 크게 해 주세요",
  ]),
});

export const STEPS = Object.freeze([
  Object.freeze({ id: "pick", label: "고르기" }),
  Object.freeze({ id: "describe", label: "설명하기" }),
  Object.freeze({ id: "send", label: "보내기" }),
]);

export function friendlyError(error, { offline = typeof navigator !== "undefined" && navigator.onLine === false } = {}) {
  const code = typeof error?.code === "string" ? error.code : "";
  const status = Number(error?.status ?? 0) || 0;
  const message = typeof error?.message === "string" ? error.message : String(error ?? "");
  if (offline || NETWORK_MESSAGE.test(message) || error?.name === "NetworkError") {
    return { title: "인터넷이 끊겼어요", hint: "와이파이나 인터넷을 다시 연결한 뒤 눌러 주세요." };
  }
  if (!error) return { title: "문제가 생겼어요", hint: "다시 한 번 눌러 주세요." };
  // The app connection is an administrator's setup; its failures point there, not at the sign-in.
  if (code === "app_credential") {
    return { title: "Tweezer 앱 연결이 끊겼어요", hint: "관리자에게 Tweezer 연결 자격 증명을 다시 요청해 주세요." };
  }
  if (code === "app_denied" || code === "missing_connection_credential") {
    return { title: "이 게시판은 앱 소유 문의가 준비되지 않았어요", hint: "관리자에게 게시판의 Tweezer 권한과 사이트 선택을 요청해 주세요." };
  }
  if (code === "auth_expired" || status === 401) {
    return { title: "로그인이 풀렸어요", hint: "다시 로그인하면 하던 일을 이어갈 수 있어요." };
  }
  if (status === 403) return { title: "이 문의를 보낼 수 없어요", hint: "관리자에게 문의해 주세요." };
  if (status === 404) return { title: "주소를 찾지 못했어요", hint: "LangBoard 주소를 다시 확인해 주세요." };
  if (code === "too_large" || code === "unsupported_type") {
    return { title: "내용이 너무 커요", hint: "영상을 더 짧게 녹화하거나 전체 화면 사진을 빼고 다시 보내 주세요." };
  }
  if (status === 429) {
    return { title: "잠시 후 다시 시도해 주세요", hint: "LangBoard가 많이 바쁘니 1분 뒤에 다시 눌러 주세요." };
  }
  if (status >= 500) return { title: "LangBoard가 잠시 쉬고 있어요", hint: "1분 뒤에 다시 눌러 주세요." };
  if (code === "oauth_contract" || ADDRESS_MESSAGE.test(message)) {
    return { title: "LangBoard 주소가 아니에요", hint: "주소를 다시 확인하거나 관리자에게 문의해 주세요." };
  }
  // "network_error" is today's reachability code in langboard.js; "unreachable"
  // is the code planned to replace it, so both get the same gentle copy.
  if (code === "unreachable" || code === "network_error") {
    return { title: "LangBoard에 연결하지 못했어요", hint: "주소를 다시 확인하고 인터넷이 연결돼 있는지 봐 주세요." };
  }
  if (error?.name === "NotAllowedError" || code === "not_supported" || RECORD_MESSAGE.test(message)) {
    return { title: "화면 기록을 시작하지 못했어요", hint: "화면 공유 창이 뜨면 '공유'를 눌러 주세요. 계속 안 되면 사진으로만 보내 주세요." };
  }
  if (code === "unsupported") {
    return { title: "이 LangBoard에서는 쓸 수 없는 기능이에요", hint: "관리자에게 문의해 주세요." };
  }
  if (message === "tab_inactive" || code === "tab_inactive") {
    return { title: "페이지가 바뀌었어요", hint: "원래 페이지로 돌아가 다시 골라 주세요." };
  }
  if (message === "page_changed" || code === "page_changed") {
    return { title: "페이지가 달라졌어요", hint: "다시 골라 주세요." };
  }
  if (CAPTURE_MESSAGES.has(message) || CAPTURE_MESSAGES.has(code)) {
    return { title: "화면 사진을 찍지 못했어요", hint: "페이지를 조금 스크롤한 뒤 다시 눌러 주세요." };
  }
  if (status === 413 || SIZE_MESSAGE.test(message)) {
    return { title: "내용이 너무 커요", hint: "영상을 더 짧게 녹화하거나 전체 화면 사진을 빼고 다시 보내 주세요." };
  }
  if (CHROME_PAGE_MESSAGE.test(message)) {
    return { title: "이 페이지는 고를 수 없어요", hint: "Chrome의 설정 화면에서는 고를 수 없어요. 일반 웹 페이지를 열어 주세요." };
  }
  // Pressing the icon is all that is asked of the person: a panel that is picking
  // continues by itself once it is pressed, and the other buttons are pressed again
  // only when their own step is wanted.
  if (PERMISSION_MESSAGE.test(message)) {
    return { title: "이 페이지는 아직 읽을 수 없어요", hint: "주소창 옆의 Tweezer 아이콘을 한 번 눌러 주세요." };
  }
  if (PORT_MESSAGE.test(message)) {
    return { title: "연결이 끊겼어요", hint: "Tweezer 아이콘을 눌러 패널을 다시 열어 주세요." };
  }
  if (error?.name === "AbortError" || CANCEL_MESSAGE.test(message)) {
    return { title: "취소했어요", hint: "" };
  }
  const detail = String(error?.message ?? error).slice(0, 160);
  return {
    title: "문제가 생겼어요",
    hint: "다시 한 번 눌러 주세요. 계속 안 되면 관리자에게 문의해 주세요.",
    ...(detail ? { detail } : {}),
  };
}

// `count` is accepted for signature stability; a "고칠 곳 N개" summary may use
// it later, but today the user's own words are always the better title.
export function suggestTitle({ pageTitle = "", host = "", firstComment = "", count = 0 } = {}) {
  const comment = cleanText(firstComment);
  let title;
  if (comment) {
    // Lead with the user's own words, cut at the first finished sentence so a
    // long voice note stays readable on the card.
    const end = SENTENCE_END.exec(comment);
    title = end ? comment.slice(0, end.index + end[0].length) : comment;
  } else {
    const base = cleanText(pageTitle) || cleanText(host);
    title = base ? `${base}에서 고칠 부분` : "고칠 부분";
  }
  return title.slice(0, 60).trim() || "문의합니다";
}

export function currentStep({ items = 0, title = "", picking = false } = {}) {
  const count = Array.isArray(items) ? items.length : Number(items) || 0;
  if (!count) return "pick";
  if (!String(title ?? "").trim()) return "describe";
  return "send";
}

function detectOs(userAgent) {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return "iOS"; // iOS UAs mention "Mac OS X"
  if (/Android/i.test(userAgent)) return "Android"; // Android UAs mention "Linux"
  if (/Windows/i.test(userAgent)) return "Windows";
  if (/Macintosh|Mac OS X/i.test(userAgent)) return "macOS";
  if (/Linux/i.test(userAgent)) return "Linux";
  return "기타";
}

export function describeBrowser(userAgent = "", { viewport = "", language = "" } = {}) {
  const ua = String(userAgent ?? "");
  const name = /Edg\//.test(ua) ? "Edge" : "Chrome";
  const version = /Chrome\/(\d+)/.exec(ua)?.[1] ?? "";
  const os = detectOs(ua);
  let screen = "";
  if (typeof viewport === "string" && viewport.trim()) {
    screen = viewport.trim();
  } else if (viewport && Number.isFinite(Number(viewport.width)) && Number.isFinite(Number(viewport.height))) {
    screen = `${Math.round(Number(viewport.width))}×${Math.round(Number(viewport.height))}`;
  }
  const lang = String(language ?? "").trim();
  const languageLabel = lang ? (/^ko/i.test(lang) ? "한국어" : lang) : "";
  // "Chrome 131" reads as one fact, so name and version share a space while
  // the rest of the facts are separated by "·".
  const main = [name, version].filter(Boolean).join(" ");
  const text = [main, os, screen ? `화면 ${screen}` : "", languageLabel].filter(Boolean).join(" · ");
  return { name, version, os, text };
}

function cleanText(value) {
  return String(value ?? "").replace(CONTROL_CHARS, " ").replace(/\s+/g, " ").trim();
}

function formatSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes >= MB) return `${(bytes / MB).toFixed(1)}MB`;
  return `${Math.max(1, Math.round(bytes / KB))}KB`;
}

function estimateDataUrlBytes(dataUrl) {
  const base64 = String(dataUrl ?? "").split(",", 2)[1] ?? "";
  return Math.floor((base64.length * 3) / 4);
}

function isImageFile(file) {
  const dataUrl = typeof file?.data_url === "string" ? file.data_url : "";
  if (!dataUrl) return false;
  return IMAGE_FILE.test(String(file?.filename ?? "")) || /^data:image\//i.test(dataUrl);
}

function videoRow(recording, fileList) {
  // When the recording's own size is unknown, estimate it from the clip's data
  // URL among the files so the checklist can still show a rough size.
  const clip = fileList.find((file) => VIDEO_FILE.test(String(file?.filename ?? "")) && typeof file?.data_url === "string" && file.data_url.length > 0);
  const estimated = clip ? formatSize(estimateDataUrlBytes(clip.data_url)) : "";
  const parts = [];
  const duration = Number(recording?.duration_ms);
  if (Number.isFinite(duration) && duration > 0) parts.push(`${Math.max(1, Math.round(duration / 1000))}초`);
  const bytes = Number(recording?.bytes);
  if (Number.isFinite(bytes) && bytes > 0) parts.push(formatSize(bytes));
  else if (parts.length && estimated) parts.push(estimated);
  if (!parts.length && estimated) return `화면 영상 (${estimated})`;
  return parts.length ? `화면 영상 (${parts.join(", ")})` : "";
}

export function describeSend({
  items = [],
  files = [],
  overview = false,
  recording = null,
  flowLog = false,
  browserText = "",
  pageTitle = "",
  pageUrl = "",
} = {}) {
  const itemList = Array.isArray(items) ? items : [];
  const fileList = Array.isArray(files) ? files : [];
  const rows = [];
  const images = fileList.filter((file) => isImageFile(file));
  const pickedCount = itemList.length || images.length;
  if (pickedCount > 0) rows.push(`고른 곳 ${pickedCount}개의 사진`);
  const described = itemList.filter((item) => item && typeof item.comment === "string" && item.comment.trim()).length;
  if (described > 0) rows.push(`그중 ${described}개에 내가 쓴 설명`);
  if (String(pageTitle ?? "").trim() || String(pageUrl ?? "").trim()) rows.push("페이지 주소와 이름");
  if (overview) rows.push("전체 화면 사진");
  const video = videoRow(recording, fileList);
  if (video) rows.push(video);
  if (flowLog) rows.push("누른 곳의 기록 (입력한 글자는 포함되지 않아요)");
  const browser = String(browserText ?? "").trim();
  if (browser) rows.push(`브라우저 정보: ${browser}`);
  return rows;
}

// What the result card says about a report that went out short. Nothing is
// said while everything the person was shown is on the card.
export function describeShortfall({ overviewMissed = [], body = "written" } = {}) {
  const notes = [];
  const missed = (Array.isArray(overviewMissed) ? overviewMissed : []).filter((shot) => shot && typeof shot === "object");
  if (missed.length) {
    const shots = [...new Set(missed.map((shot) => (shot.kind === "viewport" ? "현재 화면" : "전체 화면")))].join("·");
    const why = [...new Set(missed.map((shot) => missedShotReason(shot.reason)))].join(", ");
    notes.push(`${shots} 사진을 담지 못했어요. ${why}.`);
  }
  // The files are on the card, only the body could not be changed to show them.
  if (body === "stopped" || body === "unbound") notes.push("사진을 카드 본문에 넣지 못했어요. 카드의 첨부 파일에서 볼 수 있어요.");
  return notes;
}
