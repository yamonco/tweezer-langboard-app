import assert from "node:assert/strict";
import { test } from "node:test";
import { elementCrop, elementHighlight } from "./capture.js";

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
