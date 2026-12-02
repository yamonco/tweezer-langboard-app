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
const uncertainUploads = new Set();
const apiOriginStorageKey = "tweezer.apiOrigin";

async function restoreApiOrigin() {
  const initialValue = server.value;
  const stored = await chrome.storage.local.get(apiOriginStorageKey);
  const remembered = stored[apiOriginStorageKey];
  if (server.value === initialValue && typeof remembered === "string" && remembered) {
    server.value = normalizeApiAddress(remembered);
  }
}

void restoreApiOrigin();

server.addEventListener("input", () => {
  const normalized = normalizeApiAddress(server.value);
  if (normalized !== server.value) server.value = normalized;
});

function report(message) { status.textContent = message; }
function errorMessage(error) {
  return error instanceof Error ? error.message : "The operation failed.";
}
function reportError(error) {
  report(error?.code === "auth_expired"
    ? "Langboard sign-in expired. Sign in again, then retry this draft."
    : errorMessage(error));
}
function updateSubmit() {
  submit.disabled = submitting || !session || images.length !== 2 || images.some((item) => item.status !== "complete");
}
function resetCapture() {
  selection = null;
  images = [];
  byId("selection").textContent = "";
  previews.replaceChildren();
  updateSubmit();
}
function renderCaptures() {
  const titles = { viewport: "Current screen", full_page: "Full page" };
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
  const options = [new Option("Choose a board", "")];
  if (favoriteItems.length) {
    const group = document.createElement("optgroup");
    group.label = "Favorites";
    favoriteItems.forEach((item) => group.append(new Option(item.title, item.uid)));
    options.push(group);
  }
  if (otherItems.length) {
    const group = document.createElement("optgroup");
    group.label = "All accessible boards";
    otherItems.forEach((item) => group.append(new Option(item.title, item.uid)));
    options.push(group);
  }
  board.replaceChildren(...options);
  board.value = byUid.has(selectedUid) ? selectedUid : "";
}

async function refreshSiteMapping() {
  siteHost = await readSiteHost();
  const remembered = await readSiteBoard(siteHost);
  siteMap.textContent = siteHost ? `Current site: ${siteHost}` : "Current site: open an HTTP(S) page";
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
    if (draft && target !== origin) throw new Error("Sign in to the same Langboard API to finish this card.");
    if (!(await chrome.permissions.request({ origins: [target + "/*"] }))) throw new Error("Langboard host permission was declined.");
    report("Signing in to Langboard…");
    const nextSession = await connectSdk(target);
    try {
      const [projects, favoritesResult] = await Promise.all([
        nextSession.listBoards(),
        nextSession.listFavoriteBoards().catch(() => []),
      ]);
      if (draft && !projects.some((item) => item.uid === draft.board)) throw new Error("This account cannot access the draft’s board.");
      await session?.close().catch(() => {});
      session = nextSession;
      if (origin !== target) credential.value = "";
      origin = target;
      await chrome.storage.local.set({ [apiOriginStorageKey]: target });
      const remembered = await refreshSiteMapping();
      renderBoards(projects, favoritesResult, draft?.board ?? remembered);
      rememberSite.checked = Boolean(remembered && remembered === board.value);
      resource.replaceChildren(new Option("Load resources after selecting a board", ""));
      resource.disabled = true;
      feedback.hidden = false;
      report(projects.length ? `Signed in. ${favoritesResult.length} favorites and ${projects.length} accessible boards loaded.` : "This account has no available boards.");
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
  if (!session || !isNativeUid(board.value) || !credential.value.trim()) return;
  loadResources.disabled = true;
  resource.disabled = true;
  try {
    report("Loading approved site resources…");
    const page = await session.listResources(credential.value.trim(), board.value);
    const sites = page.items.filter((item) => item.resource_type === "site" && isNativeUid(item.resource_uid));
    resource.replaceChildren(new Option("Choose an approved site", ""), ...sites.map((item) => {
      const label = item.external_resource_id || item.resource_uid;
      return new Option(label, item.resource_uid);
    }));
    resource.disabled = sites.length === 0;
    report(sites.length ? "Choose the approved site resource." : "No approved site resources are available for this connection.");
  } catch (error) {
    reportError(error);
  } finally {
    loadResources.disabled = false;
    updateSubmit();
  }
});

board.addEventListener("change", () => {
  resource.replaceChildren(new Option("Load resources after selecting a board", ""));
  resource.disabled = true;
  rememberSite.checked = false;
});

rememberSite.addEventListener("change", async () => {
  if (!rememberSite.checked) return;
  await rememberSiteBoard(siteHost, board.value);
  report(siteHost ? `Remembered ${siteHost} → selected board.` : "Open an HTTP(S) page before remembering a site.");
});

pick.addEventListener("click", async () => {
  pick.disabled = true;
  resetCapture();
  try {
    const tab = await activeTab();
    if (!tab?.id || !/^https?:/.test(tab.url ?? "")) throw new Error("Open a web page to select an element.");
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
    pendingTab = tab;
    await chrome.tabs.sendMessage(tab.id, { type: "picker:select" });
    report("Click the element on the page. Press Escape to cancel.");
  } catch (error) {
    pendingTab = null;
    pick.disabled = false;
    report(errorMessage(error));
  }
});

chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.frameId !== 0 || sender.tab?.id !== pendingTab?.id || !pendingTab) return;
  if (message.type === "picker:cancelled" || message.type === "page:clear") {
    pendingTab = null;
    pick.disabled = false;
    report("Selection ended.");
    return;
  }
  if (message.type !== "selection") return;
  const tab = pendingTab;
  pendingTab = null;
  selection = message.selection;
  byId("selection").textContent = "Selected element: " + selection.tag;
  report("Capturing the current screen and full page…");
  void capturePage(tab, selection, async () => (await chrome.tabs.get(tab.id)).url === tab.url)
    .then((captures) => {
      images = captures;
      renderCaptures();
      report(images.every((item) => item.status === "complete")
        ? "Review both screenshots before sending."
        : "Both captures are required. Select the element again to retry.");
    })
    .catch((error) => report(errorMessage(error)))
    .finally(() => { pick.disabled = false; updateSubmit(); });
});

feedback.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (submitting || submit.disabled || !isNativeUid(board.value) || !byId("title").value.trim()) return;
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
      description: JSON.stringify({ feedback: byId("details").value.trim(), element: selection }, null, 2),
      card_type: "element_feedback",
      presentation: TWEEZER_CARD_PRESENTATION,
    },
    card: null,
  };
  try {
    if (!draft.card) {
      report("Creating the app card…");
      const receipt = await session.createAppCard(credential.value.trim(), draft.board, draft.issue);
      draft.card = receipt.card_uid;
    }
    for (const image of images) {
      const filename = `tweezer-${draft.issue.external_id}-${image.kind}.jpg`;
      const exists = async () => (await session.listAttachments(draft.board, draft.card)).find((item) => item.name === filename || item.filename === filename);
      if (await exists()) continue;
      if (uncertainUploads.has(filename)) throw new Error(`Upload still unconfirmed for ${image.kind}. Check the card attachments.`);
      report(`Uploading ${image.kind === "viewport" ? "the current screen" : "the full page"}…`);
      uncertainUploads.add(filename);
      try {
        await session.uploadAttachment(draft.board, draft.card, filename, image.data_url.split(",", 2)[1]);
      } catch (error) {
        if (!(await exists())) throw error;
      }
      if (!(await exists())) throw new Error("Attachment upload was not visible in the card.");
    }
    const created = draft.card;
    draft = null;
    uncertainUploads.clear();
    fields.forEach((field) => { field.disabled = false; });
    pick.disabled = false;
    resetCapture();
    byId("title").value = "";
    byId("details").value = "";
    report(`App card ${created} created. Both attachments are on the card.`);
  } catch (error) {
    report(draft.card ? `App card ${draft.card}. ${error?.code === "auth_expired" ? "Sign in again to continue this draft." : errorMessage(error)}` : errorMessage(error));
  } finally {
    submitting = false;
    signIn.disabled = false;
    updateSubmit();
  }
});

window.addEventListener("pagehide", () => {
  if (pendingTab) void chrome.tabs.sendMessage(pendingTab.id, { type: "picker:off" }).catch(() => {});
  void session?.close().catch(() => {});
}, { once: true });
