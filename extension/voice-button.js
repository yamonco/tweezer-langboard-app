import { ALLOW_BUTTON, ALLOW_HINT, OPENING_HINT, micUsable } from "./mic-permission.js";
import { createVoiceInput, micDeniedMessage, voiceInputSupported } from "./speech.js";
import { createVoiceMeter } from "./voice-meter.js";

const LISTENING_HINT = "말씀하세요… 끝내려면 ■ 버튼을 누르세요.";
const STARTING_HINT = "마이크 켜는 중…";
// While listening the button is the stop button, for the eye (the square) and
// for screen readers alike.
export const STOP_LABEL = "받아쓰기 끝내기";
// Chrome keeps reporting "listening" even when it hears nothing (another device, a
// muted microphone); without this the user cannot tell a quiet room from a dead mic.
export const NO_SOUND_HINT = "목소리가 들리지 않아요. 마이크에 가까이에서 천천히 말해 주세요.";
const NO_SOUND_MS = 6000;

// The allow button and the level meter land right after the hint line; both are
// injectable so the DOM-less unit tests can supply their own stand-ins.
function mountAllowButtonBesideHint(hint, onClick) {
  if (!hint || typeof globalThis.document?.createElement !== "function") return null;
  const allow = globalThis.document.createElement("button");
  allow.type = "button";
  allow.className = "voice-allow";
  allow.hidden = true;
  allow.textContent = ALLOW_BUTTON;
  allow.addEventListener("click", onClick);
  hint.insertAdjacentElement("afterend", allow);
  return allow;
}

function mountMeterBesideHint(hint) {
  if (!hint || typeof globalThis.document?.createElement !== "function") return null;
  const wrap = globalThis.document.createElement("div");
  wrap.className = "voice-meter";
  wrap.hidden = true;
  const canvas = globalThis.document.createElement("canvas");
  canvas.className = "voice-meter-canvas";
  canvas.setAttribute("aria-hidden", "true");
  const label = globalThis.document.createElement("span");
  label.className = "voice-meter-label";
  label.textContent = "듣고 있어요";
  wrap.append(canvas, label);
  hint.insertAdjacentElement("afterend", wrap);
  return { element: wrap, meter: createVoiceMeter({ canvas }) };
}

// Wire a round mic button to a text field: click to dictate, click again to stop.
// Text typed before the click is kept; spoken text replaces only the dictated part.
// With `micPermission` (the panel), a microphone Chrome has not granted yet brings
// up an allow button instead of a failed start: side panels never see Chrome's prompt.
export function attachVoiceButton(button, {
  field,
  onState = () => {},
  lang = "ko-KR",
  voiceInput,
  micPermission = null,
  mountAllowButton = mountAllowButtonBesideHint,
  mountMeter = mountMeterBesideHint,
  setTimer = (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimer = (id) => globalThis.clearTimeout(id),
} = {}) {
  if (!button?.addEventListener || !field) return { stop() {}, detach() {} };
  // The hint sits beside the button or one wrapper level up.
  const hint = button.parentElement?.querySelector(".voice-hint")
    ?? button.parentElement?.parentElement?.querySelector(".voice-hint")
    ?? null;
  // No Web Speech API in this browser: hide the button so typing stays the one way.
  if (!voiceInput && !voiceInputSupported()) {
    button.hidden = true;
    return { stop() {}, detach() {} };
  }
  const idleHint = hint?.textContent ?? "";
  const idleLabel = button.getAttribute("aria-label") ?? "";
  let base = "";
  let allow = null;
  let wantsVoice = false; // this field is where the user asked to dictate
  let meter = null;
  let noSoundTimer = null;

  const setHint = (text) => {
    if (!hint) return;
    hint.textContent = text;
    if (text) hint.setAttribute("data-voice-hint", text);
    else hint.removeAttribute("data-voice-hint");
  };

  const hideMeter = () => {
    meter?.meter.stop();
    if (meter) meter.element.hidden = true;
  };
  const showMeter = () => {
    meter ??= mountMeter(hint);
    if (!meter) return;
    meter.element.hidden = false;
    void meter.meter.start();
  };

  const disarmNoSound = () => {
    if (noSoundTimer !== null) clearTimer(noSoundTimer);
    noSoundTimer = null;
  };
  const armNoSound = () => {
    disarmNoSound();
    noSoundTimer = setTimer(() => {
      noSoundTimer = null;
      setHint(NO_SOUND_HINT);
    }, NO_SOUND_MS);
  };

  const setLabel = (listening) => {
    if (!idleLabel) return;
    button.setAttribute("aria-label", listening ? STOP_LABEL : idleLabel);
  };

  const applyState = (stateName, message = "") => {
    const listening = stateName === "listening";
    button.classList.toggle("is-listening", listening);
    button.classList.toggle("is-denied", stateName === "error" && message === micDeniedMessage);
    button.setAttribute("aria-pressed", listening ? "true" : "false");
    setLabel(listening);
    if (listening) {
      void showMeter();
      armNoSound();
    } else {
      hideMeter();
      disarmNoSound();
    }
    setHint(listening ? LISTENING_HINT : stateName === "error" && message ? message : idleHint);
  };

  const startDictation = () => {
    wantsVoice = true;
    base = field.value;
    // Chrome takes a moment to report that it listens; a start that fails at once
    // overwrites this with its own message.
    setHint(STARTING_HINT);
    void input.start().catch(() => {}); // failures arrive as an "error" state with a Korean hint
  };

  const showAllow = () => {
    if (!micPermission) return;
    allow ??= mountAllowButton(hint, onClickAllow);
    if (allow) allow.hidden = false;
    setHint(ALLOW_HINT);
  };

  const onClickAllow = (event) => {
    event.preventDefault();
    wantsVoice = true;
    setHint(OPENING_HINT);
    void micPermission.open();
  };

  const onPermission = (state) => {
    if (state === "granted") {
      if (allow) allow.hidden = true;
      button.classList.remove("is-denied");
      // The user pressed this button's mic to get here; pick up where they left off.
      if (wantsVoice && !input.active) return startDictation();
      setHint(idleHint);
    } else if (state === "denied") {
      showAllow();
    }
  };
  const unsubscribe = micPermission?.subscribe(onPermission);

  const handleResult = (text) => {
    disarmNoSound(); // something was heard, so the microphone works
    if (hint?.textContent === NO_SOUND_HINT) setHint(LISTENING_HINT);
    field.value = (base.trim() ? `${base.trimEnd()} ` : "") + text;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };

  const handleState = (stateName, message) => {
    const denied = stateName === "error" && message === micDeniedMessage;
    // A finished (or failed) session no longer asks for the microphone; a denied
    // one still does, so the grant that follows starts dictation right away.
    if (stateName === "idle" || (stateName === "error" && !denied)) wantsVoice = false;
    applyState(stateName, message);
    if (denied) showAllow();
    try { onState(stateName, message); } catch { /* the owner's listener must not break the button */ }
  };

  const input = voiceInput ?? createVoiceInput({ lang });
  try {
    input.onResult = handleResult;
    input.onState = handleState;
  } catch { /* a bare { start, stop, active } controller still starts and stops */ }

  const onClick = async (event) => {
    event.preventDefault(); // never submit a surrounding form by accident
    if (input.active) {
      input.stop();
      return;
    }
    if (micPermission && !micUsable(await micPermission.state())) {
      wantsVoice = true;
      return showAllow();
    }
    startDictation();
  };

  button.classList.add("voice-btn");
  button.setAttribute("aria-pressed", "false");
  button.addEventListener("click", onClick);

  return {
    stop: () => input.stop(),
    detach() {
      input.stop();
      unsubscribe?.();
      allow?.remove?.();
      allow = null;
      hideMeter();
      disarmNoSound();
      meter?.element.remove?.();
      meter = null;
      button.removeEventListener("click", onClick);
      button.classList.remove("is-listening", "is-denied");
      button.setAttribute("aria-pressed", "false");
      setLabel(false);
      setHint(idleHint);
    },
  };
}
