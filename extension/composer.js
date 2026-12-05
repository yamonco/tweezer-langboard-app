import { capturePage } from "./capture.js";
import { apiOrigin, connectSdk, isNativeUid, normalizeApiAddress, TWEEZER_CARD_PRESENTATION } from "./langboard.js";

const byId = (id) => document.getElementById(id);
const connection = byId("connection");
const feedback = byId("feedback");
const signIn = connection.querySelector("button");
const board = byId("board");
const siteMap = byId("site-map");
const rememberSite = byId("remember-site");
const resource = byId("resource");
const credential = byId("credential");
const loadResources = byId("load-resources");
const submit = byId("submit");
const status = byId("status");
const pick = byId("pick");
const previews = byId("previews");
const recordButton = byId("record");
const recordingPreview = byId("recording-preview");
const cardState = byId("card-state");
const server = byId("server");
const fields = ["board", "resource", "title", "details"].map(byId);
let session;
let origin;
let siteHost;
let pendingTab;
let selection;
let images = [];
let draft;
let submitting = false;
let mediaRecorder;
let recordingChunks = [];
let recording;
let actions = [];
let cardPollTimer;
const uncertainUploads = new Set();
const apiOriginStorageKey = "tweezer.apiOrigin";

for (const field of [board, resource, credential, byId("title")]) {
  field.addEventListener("input", updateSubmit);
  field.addEventListener("change", updateSubmit);
}

async function restoreApiOrigin() {
  const initialValue = server.value;
  const stored = await chrome.storage.local.get(apiOriginStorageKey);
  const remembered = stored[apiOriginStorageKey];
  if (server.value === initialValue && typeof remembered === "string" && remembered) {
    server.value = normalizeApiAddress(remembered);
  }
}

void restoreApiOrigin();
updateSubmit();

server.addEventListener("input", () => {
  const normalized = normalizeApiAddress(server.value);
  if (normalized !== server.value) server.value = normalized;
});

function report(message) { status.textContent = message; }
function errorMessage(error) {
  return error instanceof Error ? error.message : "작업을 완료하지 못했습니다.";
}
function reportError(error) {
  report(error?.code === "auth_expired"
    ? "Langboard 로그인이 만료됐습니다. 다시 로그인한 뒤 이 초안을 재시도하세요."
    : errorMessage(error));
}
function updateSubmit() {
  submit.disabled = submitting || !session || !isNativeUid(board.value) || !isNativeUid(resource.value)
    || !credential.value.trim() || !byId("title").value.trim()
    || images.length !== 2 || images.some((item) => item.status !== "complete");
  pick.disabled = submitting || !session || !isNativeUid(board.value) || !isNativeUid(resource.value) || !credential.value.trim();
}
function resetCapture() {
  selection = null;
  images = [];
  byId("selection").textContent = "";
  previews.replaceChildren();
  updateSubmit();
}
function recordAction(action) { actions.push({ ...action, at: new Date().toISOString() }); }
function setRecordingButton(active) { recordButton.textContent = active ? "녹화 중지" : "녹화 시작"; recordButton.classList.toggle("btn-error", active); recordButton.classList.toggle("btn-outline", !active); }
async function startRecording() {
  if (!navigator.mediaDevices?.getDisplayMedia) throw new Error("이 Chrome 버전은 화면 녹화를 지원하지 않습니다.");
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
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
  };
  recording = { started_at_ms: Date.now() };
  mediaRecorder.start(250);
  recordAction({ type: "recording_started" });
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) await chrome.tabs.sendMessage(tab.id, { type: "recording:on" }).catch(() => {});
  setRecordingButton(true);
}
function stopRecording() { if (mediaRecorder?.state === "recording") { recordAction({ type: "recording_stop_requested" }); mediaRecorder.stop(); } }
recordButton.addEventListener("click", async () => {
  try { if (mediaRecorder?.state === "recording") stopRecording(); else await startRecording(); }
  catch (error) { report(errorMessage(error)); setRecordingButton(false); }
});
async function pollCardState() {
  if (!session || !draft?.card || !isNativeUid(draft.board)) return;
  try {
    const page = await session.listProjectCards(draft.board, { limit: 50, includeClosed: true });
    const items = Array.isArray(page?.items) ? page.items : Array.isArray(page?.cards) ? page.cards : [];
    const card = items.find((item) => item.card_uid === draft.card || item.uid === draft.card);
    if (!card) return;
    const columnName = String(card.project_column_name || card.column_name || "");
    const closed = Boolean(card.archived_at || card.closed_at || card.workflow_stage === "closed" || /closed|닫힘|완료/i.test(columnName));
    const column = card.project_column_name || card.column_name || (closed ? "닫힌 목록" : "현재 보드");
    cardState.textContent = closed ? `접수 카드 상태: 닫힌 목록 · ${column}` : `접수 카드 위치: ${column}`;
  } catch { cardState.textContent = "접수 카드 상태를 확인할 수 없습니다."; }
}
function startCardPolling() {
  clearInterval(cardPollTimer);
  void pollCardState();
  cardPollTimer = setInterval(() => { void pollCardState(); }, 30000);
}
function renderCaptures() {
  const titles = { viewport: "현재 화면", full_page: "페이지 전체" };
  previews.replaceChildren(...images.map((capture) => {
    const figure = document.createElement("figure");
    const caption = document.createElement("figcaption");
    caption.textContent = titles[capture.kind];
    figure.append(caption);
    if (capture.data_url) {
      const image = document.createElement("img");
      image.src = capture.data_url;
      image.alt = titles[capture.kind];
      figure.append(image);
    }
    return figure;
  }));
}
async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function readSiteHost() {
  const tab = await activeTab();
  try { return new URL(tab?.url ?? "").hostname; } catch { return ""; }
}

async function readSiteBoard(host) {
  if (!host) return "";
  const stored = await chrome.storage.local.get("tweezer.siteBoards");
  return stored["tweezer.siteBoards"]?.[host] ?? "";
}

async function rememberSiteBoard(host, boardUid) {
  if (!host || !isNativeUid(boardUid)) return;
  const stored = await chrome.storage.local.get("tweezer.siteBoards");
  await chrome.storage.local.set({ "tweezer.siteBoards": { ...(stored["tweezer.siteBoards"] ?? {}), [host]: boardUid } });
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
  board.value = byUid.has(selectedUid) ? selectedUid : "";
}

async function refreshSiteMapping() {
  siteHost = await readSiteHost();
  const remembered = await readSiteBoard(siteHost);
  siteMap.textContent = siteHost ? `현재 사이트: ${siteHost}` : "현재 사이트: HTTP(S) 페이지를 여세요";
  rememberSite.checked = Boolean(remembered && remembered === board.value);
  return remembered;
}

connection.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (submitting) return;
  signIn.disabled = true;
  submit.disabled = true;
  try {
    const target = apiOrigin(server.value);
    if (draft && target !== origin) throw new Error("이 카드를 끝내려면 같은 Langboard API로 로그인하세요.");
    if (!(await chrome.permissions.request({ origins: [target + "/*"] }))) throw new Error("Langboard 호스트 권한이 거부됐습니다.");
    report("Langboard에 로그인하는 중");
    const nextSession = await connectSdk(target);
    try {
      const [projects, favoritesResult] = await Promise.all([
        nextSession.listBoards(),
        nextSession.listFavoriteBoards().catch(() => []),
      ]);
      if (draft && !projects.some((item) => item.uid === draft.board)) throw new Error("현재 계정은 이 초안의 보드에 접근할 수 없습니다.");
      await session?.close().catch(() => {});
      session = nextSession;
      if (origin !== target) credential.value = "";
      origin = target;
      await chrome.storage.local.set({ [apiOriginStorageKey]: target });
      const remembered = await refreshSiteMapping();
      renderBoards(projects, favoritesResult, draft?.board ?? remembered);
      rememberSite.checked = Boolean(remembered && remembered === board.value);
      resource.replaceChildren(new Option("보드를 선택한 뒤 사이트를 불러오세요", ""));
      resource.disabled = true;
      feedback.hidden = false;
      if (!projects.length) report("접근 가능한 보드가 없습니다. 보드 관리자에게 Tweezer 승인을 요청하세요.");
      else report(`로그인 완료. 즐겨찾기 ${favoritesResult.length}개, 접근 가능한 보드 ${projects.length}개를 불러왔습니다.`);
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

loadResources.addEventListener("click", async () => {
  if (!session) return report("먼저 Langboard에 로그인하세요.");
  if (!isNativeUid(board.value)) return report("카드를 만들 Langboard 보드를 선택하세요.");
  if (!credential.value.trim()) return report("보드 관리자가 발급한 Tweezer 연결 자격 증명을 입력하세요.");
  loadResources.disabled = true;
  resource.disabled = true;
  try {
    report("승인된 사이트를 불러오는 중");
    const page = await session.listResources(credential.value.trim(), board.value);
    const sites = page.items.filter((item) => item.resource_type === "site" && isNativeUid(item.resource_uid));
    resource.replaceChildren(new Option("승인된 사이트 선택", ""), ...sites.map((item) => {
      const label = item.external_resource_id || item.resource_uid;
      return new Option(label, item.resource_uid);
    }));
    resource.disabled = sites.length === 0;
    report(sites.length ? "승인된 사이트 리소스를 선택하세요." : "이 연결에서 사용할 수 있는 승인된 사이트가 없습니다.");
  } catch (error) {
    reportError(error);
  } finally {
    loadResources.disabled = false;
    updateSubmit();
  }
});

board.addEventListener("change", () => {
  resource.replaceChildren(new Option("보드를 선택한 뒤 사이트를 불러오세요", ""));
  resource.disabled = true;
  rememberSite.checked = false;
  resetCapture();
  updateSubmit();
});

rememberSite.addEventListener("change", async () => {
  if (!siteHost) return report("사이트를 기억하려면 HTTP(S) 페이지를 여세요.");
  const stored = await chrome.storage.local.get("tweezer.siteBoards");
  const mappings = { ...(stored["tweezer.siteBoards"] ?? {}) };
  if (rememberSite.checked && isNativeUid(board.value)) {
    mappings[siteHost] = board.value;
    await chrome.storage.local.set({ "tweezer.siteBoards": mappings });
    return report(`${siteHost}에 선택한 보드를 기억했습니다.`);
  }
  delete mappings[siteHost];
  await chrome.storage.local.set({ "tweezer.siteBoards": mappings });
  report(`${siteHost}의 보드 기억을 지웠습니다.`);
});

pick.addEventListener("click", async () => {
  pick.disabled = true;
  resetCapture();
  try {
    const tab = await activeTab();
    if (!tab?.id || !/^https?:/.test(tab.url ?? "")) throw new Error("요소를 선택하려면 웹 페이지를 여세요.");
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
    pendingTab = tab;
    await chrome.tabs.sendMessage(tab.id, { type: "picker:select" });
    report("페이지에서 요소를 클릭하세요. Esc로 취소할 수 있습니다.");
  } catch (error) {
    pendingTab = null;
    pick.disabled = false;
    report(errorMessage(error));
  }
});

chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.frameId !== 0) return;
  if (message.type === "recording:action") { recordAction(message.action); return; }
  if (sender.tab?.id !== pendingTab?.id || !pendingTab) return;
  if (message.type === "picker:cancelled" || message.type === "page:clear") {
    pendingTab = null;
    pick.disabled = false;
    report("요소 선택을 취소했습니다.");
    return;
  }
  if (message.type !== "selection") return;
  const tab = pendingTab;
  pendingTab = null;
  selection = message.selection;
  recordAction({ type: "element_selected", tag: selection.tag, page: selection.page });
  byId("selection").textContent = "선택한 요소: " + selection.tag;
  report("현재 화면과 페이지 전체를 촬영하는 중");
  void capturePage(tab, selection, async () => (await chrome.tabs.get(tab.id)).url === tab.url)
    .then((captures) => {
      images = captures;
      renderCaptures();
      report(images.every((item) => item.status === "complete")
        ? "두 캡처를 확인한 뒤 등록하세요."
        : "두 캡처가 필요합니다. 요소를 다시 선택해 재시도하세요.");
    })
    .catch((error) => report(errorMessage(error)))
    .finally(() => { pick.disabled = false; updateSubmit(); });
});

feedback.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (submitting || submit.disabled || !isNativeUid(board.value) || !isNativeUid(resource.value) || !credential.value.trim() || !byId("title").value.trim()) return;
  submitting = true;
  submit.disabled = true;
  signIn.disabled = true;
  pick.disabled = true;
  fields.forEach((field) => { field.disabled = true; });
  draft ??= {
    board: board.value,
    issue: {
      resource_uid: byId("resource").value,
      external_id: crypto.randomUUID(),
      title: byId("title").value.trim(),
      description: JSON.stringify({
        feedback: byId("details").value.trim(),
        element: selection,
        interaction_log: actions,
        recording: recording ? { format: "video/webm", bytes: recording.bytes, duration_ms: recording.duration_ms } : null,
      }, null, 2),
      card_type: "element_feedback",
      presentation: TWEEZER_CARD_PRESENTATION,
    },
    card: null,
  };
  try {
    if (!draft.card) {
      report("Langboard 카드를 만드는 중");
      const receipt = await session.createAppCard(credential.value.trim(), draft.board, draft.issue);
      draft.card = receipt.card_uid;
      startCardPolling();
    }
    for (const image of images) {
      const filename = `tweezer-${draft.issue.external_id}-${image.kind}.jpg`;
      const exists = async () => (await session.listAttachments(draft.board, draft.card)).find((item) => item.name === filename || item.filename === filename);
      if (await exists()) continue;
      if (uncertainUploads.has(filename)) throw new Error(`${image.kind === "viewport" ? "현재 화면" : "페이지 전체"} 첨부가 아직 확인되지 않았습니다. 카드 첨부를 확인하세요.`);
      report(`${image.kind === "viewport" ? "현재 화면" : "페이지 전체"}를 첨부하는 중`);
      uncertainUploads.add(filename);
      try {
        await session.uploadAttachment(draft.board, draft.card, filename, image.data_url.split(",", 2)[1]);
      } catch (error) {
        if (!(await exists())) throw error;
      }
    if (!(await exists())) throw new Error("카드에서 첨부를 확인하지 못했습니다.");
    }
    if (recording?.blob) {
      report("사용자 흐름 녹화를 첨부하는 중");
      const bytes = new Uint8Array(await recording.blob.arrayBuffer());
      let binary = "";
      for (const byte of bytes) binary += String.fromCharCode(byte);
      await session.uploadAttachment(draft.board, draft.card, `tweezer-${draft.issue.external_id}-interaction.webm`, btoa(binary));
    }
    const created = draft.card;
    draft = null;
    uncertainUploads.clear();
    fields.forEach((field) => { field.disabled = false; });
    pick.disabled = false;
    resetCapture();
    byId("title").value = "";
    byId("details").value = "";
    report(`Langboard 카드 ${created}번을 만들었습니다. 두 캡처가 카드에 첨부됐습니다.`);
  } catch (error) {
    report(draft.card ? `Langboard 카드 ${draft.card}번. ${error?.code === "auth_expired" ? "다시 로그인해 이 초안을 이어가세요." : errorMessage(error)}` : errorMessage(error));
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
