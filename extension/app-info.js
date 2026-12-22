// What this extension is, in the terms Langboard knows it by. The Langboard
// client (langboard.js) stays app-agnostic and receives these values from here.
import { LangboardError } from "./langboard.js";

export const APP_NAME = "Tweezer";
export const APP_VERSION = "0.7.0";
// The key of the installed Langboard app package this extension connects as.
export const APP_KEY = "tweezer";
// The card type of a Tweezer report, as the app package declares it.
export const ELEMENT_FEEDBACK = "element_feedback";
// What a board has to grant the app for one report to go through the app
// connection from its first request to its last: create the card with its
// presentation, read the card, attach the evidence, name the resource.
export const APP_CAPABILITIES = Object.freeze([
  "attachments.write",
  "cards.create",
  "cards.presentation",
  "cards.read",
  "resources.read",
]);
// The heading a follow-up note gets inside a card body.
export const NOTE_HEADING = "## 추가 설명";

const CARD_PRESENTATION = Object.freeze({
  version: 1,
  key: `app.${APP_KEY}.${ELEMENT_FEEDBACK}`,
  axis: "type",
  name: "Tweezer feedback",
  description: "Feedback captured from a selected page element by Tweezer.",
  icon: "🟣",
});

const appKeyPattern = /^[a-z][a-z0-9_-]{0,31}$/;

/**
 * Display identity of a Tweezer card. Langboard only accepts a presentation
 * key under the installed app's own key, so the marker follows the app key the
 * connection reports instead of a name baked into the extension.
 */
export function elementFeedbackPresentation(appKey = APP_KEY) {
  if (typeof appKey !== "string" || appKeyPattern.test(appKey) === false) {
    throw new LangboardError("The app connection reported an invalid app key.", { code: "invalid_connection" });
  }
  return { ...CARD_PRESENTATION, key: `app.${appKey}.${ELEMENT_FEEDBACK}` };
}
