import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { APP_CAPABILITIES, APP_KEY, APP_NAME, APP_VERSION, ELEMENT_FEEDBACK, elementFeedbackPresentation } from "./app-info.js";

test("the app package declares every capability a board must grant for one report", () => {
  // The package is what the administrator approves; the panel asks a board for no more than that.
  const { capabilities } = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")).declaration;
  for (const capability of APP_CAPABILITIES) assert.equal(capabilities.includes(capability), true, capability);
  // The card's own display identity and its evidence are part of what a report sends.
  assert.equal(APP_CAPABILITIES.includes("cards.presentation"), true);
  assert.equal(APP_CAPABILITIES.includes("attachments.write"), true);
});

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
