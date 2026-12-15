// Tweezer service worker. The default toolbar behavior toggles the side panel, so
// an accidental second click would close it and lose unsent work; here the toolbar
// click, a context menu entry, and a keyboard shortcut only ever open the panel.

const MENU_ID = "tweezer-report";
const MENU_TITLE = "Tweezer로 문의하기";
const COMMAND_ID = "start-report";
const AUTOSTART_KEY = "tweezer.autostart";
const AUTOSTART_TTL_MS = 2 * 60 * 1000;
// Classic script: these mirror mic-permission.js, which the pages import.
const MIC_PAGE = "mic.html";
const OPEN_MIC = "tweezer:mic-open";
const MIC_RESULT = "tweezer:mic-result";
// Sent to an open panel when the toolbar icon is pressed; the panel resumes picking on that tab.
const INVOKE_MESSAGE = "tweezer:invoked";

const isFn = (value) => typeof value === "function";

// install wires up every entry point against an API surface. `now` is injectable so
// tests can pin time; a missing API is skipped instead of throwing.
function install(chromeLike, { now = Date.now } = {}) {
  // Runs on every service-worker start and again on install: turning the toggle off
  // is what keeps a second toolbar click from closing the panel.
  function keepPanelOpen() {
    const setPanelBehavior = chromeLike?.sidePanel?.setPanelBehavior;
    if (!isFn(setPanelBehavior)) return;
    try {
      Promise.resolve(setPanelBehavior.call(chromeLike.sidePanel, { openPanelOnActionClick: false })).catch(() => {});
    } catch {
      // A broken side panel API must never break worker startup.
    }
  }

  // Menus survive service-worker restarts but not installs or browser restarts, so
  // create eagerly and let Chrome report the duplicate id; the callback ignores it.
  function ensureContextMenu() {
    const create = chromeLike?.contextMenus?.create;
    if (!isFn(create)) return;
    create.call(chromeLike.contextMenus, { id: MENU_ID, title: MENU_TITLE, contexts: ["page"] }, () => {
      void chromeLike?.runtime?.lastError;
    });
  }

  // The panel reads and deletes this key after login to start picking on that tab.
  function storeAutostart(tab) {
    const session = chromeLike?.storage?.session;
    if (!isFn(session?.set) || !tab) return Promise.resolve();
    return Promise.resolve(session.set.call(session, {
      [AUTOSTART_KEY]: { tabId: tab.id, windowId: tab.windowId, at: now() },
    })).catch(() => {});
  }

  // Open with tabId first; when Chrome rejects it, fall back to the whole window.
  async function openPanelForTab(tab) {
    const sidePanel = chromeLike?.sidePanel;
    if (!isFn(sidePanel?.open) || !tab) return;
    try {
      await sidePanel.open({ tabId: tab.id });
    } catch {
      try {
        await sidePanel.open({ windowId: tab.windowId });
      } catch {
        // Nothing more we can do; the toolbar click still opens the panel.
      }
    }
  }

  // The open call must start synchronously inside the user-gesture event handler,
  // so it is invoked before awaiting the storage write.
  async function startReport(tab) {
    if (!tab) return;
    await Promise.all([openPanelForTab(tab), storeAutostart(tab)]);
  }

  // The action click is itself the user gesture Chrome requires for sidePanel.open,
  // and it also grants activeTab for the panel's scripting and screenshots.
  function onActionClicked(tab) {
    const sidePanel = chromeLike?.sidePanel;
    if (!isFn(sidePanel?.open) || !tab) return;
    try {
      Promise.resolve(sidePanel.open({ windowId: tab.windowId })).catch(() => {});
    } catch {
      // Never let a failed open break the click handler.
    }
    // An update, a new tab or a return to a tab takes that access away until
    // Tweezer is invoked on the tab again. The click just gave it back, so a
    // panel that is already picking continues on that tab without a second press.
    const send = chromeLike?.runtime?.sendMessage;
    if (!isFn(send)) return;
    try {
      Promise.resolve(send.call(chromeLike.runtime, { type: INVOKE_MESSAGE, tabId: tab.id, windowId: tab.windowId })).catch(() => {});
    } catch {
      // A panel that is not open hears nothing; the next press starts picking there.
    }
  }

  function onContextMenuClicked(info, tab) {
    if (info?.menuItemId !== MENU_ID) return;
    return startReport(tab);
  }

  async function onCommand(command) {
    if (command !== COMMAND_ID) return;
    const query = chromeLike?.tabs?.query;
    if (!isFn(query)) return;
    const [tab] = await Promise.resolve(query.call(chromeLike.tabs, { active: true, currentWindow: true })).catch(() => []);
    return startReport(tab);
  }

  // A leftover autostart request must not auto-pick long after the user asked for it.
  async function pruneAutostart() {
    const session = chromeLike?.storage?.session;
    if (!isFn(session?.get) || !isFn(session?.remove)) return;
    const stored = await Promise.resolve(session.get.call(session, AUTOSTART_KEY)).catch(() => ({}));
    const entry = stored?.[AUTOSTART_KEY];
    if (!entry || typeof entry.at !== "number" || now() - entry.at > AUTOSTART_TTL_MS) {
      await Promise.resolve(session.remove.call(session, AUTOSTART_KEY)).catch(() => {});
    }
  }

  // Chrome never shows its microphone prompt in a side panel, but it does in a
  // regular tab; any part of the extension may ask for that tab.
  async function openMicPage() {
    const create = chromeLike?.tabs?.create;
    const getURL = chromeLike?.runtime?.getURL;
    if (!isFn(create) || !isFn(getURL)) return;
    try {
      await create.call(chromeLike.tabs, { url: getURL.call(chromeLike.runtime, MIC_PAGE) });
    } catch {
      // The allow button stays where it was, so the user can simply try again.
    }
  }

  // The mic page's answer reaches extension pages directly; page comment boxes
  // only ever hear from the worker, so pass it on to every tab that listens.
  async function relayMicResult(state) {
    const query = chromeLike?.tabs?.query;
    const send = chromeLike?.tabs?.sendMessage;
    if (!isFn(query) || !isFn(send)) return;
    const tabs = await Promise.resolve(query.call(chromeLike.tabs, {})).catch(() => []);
    await Promise.all(tabs.map((tab) => Promise.resolve(
      send.call(chromeLike.tabs, tab.id, { type: MIC_RESULT, state }),
    ).catch(() => {})));
  }

  function onMessage(message) {
    if (message?.type === OPEN_MIC) void openMicPage();
    else if (message?.type === MIC_RESULT) void relayMicResult(message.state);
  }

  function onInstalled() {
    keepPanelOpen();
    ensureContextMenu();
    return pruneAutostart();
  }

  function onStartup() {
    return pruneAutostart();
  }

  // MV3 wakes the worker for an event only if its listener was registered during
  // this first synchronous pass, so no awaits may happen before these lines.
  if (isFn(chromeLike?.action?.onClicked?.addListener)) chromeLike.action.onClicked.addListener(onActionClicked);
  if (isFn(chromeLike?.contextMenus?.onClicked?.addListener)) chromeLike.contextMenus.onClicked.addListener(onContextMenuClicked);
  if (isFn(chromeLike?.commands?.onCommand?.addListener)) chromeLike.commands.onCommand.addListener(onCommand);
  if (isFn(chromeLike?.runtime?.onMessage?.addListener)) chromeLike.runtime.onMessage.addListener(onMessage);
  if (isFn(chromeLike?.runtime?.onInstalled?.addListener)) chromeLike.runtime.onInstalled.addListener(onInstalled);
  if (isFn(chromeLike?.runtime?.onStartup?.addListener)) chromeLike.runtime.onStartup.addListener(onStartup);

  // Re-run on every start: the panel toggle and the menu must never be missing.
  keepPanelOpen();
  ensureContextMenu();

  return {
    onInstalled,
    onStartup,
    onActionClicked,
    onContextMenuClicked,
    onCommand,
    onMessage,
    openMicPage,
    relayMicResult,
    startReport,
    pruneAutostart,
    keepPanelOpen,
    ensureContextMenu,
  };
}

if (typeof globalThis.chrome !== "undefined" && globalThis.chrome) install(globalThis.chrome);
