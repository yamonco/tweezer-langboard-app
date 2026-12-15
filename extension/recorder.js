// Headless screen-recording pipeline for the panel: a size- and duration-bounded
// re-encode of a getDisplayMedia stream plus a JPEG storyboard for the card.
// Everything DOM-related is injectable so the logic runs under plain Node tests.

export const RECORD_LIMITS = Object.freeze({
  maxSeconds: 60,
  maxBytes: 4 * 1024 * 1024,
  fps: 8,
  maxWidth: 1280,
  maxHeight: 800,
  minBitsPerSecond: 120_000,
  maxBitsPerSecond: 1_000_000,
});

// Containers in preference order; "" means "let the browser choose its default".
const MIME_CANDIDATES = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"];

function defaultIsTypeSupported(mime) {
  try {
    return typeof globalThis.MediaRecorder?.isTypeSupported === "function" && globalThis.MediaRecorder.isTypeSupported(mime);
  } catch {
    return false;
  }
}

export function pickRecordingMime(isTypeSupported = defaultIsTypeSupported) {
  for (const mime of MIME_CANDIDATES) {
    let supported = false;
    try {
      supported = Boolean(isTypeSupported(mime));
    } catch {
      supported = false; // a broken probe must not break recording setup
    }
    if (supported) return mime;
  }
  return "";
}

const positive = (value, fallback) => (Number.isFinite(value) && value > 0 ? value : fallback);

// Even dimensions keep the canvas and encoder happy on all pipelines.
const evenFloor = (value) => {
  const floored = Math.floor(value);
  return Math.max(2, floored - (floored % 2));
};

export function recordingPlan({
  width,
  height,
  durationSeconds = RECORD_LIMITS.maxSeconds,
  maxBytes = RECORD_LIMITS.maxBytes,
  fps = RECORD_LIMITS.fps,
  maxWidth = RECORD_LIMITS.maxWidth,
  maxHeight = RECORD_LIMITS.maxHeight,
} = {}) {
  const maxW = positive(maxWidth, RECORD_LIMITS.maxWidth);
  const maxH = positive(maxHeight, RECORD_LIMITS.maxHeight);
  // Unknown or zero source size falls back to a maxWidth×maxWidth square, then the
  // normal fit-to-bounds scaling applies.
  const srcW = positive(width, maxW);
  const srcH = positive(height, maxW);
  const scale = Math.min(1, maxW / srcW, maxH / srcH); // never upscale
  const outWidth = evenFloor(srcW * scale);
  const outHeight = evenFloor(srcH * scale);
  const seconds = positive(durationSeconds, RECORD_LIMITS.maxSeconds);
  const bytes = positive(maxBytes, RECORD_LIMITS.maxBytes);
  // Spend 85% of the byte budget over the full duration, clamped to the encoder range.
  const budget = Math.floor((bytes * 0.85 * 8) / seconds);
  const clamped = Math.min(RECORD_LIMITS.maxBitsPerSecond, Math.max(RECORD_LIMITS.minBitsPerSecond, budget));
  const bitsPerSecond = Math.floor(clamped / 1000) * 1000;
  const frameRate = Math.min(positive(fps, RECORD_LIMITS.fps), 12);
  return {
    width: outWidth,
    height: outHeight,
    // Wide outputs cost more per frame, so drop to 5 fps to stay inside the budget.
    fps: outWidth >= 1280 ? Math.min(frameRate, 5) : frameRate,
    videoBitsPerSecond: bitsPerSecond,
    expectedBytes: (bitsPerSecond * seconds) / 8,
  };
}

// NOTE: when the byte budget sits below minBitsPerSecond (tiny maxBytes or long
// duration) the minimum bitrate wins and expectedBytes can exceed maxBytes; the
// hard max_bytes auto-stop remains the actual size guard.

const defaultCreateElement = (tag) => globalThis.document.createElement(tag);

function stopTracks(stream) {
  try {
    for (const track of stream?.getTracks?.() ?? []) {
      try {
        track.stop();
      } catch {
        // A dead track is already stopped as far as the pipeline cares.
      }
    }
  } catch {
    // Non-standard stream objects must not mask the original error.
  }
}

function onceVideoEvent(video, resolve, reject) {
  let settled = false;
  const done = (ok, error) => {
    if (settled) return;
    settled = true;
    video.removeEventListener("loadedmetadata", onReady);
    video.removeEventListener("error", onError);
    if (ok) resolve();
    else reject(error);
  };
  const onReady = () => done(true);
  const onError = () => done(false, new Error("화면 미리보기를 시작하지 못했습니다."));
  video.addEventListener("loadedmetadata", onReady);
  video.addEventListener("error", onError);
}

export async function startRecording({
  stream,
  limits = RECORD_LIMITS,
  plan: planIn,
  MediaRecorderClass = globalThis.MediaRecorder,
  createElement = defaultCreateElement,
  onProgress = () => {},
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  const notSupported = () => {
    const error = new Error("이 Chrome 버전은 화면 녹화를 지원하지 않습니다.");
    error.code = "not_supported";
    return error;
  };
  if (typeof MediaRecorderClass !== "function") throw notSupported();
  if (!stream) throw notSupported();
  const bounds = { ...RECORD_LIMITS, ...limits };

  let video;
  try {
    video = createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await new Promise((resolve, reject) => onceVideoEvent(video, resolve, reject));
  } catch (error) {
    stopTracks(stream);
    throw error;
  }
  try {
    await video.play();
  } catch {
    // Muted autoplay rarely fails, but drawing still works once frames arrive.
  }

  const sourceWidth = positive(video.videoWidth, bounds.maxWidth);
  const sourceHeight = positive(video.videoHeight, bounds.maxWidth);
  const plan = planIn ?? recordingPlan({
    width: sourceWidth,
    height: sourceHeight,
    durationSeconds: bounds.maxSeconds,
    maxBytes: bounds.maxBytes,
    fps: bounds.fps,
    maxWidth: bounds.maxWidth,
    maxHeight: bounds.maxHeight,
  });

  const canvas = createElement("canvas");
  canvas.width = plan.width;
  canvas.height = plan.height;
  const ctx = canvas.getContext("2d");
  // The canvas re-encode normalizes resolution and frame rate; without
  // captureStream we record the original stream untouched.
  const source = typeof canvas.captureStream === "function" ? canvas.captureStream(plan.fps) : stream;
  const chosenMime = pickRecordingMime();

  let recorder;
  try {
    recorder = new MediaRecorderClass(source, { mimeType: chosenMime || undefined, videoBitsPerSecond: plan.videoBitsPerSecond });
  } catch (error) {
    stopTracks(stream);
    throw error;
  }

  const chunks = [];
  let bytes = 0;
  let finished = false;
  let finishReason = null;
  let failure = null;
  let timer = null;
  let startedAt = 0;
  let resolveResult;
  let rejectResult;
  const resultPromise = new Promise((resolve, reject) => {
    resolveResult = resolve;
    rejectResult = reject;
  });

  // Single cleanup path: recorder, draw timer, preview element, original tracks.
  const finish = (reason) => {
    if (finished) return;
    finished = true;
    finishReason = reason;
    if (timer != null) {
      try {
        clearTimer(timer);
      } catch {
        // Timer injection may not offer a working clear; proceed regardless.
      }
      timer = null;
    }
    try {
      if (recorder.state === "recording") recorder.stop();
    } catch {
      // The recorder may already be inactive; the flush is best effort.
    }
    try {
      video.pause?.();
    } catch {
      // Preview teardown is cosmetic.
    }
    try {
      video.srcObject = null;
    } catch {
      // Preview teardown is cosmetic.
    }
    stopTracks(stream);
  };

  const checkLimits = () => {
    if (finished) return true;
    if (bytes >= bounds.maxBytes) {
      finish("max_bytes");
      return true;
    }
    if (now() - startedAt >= bounds.maxSeconds * 1000) {
      finish("max_seconds");
      return true;
    }
    return false;
  };

  recorder.ondataavailable = (event) => {
    const data = event?.data;
    const size = data?.size ?? data?.byteLength ?? 0;
    if (!size) return;
    chunks.push(data);
    bytes += size;
    try {
      onProgress({ elapsedMs: now() - startedAt, bytes, maxBytes: bounds.maxBytes });
    } catch {
      // A progress-UI bug must never kill the recording.
    }
    checkLimits();
  };
  recorder.onstop = () => {
    // Covers both stop() and a recorder stopped by the browser (e.g. user clicks
    // Chrome's "stop sharing" bar).
    finish(finishReason);
    const mime = recorder.mimeType || chosenMime || "";
    let blob;
    try {
      blob = new Blob(chunks, { type: mime || "video/webm" });
    } catch (error) {
      rejectResult(error);
      return;
    }
    if (failure) {
      rejectResult(failure);
      return;
    }
    resolveResult({
      blob,
      mime,
      width: plan.width,
      height: plan.height,
      duration_ms: Math.max(0, now() - startedAt),
      bytes: blob.size,
      truncated: finishReason != null,
      reason: finishReason,
    });
  };
  recorder.onerror = (event) => {
    failure = event?.error instanceof Error ? event.error : new Error("녹화가 중단됐습니다.");
    recorder.onstop = null; // the failure replaces the normal result
    finish(finishReason);
    rejectResult(failure);
  };

  startedAt = now();
  try {
    recorder.start(1000);
  } catch (error) {
    finish(null);
    throw error;
  }

  // Redraw on an injected-timer loop (chained timeouts behave like setInterval
  // but stay under test control); every tick re-checks both hard limits.
  const tickMs = Math.max(1, Math.round(1000 / Math.max(1, plan.fps)));
  const drawFrame = () => {
    try {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    } catch {
      // The first frames may not be decodable yet; the next tick retries.
    }
  };
  const tick = () => {
    timer = null;
    drawFrame();
    if (checkLimits()) return;
    timer = setTimer(tick, tickMs);
  };
  timer = setTimer(tick, tickMs);

  return {
    get state() {
      return finished ? "stopped" : "recording";
    },
    get elapsedMs() {
      return Math.max(0, now() - startedAt);
    },
    stop() {
      finish(null);
      return resultPromise;
    },
  };
}

// Accepts a real Blob (arrayBuffer/bytes) or a test double like { type, bytes }.
async function readBlobBytes(blob) {
  if (typeof blob?.arrayBuffer === "function") return new Uint8Array(await blob.arrayBuffer());
  if (typeof blob?.bytes === "function") return new Uint8Array(await blob.bytes());
  if (blob?.bytes instanceof Uint8Array) return blob.bytes;
  throw new Error("지원하지 않는 첨부 데이터입니다.");
}

// Chunked so multi-MB videos never hit the argument-count or string limits.
export async function recordingToDataUrl(blob) {
  const type = typeof blob?.type === "string" && blob.type ? blob.type : "application/octet-stream";
  const bytes = await readBlobBytes(blob);
  const parts = [];
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    parts.push(String.fromCharCode(...bytes.subarray(offset, Math.min(bytes.length, offset + 8192))));
  }
  const binary = parts.join("");
  const base64 = typeof btoa === "function" ? btoa(binary) : Buffer.from(binary, "binary").toString("base64");
  return `data:${type};base64,${base64}`;
}

const defaultCreateObjectUrl = (blob) => {
  const url = globalThis.URL;
  return typeof url?.createObjectURL === "function" ? url.createObjectURL(blob) : null;
};

const defaultRevokeObjectUrl = (url) => {
  const ctor = globalThis.URL;
  if (typeof ctor?.revokeObjectURL === "function") ctor.revokeObjectURL(url);
};

function formatTimestamp(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

// Evenly spaced sample times; very short clips have no distinct frame at 0,
// so those sample midpoints instead.
function plannedTimes(durationMs, frames) {
  const step = durationMs / frames;
  if (!Number.isFinite(step) || step <= 0) return new Array(frames).fill(0);
  const times = Array.from({ length: frames }, (_, index) => Math.round(step * index));
  if (durationMs < 1000) return times.map((_, index) => Math.round(step * (index + 0.5)));
  return times;
}

function waitVideoReady(video) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      video.removeEventListener("loadedmetadata", onReady);
      video.removeEventListener("error", onError);
      if (ok) resolve();
      else reject(new Error("storyboard_failed"));
    };
    const onReady = () => done(true);
    const onError = () => done(false);
    video.addEventListener("loadedmetadata", onReady);
    video.addEventListener("error", onError);
  });
}

// Resolves false when the seek fails or stalls, so bad frames are skipped
// instead of hanging the card flow.
function seekVideo(video, timeMs) {
  return new Promise((resolve) => {
    let settled = false;
    let timer = null;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      if (timer != null) clearTimeout(timer);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("error", onError);
      resolve(ok);
    };
    const onSeeked = () => done(true);
    const onError = () => done(false);
    video.addEventListener("seeked", onSeeked);
    video.addEventListener("error", onError);
    timer = setTimeout(() => done(false), 2000);
    try {
      video.currentTime = Math.max(0, timeMs / 1000);
    } catch {
      done(false);
    }
  });
}

function drawTimestampLabel(ctx, label, tileX, tileY, tileWidth, tileHeight) {
  const fontSize = Math.max(14, Math.round(tileWidth * 0.09));
  const pad = Math.round(fontSize * 0.45);
  ctx.font = `bold ${fontSize}px sans-serif`;
  const textWidth = typeof ctx.measureText === "function" ? ctx.measureText(label).width : label.length * fontSize * 0.62;
  const boxWidth = Math.ceil(textWidth) + pad * 2;
  const boxHeight = fontSize + pad * 2;
  const x = tileX + pad;
  const y = tileY + tileHeight - boxHeight - pad;
  ctx.fillStyle = "rgba(15, 18, 25, 0.75)";
  if (typeof ctx.roundRect === "function" && typeof ctx.fill === "function") {
    ctx.beginPath();
    ctx.roundRect(x, y, boxWidth, boxHeight, boxHeight / 2);
    ctx.fill();
  } else {
    ctx.fillRect(x, y, boxWidth, boxHeight);
  }
  ctx.fillStyle = "#ffffff";
  if ("textBaseline" in ctx) ctx.textBaseline = "middle";
  ctx.fillText(label, x + pad, y + boxHeight / 2);
}

export async function makeStoryboard(blob, {
  columns = 3,
  frames = 6,
  tileWidth = 426,
  quality = 0.82,
  createElement = defaultCreateElement,
  createObjectUrl = defaultCreateObjectUrl,
  revokeObjectUrl = defaultRevokeObjectUrl,
} = {}) {
  if (!(frames > 0) || !(columns > 0) || !(tileWidth > 0)) throw new Error("storyboard_failed");
  const video = createElement("video");
  video.muted = true;
  video.playsInline = true;
  let url = null;
  let ownsUrl = false;
  try {
    url = createObjectUrl?.(blob) ?? null;
    ownsUrl = Boolean(url);
    if (!url) url = await recordingToDataUrl(blob); // no object-URL factory: inline data URL instead
    video.src = url;
    await waitVideoReady(video);
    const durationMs = Number.isFinite(video.duration) && video.duration > 0 ? video.duration * 1000 : 0;
    const times = plannedTimes(durationMs, frames);
    const tileW = Math.floor(tileWidth);
    const tileH = Math.max(2, Math.round((tileWidth * (positive(video.videoHeight, 9))) / positive(video.videoWidth, 16)));
    const cols = Math.floor(columns);
    const rows = Math.ceil(frames / cols);
    const canvas = createElement("canvas");
    canvas.width = cols * tileW;
    canvas.height = rows * tileH;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#0f1219";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const drawn = [];
    for (let index = 0; index < times.length; index++) {
      if (!(await seekVideo(video, times[index]))) continue;
      const col = index % cols;
      const row = Math.floor(index / cols);
      ctx.drawImage(video, col * tileW, row * tileH, tileW, tileH);
      drawTimestampLabel(ctx, formatTimestamp(times[index]), col * tileW, row * tileH, tileW, tileH);
      drawn.push(times[index]);
    }
    if (!drawn.length || typeof canvas.toDataURL !== "function") throw new Error("storyboard_failed");
    return {
      data_url: canvas.toDataURL("image/jpeg", quality),
      width: canvas.width,
      height: canvas.height,
      times_ms: drawn,
    };
  } finally {
    try {
      video.pause?.();
    } catch {
      // Teardown is cosmetic.
    }
    try {
      video.src = "";
    } catch {
      // Teardown is cosmetic.
    }
    if (ownsUrl) {
      try {
        revokeObjectUrl?.(url);
      } catch {
        // A failed revoke must not mask the storyboard result.
      }
    }
  }
}
