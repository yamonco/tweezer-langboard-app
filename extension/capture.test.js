import assert from "node:assert/strict";
import { test } from "node:test";
import { elementCrop, elementHighlight, overviewTarget, worthAnotherTry } from "./capture.js";

// A 2x screenshot of a 400×300 CSS viewport.
const source = { width: 800, height: 600, viewport: { width: 400, height: 300 } };

test("a picked element becomes a padded crop and a highlighted frame in bitmap pixels", () => {
  const selection = { viewport_rect: { x: 100, y: 50, width: 80, height: 40 } };
  assert.deepEqual(elementHighlight(selection, source), { x: 200, y: 100, width: 160, height: 80 });
  assert.deepEqual(elementCrop(selection, source), { x: 152, y: 52, width: 256, height: 176 });
});

test("crops stay inside the screenshot for elements at the viewport edge", () => {
  const corner = { viewport_rect: { x: 380, y: 290, width: 40, height: 30 } };
  const crop = elementCrop(corner, source);
  assert.equal(crop.x + crop.width, source.width);
  assert.equal(crop.y + crop.height, source.height);
  assert.deepEqual(elementHighlight(corner, source), { x: 760, y: 580, width: 40, height: 20 });
});

test("a pick without an element rectangle uses the whole screenshot", () => {
  assert.deepEqual(elementCrop({ viewport_rect: null }, source), { x: 0, y: 0, width: 800, height: 600 });
  assert.equal(elementHighlight({ viewport_rect: null }, source), null);
});

// Tabs as Chrome hands them over: an id, the window they are in, and their address.
const tab = (id, url, windowId = 1) => ({ id, windowId, url });
const PAGE = "https://app.example.com/projects";
const pickOn = (tabId, page = PAGE) => ({ tabId, selection: { url: `${page}#top`, page } });

test("the overview is shot in the tab of the last pick, and the person is brought back to their own tab", () => {
  const current = tab(7, "https://langboard.example/board/1");
  const picked = tab(3, `${PAGE}?page=2`);
  assert.deepEqual(overviewTarget({ last: pickOn(3), current, picked }), { tab: picked, restore: 7 });
  // The picked tab already in front of the person: nothing to restore.
  assert.deepEqual(overviewTarget({ last: pickOn(3), current: picked, picked }), { tab: picked, restore: null });
  // The pick's page open in the tab in front of the person: shot there, wherever the pick was made.
  assert.deepEqual(overviewTarget({ last: pickOn(3), current: tab(9, `${PAGE}/`), picked: null }), { tab: tab(9, `${PAGE}/`), restore: null });
});

test("no overview is shot of a page the report is not about, and the reason says which case it was", () => {
  const current = tab(7, "https://langboard.example/board/1");
  // The picked tab is closed.
  assert.deepEqual(overviewTarget({ last: pickOn(3), current, picked: null }), { tab: null, restore: null, reason: "page_closed" });
  // It shows another address now.
  assert.deepEqual(overviewTarget({ last: pickOn(3), current, picked: tab(3, "https://app.example.com/other") }), { tab: null, restore: null, reason: "page_moved" });
  // It sits in another window.
  assert.deepEqual(overviewTarget({ last: pickOn(3), current, picked: tab(3, PAGE, 2) }), { tab: null, restore: null, reason: "other_window" });
});

test("without a pick that names a tab, the tab in front of the person stands, or nothing when it is not a web page", () => {
  const page = tab(7, PAGE);
  assert.deepEqual(overviewTarget({ last: null, current: page, picked: null }), { tab: page, restore: null });
  assert.deepEqual(overviewTarget({ last: null, current: tab(7, "chrome://settings"), picked: null }), { tab: null, restore: null, reason: "no_page" });
  assert.deepEqual(overviewTarget({}), { tab: null, restore: null, reason: "no_page" });
});

test("a second try is worth it only for a page that settled or answered late", () => {
  const failed = (reason) => [{ kind: "viewport", status: "complete" }, { kind: "full_page", status: "failed", reason }];
  assert.equal(worthAnotherTry(failed("page_changed")), true);
  assert.equal(worthAnotherTry(failed("capture_failed")), true);
  // The same page, the same way the person left it, or the same size comes out the same again.
  for (const reason of ["too_large", "tab_inactive", "memory_limit", "cancelled"]) assert.equal(worthAnotherTry(failed(reason)), false, reason);
  assert.equal(worthAnotherTry([{ kind: "viewport", status: "complete" }, { kind: "full_page", status: "partial", reason: "unsupported_scroll" }]), false);
  assert.equal(worthAnotherTry([]), false);
  assert.equal(worthAnotherTry(null), false);
});
