import { createVoiceInput, micDeniedMessage, voiceInputSupported } from "./speech.js";

const LISTENING_HINT = "말씀하세요… 마이크 버튼을 다시 누르면 끝나요.";

// Wire a round mic button to a text field: click to dictate, click again to stop.
// Text typed before the click is kept; spoken text replaces only the dictated part.
export function attachVoiceButton(button, { field, onState = () => {}, lang = "ko-KR", voiceInput } = {}) {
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
  let base = "";

  const setHint = (text) => {
    if (!hint) return;
    hint.textContent = text;
    if (text) hint.setAttribute("data-voice-hint", text);
    else hint.removeAttribute("data-voice-hint");
  };

  const applyState = (stateName, message = "") => {
    const listening = stateName === "listening";
    button.classList.toggle("is-listening", listening);
    button.classList.toggle("is-denied", stateName === "error" && message === micDeniedMessage);
    button.setAttribute("aria-pressed", listening ? "true" : "false");
    setHint(listening ? LISTENING_HINT : stateName === "error" && message ? message : idleHint);
  };

  const handleResult = (text) => {
    field.value = (base.trim() ? `${base.trimEnd()} ` : "") + text;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };

  const handleState = (stateName, message) => {
    applyState(stateName, message);
    try { onState(stateName, message); } catch { /* the owner's listener must not break the button */ }
  };

  const input = voiceInput ?? createVoiceInput({ lang });
  try {
    input.onResult = handleResult;
    input.onState = handleState;
  } catch { /* a bare { start, stop, active } controller still starts and stops */ }

  const onClick = (event) => {
    event.preventDefault(); // never submit a surrounding form by accident
    if (input.active) {
      input.stop();
      return;
    }
    base = field.value;
    void input.start().catch(() => {}); // failures arrive as an "error" state with a Korean hint
  };

  button.classList.add("voice-btn");
  button.setAttribute("aria-pressed", "false");
  button.addEventListener("click", onClick);

  return {
    stop: () => input.stop(),
    detach() {
      input.stop();
      button.removeEventListener("click", onClick);
      button.classList.remove("is-listening", "is-denied");
      button.setAttribute("aria-pressed", "false");
      setHint(idleHint);
    },
  };
}
