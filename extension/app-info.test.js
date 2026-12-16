import assert from "node:assert/strict";
import { test } from "node:test";
import { APP_KEY, APP_NAME, APP_VERSION, ELEMENT_FEEDBACK, elementFeedbackPresentation } from "./app-info.js";

test("Tweezer cards use the shared Langboard presentation contract", () => {
  assert.deepEqual(elementFeedbackPresentation(), {
    version: 1,
    key: `app.${APP_KEY}.${ELEMENT_FEEDBACK}`,
    axis: "type",
    name: "Tweezer feedback",
    description: "Feedback captured from a selected page element by Tweezer.",
    icon: "🟣",
  });
});

test("the presentation key follows the app key and refuses anything but a Langboard app key", () => {
  assert.equal(elementFeedbackPresentation("twizzer").key, "app.twizzer.element_feedback");
  for (const key of ["", "Tweezer", "app.key", "twizzer ", null]) {
    assert.throws(() => elementFeedbackPresentation(key), (error) => error.code === "invalid_connection");
  }
});

test("the extension's own version is a release version", () => {
  assert.match(APP_VERSION, /^\d+\.\d+\.\d+$/);
  assert.equal(APP_NAME, "Tweezer");
});
