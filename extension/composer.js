import { captureFailure, capturePage, cropImage, decodeCapture, elementCrop, elementHighlight, overviewTarget, worthAnotherTry } from "./capture.js";
import { openEditor } from "./editor.js";
import {
  apiOrigin,
  appDescriptionLimit,
  cardUrl,
  connectSdk,
  identifyClient,
  isNativeUid,
  LangboardError,
  normalizeApiAddress,
  noteBlock,
  reconnectSdk,
} from "./langboard.js";
import { APP_CAPABILITIES, APP_KEY, APP_NAME, APP_VERSION, ELEMENT_FEEDBACK, elementFeedbackPresentation, NOTE_HEADING } from "./app-info.js";
import { appBoardSupported, appBoardUnavailable, appFileKey, dataUrlBytes, resolveAppResource } from "./app-flow.js";
import { writeCardMetadata, writeFinalBody } from "./app-card.js";
import { QUICK_PHRASES, STEPS, currentStep, describeShortfall, friendlyError, suggestTitle } from "./friendly.js";
import { mountSteps } from "./steps.js";
import { mountChips } from "./chips.js";
import { openConfirmSheet } from "./confirm-sheet.js";
import { applyPrefs, createPrefStore, playCue } from "./prefs.js";
import { speak, stopSpeaking } from "./speech.js";
import { getActiveServerExtra, listServers, rememberServer, setActiveServer } from "./server.js";
import { markTourSeen, mountTour, openHelp, shouldShowTour } from "./onboarding.js";
import { buildDraft, cardMetadata, confirmSummary, draftDescription, previewFiles } from "./panel-draft.js";
import { clearLastBoard, readLastBoard, writeLastBoard } from "./board-memory.js";
import { createRecorder } from "./panel-record.js";
import { createRecentCards } from "./panel-recent.js";
import { createWorkspace } from "./panel-workspace.js";
import { attachFieldVoice, createTabVoiceRelay, createVoiceCoordinator, MIC_ICON } from "./panel-voice.js";
import { createMicPermission } from "./mic-permission.js";
import { checkAddress, renderServerList } from "./panel-connection.js";
import { clearAuth, keepAuthOutOfContentScripts, loadAuth, saveAuth } from "./auth-store.js";

const byId = (id) => document.getElementById(id);
const connection = byId("connection");
const connectedBar = byId("connected-bar");
const connectedOrigin = byId("connected-origin");
const siteBadge = byId("site-badge");
const signinNote = byId("signin-note");
const disconnectButton = byId("disconnect");
const feedback = byId("feedback");
const signIn = connection.querySelector('button[type="submit"]');
const stepsEl = byId("steps");
const status = byId("status");
const serverListWrap = byId("server-list-wrap");
const serverList = byId("server-list");
const server = byId("server");
const verifyButton = byId("verify-server");
const verifyResult = byId("verify-result");
const board = byId("board");
const column = byId("column");
const priority = byId("priority");
const siteMap = byId("site-map");
const rememberSite = byId("remember-site");
const submit = byId("submit");
const pick = byId("pick");
const pickHint = byId("pick-hint");
const quickCapture = byId("quick-capture");
const clearCapture = byId("clear-capture");
const optOverview = byId("opt-overview");
const payload = byId("payload");
const payloadCount = byId("payload-count");
const payloadEmpty = byId("payload-empty");
const titleInput = byId("title");
const titleHint = byId("title-hint");
const detailsInput = byId("details");
const requestPhrases = byId("request-phrases");
const recordButton = byId("record");
const recordingBox = byId("recording-box");
const recordProgress = byId("record-progress");
const recordingPreview = byId("recording-preview");
const recordRemove = byId("record-remove");
const includeTypedValues = byId("include-typed-values");
const home = byId("home");
const doneEl = byId("done");
const doneTitle = byId("done-title");
const doneWarning = byId("done-warning");
const doneNote = byId("done-note");
const doneRetry = byId("done-retry");
const doneOpen = byId("done-open");
const doneFollowup = byId("done-followup");
const followupBox = byId("followup-box");
const followupText = byId("followup-text");
const followupSend = byId("followup-send");
const doneNew = byId("done-new");
const recentSection = byId("recent-section");
const recentList = byId("recent-list");
const overlayRoot = byId("overlay-root");
const editor = byId("editor");
const sending = byId("sending");
const sendingStatus = byId("sending-status");
const sendingBar = byId("sending-bar");
const sendingShots = byId("sending-shots");
const sendingSteps = [...byId("sending-steps").children];
const fields = [board, column, priority, titleInput, detailsInput];

const STORAGE_API_ORIGIN = "tweezer.apiOrigin";
const STORAGE_SITE_BOARDS = "tweezer.siteBoards";
const AUTOSTART_KEY = "tweezer.autostart";
const AUTOSTART_MAX_AGE_MS = 120_000;
const STEP_ORDER = STEPS.map((step) => step.id);
// The host learns this extension's name before the first sign-in.
identifyClient(APP_NAME, APP_VERSION);

let session = null;
let appSession = null; // the app connection of this panel page; memory only
let origin = "";
let serverExtra = { ui: "", help: "", at: 0 };
let savedServers = [];
let learnedUiOrigin = ""; // PUBLIC_UI_URL learned from board identity, per session
let siteHost = "";
let pageTitle = "";
let pageUrl = "";
let picking = false;
let items = [];
let draft = null; // frozen submission; an unchanged retry resends exactly this card
let pendingUpload = null; // a created card whose files did not all arrive
let workspaceBoard = ""; // board uid restored from the workspace snapshot
// The boards the person last used on this Langboard, by site and in all: they come back when the panel is reopened.
let lastBoard = { board: "", sites: {} };
// True once the person chose a board for the report in hand: moving to another page must not replace that choice.
let boardChosen = false;
let submitting = false;
let lastReport = null;
let titleAuto = false;
let tourShown = false;
let prefs = { sounds: true, confirmBeforeSend: true, voiceReadback: false, includeTypedValues: false, largeText: false, highContrast: false };
const pinTabs = new Set();

// --- Prefs ------------------------------------------------------------------------------------
const prefStore = createPrefStore();
keepAuthOutOfContentScripts();

function syncPrefControls() {
  byId("toggle-large").setAttribute("aria-pressed", String(prefs.largeText));
  byId("toggle-contrast").setAttribute("aria-pressed", String(prefs.highContrast));
  includeTypedValues.checked = Boolean(prefs.includeTypedValues);
}

byId("toggle-large").addEventListener("click", () => void prefStore.set({ largeText: !prefs.largeText }));
byId("toggle-contrast").addEventListener("click", () => void prefStore.set({ highContrast: !prefs.highContrast }));
includeTypedValues.addEventListener("change", () => void prefStore.set({ includeTypedValues: includeTypedValues.checked }));
prefStore.subscribe((next) => {
  prefs = next;
  applyPrefs(document.documentElement, prefs);
  syncPrefControls();
});

// Gentle sound plus optional spoken readback for the three key moments.
function sayCue(kind, text) {
  playCue(kind, { enabled: prefs.sounds });
  if (prefs.voiceReadback) speak(text);
}

// --- Status and errors ------------------------------------------------------------------------
function report(message) {
  status.textContent = message;
  if (!message) status.removeAttribute("title");
  if (message && !sending.hidden) sendingStatus.textContent = message;
}

// --- Sending layer ----------------------------------------------------------------------------
// While a report is on its way the whole panel is one picture of the send: the
// picked shots rise into the plane, and the bar and the step lights follow the
// real progress of the three steps.
const sendingOrder = ["create", "upload", "finish"];

function setSending(on, shots = []) {
  sending.hidden = !on;
  if (!on) return;
  sendingShots.replaceChildren(...shots.slice(0, 5).map((src, index) => {
    const image = new Image(48, 48);
    image.src = src;
    image.alt = "";
    image.className = "sending-shot";
    image.style.setProperty("--i", String(index));
    return image;
  }));
  setProgress(0, "create");
}

function setProgress(fraction, step, message) {
  sendingBar.style.width = `${Math.round(Math.min(1, Math.max(0, fraction)) * 100)}%`;
  const reached = sendingOrder.indexOf(step) + (fraction >= 1 ? 1 : 0);
  sendingSteps.forEach((item, index) => {
    item.dataset.active = String(item.dataset.step === step && fraction < 1);
    item.dataset.done = String(index < reached);
  });
  if (message) sendingStatus.textContent = message;
}

function reportError(error, stage) {
  const { title, hint, detail } = friendlyError(error);
  report(`${title} ${hint}`.trim());
  const note = detail ?? (typeof stage === "string" ? stage : "");
  if (note) status.setAttribute("title", note);
  if (error?.code === "auth_expired") {
    void clearSavedSession();
    showLoggedOutState();
  }
  sayCue("error", title);
}

// --- Steps and quick phrases ------------------------------------------------------------------
const stepsUi = mountSteps(stepsEl, { steps: STEPS });

function updateSteps() {
  const current = currentStep({ items: items.length, title: titleInput.value.trim() });
  const at = STEP_ORDER.indexOf(current);
  stepsUi.update({ current, done: at > 0 ? STEP_ORDER.slice(0, at) : [] });
}

const requestChips = mountChips(requestPhrases, {
  phrases: QUICK_PHRASES.request,
  onPick: (text) => {
    detailsInput.value = detailsInput.value ? `${detailsInput.value.trimEnd()}\n${text}` : text;
    onDraftChanged();
  },
});

// --- Voice ------------------------------------------------------------------------------------
const voices = createVoiceCoordinator();
// One permission watcher for every mic button: the microphone belongs to the
// extension, so the tab that grants it answers them all at once.
const micPermission = createMicPermission();
const fieldVoices = [];
const bindFieldVoice = (buttonId, field, key) => {
  fieldVoices.push(attachFieldVoice({ button: byId(buttonId), field, coordinator: voices, key, micPermission }));
};
bindFieldVoice("voice-title", titleInput, "title");
bindFieldVoice("voice-details", detailsInput, "details");
bindFieldVoice("voice-followup", followupText, "followup");
const tabVoice = createTabVoiceRelay({
  coordinator: voices,
  sendToTab: (tabId, message) => chrome.tabs.sendMessage(tabId, message),
  micPermission,
});

// --- Recent cards -----------------------------------------------------------------------------
const recent = createRecentCards({ section: recentSection, list: recentList });

// --- Workspace snapshot -----------------------------------------------------------------------
const workspace = createWorkspace({
  snapshot: () => ({
    items,
    draft: { title: titleInput.value, details: detailsInput.value, board: board.value, column: column.value, priority: priority.value },
  }),
  applySaved: applySavedWorkspace,
});

// --- Recording --------------------------------------------------------------------------------
const recordingPanel = createRecorder({
  button: recordButton,
  progress: recordProgress,
  preview: recordingPreview,
  remove: recordRemove,
  broadcast: broadcastToTabs,
  getPrefs: () => prefs,
  report,
  onChange: () => updateAll(),
});

// --- Shared update ----------------------------------------------------------------------------
function updateSubmit() {
  const hasBoard = isNativeUid(board.value);
  const hasTitle = Boolean(titleInput.value.trim());
  const blocked = submitting || !session;
  submit.disabled = blocked || !hasBoard || !hasTitle;
  submit.textContent = submitting ? "보내는 중..." : "보내기";
  pick.disabled = blocked;
  quickCapture.disabled = blocked;
  recordButton.disabled = blocked;
  clearCapture.hidden = !items.length && !recordingPanel.hasRecording;
  recordingBox.hidden = !(recordingPanel.active || recordingPanel.hasRecording);
  doneRetry.disabled = submitting;
  doneNew.disabled = submitting;
  pick.textContent = picking
    ? `다 골랐어요 (${items.length}개)`
    : items.length ? `더 고르기 (${items.length}개)` : "고치고 싶은 곳 고르기";
  pick.classList.toggle("btn-outline", picking);
  pickHint.textContent = picking
    ? "화면에서 클릭하거나 드래그로 영역을 골라 주세요. 다 골랐으면 이 버튼을 눌러 주세요."
    : items.length
      ? "담은 곳이 아래에 쌓여요. 계속 고르거나 바로 보내도 돼요."
      : "누른 뒤 화면에서 고치고 싶은 곳을 클릭하거나 드래그로 영역을 그려 주세요.";
}

function updateAll() {
  updateSubmit();
  updateSteps();
}

function onDraftChanged() {
  // An edited report is a new report: the next send freezes it again.
  if (!submitting) draft = null;
  updateAll();
  workspace.schedule();
}

// --- Session storage helpers ------------------------------------------------------------------
// The sign-in outlives Chrome restarts and extension reloads. It is saved
// whole, refresh token included, before the panel first uses it.
async function saveSession(nextSession, nextOrigin) {
  await saveAuth({
    origin: nextOrigin,
    accessToken: nextSession.accessToken,
    expiresAt: nextSession.expiresAt,
    refreshToken: nextSession.refreshToken,
    clientId: nextSession.clientId,
  });
}

const clearSavedSession = () => clearAuth();

// App mode is a property of the picked board: the sign-in's app connection
// lists the boards that receive the app's cards, and a report picked on one
// of them goes through that connection. Every other listed board keeps the
// direct flow.
function isAppBoard(boardUid) {
  return Boolean(appSession?.boards.some((entry) => entry.uid === boardUid));
}

// Of the boards the connection names, the ones that grant the app everything
// one report needs. A board that grants less would take the card and then
// refuse its files, so it is left out here: it stays listed only where the
// account's own boards name it, and the direct flow carries the report.
function supportedAppSession(app) {
  const boards = (app?.boards ?? []).filter((entry) => appBoardSupported(entry, APP_CAPABILITIES));
  return boards.length && app ? Object.freeze({ ...app, boards: Object.freeze(boards) }) : null;
}

const isAppMode = () => isAppBoard(board.value);

// --- Connected / logged-out views -------------------------------------------------------------
function showConnectedState(targetOrigin) {
  connection.hidden = true;
  connectedBar.hidden = false;
  disconnectButton.hidden = false;
  home.hidden = false;
  feedback.hidden = false;
  stepsEl.hidden = false;
  connectedOrigin.textContent = targetOrigin.replace(/^https?:\/\//, "");
  if (!tourShown) {
    tourShown = true;
    void shouldShowTour().then((show) => {
      if (show) mountTour(overlayRoot, { onDone: () => void markTourSeen() });
    });
  }
}

function showLoggedOutState() {
  delete document.body.dataset.view;
  signinNote.hidden = true;
  connection.hidden = false;
  connectedBar.hidden = true;
  disconnectButton.hidden = true;
  home.hidden = true;
  feedback.hidden = true;
  stepsEl.hidden = true;
  doneEl.hidden = true;
  pendingUpload = null;
  session = null;
  appSession = null;
  learnedUiOrigin = "";
  picking = false;
  doneFollowup.hidden = true;
  followupBox.hidden = true;
  for (const tabId of pinTabs) void chrome.tabs.sendMessage(tabId, { type: "pick:stop" }).catch(() => {});
  updateAll();
}

// --- Tabs and site mapping --------------------------------------------------------------------
async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

const hostOf = (url) => {
  try {
    const parsed = new URL(url ?? "");
    return /^https?:$/.test(parsed.protocol) ? parsed.hostname : "";
  } catch {
    return "";
  }
};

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
  const options = [new Option("게시판 선택", "")];
  if (favoriteItems.length) {
    const group = document.createElement("optgroup");
    group.label = "즐겨찾기";
    favoriteItems.forEach((item) => group.append(new Option(item.title, item.uid)));
    options.push(group);
  }
  if (otherItems.length) {
    const group = document.createElement("optgroup");
    group.label = "접근 가능한 모든 게시판";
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
    // The identity's url is "{PUBLIC_UI_URL}/board/{uid}": the part before it is the real UI origin.
    if (!learnedUiOrigin && typeof identity?.url === "string") {
      const at = identity.url.lastIndexOf("/board/");
      if (at > 0) learnedUiOrigin = identity.url.slice(0, at);
    }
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
    // Keep the default "leftmost" option if board identity lookup fails.
  }
}

// The board to offer on a site: the one last used from it, before the one remembered for it.
const boardFor = (host, remembered) => lastBoard.sites[host] || remembered || "";

async function rememberBoard(boardUid, host = siteHost) {
  if (!origin || !isNativeUid(boardUid)) return;
  lastBoard = await writeLastBoard(chrome.storage.local, origin, { board: boardUid, host }).catch(() => null) ?? lastBoard;
}

async function refreshSiteMapping({ autoSelectBoard = false } = {}) {
  const tab = await activeTab();
  siteHost = hostOf(tab?.url);
  pageTitle = tab?.title ?? "";
  pageUrl = /^https?:/.test(tab?.url ?? "") ? tab.url : "";
  const remembered = await readSiteBoard(siteHost);
  const wanted = boardFor(siteHost, remembered);
  siteBadge.textContent = siteHost || "웹 페이지 없음";
  siteMap.textContent = siteHost ? `${siteHost}에서 선택한 게시판 기억` : "웹 페이지에서 사이트별 게시판 기억";
  if (autoSelectBoard && wanted && Array.from(board.options).some((opt) => opt.value === wanted) && board.value !== wanted) {
    board.value = wanted;
    await onBoardChanged();
  }
  rememberSite.checked = Boolean(remembered && remembered === board.value);
  return remembered;
}

async function onBoardChanged() {
  const remembered = await readSiteBoard(siteHost);
  rememberSite.checked = Boolean(remembered && remembered === board.value);
  void loadColumnsForBoard(board.value);
  onDraftChanged();
}

const linkFor = (boardUid, cardUid) => cardUrl({ apiOrigin: origin, uiOrigin: learnedUiOrigin || serverExtra.ui, board: boardUid, card: cardUid });

// --- Connection form --------------------------------------------------------------------------
async function refreshServerList() {
  savedServers = await listServers();
  renderServerList(serverList, savedServers, origin);
  serverListWrap.hidden = savedServers.length === 0;
}

serverList.addEventListener("change", () => {
  if (!serverList.value) return;
  server.value = serverList.value;
  const entry = savedServers.find((item) => item.origin === serverList.value);
  if (entry) serverExtra = { ui: entry.ui, help: entry.help, at: entry.at };
});

verifyButton.addEventListener("click", async () => {
  verifyButton.disabled = true;
  verifyResult.textContent = "주소를 확인하는 중...";
  const outcome = await checkAddress(server.value);
  verifyResult.textContent = outcome.text;
  verifyButton.disabled = false;
});

server.addEventListener("input", () => {
  const normalized = normalizeApiAddress(server.value);
  if (normalized !== server.value) server.value = normalized;
});

async function finishConnect(nextSession, target, { restored = false } = {}) {
  const [projects, favoritesResult] = await Promise.all([
    nextSession.listBoards(),
    nextSession.listFavoriteBoards().catch(() => []),
  ]);
  // The app step never blocks or breaks the sign-in: a host without the
  // connect_app tool, any failure, or an empty board list silently keeps
  // the direct flow. The credential stays in memory for this panel page.
  let app = null;
  try {
    app = await nextSession.connectApp(APP_KEY);
  } catch {
    app = null;
  }
  const supported = supportedAppSession(app);
  const appBoards = supported?.boards ?? [];
  if (draft && ![...appBoards, ...projects].some((item) => item.uid === draft.board)) {
    throw new Error("이 문의를 이어서 보내려면 같은 게시판을 볼 수 있는 계정이 필요해요.");
  }
  await session?.close().catch(() => {});
  session = nextSession;
  appSession = supported;
  origin = target;
  learnedUiOrigin = "";
  // The registry keeps ui/help beside the origin; the active key stays a bare origin string.
  await rememberServer({ origin: target }).catch(() => {});
  await setActiveServer({ origin: target }).catch(() => {});
  await chrome.storage.local.set({ [STORAGE_API_ORIGIN]: target }).catch(() => {});
  serverExtra = await getActiveServerExtra();
  await saveSession(nextSession, target);
  const remembered = await refreshSiteMapping();
  // What the person chose before comes back first: the board last used from this site, the one remembered for it, the last one used at all.
  lastBoard = await readLastBoard(chrome.storage.local, target).catch(() => ({ board: "", sites: {} }));
  boardChosen = false;
  // The app's boards come first; the boards the account already used stay listed after them.
  const listed = [...appBoards, ...projects.filter((item) => !isAppBoard(item.uid))];
  renderBoards(listed, favoritesResult, draft?.board || workspaceBoard || boardFor(siteHost, remembered) || lastBoard.board);
  // Said only where Langboard issued a refresh token: that is what keeps the
  // sign-in alive on this device.
  signinNote.hidden = !nextSession.refreshToken;
  showConnectedState(target);
  await onBoardChanged();
  await recent.render();
  await refreshServerList();
  if (!projects.length && !appBoards.length) {
    // The connect_app answer names the real gap: without it, only the
    // administrator knows why no board is listed.
    report(app
      ? "보낼 보드가 없습니다. 관리자가 보드에 Tweezer 앱을 연결하고 권한을 모두 허용했는지 확인해 주세요."
      : "보낼 수 있는 게시판이 없어요. 관리자에게 확인해 주세요.");
  } else if (restored) {
    report("로그인을 되찾았어요. 하던 작업을 이어갈 수 있어요.");
  } else {
    report("로그인했어요! 고치고 싶은 곳을 골라 주세요.");
  }
  updateAll();
  await consumeAutostart();
}

async function restoreStartupState() {
  serverExtra = await getActiveServerExtra();
  await refreshServerList();
  const stored = await chrome.storage.local.get(STORAGE_API_ORIGIN);
  const rememberedOrigin = stored[STORAGE_API_ORIGIN];
  if (typeof rememberedOrigin === "string" && rememberedOrigin) {
    server.value = normalizeApiAddress(rememberedOrigin);
  }
  await recent.render();
  const saved = await loadAuth().catch(() => null);
  if (!saved) return;
  const hasPerm = await chrome.permissions.contains({ origins: [saved.origin + "/*"] }).catch(() => false);
  if (!hasPerm) return;
  report("이전 로그인을 되찾는 중...");
  try {
    const nextSession = await reconnectSdk(saved.origin, saved);
    await finishConnect(nextSession, saved.origin, { restored: true });
  } catch (error) {
    showLoggedOutState();
    if (error?.code === "auth_expired") {
      // Langboard no longer knows this sign-in, so only a fresh one can do.
      await clearSavedSession();
      report("로그인이 풀렸어요. 다시 로그인하면 하던 일을 이어갈 수 있어요.");
    } else {
      // Offline, or Langboard busy: the saved sign-in stays for the next time.
      report("LangBoard에 연결하지 못했어요. 인터넷이 연결되면 패널을 닫았다가 다시 열어 주세요.");
    }
  }
}

connection.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (submitting) return;
  signIn.disabled = true;
  submit.disabled = true;
  try {
    const target = apiOrigin(server.value);
    if (draft && target !== origin) throw new Error("이 문의를 이어서 보내려면 같은 LangBoard 주소로 로그인해 주세요.");
    if (!(await chrome.permissions.request({ origins: [target + "/*"] }))) {
      throw new Error("LangBoard 접근 허가가 거부됐습니다.");
    }
    report("LangBoard에 로그인하는 중...");
    const nextSession = await connectSdk(target);
    try {
      await finishConnect(nextSession, target);
    } catch (error) {
      await nextSession.close().catch(() => {});
      throw error;
    }
  } catch (error) {
    reportError(error, "login");
  } finally {
    signIn.disabled = false;
    updateAll();
  }
});

disconnectButton.addEventListener("click", async () => {
  await session?.revoke();
  await session?.close().catch(() => {});
  await clearSavedSession();
  draft = null;
  pendingUpload = null;
  lastReport = null;
  workspaceBoard = "";
  lastBoard = { board: "", sites: {} };
  boardChosen = false;
  // The boards were that account's; who signs in next chooses again.
  if (origin) void clearLastBoard(chrome.storage.local, origin).catch(() => {});
  stopPicking();
  clearPayload();
  recordingPanel.reset();
  voices.stopAll();
  tabVoice.stopAll();
  workspace.clear();
  showLoggedOutState();
  report("로그아웃했어요.");
});

board.addEventListener("change", () => {
  // The board a person chose is the one to offer again: from this site, and by default.
  boardChosen = true;
  void rememberBoard(board.value);
  void onBoardChanged();
});

rememberSite.addEventListener("change", async () => {
  if (!siteHost) {
    rememberSite.checked = false;
    return report("사이트를 기억하려면 웹 페이지를 열어 주세요.");
  }
  const stored = await chrome.storage.local.get(STORAGE_SITE_BOARDS);
  const mappings = { ...(stored[STORAGE_SITE_BOARDS] ?? {}) };
  if (rememberSite.checked && isNativeUid(board.value)) {
    mappings[siteHost] = board.value;
    await chrome.storage.local.set({ [STORAGE_SITE_BOARDS]: mappings });
    return report(`${siteHost}에서 이 게시판을 기억했어요.`);
  }
  delete mappings[siteHost];
  await chrome.storage.local.set({ [STORAGE_SITE_BOARDS]: mappings });
  report(`${siteHost}의 게시판 기억을 지웠어요.`);
});

// --- Workspace restore ------------------------------------------------------------------------
function applySavedWorkspace(saved) {
  items = saved.items;
  if (saved.draft.title) {
    titleInput.value = saved.draft.title;
    titleAuto = false;
    titleHint.hidden = true;
  }
  if (saved.draft.details) detailsInput.value = saved.draft.details;
  if (saved.draft.board && isNativeUid(saved.draft.board)) workspaceBoard = saved.draft.board;
  // Board options only exist once logged in; prefer the restored board when they do.
  if (isNativeUid(saved.draft.board) && Array.from(board.options).some((opt) => opt.value === saved.draft.board)) {
    board.value = saved.draft.board;
    void onBoardChanged();
  }
  if (saved.draft.column && Array.from(column.options).some((opt) => opt.value === saved.draft.column)) column.value = saved.draft.column;
  if (saved.draft.priority) priority.value = saved.draft.priority;
  renderPayload();
}

async function restoreWorkspace() {
  const restored = await workspace.restore();
  if (restored) report("하던 작업을 이어왔어요.");
  return restored;
}

// --- Payload list -----------------------------------------------------------------------------
const findItem = (id) => items.find((item) => item.id === id);

const itemLabel = (item) => {
  const { selection } = item;
  if (selection.tag === "page") return "현재 화면";
  if (selection.tag === "region") return "드래그해서 고른 영역";
  const preview = selection.text ? ` "${selection.text.slice(0, 48)}"` : "";
  return `${selection.selector || `<${selection.tag}>`}${preview}`;
};

function payloadRow(item, index) {
  const li = document.createElement("li");
  li.className = "payload-item";
  li.dataset.id = item.id;
  const thumb = document.createElement("button");
  thumb.type = "button";
  thumb.className = "payload-thumb";
  thumb.dataset.act = "edit";
  thumb.title = "그림 고치기: 도형 · 글자 · 자르기";
  const image = document.createElement("img");
  image.src = item.image.data_url;
  image.alt = "";
  const number = document.createElement("span");
  number.className = "payload-index";
  number.textContent = String(index + 1);
  thumb.append(image, number);
  const body = document.createElement("div");
  body.className = "min-w-0 flex-1 space-y-1";
  const label = document.createElement("div");
  label.className = "payload-label";
  label.textContent = itemLabel(item);
  const comment = document.createElement("button");
  comment.type = "button";
  comment.className = "payload-comment";
  comment.dataset.act = "comment";
  comment.textContent = item.comment || "설명 추가…";
  comment.classList.toggle("is-placeholder", !item.comment);
  body.append(label, comment);
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "btn btn-ghost btn-xs btn-square payload-remove";
  remove.dataset.act = "remove";
  remove.title = "목록에서 빼기";
  remove.textContent = "✕";
  li.append(thumb, body, remove);
  return li;
}

function renderPayload() {
  payloadCount.textContent = String(items.length);
  payloadEmpty.hidden = items.length > 0;
  payload.replaceChildren(...items.map(payloadRow));
  onDraftChanged();
}

// Pages keep numbered pins for the items; they follow every list change.
const tellPins = (message) => {
  for (const tabId of pinTabs) void chrome.tabs.sendMessage(tabId, message).catch(() => {});
};

function removeItem(id) {
  items = items.filter((item) => item.id !== id);
  renderPayload();
  tellPins({ type: "payload:renumber", ids: items.map((item) => item.id) });
}

function clearPayload() {
  items = [];
  renderPayload();
  tellPins({ type: "payload:clear" });
}

// The first non-empty comment seeds the suggested title.
const firstComment = () => items.find((item) => item.comment?.trim())?.comment.trim() ?? "";

function maybeAutoTitle() {
  if (!titleAuto && titleInput.value.trim()) return;
  titleInput.value = suggestTitle({ pageTitle, host: siteHost, firstComment: firstComment() });
  titleAuto = true;
  titleHint.hidden = false;
  // The suggested title is what lets a report be sent: the button follows it at once.
  updateAll();
}

titleInput.addEventListener("input", () => {
  // Any manual edit owns the title from now on.
  titleAuto = false;
  titleHint.hidden = true;
});

function editComment(li, item) {
  const wrap = document.createElement("div");
  wrap.className = "payload-comment-wrap";
  const row = document.createElement("div");
  row.className = "flex items-start gap-1.5";
  const field = document.createElement("textarea");
  field.className = "textarea textarea-sm payload-comment-edit";
  field.rows = 2;
  field.value = item.comment;
  const mic = document.createElement("button");
  mic.type = "button";
  mic.className = "voice-btn shrink-0";
  mic.setAttribute("aria-label", "말로 쓰기");
  mic.setAttribute("aria-pressed", "false");
  // Static markup constant, never user text.
  mic.innerHTML = MIC_ICON;
  const hint = document.createElement("p");
  hint.className = "voice-hint";
  hint.setAttribute("aria-live", "polite");
  hint.textContent = "마이크를 누르면 말로 쓸 수 있어요";
  row.append(field, mic);
  wrap.append(row, hint);
  const saveMic = attachFieldVoice({ button: mic, field, coordinator: voices, key: "comment", micPermission });
  const settle = () => {
    saveMic.detach();
    item.comment = field.value.trim();
    renderPayload();
  };
  field.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      settle();
    } else if (event.key === "Escape") {
      event.preventDefault();
      saveMic.detach();
      renderPayload();
    }
  });
  field.addEventListener("blur", () => {
    if (!field.isConnected) return;
    settle();
  });
  // Pressing the mic must not blur (and close) the editor.
  wrap.addEventListener("pointerdown", (event) => {
    if (event.target !== field) event.preventDefault();
  });
  li.querySelector('[data-act="comment"]').replaceWith(wrap);
  field.focus();
}

async function editItem(item) {
  let config;
  if (item.sourceDropped || !item.source?.data_url) {
    // The full screenshot was dropped to fit the quota: draw on the item's own image,
    // whose whole area is the crop. Old shape coordinates no longer apply.
    try {
      const bitmap = await createImageBitmap(await (await fetch(item.image.data_url)).blob());
      const size = { width: bitmap.width, height: bitmap.height };
      bitmap.close();
      config = {
        source: { data_url: item.image.data_url, ...size, viewport: { ...size } },
        crop: { x: 0, y: 0, ...size },
        highlight: null,
        shapes: [],
      };
    } catch {
      report("그림을 열지 못했어요. 다시 시도해 주세요.");
      return;
    }
  } else {
    config = { source: item.source, crop: item.crop, highlight: item.highlight, shapes: item.shapes };
  }
  editor.hidden = false;
  openEditor(editor, {
    source: config.source,
    crop: config.crop,
    highlight: config.highlight,
    shapes: config.shapes,
    scale: config.source.viewport ? config.source.width / config.source.viewport.width : 1,
    label: `${items.indexOf(item) + 1}. ${itemLabel(item)}`,
    onSave: async ({ crop, shapes, data_url }) => {
      item.crop = crop;
      item.shapes = shapes;
      item.image = { data_url };
      if (config.source !== item.source) {
        // The item now owns its edited image as the re-crop reference.
        item.source = config.source;
        item.sourceDropped = false;
        item.highlight = null;
      }
    },
    onClose: () => {
      editor.hidden = true;
      renderPayload();
    },
  });
}

payload.addEventListener("click", (event) => {
  const target = event.target.closest("[data-act]");
  const item = findItem(target?.closest("[data-id]")?.dataset.id);
  if (!item) return;
  if (target.dataset.act === "remove") removeItem(item.id);
  else if (target.dataset.act === "edit") void editItem(item);
  else if (target.dataset.act === "comment") editComment(target.closest("[data-id]"), item);
});

clearCapture.addEventListener("click", () => {
  clearPayload();
  recordingPanel.reset();
  workspace.clear();
  report("담은 내용을 비웠어요.");
});

// --- Picking ----------------------------------------------------------------------------------
// A pick is screenshotted before the page shows its comment box, so the image is clean.
async function captureSource(tab, viewport) {
  const [active] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
  if (active?.id !== tab.id) throw new Error("tab_inactive");
  if ((await chrome.tabs.get(tab.id)).url !== tab.url) throw new Error("page_changed");
  return decodeCapture(await chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 92 }), viewport);
}

async function addItem(tab, selection, id = crypto.randomUUID()) {
  const source = await captureSource(tab, selection.viewport);
  const whole = { x: 0, y: 0, width: source.width, height: source.height };
  // An element is picked with a little of its surroundings; a dragged region is exactly what was drawn.
  const region = selection.tag === "region";
  const crop = selection.viewport_rect ? elementCrop(selection, source, region ? { pad: 0 } : {}) : whole;
  const highlight = selection.viewport_rect && !region ? elementHighlight(selection, source) : null;
  // The tab of the pick: the overview of the report is shot there, see overviewTarget.
  items.push({ id, tabId: tab.id, selection, comment: "", source, crop, highlight, shapes: [], image: { data_url: await cropImage(source, crop, highlight) } });
  pageTitle = selection.page_title || tab.title || pageTitle;
  renderPayload();
  maybeAutoTitle();
  report("담았어요. 계속 고르거나 아래에서 보내 주세요.");
  sayCue("pick", "담았어요");
  return items.length;
}

async function armTab(tab) {
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
  await chrome.tabs.sendMessage(tab.id, { type: "pick:start", phrases: [...QUICK_PHRASES.element] });
  pinTabs.add(tab.id);
}

// A tab Tweezer has not been invoked on yet hides its address, so an unknown
// address is no reason to give up: trying to arm the tab then tells Chrome's own
// pages, which can never be picked, from web pages that only wait for the icon.
const unpickable = (tab) => !tab?.id || Boolean(tab.url && !/^https?:/.test(tab.url));

async function armTabById(tabId) {
  const tab = await chrome.tabs.get(tabId);
  if (unpickable(tab)) return false;
  await armTab(tab);
  return true;
}

async function armActiveTab() {
  const tab = await activeTab();
  if (unpickable(tab)) return false;
  await armTab(tab);
  return true;
}

async function startPicking() {
  doneEl.hidden = true; // a new round replaces the last success card
  const tab = await activeTab();
  if (unpickable(tab)) {
    report("웹 페이지를 열면 다시 고를 수 있어요.");
    updateAll();
    return;
  }
  picking = true;
  try {
    await armTab(tab);
    report(PICKING_HINT);
  } catch (error) {
    // Keep picking on: the toolbar icon, or returning to a readable tab, re-arms it automatically.
    reportError(error, "pick");
  }
  updateAll();
}

function stopPicking() {
  if (!picking) return;
  picking = false;
  for (const tabId of pinTabs) void chrome.tabs.sendMessage(tabId, { type: "pick:stop" }).catch(() => {});
}

pick.addEventListener("click", async () => {
  if (picking) {
    stopPicking();
    updateAll();
    report(items.length ? `${items.length}개를 담았어요. 아래에서 보내 주세요.` : "");
    return;
  }
  await startPicking();
});

quickCapture.addEventListener("click", async () => {
  const tab = await activeTab();
  if (!tab?.id || !/^https?:/.test(tab.url ?? "")) {
    report("지금 화면을 담으려면 웹 페이지를 열어 주세요.");
    return;
  }
  try {
    const page = new URL(tab.url);
    await addItem(tab, { tag: "page", url: tab.url, page: page.origin + page.pathname, page_title: (tab.title || "").slice(0, 120) });
  } catch (error) {
    reportError(error, "capture");
  }
});

// The service worker reports the toolbar press under this name; it mirrors
// INVOKE_MESSAGE in background.js, which is a classic script and cannot import it.
const INVOKE_MESSAGE = "tweezer:invoked";
const PICKING_HINT = "고치고 싶은 곳을 클릭하거나 드래그로 영역을 그려 주세요. 고르면 설명 상자가 떠요.";

// --- Page messages ----------------------------------------------------------------------------
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  // The worker is the one sender without a frame; its address names this extension.
  const fromWorker = sender.id === chrome.runtime.id && sender.url === chrome.runtime.getURL("background.js");
  if (fromWorker && message?.type === INVOKE_MESSAGE) {
    // The press gave that tab its access back (an update or a tab switch had taken
    // it), so picking that was waiting there continues without a second press.
    if (picking && Number.isInteger(message.tabId)) {
      void armTabById(message.tabId).then((armed) => {
        if (armed) report(PICKING_HINT);
      }, (error) => reportError(error, "pick"));
    }
    return;
  }
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0) return;
  const tabId = sender.tab?.id;
  if (message.type === "recording:action") {
    recordingPanel.noteAction(message.action);
    return;
  }
  if (message.type === "voice:start") {
    void tabVoice.start(tabId, message.id);
    return;
  }
  if (message.type === "voice:stop") {
    tabVoice.stop(tabId, message.id);
    return;
  }
  if (message.type === "payload:pick") {
    if (!picking || !pinTabs.has(tabId)) {
      reply({ ok: false });
      return;
    }
    const tab = { id: tabId, windowId: sender.tab.windowId, url: sender.tab.url, title: sender.tab.title };
    void addItem(tab, message.selection, message.id).then(
      (index) => reply({ ok: true, index }),
      (error) => { reportError(error, "pick"); reply({ ok: false }); },
    );
    return true;
  }
  if (message.type === "payload:comment") {
    const item = findItem(message.id);
    if (item) {
      item.comment = String(message.comment ?? "").trim();
      renderPayload();
      maybeAutoTitle();
    }
  } else if (message.type === "payload:cancel") {
    removeItem(message.id);
    report(items.length ? `${items.length}개를 담았어요. 계속 고르거나 아래에서 보내 주세요.` : "담은 곳을 뺐어요.");
  } else if (message.type === "pick:stopped") {
    picking = false;
    updateAll();
    report(items.length ? `${items.length}개를 담았어요. 아래에서 보내 주세요.` : "고르기를 끝냈어요.");
  } else if (message.type === "page:clear") {
    pinTabs.delete(tabId);
  }
});

async function onActiveTabChanged() {
  // A board the person chose for the report in hand stays, whatever page they go to next.
  await refreshSiteMapping({ autoSelectBoard: items.length === 0 && !boardChosen });
  // Picking continues across tabs so one card can collect elements from several pages.
  // A tab without access says so here; it used to fail silently and take the next click with it.
  if (picking) await armActiveTab().catch((error) => reportError(error, "pick"));
}

chrome.tabs.onActivated.addListener(() => {
  if (session && !submitting) void onActiveTabChanged();
});

chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if (session && !submitting && tab.active && changeInfo.status === "complete") void onActiveTabChanged();
});

// --- Recording wiring -------------------------------------------------------------------------
async function broadcastToTabs(message) {
  const targets = new Set(pinTabs);
  try {
    const tab = await activeTab();
    if (tab?.id) targets.add(tab.id);
  } catch { /* pinned tabs only */ }
  for (const tabId of targets) void chrome.tabs.sendMessage(tabId, message).catch(() => {});
}

recordButton.addEventListener("click", () => {
  recordingPanel.toggle()
    .catch((error) => reportError(error, "record"))
    .finally(() => updateAll());
});

recordRemove.addEventListener("click", () => {
  recordingPanel.reset();
  report("영상을 지웠어요.");
});

// --- Submission -------------------------------------------------------------------------------
// A plain card sends everything through the person's own session. An
// app-owned card creates, uploads and writes its body through the app
// connection the sign-in opened, and only its public metadata still goes
// through the native session.
async function uploadFile(file, index) {
  report(`자료 올리는 중... (${index + 1}/${draft.files.length})`);
  const receipt = await session.uploadAttachment(draft.board, draft.card, file.filename, file.data_url.split(",", 2)[1], { requestUuid: file.requestUuid });
  if (!isNativeUid(receipt?.uid) && receipt?.replayed !== true) throw new Error("문의에서 자료를 확인하지 못했어요.");
  if (typeof receipt?.url === "string" && receipt.url) draft.urls[file.filename] = receipt.url;
  draft.uploaded.add(file.filename);
}

// One app request with the in-memory credential. A refused credential (401)
// has executed nothing, so the request is repeated once with a fresh one;
// an unknown outcome (timeout, network) is never repeated.
async function withAppCredential(run) {
  try {
    return await run(appSession);
  } catch (error) {
    if (error?.code !== "app_credential") throw error;
    // The fresh answer is read like the first one: a board that no longer
    // grants what a report needs is not an app board anymore.
    appSession = supportedAppSession(await session.connectApp(APP_KEY));
    if (!appSession) throw appBoardUnavailable();
    return run(appSession);
  }
}

// The app card's resource: the site the report was picked on, when the board
// already knows it; otherwise the site by identity on an open board, or the
// board's first resource.
async function createAppOwnedCard(report_) {
  const board = appSession.boards.find((entry) => entry.uid === report_.board);
  const first = report_.evidence[0]?.selection ?? {};
  const resource = resolveAppResource(board, hostOf(first.url || first.page));
  if (!resource) throw appBoardUnavailable();
  return withAppCredential((app) => session.createAppCard(app.token, report_.board, {
    ...resource,
    externalId: report_.externalId,
    title: report_.title,
    description: report_.description,
    cardType: ELEMENT_FEEDBACK,
    presentation: elementFeedbackPresentation(app.appKey),
  }));
}

// One app upload: the file key derives from the request UUID and the file's
// name, so the identical retry replays instead of storing a second copy. A
// receipt without a file address (`created: false` from before the host kept
// addresses) leaves that file a plain attachment instead of failing the report.
async function uploadAppFile(report_, file, index) {
  report(`자료 올리는 중... (${index + 1}/${report_.files.length})`);
  const answer = await withAppCredential((app) => session.uploadAppCardAttachment(
    app.token, report_.board, report_.card, appFileKey(report_.externalId, file.filename, index),
    dataUrlBytes(file.data_url), file.filename,
  ));
  const url = answer.receipt?.url;
  if (typeof url === "string" && url) report_.urls[file.filename] = url;
  report_.uploaded.add(file.filename);
}

// The app card's whole body and its revision, or null when the host answers none:
// the files then stay plain attachments, as on a native host without
// revision-bound descriptions.
const readAppCardBody = (app, board, card) => session.readAppCardDescription(app.token, board, card);

// The app card's finishing writes: the body with every file shown as an
// image, then the card's own metadata (see app-card.js). Each answers how it
// went, and the result card says when something the person was shown is not on
// the card.
async function finishAppCard(report_) {
  await withAppCredential(async (app) => {
    report_.body = await writeFinalBody({ session, app, report: report_, finalBody: draftDescription(report_, report_.urls) });
    report_.metadata = await writeCardMetadata({ session, app, report: report_, entries: cardMetadata(report_) });
  });
}

// What the result card says about a report that went out short.
const shortfallOf = (report_) => describeShortfall({ overviewMissed: report_.overviewMissed, body: report_.body });

// The files are on the card. Its body then shows them as images, and its own
// metadata carries what was picked and where. Both are whole writes of the
// frozen report, so a retry only writes what is missing.
async function finishReport(report_) {
  setProgress(0.85, "finish", "카드에 사진과 정보를 넣는 중...");
  report("카드에 사진과 정보를 넣는 중...");
  if (report_.mode === "app") {
    await finishAppCard(report_);
  } else {
    try {
      await session.replaceCardDescription(report_.board, report_.card, draftDescription(report_, report_.urls));
    } catch (error) {
      // A host without body updates keeps the files as plain attachments.
      if (error?.code !== "unsupported") throw error;
    }
    await session.saveCardMetadata(report_.board, report_.card, cardMetadata(report_));
  }
  report_.finished = true;
}

// The card is created once; every file of the frozen report follows it.
async function deliver(report_) {
  const fresh = !report_.card;
  if (fresh) {
    setProgress(0.05, "create", "문의를 만드는 중...");
    report("문의를 만드는 중...");
    if (report_.mode === "app") {
      const receipt = await createAppOwnedCard(report_);
      report_.card = receipt.card_uid;
    } else {
      const receipt = await session.createDirectCard(report_.board, {
        title: report_.title,
        description: report_.description,
        columnUid: report_.columnUid,
        priority: report_.priority,
        requestUuid: report_.externalId,
      });
      report_.card = receipt.card_uid;
    }
    lastReport = { board: report_.board, card: report_.card, title: report_.title, mode: report_.mode };
  }
  const total = Math.max(1, report_.files.length);
  let done = 0;
  if (report_.mode === "app") {
    // The app upload replays under the same file key, so the card's list
    // need not be read back: only what this panel has not stored is sent,
    // and a replay of a lost answer succeeds instead of storing a copy.
    for (const [index, file] of report_.files.entries()) {
      if (report_.uploaded.has(file.filename)) continue;
      setProgress(0.15 + 0.6 * (done / total), "upload");
      await uploadAppFile(report_, file, index);
      done += 1;
      setProgress(0.15 + 0.6 * (done / total), "upload");
    }
  } else {
    // A card made just now has no files yet. Only a retry reads the card's list
    // back, so files that already arrived are skipped instead of sent again. The
    // lookup is best effort: an identical upload replays instead of storing a
    // second copy, so a failed lookup never blocks the retry.
    const present = fresh ? new Set() : new Set((await session.listAttachments(report_.board, report_.card).catch(() => []))
      .map((item) => item.name ?? item.filename));
    for (const file of report_.files) {
      if (present.has(file.filename) || report_.uploaded.has(file.filename)) {
        done += 1;
        continue;
      }
      setProgress(0.15 + 0.6 * (done / total), "upload");
      await uploadFile(file, done);
      done += 1;
      setProgress(0.15 + 0.6 * (done / total), "upload");
    }
  }
  if (!report_.finished) await finishReport(report_);
}

// Everything the last report filled in. The board, its options and the app
// connection stay as they are.
function resetComposer() {
  clearPayload();
  recordingPanel.reset();
  titleInput.value = "";
  detailsInput.value = "";
  titleAuto = false;
  titleHint.hidden = true;
  followupText.value = "";
  followupBox.hidden = true;
  workspaceBoard = "";
  workspace.clear(); // last, so nothing of the sent report comes back
}

// The optional overview is one scrolling capture of the page the report is
// about, taken when the card is sent. That page is shot in the tab the last
// pick was made on: the person is brought to it for the capture and back to the
// tab they were on. A page that settled or answered late is tried once more.
async function overviewTab() {
  const current = await activeTab();
  const last = items.findLast((item) => Number.isInteger(item.tabId)) ?? null;
  const picked = last ? await chrome.tabs.get(last.tabId).catch(() => null) : null;
  return overviewTarget({ last, current, picked });
}

async function captureOverview() {
  const { tab, restore, reason } = await overviewTab();
  // Nothing can be shot; both shots are said as missed, with why.
  if (!tab) return [captureFailure("viewport", reason), captureFailure("full_page", reason)];
  try {
    if (restore !== null) await chrome.tabs.update(tab.id, { active: true });
    // The page script may be gone — the tab was reloaded since the pick — and the capture needs it to scroll.
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] }).catch(() => {});
    const run = () => capturePage(tab, null, async () => (await chrome.tabs.get(tab.id)).url === tab.url, { annotate: false, fullPage: true });
    let shots = await run();
    if (worthAnotherTry(shots)) {
      const again = await run();
      if (!worthAnotherTry(again)) shots = again;
    }
    return shots;
  } finally {
    if (restore !== null) await chrome.tabs.update(restore, { active: true }).catch(() => {});
  }
}

let confirmOpen = false;

// Whether the overview will move the person to the page of their picks: said
// in the confirm sheet before it happens.
const wantsOverview = () => optOverview.checked && items.length > 0;

async function askBeforeSend() {
  if (confirmOpen) return;
  confirmOpen = true;
  const recording = recordingPanel.recording;
  let summary;
  try {
    summary = confirmSummary({
      items,
      files: previewFiles({ items, recording }),
      overview: wantsOverview(),
      recording,
      flowLog: recordingPanel.flowLog,
      pageTitle,
      pageUrl,
    });
    if (wantsOverview() && (await overviewTab()).restore !== null) summary.push("고른 페이지로 잠깐 이동해 전체 화면을 찍어요");
  } catch (error) {
    confirmOpen = false;
    reportError(error, "send");
    return;
  }
  openConfirmSheet(document.body, {
    title: titleInput.value.trim(),
    summary,
    thumbnails: items.map((item) => item.image.data_url),
    notes: detailsInput.value.trim(),
    recordingSeconds: recording ? Math.round(recording.duration_ms / 1000) : 0,
    onConfirm: () => {
      confirmOpen = false;
      void runSubmit();
    },
    onCancel: () => {
      confirmOpen = false;
      report("");
    },
  });
}

feedback.addEventListener("submit", (event) => {
  event.preventDefault();
  if (submitting || submit.disabled || !isNativeUid(board.value) || !titleInput.value.trim()) return;
  stopPicking();
  if (prefs.confirmBeforeSend) void askBeforeSend();
  else void runSubmit();
});

async function runSubmit() {
  if (submitting) return;
  submitting = true;
  updateAll();
  signIn.disabled = true;
  fields.forEach((field) => { field.disabled = true; });
  setSending(true, items.map((item) => item.image.data_url));
  try {
    // The draft freezes what is sent; an unchanged retry resends exactly this card.
    draft ??= await buildDraft({
      items,
      wantOverview: optOverview.checked,
      captureOverview,
      recording: recordingPanel.recording,
      recordingFiles: (externalId) => recordingPanel.files(externalId),
      board: board.value,
      columnValue: column.value,
      priorityValue: priority.value,
      title: titleInput.value.trim(),
      details: detailsInput.value.trim(),
      actions: recordingPanel.actions,
      appMode: isAppMode(),
      report,
    });
    draft.uploaded ??= new Set();
    draft.urls ??= {};
    await deliver(draft);

    lastReport = { board: draft.board, card: draft.card, title: draft.title, mode: draft.mode };
    // A sent report settles the choice: its board is the one offered next time.
    await rememberBoard(draft.board);
    await recent.push({
      cardUid: draft.card,
      boardUid: draft.board,
      title: draft.title,
      url: linkFor(draft.board, draft.card),
      at: Date.now(),
    }).catch(() => {});

    // The bar is let to finish before the result takes over the panel.
    setProgress(1, "finish", "다 보냈어요.");
    sayCue("send", "보냈어요!");
    await new Promise((resolve) => setTimeout(resolve, 650));
    const notes = shortfallOf(draft);
    draft = null;
    workspaceBoard = "";
    fields.forEach((field) => { field.disabled = false; });
    resetComposer();
    showDone({ notes });
    report(notes.length ? `보냈어요! ${notes.join(" ")}` : "보냈어요! '문의 열기'에서 확인할 수 있어요.");
  } catch (error) {
    fields.forEach((field) => { field.disabled = false; });
    if (draft?.card) {
      // The card exists; only its files or the finishing writes are missing.
      // The form is cleared like after any sent report, and the result card
      // offers to finish.
      const { title, hint } = friendlyError(error);
      pendingUpload = draft;
      draft = null;
      resetComposer();
      const failed = pendingUpload.files.filter((file) => !pendingUpload.uploaded.has(file.filename)).length;
      showDone({ failed, unfinished: failed === 0, notes: shortfallOf(pendingUpload) });
      report(failed
        ? `문의는 만들어졌지만 자료를 모두 올리지 못했어요. ${`${title} ${hint}`.trim()}`
        : `문의와 자료는 올라갔지만 카드에 담기를 마치지 못했어요. ${`${title} ${hint}`.trim()}`);
    } else {
      reportError(error, "send");
    }
  } finally {
    setSending(false);
    submitting = false;
    signIn.disabled = false;
    updateAll();
  }
}

// --- Done card and follow-up ------------------------------------------------------------------
// `notes` say what went out short — a picture that could not be taken — in
// plain words; they offer nothing to retry, the report is on its way as it is.
function showDone({ failed = 0, unfinished = false, notes = [] } = {}) {
  doneTitle.textContent = lastReport?.title ?? "";
  doneOpen.href = lastReport ? linkFor(lastReport.board, lastReport.card) : "#";
  const incomplete = failed > 0 || unfinished;
  doneWarning.textContent = failed > 0 ? `사진이나 영상 ${failed}개를 올리지 못했어요.` : unfinished ? "카드에 사진과 정보를 다 넣지 못했어요." : "";
  doneWarning.hidden = !incomplete;
  doneRetry.hidden = !incomplete;
  doneRetry.textContent = failed > 0 ? "사진 다시 올리기" : "다시 넣기";
  doneNote.textContent = notes.join(" ");
  doneNote.hidden = notes.length === 0;
  doneFollowup.hidden = incomplete || typeof session?.appendCardNote !== "function";
  followupBox.hidden = true;
  doneEl.hidden = false;
  // From here on the result is the only thing on screen.
  document.body.dataset.view = "result";
  // The send button sits at the bottom of a long form; the result is what comes next.
  window.scrollTo({ top: 0, behavior: "smooth" });
}

doneRetry.addEventListener("click", () => {
  if (pendingUpload?.card) {
    draft = pendingUpload;
    pendingUpload = null;
    void runSubmit();
  }
});

doneFollowup.addEventListener("click", () => {
  followupBox.hidden = !followupBox.hidden;
  if (!followupBox.hidden) followupText.focus();
});

// The app card's follow-up: read the body, append the dated note in the
// native note format, write it back against the revision just read.
async function appendAppNote(text) {
  await withAppCredential(async (app) => {
    const current = await readAppCardBody(app, lastReport.board, lastReport.card);
    if (!current) throw new LangboardError("This Langboard host does not support app description updates.", { code: "unsupported" });
    const block = noteBlock(text, NOTE_HEADING);
    if (current.content.length + block.length > appDescriptionLimit) {
      throw new LangboardError("Appending would exceed the app description limit.", { code: "description_too_long" });
    }
    await session.replaceAppCardDescription(app.token, lastReport.board, lastReport.card, current.content + block, current.revision);
  });
}

followupSend.addEventListener("click", async () => {
  const text = followupText.value.trim();
  if (!text || !lastReport || !session || submitting) return;
  if (typeof session.appendCardNote !== "function") {
    doneFollowup.hidden = true;
    followupBox.hidden = true;
    return;
  }
  followupSend.disabled = true;
  followupSend.textContent = "보내는 중...";
  try {
    if (lastReport.mode === "app") await appendAppNote(text);
    else await session.appendCardNote(lastReport.board, lastReport.card, text, NOTE_HEADING);
    followupText.value = "";
    report("추가 설명을 보냈어요.");
  } catch (error) {
    // Hosts without note support lose the button for this session; on an
    // app card a rights refusal means the same thing. Other failures stay retryable.
    if (error?.code === "unsupported" || (lastReport.mode === "app" && error?.code === "app_denied")) {
      doneFollowup.hidden = true;
      followupBox.hidden = true;
    }
    reportError(error, "followup");
  } finally {
    followupSend.disabled = false;
    followupSend.textContent = "추가 설명 보내기";
  }
});

// "새 문의하기" and the header's 초기화면: back to an empty report with nothing
// of the previous one left on screen.
function startNewReport() {
  if (submitting) return;
  stopPicking();
  delete document.body.dataset.view;
  doneEl.hidden = true;
  draft = null;
  pendingUpload = null;
  lastReport = null;
  // The board stays selected; only the report is new, so a page of another site may bring that site's board back.
  boardChosen = false;
  resetComposer();
  report("");
  window.scrollTo({ top: 0 });
  pick.focus();
}

doneNew.addEventListener("click", startNewReport);

home.addEventListener("click", () => {
  const unsent = items.length > 0 || titleInput.value.trim() || detailsInput.value.trim() || recordingPanel.hasRecording;
  if (!unsent) return startNewReport();
  if (confirmOpen) return;
  confirmOpen = true;
  openConfirmSheet(document.body, {
    heading: "처음 화면으로 돌아갈까요?",
    summary: ["담아 둔 내용이 모두 사라져요.", "아직 보내지 않은 문의예요."],
    confirmLabel: "처음으로",
    cancelLabel: "계속 쓰기",
    onConfirm: () => {
      confirmOpen = false;
      startNewReport();
    },
    onCancel: () => {
      confirmOpen = false;
    },
  });
});

// --- Autostart (context menu / shortcut) ------------------------------------------------------
async function consumeAutostart() {
  if (!session || !chrome.storage?.session || picking) return;
  let entry;
  try {
    const stored = await chrome.storage.session.get(AUTOSTART_KEY);
    entry = stored?.[AUTOSTART_KEY];
    await chrome.storage.session.remove(AUTOSTART_KEY);
  } catch {
    return;
  }
  if (!entry || typeof entry.at !== "number" || Date.now() - entry.at > AUTOSTART_MAX_AGE_MS) return;
  const tab = await activeTab();
  if (entry.tabId !== undefined && tab?.id !== entry.tabId) return;
  await startPicking();
}

// --- Help -------------------------------------------------------------------------------------
byId("help").addEventListener("click", () => {
  openHelp(overlayRoot, { helpContact: serverExtra.help });
});

// --- Field change tracking --------------------------------------------------------------------
for (const field of [board, column, priority, titleInput, detailsInput]) {
  field.addEventListener("input", onDraftChanged);
  field.addEventListener("change", onDraftChanged);
}

// --- Startup ----------------------------------------------------------------------------------
async function startUp() {
  await restoreStartupState();
  await restoreWorkspace();
  updateAll();
  await consumeAutostart();
}

window.addEventListener("pagehide", () => {
  stopPicking();
  voices.stopAll();
  tabVoice.stopAll();
  fieldVoices.forEach((handle) => handle.stop());
  stopSpeaking();
  recordingPanel.shutdown();
  workspace.flush(); // keep the snapshot for the next panel open
  void session?.close().catch(() => {});
}, { once: true });

prefs = await prefStore.get();
applyPrefs(document.documentElement, prefs);
syncPrefControls();
void startUp();
updateAll();
