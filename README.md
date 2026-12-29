# Tweezer — report web page problems as LangBoard cards

Tweezer is a Chrome side-panel extension for mostly elderly, non-technical users: click the part of a page that needs fixing, describe it by voice or text, confirm, and send it as one card to a LangBoard workspace. Everything the user picks, says, or records is only captured on an explicit click and only sent to the LangBoard server the user (or their administrator) connected. The published item lives at https://chromewebstore.google.com/detail/ipfidfcpmmjbeeejfiidbalbaholffio.

## Features

**End users**

- Three-step flow — 고르기 → 설명하기 → 보내기 — with the big button always leading to the next step.
- On-page picking: banner guidance ("클릭으로 고르거나 드래그로 영역 그리기"), a hover badge, and a pick-confirmation toast; click an element, or drag a rectangle around an area (no element or selector needed). Screenshots are clean (Tweezer UI is hidden while capturing).
- Cropped, annotated screenshots of what was picked ("지금 화면 통째로 담기" captures the whole view); full-page overview on by default (untick to leave it out); optional screen recording (compact WebM, ≤60 s / ≤4 MB, plus a storyboard JPEG) started from the same row as the other pick buttons.
- Voice dictation in the comment box and panel (Chrome's Web Speech API; microphone used only when dictating) and optional spoken read-back of status messages. Chrome shows no microphone prompt inside a side panel, so the first mic press offers "마이크 허용하기", which opens a one-time permission tab; while dictating, a live level meter shows the voice is being heard, the microphone button becomes the stop button (■), and six silent seconds bring a plain hint.
- Quick phrase chips, auto-suggested card title, and a confirm-before-send sheet listing exactly what will be sent (on by default, can be switched off).
- While a report is on its way the whole panel is one picture of the send — the picked shots rise into a paper plane, with the real progress of the three steps (문의 만들기 → 사진 올리기 → 카드에 담기). Right after sending, the "보냈어요!" result card is the only thing on screen, with the form cleared; "새 문의하기" and the header's "초기화면" bring the empty report back; "내가 보낸 문의" lists the last five cards.
- The card shows every photo in its body as well as among its attachments, and carries what was picked — CSS selector, id, role, label, XPath, the page section, position and size, page, comment — as the card's own metadata (`tweezer.*` keys), so the person fixing the page finds the exact spot. Since 0.7.0 the body is drawn as a layout: the request first, the pictures, then one card per pick with its facts in two aligned columns.
- The board chosen in the panel stays chosen: the next report, and the next time the panel opens, go to the board last used on that site, then to the board last used on that LangBoard.
- Sign in once: the LangBoard sign-in is kept on the device (standard OAuth refresh), so Chrome restarts and extension updates no longer ask for it again. 로그아웃 removes it from the device and asks the server to end it too (the production server currently refuses that request — see [docs/security.md](docs/security.md)).
- The title box and the detail box each read as one rounded field with the microphone inside it; the detail box grows with what is typed.
- Auto-save: picked items and typed text survive an accidental panel close (session storage, largest screenshots dropped first near quota).
- Follow-up: "이어서 설명 보내기" appends a dated note to the last card when the server supports description updates.
- One-action start: toolbar click, right-click "Tweezer로 문의하기", or Ctrl/Cmd+Shift+Y opens the panel and starts picking; the toolbar click never closes the panel by accident.
- First-use tour (3 slides), an always-available 도움말 modal, and environment info (browser, OS, screen size, language) attached to every card.

**Accessibility**

- Persistent 큰 글씨 (large text) and 진하게 (high contrast) modes; gentle sound cues.
- ≥44 px targets, visible focus rings, and `aria-live` status announcements.

**Administrators and self-hosters**

- Saved servers with a "서버 확인" check (OAuth discovery), manual address entry, and a zero-typing setup-link page (`setup.html`) carrying the server address, the optional LangBoard web-UI origin for card links, and an optional help phone number shown in the panel. Only https origins are accepted.
- Distribution helpers: build a setup link per server and share it by QR code or e-mail.

**Privacy**

- Nothing is collected in the background; only what the user captures and confirms leaves the device.
- The recording's interaction log stores clicks and field names/lengths only; typed values require an explicit opt-in, and password or secret fields are always redacted.
- No analytics, ads, or trackers; the sign-in stays in the device's extension storage (never Chrome account sync) and the draft in session storage. See [docs/security.md](docs/security.md) for the full privacy policy.

## Install

- **Users**: install from the Chrome Web Store: https://chromewebstore.google.com/detail/ipfidfcpmmjbeeejfiidbalbaholffio (extension ID `ipfidfcpmmjbeeejfiidbalbaholffio`).
- **Developers**: build and load unpacked:

```sh
npm ci
npm run build:extension
```

then `chrome://extensions → Developer mode → Load unpacked → dist/extension`. The manifest key is the store item's public key, so the unpacked build has the same ID as the store install (`ipfdfcpmmjbeeejfiidbalbaholffio`) and setup links work in both; Chrome does not allow the unpacked build and the store install to be enabled at the same time.

## Self-hosting LangBoard

Point Tweezer at your own LangBoard instance instead of the publisher's default (`https://api-langboard.yamon.io`). Requirements:

- **HTTPS only** — the extension rejects non-https origins.
- **OAuth discovery** — `GET /.well-known/oauth-authorization-server/mcp/oauth` must advertise issuer, registration, authorization, and token endpoints on the same origin under `/mcp/oauth`; dynamic public-client registration and PKCE S256 must be enabled. To keep users signed in across Chrome restarts the host must also advertise the `offline_access` scope and the `refresh_token` grant and issue refresh tokens; without them Tweezer asks for a new sign-in whenever the access token has expired.
- **MCP stream** — `/mcp/oauth/stream` is the MCP endpoint Tweezer connects to with the user's access token (board discovery, card creation, `upload_card_attachment` with a request UUID, attachment readback, revision-bound description updates, public card metadata).
- **App endpoints** (connection credential) — the native `connect_app` tool issues a short-lived credential for the signed-in person and lists the boards where the app may create cards, each with the capabilities the board grants the app; Tweezer sends through the app connection only to a board that grants every capability a report needs and keeps the direct flow on any other board. That credential calls `GET /apps/v1/identity`, `GET /apps/v1/boards/{board}/resources`, `POST|GET /apps/v1/boards/{board}/cards`, `POST /apps/v1/boards/{board}/cards/{card}/attachments/{file_key}` and `PUT /apps/v1/boards/{board}/cards/{card}/description` for app-owned cards. On such a card the files and body images go through the app endpoints; the card's public metadata still goes through the signed-in person's own session where that account holds native rights (see [docs/sdk-contract.md](docs/sdk-contract.md)).

Users connect by typing the server address manually, or by pressing **서버 확인** (a discovery-based check that the address really is a LangBoard), or — zero typing — by opening a setup link:

```text
chrome-extension://ipfidfcpmmjbeeejfiidbalbaholffio/setup.html#server=https://api.example.com&ui=https://board.example.com&help=1600-1234
```

`server` (required) is the LangBoard API https origin; `ui` (optional) is the web-UI origin card links open in; `help` (optional) is a phone number shown in the panel. Build one link per server and distribute it by QR code or e-mail.

## For elderly users (3 steps)

1. Click the Tweezer icon (or right-click the page → "Tweezer로 문의하기").
2. Click the spot to fix on the page, or drag a box around it, then talk or tap a ready-made sentence.
3. Check the summary and press 보내기 — the card link appears when it is sent.

## For developers

Node.js 22+, npm, Python 3.

```sh
npm ci
node --test scripts/panel.test.mjs extension/*.test.js
python3 scripts/sync_panel_sdk.py --check
npm run build:extension
python3 scripts/package_extension.py
python3 scripts/build_package.py
python3 scripts/validate_package.py
```

`package_extension.py` produces `dist/extension/` and the store ZIP; `validate_package.py` is a public-data scan that must pass before any commit. `build_package.py` builds the Langboard package with Langboard's own packager. The Langboard SDK is not kept in this repository: `scripts/sdk_artifacts.py` pins the packages the production host builds with — the panel SDK `@langboard/app-panel` 0.2.8-rc.4 and the host runtime 0.1.0-rc.4, which LangBoard vendors in its web UI repository (private: read through the GitHub API with the token of a signed-in `gh`, `GH_TOKEN`), and the Python SDK 0.2.45rc15 from the repository that held everything before — downloads each once into the ignored `dist/sdk/` and checks its digest. The one SDK file the package ships, `panel/sdk/index.mjs`, is a byte-for-byte copy of the panel SDK's module, which `sync_panel_sdk.py` writes and checks. `panel-preview/` runs the built package's panel in a private headless Chrome on a stand-in board page, against the files the production host publishes: `node panel-preview/check.mjs`. Release packaging and store publication are described in [docs/chrome-deployment.md](docs/chrome-deployment.md); the SDK boundary in [docs/sdk-contract.md](docs/sdk-contract.md); the architecture and module ownership in [docs/architecture.md](docs/architecture.md).

Module map:

| Module | Role |
| --- | --- |
| `extension/composer.js` | Panel flow: connect, board pick, payload list, submit, result card, new-report reset. |
| `extension/content.js` | On-page picker (click, or drag a region), banner/badge/toast, comment box with mic and chips, interaction log. |
| `extension/capture.js` | Viewport and full-page capture, cropping, highlight drawing. |
| `extension/base64.js` | File bytes as data URLs (FileReader; the Buffer route under Node tests). |
| `extension/editor.js` | Annotation of picked crops (arrow, pen, crop frame). |
| `extension/langboard.js` | OAuth PKCE with refresh, MCP client, app endpoints, card-description markdown, body images, card metadata. |
| `extension/auth-store.js` | The kept sign-in: `chrome.storage.local` record closed to content scripts, and the lock every panel window renews under. |
| `extension/panel-draft.js` | The frozen draft: files, the evidence each file belongs to, body with images, card metadata, confirm summary. |
| `extension/report-format.js` | The card body: an A2UI layout of the request and of each pick's facts, the pictures between them, plain Markdown as the last resort, under the limit of the path that writes it. |
| `extension/app-card.js` | The finishing writes of an app-owned card — the body with every file as an image, then its own metadata — and what each refusal leaves behind. |
| `extension/board-memory.js` | The board last used on a LangBoard, in all and per site (`chrome.storage.local`). |
| `extension/speech.js` | Dictation (webkitSpeechRecognition) and spoken read-back (speechSynthesis). |
| `extension/mic-permission.js` | One-time microphone permission: state check, permission-tab page logic, result messages. |
| `extension/voice-meter.js` | Level meter drawn while dictating (real microphone levels, or a listening motion). |
| `extension/friendly.js` | Plain-Korean wording: phrases, step labels, error translations. |
| `extension/recorder.js` | Bounded re-encoded screen recording plus storyboard. |
| `extension/server.js` | Saved servers, 서버 확인 discovery check, setup-link parse/build, card links. |
| `extension/persist.js` | Draft auto-save in session storage with quota-aware dropping. |
| `extension/prefs.js` | Accessibility preferences, sound cues. |
| `extension/onboarding.js` | First-use tour and help modal. |
| `extension/steps.js` / `chips.js` / `confirm-sheet.js` | Step tracker, quick phrases, confirm-before-send sheet. |
| `extension/background.js` | Toolbar click, context menu, keyboard shortcut, autostart handoff. |

## Privacy and license

The public privacy policy and security overview is [docs/security.md](docs/security.md). Source is licensed under the LICENSE in the repository root.
