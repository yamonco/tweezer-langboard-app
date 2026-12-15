import assert from "node:assert/strict";
import { test } from "node:test";
import { attachVoiceButton, NO_SOUND_HINT, STOP_LABEL } from "./voice-button.js";
import { ALLOW_HINT, OPEN_MIC, OPENING_HINT } from "./mic-permission.js";
import { createVoiceInput, micDeniedMessage, speak, speechErrorMessage, speechOutputSupported, stopSpeaking, voiceInputSupported } from "./speech.js";

const NETWORK_MESSAGE = "음성 인식에는 인터넷이 필요해요. 글로 직접 써 주세요.";
const UNKNOWN_MESSAGE = "음성 인식을 시작하지 못했어요. 글로 직접 써 주세요.";
const LISTENING_HINT = "말씀하세요… 끝내려면 ■ 버튼을 누르세요.";

// A stand-in for Chrome's SpeechRecognition: the test fires the event handlers by hand.
class FakeRecognition {
  static instances = [];
  constructor() {
    FakeRecognition.instances.push(this);
    this.lang = "";
    this.continuous = false;
    this.interimResults = false;
    this.maxAlternatives = 1;
    this.onstart = null;
    this.onresult = null;
    this.onerror = null;
    this.onend = null;
    this.startCalls = 0;
    this.stopCalls = 0;
    this.abortCalls = 0;
  }
  start() { this.startCalls += 1; }
  stop() { this.stopCalls += 1; }
  abort() { this.abortCalls += 1; }
  emitStart() { this.onstart?.(); }
  emitEnd() { this.onend?.(); }
  emitError(code) { this.onerror?.({ error: code }); }
  emitResult(chunks) {
    this.onresult?.({ resultIndex: 0, results: chunks.map(([transcript, isFinal]) => ({ 0: { transcript }, isFinal, length: 1 })) });
  }
}

const lastRecognition = () => FakeRecognition.instances.at(-1);

// A tiny clock so silence and max-second timeouts are driven by the test.
function fakeTimers() {
  const jobs = new Map();
  let now = 0;
  let nextId = 1;
  return {
    setTimer(fn, ms) {
      const id = nextId;
      nextId += 1;
      jobs.set(id, { fn, at: now + ms });
      return id;
    },
    clearTimer(id) { jobs.delete(id); },
    advance(ms) {
      now += ms;
      for (;;) {
        const due = [...jobs].filter(([, job]) => job.at <= now).sort((a, b) => a[1].at - b[1].at);
        if (!due.length) return;
        for (const [id, job] of due) {
          if (!jobs.delete(id)) continue;
          job.fn();
        }
      }
    },
  };
}

const withTimers = (extra = {}) => {
  const timers = fakeTimers();
  return { timers, options: { Recognition: FakeRecognition, setTimer: timers.setTimer, clearTimer: timers.clearTimer, ...extra } };
};

test("interim and final results accumulate into the full text since start", async () => {
  const seen = [];
  const { timers, options } = withTimers({ onResult: (text, { final }) => seen.push([text, final]) });
  const input = createVoiceInput(options);
  const started = input.start();
  const recognition = lastRecognition();
  assert.equal(recognition.lang, "ko-KR");
  assert.equal(recognition.continuous, true);
  assert.equal(recognition.interimResults, true);
  assert.equal(recognition.maxAlternatives, 1);
  recognition.emitStart();
  await started;
  recognition.emitResult([["안녕", false]]);
  recognition.emitResult([["안녕", false], [" 하세요", false]]); // Chrome starts a new interim piece with a space
  recognition.emitResult([["안녕하세요", true]]);
  // Separate interim pieces read as words: trimmed and joined with one space, never two.
  assert.deepEqual(seen, [["안녕", false], ["안녕 하세요", false], ["안녕하세요", true]]);
  assert.equal(input.active, true);
  input.stop();
});

test("text keeps accumulating across an automatic restart", () => {
  const seen = [];
  const { timers, options } = withTimers({ onResult: (text, { final }) => seen.push([text, final]) });
  const input = createVoiceInput(options);
  input.start();
  const recognition = lastRecognition();
  recognition.emitStart();
  recognition.emitResult([["저장이", true]]);
  recognition.emitEnd(); // Chrome paused after a final; the session restarts on its own
  assert.equal(recognition.startCalls, 2);
  recognition.emitResult([["안 돼요", true]]);
  assert.deepEqual(seen.at(-1), ["저장이 안 돼요", true]);
  input.stop();
});

test("dictation restarts after silence and goes idle once a final result sits quiet", () => {
  const states = [];
  const { timers, options } = withTimers({ onState: (state) => states.push(state) });
  const input = createVoiceInput(options);
  input.start();
  const recognition = lastRecognition();
  recognition.emitStart();
  assert.deepEqual(states, ["listening"]);
  recognition.emitResult([["로그인이 안 돼요", true]]);
  recognition.emitEnd();
  assert.equal(input.active, true);
  timers.advance(2500); // a final result plus 2.5 s of quiet ends the session
  assert.deepEqual(states, ["listening", "idle"]);
  assert.equal(input.active, false);
  assert.equal(recognition.abortCalls, 1);
  const restarts = recognition.startCalls;
  timers.advance(60_000); // nothing may restart after idle
  assert.equal(recognition.startCalls, restarts);
  assert.deepEqual(states, ["listening", "idle"]);
});

test("speech during the quiet window keeps dictation alive", () => {
  const states = [];
  const { timers, options } = withTimers({ onState: (state) => states.push(state) });
  const input = createVoiceInput(options);
  input.start();
  const recognition = lastRecognition();
  recognition.emitStart();
  recognition.emitResult([["첫 문장", true]]);
  recognition.emitEnd();
  timers.advance(1000);
  recognition.emitResult([["계속 말할게요", false]]); // fresh speech cancels the pending end
  timers.advance(2500);
  assert.deepEqual(states, ["listening"]);
  assert.equal(input.active, true);
  recognition.emitResult([["계속 말할게요", true]]);
  recognition.emitEnd();
  timers.advance(2500);
  assert.deepEqual(states, ["listening", "idle"]);
});

test("stop() ends dictation, never restarts, and is safe to call twice", () => {
  const states = [];
  const { timers, options } = withTimers({ onState: (state) => states.push(state) });
  const input = createVoiceInput(options);
  input.start();
  const recognition = lastRecognition();
  recognition.emitStart();
  recognition.emitResult([["여기가", false]]);
  input.stop();
  assert.equal(input.active, false);
  assert.equal(recognition.stopCalls, 1);
  assert.deepEqual(states, ["listening", "idle"]);
  recognition.emitEnd(); // the recognizer finishes closing; no restart may follow
  assert.equal(recognition.startCalls, 1);
  input.stop(); // idempotent: no throw, no duplicate state
  assert.deepEqual(states, ["listening", "idle"]);
});

test("dictation ends on its own when maxSeconds passes", () => {
  const states = [];
  const { timers, options } = withTimers({ maxSeconds: 5, onState: (state) => states.push(state) });
  const input = createVoiceInput(options);
  input.start();
  const recognition = lastRecognition();
  recognition.emitStart();
  timers.advance(4999);
  assert.equal(input.active, true);
  timers.advance(1);
  assert.deepEqual(states, ["listening", "idle"]);
  assert.equal(input.active, false);
  assert.equal(recognition.abortCalls, 1);
});

test("a denied microphone rejects start() with the Korean hint and an error state", async () => {
  const states = [];
  const { timers, options } = withTimers({ onState: (state, message) => states.push([state, message]) });
  const input = createVoiceInput(options);
  const started = input.start();
  const recognition = lastRecognition();
  recognition.emitError("not-allowed");
  await assert.rejects(started, (error) => error.message === micDeniedMessage);
  assert.deepEqual(states, [["error", micDeniedMessage]]);
  assert.equal(input.active, false);
  recognition.emitEnd();
  assert.equal(recognition.startCalls, 1); // denial must not lead to a restart
});

test("service-not-allowed is reported exactly like a denied microphone", async () => {
  const states = [];
  const { timers, options } = withTimers({ onState: (state, message) => states.push([state, message]) });
  const input = createVoiceInput(options);
  const started = input.start();
  lastRecognition().emitError("service-not-allowed");
  await assert.rejects(started, (error) => error.message === micDeniedMessage);
  assert.deepEqual(states, [["error", micDeniedMessage]]);
});

test("a network failure settles start() and reports the offline hint", async () => {
  const states = [];
  const { timers, options } = withTimers({ onState: (state, message) => states.push([state, message]) });
  const input = createVoiceInput(options);
  const started = input.start();
  const recognition = lastRecognition();
  recognition.emitError("network"); // fails before the recognizer ever listens
  await assert.rejects(started, (error) => error.message === NETWORK_MESSAGE);
  assert.deepEqual(states, [["error", NETWORK_MESSAGE]]);
  assert.equal(input.active, false);
  recognition.emitEnd();
  assert.equal(recognition.startCalls, 1); // no restart after a fatal error
});

test("a mid-session network failure flips the state to error", async () => {
  const states = [];
  const { timers, options } = withTimers({ onState: (state, message) => states.push([state, message]) });
  const input = createVoiceInput(options);
  const started = input.start();
  const recognition = lastRecognition();
  recognition.emitStart();
  await started;
  recognition.emitError("network"); // the start promise already resolved at onstart
  assert.deepEqual(states, [["listening", ""], ["error", NETWORK_MESSAGE]]);
  assert.equal(input.active, false);
  recognition.emitEnd();
  assert.equal(recognition.startCalls, 1);
  input.stop();
});

test("voice input rejects start() when the browser has no Web Speech API", async () => {
  const input = createVoiceInput({ Recognition: null });
  await assert.rejects(input.start(), (error) => error.message === UNKNOWN_MESSAGE);
  assert.equal(input.active, false);
});

test("Web Speech error codes map to short Korean guidance", () => {
  assert.equal(speechErrorMessage("not-allowed"), micDeniedMessage);
  assert.equal(speechErrorMessage("service-not-allowed"), micDeniedMessage);
  assert.equal(speechErrorMessage("network"), NETWORK_MESSAGE);
  assert.equal(speechErrorMessage("something-else", { offline: true }), NETWORK_MESSAGE);
  assert.equal(speechErrorMessage("no-speech"), "목소리를 듣지 못했어요. 마이크 버튼을 다시 누르고 말해 주세요.");
  assert.equal(speechErrorMessage("audio-capture"), "마이크를 찾을 수 없어요. 마이크를 연결한 뒤 다시 눌러 주세요.");
  assert.equal(speechErrorMessage("aborted"), "");
  assert.equal(speechErrorMessage("language-not-supported"), "이 언어는 음성 인식을 못 해요. 글로 직접 써 주세요.");
  assert.equal(speechErrorMessage("mystery-code"), UNKNOWN_MESSAGE);
  assert.equal(speechErrorMessage(), UNKNOWN_MESSAGE);
});

test("voiceInputSupported reports the runtime, not the wish", () => {
  assert.equal(voiceInputSupported(), false); // plain Node has no Web Speech API
  const saved = globalThis.SpeechRecognition;
  globalThis.SpeechRecognition = class {};
  try {
    assert.equal(voiceInputSupported(), true);
  } finally {
    if (saved === undefined) delete globalThis.SpeechRecognition;
    else globalThis.SpeechRecognition = saved;
  }
});

test("speak reads with a Korean voice at a gentle rate and stopSpeaking cancels", () => {
  const calls = [];
  globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  globalThis.speechSynthesis = {
    cancel: () => calls.push("cancel"),
    getVoices: () => [{ lang: "en-US" }, { lang: "ko-KR" }],
    speak: (utterance) => calls.push({ speak: utterance.text, lang: utterance.lang, rate: utterance.rate, voice: utterance.voice?.lang }),
  };
  try {
    assert.equal(speechOutputSupported(), true);
    speak("저장 버튼을 눌러 주세요.");
    stopSpeaking();
    assert.deepEqual(calls, [
      "cancel", // a previous reading stops before the new one starts
      { speak: "저장 버튼을 눌러 주세요.", lang: "ko-KR", rate: 0.92, voice: "ko-KR" },
      "cancel",
    ]);
  } finally {
    delete globalThis.speechSynthesis;
    delete globalThis.SpeechSynthesisUtterance;
  }
});

test("speak still reads when the voice list is missing", () => {
  const calls = [];
  globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  globalThis.speechSynthesis = { cancel() {}, speak: (utterance) => calls.push(utterance.text) };
  try {
    speak("안녕하세요");
    assert.deepEqual(calls, ["안녕하세요"]);
  } finally {
    delete globalThis.speechSynthesis;
    delete globalThis.SpeechSynthesisUtterance;
  }
});

test("speech output stays usable when speechSynthesis is missing", () => {
  delete globalThis.speechSynthesis;
  delete globalThis.SpeechSynthesisUtterance;
  assert.equal(speechOutputSupported(), false);
  speak("안녕하세요"); // none of these may throw
  speak("");
  stopSpeaking();
});

// Minimal DOM stand-ins: just enough shape for attachVoiceButton and its queries.
class FakeElement {
  constructor(tag = "button") {
    this.tagName = tag;
    this.hidden = false;
    this.value = "";
    this.children = [];
    this.parentElement = null;
    this.classes = new Set();
    this.attributes = {};
    this.listeners = new Map();
    this.events = [];
  }
  get classList() {
    const classes = this.classes;
    return {
      add(...names) { for (const name of names) classes.add(name); },
      remove(...names) { for (const name of names) classes.delete(name); },
      toggle(name, force) {
        if (force === undefined) {
          if (classes.has(name)) classes.delete(name);
          else classes.add(name);
        } else if (force) classes.add(name);
        else classes.delete(name);
      },
      contains: (name) => classes.has(name),
    };
  }
  setAttribute(name, value) { this.attributes[name] = value; }
  getAttribute(name) { return this.attributes[name] ?? null; }
  removeAttribute(name) { delete this.attributes[name]; }
  addEventListener(type, handler) {
    const all = this.listeners.get(type) ?? [];
    all.push(handler);
    this.listeners.set(type, all);
  }
  removeEventListener(type, handler) {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((item) => item !== handler));
  }
  dispatchEvent(event) {
    this.events.push(event);
    for (const handler of this.listeners.get(event.type) ?? []) handler(event);
    return true;
  }
  append(child) { child.parentElement = this; this.children.push(child); }
  querySelector(selector) {
    const wanted = selector.replace(".", "");
    const find = (node) => {
      for (const child of node.children) {
        if (child.classes.has(wanted)) return child;
        const found = find(child);
        if (found) return found;
      }
      return null;
    };
    return find(this);
  }
  click() { this.dispatchEvent(new Event("click", { bubbles: true })); }
}

test("while listening the mic button is the stop button, and it is the mic again afterwards", () => {
  const { timers, options } = withTimers();
  const button = new FakeElement();
  button.setAttribute("aria-label", "말로 쓰기");
  const hint = new FakeElement("p");
  hint.classes.add("voice-hint");
  const row = new FakeElement("div");
  row.append(button);
  row.append(hint);
  const input = createVoiceInput(options);
  const controller = attachVoiceButton(button, { field: new FakeElement("textarea"), voiceInput: input });
  button.click();
  lastRecognition().emitStart();
  assert.equal(button.getAttribute("aria-label"), STOP_LABEL);
  assert.ok(button.classes.has("is-listening"));
  button.click(); // stop
  assert.equal(button.getAttribute("aria-label"), "말로 쓰기");
  assert.ok(!button.classes.has("is-listening"));
  button.click();
  lastRecognition().emitStart();
  assert.equal(button.getAttribute("aria-label"), STOP_LABEL);
  controller.detach();
  assert.equal(button.getAttribute("aria-label"), "말로 쓰기");
});

test("the voice button fills the field while keeping what the user already typed", () => {
  const { timers, options } = withTimers();
  const button = new FakeElement();
  const hint = new FakeElement("p");
  hint.classes.add("voice-hint");
  const row = new FakeElement("div");
  row.append(button);
  row.append(hint);
  const field = new FakeElement("textarea");
  field.value = "이미 적은 글";
  const states = [];
  const input = createVoiceInput(options);
  const controller = attachVoiceButton(button, { field, voiceInput: input, onState: (state) => states.push(state) });
  assert.equal(button.hidden, false);
  button.click();
  const recognition = lastRecognition();
  recognition.emitStart();
  assert.ok(button.classes.has("is-listening"));
  assert.equal(button.attributes["aria-pressed"], "true");
  assert.equal(hint.textContent, LISTENING_HINT);
  recognition.emitResult([["로그인이 안 돼요", false]]);
  assert.equal(field.value, "이미 적은 글 로그인이 안 돼요");
  assert.equal(field.events.at(-1).type, "input");
  assert.equal(field.events.at(-1).bubbles, true);
  button.click(); // the second click ends dictation
  assert.equal(input.active, false);
  assert.ok(!button.classes.has("is-listening"));
  assert.equal(button.attributes["aria-pressed"], "false");
  assert.equal(hint.textContent, "");
  recognition.emitEnd();
  assert.equal(recognition.startCalls, 1); // stopping through the button must not restart
  assert.deepEqual(states, ["listening", "idle"]);
  controller.detach();
});

test("denied microphones surface the Korean hint next to the button", () => {
  const { timers, options } = withTimers();
  const button = new FakeElement();
  const hint = new FakeElement("p");
  hint.classes.add("voice-hint");
  const row = new FakeElement("div");
  row.append(button);
  const section = new FakeElement("section");
  section.append(row);
  section.append(hint); // one wrapper level up from the button
  const field = new FakeElement("textarea");
  const input = createVoiceInput(options);
  attachVoiceButton(button, { field, voiceInput: input });
  button.click();
  const recognition = lastRecognition();
  recognition.emitError("not-allowed");
  assert.ok(button.classes.has("is-denied"));
  assert.equal(hint.textContent, micDeniedMessage);
  recognition.emitEnd();
  assert.equal(recognition.startCalls, 1); // no restart after denial
  input.stop();
});

test("a browser without speech recognition hides the button instead", () => {
  const button = new FakeElement();
  const field = new FakeElement("textarea");
  const controller = attachVoiceButton(button, { field }); // Node has no Web Speech API
  assert.equal(button.hidden, true);
  button.click();
  assert.equal(field.value, "");
  assert.deepEqual(field.events, []);
  controller.detach();
});

test("detach() stops dictation and removes the click listener", () => {
  const { timers, options } = withTimers();
  const button = new FakeElement();
  const field = new FakeElement("textarea");
  const input = createVoiceInput(options);
  const controller = attachVoiceButton(button, { field, voiceInput: input });
  button.click();
  const recognition = lastRecognition();
  recognition.emitStart();
  controller.detach();
  assert.equal(input.active, false);
  button.click();
  assert.equal(recognition.startCalls, 1); // the listener is gone
  assert.equal(field.value, "");
});

// --- One-time microphone permission ------------------------------------------------------------
// Chrome never shows its microphone prompt in the side panel, so a button wired to a
// permission helper offers the permission tab instead of a start that fails at once.

const tick = () => new Promise((resolve) => setImmediate(resolve));

// A helper in whatever state Chrome is in; grant() plays the permission tab's answer.
function fakeMicPermission(state = "prompt") {
  const subscribers = new Set();
  const opened = [];
  return {
    state: async () => state,
    opened,
    open: async () => { opened.push(OPEN_MIC); },
    subscribe(listener) { subscribers.add(listener); return () => subscribers.delete(listener); },
    grant(result) { for (const listener of [...subscribers]) listener(result); },
  };
}

// The real button needs a document; the fakes only know append().
const mountAllowBeside = (hint, onClick) => {
  const allow = new FakeElement();
  allow.hidden = true;
  hint.parentElement.append(allow);
  allow.addEventListener("click", onClick);
  return allow;
};

function micButton(micPermission, options, extra = {}) {
  const button = new FakeElement();
  const hint = new FakeElement("p");
  hint.classes.add("voice-hint");
  hint.textContent = "마이크를 누르면 말로 쓸 수 있어요";
  const row = new FakeElement("div");
  row.append(button); // the fake takes one child per call
  row.append(hint);
  const field = new FakeElement("textarea");
  const input = createVoiceInput(options);
  const controller = attachVoiceButton(button, { field, voiceInput: input, micPermission, mountAllowButton: mountAllowBeside, ...extra });
  return { button, hint, row, field, controller };
}

test("while listening the level meter runs, and it stops with the session", () => {
  const { timers, options } = withTimers();
  const calls = [];
  const element = new FakeElement("div");
  element.hidden = true;
  const { button, controller } = micButton(null, options, {
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    mountMeter: () => ({ element, meter: { start: () => calls.push("start"), stop: () => calls.push("stop") } }),
  });
  button.click();
  const recognition = lastRecognition();
  assert.equal(element.hidden, true); // nothing shows before Chrome listens
  recognition.emitStart();
  assert.equal(element.hidden, false);
  assert.deepEqual(calls, ["start"]);
  button.click(); // the same press ends dictation
  assert.equal(element.hidden, true);
  assert.deepEqual(calls, ["start", "stop"]);
  controller.detach();
});

test("a microphone that hears nothing for six seconds says so, and the first word clears it", () => {
  const { timers, options } = withTimers();
  const { button, hint, controller } = micButton(null, options, { setTimer: timers.setTimer, clearTimer: timers.clearTimer });
  button.click();
  const recognition = lastRecognition();
  recognition.emitStart();
  assert.equal(hint.textContent, LISTENING_HINT);
  timers.advance(5999);
  assert.equal(hint.textContent, LISTENING_HINT);
  timers.advance(1);
  assert.equal(hint.textContent, NO_SOUND_HINT);
  recognition.emitResult([["안녕하세요", false]]);
  assert.equal(hint.textContent, LISTENING_HINT);
  // Ending the session retires the reminder: it must never fire into the idle hint.
  button.click();
  timers.advance(60000);
  assert.equal(hint.textContent, "마이크를 누르면 말로 쓸 수 있어요");
  controller.detach();
});

test("a microphone Chrome has not granted yet offers the allow button instead of a failed start", async () => {
  const { timers, options } = withTimers();
  const micPermission = fakeMicPermission("prompt");
  const { button, hint, row, controller } = micButton(micPermission, options);
  const before = FakeRecognition.instances.length;
  button.click();
  await tick();
  assert.equal(FakeRecognition.instances.length, before); // nothing was started
  const allow = row.children.at(-1);
  assert.notEqual(allow, hint);
  assert.equal(allow.hidden, false);
  assert.equal(hint.textContent, ALLOW_HINT);
  assert.deepEqual(micPermission.opened, []);
  // The allow button opens the permission tab; its grant starts what the mic click asked for.
  allow.click();
  assert.deepEqual(micPermission.opened, [OPEN_MIC]);
  assert.equal(hint.textContent, OPENING_HINT);
  micPermission.grant("granted");
  assert.equal(allow.hidden, true);
  assert.equal(lastRecognition().startCalls, 1);
  assert.equal(hint.textContent, "마이크 켜는 중…"); // until Chrome reports that it listens
  lastRecognition().emitStart();
  assert.equal(hint.textContent, LISTENING_HINT);
  controller.detach();
});

test("a refusal in the permission tab keeps the allow button and starts nothing", async () => {
  const { timers, options } = withTimers();
  const micPermission = fakeMicPermission("prompt");
  const { button, hint, row, controller } = micButton(micPermission, options);
  const before = FakeRecognition.instances.length;
  button.click();
  await tick();
  const allow = row.children.at(-1);
  allow.click();
  micPermission.grant("denied");
  assert.equal(allow.hidden, false);
  assert.equal(hint.textContent, ALLOW_HINT);
  assert.equal(FakeRecognition.instances.length, before);
  controller.detach();
});

test("a granted microphone starts dictation at once with no allow button", async () => {
  const { timers, options } = withTimers();
  const micPermission = fakeMicPermission("granted");
  const { button, hint, row, controller } = micButton(micPermission, options);
  button.click();
  await tick();
  assert.equal(lastRecognition().startCalls, 1);
  assert.equal(row.children.length, 2); // button and hint only
  controller.detach();
  assert.equal(hint.textContent, "마이크를 누르면 말로 쓸 수 있어요");
});

test("when Chrome cannot tell, a denial still brings up the allow button", async () => {
  const { timers, options } = withTimers();
  const micPermission = fakeMicPermission(""); // permissions.query unavailable
  const { button, hint, row, controller } = micButton(micPermission, options);
  button.click();
  await tick();
  const recognition = lastRecognition();
  recognition.emitError("not-allowed");
  assert.equal(hint.textContent, ALLOW_HINT);
  const allow = row.children.at(-1);
  assert.equal(allow.hidden, false);
  assert.ok(button.classes.has("is-denied"));
  // The grant then picks up where the user left off, and the button loses its grey state.
  micPermission.grant("granted");
  assert.equal(allow.hidden, true);
  assert.ok(!button.classes.has("is-denied"));
  assert.equal(lastRecognition().startCalls, 1);
  assert.notEqual(lastRecognition(), recognition);
  controller.detach();
});

test("the grant only starts the field that asked for it, and only once", async () => {
  const { timers, options } = withTimers();
  const micPermission = fakeMicPermission("prompt");
  const mine = micButton(micPermission, options);
  const other = micButton(micPermission, options);
  const before = FakeRecognition.instances.length;
  other.button.click(); // the user pressed this field's mic and got the allow flow
  await tick();
  micPermission.grant("granted");
  assert.equal(FakeRecognition.instances.length, before + 1); // only the asking field listens
  assert.equal(mine.hint.textContent, "마이크를 누르면 말로 쓸 수 있어요");
  lastRecognition().emitStart();
  other.button.click(); // the user stops dictation
  assert.equal(other.button.attributes["aria-pressed"], "false");
  // A later grant (another field ran the flow again) must not restart a finished session.
  micPermission.grant("granted");
  assert.equal(FakeRecognition.instances.length, before + 1);
  mine.controller.detach();
  other.controller.detach();
});
