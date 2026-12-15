// Live level meter for dictation. When Chrome lets the page open the microphone the
// bars follow the real sound; when it cannot (a side panel never sees Chrome's
// microphone prompt) they still move, so the user sees that Tweezer is listening.
// Every platform piece is injectable so the meter also runs under plain Node.

const BARS = 28;
const PEAK = 0.92; // share of the canvas height the loudest bar may fill

export function createVoiceMeter({
  canvas,
  mediaDevices = globalThis.navigator?.mediaDevices,
  AudioContextClass = globalThis.AudioContext ?? globalThis.webkitAudioContext,
  requestFrame = globalThis.requestAnimationFrame?.bind(globalThis),
  cancelFrame = globalThis.cancelAnimationFrame?.bind(globalThis),
  random = Math.random,
  reducedMotion = () => Boolean(globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches),
} = {}) {
  let stream = null;
  let context = null;
  let analyser = null;
  let sample = null;
  let frame = null;
  let mode = "off"; // off | simulated | live
  const levels = new Float32Array(BARS); // smoothed bar heights, 0..1

  const stopStream = () => {
    for (const track of stream?.getTracks?.() ?? []) {
      try { track.stop(); } catch { /* the device was already gone */ }
    }
    stream = null;
  };

  const paint = () => {
    const ctx = canvas?.getContext?.("2d");
    if (!ctx) return;
    const { width, height } = canvas;
    if (!width || !height) return;
    ctx.clearRect(0, 0, width, height);
    const gap = Math.max(1, Math.round(width / (BARS * 5)));
    const barWidth = (width - gap * (BARS - 1)) / BARS;
    ctx.fillStyle = canvas.ownerDocument?.defaultView?.getComputedStyle?.(canvas)?.color || "#7c3aed";
    for (let i = 0; i < BARS; i += 1) {
      const barHeight = Math.max(2, Math.max(0.06, levels[i]) * PEAK * height);
      ctx.fillRect(i * (barWidth + gap), (height - barHeight) / 2, barWidth, barHeight);
    }
  };

  // Loudness rises at once and falls away slowly, like a level meter.
  const smooth = (previous, next) => previous + (next - previous) * (next > previous ? 0.55 : 0.18);

  const measure = () => {
    analyser.getByteTimeDomainData(sample);
    const per = Math.floor(sample.length / BARS);
    for (let i = 0; i < BARS; i += 1) {
      let sum = 0;
      for (let j = 0; j < per; j += 1) {
        const value = (sample[i * per + j] - 128) / 128;
        sum += value * value;
      }
      levels[i] = smooth(levels[i], Math.min(1, Math.sqrt(sum / per) * 3.2));
    }
  };

  const pretend = () => {
    for (let i = 0; i < BARS; i += 1) levels[i] = smooth(levels[i], 0.12 + random() * 0.5);
  };

  const tick = () => {
    if (mode === "live") measure();
    else if (mode === "simulated") {
      if (reducedMotion()) {
        levels.fill(0.08); // a steady line instead of motion
        paint();
        return;
      }
      pretend();
    } else return;
    paint();
    frame = requestFrame(tick);
  };

  return {
    async start() {
      if (mode !== "off") return mode;
      levels.fill(0.08);
      const box = canvas?.getBoundingClientRect?.();
      if (box) {
        // Draw at device resolution so the bars stay crisp on high-density screens.
        const ratio = canvas.ownerDocument?.defaultView?.devicePixelRatio || 1;
        canvas.width = Math.max(1, Math.round(box.width * ratio));
        canvas.height = Math.max(1, Math.round(box.height * ratio));
      }
      // Moving right away; switched to real levels below if the microphone opens.
      mode = "simulated";
      frame = requestFrame(tick);
      try {
        if (typeof mediaDevices?.getUserMedia !== "function" || typeof AudioContextClass !== "function") return mode;
        const opened = await mediaDevices.getUserMedia({ audio: true });
        if (mode === "off") {
          for (const track of opened?.getTracks?.() ?? []) track.stop(); // stop() ran meanwhile
          return mode;
        }
        stream = opened;
        context = new AudioContextClass();
        analyser = context.createAnalyser();
        analyser.fftSize = 512;
        sample = new Uint8Array(analyser.fftSize);
        context.createMediaStreamSource(stream).connect(analyser);
        mode = "live";
      } catch {
        // No microphone for this page (nothing granted, or the device is busy): keep the motion.
      }
      return mode;
    },
    stop() {
      if (frame !== null) cancelFrame(frame);
      frame = null;
      stopStream();
      const closing = context;
      context = null;
      analyser = null;
      sample = null;
      mode = "off";
      try { closing?.close?.()?.catch?.(() => {}); } catch { /* already closed */ }
      const ctx = canvas?.getContext?.("2d");
      if (ctx && canvas.width) ctx.clearRect(0, 0, canvas.width, canvas.height);
    },
    get mode() { return mode; },
  };
}
