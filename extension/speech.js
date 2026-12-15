// Web Speech wrappers: dictation (speech-to-text) and spoken output (text-to-speech).
// Everything touching the platform is injectable so unit tests run under plain Node.
import { ALLOW_HINT } from "./mic-permission.js";

const SILENCE_MS = 2500; // a final result followed by this much quiet ends dictation

const ERROR_MESSAGES = {
  // Chrome never shows its microphone prompt in the side panel, so the hint
  // points at the allow button that opens the one-time permission tab instead.
  "not-allowed": ALLOW_HINT,
  "service-not-allowed": ALLOW_HINT,
  network: "음성 인식에는 인터넷이 필요해요. 글로 직접 써 주세요.",
  "no-speech": "목소리를 듣지 못했어요. 마이크 버튼을 다시 누르고 말해 주세요.",
  "audio-capture": "마이크를 찾을 수 없어요. 마이크를 연결한 뒤 다시 눌러 주세요.",
  aborted: "",
  "language-not-supported": "이 언어는 음성 인식을 못 해요. 글로 직접 써 주세요.",
};

export const micDeniedMessage = ERROR_MESSAGES["not-allowed"];

export const voiceInputSupported = () => Boolean(globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition);

// One plain-Korean sentence plus what to do next; empty for "aborted" (nothing to tell).
export function speechErrorMessage(code, { offline = false } = {}) {
  if (offline || code === "network") return ERROR_MESSAGES.network;
  return ERROR_MESSAGES[code] ?? "음성 인식을 시작하지 못했어요. 글로 직접 써 주세요.";
}

function defaultRecognition() {
  return globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition || null;
}

// Dictation session: start() resolves once the recognizer really listens; results are
// delivered as onResult(fullTextSoFar, { final }) so callers simply replace the field.
// Chrome ends recognition after a pause, so we restart while the user is still speaking
// and only go idle after a final result sits quiet for a moment or maxSeconds pass.
export function createVoiceInput({
  lang = "ko-KR",
  Recognition = defaultRecognition(),
  onResult = () => {},
  onState = () => {},
  maxSeconds = 45,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  let recognition = null; // the live recognizer instance, if any
  let active = false; // a dictation session the user opened is still open
  let stopped = true; // no further restarts until the next start()
  let state = "idle";
  let startPromise = null;
  let settleStart = null; // { resolve, reject } for the start() currently in flight
  let onResultHandler = onResult;
  let onStateHandler = onState;
  let committed = ""; // final text from recognizer passes that already ended
  let interim = ""; // not-yet-final text of the live pass
  const finals = new Map(); // result index -> transcript, for the live pass
  let silenceTimer = null;
  let limitTimer = null;

  const emitState = (next, message = "") => {
    // Restarts re-fire onstart while already listening; keep the UI quiet about those.
    if (state === next && !message) return;
    state = next;
    try { onStateHandler(next, message); } catch { /* a broken listener must not kill dictation */ }
  };

  const sessionText = () => [...finals.values()].join(" ");
  const currentText = () => [committed, sessionText(), interim].filter(Boolean).join(" ");

  const deliver = (final) => {
    try { onResultHandler(currentText(), { final }); } catch { /* the field update is the caller's job */ }
  };

  const clearTimers = () => {
    if (silenceTimer !== null) clearTimer(silenceTimer);
    if (limitTimer !== null) clearTimer(limitTimer);
    silenceTimer = null;
    limitTimer = null;
  };

  const halt = (flush) => {
    const instance = recognition;
    recognition = null;
    if (!instance) return;
    try {
      if (flush) instance.stop(); // let Chrome commit the last words
      else instance.abort(); // an internal timeout cuts straight to the point
    } catch {
      try { instance.abort?.(); } catch { /* the recognizer already ended itself */ }
    }
  };

  // End the session for good: timers off, recognizer down, state back to idle.
  const finish = (flush) => {
    clearTimers();
    const pending = settleStart;
    settleStart = null;
    const wasBusy = active || Boolean(recognition) || Boolean(pending);
    active = false;
    stopped = true;
    startPromise = null;
    if (pending) pending.resolve();
    halt(flush);
    if (wasBusy) emitState("idle");
  };

  const armSilence = () => {
    if (silenceTimer !== null) clearTimer(silenceTimer);
    silenceTimer = setTimer(() => {
      silenceTimer = null;
      finish(false);
    }, SILENCE_MS);
  };

  const handleStart = () => {
    const pending = settleStart;
    settleStart = null;
    if (pending) pending.resolve();
    emitState("listening");
  };

  const handleResult = (event) => {
    let interimText = "";
    let finalized = false;
    const list = event?.results;
    for (let i = 0; i < (list?.length ?? 0); i += 1) {
      const result = list[i];
      const transcript = result?.[0]?.transcript ?? "";
      if (result?.isFinal) {
        if (finals.get(i) !== transcript) {
          finals.set(i, transcript);
          finalized = true;
        }
      } else {
        // Chrome normally grows one interim result; separate pieces still read as words.
        const piece = transcript.trim();
        if (piece) interimText = interimText ? `${interimText} ${piece}` : piece;
      }
    }
    interim = interimText;
    if (finalized && active) armSilence();
    else if (active && silenceTimer !== null) {
      // Fresh speech during the quiet window keeps the session open.
      clearTimer(silenceTimer);
      silenceTimer = null;
    }
    deliver(finalized);
  };

  const handleError = (event) => {
    const code = event?.error ?? "";
    // "aborted" means we stopped or another recognizer took over, "no-speech" is just
    // Chrome ending a quiet pass; onend decides what happens next, so neither is fatal.
    if (code === "aborted" || code === "no-speech") return;
    const message = speechErrorMessage(code);
    const pending = settleStart;
    settleStart = null;
    startPromise = null;
    active = false;
    stopped = true;
    clearTimers();
    halt(false);
    if (pending) pending.reject(new Error(message));
    emitState("error", message);
  };

  const handleEnd = () => {
    const pending = settleStart;
    settleStart = null;
    if (pending) pending.resolve();
    if (!active || stopped || !recognition) return; // stop(), a timeout, or an error already settled us
    // Chrome finalized and ended this pass; carry the finals over and keep listening.
    if (finals.size) {
      committed = [committed, sessionText()].filter(Boolean).join(" ");
      finals.clear();
    }
    interim = "";
    try {
      recognition.start();
    } catch {
      finish(false); // the recognizer refused a restart; end quietly rather than throw
    }
  };

  const start = () => {
    if (!Recognition) return Promise.reject(new Error(speechErrorMessage("")));
    if (startPromise) return startPromise; // a session is already open or opening
    let instance;
    try {
      instance = new Recognition();
    } catch {
      return Promise.reject(new Error(speechErrorMessage("")));
    }
    active = true;
    stopped = false;
    committed = "";
    finals.clear();
    interim = "";
    instance.lang = lang;
    instance.continuous = true;
    instance.interimResults = true;
    instance.maxAlternatives = 1;
    instance.onstart = handleStart;
    instance.onresult = handleResult;
    instance.onerror = handleError;
    instance.onend = handleEnd;
    recognition = instance;
    const promise = new Promise((resolve, reject) => { settleStart = { resolve, reject }; });
    startPromise = promise;
    try {
      instance.start();
    } catch {
      // Chrome throws when a previous recognizer is still closing; report like any failure.
      recognition = null;
      active = false;
      stopped = true;
      const pending = settleStart;
      settleStart = null;
      startPromise = null;
      pending.reject(new Error(speechErrorMessage("")));
      emitState("error", speechErrorMessage(""));
      return promise;
    }
    limitTimer = setTimer(() => {
      limitTimer = null;
      finish(false);
    }, maxSeconds * 1000);
    return promise;
  };

  const stop = () => {
    if (!active && !recognition && !settleStart && state === "idle") return; // idempotent
    finish(true);
  };

  return {
    start,
    stop,
    get active() { return active; },
    // Assignable so attachVoiceButton can wire callbacks onto an injected controller too.
    get onResult() { return onResultHandler; },
    set onResult(handler) { onResultHandler = typeof handler === "function" ? handler : () => {}; },
    get onState() { return onStateHandler; },
    set onState(handler) { onStateHandler = typeof handler === "function" ? handler : () => {}; },
  };
}

export const speechOutputSupported = () => "speechSynthesis" in globalThis;

// Best-effort spoken text: prefer a Korean voice and read a little slower.
export function speak(text, { lang = "ko-KR", rate = 0.92 } = {}) {
  if (!speechOutputSupported() || !text) return;
  try {
    const synth = globalThis.speechSynthesis;
    const Utterance = globalThis.SpeechSynthesisUtterance;
    if (!synth || !Utterance) return;
    synth.cancel(); // a previous reading stops the moment a new one starts
    const utterance = new Utterance(String(text));
    utterance.lang = lang;
    utterance.rate = rate;
    const voices = typeof synth.getVoices === "function" ? synth.getVoices() : [];
    const prefix = lang.slice(0, 2).toLowerCase();
    const voice = voices.find((item) => String(item?.lang ?? "").toLowerCase().startsWith(prefix));
    if (voice) utterance.voice = voice;
    synth.speak(utterance);
  } catch { /* spoken output is a convenience; staying quiet beats an error dialog */ }
}

export function stopSpeaking() {
  if (!speechOutputSupported()) return;
  try { globalThis.speechSynthesis.cancel(); } catch { /* best effort */ }
}
