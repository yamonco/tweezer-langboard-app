import assert from "node:assert/strict";
import { test } from "node:test";
import { makeStoryboard, pickRecordingMime, RECORD_LIMITS, recordingPlan, recordingToDataUrl, startRecording } from "./recorder.js";

// --- Fakes ------------------------------------------------------------------------------------
function manualClock() {
  let clock = 0;
  let seq = 0;
  const pending = new Map();
  const now = () => clock;
  const setTimer = (fn, ms) => {
    const id = ++seq;
    pending.set(id, { fn, at: clock + Math.max(0, ms) });
    return id;
  };
  const clearTimer = (id) => pending.delete(id);
  const advance = async (ms) => {
    const until = clock + ms;
    for (;;) {
      const due = [...pending.entries()].filter(([, entry]) => entry.at <= until).sort((a, b) => a[1].at - b[1].at);
      if (!due.length) break;
      for (const [id, entry] of due) {
        pending.delete(id);
        clock = Math.max(clock, entry.at);
        await entry.fn();
      }
    }
    clock = until;
  };
  return { now, setTimer, clearTimer, advance, pendingCount: () => pending.size };
}

function fakeStream(tracks = 1) {
  const list = Array.from({ length: tracks }, () => ({
    stopped: false,
    stop() {
      this.stopped = true;
    },
  }));
  return { tracks: list, getTracks: () => list };
}

function makeFakeVideo({ videoWidth = 0, videoHeight = 0, duration = 0, failLoad = false, failAt = [] } = {}) {
  const listeners = new Map();
  const el = {
    tagName: "video",
    muted: false,
    playsInline: false,
    videoWidth,
    videoHeight,
    duration,
    play: () => Promise.resolve(),
    pause: () => {},
    addEventListener(type, fn) {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type) ?? [];
      const at = list.indexOf(fn);
      if (at >= 0) list.splice(at, 1);
    },
    fire(type) {
      for (const fn of [...(listeners.get(type) ?? [])]) fn({ type });
    },
  };
  let src = "";
  Object.defineProperty(el, "src", {
    set(value) {
      src = value;
      if (value) queueMicrotask(() => el.fire(failLoad ? "error" : "loadedmetadata"));
    },
    get() {
      return src;
    },
  });
  let srcObject = null;
  Object.defineProperty(el, "srcObject", {
    set(value) {
      srcObject = value;
      if (value) queueMicrotask(() => el.fire(failLoad ? "error" : "loadedmetadata"));
    },
    get() {
      return srcObject;
    },
  });
  let currentTime = 0;
  Object.defineProperty(el, "currentTime", {
    set(value) {
      currentTime = value;
      queueMicrotask(() => el.fire(failAt.includes(value) ? "error" : "seeked"));
    },
    get() {
      return currentTime;
    },
  });
  return el;
}

function makeFakeCanvas() {
  const calls = [];
  const ctx = {
    fillStyle: "",
    font: "",
    textBaseline: "",
    drawImage: (...args) => calls.push(["drawImage", ...args]),
    fillRect: (...args) => calls.push(["fillRect", ...args]),
    fillText: (text, ...args) => calls.push(["fillText", text, ...args]),
    measureText: (text) => ({ width: text.length * 10 }),
    beginPath: () => calls.push(["beginPath"]),
    roundRect: (...args) => calls.push(["roundRect", ...args]),
    fill: () => calls.push(["fill"]),
  };
  const canvas = {
    tagName: "canvas",
    width: 0,
    height: 0,
    ctx,
    calls,
    getContext: () => ctx,
    captureStream: (fps) => {
      canvas.capturedFps = fps;
      return { fake: "canvas-stream" };
    },
    toDataURL: (type, quality) => {
      canvas.dataUrlType = type;
      canvas.dataUrlQuality = quality;
      return `data:${type};base64,ZmFrZQ==`;
    },
  };
  return canvas;
}

function fakeElementFactory(videoOptions = {}) {
  const created = [];
  const createElement = (tag) => {
    const el = tag === "video" ? makeFakeVideo(videoOptions) : makeFakeCanvas();
    created.push(el);
    return el;
  };
  createElement.created = created;
  return createElement;
}

class FakeMediaRecorder {
  static isTypeSupported(mime) {
    return typeof mime === "string" && mime.startsWith("video/webm");
  }

  constructor(stream, options = {}) {
    this.stream = stream;
    this.options = options;
    this.mimeType = options.mimeType ?? "video/webm";
    this.state = "inactive";
    this.startedWith = null;
    FakeMediaRecorder.instances.push(this);
  }

  start(timeslice) {
    this.state = "recording";
    this.startedWith = timeslice;
  }

  stop() {
    if (this.state === "inactive") return;
    this.state = "inactive";
    this.onstop?.({ type: "stop" });
  }

  emit(data) {
    this.ondataavailable?.({ data });
  }

  fail(error) {
    this.onerror?.({ error });
  }
}
FakeMediaRecorder.instances = [];

function lastRecorder() {
  return FakeMediaRecorder.instances.at(-1);
}

// --- Mime -------------------------------------------------------------------------------------
test("picks the first supported mime and falls back to letting the browser choose", () => {
  const only = (wanted) => (mime) => mime === wanted;
  assert.equal(pickRecordingMime(only("video/webm;codecs=vp9")), "video/webm;codecs=vp9");
  assert.equal(pickRecordingMime(only("video/webm;codecs=vp8")), "video/webm;codecs=vp8");
  assert.equal(pickRecordingMime(only("video/webm")), "video/webm");
  assert.equal(pickRecordingMime(only("video/mp4")), "video/mp4");
  assert.equal(pickRecordingMime(() => false), "");
  assert.equal(pickRecordingMime((mime) => mime.startsWith("video/")), "video/webm;codecs=vp9");
  // Plain Node has no MediaRecorder global, so the default probe supports nothing.
  assert.equal(pickRecordingMime(), "");
});

// --- Plan -------------------------------------------------------------------------------------
test("downscales wide sources to fit the bounds and drops wide outputs to 5 fps", () => {
  const plan = recordingPlan({ width: 2560, height: 1600 });
  assert.deepEqual(
    { width: plan.width, height: plan.height, fps: plan.fps, videoBitsPerSecond: plan.videoBitsPerSecond },
    { width: 1280, height: 800, fps: 5, videoBitsPerSecond: 475000 },
  );
  assert.equal(plan.expectedBytes, 3562500);
  assert.ok(plan.expectedBytes <= RECORD_LIMITS.maxBytes);
});

test("never upscales and always lands on even dimensions", () => {
  const small = recordingPlan({ width: 640, height: 400, fps: 8 });
  assert.deepEqual({ width: small.width, height: small.height, fps: small.fps }, { width: 640, height: 400, fps: 8 });
  const odd = recordingPlan({ width: 1919, height: 1003, fps: 30 });
  assert.equal(odd.width % 2, 0);
  assert.equal(odd.height % 2, 0);
  assert.ok(odd.width <= RECORD_LIMITS.maxWidth);
  assert.ok(odd.height <= RECORD_LIMITS.maxHeight);
  const narrow = recordingPlan({ width: 1278, height: 500, fps: 30 });
  assert.equal(narrow.fps, 12); // narrow output caps at 12 fps even from a 30 fps input
  const lowFps = recordingPlan({ width: 2560, height: 1600, fps: 4 });
  assert.equal(lowFps.fps, 4); // "lowered to 5" never raises a smaller fps
});

test("an unknown or zero source size falls back to the maxWidth square, then fits", () => {
  for (const empty of [recordingPlan(), recordingPlan({ width: 0, height: 0 })]) {
    assert.deepEqual({ width: empty.width, height: empty.height }, { width: 800, height: 800 });
  }
});

test("a tiny byte budget clamps to the minimum bitrate even though the estimate overshoots", () => {
  // When the per-duration budget sits below minBitsPerSecond, the minimum wins
  // and expectedBytes legitimately exceeds maxBytes; the max_bytes auto-stop
  // remains the real size guard.
  const plan = recordingPlan({ width: 640, height: 400, maxBytes: 10_000, durationSeconds: 60 });
  assert.equal(plan.videoBitsPerSecond, RECORD_LIMITS.minBitsPerSecond);
  assert.equal(plan.expectedBytes, 900_000);
  assert.ok(plan.expectedBytes > 10_000);
});

// --- startRecording ---------------------------------------------------------------------------
test("rejects with code not_supported when the recorder or stream is missing", async () => {
  await assert.rejects(
    startRecording({ stream: fakeStream(), MediaRecorderClass: undefined }),
    (error) => error.code === "not_supported",
  );
  await assert.rejects(
    startRecording({ MediaRecorderClass: FakeMediaRecorder, createElement: fakeElementFactory() }),
    (error) => error.code === "not_supported",
  );
});

test("a recorder constructor or preview failure leaves no tracks running", async () => {
  class ExplodingRecorder {
    constructor() {
      throw new Error("encoder unavailable");
    }
  }
  const clock = manualClock();
  const stream = fakeStream(2);
  await assert.rejects(
    startRecording({
      stream,
      MediaRecorderClass: ExplodingRecorder,
      createElement: fakeElementFactory({ videoWidth: 1600, videoHeight: 900 }),
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    }),
    /encoder unavailable/,
  );
  assert.ok(stream.tracks.every((track) => track.stopped));
  assert.equal(clock.pendingCount(), 0);

  const failingStream = fakeStream(1);
  await assert.rejects(
    startRecording({
      stream: failingStream,
      MediaRecorderClass: FakeMediaRecorder,
      createElement: fakeElementFactory({ failLoad: true }),
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    }),
    /화면 미리보기/,
  );
  assert.ok(failingStream.tracks.every((track) => track.stopped));
  assert.equal(clock.pendingCount(), 0);
});

test("stop() resolves with the accumulated blob, chosen mime and plan size", async () => {
  const clock = manualClock();
  const stream = fakeStream(1);
  const createElement = fakeElementFactory({ videoWidth: 1600, videoHeight: 900 });
  const progress = [];
  // pickRecordingMime() probes globalThis.MediaRecorder, so publish the fake for
  // the setup window to exercise real mime selection.
  const previous = globalThis.MediaRecorder;
  globalThis.MediaRecorder = FakeMediaRecorder;
  let controller;
  try {
    controller = await startRecording({
      stream,
      createElement,
      onProgress: (entry) => progress.push(entry),
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });
  } finally {
    if (previous === undefined) delete globalThis.MediaRecorder;
    else globalThis.MediaRecorder = previous;
  }

  const recorder = lastRecorder();
  assert.equal(recorder.options.mimeType, "video/webm;codecs=vp9");
  assert.equal(recorder.options.videoBitsPerSecond, 475000);
  assert.equal(recorder.startedWith, 1000);
  const video = createElement.created[0];
  const canvas = createElement.created[1];
  assert.equal(video.muted, true);
  assert.equal(video.playsInline, true);
  assert.equal(video.srcObject, stream);
  assert.deepEqual([canvas.width, canvas.height, canvas.capturedFps], [1280, 720, 5]);
  assert.equal(controller.state, "recording");

  recorder.emit(new Blob([new Uint8Array(300)]));
  recorder.emit(new Blob([new Uint8Array(500)]));
  assert.deepEqual(progress.map((entry) => entry.bytes), [300, 800]); // bytes are cumulative
  assert.equal(progress[0].maxBytes, RECORD_LIMITS.maxBytes);
  assert.ok(progress.every((entry) => Number.isFinite(entry.elapsedMs)));

  await clock.advance(400);
  assert.equal(controller.elapsedMs, 400);
  const result = await controller.stop();
  assert.equal(result, await controller.stop()); // stop() is idempotent
  assert.equal(result.blob.size, 800);
  assert.equal(result.blob.type, "video/webm;codecs=vp9");
  assert.equal(result.mime, "video/webm;codecs=vp9");
  assert.deepEqual({ width: result.width, height: result.height }, { width: 1280, height: 720 });
  assert.equal(result.duration_ms, 400);
  assert.equal(result.reason, null);
  assert.equal(result.truncated, false);
  assert.equal(controller.state, "stopped");
  assert.ok(stream.tracks.every((track) => track.stopped));
  assert.equal(clock.pendingCount(), 0);
});

test("auto-stops at the duration limit with the truncated flag set", async () => {
  const clock = manualClock();
  const stream = fakeStream(2);
  const controller = await startRecording({
    stream,
    limits: { ...RECORD_LIMITS, maxSeconds: 1 },
    MediaRecorderClass: FakeMediaRecorder,
    createElement: fakeElementFactory({ videoWidth: 1280, videoHeight: 720 }),
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  await clock.advance(1100);
  const result = await controller.stop();
  assert.equal(result.reason, "max_seconds");
  assert.equal(result.truncated, true);
  assert.equal(result.duration_ms, 1000);
  assert.equal(controller.state, "stopped");
  assert.ok(stream.tracks.every((track) => track.stopped));
  assert.equal(clock.pendingCount(), 0);
});

test("auto-stops once the accumulated bytes reach the limit", async () => {
  const clock = manualClock();
  const stream = fakeStream(1);
  const controller = await startRecording({
    stream,
    limits: { ...RECORD_LIMITS, maxBytes: 1000 },
    MediaRecorderClass: FakeMediaRecorder,
    createElement: fakeElementFactory({ videoWidth: 640, videoHeight: 400 }),
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  const recorder = lastRecorder();
  recorder.emit(new Blob([new Uint8Array(600)]));
  recorder.emit(new Blob([new Uint8Array(500)]));
  const result = await controller.stop();
  assert.equal(result.reason, "max_bytes");
  assert.equal(result.truncated, true);
  assert.equal(result.bytes, 1100);
  assert.equal(result.mime, "video/webm"); // no global MediaRecorder in Node: the fake's mime wins
  assert.ok(stream.tracks.every((track) => track.stopped));
  assert.equal(clock.pendingCount(), 0);
});

test("a recorder error rejects the pending stop and still cleans up", async () => {
  const clock = manualClock();
  const stream = fakeStream(1);
  const controller = await startRecording({
    stream,
    MediaRecorderClass: FakeMediaRecorder,
    createElement: fakeElementFactory({ videoWidth: 800, videoHeight: 600 }),
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  lastRecorder().fail(new Error("encoder died"));
  await assert.rejects(controller.stop(), /encoder died/);
  assert.equal(controller.state, "stopped");
  assert.ok(stream.tracks.every((track) => track.stopped));
  assert.equal(clock.pendingCount(), 0);
});

// --- recordingToDataUrl -----------------------------------------------------------------------
test("converts a multi-chunk blob to a data URL byte-for-byte", async () => {
  const bytes = new Uint8Array(300 * 1024);
  for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
  const blob = new Blob([bytes], { type: "video/webm" });
  const expected = `data:video/webm;base64,${Buffer.from(bytes).toString("base64")}`;
  assert.equal(await recordingToDataUrl(blob), expected);
  assert.equal(await recordingToDataUrl({ type: "video/webm", bytes }), expected);
  assert.equal(await recordingToDataUrl({ type: "video/webm", bytes: () => Promise.resolve(bytes) }), expected);
});

// --- makeStoryboard ---------------------------------------------------------------------------
test("draws six labelled tiles, reports the grid size, and releases the object URL", async () => {
  const revoked = [];
  const createElement = fakeElementFactory({ videoWidth: 1280, videoHeight: 720, duration: 12 });
  const result = await makeStoryboard(new Blob([new Uint8Array(16)]), {
    createElement,
    createObjectUrl: () => "blob:fixture",
    revokeObjectUrl: (url) => revoked.push(url),
  });
  assert.deepEqual(result.times_ms, [0, 2000, 4000, 6000, 8000, 10000]);
  assert.ok(result.data_url.startsWith("data:image/jpeg;base64,"));
  const canvas = createElement.created.find((el) => el.tagName === "canvas");
  assert.equal(canvas.dataUrlType, "image/jpeg");
  assert.equal(canvas.dataUrlQuality, 0.82);
  assert.deepEqual([canvas.width, canvas.height], [1278, 480]); // 3 cols × 426, 2 rows × 240 (426×720/1280)
  const labels = canvas.calls.filter(([op]) => op === "fillText").map(([, text]) => text);
  assert.deepEqual(labels, ["0:00", "0:02", "0:04", "0:06", "0:08", "0:10"]);
  assert.equal(canvas.calls.filter(([op]) => op === "drawImage").length, 6);
  assert.deepEqual(revoked, ["blob:fixture"]);
});

test("very short recordings sample midpoints instead of a frame at zero", async () => {
  const createElement = fakeElementFactory({ videoWidth: 640, videoHeight: 360, duration: 0.4 });
  const result = await makeStoryboard(new Blob([new Uint8Array(8)]), {
    createElement,
    createObjectUrl: () => "blob:short",
    revokeObjectUrl: () => {},
  });
  assert.equal(result.times_ms.length, 6);
  assert.ok(result.times_ms[0] > 0);
  assert.ok(result.times_ms.every((ms, index) => index === 0 || ms > result.times_ms[index - 1]));
});

test("failed seeks are skipped and only decoded frames are reported", async () => {
  const revoked = [];
  const createElement = fakeElementFactory({ videoWidth: 1280, videoHeight: 720, duration: 12, failAt: [2] });
  const result = await makeStoryboard(new Blob([new Uint8Array(16)]), {
    createElement,
    createObjectUrl: () => "blob:partial",
    revokeObjectUrl: (url) => revoked.push(url),
  });
  assert.deepEqual(result.times_ms, [0, 4000, 6000, 8000, 10000]);
  const canvas = createElement.created.find((el) => el.tagName === "canvas");
  assert.equal(canvas.calls.filter(([op]) => op === "drawImage").length, 5);
  assert.deepEqual(revoked, ["blob:partial"]);
});

test("throws storyboard_failed when nothing decodes or the source cannot load", async () => {
  const revoked = [];
  const createElement = fakeElementFactory({ videoWidth: 1280, videoHeight: 720, duration: 12, failAt: [0, 2, 4, 6, 8, 10] });
  await assert.rejects(
    makeStoryboard(new Blob([new Uint8Array(16)]), {
      createElement,
      createObjectUrl: () => "blob:dead",
      revokeObjectUrl: (url) => revoked.push(url),
    }),
    (error) => error.message === "storyboard_failed",
  );
  assert.deepEqual(revoked, ["blob:dead"]);

  const unloaded = fakeElementFactory({ failLoad: true });
  await assert.rejects(
    makeStoryboard(new Blob([new Uint8Array(16)]), {
      createElement: unloaded,
      createObjectUrl: () => "blob:broken",
      revokeObjectUrl: () => {},
    }),
    (error) => error.message === "storyboard_failed",
  );
});
