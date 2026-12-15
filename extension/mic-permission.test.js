import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ALLOW_HINT,
  MIC_PAGE,
  MIC_PAGE_TEXT,
  MIC_RESULT,
  OPEN_MIC,
  createMicPermission,
  micFailureReason,
  micUsable,
  microphoneState,
  requestMicrophone,
} from "./mic-permission.js";
import { startMicPage } from "./mic.js";
import { createTabVoiceRelay, createVoiceCoordinator } from "./panel-voice.js";
import { micDeniedMessage } from "./speech.js";

const tick = () => new Promise((resolve) => setImmediate(resolve));

test("the permission state is read from Chrome, and unknown browsers answer an empty string", async () => {
  const answering = (state) => ({ query: async () => ({ state }) });
  assert.equal(await microphoneState({ permissions: answering("granted") }), "granted");
  assert.equal(await microphoneState({ permissions: answering("denied") }), "denied");
  assert.equal(await microphoneState({ permissions: answering("prompt") }), "prompt");
  assert.equal(await microphoneState({ permissions: answering("something-new") }), "");
  assert.equal(await microphoneState({ permissions: { query: async () => { throw new Error("no such name"); } } }), "");
  assert.equal(await microphoneState({ permissions: undefined }), "");
  // Only a decided "granted" (or not knowing) is worth a start; "prompt" and "denied" are not.
  assert.equal(micUsable("granted"), true);
  assert.equal(micUsable(""), true);
  assert.equal(micUsable("prompt"), false);
  assert.equal(micUsable("denied"), false);
});

test("microphone failures are sorted into missing, denied and other", () => {
  assert.equal(micFailureReason({ name: "NotFoundError" }), "missing");
  assert.equal(micFailureReason({ name: "DevicesNotFoundError" }), "missing");
  assert.equal(micFailureReason({ name: "NotAllowedError" }), "denied");
  assert.equal(micFailureReason({ name: "SecurityError" }), "denied");
  assert.equal(micFailureReason({ name: "NotReadableError" }), "error");
  assert.equal(micFailureReason(undefined), "error");
});

test("requesting the microphone stops every track at once: the prompt is the point, not the audio", async () => {
  const stopped = [];
  const tracks = [{ stop: () => stopped.push("a") }, { stop: () => stopped.push("b") }];
  const stream = { getTracks: () => tracks };
  const asked = [];
  const mediaDevices = { getUserMedia: async (constraints) => { asked.push(constraints); return stream; } };
  assert.deepEqual(await requestMicrophone({ mediaDevices }), { ok: true });
  assert.deepEqual(asked, [{ audio: true }]);
  assert.deepEqual(stopped, ["a", "b"]);
  const failing = (name) => ({ getUserMedia: async () => { throw Object.assign(new Error(name), { name }); } });
  assert.deepEqual(await requestMicrophone({ mediaDevices: failing("NotAllowedError") }), { ok: false, reason: "denied" });
  assert.deepEqual(await requestMicrophone({ mediaDevices: failing("NotFoundError") }), { ok: false, reason: "missing" });
  assert.deepEqual(await requestMicrophone({ mediaDevices: undefined }), { ok: false, reason: "error" });
});

test("one permission helper serves every button and relays the permission tab's answer", async () => {
  const sent = [];
  const registered = [];
  const runtime = {
    sendMessage: async (message) => { sent.push(message); },
    onMessage: { addListener: (listener) => { registered.push(listener); } },
  };
  const permission = createMicPermission({ runtime, state: async () => "prompt" });
  const seen = [];
  const first = permission.subscribe((state) => seen.push(["first", state]));
  permission.subscribe(() => { throw new Error("a broken listener"); });
  permission.subscribe((state) => seen.push(["third", state]));
  assert.equal(registered.length, 1); // one runtime listener however many buttons ask
  assert.equal(await permission.state(), "prompt");
  await permission.open();
  assert.deepEqual(sent, [{ type: OPEN_MIC }]);
  registered[0]({ type: "something-else" });
  assert.deepEqual(seen, []);
  registered[0]({ type: MIC_RESULT, state: "granted" });
  assert.deepEqual(seen, [["first", "granted"], ["third", "granted"]]);
  first();
  registered[0]({ type: MIC_RESULT, state: "denied" });
  assert.deepEqual(seen.at(-1), ["third", "denied"]);
});

test("without a service worker to ask, opening the permission tab simply does nothing", async () => {
  const permission = createMicPermission({ runtime: undefined });
  await permission.open(); // must not throw
  assert.equal(await permission.state(), ""); // no navigator.permissions under Node
});

test("the page relay tells a comment box the microphone is not granted instead of failing", async () => {
  const posted = [];
  const relay = createTabVoiceRelay({
    coordinator: createVoiceCoordinator(),
    sendToTab: async (tabId, message) => { posted.push([tabId, message]) },
    micPermission: { state: async () => "prompt" },
  });
  await relay.start(7, "item-1");
  await tick();
  assert.deepEqual(posted, [[7, { type: "voice:state", id: "item-1", state: "denied", message: micDeniedMessage }]]);
  // Once Chrome has granted the microphone the relay starts a real session (which fails
  // under Node for lack of a speech engine, reported as a plain error, never as "denied").
  posted.length = 0;
  const granted = createTabVoiceRelay({
    coordinator: createVoiceCoordinator(),
    sendToTab: async (tabId, message) => { posted.push([tabId, message]) },
    micPermission: { state: async () => "granted" },
  });
  await granted.start(7, "item-1");
  await tick();
  assert.equal(posted.length, 1);
  assert.equal(posted[0][1].state, "error");
});

// --- The permission tab -------------------------------------------------------------------------------

function fakeMicDocument() {
  const make = () => ({
    hidden: false,
    textContent: "",
    listeners: {},
    addEventListener(type, handler) { (this.listeners[type] ??= []).push(handler); },
    click() { for (const handler of this.listeners.click ?? []) handler(); },
    querySelector: () => null,
  });
  const nodes = new Map(["ask-card", "granted-card", "failed-card", "failed-title", "failed-help", "retry", "close-granted", "close-failed"]
    .map((id) => [id, make()]));
  return { nodes, getElementById: (id) => nodes.get(id) };
}

function fakeMicPage(request) {
  const doc = fakeMicDocument();
  const announced = [];
  const timers = [];
  let closed = 0;
  const run = () => startMicPage({
    doc,
    request,
    announce: async (state) => { announced.push(state); },
    closeTab: async () => { closed += 1; },
    setTimer: (fn, ms) => { timers.push({ fn, ms }); },
  });
  const visible = () => [...doc.nodes].filter(([id, node]) => id.endsWith("-card") && !node.hidden).map(([id]) => id);
  return { doc, announced, timers, run, visible, closed: () => closed };
}

test("the permission tab asks once, tells the extension, and closes itself after a grant", async () => {
  const page = fakeMicPage(async () => ({ ok: true }));
  await page.run();
  assert.deepEqual(page.announced, ["granted"]);
  assert.deepEqual(page.visible(), ["granted-card"]);
  assert.equal(page.timers.length, 1);
  page.timers[0].fn(); // the short pause before the tab goes away
  await tick();
  assert.equal(page.closed(), 1);
});

test("a denied microphone shows the address-bar instruction and a retry that asks again", async () => {
  let attempts = 0;
  const page = fakeMicPage(async () => { attempts += 1; return attempts === 1 ? { ok: false, reason: "denied" } : { ok: true }; });
  await page.run();
  assert.deepEqual(page.announced, ["denied"]);
  assert.deepEqual(page.visible(), ["failed-card"]);
  assert.equal(page.doc.nodes.get("failed-title").textContent, MIC_PAGE_TEXT.denied.title);
  assert.match(page.doc.nodes.get("failed-help").textContent, /주소창/);
  page.doc.nodes.get("retry").click();
  await tick();
  assert.equal(attempts, 2);
  assert.deepEqual(page.announced, ["denied", "granted"]);
  assert.deepEqual(page.visible(), ["granted-card"]);
});

test("a missing microphone and unknown failures each get their own plain explanation", async () => {
  const missing = fakeMicPage(async () => ({ ok: false, reason: "missing" }));
  await missing.run();
  assert.deepEqual(missing.announced, ["missing"]);
  assert.equal(missing.doc.nodes.get("failed-title").textContent, MIC_PAGE_TEXT.missing.title);
  const broken = fakeMicPage(async () => ({ ok: false, reason: "not-a-known-reason" }));
  await broken.run();
  assert.deepEqual(broken.announced, ["error"]);
  assert.equal(broken.doc.nodes.get("failed-title").textContent, MIC_PAGE_TEXT.error.title);
});

test("the close buttons shut the tab, and an unreachable extension never blocks the page", async () => {
  const doc = fakeMicDocument();
  let closed = 0;
  await startMicPage({
    doc,
    request: async () => ({ ok: false, reason: "denied" }),
    announce: async () => { throw new Error("service worker gone"); },
    closeTab: async () => { closed += 1; },
  });
  assert.deepEqual([...doc.nodes].filter(([id, node]) => id.endsWith("-card") && !node.hidden).map(([id]) => id), ["failed-card"]);
  doc.nodes.get("close-failed").click();
  await tick();
  assert.equal(closed, 1);
});

test("the page the service worker opens is the mic page", () => {
  assert.equal(MIC_PAGE, "mic.html");
  assert.equal(ALLOW_HINT, micDeniedMessage);
});
