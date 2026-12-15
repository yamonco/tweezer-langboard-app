// Microphone permission for dictation. Chrome never shows its microphone prompt
// inside a side panel (nor for a page's comment box, which the panel speaks for):
// the first start() just fails with "not-allowed". The permission belongs to the
// extension origin, so one grant from an extension page opened in a regular tab
// unlocks dictation everywhere. Everything platform-facing is injectable so the
// module also runs under plain Node.

export const MIC_PAGE = "mic.html";
// Any part of the extension → service worker: open the mic page in a tab.
export const OPEN_MIC = "tweezer:mic-open";
// The mic page → service worker and extension pages: granted | denied | missing | error.
export const MIC_RESULT = "tweezer:mic-result";

export const ALLOW_HINT = "처음에 한 번 마이크를 허용해야 해요.";
export const ALLOW_BUTTON = "마이크 허용하기";
export const OPENING_HINT = "새 탭에서 '허용'을 눌러 주세요. 한 번만 하면 돼요.";

// The permission tab's texts; denied explains the address-bar control, which a
// regular tab does have (the side panel does not).
export const MIC_PAGE_TEXT = {
  denied: {
    title: "마이크가 막혀 있어요",
    help: "주소창 왼쪽의 자물쇠(또는 마이크) 표시를 누르고 마이크를 '허용'으로 바꾼 뒤, '다시 시도'를 눌러 주세요.",
  },
  missing: {
    title: "마이크를 찾지 못했어요",
    help: "마이크를 컴퓨터에 연결하거나 소리 설정을 확인한 뒤, '다시 시도'를 눌러 주세요.",
  },
  error: {
    title: "마이크를 시작하지 못했어요",
    help: "잠시 뒤 '다시 시도'를 눌러 주세요. 그래도 안 되면 글로 적어 주셔도 돼요.",
  },
};

// "" means the browser cannot tell; trying dictation then costs one failed start.
export const micUsable = (state) => state === "granted" || state === "";

// Chrome's answer for this origin: "granted", "denied", "prompt" (not decided yet).
export async function microphoneState({ permissions = globalThis.navigator?.permissions } = {}) {
  try {
    const status = await permissions.query({ name: "microphone" });
    return ["granted", "denied", "prompt"].includes(status?.state) ? status.state : "";
  } catch {
    return "";
  }
}

export function micFailureReason(error) {
  if (error?.name === "NotFoundError" || error?.name === "DevicesNotFoundError") return "missing";
  if (error?.name === "NotAllowedError" || error?.name === "SecurityError" || error?.name === "PermissionDeniedError") return "denied";
  return "error";
}

// Opens the microphone for an instant: Chrome's prompt is the point, so every
// track is stopped at once and no audio is kept, played, or sent anywhere.
export async function requestMicrophone({ mediaDevices = globalThis.navigator?.mediaDevices } = {}) {
  try {
    const stream = await mediaDevices.getUserMedia({ audio: true });
    for (const track of stream?.getTracks?.() ?? []) track.stop();
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: micFailureReason(error) };
  }
}

// Shared by every mic button in one document: asks the service worker for the
// permission tab and relays that tab's answer to whoever subscribed.
export function createMicPermission({ runtime = globalThis.chrome?.runtime, state = microphoneState } = {}) {
  const listeners = new Set();
  let watching = false;
  const receive = (message) => {
    if (message?.type !== MIC_RESULT) return;
    for (const listener of [...listeners]) {
      try { listener(message.state); } catch { /* one broken listener must not block the others */ }
    }
  };
  return {
    state: () => state(),
    open() {
      try {
        return Promise.resolve(runtime?.sendMessage?.({ type: OPEN_MIC })).catch(() => {});
      } catch {
        return Promise.resolve(); // no worker to ask; the button stays for another try
      }
    },
    subscribe(listener) {
      if (typeof listener !== "function") return () => {};
      listeners.add(listener);
      if (!watching && typeof runtime?.onMessage?.addListener === "function") {
        watching = true;
        runtime.onMessage.addListener(receive);
      }
      return () => { listeners.delete(listener); };
    },
    // Routed by hand in tests and wherever messages arrive another way.
    receive,
  };
}
