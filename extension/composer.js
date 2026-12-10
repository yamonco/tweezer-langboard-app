import { capturePage } from "./capture.js";
import {
  apiOrigin,
  connectSdk,
  deriveUiOrigin,
  formatFeedbackMarkdown,
  isNativeUid,
  normalizeApiAddress,
  reconnectSdk,
  TWEEZER_CARD_PRESENTATION,
} from "./langboard.js";

const byId = (id) => document.getElementById(id);
const connection = byId("connection");
const connectedBar = byId("connected-bar");
const connectedOrigin = byId("connected-origin");
const siteBadge = byId("site-badge");
const disconnectButton = byId("disconnect");
const feedback = byId("feedback");
const signIn = connection.querySelector("button");
const board = byId("board");
const column = byId("column");
const priority = byId("priority");
const siteMap = byId("site-map");
const rememberSite = byId("remember-site");
const resource = byId("resource");
const credential = byId("credential");
const loadResources = byId("load-resources");
const submit = byId("submit");
const status = byId("status");
const pick = byId("pick");
const quickCapture = byId("quick-capture");
const clearCapture = byId("clear-capture");
const optFullpage = byId("opt-fullpage");
const optAnnotate = byId("opt-annotate");
const selectionOut = byId("selection");
const previews = byId("previews");
const recordButton = byId("record");
const recordingPreview = byId("recording-preview");
const createdBanner = byId("created-banner");
const createdTitle = byId("created-title");
const createdLink = byId("created-link");
const cardState = byId("card-state");
const recentSection = byId("recent-section");
const recentList = byId("recent-list");
const server = byId("server");
const titleInput = byId("title");
const detailsInput = byId("details");
const fields = [board, column, priority, resource, titleInput, detailsInput];

const STORAGE_API_ORIGIN = "tweezer.apiOrigin";
const STORAGE_SITE_BOARDS = "tweezer.siteBoards";
const STORAGE_RECENT_CARDS = "tweezer.recentCards";
const SESSION_AUTH_KEY = "tweezer.session";
const SESSION_CREDS_KEY = "tweezer.boardCredentials";

let session = null;
let origin = "";
let siteHost = "";
let pendingTab = null;
let selection = null;
let images = [];
let draft = null;
let submitting = false;
let mediaRecorder = null;
let recordingChunks = [];
let recording = null;
let actions = [];
let cardPollTimer = null;
let polledCard = null;
const uncertainUploads = new Set();

function report(message) {
  status.textContent = message;
}

function errorMessage(error) {
  return error instanceof Error ? error.message : "작업을 완료하지 못했습니다.";
}

function reportError(error) {
  if (error?.code === "auth_expired") {
    void clearSavedSession();
    showLoggedOutState();
    report("Langboard 로그인이 만료됐습니다. 다시 로그인하면 작업 내용을 이어갈 수 있습니다.");
    return;
  }
  report(errorMessage(error));
}

function readyImages() {
  return images.filter((item) => item?.data_url && (item.status === "complete" || item.status === "partial"));
}

function isAppConnectionMode() {
  return Boolean(credential.value.trim() && isNativeUid(resource.value));
}

function updateSubmit() {
  const hasBoard = isNativeUid(board.value);
  const hasTitle = Boolean(titleInput.value.trim());
  const attachCount = readyImages().length + (recording?.blob ? 1 : 0);
  submit.disabled = submitting || !session || !hasBoard || !hasTitle;
  submit.textContent = submitting
    ? "등록하는 중..."
    : attachCount > 0
      ? `Langboard 카드 만들기 (첨부 ${attachCount}개)`
      : "Langboard 카드 만들기";
  const captureBlocked = submitting || !session || !hasBoard;
  pick.disabled = captureBlocked;
  quickCapture.disabled = captureBlocked;
  clearCapture.hidden = !selection && images.length === 0 && !recording;
}

function resetCapture() {
  selection = null;
  images = [];
  selectionOut.textContent = "";
  selectionOut.hidden = true;
  previews.replaceChildren();
  updateSubmit();
}

function recordAction(action) {
  actions.push({ ...action, at: new Date().toISOString() });
}

function setRecordingButton(active) {
  recordButton.textContent = active ? "녹화 중지" : "녹화 시작";
  recordButton.classList.toggle("btn-error", active);
  recordButton.classList.toggle("btn-outline", !active);
}

async function saveSession(nextOrigin, accessToken, expiresAt) {
  if (!chrome.storage?.session) return;
  await chrome.storage.session.set({
    [SESSION_AUTH_KEY]: { origin: nextOrigin, accessToken, expiresAt },
  }).catch(() => {});
}

async function clearSavedSession() {
  if (!chrome.storage?.session) return;
  await chrome.storage.session.remove(SESSION_AUTH_KEY).catch(() => {});
}

async function loadBoardCredential(boardUid) {
  if (!chrome.storage?.session || !isNativeUid(boardUid)) return "";
  const stored = await chrome.storage.session.get(SESSION_CREDS_KEY).catch(() => ({}));
  return stored[SESSION_CREDS_KEY]?.[boardUid] ?? "";
}

async function saveBoardCredential(boardUid, value) {
  if (!chrome.storage?.session || !isNativeUid(boardUid)) return;
  const stored = await chrome.storage.session.get(SESSION_CREDS_KEY).catch(() => ({}));
  const map = { ...(stored[SESSION_CREDS_KEY] ?? {}) };
  if (value) map[boardUid] = value;
  else delete map[boardUid];
  await chrome.storage.session.set({ [SESSION_CREDS_KEY]: map }).catch(() => {});
}

function showConnectedState(targetOrigin) {
  connection.hidden = true;
  connectedBar.hidden = false;
  disconnectButton.hidden = false;
  feedback.hidden = false;
  connectedOrigin.textContent = targetOrigin.replace(/^https?:\/\//, "");
}

function showLoggedOutState() {
  connection.hidden = false;
  connectedBar.hidden = true;
  disconnectButton.hidden = true;
  feedback.hidden = true;
  session = null;
  clearInterval(cardPollTimer);
  updateSubmit();
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function readSiteHost() {
  const tab = await activeTab();
  try {
    const url = new URL(tab?.url ?? "");
    return /^https?:$/.test(url.protocol) ? url.hostname : "";
  } catch {
    return "";
  }
}

async function readSiteBoard(host) {
  if (!host) return "";
  const stored = await chrome.storage.local.get(STORAGE_SITE_BOARDS);
  return stored[STORAGE_SITE_BOARDS]?.[host] ?? "";
}

function renderBoards(projects, favorites, selectedUid) {
  const byUid = new Map(projects.map((item) => [item.uid, item]));
  const favoriteUids = new Set(favorites.map((item) => item.uid));
  const favoriteItems = favorites.filter((item) => byUid.has(item.uid));
  const otherItems = projects.filter((item) => !favoriteUids.has(item.uid));
  const options = [new Option("보드 선택", "")];
  if (favoriteItems.length) {
    const group = document.createElement("optgroup");
    group.label = "즐겨찾기";
    favoriteItems.forEach((item) => group.append(new Option(item.title, item.uid)));
    options.push(group);
  }
  if (otherItems.length) {
    const group = document.createElement("optgroup");
    group.label = "접근 가능한 모든 보드";
    otherItems.forEach((item) => group.append(new Option(item.title, item.uid)));
    options.push(group);
  }
  board.replaceChildren(...options);
  board.value = byUid.has(selectedUid) ? selectedUid : (favoriteItems[0]?.uid ?? projects[0]?.uid ?? "");
}

async function loadColumnsForBoard(boardUid) {
  column.replaceChildren(new Option("첫 번째 칼럼 (자동)", "leftmost"));
  if (!session || !isNativeUid(boardUid)) return;
  try {
    const identity = await session.getBoardIdentity(boardUid);
    const cols = Array.isArray(identity?.columns)
      ? identity.columns
      : Array.isArray(identity?.project?.columns)
        ? identity.project.columns
        : [];
    for (const col of cols) {
      const uid = col?.uid ?? col?.column_uid;
      const name = col?.name ?? col?.title;
      if (isNativeUid(uid) && typeof name === "string" && name.trim()) {
        column.append(new Option(name.trim(), uid));
      }
    }
  } catch {
    // Keep default "leftmost" option if board identity lookup fails.
  }
}

async function refreshSiteMapping({ autoSelectBoard = false } = {}) {
  siteHost = await readSiteHost();
  const remembered = await readSiteBoard(siteHost);
  siteBadge.textContent = siteHost || "웹 페이지 없음";
  siteMap.textContent = siteHost ? `${siteHost}에 선택한 보드 기억` : "HTTP(S) 페이지에서 사이트별 보드 기억";
  if (autoSelectBoard && remembered && Array.from(board.options).some((opt) => opt.value === remembered) && board.value !== remembered) {
    board.value = remembered;
    await onBoardChanged();
  }
  rememberSite.checked = Boolean(remembered && remembered === board.value);
  return remembered;
}

async function onBoardChanged() {
  resource.replaceChildren(new Option("승인된 사이트 미사용 (일반 카드)", ""));
  resource.disabled = true;
  credential.value = await loadBoardCredential(board.value);
  const remembered = await readSiteBoard(siteHost);
  rememberSite.checked = Boolean(remembered && remembered === board.value);
  void loadColumnsForBoard(board.value);
  updateSubmit();
}

async function renderRecentCards() {
  const stored = await chrome.storage.local.get(STORAGE_RECENT_CARDS);
  const list = Array.isArray(stored[STORAGE_RECENT_CARDS]) ? stored[STORAGE_RECENT_CARDS] : [];
  if (!list.length) {
    recentSection.hidden = true;
    return;
  }
  recentSection.hidden = false;
  recentList.replaceChildren(...list.slice(0, 5).map((item) => {
    const li = document.createElement("li");
    li.className = "flex items-center justify-between gap-2 rounded-md border border-base-300/70 px-2.5 py-1.5";
    const span = document.createElement("span");
    span.className = "truncate";
    span.textContent = item.title || item.cardUid;
    const link = document.createElement("a");
    link.className = "link link-primary shrink-0";
    link.href = item.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = "열기 ↗";
    li.append(span, link);
    return li;
  }));
}

async function pushRecentCard(entry) {
  const stored = await chrome.storage.local.get(STORAGE_RECENT_CARDS);
  const prev = Array.isArray(stored[STORAGE_RECENT_CARDS]) ? stored[STORAGE_RECENT_CARDS] : [];
  const next = [entry, ...prev.filter((item) => item.cardUid !== entry.cardUid)].slice(0, 5);
  await chrome.storage.local.set({ [STORAGE_RECENT_CARDS]: next });
  await renderRecentCards();
}

async function pollCardState() {
  if (!session || !polledCard || !isNativeUid(polledCard.board)) return;
  try {
    const page = await session.listProjectCards(polledCard.board, { limit: 50, includeClosed: true });
    const items = Array.isArray(page?.items) ? page.items : Array.isArray(page?.cards) ? page.cards : [];
    const card = items.find((item) => item.card_uid === polledCard.card || item.uid === polledCard.card);
    if (!card) return;
    const columnName = String(card.project_column_name || card.column_name || "");
    const closed = Boolean(card.archived_at || card.closed_at || card.workflow_stage === "closed" || /closed|닫힘|완료/i.test(columnName));
    const colLabel = columnName || (closed ? "닫힌 목록" : "현재 보드");
    cardState.textContent = closed ? `상태: 완료/닫힘 · ${colLabel}` : `현재 위치: ${colLabel}`;
  } catch {
    cardState.textContent = "카드 상태를 확인하지 못했습니다.";
  }
}

function startCardPolling(boardUid, cardUid, titleText) {
  clearInterval(cardPollTimer);
  polledCard = { board: boardUid, card: cardUid };
  const uiOrigin = deriveUiOrigin(origin);
  createdTitle.textContent = titleText || `카드 ${cardUid}`;
  createdLink.href = `${uiOrigin}/board/${boardUid}/${cardUid}`;
  createdBanner.hidden = false;
  cardState.textContent = "카드 위치 확인 중...";
  void pollCardState();
  cardPollTimer = setInterval(() => { void pollCardState(); }, 30000);
}

function renderCaptures() {
  const titles = { viewport: "현재 화면", full_page: "페이지 전체" };
  const statusBadges = {
    complete: { label: "완료", cls: "badge-success" },
    partial: { label: "일부", cls: "badge-warning" },
    failed: { label: "건너뜀", cls: "badge-ghost" },
  };
  previews.replaceChildren(...images.map((capture) => {
    const figure = document.createElement("figure");
    figure.className = "preview-card";
    const caption = document.createElement("figcaption");
    const nameSpan = document.createElement("span");
    nameSpan.textContent = titles[capture.kind] ?? capture.kind;
    const badge = document.createElement("span");
    const info = statusBadges[capture.status] ?? statusBadges.failed;
    badge.className = `badge badge-xs ${info.cls}`;
    badge.textContent = info.label;
    caption.append(nameSpan, badge);
    figure.append(caption);
    if (capture.data_url) {
      const image = document.createElement("img");
      image.src = capture.data_url;
      image.alt = titles[capture.kind] ?? capture.kind;
      figure.append(image);
    }
    return figure;
  }));
}

async function finishConnect(nextSession, target, { restored = false } = {}) {
  const [projects, favoritesResult] = await Promise.all([
    nextSession.listBoards(),
    nextSession.listFavoriteBoards().catch(() => []),
  ]);
  if (draft && !projects.some((item) => item.uid === draft.board)) {
    throw new Error("현재 계정은 이 초안의 보드에 접근할 수 없습니다.");
  }
  await session?.close().catch(() => {});
  session = nextSession;
  origin = target;
  await chrome.storage.local.set({ [STORAGE_API_ORIGIN]: target });
  await saveSession(target, nextSession.accessToken, nextSession.expiresAt);
  const remembered = await refreshSiteMapping();
  renderBoards(projects, favoritesResult, draft?.board ?? remembered);
  showConnectedState(target);
  await onBoardChanged();
  await renderRecentCards();
  if (!projects.length) {
    report("접근 가능한 보드가 없습니다.");
  } else if (restored) {
    report(`세션 복원 완료 · 보드 ${projects.length}개`);
  } else {
    report(`로그인 완료 · 즐겨찾기 ${favoritesResult.length}개, 전체 보드 ${projects.length}개`);
  }
}

async function restoreStartupState() {
  const stored = await chrome.storage.local.get(STORAGE_API_ORIGIN);
  const rememberedOrigin = stored[STORAGE_API_ORIGIN];
  if (typeof rememberedOrigin === "string" && rememberedOrigin) {
    server.value = normalizeApiAddress(rememberedOrigin);
  }
  await renderRecentCards();
  if (!chrome.storage?.session) return;
  const cached = (await chrome.storage.session.get(SESSION_AUTH_KEY).catch(() => ({})))[SESSION_AUTH_KEY];
  if (!cached?.origin || !cached?.accessToken) return;
  if (cached.expiresAt && Date.now() > cached.expiresAt - 30_000) {
    await clearSavedSession();
    return;
  }
  const hasPerm = await chrome.permissions.contains({ origins: [cached.origin + "/*"] }).catch(() => false);
  if (!hasPerm) return;
  report("이전 Langboard 세션 복원 중...");
  try {
    const nextSession = await reconnectSdk(cached.origin, cached.accessToken, cached.expiresAt);
    await finishConnect(nextSession, cached.origin, { restored: true });
  } catch {
    await clearSavedSession();
    showLoggedOutState();
    report("");
  }
}

for (const field of [board, resource, credential, titleInput]) {
  field.addEventListener("input", updateSubmit);
  field.addEventListener("change", updateSubmit);
}

server.addEventListener("input", () => {
  const normalized = normalizeApiAddress(server.value);
  if (normalized !== server.value) server.value = normalized;
});

connection.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (submitting) return;
  signIn.disabled = true;
  submit.disabled = true;
  try {
    const target = apiOrigin(server.value);
    if (draft && target !== origin) throw new Error("이 카드를 끝내려면 같은 Langboard API로 로그인하세요.");
    if (!(await chrome.permissions.request({ origins: [target + "/*"] }))) {
      throw new Error("Langboard 호스트 권한이 거부됐습니다.");
    }
    report("Langboard에 로그인하는 중...");
    const nextSession = await connectSdk(target);
    try {
      await finishConnect(nextSession, target);
    } catch (error) {
      await nextSession.close().catch(() => {});
      throw error;
    }
  } catch (error) {
    reportError(error);
  } finally {
    signIn.disabled = false;
    updateSubmit();
  }
});

disconnectButton.addEventListener("click", async () => {
  await session?.close().catch(() => {});
  await clearSavedSession();
  draft = null;
  resetCapture();
  showLoggedOutState();
  report("로그아웃했습니다.");
});

loadResources.addEventListener("click", async () => {
  if (!session) return report("먼저 Langboard에 로그인하세요.");
  if (!isNativeUid(board.value)) return report("카드를 만들 Langboard 보드를 선택하세요.");
  if (!credential.value.trim()) return report("Tweezer 연결 자격 증명을 입력하세요.");
  loadResources.disabled = true;
  resource.disabled = true;
  try {
    report("승인된 사이트를 불러오는 중...");
    const page = await session.listResources(credential.value.trim(), board.value);
    const sites = page.items.filter((item) => item.resource_type === "site" && isNativeUid(item.resource_uid));
    resource.replaceChildren(
      new Option("승인된 사이트 선택", ""),
      ...sites.map((item) => new Option(item.external_resource_id || item.resource_uid, item.resource_uid)),
    );
    resource.disabled = sites.length === 0;
    if (sites.length === 1) {
      resource.value = sites[0].resource_uid;
    } else if (siteHost) {
      const matched = sites.find((item) => String(item.external_resource_id || "").includes(siteHost));
      if (matched) resource.value = matched.resource_uid;
    }
    await saveBoardCredential(board.value, credential.value.trim());
    report(sites.length ? `승인된 사이트 ${sites.length}개를 불러왔습니다.` : "이 연결에서 사용할 수 있는 승인된 사이트가 없습니다.");
  } catch (error) {
    reportError(error);
  } finally {
    loadResources.disabled = false;
    updateSubmit();
  }
});

board.addEventListener("change", () => {
  void onBoardChanged();
});

rememberSite.addEventListener("change", async () => {
  if (!siteHost) {
    rememberSite.checked = false;
    return report("사이트를 기억하려면 HTTP(S) 페이지를 여세요.");
  }
  const stored = await chrome.storage.local.get(STORAGE_SITE_BOARDS);
  const mappings = { ...(stored[STORAGE_SITE_BOARDS] ?? {}) };
  if (rememberSite.checked && isNativeUid(board.value)) {
    mappings[siteHost] = board.value;
    await chrome.storage.local.set({ [STORAGE_SITE_BOARDS]: mappings });
    return report(`${siteHost}에 선택한 보드를 기억했습니다.`);
  }
  delete mappings[siteHost];
  await chrome.storage.local.set({ [STORAGE_SITE_BOARDS]: mappings });
  report(`${siteHost}의 보드 기억을 지웠습니다.`);
});

async function runCaptureForTab(tab, nextSelection) {
  report(optFullpage.checked ? "현재 화면과 전체 페이지를 캡처하는 중..." : "현재 화면을 캡처하는 중...");
  try {
    const captures = await capturePage(
      tab,
      nextSelection,
      async () => (await chrome.tabs.get(tab.id)).url === tab.url,
      { annotate: optAnnotate.checked, fullPage: optFullpage.checked },
    );
    images = captures;
    renderCaptures();
    const vpOk = images.some((item) => item.kind === "viewport" && item.status === "complete");
    const fpItem = images.find((item) => item.kind === "full_page");
    if (!vpOk) {
      report("화면 캡처에 실패했습니다. 페이지를 새로고침한 뒤 다시 시도하세요.");
    } else if (fpItem && fpItem.status !== "complete") {
      report("현재 화면 캡처 완료 (전체 페이지는 스크롤 구조상 일부만 캡처됐습니다). 바로 등록할 수 있습니다.");
    } else {
      report("캡처 완료! 내용을 확인한 뒤 카드를 등록하세요.");
    }
  } catch (error) {
    report(errorMessage(error));
  } finally {
    updateSubmit();
  }
}

pick.addEventListener("click", async () => {
  pick.disabled = true;
  quickCapture.disabled = true;
  resetCapture();
  try {
    const tab = await activeTab();
    if (!tab?.id || !/^https?:/.test(tab.url ?? "")) throw new Error("요소를 선택하려면 웹 페이지를 여세요.");
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
    pendingTab = tab;
    await chrome.tabs.sendMessage(tab.id, { type: "picker:select" });
    report("페이지에서 요소를 클릭하세요. (Esc 취소)");
  } catch (error) {
    pendingTab = null;
    report(errorMessage(error));
    updateSubmit();
  }
});

quickCapture.addEventListener("click", async () => {
  pick.disabled = true;
  quickCapture.disabled = true;
  resetCapture();
  try {
    const tab = await activeTab();
    if (!tab?.id || !/^https?:/.test(tab.url ?? "")) throw new Error("화면을 캡처하려면 웹 페이지를 여세요.");
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
    selection = {
      tag: "page",
      url: tab.url,
      page: new URL(tab.url).origin + new URL(tab.url).pathname,
      page_title: (tab.title || "").slice(0, 120),
    };
    if (!titleInput.value.trim() && tab.title) {
      titleInput.value = `[${new URL(tab.url).hostname}] ${tab.title.slice(0, 60)}`;
    }
    selectionOut.textContent = `페이지: ${selection.page}`;
    selectionOut.hidden = false;
    await runCaptureForTab(tab, selection);
  } catch (error) {
    report(errorMessage(error));
    updateSubmit();
  }
});

clearCapture.addEventListener("click", () => {
  resetCapture();
  recording = null;
  recordingPreview.hidden = true;
  recordingPreview.removeAttribute("src");
  actions = [];
  report("캡처를 초기화했습니다.");
  updateSubmit();
});

async function startRecording() {
  if (!navigator.mediaDevices?.getDisplayMedia) throw new Error("이 Chrome 버전은 화면 녹화를 지원하지 않습니다.");
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
  recordingChunks = [];
  actions = [];
  mediaRecorder = new MediaRecorder(stream, { mimeType: "video/webm" });
  mediaRecorder.ondataavailable = (event) => { if (event.data.size) recordingChunks.push(event.data); };
  mediaRecorder.onstop = () => {
    const blob = new Blob(recordingChunks, { type: "video/webm" });
    recording = { blob, bytes: blob.size, duration_ms: Date.now() - recording.started_at_ms };
    recordingPreview.src = URL.createObjectURL(blob);
    recordingPreview.hidden = false;
    recordAction({ type: "recording_stopped", bytes: blob.size });
    stream.getTracks().forEach((track) => track.stop());
    setRecordingButton(false);
    updateSubmit();
  };
  recording = { started_at_ms: Date.now() };
  mediaRecorder.start(250);
  recordAction({ type: "recording_started" });
  const tab = await activeTab();
  if (tab?.id) await chrome.tabs.sendMessage(tab.id, { type: "recording:on" }).catch(() => {});
  setRecordingButton(true);
}

function stopRecording() {
  if (mediaRecorder?.state === "recording") {
    recordAction({ type: "recording_stop_requested" });
    mediaRecorder.stop();
  }
}

recordButton.addEventListener("click", async () => {
  try {
    if (mediaRecorder?.state === "recording") stopRecording();
    else await startRecording();
  } catch (error) {
    report(errorMessage(error));
    setRecordingButton(false);
  }
});

chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.frameId !== 0) return;
  if (message.type === "recording:action") {
    recordAction(message.action);
    return;
  }
  if (sender.tab?.id !== pendingTab?.id || !pendingTab) return;
  if (message.type === "picker:cancelled" || message.type === "page:clear") {
    pendingTab = null;
    updateSubmit();
    report("요소 선택을 취소했습니다.");
    return;
  }
  if (message.type !== "selection") return;
  const tab = pendingTab;
  pendingTab = null;
  selection = message.selection;
  recordAction({ type: "element_selected", tag: selection.tag, name: selection.selector, page: selection.page });
  const label = selection.selector || `<${selection.tag}>`;
  selectionOut.textContent = `선택: ${label}${selection.text ? ` · "${selection.text.slice(0, 40)}"` : ""}`;
  selectionOut.hidden = false;
  if (!titleInput.value.trim()) {
    const hint = selection.text ? selection.text.slice(0, 40) : selection.tag;
    const host = siteHost ? `[${siteHost}] ` : "";
    titleInput.value = `${host}${hint} 개선 요청`.slice(0, 200);
  }
  void runCaptureForTab(tab, selection);
});

chrome.tabs.onActivated.addListener(() => {
  if (session && !submitting) void refreshSiteMapping({ autoSelectBoard: true });
});

chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if (session && !submitting && tab.active && changeInfo.status === "complete") {
    void refreshSiteMapping({ autoSelectBoard: true });
  }
});

feedback.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (submitting || submit.disabled || !isNativeUid(board.value) || !titleInput.value.trim()) return;
  submitting = true;
  updateSubmit();
  signIn.disabled = true;
  fields.forEach((field) => { field.disabled = true; });

  const markdownDescription = formatFeedbackMarkdown({
    feedback: detailsInput.value.trim(),
    selection,
    actions,
    recording: recording ? { duration_ms: recording.duration_ms, bytes: recording.bytes } : null,
  });

  const useAppMode = isAppConnectionMode();
  draft ??= {
    mode: useAppMode ? "app" : "direct",
    board: board.value,
    title: titleInput.value.trim(),
    columnUid: column.value || "leftmost",
    priority: priority.value || "P2",
    externalId: crypto.randomUUID(),
    description: markdownDescription,
    resourceUid: useAppMode ? resource.value : null,
    card: null,
  };

  try {
    if (!draft.card) {
      report("Langboard 카드를 만드는 중...");
      if (draft.mode === "app") {
        const receipt = await session.createAppCard(credential.value.trim(), draft.board, {
          resource_uid: draft.resourceUid,
          external_id: draft.externalId,
          title: draft.title,
          description: draft.description,
          card_type: "element_feedback",
          presentation: TWEEZER_CARD_PRESENTATION,
        });
        draft.card = receipt.card_uid;
      } else {
        const receipt = await session.createDirectCard(draft.board, {
          title: draft.title,
          description: draft.description,
          columnUid: draft.columnUid,
          priority: draft.priority,
          requestUuid: draft.externalId,
        });
        draft.card = receipt.card_uid;
      }
      startCardPolling(draft.board, draft.card, draft.title);
    }

    const uploadable = readyImages();
    for (const image of uploadable) {
      const filename = `tweezer-${draft.externalId}-${image.kind}.jpg`;
      const exists = async () => (await session.listAttachments(draft.board, draft.card))
        .find((item) => item.name === filename || item.filename === filename);
      if (await exists()) continue;
      if (uncertainUploads.has(filename)) {
        throw new Error(`${image.kind === "viewport" ? "현재 화면" : "페이지 전체"} 첨부 확인 중 오류가 발생했습니다.`);
      }
      report(`${image.kind === "viewport" ? "현재 화면" : "페이지 전체"} 캡처를 첨부하는 중...`);
      uncertainUploads.add(filename);
      try {
        await session.uploadAttachment(draft.board, draft.card, filename, image.data_url.split(",", 2)[1]);
      } catch (error) {
        if (!(await exists())) throw error;
      }
      if (!(await exists())) throw new Error("카드에서 첨부를 확인하지 못했습니다.");
    }

    if (recording?.blob) {
      report("화면 녹화를 첨부하는 중...");
      const bytes = new Uint8Array(await recording.blob.arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 8192) {
        binary += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + 8192)));
      }
      await session.uploadAttachment(draft.board, draft.card, `tweezer-${draft.externalId}-interaction.webm`, btoa(binary));
    }

    const createdUid = draft.card;
    const createdBoard = draft.board;
    const createdCardTitle = draft.title;
    const cardUrl = `${deriveUiOrigin(origin)}/board/${createdBoard}/${createdUid}`;
    await pushRecentCard({ cardUid: createdUid, boardUid: createdBoard, title: createdCardTitle, url: cardUrl, at: Date.now() });

    draft = null;
    uncertainUploads.clear();
    fields.forEach((field) => { field.disabled = false; });
    resource.disabled = resource.options.length <= 1;
    resetCapture();
    recording = null;
    recordingPreview.hidden = true;
    recordingPreview.removeAttribute("src");
    actions = [];
    titleInput.value = "";
    detailsInput.value = "";
    report(`카드 등록 완료! (${uploadable.length}개 이미지 첨부됨)`);
  } catch (error) {
    fields.forEach((field) => { field.disabled = false; });
    resource.disabled = resource.options.length <= 1;
    report(draft?.card
      ? `카드(${draft.card})는 생성됐으나 첨부 중 오류: ${error?.code === "auth_expired" ? "다시 로그인해 이어가세요." : errorMessage(error)}`
      : errorMessage(error));
  } finally {
    submitting = false;
    signIn.disabled = false;
    updateSubmit();
  }
});

window.addEventListener("pagehide", () => {
  clearInterval(cardPollTimer);
  if (mediaRecorder?.state === "recording") mediaRecorder.stop();
  if (pendingTab) void chrome.tabs.sendMessage(pendingTab.id, { type: "picker:off" }).catch(() => {});
  void session?.close().catch(() => {});
}, { once: true });

void restoreStartupState();
updateSubmit();
