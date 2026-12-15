import { parseSetup, rememberServer, setActiveServer, verifyServer } from "./server.js";

// The active document is captured once so the module stays importable under
// plain Node (no top-level DOM access) and tests can inject a fake document.
let ui = null;
const byId = (id) => ui.getElementById(id);

let setup = null;

function report(message) {
  byId("status").textContent = message;
}

function show(card) {
  for (const section of [byId("error-card"), byId("confirm-card"), byId("done-card")]) {
    section.hidden = section !== card;
  }
  // Move focus so screen readers announce the card that just appeared.
  card?.querySelector("h2")?.focus?.();
}

function presentConfirm(next) {
  setup = next;
  // URL parameters only ever reach the DOM through textContent, never innerHTML.
  byId("confirm-server").textContent = setup.server;
  const help = byId("confirm-help");
  if (setup.help) {
    help.textContent = `어려우면 전화 주세요: ${setup.help}`;
    help.hidden = false;
  } else {
    help.textContent = "";
    help.hidden = true;
  }
  report("");
  byId("verify-note").textContent = "";
  show(byId("confirm-card"));
  // Reassurance only: a failed or skipped check never blocks the connection
  // because the real validation happens during the LangBoard OAuth login.
  void verifyServer(setup.server).then((result) => {
    if (setup !== next || byId("confirm-card").hidden) return;
    byId("verify-note").textContent = result.ok ? "✓ LangBoard 서버를 찾았어요" : "";
  }).catch(() => {});
}

async function openSidePanel() {
  try {
    const sidePanel = globalThis.chrome?.sidePanel;
    if (!sidePanel?.open) return;
    const windowId = (await globalThis.chrome?.windows?.getCurrent?.())?.id;
    if (windowId == null) return;
    await sidePanel.open({ windowId });
  } catch {
    // The done card's text instruction covers manual opening.
  }
}

async function connect() {
  const button = byId("connect-button");
  if (!setup) return;
  button.disabled = true;
  report("연결 설정하는 중...");
  // parseSetup names the field "server"; the storage helpers take "origin".
  const entry = { origin: setup.server, ui: setup.ui, help: setup.help };
  try {
    await rememberServer(entry);
    await setActiveServer(entry);
  } catch {
    // Storage problems must not block the done screen; the panel falls back
    // to its defaults when the keys cannot be written.
  }
  report("");
  show(byId("done-card"));
  button.disabled = false;
}

function bind() {
  const serverInput = byId("server-input");
  const inputError = byId("input-error");
  byId("manual-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const parsed = parseSetup(serverInput.value);
    if (!parsed) {
      inputError.textContent = "https로 시작하는 LangBoard 주소를 입력해 주세요.";
      inputError.hidden = false;
      serverInput.focus();
      return;
    }
    inputError.hidden = true;
    inputError.textContent = "";
    presentConfirm(parsed);
  });
  byId("connect-button").addEventListener("click", () => {
    // Open inside the click gesture; storage writes happen afterwards.
    void openSidePanel();
    void connect();
  });
}

export function initSetup({ doc = globalThis.document, hash } = {}) {
  ui = doc;
  bind();
  const parsed = parseSetup(hash ?? ui.defaultView?.location?.hash ?? "");
  if (parsed) presentConfirm(parsed);
  else show(byId("error-card"));
}

if (typeof globalThis.document !== "undefined" && typeof globalThis.location !== "undefined") {
  initSetup({ doc: globalThis.document });
}
