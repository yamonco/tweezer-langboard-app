// One microphone at a time: panel fields (title, details, comments, follow-up)
// and the on-page comment box share a coordinator, so starting one recognition
// stops the other. The page relay runs recognition here (the microphone permission
// is the extension's, never the page's) and ships text back to content.js over
// the tab channel.
import { attachVoiceButton } from "./voice-button.js";
import { createVoiceInput, micDeniedMessage } from "./speech.js";
import { micUsable } from "./mic-permission.js";

export const MIC_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"></path><path d="M19 10v2a7 7 0 0 1-14 0v-2"></path><line x1="12" y1="19" x2="12" y2="23"></line></svg>`;

export function createVoiceCoordinator() {
  let current = null;
  return {
    claim(key, stop) {
      if (current && current.key !== key) {
        try { current.stop(); } catch { /* the other session already ended */ }
      }
      current = { key, stop };
    },
    release(key) {
      if (current?.key === key) current = null;
    },
    stopAll() {
      try { current?.stop(); } catch { /* nothing left to stop */ }
      current = null;
    },
  };
}

// A round mic button beside a text field. `key` groups it in the coordinator.
export function attachFieldVoice({ button, field, coordinator, key, micPermission }) {
  const handle = attachVoiceButton(button, {
    field,
    micPermission,
    onState: (state) => {
      if (state === "listening") coordinator.claim(key, () => handle.stop());
      else coordinator.release(key);
    },
  });
  return handle;
}

// Relay for content.js's comment-box mic: voice:start opens a session, results
// stream back as voice:text, states as voice:state; voice:stop ends it.
export function createTabVoiceRelay({ coordinator, sendToTab, micPermission }) {
  let live = null;
  const post = async (tabId, message) => {
    try { await sendToTab(tabId, message); } catch { /* the tab may be gone */ }
  };
  const drop = () => {
    const entry = live;
    live = null;
    try { entry?.input?.stop(); } catch { /* already stopped */ }
  };
  return {
    async start(tabId, id) {
      coordinator.stopAll(); // the page mic wins over panel fields
      if (live && (live.tabId !== tabId || live.id !== id)) drop();
      if (live) return;
      // A microphone Chrome has not granted yet would fail at once; tell the page,
      // so its next mic click opens the permission tab instead of trying again.
      if (micPermission && !micUsable(await micPermission.state())) {
        await post(tabId, { type: "voice:state", id, state: "denied", message: micDeniedMessage });
        return;
      }
      const input = createVoiceInput({
        onResult: (text, { final }) => void post(tabId, { type: "voice:text", id, text, final }),
        onState: (state, message) => {
          if (state !== "listening") coordinator.release("tab");
          if ((state === "idle" || state === "error") && live?.input === input) live = null;
          void post(tabId, { type: "voice:state", id, state, message });
        },
      });
      live = { tabId, id, input };
      coordinator.claim("tab", () => input.stop());
      try {
        await input.start();
      } catch (error) {
        if (live?.input === input) live = null;
        coordinator.release("tab");
        const message = error instanceof Error ? error.message : "";
        const state = message === micDeniedMessage ? "denied" : "error";
        await post(tabId, { type: "voice:state", id, state, message });
      }
    },
    stop(tabId, id) {
      if (live && live.tabId === tabId && live.id === id) drop();
    },
    stopAll: drop,
  };
}
