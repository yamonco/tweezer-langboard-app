import assert from "node:assert/strict";
import { test } from "node:test";
import { createVoiceMeter } from "./voice-meter.js";

const BARS = 28;

// A canvas that only records what was drawn, plus a frame queue the test pumps by hand.
function fakeRig({ width = 280, height = 36 } = {}) {
  const calls = { heights: [], fillStyle: undefined };
  const ctx = {
    clearRect() {},
    fillRect(x, y, w, h) { calls.heights.push(h); },
    set fillStyle(value) { calls.fillStyle = value; },
  };
  const frames = [];
  return {
    canvas: {
      width: 0,
      height: 0,
      getBoundingClientRect: () => ({ width, height }),
      getContext: () => ctx,
    },
    calls,
    requestFrame(fn) { frames.push(fn); return frames.length; },
    cancelFrame(id) { frames[id - 1] = null; },
    runFrame() {
      const index = frames.findIndex((item) => typeof item === "function");
      if (index < 0) return;
      const next = frames[index];
      frames[index] = null; // a frame runs once
      next();
    },
    pending: () => frames.filter((item) => typeof item === "function").length,
  };
}

// Web Audio fakes: the analyser answers every sample with one fixed value.
// 128 is silence; anything else is "loud" as far as the meter can tell.
function fakeAudio({ loudness = 128, tracks = 1 } = {}) {
  const stopped = [];
  const closed = [];
  const stream = { getTracks: () => Array.from({ length: tracks }, (_, index) => ({ stop: () => stopped.push(index) })) };
  const analyser = { fftSize: 0, getByteTimeDomainData: (data) => data.fill(loudness) };
  const context = {
    createAnalyser: () => analyser,
    createMediaStreamSource: () => ({ connect() {} }),
    close: () => { closed.push(true); return Promise.resolve(); },
  };
  class AudioContextClass {
    constructor() { return context; }
  }
  return {
    mediaDevices: { getUserMedia: async () => stream },
    AudioContextClass,
    analyser,
    stopped,
    closed,
  };
}

const tallest = (rig) => Math.max(...rig.calls.heights.slice(-BARS));

test("with a microphone the bars follow the real sound and the mic is released on stop", async () => {
  const rig = fakeRig();
  const audio = fakeAudio({ loudness: 230 });
  const meter = createVoiceMeter({ canvas: rig.canvas, ...audio, requestFrame: rig.requestFrame, cancelFrame: rig.cancelFrame });
  assert.equal(await meter.start(), "live");
  assert.equal(meter.mode, "live");
  assert.equal(audio.analyser.fftSize, 512);
  rig.runFrame();
  assert.equal(rig.calls.heights.length, BARS);
  assert.ok(tallest(rig) > 15, `loud speech should show tall bars, got ${tallest(rig)}`);
  assert.equal(rig.canvas.width, 280);
  assert.equal(rig.canvas.height, 36);
  meter.stop();
  assert.deepEqual(audio.stopped, [0]);
  assert.deepEqual(audio.closed, [true]);
  assert.equal(meter.mode, "off");
  assert.equal(rig.pending(), 0);
});

test("silence leaves only the thin baseline bars", async () => {
  const rig = fakeRig();
  const audio = fakeAudio({ loudness: 128 });
  const meter = createVoiceMeter({ canvas: rig.canvas, ...audio, requestFrame: rig.requestFrame, cancelFrame: rig.cancelFrame });
  await meter.start();
  rig.runFrame();
  rig.runFrame();
  assert.ok(tallest(rig) < 4, `silence should show thin bars, got ${tallest(rig)}`);
  meter.stop();
});

test("without a microphone the bars keep moving instead of standing still", async () => {
  const rig = fakeRig();
  const audio = fakeAudio();
  audio.mediaDevices = { getUserMedia: async () => { throw Object.assign(new Error("no prompt here"), { name: "NotAllowedError" }); } };
  const meter = createVoiceMeter({ canvas: rig.canvas, ...audio, requestFrame: rig.requestFrame, cancelFrame: rig.cancelFrame, random: () => 0.9 });
  assert.equal(await meter.start(), "simulated");
  assert.equal(rig.pending(), 1); // moving from the first moment, before the mic answered
  rig.runFrame();
  rig.runFrame();
  assert.equal(rig.calls.heights.length, 2 * BARS); // one painted frame per pump
  assert.ok(tallest(rig) > 8);
  assert.deepEqual(audio.stopped, []); // nothing was ever opened
  meter.stop();
  assert.equal(rig.pending(), 0);
});

test("reduced motion gets a steady line and no further frames", async () => {
  const rig = fakeRig();
  const meter = createVoiceMeter({
    canvas: rig.canvas,
    mediaDevices: undefined,
    requestFrame: rig.requestFrame,
    cancelFrame: rig.cancelFrame,
    reducedMotion: () => true,
  });
  assert.equal(await meter.start(), "simulated");
  rig.runFrame();
  assert.equal(rig.pending(), 0);
  assert.equal(rig.calls.heights.length, BARS);
  meter.stop();
});

test("stopping while the microphone is still opening closes it the moment it answers", async () => {
  const rig = fakeRig();
  let answer;
  const stopped = [];
  const stream = { getTracks: () => [{ stop: () => stopped.push("mic") }] };
  const meter = createVoiceMeter({
    canvas: rig.canvas,
    mediaDevices: { getUserMedia: () => new Promise((resolve) => { answer = resolve; }) },
    AudioContextClass: fakeAudio().AudioContextClass,
    requestFrame: rig.requestFrame,
    cancelFrame: rig.cancelFrame,
  });
  const starting = meter.start();
  meter.stop();
  answer(stream);
  await starting; // by now the mic answered and the meter let go of it
  assert.deepEqual(stopped, ["mic"]);
  assert.equal(meter.mode, "off");
});

test("a browser without Web Audio still animates, and start is harmless when already running", async () => {
  const rig = fakeRig();
  const meter = createVoiceMeter({ canvas: rig.canvas, mediaDevices: {}, AudioContextClass: undefined, requestFrame: rig.requestFrame, cancelFrame: rig.cancelFrame });
  assert.equal(await meter.start(), "simulated");
  assert.equal(await meter.start(), "simulated"); // no second loop
  assert.equal(rig.pending(), 1);
  meter.stop();
  meter.stop(); // idempotent
  assert.equal(rig.pending(), 0);
});
