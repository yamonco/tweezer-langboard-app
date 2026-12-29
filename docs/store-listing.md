# Chrome Web Store listing — Tweezer 0.7.2

Ready-to-paste material for the existing public item
`ipfdfcpmmjbeeejfiidbalbaholffio`
(https://chromewebstore.google.com/detail/ipfidfcpmmjbeeejfiidbalbaholffio).
Listing language 한국어, category 워크플로 및 계획. The store package ready for
upload is `dist/tweezer-chrome-0.7.2-store.zip` (no manifest key — the store
keeps the existing ID); its listing copy is the one submitted with 0.6.0. Only
claim what the code does; see the facts in [security](security.md).

0.5.1 was submitted for review on 2026-12-16 and passed it; it was the live
version from 2026-12-17. The 0.6.0 package — the first version that needs no
visit to LangBoard's web page, with its server side and its reviewer run done on
production (section 7) — was uploaded and submitted for review on 2026-12-17
with the Korean description of section 2, set to publish by itself once the
review passes. It passed and is the live version since 2026-12-18.

0.6.1 changes only the icons: `dist/tweezer-chrome-0.6.1-store.zip`, SHA-256
`52e9310688f4e30f54503eefcbca02b654d7fa82c632e79949d19617dfec2fa3`, with
`extension/icon-128.png` as the store listing icon and the same listing copy as
0.6.0. It was uploaded and submitted for review on 2026-12-18, set to publish by
itself; until it passes, 0.6.0 stays live.

0.6.2 carries the same icons and fixes the board list: the panel offered every
board the account is a member of, including those where its role is read-only or
lets it create a card but not finish one. Since 0.6.2 it offers only the boards
where the signed-in account's role lets a whole report land (`card_write` and
`card_update`, or every action) and the boards that take the app's cards.
`dist/tweezer-chrome-0.6.2-store.zip`, SHA-256
`507d9844926b95b46aaaf0f55db49004e021e32182976e4b230dc42347e6aaac`, took the
place of the 0.6.1 draft on 2026-12-18, after that draft's review was
cancelled, and was submitted for review with the same listing icon and the test
instructions of that day. It passed and is the live version: the public listing
names 0.6.2, updated 2026-12-18.

0.7.0 makes the card say where each pick is. Every pick now carries what names
it and where it sits — its id, CSS selector, role, label, test id, XPath, the
page section and landmark around it, the row or list item it belongs to, its
size and place on the page — and the card shows it as a tidy layout: the
request first, the pictures, then one card per pick with its facts in two
aligned columns, and the environment at the end. It also keeps the board chosen
in the panel: the report after "새 문의하기" and the next time the panel opens
go to the board last used, where before the panel could fall back to the first
board of the list. 0.7.0 went out as a QA build only and was not uploaded.
0.7.1 is that and one more thing: a pick's XPath is written to be pasted as
it is. `dist/tweezer-chrome-0.7.1-store.zip`, SHA-256
`c2039ca994c7ac40b95db28d11f6192ac0379230d3b3fa743b7b909bd1269a6f`, was built
on 2026-12-22 with the listing icon and copy of 0.6.2 and the test instructions
saved on 2026-12-18, and was uploaded to the existing item and submitted for
review that day, set to publish by itself; until it passes, 0.6.2 stays live.
0.7.2 keeps a card whole: a follow-up note no longer cuts a card of several
picks short, a long report keeps every fact when it goes through the app
connection, the card's own facts of each pick are written through that
connection too, and when the full-page picture cannot be taken the result says
so instead of leaving it out. `dist/tweezer-chrome-0.7.2-store.zip`, SHA-256
`ac3d1473010ab48a1883ae9f4908321fbcce51b9b918e442ceac80be11a809bc`, was built
on 2026-12-29 with the listing copy, icon and permissions of 0.7.1, uploaded to
the existing item and submitted for review that day, set to publish by itself.
Until it passes, 0.7.1 stays live.

## 1. Summary (manifest description, max 132 characters)

Korean (70 chars):

> 웹 페이지에서 고칠 곳을 클릭해 담고, 말로 설명하고, 확인 후 LangBoard 카드로 보내는 어르신 친화적 문제 보고 도구

English (123 chars, for an English locale variant):

> Pick the problem spot on a page, describe it by voice or text, and send it as a LangBoard card after a simple confirmation.

## 2. Detailed description (max 16,000 characters)

### Korean (기본)

**웹 페이지의 문제, 딱 세 단계로 보내세요**

1. **고르기** — 페이지에서 고치고 싶은 곳을 클릭하거나 마우스로 드래그해 영역을 그리세요. 고른 곳이 사진으로 담겨요.
2. **설명하기** — 마이크 버튼을 누르고 말하거나, 글로 적거나, 자주 쓰는 말 버튼을 눌러요.
3. **보내기** — 무엇을 보내는지 한눈에 확인하고 보내기만 누르면 끝!

**이런 분들을 위해 만들었어요**

- 컴퓨터가 익숙하지 않은 어르신 사용자
- 글자 입력이 어려워 말로 설명하고 싶은 분
- 관리자에게 웹 화면 문제를 자주 알려야 하는 분

**주요 기능**

- **말로 설명**: 페이지 위 의견 입력창과 화면의 마이크 버튼으로 말하면 글이 써져요. 듣는 동안 버튼이 ■(끝내기) 버튼으로 바뀌고 목소리 파형이 보여요. 상태 메시지를 소리로 읽어 주는 기능도 있어요. 음성 인식은 Chrome 자체 기능을 사용하며, 사용할 때만 마이크가 필요해요.
- **자주 쓰는 말**: "여기가 잘 안 보여요" 같은 문장을 한 번 눌러 넣을 수 있어요.
- **제목 자동 완성**: 페이지와 첫 의견을 바탕으로 카드 제목을 먼저 만들어 드려요. 안 적어도 돼요.
- **보내기 전 확인**: 사진, 의견, 페이지 주소, (선택한) 화면 녹화가 무엇인지 보내기 전에 모두 보여 줘요.
- **보냈어요 확인**: 보내면 화면 맨 위에 '보냈어요!'와 카드 링크가 바로 보이고, '새 문의하기'로 깔끔하게 다음 문의를 시작해요. '내가 보낸 문의'에서 최근 보낸 카드를 다시 열 수 있어요.
- **자동 저장**: 실수로 패널을 닫아도 담은 사진과 적은 글이 남아 있어요.
- **한 번만 로그인**: 로그인은 이 기기에 유지돼요. Chrome을 다시 켜도, 확장이 업데이트돼도 다시 로그인하지 않아도 돼요.
- **로그인하면 바로 보드 선택**: Tweezer 카드를 받는 게시판이 목록 맨 위에 바로 나와요. LangBoard 웹 페이지에 들어가 승인할 필요가 없어요.
- **카드에 바로 보이는 사진**: 보낸 사진은 첨부 파일뿐 아니라 카드 글 속에도 바로 보여요. 고른 곳의 위치와 선택자도 카드 정보에 함께 남아 고치는 사람이 바로 찾을 수 있어요.
- **보내는 동안 한눈에**: 보내는 동안 패널 전체가 보내는 그림으로 바뀌고 진행 상황을 보여줘요. 보낸 뒤에는 결과 화면만 깔끔하게 남아요.
- **화면 녹화 (선택)**: '영상 남기기' 버튼 하나로 문제 상황을 최대 60초, 4MB 크기의 압축 WebM으로 담아 함께 보낼 수 있어요. 기본 설정으로는 입력한 글자 내용은 기록하지 않아요.
- **전체 화면 사진**: 고른 곳뿐 아니라 전체 화면 사진도 기본으로 함께 보내요 (보내기 전에 체크를 해제하면 뺄 수 있어요).
- **초기화면**: 맨 위의 '초기화면' 버튼으로 언제든 처음 화면으로 돌아올 수 있어요. 보내지 않은 내용이 있으면 먼저 물어봐요.
- **한 번에 시작**: 오른쪽 클릭 메뉴 "Tweezer로 문의하기" 또는 단축키(Ctrl/Cmd+Shift+Y)를 누르면 바로 고르기로 시작해요.
- **큰 글씨 · 진하게 · 소리 신호**: 환경 설정에서 언제든 켜고 끌 수 있어요. 버튼과 글자는 크고 단순해요.

**어디로 보내요?**

보고 내용은 사용자가 연결한 LangBoard 서버로만 보내집니다. 기본 주소는 https://api-langboard.yamon.io 이며, 조직이 자체 서버를 쓰면 그 주소로 보내세요. Tweezer는 그 외 어디에도 데이터를 전송하지 않습니다. 로그인 정보는 이 기기 안에만 보관되며 '로그아웃'을 누르면 지워집니다. 보내기 전 임시 저장 내용은 Chrome을 닫으면 지워집니다.

**자체 서버 설치 (셀프 호스팅)**

LangBoard를 직접 운영하는 조직은 아래 주소 형식의 설치 링크를 사용자에게 보내 주세요. 사용자는 링크를 눌러 서버 주소를 확인(서버 확인)만 하면 시작할 수 있습니다.

> chrome-extension://ipfidfcpmmjbeeejfiidbalbaholffio/setup.html#server=https://api.example.com&ui=https://board.example.com&help=1600-1234

`server`는 LangBoard API HTTPS 주소, `ui`는 카드 링크가 열릴 LangBoard 웹 주소(선택), `help`는 패널에 표시할 도움말 전화번호(선택)입니다. https 주소만 받습니다.

**개인정보**

배경에서 수집하는 것은 없습니다. 여러분이 담기·녹화·마이크를 눌렀을 때만 담고, 확인 화면에 보인 것만 보냅니다. 광고·분석·추적 코드는 없습니다. 개인정보 처리 방침: https://github.com/yamonco/tweezer-langboard-app/blob/main/docs/security.md

**관리자에게**

보드 연결, 권한 부여, 배포(설치 링크·QR·이메일) 방법은 저장소의 README를 참고하세요: https://github.com/yamonco/tweezer-langboard-app

### English (for the English listing locale)

**Report a web page problem in three steps**

1. **Pick** — click the spot on the page that needs fixing; it is captured as a screenshot.
2. **Describe** — dictate with the microphone, type, or tap a ready-made phrase.
3. **Send** — check the confirmation sheet that shows exactly what goes out, then press Send.

Tweezer is built for elderly, non-technical users: large-text and high-contrast modes, big buttons, plain-Korean messages, an optional voice read-back of status messages, and a first-use tour. The big button always leads to the next step.

Highlights: sign in once and stay signed in on this device, voice dictation (Chrome's built-in speech service; microphone is only needed when you use it), photos shown right inside the card body with the position of each pick stored with the card, a full-panel picture of the send while it is on its way, quick phrase chips, an auto-suggested card title, reassuring "sent" screen with the card link, "my recent requests" status in plain words, auto-save of picks and typed text if the panel closes, optional screen recording (compact WebM, max 60 s / 4 MB; typed values are not recorded unless you opt in), right-click menu and Ctrl/Cmd+Shift+Y shortcut to start immediately, and environment info (browser, OS, screen size, language) attached to every report.

**Where it goes**: reports are sent only to the LangBoard server the user connected — the publisher's default (https://api-langboard.yamon.io) or an organization's self-hosted server. Tweezer transmits nothing anywhere else. The sign-in stays on this device until the user logs out; the unsent draft stays in the browser's session storage and clears when Chrome closes.

**Self-hosting**: distribute this setup link to your users; they press it and confirm the server address, no typing needed. Parameters: `server` (LangBoard API HTTPS origin, required), `ui` (web-UI origin used for card links, optional), `help` (help phone number shown in the panel, optional); https only.

> chrome-extension://ipfidfcpmmjbeeejfiidbalbaholffio/setup.html#server=https://api.example.com&ui=https://board.example.com&help=1600-1234

**Privacy**: nothing is collected in the background; only what you capture and confirm is sent, and only to your connected server. No analytics, ads, or trackers. Privacy policy: https://github.com/yamonco/tweezer-langboard-app/blob/main/docs/security.md

**Administrators**: see the repository README (https://github.com/yamonco/tweezer-langboard-app) for server requirements, board grants, and distribution via setup links, QR codes, or e-mail.

## 3. Single-purpose description (English, max 1,000 characters)

> Tweezer has a single purpose: to let a user report a problem on a web page to their LangBoard workspace. When the user clicks the extension, Tweezer lets them select page elements, attach cropped screenshots of those elements (plus optional full-page overview, screen recording, and voice-dictated comments), describe the problem, and send it as one card to the LangBoard server the user explicitly connected in HTTPS. It stores the server address, user preferences, and the unsent draft locally, and signs the user in to that server with OAuth. It does nothing else: no background monitoring, no data collection from pages the user has not reported, and no communication with any server other than the connected LangBoard origin.

## 4. Permission justifications (English, paste one per permission)

**activeTab** — Granted on the user's click. It lets Tweezer capture the visible tab (chrome.tabs.captureVisibleTab) and inject the on-page picker into the tab the user is reporting from. Access is temporary, limited to the tab the user acted on, and never runs on its own.

**scripting** — Injects Tweezer's on-page picker and comment box (content.js) into the active tab when the user starts a report. Injection happens only after the user's click and only into the tab being reported.

**sidePanel** — Tweezer's entire user interface (pick, describe, confirm, send) lives in a Chrome side panel, which stays visible next to the page being reported.

**identity** — chrome.identity.getRedirectURL and launchWebAuthFlow run the OAuth sign-in to the user's LangBoard server, so the user never types a password into Tweezer.

**storage** — chrome.storage.local keeps the connected server address, saved servers, accessibility preferences, an optional site-to-board suggestion, recent card links, and the LangBoard sign-in (access token, refresh token, client id) so the user stays signed in on this device across Chrome restarts; it is not synced to a Chrome account and is removed on 로그아웃. chrome.storage.session keeps the unsent draft so work survives an accidental panel close; it is cleared when Chrome closes.

**contextMenus** — Adds the right-click menu entry "Tweezer로 문의하기" so users can start a report on the current page with one action instead of finding the toolbar icon.

**Optional host permission (https://*/*, requested per origin)** — Tweezer declares host permissions as optional and requests one origin at a time: when the user signs in, it asks for https://<the LangBoard origin they entered>/* so the extension can call that server over HTTPS (OAuth discovery, sign-in, card creation, attachments). The user grants it per server; no access to any other site is requested, and the page being reported is covered by activeTab.

**Web-accessible setup page (setup.html/setup.js/setup.css)** — Exposes only the zero-typing setup page to https pages, so administrators can distribute a chrome-extension://…​/setup.html#server=…&ui=…&help=… link; the page reads those link parameters, checks the server with an HTTPS discovery request, and fills in the connect form. It stores nothing beyond the server address and holds no user data.

## 5. Data usage disclosures (Privacy practices tab)

Check exactly these data types:

| Category | Why |
| --- | --- |
| Website content | Picked-element screenshots, page address and title, CSS selector, element text preview, and the optional full-page overview and screen recording are the report itself. |
| User activity | The optional recording's interaction log (clicks; field names and text lengths only — typed values only after an explicit opt-in, sensitive fields always redacted). |
| Authentication information | The OAuth access and refresh tokens for the user's LangBoard sign-in, kept in the extension's local storage on the device (not synced) and sent only to the connected server; removed on 로그아웃, which first asks the server to revoke them. |

Do not check health, financial, personal communications, or any other category.

The dashboard form asks nothing more per category (as of 2026-12-16 it shows the data-type checkboxes and the certifications only). Check the three Limited Use certifications (the disclosures in docs/security.md back all of them).

The permission justifications on that tab must follow the code, not an earlier version: the `storage` text in section 4 is the one that matches the sign-in kept in `chrome.storage.local` (the dashboard still carried the older wording, which put the access token in `chrome.storage.session`, until it was corrected on 2026-12-16).

## 6. Privacy policy URL

`https://github.com/yamonco/tweezer-langboard-app/blob/main/docs/security.md`
(already configured in the dashboard; the repository is public and the document doubles as the security overview).

## 7. Test instructions (dashboard → 액세스 → 테스트 안내)

The dashboard holds three fields there: 사용자 이름 (100 characters), 비밀번호 (100 characters) and 추가 안내 (500 characters). Google's own text on that page asks for the test account's credentials and steps whenever sign-in is needed, and says the details stay confidential and are used only for review. The credentials are typed into the dashboard and never written into this repository. The steps saved on 2026-12-16 were the 0.5.1 ones; the steps below replace them with the 0.6.0 upload.

The account is a sign-in made for reviewers, not anybody's working account:

- an e-mail/password sign-in, because the LangBoard sign-in page offers "Sign in with Email & Password" — no account that is SSO-only, no second factor, no mail confirmation at sign-in. That sign-in sends the browser straight back to the panel in a browser with no LangBoard session (checked on 2026-12-16);
- not an employee of the server: LangBoard classifies it as `external`. Since 0.6.0 that makes no difference. The board created for review accepts Tweezer's cards from every signed-in account, so the reviewer's own sign-in is enough: no page of LangBoard's web interface is opened, and nothing is approved there;
- a member of the board created for review, named `Tweezer review` below, so the reviewer can open the created card on LangBoard's web page. The submission itself does not depend on that membership;
- kept for as long as the item is listed, because every later update is reviewed again.

With 0.6.0 the panel asks LangBoard at sign-in which boards accept Tweezer's cards and lists them first, so the board is chosen inside the panel. The panel's labels are Korean only.

The steps were run on production on 2026-12-17 by that account through the extension's own SDK code, after LangBoard's releases that add `connect_app` and open submissions were deployed and the administrator had installed the package, mapped the app's stage to the board and opened the board ([catalog-release.md](catalog-release.md)). The sign-in sent the browser straight back to the panel. No page of LangBoard's web interface was opened: the native board list stayed empty and a native call that named the board was refused. `connect_app` named `Tweezer review` as open to every account with all six grants. The report created its card as `app.tweezer.element_feedback` by naming its site, a second send of the same report replayed to the same card, its picture was uploaded with an address and a second upload replayed to the same address, the card body was replaced against the revision just read and read back with the image, a stale revision was refused with 409, and the test card was then deleted.

추가 안내 (449 characters):

> Use the LangBoard username and password above.
> 1. Open https://example.com, click the Tweezer icon (or the puzzle menu).
> 2. Panel: "Langboard로 로그인", then "Sign in with Email & Password".
> 3. Panel: "고치고 싶은 곳 고르기", click any element on the page, then "보내기" twice. A card appears.
> 4. Optional: the card is in the board https://langboard.yamon.io/board/73JphWnD39g (sign in with the same account).
> Nothing needs to be approved on the LangBoard web page.

The 0.6.0 submission went out on 2026-12-17 with the 0.5.1 steps saved on 2026-12-16 still in the dashboard — its "수정" control did not answer the browser automation that uploaded the package. That 494-character text still led a reviewer through 0.6.0 — the board is already listed where it says "No boards yet: expected", the web approval page still saves, and the panel then sends the card — and 0.6.0 passed review with it. The text above was saved on 2026-12-18 with the 0.6.1 upload, which was submitted for review right after; the account fields were left as they were.

## 8. Reviewer notes (paste into "Notes for reviewers", English)

Tweezer is a client for a LangBoard server. Sign-in uses OAuth on the LangBoard origin the user connects to, so a full end-to-end run needs an account on that server; one is provided under 액세스 → 테스트 안내 (section 7).

Testable without an account:

- Install from the ZIP and open the side panel. The connect form shows the default server https://api-langboard.yamon.io. A first-use tour (3 slides) and a help modal are available; preferences (large text, high contrast, sounds, voice read-back, confirm-before-send, recording value opt-in) can be toggled freely.
- The setup page chrome-extension://<installed-id>/setup.html#server=https://api-langboard.yamon.io parses the link parameters, runs an HTTPS server check against the origin's OAuth discovery endpoint, and fills the form — no sign-in needed to see it work; an invalid or non-https address is rejected with a plain message.
- The context menu entry and the Ctrl/Cmd+Shift+Y shortcut open the panel; no network request is made to any page content.
- Verify no background activity: no scheduled capture, no requests to third parties, no analytics (inspect the service worker and network traffic).

For the full flow (pick → comment → confirm → card), an account on a LangBoard server is required; the reviewer account under 액세스 → 테스트 안내 is given for the publisher's server. Since 0.6.0 no page of LangBoard's web interface is part of the flow: at sign-in the extension asks LangBoard which boards accept its cards and lists them first, and the reviewer's own sign-in is enough to send — no board approval, no client connection to pick. After sign-in, picking works on any http/https page; the confirmation sheet lists every attachment before sending, and the created card is visible in the board the reviewer picked.

Voice: the first press of a microphone button shows "마이크 허용하기" instead of starting — Chrome never displays its microphone prompt inside a side panel. Pressing it opens a tab with Chrome's own permission prompt; after Allow, the tab closes and dictation starts in the panel with a live level meter. Deny the prompt to see the plain-language instruction instead.

The extension sends data only to the connected LangBoard origin over HTTPS; see the privacy policy at https://github.com/yamonco/tweezer-langboard-app/blob/main/docs/security.md.

## 9. Listing field checklist (dashboard)

- Language: 한국어 (primary listing); optionally add an English variant with the English description above.
- Category: 워크플로 및 계획 (unchanged).
- Summary: the Korean line in section 1 (fits the 132-character limit).
- Detailed description: section 2 (fits the 16,000-character limit).
- Screenshots: 1–5 at 1280×800 (or 640×400), showing the actual experience, for example: (1) picking an element with the on-page banner and comment box, (2) the panel with quick phrase chips and the big step button, (3) the confirm-before-send sheet, (4) the 보냈어요 completion screen with the card link, (5) 큰 글씨/진하게 on. Screenshots and recordings of web pages count as handling user data — the privacy policy and the disclosures in section 5 must stay in place. The five images submitted with 0.4.0 are kept in `docs/store-screenshots/` (`tweezer-0.1.jpg` … `tweezer-0.5.jpg`, 1280×800, rendered against a demo shop page — no real customer data).
- Icons/logo: 0.6.1 brings the new full-color app icon. Upload `extension/icon-128.png` (128×128 PNG, SHA-256 `120ad30d97faf9f75b447f7076bf446510f686ef884fab70e7b6a3d870fc1305`) as the store listing icon; `dist/tweezer-chrome-0.6.1-store.zip` carries the same icon at 16, 32, 48 and 128 px. 0.6.0 went out with the previous icon.
- Distribution: keep the item public on the same listing; no new regions or pricing changes.
- Version notes: summarize the 0.4.0 features (voice input, accessibility modes, confirm sheet, auto-save, self-hosting setup links, optimized recording); 0.4.1 added the one-time microphone permission from the panel, a live level meter while dictating, and a hint when nothing is heard. 0.4.2 fixes photos not reaching the card on current LangBoard servers, adds drag-to-select regions, a stop button while dictating, the result card at the top right after sending, and a 초기화면 button. 0.5.0 keeps you signed in on this device across Chrome restarts, shows every photo right in the card body, records where each pick was on the page with the card, turns the panel into a picture of the send while it is on its way, leaves only the result on screen after sending, and gives the title and detail boxes a cleaner single-field look with the microphone inside. 0.5.1 fixes picking right after an extension update. 0.6.0 lists the boards that accept Tweezer's cards right after sign-in, so nobody has to open LangBoard's web page or approve a connection first: pick a board in the panel and send. 0.6.2 offers only the boards where your own account can send a report. 0.7.1 shows where each pick is on the page (its id, selector, role, label and place) in a tidier card, and keeps the board you chose for your next report.
