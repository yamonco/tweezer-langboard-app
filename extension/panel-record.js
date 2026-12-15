// Screen-recording UI for the panel: wraps recorder.js's bounded encoder,
// renders the progress line and preview, and produces the two draft files
// (video + storyboard). Auto-stops surface as plain Korean status text.
import { makeStoryboard, recordingToDataUrl, startRecording } from "./recorder.js";

const MB = 1024 * 1024;

const clock = (ms) => {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
};

export function createRecorder({ button, progress, preview, remove, broadcast, getPrefs, report, onChange }) {
  let controller = null;
  let recording = null;
  let actions = [];
  let objectUrl = "";
  let pollTimer = null;

  const setButton = (active) => {
    button.textContent = active ? "녹화 끝내기" : "영상 남기기";
    button.classList.toggle("btn-error", active);
    button.classList.toggle("btn-outline", !active);
  };

  const renderProgress = ({ elapsedMs, bytes, maxBytes }) => {
    progress.hidden = false;
    progress.textContent = `● ${clock(elapsedMs)} · ${(bytes / MB).toFixed(1)}MB / ${(maxBytes / MB).toFixed(0)}MB · 최대 60초`;
  };

  const stopPolling = () => {
    if (pollTimer !== null) clearInterval(pollTimer);
    pollTimer = null;
  };

  // Auto-stop (60 s / 4 MB / user stops sharing in Chrome's bar) resolves the
  // result promise without a button press; a light poll notices and resets.
  const startPolling = () => {
    stopPolling();
    pollTimer = setInterval(() => {
      if (controller && controller.state === "stopped") void stop().catch(() => {});
    }, 500);
  };

  const sendOnOff = async (on) => {
    const message = on
      ? { type: "recording:on", includeValues: Boolean(getPrefs().includeTypedValues) }
      : { type: "recording:off" };
    await broadcast(message);
  };

  async function start() {
    if (controller) return;
    if (!navigator.mediaDevices?.getDisplayMedia) {
      const error = new Error("이 Chrome 버전은 화면 녹화를 지원하지 않습니다.");
      error.code = "not_supported";
      throw error;
    }
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
    actions = [];
    try {
      controller = await startRecording({ stream, onProgress: renderProgress });
    } catch (error) {
      for (const track of stream.getTracks()) {
        try { track.stop(); } catch { /* already stopped */ }
      }
      throw error;
    }
    setButton(true);
    startPolling();
    await sendOnOff(true).catch(() => {});
  }

  async function stop() {
    const active = controller;
    controller = null;
    stopPolling();
    setButton(false);
    progress.hidden = true;
    if (!active) return;
    let result;
    try {
      result = await active.stop();
    } finally {
      await sendOnOff(false).catch(() => {});
    }
    recording = {
      blob: result.blob,
      bytes: result.bytes,
      duration_ms: result.duration_ms,
      mime: result.mime,
      width: result.width,
      height: result.height,
      truncated: result.truncated,
    };
    if (result.reason === "max_seconds") report("1분이 지나서 영상을 자동으로 멈췄어요.");
    else if (result.reason === "max_bytes") report("영상이 커서 자동으로 멈췄어요.");
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = URL.createObjectURL(result.blob);
    preview.src = objectUrl;
    preview.hidden = false;
    remove.hidden = false;
    onChange();
  }

  async function toggle() {
    if (controller) await stop();
    else await start();
  }

  function reset() {
    const wasActive = Boolean(controller);
    controller = null;
    recording = null;
    actions = [];
    stopPolling();
    setButton(false);
    progress.hidden = true;
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = "";
    preview.removeAttribute("src");
    preview.hidden = true;
    remove.hidden = true;
    if (wasActive) void sendOnOff(false).catch(() => {});
    onChange();
  }

  // The files the card carries; a failed storyboard only loses the contact sheet.
  async function files(externalId) {
    if (!recording?.blob) return [];
    const list = [{
      filename: `tweezer-${externalId}-interaction.webm`,
      data_url: await recordingToDataUrl(recording.blob),
      label: "화면 영상",
    }];
    if (recording.bytes > 0) {
      const sheet = await makeStoryboard(recording.blob).catch(() => null);
      if (sheet?.data_url) list.push({ filename: `tweezer-${externalId}-storyboard.jpg`, data_url: sheet.data_url, label: "영상 갈피" });
    }
    return list;
  }

  return {
    toggle,
    stop,
    reset,
    files,
    // Content script interaction log; reset whenever a new recording begins.
    noteAction(action) { actions.push({ ...action, at: new Date().toISOString() }); },
    shutdown() { if (controller) void stop().catch(() => {}); },
    get recording() { return recording; },
    get active() { return Boolean(controller); },
    get hasRecording() { return Boolean(recording?.blob); },
    get actions() { return actions; },
    get flowLog() { return actions.length > 0; },
  };
}
