import assert from "node:assert/strict";
import { test } from "node:test";
import { formatSeconds } from "./confirm-sheet.js";
import { DEFAULT_STEPS, stepState } from "./steps.js";

test("steps map to done, current or todo in order", () => {
  assert.deepEqual(stepState(DEFAULT_STEPS, "describe", ["pick"]), ["done", "current", "todo"]);
});

test("done wins over current, and nothing is marked without input", () => {
  assert.deepEqual(stepState(DEFAULT_STEPS, "pick", ["pick"]), ["done", "todo", "todo"]);
  assert.deepEqual(stepState(DEFAULT_STEPS, null, []), ["todo", "todo", "todo"]);
  assert.deepEqual(stepState(DEFAULT_STEPS, "send", ["pick", "describe"]), ["done", "done", "current"]);
});

test("seconds are spoken in plain Korean units", () => {
  assert.equal(formatSeconds(0), "0초");
  assert.equal(formatSeconds(45), "45초");
  assert.equal(formatSeconds(60), "1분");
  assert.equal(formatSeconds(90), "1분 30초");
  assert.equal(formatSeconds(125), "2분 5초");
  assert.equal(formatSeconds(-3), "0초");
});
