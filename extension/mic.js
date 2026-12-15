import { MIC_PAGE_TEXT, MIC_RESULT, requestMicrophone } from "./mic-permission.js";

// Chrome shows the microphone prompt only in a regular tab, which is what this
// page is: opened once by the service worker, it asks for the microphone, tells
// the rest of the extension how that went, and closes itself when it succeeded.

// The active document is captured once so the module stays importable under
// plain Node (no top-level DOM access) and tests can inject a fake document.
let ui = null;
const byId = (id) => ui.getElementById(id);

const defaultAnnounce = async (state) => {
  try {
    await globalThis.chrome?.runtime?.sendMessage({ type: MIC_RESULT, state });
  } catch {
    // The panel keeps its allow button, so the answer can be retried.
  }
};

const defaultCloseTab = async () => {
  const tab = await globalThis.chrome?.tabs?.getCurrent?.();
  if (tab?.id != null) await globalThis.chrome?.tabs?.remove?.(tab.id);
};

export async function startMicPage({
  doc = globalThis.document,
  request = requestMicrophone,
  announce = defaultAnnounce,
  closeTab = defaultCloseTab,
  setTimer = setTimeout,
} = {}) {
  ui = doc;
  const cards = ["ask-card", "granted-card", "failed-card"].map(byId);
  const show = (card) => {
    for (const section of cards) section.hidden = section !== card;
    // Move focus so screen readers announce the card that just appeared.
    card?.querySelector?.("h2")?.focus?.();
  };

  const attempt = async () => {
    show(byId("ask-card"));
    const result = await request();
    const reason = result.ok ? "" : (MIC_PAGE_TEXT[result.reason] ? result.reason : "error");
    try {
      await announce(result.ok ? "granted" : reason);
    } catch {
      // The panel keeps its allow button, so the user can simply try again.
    }
    if (result.ok) {
      show(byId("granted-card"));
      // The tab closes by itself; if Chrome refuses, the close button is right there.
      setTimer(() => void closeTab().catch(() => {}), 1500);
      return;
    }
    byId("failed-title").textContent = MIC_PAGE_TEXT[reason].title;
    byId("failed-help").textContent = MIC_PAGE_TEXT[reason].help;
    show(byId("failed-card"));
  };

  byId("retry").addEventListener("click", () => void attempt());
  for (const id of ["close-granted", "close-failed"]) {
    byId(id).addEventListener("click", () => void closeTab().catch(() => {}));
  }
  await attempt();
}

if (typeof globalThis.document !== "undefined" && typeof globalThis.location !== "undefined") {
  void startMicPage({ doc: globalThis.document });
}
