// The finishing writes of an app-owned card, with the session passed in: the
// body that shows every stored file as an image, then the card's own metadata.
// No DOM and no chrome APIs; composer.js supplies the session, so what each
// refusal leaves behind runs here in a test.
import { planDescription } from "./app-flow.js";

/**
 * Write the body that shows every file as an image, against the revision of
 * the whole body just read. After a conflict only the initial or the final
 * text may be written once more; anything else is another person's edit and
 * stays untouched. Answers what became of the body: "written", "kept" (it
 * already held this text), "stopped" (another person's edit stays), or
 * "unbound" — the host binds no revision to an app card's body, and the files
 * stay plain attachments there.
 */
export async function writeFinalBody({ session, app, report, finalBody }) {
  const read = () => session.readAppCardDescription(app.token, report.board, report.card);
  const current = await read();
  if (!current) return "unbound";
  let plan = planDescription(current.content, current.revision, { initial: report.description, final: finalBody });
  if (plan.action !== "replace") return plan.action === "done" ? "kept" : "stopped";
  const write = () => session.replaceAppCardDescription(app.token, report.board, report.card, finalBody, plan.expectedRevision);
  try {
    await write();
  } catch (error) {
    if (error?.status !== 409) throw error;
    const reread = await read();
    if (!reread) return "unbound";
    plan = planDescription(reread.content, reread.revision, { initial: report.description, final: finalBody, conflicted: true });
    if (plan.action !== "replace") return plan.action === "done" ? "kept" : "stopped";
    await write();
  }
  return "written";
}

/**
 * The card's own metadata. Through the app connection where the host offers
 * it — the one write that asks nothing of the person's own rights on the
 * board — and, where that way is unknown or refused, through the native
 * session. Answers which way carried it, or "none": the card and its pictures
 * stand then, and only its own facts are missing. A refused app credential is
 * the one failure not covered here: nothing has run, and the caller renews the
 * credential and repeats the whole finish.
 */
export async function writeCardMetadata({ session, app, report, entries }) {
  try {
    await session.saveAppCardMetadata(app.token, report.board, report.card, entries);
    return "app";
  } catch (error) {
    if (error?.code === "app_credential") throw error;
  }
  try {
    await session.saveCardMetadata(report.board, report.card, entries);
    return "native";
  } catch {
    return "none";
  }
}
