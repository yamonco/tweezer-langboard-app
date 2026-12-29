import { blobToDataUrl, bytesToDataUrl } from "./base64.js";
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const digest = async (bytes) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (byte) => byte.toString(16).padStart(2, "0")).join("");

function captureFailure(kind, reason) {
  return { kind, status: "failed", reason, captured_at: (/* @__PURE__ */ new Date()).toISOString(), width: 0, height: 0, sha256: "", bytes: 0 };
}

function drawHighlight(ctx, rect, scaleX, scaleY) {
  if (!rect || !Number.isFinite(rect.width) || !Number.isFinite(rect.height) || rect.width <= 0 || rect.height <= 0) return;
  const x = rect.x * scaleX;
  const y = rect.y * scaleY;
  const w = rect.width * scaleX;
  const h = rect.height * scaleY;
  const pad = Math.max(2, Math.round(2 * scaleX));
  ctx.save();
  ctx.fillStyle = "rgba(124, 58, 237, 0.12)";
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = Math.max(4, Math.round(5 * scaleX));
  ctx.strokeRect(x - pad, y - pad, w + pad * 2, h + pad * 2);
  ctx.strokeStyle = "#7c3aed";
  ctx.lineWidth = Math.max(2, Math.round(3 * scaleX));
  ctx.strokeRect(x - pad, y - pad, w + pad * 2, h + pad * 2);
  ctx.restore();
}

async function capturePage(tab, selection, stillCurrent, { annotate = true, fullPage = true } = {}) {
  const result = [];
  const tabId = tab.id;
  const check = async () => {
    const [active] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
    if (active?.id !== tabId) throw new Error("tab_inactive");
    if (!await stillCurrent()) throw new Error("cancelled");
  };
  const image = async (blob, kind, width, height, reason = "none") => {
    if (blob.size > 6 * 1024 * 1024) return captureFailure(kind, "memory_limit");
    const bytes = await blob.arrayBuffer();
    return {
      kind,
      status: reason === "none" ? "complete" : "partial",
      reason,
      captured_at: (/* @__PURE__ */ new Date()).toISOString(),
      width,
      height,
      bytes: bytes.byteLength,
      sha256: await digest(bytes),
      data_url: await bytesToDataUrl("image/jpeg", bytes),
    };
  };
  const shot = async () => {
    await check();
    const url = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 86 });
    await check();
    return await (await fetch(url)).blob();
  };
  const pageMessage = async (message) => {
    let timer;
    try {
      return await Promise.race([
        chrome.tabs.sendMessage(tabId, message),
        new Promise((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error("capture_failed")), 5e3);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };

  let prepared = false;
  let metrics;
  try {
    await check();
    if (fullPage) {
      prepared = true;
      metrics = await pageMessage({ type: "capture:prepare" }).catch(() => null);
    }
    const viewportBlob = await shot();
    const viewportBitmap = await createImageBitmap(viewportBlob);
    const bitmapWidth = viewportBitmap.width;
    const bitmapHeight = viewportBitmap.height;
    const scaleX = metrics?.width ? bitmapWidth / metrics.width : (selection?.viewport?.width ? bitmapWidth / selection.viewport.width : 1);
    const scaleY = metrics?.height ? bitmapHeight / metrics.height : (selection?.viewport?.height ? bitmapHeight / selection.viewport.height : 1);

    let finalViewportBlob = viewportBlob;
    if (annotate && selection?.viewport_rect) {
      const vpCanvas = new OffscreenCanvas(bitmapWidth, bitmapHeight);
      const vpCtx = vpCanvas.getContext("2d");
      vpCtx.drawImage(viewportBitmap, 0, 0);
      drawHighlight(vpCtx, selection.viewport_rect, scaleX, scaleY);
      finalViewportBlob = await vpCanvas.convertToBlob({ type: "image/jpeg", quality: 0.86 });
    }
    result.push(await image(finalViewportBlob, "viewport", bitmapWidth, bitmapHeight));

    if (!fullPage || !metrics || !metrics.width || !metrics.height) {
      viewportBitmap.close();
      // The page could not be prepared for scrolling, so the whole-page shot was
      // not taken. It is said as a failure: a caller that promised it must know.
      if (fullPage) result.push(captureFailure("full_page", "capture_failed"));
      return result;
    }

    const clip = metrics.clip;
    const tile = clip ?? { left: 0, top: 0, width: metrics.width, height: metrics.height };
    const shellWidth = metrics.width - tile.width;
    const shellHeight = metrics.height - tile.height;
    const width = Math.min(metrics.page_width, 16384 / scaleX - shellWidth);
    const pixelWidth = Math.ceil((width + shellWidth) * scaleX);
    const maxPixelHeight = Math.min(16384, Math.floor(24e6 / pixelWidth));
    const height = Math.min(metrics.page_height, maxPixelHeight / scaleY - shellHeight);
    if (width <= 0 || height <= 0) {
      viewportBitmap.close();
      throw new Error("too_large");
    }
    let reason = width < metrics.page_width || height < metrics.page_height ? "too_large" : "none";
    const canvas = new OffscreenCanvas(pixelWidth, Math.ceil((height + shellHeight) * scaleY));
    const ctx = canvas.getContext("2d");
    try {
      if (clip) {
        const left = clip.left * scaleX, top = clip.top * scaleY;
        const right = (clip.left + clip.width) * scaleX, bottom = (clip.top + clip.height) * scaleY;
        const end = (clip.top + height) * scaleY;
        const band = (x, y, w, h, dx, dy, dh = h) => {
          if (w > 0 && h > 0 && dh > 0) ctx.drawImage(viewportBitmap, x, y, w, h, dx, dy, w, dh);
        };
        band(0, 0, bitmapWidth, top, 0, 0);
        band(0, bottom, bitmapWidth, bitmapHeight - bottom, 0, end);
        for (const [x, w] of [[0, left], [right, bitmapWidth - right]]) {
          band(x, top, w, Math.min(bottom, end) - top, x, top);
          band(x, bottom - 1, w, 1, x, bottom, end - bottom);
        }
      }
    } finally {
      viewportBitmap.close();
    }
    const start = Date.now();
    let tiles = 0;
    for (let y = 0; y < height; y += tile.height) {
      for (let x = 0; x < width; x += tile.width) {
        if (++tiles > 40 || Date.now() - start > 3e4) throw new Error("too_large");
        await check();
        const at = await pageMessage({ type: "capture:scroll", x, y });
        await delay(560);
        const bitmap = await createImageBitmap(await shot());
        try {
          if (at.page_height !== metrics.page_height || at.page_width !== metrics.page_width || at.width !== metrics.width || at.height !== metrics.height || JSON.stringify(at.clip) !== JSON.stringify(clip) || bitmap.width !== bitmapWidth || bitmap.height !== bitmapHeight) throw new Error("page_changed");
          const coveredWidth = Math.min(tile.width, width - x);
          const coveredHeight = Math.min(tile.height, height - y);
          if (!Number.isFinite(at.x) || !Number.isFinite(at.y) || at.x > x || at.y > y || at.x + tile.width < x + coveredWidth || at.y + tile.height < y + coveredHeight) throw new Error("unsupported_scroll");
          const sx = (tile.left + x - at.x) * scaleX;
          const sy = (tile.top + y - at.y) * scaleY;
          ctx.drawImage(bitmap, sx, sy, coveredWidth * scaleX, coveredHeight * scaleY, (tile.left + x) * scaleX, (tile.top + y) * scaleY, coveredWidth * scaleX, coveredHeight * scaleY);
          if (at.nested_scroll) reason = "unsupported_scroll";
        } finally {
          bitmap.close();
        }
      }
    }
    if (annotate && selection?.rect && !clip) {
      drawHighlight(ctx, selection.rect, scaleX, scaleY);
    }
    if (metrics.nested_scroll || !clip && metrics.page_height <= metrics.height && selection?.rect && selection.rect.y + selection.rect.height > metrics.page_height) {
      reason = "unsupported_scroll";
    }
    result.push(await image(await canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 }), "full_page", canvas.width, canvas.height, reason));
  } catch (error) {
    const candidate = error instanceof Error ? error.message : "capture_failed";
    const reason = ["too_large", "page_changed", "tab_inactive", "cancelled", "unsupported_scroll", "memory_limit"].includes(candidate) ? candidate : "capture_failed";
    if (!result.some((item) => item.kind === "viewport")) result.push(captureFailure("viewport", reason));
    if (fullPage && !result.some((item) => item.kind === "full_page")) result.push(captureFailure("full_page", reason));
  } finally {
    if (prepared) await pageMessage({ type: "capture:restore" }).catch(() => {});
  }
  return result;
}

const toDataUrl = (blob) => blobToDataUrl(blob);

// Whether a second try can give the whole-page shot the first one could not: a
// page that settled or answered late. A page too large, a tab the person left
// and a capture out of memory come out the same way again.
const SECOND_TRY = new Set(["page_changed", "capture_failed"]);
const worthAnotherTry = (result) => (Array.isArray(result) ? result : [])
  .some((item) => item?.kind === "full_page" && item?.status === "failed" && SECOND_TRY.has(item.reason));

const webPage = (tab) => Boolean(tab?.id) && /^https?:/.test(tab.url ?? "");
const showsPage = (tab, page) => webPage(tab) && Boolean(page) && String(tab.url).startsWith(page);

/**
 * Which tab shoots the overview of a report: the page its last pick was made
 * on, while that page is open in the window the person is in — in the tab of
 * the pick, or in the tab in front of them when it shows that page. `last` is
 * that pick, `picked` its tab as Chrome holds it now (null when it is gone),
 * `current` the tab in front of the person. Without a pick that names a tab,
 * the tab in front of them stands. `restore` is the tab to bring the person
 * back to, or null when they never left it; a null `tab` comes with the
 * `reason` nothing could be shot.
 */
function overviewTarget({ last = null, current = null, picked = null } = {}) {
  if (!last) return webPage(current) ? { tab: current, restore: null } : { tab: null, restore: null, reason: "no_page" };
  const page = last.selection?.page || last.selection?.url || "";
  const sameWindow = Boolean(picked) && current?.windowId !== undefined && picked.windowId === current.windowId;
  if (sameWindow && showsPage(picked, page)) {
    return { tab: picked, restore: picked.id === current.id ? null : current.id };
  }
  if (showsPage(current, page)) return { tab: current, restore: null };
  const reason = !picked ? "page_closed" : !sameWindow ? "other_window" : "page_moved";
  return { tab: null, restore: null, reason };
}

// A decoded screenshot. `viewport` is the CSS size it was taken at, so bitmap
// pixels map back to element rectangles reported by the content script.
async function decodeCapture(dataUrl, viewport) {
  const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
  const source = { data_url: dataUrl, width: bitmap.width, height: bitmap.height, viewport };
  bitmap.close();
  return source;
}

const clampRect = (rect, source) => {
  const x = Math.max(0, Math.floor(rect.x));
  const y = Math.max(0, Math.floor(rect.y));
  const width = Math.min(source.width, Math.ceil(rect.x + rect.width)) - x;
  const height = Math.min(source.height, Math.ceil(rect.y + rect.height)) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
};

// The picked element's viewport rectangle in bitmap pixels, grown by `pad` CSS px.
function elementRect(selection, source, pad = 0) {
  const rect = selection?.viewport_rect;
  if (!rect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) || rect.width <= 0 || rect.height <= 0 || !source.viewport?.width) return null;
  const scale = source.width / source.viewport.width;
  return { x: (rect.x - pad) * scale, y: (rect.y - pad) * scale, width: (rect.width + pad * 2) * scale, height: (rect.height + pad * 2) * scale };
}

function elementHighlight(selection, source) {
  const rect = elementRect(selection, source);
  return rect ? clampRect(rect, source) : null;
}

// The default image for a picked element: its surroundings, clamped to the screenshot.
function elementCrop(selection, source, { pad = 24, min = 48 } = {}) {
  const whole = { x: 0, y: 0, width: source.width, height: source.height };
  const rect = elementRect(selection, source, pad);
  const clipped = rect ? clampRect(rect, source) : null;
  if (!clipped) return whole;
  const width = Math.min(source.width, Math.max(min, clipped.width));
  const height = Math.min(source.height, Math.max(min, clipped.height));
  return { x: Math.min(clipped.x, source.width - width), y: Math.min(clipped.y, source.height - height), width, height };
}

async function cropImage(source, crop, highlight = null) {
  const bitmap = await createImageBitmap(await (await fetch(source.data_url)).blob());
  const canvas = new OffscreenCanvas(crop.width, crop.height);
  const ctx = canvas.getContext("2d");
  try {
    ctx.drawImage(bitmap, crop.x, crop.y, crop.width, crop.height, 0, 0, crop.width, crop.height);
  } finally {
    bitmap.close();
  }
  // Stroke widths follow the capture scale so the frame looks the same on 1x and 2x screens.
  const scale = source.viewport?.width ? source.width / source.viewport.width : 1;
  if (highlight) drawHighlight(ctx, { ...highlight, x: highlight.x - crop.x, y: highlight.y - crop.y }, scale, scale);
  return toDataUrl(await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 }));
}

export {
  captureFailure,
  capturePage,
  cropImage,
  decodeCapture,
  digest,
  drawHighlight,
  elementCrop,
  elementHighlight,
  overviewTarget,
  worthAnotherTry,
};
