import assert from "node:assert/strict";
import { test } from "node:test";
import { appBoardSupported, appFileKey, dataUrlBytes, isRevision, planDescription, resolveAppResource } from "./app-flow.js";
import { appFileKeyPattern } from "./langboard.js";

const OPEN_BOARD = {
  uid: "Board000001",
  title: "게시판",
  submission_scope: "users",
  resources: [{ uid: "Site0000001", type: "site", external_id: "example.com" }],
};
const MEMBER_BOARD = {
  uid: "Board000002",
  title: "구성원 게시판",
  submission_scope: "members",
  resources: [
    { uid: "Site0000002", type: "site", external_id: "other.example" },
    { uid: "Site0000003", type: "site", external_id: "third.example" },
  ],
};

test("the report names the board's site resource by UID when the host is mapped", () => {
  assert.deepEqual(resolveAppResource(OPEN_BOARD, "example.com"), { resourceUid: "Site0000001" });
  assert.deepEqual(resolveAppResource(MEMBER_BOARD, "other.example"), { resourceUid: "Site0000002" });
});

test("an open board accepts the site by identity, a member board falls back to its first resource", () => {
  assert.deepEqual(resolveAppResource(OPEN_BOARD, "elsewhere.example"), { resourceType: "site", externalResourceId: "elsewhere.example" });
  assert.deepEqual(resolveAppResource(MEMBER_BOARD, "elsewhere.example"), { resourceUid: "Site0000002" });
  // A report picked on no page still names the board's first resource.
  assert.deepEqual(resolveAppResource(OPEN_BOARD, ""), { resourceUid: "Site0000001" });
  // A member board without resources cannot receive the report.
  assert.equal(resolveAppResource({ ...OPEN_BOARD, submission_scope: "members", resources: [] }, "example.com"), null);
  assert.equal(resolveAppResource(null, "example.com"), null);
});

const NEEDED = ["attachments.write", "cards.create", "resources.read"];
const FULL = ["attachments.write", "cards.create", "cards.read", "cards.presentation", "resources.read"];

test("a board that names its grants carries the flow only with every capability it needs", () => {
  // The submission kind does not matter: what the board grants does.
  assert.equal(appBoardSupported({ ...OPEN_BOARD, capabilities: FULL }, NEEDED), true);
  assert.equal(appBoardSupported({ ...MEMBER_BOARD, capabilities: FULL }, NEEDED), true);
  // A board that takes the card but not its files would fail the report halfway.
  assert.equal(appBoardSupported({ ...OPEN_BOARD, capabilities: ["cards.create", "resources.read"] }, NEEDED), false);
  assert.equal(appBoardSupported({ ...MEMBER_BOARD, capabilities: ["attachments.write", "cards.create"] }, NEEDED), false);
  assert.equal(appBoardSupported({ ...OPEN_BOARD, capabilities: [] }, NEEDED), false);
  // A grant list left out is the host that names no grants.
  assert.equal(appBoardSupported({ ...OPEN_BOARD, capabilities: undefined }, NEEDED), true);
  // Nothing needed, nothing refused.
  assert.equal(appBoardSupported({ ...OPEN_BOARD, capabilities: [] }, []), true);
});

test("a board of a host that names no grants is trusted only when opened to every account", () => {
  assert.equal(appBoardSupported(OPEN_BOARD, NEEDED), true);
  assert.equal(appBoardSupported(MEMBER_BOARD, NEEDED), false);
  assert.equal(appBoardSupported(null, NEEDED), false);
});

test("the file key is stable, pattern-safe and unique per file", () => {
  const key = appFileKey("11111111-1111-4111-8111-111111111111", "tweezer-1-01.jpg", 0);
  assert.equal(key, "11111111-1111-4111-8111-111111111111-1-tweezer-1-01.jpg");
  assert.match(key, appFileKeyPattern);
  // The identical retry derives the identical key.
  assert.equal(appFileKey("11111111-1111-4111-8111-111111111111", "tweezer-1-01.jpg", 0), key);
  // The position keeps two files of the same name apart.
  assert.notEqual(appFileKey("req", "shot.jpg", 0), appFileKey("req", "shot.jpg", 1));
  assert.notEqual(appFileKey("req-a", "shot.jpg", 0), appFileKey("req-b", "shot.jpg", 0));
  for (const [request, name, index] of [
    ["", "이상한 이름.png", 0],
    ["11111111-1111-4111-8111-111111111111", "...leading", 4],
    [null, "", 0],
    ["req", `${"이름".repeat(200)}.jpg`, 9],
  ]) {
    const key = appFileKey(request, name, index);
    assert.match(key, appFileKeyPattern, key);
    assert.ok(key.length <= 128, key);
  }
});

test("the description plan writes once, skips a finished body and never touches a foreign edit", () => {
  const initial = "본문";
  const final = "본문과 사진";
  // Still the initial body: write the final text against the revision just read.
  assert.deepEqual(planDescription(initial, "a".repeat(64), { initial, final }), { action: "replace", expectedRevision: "a".repeat(64) });
  // Already final: nothing to do.
  assert.deepEqual(planDescription(final, "a".repeat(64), { initial, final }), { action: "done" });
  // After a conflict, the initial body may be written once more, against the fresh revision.
  assert.deepEqual(planDescription(initial, "b".repeat(64), { initial, final, conflicted: true }), { action: "replace", expectedRevision: "b".repeat(64) });
  // A body somebody else wrote stays untouched.
  assert.deepEqual(planDescription("다른 사람이 쓴 본문", "c".repeat(64), { initial, final, conflicted: true }), { action: "stop" });
});

test("isRevision asks for 64 hexadecimal characters", () => {
  assert.equal(isRevision("a".repeat(64)), true);
  assert.equal(isRevision("A".repeat(64)), true);
  for (const value of ["a".repeat(63), "g".repeat(64), "", null, 5]) assert.equal(isRevision(value), false);
});

test("dataUrlBytes decodes the base64 payload of a data URL", () => {
  assert.deepEqual([...dataUrlBytes("data:image/jpeg;base64,AAEC")], [0, 1, 2]);
  const bytes = dataUrlBytes("data:video/webm;base64,QUJDRA==");
  assert.equal(Buffer.from(bytes).toString(), "ABCD");
});
