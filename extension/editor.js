// Image annotator for a picked element: crop frame, shapes and text over the
// screenshot. Shapes and the crop frame are stored in source pixels, so they
// survive zooming and are exported at full resolution.
import { drawHighlight } from "./capture.js";

const COLORS = ["#7c3aed", "#ef4444", "#f59e0b", "#10b981", "#3b82f6", "#111827", "#ffffff"];
const STROKES = [
  ["얇게", 2],
  ["보통", 4],
  ["굵게", 8],
];
const TOOLS = [
  ["select", "이동", "1", "M3 3l7.07 16.97 2.51-7.39 7.39-2.51L3 3z"],
  ["rect", "사각형", "2", "M5 5h14v14H5z"],
  ["ellipse", "타원", "3", "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z"],
  ["arrow", "화살표", "4", "M5 19L19 5M9 5h10v10"],
  ["pen", "펜", "5", "M12 19l7-7 3 3-7 7-3-3zM18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"],
  ["text", "글자", "6", "M4 7V4h16v3M9 20h6M12 4v16"],
  ["crop", "자르기", "7", "M6 2v14a2 2 0 0 0 2 2h14M18 22V8a2 2 0 0 0-2-2H2"],
];
const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const MIN_SIZE = 8;

const icon = (d) => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const clone = (value) => JSON.parse(JSON.stringify(value));
const luminance = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
};

function bounds(shape) {
  if (shape.type === "arrow") return { x: Math.min(shape.x1, shape.x2), y: Math.min(shape.y1, shape.y2), w: Math.abs(shape.x2 - shape.x1), h: Math.abs(shape.y2 - shape.y1) };
  if (shape.type === "pen") {
    const xs = shape.points.map(([x]) => x);
    const ys = shape.points.map(([, y]) => y);
    return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  }
  if (shape.type === "text") return { x: shape.x, y: shape.y, w: shape.w ?? 0, h: shape.text.split("\n").length * shape.size * 1.3 };
  return { x: shape.x, y: shape.y, w: shape.w, h: shape.h };
}

const pointsOf = (shape) => {
  if (shape.type === "arrow") return [[shape.x1, shape.y1], [shape.x2, shape.y2]];
  if (shape.type === "pen") return shape.points;
  if (shape.type === "text") return [[shape.x, shape.y]];
  const b = bounds(shape);
  return [[b.x, b.y], [b.x + b.w, b.y + b.h]];
};

const fromPoints = (shape, [[ax, ay], [bx, by], ...rest]) => {
  if (shape.type === "arrow") return { ...shape, x1: ax, y1: ay, x2: bx, y2: by };
  if (shape.type === "pen") return { ...shape, points: [[ax, ay], [bx, by], ...rest] };
  if (shape.type === "text") return { ...shape, x: ax, y: ay };
  return { ...shape, x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) };
};

const moveShape = (shape, dx, dy) => fromPoints(shape, pointsOf(shape).map(([x, y]) => [x + dx, y + dy]));

// Resize against the top-left corner of the shape's box. A dimension that would
// collapse keeps a minimum size, so a drag never makes a shape vanish.
function resizeShape(shape, box, px, py) {
  const sx = box.w >= MIN_SIZE ? Math.max(MIN_SIZE / box.w, (px - box.x) / box.w) : 1;
  const sy = box.h >= MIN_SIZE ? Math.max(MIN_SIZE / box.h, (py - box.y) / box.h) : 1;
  if (shape.type === "text") return { ...shape, size: Math.max(10, Math.round(shape.size * sx)) };
  return fromPoints(shape, pointsOf(shape).map(([x, y]) => [box.x + (x - box.x) * sx, box.y + (y - box.y) * sy]));
}

const font = (shape) => `600 ${shape.size}px system-ui, -apple-system, "Apple SD Gothic Neo", sans-serif`;

function drawShape(ctx, shape) {
  ctx.save();
  ctx.strokeStyle = shape.color;
  ctx.fillStyle = shape.color;
  ctx.lineWidth = shape.width ?? 4;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  if (shape.type === "rect") {
    ctx.strokeRect(shape.x, shape.y, shape.w, shape.h);
  } else if (shape.type === "ellipse") {
    ctx.beginPath();
    ctx.ellipse(shape.x + shape.w / 2, shape.y + shape.h / 2, shape.w / 2, shape.h / 2, 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (shape.type === "arrow") {
    ctx.beginPath();
    ctx.moveTo(shape.x1, shape.y1);
    ctx.lineTo(shape.x2, shape.y2);
    ctx.stroke();
    const angle = Math.atan2(shape.y2 - shape.y1, shape.x2 - shape.x1);
    const head = Math.max(shape.width * 4, 14);
    ctx.beginPath();
    ctx.moveTo(shape.x2, shape.y2);
    ctx.lineTo(shape.x2 - head * Math.cos(angle - Math.PI / 6), shape.y2 - head * Math.sin(angle - Math.PI / 6));
    ctx.lineTo(shape.x2 - head * Math.cos(angle + Math.PI / 6), shape.y2 - head * Math.sin(angle + Math.PI / 6));
    ctx.closePath();
    ctx.fill();
  } else if (shape.type === "pen") {
    ctx.beginPath();
    shape.points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.stroke();
  } else if (shape.type === "text") {
    // A halo in the opposite tone keeps the text readable on any background.
    ctx.font = font(shape);
    ctx.textBaseline = "top";
    ctx.lineJoin = "miter";
    ctx.lineWidth = Math.max(2, shape.size / 9);
    ctx.strokeStyle = luminance(shape.color) > 0.55 ? "rgba(0, 0, 0, 0.6)" : "rgba(255, 255, 255, 0.85)";
    shape.text.split("\n").forEach((line, index) => {
      const y = shape.y + index * shape.size * 1.3;
      ctx.strokeText(line, shape.x, y);
      ctx.fillText(line, shape.x, y);
    });
  }
  ctx.restore();
}

const distanceToSegment = (p, a, b) => {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((p.x - a[0]) * dx + (p.y - a[1]) * dy) / length)) : 0;
  return Math.hypot(p.x - (a[0] + t * dx), p.y - (a[1] + t * dy));
};

function hitShape(shape, p) {
  const slack = Math.max(5, shape.width ?? 4);
  if (shape.type === "arrow") return distanceToSegment(p, [shape.x1, shape.y1], [shape.x2, shape.y2]) <= slack;
  if (shape.type === "pen") return shape.points.some((_, index) => index && distanceToSegment(p, shape.points[index - 1], shape.points[index]) <= slack);
  const b = bounds(shape);
  return p.x >= b.x - slack && p.y >= b.y - slack && p.x <= b.x + b.w + slack && p.y <= b.y + b.h + slack;
}

const inside = (p, r) => p.x >= r.x && p.y >= r.y && p.x <= r.x + r.width && p.y <= r.y + r.height;
const normRect = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) });

export function openEditor(mount, { source, crop, highlight = null, shapes: initialShapes = [], scale = 1, label = "", onSave, onClose }) {
  let shapes = clone(initialShapes);
  let frame = { ...crop };
  let tool = "select";
  let color = COLORS[0];
  let stroke = STROKES[1][1] * scale;
  let selected = null;
  let drag = null;
  let image = null;
  let textEntry = null;
  let disposed = false;
  const history = [];
  const future = [];
  const snapshot = () => ({ shapes: clone(shapes), frame: { ...frame } });
  const restore = (state) => { shapes = clone(state.shapes); frame = { ...state.frame }; selected = null; };
  const pushHistory = () => { history.push(snapshot()); if (history.length > 60) history.shift(); future.length = 0; updateHistoryButtons(); };
  const undo = () => { if (!history.length) return; future.push(snapshot()); restore(history.pop()); draw(); updateHistoryButtons(); };
  const redo = () => { if (!future.length) return; history.push(snapshot()); restore(future.pop()); draw(); updateHistoryButtons(); };

  mount.innerHTML = `
    <div class="ed">
      <div class="ed-head">
        <div class="min-w-0"><div class="truncate text-sm font-semibold">이미지 편집</div><div class="truncate text-xs opacity-60" data-ed="label"></div></div>
        <div class="flex shrink-0 items-center gap-1">
          <button type="button" class="btn btn-ghost btn-xs" data-ed="undo" title="실행 취소 (⌘Z)">${icon("M3 7v6h6M21 17a9 9 0 0 0-15-6.7L3 13")}</button>
          <button type="button" class="btn btn-ghost btn-xs" data-ed="redo" title="다시 실행 (⇧⌘Z)">${icon("M21 7v6h-6M3 17a9 9 0 0 1 15-6.7L21 13")}</button>
          <button type="button" class="btn btn-ghost btn-xs px-2" data-ed="zoom-out" title="축소">−</button>
          <span class="w-11 text-center text-xs tabular-nums opacity-60" data-ed="zoom"></span>
          <button type="button" class="btn btn-ghost btn-xs px-2" data-ed="zoom-in" title="확대">+</button>
          <button type="button" class="btn btn-ghost btn-xs" data-ed="close" title="닫기">${icon("M18 6L6 18M6 6l12 12")}</button>
        </div>
      </div>
      <div class="ed-stage" data-ed="stage"><div class="ed-canvas-wrap"><canvas></canvas></div></div>
      <div class="ed-tools">
        <div class="ed-toolbar" role="toolbar" aria-label="도구">
          ${TOOLS.map(([id, name, key, d]) => `<button type="button" class="ed-tool" data-ed="tool" data-tool="${id}" title="${name} (${key})">${icon(d)}<span>${name}</span></button>`).join("")}
        </div>
        <div class="ed-toolbar" role="toolbar" aria-label="색상">
          ${COLORS.map((c) => `<button type="button" class="ed-swatch" data-ed="color" data-color="${c}" style="--sw:${c}" aria-label="색상 ${c}"></button>`).join("")}
        </div>
        <div class="ed-toolbar" role="toolbar" aria-label="굵기">
          ${STROKES.map(([name, width]) => `<button type="button" class="ed-stroke" data-ed="stroke" data-width="${width}" title="${name}"><span></span></button>`).join("")}
        </div>
      </div>
      <div class="ed-foot">
        <button type="button" class="btn btn-ghost btn-sm" data-ed="close">취소</button>
        <span class="min-w-0 flex-1 truncate text-center text-xs opacity-60" title="도형을 고르고 그리세요. 그린 도형은 '이동' 도구로 옮기거나 Delete로 지울 수 있습니다.">도형을 그리고 영역을 조절하세요</span>
        <button type="button" class="btn btn-primary btn-sm" data-ed="save">저장</button>
      </div>
    </div>`;
  const q = (selector) => mount.querySelector(selector);
  const canvas = q("canvas");
  const stage = q('[data-ed="stage"]');
  const ctx = canvas.getContext("2d");
  q('[data-ed="label"]').textContent = label;
  canvas.width = source.width;
  canvas.height = source.height;

  const view = { zoom: 1 };
  const native = source.viewport?.width ? source.width / source.viewport.width : 1;
  const fitZoom = () => Math.min(1, (stage.clientWidth - 24) / source.width);
  const unit = () => 1 / view.zoom;
  const applyZoom = () => {
    canvas.style.width = `${Math.round(source.width * view.zoom)}px`;
    canvas.style.height = `${Math.round(source.height * view.zoom)}px`;
    q('[data-ed="zoom"]').textContent = `${Math.round(view.zoom * 100)}%`;
    positionTextEntry();
  };
  const setZoom = (zoom) => { view.zoom = Math.max(fitZoom(), Math.min(native, zoom)); applyZoom(); };
  // Open on the picked element instead of the whole screenshot.
  const showFrame = () => {
    setZoom((stage.clientWidth - 24) / Math.max(frame.width, 1));
    stage.scrollLeft = (frame.x + frame.width / 2) * view.zoom - stage.clientWidth / 2;
    stage.scrollTop = (frame.y + frame.height / 2) * view.zoom - stage.clientHeight / 2;
  };
  const toSource = (event) => {
    const rect = canvas.getBoundingClientRect();
    return { x: (event.clientX - rect.left) / view.zoom, y: (event.clientY - rect.top) / view.zoom };
  };

  const handlePoint = (name) => ({
    nw: [frame.x, frame.y], n: [frame.x + frame.width / 2, frame.y], ne: [frame.x + frame.width, frame.y],
    e: [frame.x + frame.width, frame.y + frame.height / 2], se: [frame.x + frame.width, frame.y + frame.height],
    s: [frame.x + frame.width / 2, frame.y + frame.height], sw: [frame.x, frame.y + frame.height], w: [frame.x, frame.y + frame.height / 2],
  })[name];
  const cropHandle = (p) => HANDLES.find((name) => {
    const [x, y] = handlePoint(name);
    return Math.abs(p.x - x) <= 10 * unit() && Math.abs(p.y - y) <= 10 * unit();
  });

  function draw() {
    if (!image) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0);
    // Dim what the crop leaves out.
    ctx.save();
    ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
    ctx.beginPath();
    ctx.rect(0, 0, canvas.width, canvas.height);
    ctx.rect(frame.x, frame.y, frame.width, frame.height);
    ctx.fill("evenodd");
    ctx.restore();
    if (highlight) drawHighlight(ctx, highlight, scale, scale);
    ctx.save();
    ctx.beginPath();
    ctx.rect(frame.x, frame.y, frame.width, frame.height);
    ctx.clip();
    for (const shape of shapes) drawShape(ctx, shape);
    ctx.restore();
    // Crop frame, with handles only while cropping.
    for (const [color, inset] of [["rgba(0,0,0,0.5)", 1], ["#ffffff", 0]]) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2 * unit();
      ctx.strokeRect(frame.x + inset * unit(), frame.y + inset * unit(), frame.width - inset * 2 * unit(), frame.height - inset * 2 * unit());
    }
    if (tool === "crop") {
      ctx.fillStyle = "#ffffff";
      for (const name of HANDLES) ctx.fillRect(handlePoint(name)[0] - 5 * unit(), handlePoint(name)[1] - 5 * unit(), 10 * unit(), 10 * unit());
    }
    // Selection box with a resize grip at its bottom-right corner.
    const shape = shapes[selected];
    if (shape && tool === "select") {
      const b = bounds(shape);
      const w = Math.max(b.w, 2);
      const h = Math.max(b.h, 2);
      ctx.save();
      ctx.lineWidth = 1.5 * unit();
      ctx.setLineDash([5 * unit(), 4 * unit()]);
      for (const color of ["rgba(0,0,0,0.7)", "#ffffff"]) {
        ctx.strokeStyle = color;
        ctx.strokeRect(b.x - 3 * unit(), b.y - 3 * unit(), w + 6 * unit(), h + 6 * unit());
      }
      ctx.restore();
      ctx.beginPath();
      ctx.arc(b.x + w + 3 * unit(), b.y + h + 3 * unit(), 6 * unit(), 0, Math.PI * 2);
      ctx.fillStyle = "#7c3aed";
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2 * unit();
      ctx.fill();
      ctx.stroke();
    }
  }

  const syncToolbar = () => {
    for (const button of mount.querySelectorAll("[data-ed='tool']")) {
      const active = button.dataset.tool === tool;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    }
    for (const button of mount.querySelectorAll("[data-ed='color']")) button.classList.toggle("is-active", button.dataset.color === color);
    for (const button of mount.querySelectorAll("[data-ed='stroke']")) button.classList.toggle("is-active", Number(button.dataset.width) * scale === stroke);
    canvas.style.cursor = tool === "select" ? "default" : tool === "text" ? "text" : "crosshair";
  };
  const updateHistoryButtons = () => {
    q('[data-ed="undo"]').disabled = !history.length;
    q('[data-ed="redo"]').disabled = !future.length;
  };

  // Text is typed into a field floating over the canvas and becomes a shape once committed.
  const positionTextEntry = () => {
    if (!textEntry) return;
    textEntry.style.left = `${textEntry.point.x * view.zoom}px`;
    textEntry.style.top = `${textEntry.point.y * view.zoom}px`;
    textEntry.style.maxWidth = `${(source.width - textEntry.point.x) * view.zoom}px`;
    textEntry.style.fontSize = `${Math.max(12, textEntry.size * view.zoom)}px`;
  };
  const cancelText = () => { textEntry?.remove(); textEntry = null; };
  const commitText = () => {
    if (!textEntry) return;
    const text = textEntry.value.trim();
    const { shape } = textEntry;
    cancelText();
    if (!text) return;
    pushHistory();
    ctx.font = font(shape);
    shapes.push({ ...shape, text, w: Math.max(...text.split("\n").map((line) => ctx.measureText(line).width)) });
    selected = shapes.length - 1;
    draw();
  };
  const beginText = (p) => {
    commitText();
    // Text stays 16 CSS px tall whatever the capture scale is.
    const size = Math.max(12, Math.round(16 * scale));
    const entry = document.createElement("textarea");
    entry.className = "ed-text";
    entry.rows = 1;
    entry.style.color = color;
    Object.assign(entry, { point: p, size, shape: { type: "text", x: p.x, y: p.y, text: "", size, color } });
    entry.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); commitText(); }
      else if (event.key === "Escape") { event.preventDefault(); cancelText(); }
    });
    entry.addEventListener("input", () => { entry.style.height = "auto"; entry.style.height = `${entry.scrollHeight}px`; });
    entry.addEventListener("blur", commitText);
    q(".ed-canvas-wrap").append(entry);
    textEntry = entry;
    positionTextEntry();
    entry.focus();
  };

  const startShape = (p) => {
    if (tool === "rect" || tool === "ellipse") return { type: tool, x: p.x, y: p.y, w: 0, h: 0, color, width: stroke };
    if (tool === "arrow") return { type: "arrow", x1: p.x, y1: p.y, x2: p.x, y2: p.y, color, width: stroke };
    return { type: "pen", points: [[p.x, p.y]], color, width: stroke };
  };

  canvas.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    const p = toSource(event);
    if (tool === "text") { beginText(p); return; }
    commitText();
    try { canvas.setPointerCapture(event.pointerId); } catch { /* The pointer may already be released. */ }
    selected = null;
    if (tool === "select") {
      const index = shapes.findLastIndex((shape) => hitShape(shape, p));
      selected = index < 0 ? null : index;
      if (selected !== null) {
        const b = bounds(shapes[selected]);
        const grip = Math.hypot(p.x - (b.x + Math.max(b.w, 2)), p.y - (b.y + Math.max(b.h, 2))) <= 12 * unit();
        drag = { kind: grip ? "resize" : "move", index: selected, start: p, origin: clone(shapes[selected]) };
      }
    } else if (tool === "crop") {
      const handle = cropHandle(p);
      drag = { kind: handle ? "crop-edge" : inside(p, frame) ? "crop-move" : "crop-new", side: handle, start: p, origin: { ...frame } };
    } else {
      pushHistory();
      shapes.push(startShape(p));
      selected = shapes.length - 1;
      drag = { kind: "draw", index: selected, start: p };
    }
    draw();
  });

  // Moving, resizing and cropping are only recorded once they actually change something.
  const recordDrag = () => { if (!drag.recorded) { pushHistory(); drag.recorded = true; } };

  canvas.addEventListener("pointermove", (event) => {
    if (!drag) return;
    const p = toSource(event);
    const { start, origin } = drag;
    if (drag.kind === "move" || drag.kind === "resize") {
      recordDrag();
      shapes[drag.index] = drag.kind === "move" ? moveShape(origin, p.x - start.x, p.y - start.y) : resizeShape(origin, bounds(origin), p.x, p.y);
    } else if (drag.kind === "draw") {
      const shape = shapes[drag.index];
      if (shape.type === "pen") shape.points.push([p.x, p.y]);
      else shapes[drag.index] = fromPoints(shape, [[start.x, start.y], [p.x, p.y]]);
    } else if (drag.kind === "crop-move") {
      recordDrag();
      const dx = Math.max(-origin.x, Math.min(source.width - origin.x - origin.width, p.x - start.x));
      const dy = Math.max(-origin.y, Math.min(source.height - origin.y - origin.height, p.y - start.y));
      frame = { ...origin, x: origin.x + dx, y: origin.y + dy };
    } else if (drag.kind === "crop-new") {
      if (Math.abs(p.x - start.x) > 2 && Math.abs(p.y - start.y) > 2) recordDrag();
      frame = normRect(start, p);
    } else {
      // Dragging an edge or corner: each axis only changes the side being dragged.
      recordDrag();
      const right = origin.x + origin.width;
      const bottom = origin.y + origin.height;
      let { x, y } = origin;
      let width = origin.width;
      let height = origin.height;
      if (/w$/.test(drag.side)) { x = Math.max(0, Math.min(p.x, right - MIN_SIZE)); width = right - x; }
      if (/e$/.test(drag.side)) width = Math.max(MIN_SIZE, Math.min(p.x, source.width) - origin.x);
      if (/n/.test(drag.side)) { y = Math.max(0, Math.min(p.y, bottom - MIN_SIZE)); height = bottom - y; }
      if (/s/.test(drag.side)) height = Math.max(MIN_SIZE, Math.min(p.y, source.height) - origin.y);
      frame = { x, y, width, height };
    }
    draw();
  });

  const endPointer = () => {
    if (!drag) return;
    if (drag.kind === "draw") {
      // A click without a drag leaves no mark; drop it together with its history entry.
      const shape = shapes[drag.index];
      const b = bounds(shape);
      if (shape.type === "pen" ? shape.points.length < 2 : b.w < MIN_SIZE && b.h < MIN_SIZE) {
        shapes.splice(drag.index, 1);
        history.pop();
        updateHistoryButtons();
        selected = null;
      }
    }
    drag = null;
    draw();
  };
  canvas.addEventListener("pointerup", endPointer);
  canvas.addEventListener("pointercancel", endPointer);

  async function exportImage() {
    if (!image) return null; // closed while a save was still on its way
    const out = new OffscreenCanvas(frame.width, frame.height);
    const octx = out.getContext("2d");
    octx.drawImage(image, frame.x, frame.y, frame.width, frame.height, 0, 0, frame.width, frame.height);
    if (highlight) drawHighlight(octx, { ...highlight, x: highlight.x - frame.x, y: highlight.y - frame.y }, scale, scale);
    octx.save();
    octx.translate(-frame.x, -frame.y);
    for (const shape of shapes) drawShape(octx, shape);
    octx.restore();
    const bytes = new Uint8Array(await (await out.convertToBlob({ type: "image/jpeg", quality: 0.9 })).arrayBuffer());
    let binary = "";
    for (let offset = 0; offset < bytes.byteLength; offset += 8192) {
      binary += String.fromCharCode(...bytes.subarray(offset, Math.min(bytes.length, offset + 8192)));
    }
    return `data:image/jpeg;base64,${btoa(binary)}`;
  }

  const observer = new ResizeObserver(() => setZoom(view.zoom));
  const close = () => {
    if (disposed) return;
    disposed = true;
    cancelText();
    document.removeEventListener("keydown", onKey, true);
    observer.disconnect();
    image?.close();
    image = null;
    mount.replaceChildren();
    onClose?.();
  };
  // Two quick presses of 저장 start two exports; the first closes the editor, so the
  // second would draw on a released image. One save at a time, and none after closing.
  let saving = false;
  const save = async () => {
    if (disposed || saving) return;
    saving = true;
    try {
      commitText();
      const result = { crop: { ...frame }, shapes: clone(shapes), data_url: await exportImage() };
      if (disposed) return;
      await onSave?.(result);
      close();
    } finally {
      saving = false;
    }
  };
  const setTool = (id) => {
    cancelText();
    tool = id;
    selected = null;
    syncToolbar();
    draw();
  };

  const onKey = (event) => {
    if (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement) return;
    const key = event.key.toLowerCase();
    if ((event.metaKey || event.ctrlKey) && key === "z") { event.preventDefault(); event.shiftKey ? redo() : undo(); }
    else if ((event.metaKey || event.ctrlKey) && key === "y") { event.preventDefault(); redo(); }
    else if ((key === "delete" || key === "backspace") && selected !== null) { event.preventDefault(); pushHistory(); shapes.splice(selected, 1); selected = null; draw(); }
    // Escape closes only a clean editor; discarding edits takes the 취소 button.
    else if (event.key === "Escape" && !history.length) close();
    else if (/^[1-7]$/.test(event.key) && !event.metaKey && !event.ctrlKey && !event.altKey) setTool(TOOLS[Number(event.key) - 1][0]);
  };
  document.addEventListener("keydown", onKey, true);

  mount.addEventListener("click", (event) => {
    const target = event.target.closest("[data-ed]");
    if (!target) return;
    const action = target.dataset.ed;
    if (action === "tool") setTool(target.dataset.tool);
    else if (action === "color") { color = target.dataset.color; syncToolbar(); }
    else if (action === "stroke") { stroke = Number(target.dataset.width) * scale; syncToolbar(); }
    else if (action === "undo") undo();
    else if (action === "redo") redo();
    else if (action === "zoom-in") setZoom(view.zoom * 1.5);
    else if (action === "zoom-out") setZoom(view.zoom / 1.5);
    else if (action === "close") close();
    else if (action === "save") void save();
  });

  observer.observe(stage);
  syncToolbar();
  updateHistoryButtons();

  (async () => {
    const loaded = await createImageBitmap(await (await fetch(source.data_url)).blob());
    if (disposed) { loaded.close(); return; }
    image = loaded;
    showFrame();
    draw();
  })();
  return { close };
}
