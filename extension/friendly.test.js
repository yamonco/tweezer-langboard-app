import assert from "node:assert/strict";
import { test } from "node:test";

import {
  QUICK_PHRASES,
  STEPS,
  currentStep,
  describeBrowser,
  describeSend,
  describeShortfall,
  friendlyError,
  suggestTitle,
} from "./friendly.js";

const fail = (message, extra = {}) => Object.assign(new Error(message), extra);

const MAC_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const EDGE_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.2903.86";
const ANDROID_UA = "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.43 Mobile Safari/537.36";
const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const LINUX_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36";

test("QUICK_PHRASES offers short, jargon-free Korean phrases", () => {
  assert.ok(Object.isFrozen(QUICK_PHRASES));
  for (const key of ["element", "request"]) {
    const phrases = QUICK_PHRASES[key];
    assert.ok(phrases.length >= 5 && phrases.length <= 6, `${key} has 5-6 phrases`);
    assert.ok(Object.isFrozen(phrases), `${key} list is frozen`);
    for (const phrase of phrases) {
      assert.equal(typeof phrase, "string");
      assert.ok(phrase.length >= 4 && phrase.length <= 24, `short phrase: ${phrase}`);
      assert.ok(!/[A-Za-z]/.test(phrase), `no English jargon: ${phrase}`);
    }
  }
});

test("STEPS names the three stages an elderly user understands", () => {
  assert.deepEqual([...STEPS], [
    { id: "pick", label: "고르기" },
    { id: "describe", label: "설명하기" },
    { id: "send", label: "보내기" },
  ]);
  assert.ok(Object.isFrozen(STEPS) && STEPS.every((step) => Object.isFrozen(step)));
});

test("friendlyError translates known failures into plain Korean", () => {
  const langboard = (message, extra) => fail(message, { name: "LangboardError", ...extra });
  const internet = { title: "인터넷이 끊겼어요", hint: "와이파이나 인터넷을 다시 연결한 뒤 눌러 주세요." };
  const login = { title: "로그인이 풀렸어요", hint: "다시 로그인하면 하던 일을 이어갈 수 있어요." };
  const forbidden = { title: "이 문의를 보낼 수 없어요", hint: "관리자에게 문의해 주세요." };
  const notFound = { title: "주소를 찾지 못했어요", hint: "LangBoard 주소를 다시 확인해 주세요." };
  const tooBig = { title: "내용이 너무 커요", hint: "영상을 더 짧게 녹화하거나 전체 화면 사진을 빼고 다시 보내 주세요." };
  const busy = { title: "잠시 후 다시 시도해 주세요", hint: "LangBoard가 많이 바쁘니 1분 뒤에 다시 눌러 주세요." };
  const resting = { title: "LangBoard가 잠시 쉬고 있어요", hint: "1분 뒤에 다시 눌러 주세요." };
  const badAddress = { title: "LangBoard 주소가 아니에요", hint: "주소를 다시 확인하거나 관리자에게 문의해 주세요." };
  const cannotConnect = { title: "LangBoard에 연결하지 못했어요", hint: "주소를 다시 확인하고 인터넷이 연결돼 있는지 봐 주세요." };
  const recording = { title: "화면 기록을 시작하지 못했어요", hint: "화면 공유 창이 뜨면 '공유'를 눌러 주세요. 계속 안 되면 사진으로만 보내 주세요." };
  const featureMissing = { title: "이 LangBoard에서는 쓸 수 없는 기능이에요", hint: "관리자에게 문의해 주세요." };
  // Only the icon press is asked for: a panel that is picking continues by itself once it is pressed.
  const cannotReadPage = { title: "이 페이지는 아직 읽을 수 없어요", hint: "주소창 옆의 Tweezer 아이콘을 한 번 눌러 주세요." };
  const chromePage = { title: "이 페이지는 고를 수 없어요", hint: "Chrome의 설정 화면에서는 고를 수 없어요. 일반 웹 페이지를 열어 주세요." };
  const photoFailed = { title: "화면 사진을 찍지 못했어요", hint: "페이지를 조금 스크롤한 뒤 다시 눌러 주세요." };
  const reconnect = { title: "연결이 끊겼어요", hint: "Tweezer 아이콘을 눌러 패널을 다시 열어 주세요." };
  const cases = [
    // [label, error, options, expected]
    ["no error at all", null, {}, { title: "문제가 생겼어요", hint: "다시 한 번 눌러 주세요." }],
    ["undefined error", undefined, {}, { title: "문제가 생겼어요", hint: "다시 한 번 눌러 주세요." }],
    ["explicit offline", new Error("anything"), { offline: true }, internet],
    ["Failed to fetch", new Error("Failed to fetch"), { offline: false }, internet],
    ["NetworkError name", fail("NetworkError when attempting to fetch resource.", { name: "NetworkError" }), { offline: false }, internet],
    // auth_expired must beat the generic 403 status handling.
    ["auth_expired with 403", langboard("Your Langboard session expired. Sign in again.", { code: "auth_expired", status: 403 }), {}, login],
    ["bare 401 status", langboard("Langboard returned HTTP 401.", { code: "http_error", status: 401 }), {}, login],
    ["403 without auth code", langboard("Langboard returned HTTP 403.", { code: "http_error", status: 403 }), {}, forbidden],
    ["404 status", langboard("Langboard returned HTTP 404.", { code: "http_error", status: 404 }), {}, notFound],
    ["too_large code", langboard("Attachment too large.", { code: "too_large" }), {}, tooBig],
    ["unsupported_type code", langboard("Video attachments are unsupported_type.", { code: "unsupported_type" }), {}, tooBig],
    ["413 from an upload", langboard("Langboard returned HTTP 413.", { code: "http_error", status: 413 }), {}, tooBig],
    ["size wording in message", new Error("Card description exceeds the message length limit."), {}, tooBig],
    ["429 status", langboard("Langboard returned HTTP 429.", { code: "http_error", status: 429 }), {}, busy],
    ["500 status", langboard("Langboard returned HTTP 500.", { code: "http_error", status: 500 }), {}, resting],
    ["503 status", langboard("Langboard returned HTTP 503.", { code: "http_error", status: 503 }), {}, resting],
    ["oauth_contract beats generic 400 copy", langboard("Langboard returned HTTP 400.", { code: "oauth_contract", status: 400 }), {}, badAddress],
    ["discovery wording", new Error("Invalid issuer in discovery document"), {}, badAddress],
    ["unreachable code", langboard("Langboard could not be reached.", { code: "unreachable" }), {}, cannotConnect],
    ["today's network_error code", langboard("Langboard could not be reached.", { code: "network_error" }), {}, cannotConnect],
    ["not_supported code", langboard("Screen recording is unavailable here.", { code: "not_supported" }), {}, recording],
    ["display media wording", new Error("Display media is not available."), {}, recording],
    ["permission dismissed wording", new Error("Permission dismissed by the user."), {}, recording],
    ["MediaRecorder wording", new Error("Failed to construct 'MediaRecorder'."), {}, recording],
    ["NotAllowedError name", fail("The user has exited the share screen.", { name: "NotAllowedError" }), {}, recording],
    ["unsupported code", langboard("This host does not offer app cards.", { code: "unsupported" }), {}, featureMissing],
    ["activeTab wording", new Error("Either the '<all_urls>' or 'activeTab' permission is required."), {}, cannotReadPage],
    // Wordings checked against Chrome 159 on 2026-12-15. They tell a web page Tweezer
    // has not been invoked on yet, which one press of the icon unlocks, from Chrome's
    // own pages, which can never be picked.
    ["a web page without access, as Chrome words it", new Error("Cannot access contents of the page. Extension manifest must request permission to access the respective host."), {}, cannotReadPage],
    ["Chrome's own page, as Chrome words it", new Error("Cannot access a chrome:// URL"), {}, chromePage],
    ["Chrome's own page, older wording", new Error('Cannot access contents of url "chrome://settings/". Extension manifest must request permission to access the respective host.'), {}, chromePage],
    // A capture hiccup is never mistaken for a permission or upload problem.
    ["tab_inactive is not a permission problem", new Error("tab_inactive"), {}, { title: "페이지가 바뀌었어요", hint: "원래 페이지로 돌아가 다시 골라 주세요." }],
    ["page_changed", new Error("page_changed"), {}, { title: "페이지가 달라졌어요", hint: "다시 골라 주세요." }],
    ["unsupported_scroll", new Error("unsupported_scroll"), {}, photoFailed],
    ["capture too_large is a photo problem", new Error("too_large"), {}, photoFailed],
    ["memory_limit", new Error("memory_limit"), {}, photoFailed],
    ["capture_failed", new Error("capture_failed"), {}, photoFailed],
    ["message port closed", new Error("The message port closed before a response was received."), {}, reconnect],
    ["receiving end does not exist", new Error("Could not establish connection. Receiving end does not exist."), {}, reconnect],
    ["user rejected", new Error("The user rejected the request."), {}, { title: "취소했어요", hint: "" }],
    ["capture cancelled", new Error("cancelled"), {}, { title: "취소했어요", hint: "" }],
    ["AbortError name", fail("The user aborted a request.", { name: "AbortError" }), {}, { title: "취소했어요", hint: "" }],
    ["unknown Korean message passes through", new Error("음성 인식을 시작하지 못했어요"), {}, { title: "문제가 생겼어요", hint: "다시 한 번 눌러 주세요. 계속 안 되면 관리자에게 문의해 주세요.", detail: "음성 인식을 시작하지 못했어요" }],
    ["unknown English message keeps a detail", new Error("Something else went wrong."), {}, { title: "문제가 생겼어요", hint: "다시 한 번 눌러 주세요. 계속 안 되면 관리자에게 문의해 주세요.", detail: "Something else went wrong." }],
  ];
  for (const [label, error, options, expected] of cases) {
    assert.deepEqual(friendlyError(error, options), expected, label);
  }
});

test("friendlyError keeps a raw short detail only for unknown errors", () => {
  const known = friendlyError(new Error("tab_inactive"));
  assert.ok(!("detail" in known), "known errors carry no detail");
  const long = friendlyError(new Error("가".repeat(300)));
  assert.equal(long.detail.length, 160);
  assert.equal(long.title, "문제가 생겼어요");
  const bare = friendlyError("tab_inactive");
  assert.equal(bare.title, "페이지가 바뀌었어요");
});

test("suggestTitle leads with the user's own words when there is a comment", () => {
  const cases = [
    [{ firstComment: "버튼이 안 눌려요. 옆의 버튼도 그래요", pageTitle: "홈" }, "버튼이 안 눌려요."],
    [{ firstComment: "글자가 작아요! 더 키워 주세요", pageTitle: "설정" }, "글자가 작아요!"],
    [{ firstComment: "저장을 눌렀습니다 그런데 화면이 그대로예요", pageTitle: "메모" }, "저장을 눌렀습니다"],
    [{ firstComment: "여기가 이상해요 그리고 여기도 이상해요", pageTitle: "목록" }, "여기가 이상해요"],
    [{ firstComment: "로그인 화면에서 멈췄어요?" }, "로그인 화면에서 멈췄어요?"],
    [{ firstComment: "안 눌러져요" }, "안 눌러져요"],
    [{ firstComment: "버튼이 안\n눌려요.\t나머지는 괜찮아요" }, "버튼이 안 눌려요."],
    [{ firstComment: "   " }, "고칠 부분"],
    [{ pageTitle: "로그인 페이지" }, "로그인 페이지에서 고칠 부분"],
    [{ pageTitle: "   ", host: "example.com" }, "example.com에서 고칠 부분"],
    [{ pageTitle: "홈", host: "example.com" }, "홈에서 고칠 부분"],
    [{}, "고칠 부분"],
  ];
  for (const [input, expected] of cases) {
    assert.equal(suggestTitle(input), expected, JSON.stringify(input));
  }
});

test("suggestTitle never returns empty, long, or multiline text", () => {
  assert.equal(suggestTitle({ firstComment: "가".repeat(100) }).length, 60);
  assert.equal(suggestTitle({ firstComment: "버튼\u0007이 안 눌려요" }), "버튼 이 안 눌려요");
  for (const weird of [null, "", "  \n\t ", "\u0007"]) {
    const title = suggestTitle({ firstComment: weird });
    assert.ok(title.length > 0 && title.length <= 60, `usable title for ${JSON.stringify(weird)}`);
    assert.ok(!/[\n\r]/.test(title));
  }
});

test("currentStep follows pick, describe, send", () => {
  const cases = [
    [{}, "pick"],
    [{ items: 0, title: "제목" }, "pick"],
    [{ items: [], title: "제목" }, "pick"],
    [{ picking: true }, "pick"],
    [{ items: 2 }, "describe"],
    [{ items: [{}], title: "" }, "describe"],
    [{ items: 1, title: "   " }, "describe"],
    [{ items: 2, title: "버튼이 안 눌려요" }, "send"],
    [{ items: [{}], title: "제목" }, "send"],
  ];
  for (const [input, expected] of cases) assert.equal(currentStep(input), expected);
});

test("an app connection failure points at the administrator's setup, not at the sign-in", () => {
  const expired = friendlyError(fail("rejected", { code: "app_credential", status: 401 }));
  assert.equal(expired.title, "Tweezer 앱 연결이 끊겼어요");
  assert.doesNotMatch(expired.hint, /로그인/);
  for (const code of ["app_denied", "missing_connection_credential"]) {
    const denied = friendlyError(fail("denied", { code, status: 403 }));
    assert.equal(denied.title, "이 게시판은 앱 소유 문의가 준비되지 않았어요");
    assert.match(denied.hint, /관리자/);
  }
  // A sign-in expiry keeps its own wording so the panel still asks for a new login.
  assert.equal(friendlyError(fail("expired", { code: "auth_expired", status: 401 })).title, "로그인이 풀렸어요");
});

test("describeBrowser names the browser, system and screen plainly", () => {
  const cases = [
    [MAC_UA, {}, { name: "Chrome", version: "131", os: "macOS", text: "Chrome 131 · macOS" }],
    [MAC_UA, { viewport: "1512×982", language: "ko-KR" }, { name: "Chrome", version: "131", os: "macOS", text: "Chrome 131 · macOS · 화면 1512×982 · 한국어" }],
    [MAC_UA, { viewport: { width: 1512, height: 982 }, language: "en-US" }, { name: "Chrome", version: "131", os: "macOS", text: "Chrome 131 · macOS · 화면 1512×982 · en-US" }],
    [EDGE_UA, {}, { name: "Edge", version: "131", os: "Windows", text: "Edge 131 · Windows" }],
    [ANDROID_UA, {}, { name: "Chrome", version: "120", os: "Android", text: "Chrome 120 · Android" }],
    [IPHONE_UA, {}, { name: "Chrome", version: "", os: "iOS", text: "Chrome · iOS" }],
    [LINUX_UA, {}, { name: "Chrome", version: "125", os: "Linux", text: "Chrome 125 · Linux" }],
    ["", {}, { name: "Chrome", version: "", os: "기타", text: "Chrome · 기타" }],
  ];
  for (const [ua, options, expected] of cases) assert.deepEqual(describeBrowser(ua, options), expected);
});

test("describeSend lists what is sent, in a fixed order", () => {
  const rows = describeSend({
    items: [{ comment: "여기가 이상해요" }, { comment: "   " }],
    files: [
      { filename: "tweezer-x-01.jpg", data_url: `data:image/jpeg;base64,${"A".repeat(16)}`, label: "1번 요소" },
      { filename: "tweezer-x-02.jpg", data_url: `data:image/jpeg;base64,${"A".repeat(16)}`, label: "2번 요소" },
    ],
    overview: true,
    recording: { duration_ms: 12345, bytes: 2200009 },
    flowLog: true,
    browserText: "Chrome 131 · macOS",
    pageTitle: "홈 화면",
    pageUrl: "https://example.com/home",
  });
  assert.deepEqual(rows, [
    "고른 곳 2개의 사진",
    "그중 1개에 내가 쓴 설명",
    "페이지 주소와 이름",
    "전체 화면 사진",
    "화면 영상 (12초, 2.1MB)",
    "누른 곳의 기록 (입력한 글자는 포함되지 않아요)",
    "브라우저 정보: Chrome 131 · macOS",
  ]);
});

test("describeSend sizes use KB below one megabyte and MB above", () => {
  assert.deepEqual(describeSend({ recording: { duration_ms: 5000, bytes: 655360 } }), ["화면 영상 (5초, 640KB)"]);
  assert.deepEqual(describeSend({ recording: { duration_ms: 8000, bytes: 1048576 } }), ["화면 영상 (8초, 1.0MB)"]);
  assert.deepEqual(describeSend({ recording: { duration_ms: 8000 } }), ["화면 영상 (8초)"]);
  assert.deepEqual(describeSend({ recording: { duration_ms: 0, bytes: 0 } }), []);
});

test("describeSend estimates a clip's size from its data URL when bytes are unknown", () => {
  const webm = { filename: "tweezer-x-interaction.webm", data_url: `data:video/webm;base64,${"A".repeat(8192)}`, label: "화면 녹화" };
  assert.deepEqual(describeSend({ recording: { duration_ms: 8000 }, files: [webm] }), ["화면 영상 (8초, 6KB)"]);
  assert.deepEqual(describeSend({ files: [webm] }), ["화면 영상 (6KB)"]);
});

test("describeSend counts only real images and omits rows that do not apply", () => {
  assert.deepEqual(describeSend({}), []);
  assert.deepEqual(describeSend({ browserText: "   ", pageTitle: "  " }), []);
  assert.deepEqual(describeSend({ items: [{ comment: "여기요" }] }), ["고른 곳 1개의 사진", "그중 1개에 내가 쓴 설명"]);
  assert.deepEqual(describeSend({ items: [{}], files: [{ filename: "a.jpg", data_url: "" }] }), ["고른 곳 1개의 사진"]);
  assert.deepEqual(describeSend({ files: [{ filename: "a.jpg", data_url: `data:image/jpeg;base64,${"A".repeat(8)}` }] }), ["고른 곳 1개의 사진"]);
  const jpg = (name) => ({ filename: name, data_url: `data:image/jpeg;base64,${"A".repeat(8)}` });
  assert.deepEqual(describeSend({ items: [{}], files: [jpg("a.jpg"), jpg("b.jpg"), jpg("c.jpg")] }), ["고른 곳 1개의 사진"]);
});

test("the result card says what went out short, in plain words, and nothing when all is on the card", () => {
  assert.deepEqual(describeShortfall({}), []);
  assert.deepEqual(describeShortfall({ overviewMissed: [], body: "written" }), []);
  assert.deepEqual(describeShortfall({ overviewMissed: [{ kind: "full_page", reason: "too_large" }] }), ["전체 화면 사진을 담지 못했어요. 페이지가 너무 커요."]);
  // Both shots missed for one reason are said once; two reasons are both named.
  assert.deepEqual(describeShortfall({ overviewMissed: [{ kind: "viewport", reason: "page_closed" }, { kind: "full_page", reason: "page_closed" }] }), ["현재 화면·전체 화면 사진을 담지 못했어요. 고른 페이지가 닫혔어요."]);
  assert.deepEqual(describeShortfall({ overviewMissed: [{ kind: "full_page", reason: "capture_failed" }, { kind: "viewport", reason: "no_page" }] }), ["전체 화면·현재 화면 사진을 담지 못했어요. 페이지가 응답하지 않았어요, 고른 페이지를 찾지 못했어요."]);
  // A reason this build does not know is still said.
  assert.deepEqual(describeShortfall({ overviewMissed: [{ kind: "full_page", reason: "from_the_future" }] }), ["전체 화면 사진을 담지 못했어요. 찍지 못했어요."]);
  assert.deepEqual(describeShortfall({ overviewMissed: "not a list" }), []);
  // The files are on the card but the body could not be changed to show them.
  for (const body of ["stopped", "unbound"]) {
    assert.deepEqual(describeShortfall({ body }), ["사진을 카드 본문에 넣지 못했어요. 카드의 첨부 파일에서 볼 수 있어요."]);
  }
  assert.deepEqual(describeShortfall({ body: "kept" }), []);
});
