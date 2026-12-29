# Tweezer — Privacy Policy & Security

Effective for version 0.7.0 of the Chrome extension "Tweezer".

**한글 요약 (요점 5줄)**

- Tweezer는 여러분이 누른 "담기", "녹화", "마이크" 등의 동작에만 반응해요. 배경에서 아무것도 수집하지 않아요.
- 담은 사진, 의견, 화면 녹화는 오직 여러분이 연결한 LangBoard 서버(기본 주소 또는 자체 호스팅 주소)로만 전송돼요.
- 로그인 정보와 보내기 전 임시 저장 내용은 브라우저 안에만 있어요. 로그인은 이 기기에 유지되고(Chrome을 다시 켜도 다시 로그인하지 않아도 돼요), '로그아웃'을 누르면 곧바로 지워져요. 보내기 전 임시 저장 내용은 Chrome을 닫으면 지워져요.
- 마이크 받아쓰기를 켜면 음성 인식은 Chrome 자체 기능이 처리해요. Tweezer나 LangBoard는 소리를 받지 않아요. 처음에 한 번은 마이크 허용을 위해 작은 탭이 열려요.
- 광고, 분석, 추적 기능은 전혀 없어요. 문의: 아래 GitHub Issues.

This repository is public; this page is also the privacy policy URL registered for the Chrome Web Store item.

## What Tweezer captures, and only when the user asks

Nothing is collected automatically in the background. An action from the user (clicking 담기, 녹화 시작, the microphone, or 보내기) is required before anything is captured.

When the user builds a report, Tweezer prepares:

- **Picked elements** — a cropped screenshot of each element the user clicked, with the Tweezer highlight/annotation drawn on it (JPEG), plus technical metadata: page address, document title, CSS selector, element tag, position and size, and a short text preview of the element. Since 0.7.0 a pick also tells where the element sits: its id, name, role and type, its label and where that label comes from (a `label` or `legend` element, `aria-label`, `aria-labelledby`, `title`, `alt` or placeholder), test id, link target, form, XPath, the path of its parents, the nearest headings and landmarks, the text of the row or list item it belongs to (its buttons and links left out), its classes, states and input rules (such as `maxlength` or `pattern`), how many elements match its selector, the size of the viewport and of the document, and the scroll position. These are what the page itself says about the element; what the user typed into a field is never read.
- **Dragged regions** — a screenshot of the rectangle the user draws on the page with the mouse, plus page address, document title, position and size. A dragged region has no element, selector or text preview; it keeps only the nearest headings and the landmark at the rectangle's center.
- **Comments** — the text the user types, or dictates by voice, for each picked element and for the overall request.
- **Full-page overview** — the current view and a stitched full-page screenshot of the page the picks were made on. This option is on by default; the user can untick it before sending.
- **Optional screen recording** — see the dedicated section below.
- **Environment info** — browser name and version, operating system, screen size, and language, attached to every card.
- **Card body and metadata** — the card shows each photo in its body as well as in its attachment list, and carries the per-pick facts above as the card's own metadata under `tweezer.*` keys — on an app-owned card through the app connection since 0.7.2, elsewhere through the person's own session wherever it may write it; where neither way is open the facts are in the body alone. So whoever fixes the page can find the exact spot. Since 0.7.0 the body is drawn as a layout (A2UI, a JSON description that LangBoard renders) that shows these facts beside each pick; each metadata entry keeps within LangBoard's 4,000-character limit.
- **OAuth sign-in data** — a LangBoard access token and a refresh token obtained through Chrome's sign-in flow, used only to talk to the connected server.
- **App connection data** — the LangBoard app connection that Tweezer opens on the signed-in session right after sign-in answers a short-lived credential, used only to create app-owned cards on the connected server. It is kept in the open panel's memory and never stored or synced.

Tweezer never takes screenshots on its own, and has no scheduled or background capture. The only typing Tweezer observes on the page is the recording interaction log described below — field names and lengths by default, values only on explicit opt-in.

## Where the data goes

Everything the user sends goes to exactly one place: **the LangBoard server the user (or their administrator) explicitly connected**, entered as an HTTPS address. The published default is `https://api-langboard.yamon.io`; an organization can point Tweezer at its own self-hosted server instead. All server communication is HTTPS only.

- The publisher (yamon.io) receives report data only if the user is connected to the publisher's own LangBoard server. Tweezer itself has no other endpoint, no analytics, and no crash reporting.
- Once sent, the report becomes a card in the connected LangBoard workspace, where the **LangBoard server's own privacy policy and access controls** apply. Card visibility, retention, and deletion are managed by that server's administrators.
- The user always sees a confirmation sheet ("이렇게 보내겠어요") listing exactly what will be sent — photos, comments, page address, optional recording — before the card goes out. This confirmation can be turned off in preferences, but is on by default.

## Local data on the device

Tweezer stores data only in Chrome extension storage on the user's device:

- `chrome.storage.local`: the connected server address and a short list of saved servers (address, optional web-UI address, optional help contact line), accessibility and behavior preferences, an optional per-site board memory (hostname → board suggestion only), the board last used on a LangBoard (its id, in all and per site; removed at 로그아웃), recent card links, and the LangBoard sign-in (access token, its expiry time, refresh token, and the client id of this install's registration).
- `chrome.storage.session`: the unsent draft (picked items and typed text, so work survives an accidental panel close). This area is automatically cleared when Chrome closes. Largest screenshots are dropped first if the draft approaches the storage quota.
- The LangBoard app connection credential is not stored at all: it lives only in the open panel's memory and is discarded when the panel closes or the user logs out.

The sign-in is kept in local storage so that it outlives Chrome restarts and extension updates; it is the standard "stay signed in on this device" arrangement. It is not synced through a Chrome account (the refresh token is single-use on LangBoard and is rotated on every use, so a copy on a second device would end the sign-in on both), and the storage area is closed to the picker script that runs inside web pages. Logging out (로그아웃) asks the LangBoard server to end the sign-in (token revocation) before the local copy is removed, and removes the copy whether or not the server agrees — the production server currently refuses that request (see *Retention and deletion*); removing the extension clears everything.

## Third-party processing

- **Voice dictation (optional)** — the microphone button uses Chrome's built-in Web Speech API (`webkitSpeechRecognition`). Audio is processed by **Chrome's own speech service**, under Google's handling for that feature — not by Tweezer, not by LangBoard, and never stored by the extension. Dictation can simply not be used; typing always works.
- **One-time microphone permission** — Chrome never shows its microphone prompt inside a side panel, so the first press of the microphone button offers "마이크 허용하기". It opens the extension's own page (`mic.html`) in a tab; that page opens the microphone for an instant to trigger Chrome's prompt, keeps nothing, and closes itself once the user clicks Allow. The permission can be withdrawn at any time in Chrome's site settings.
- **Level meter** — while dictating, the panel reads the microphone signal on the device to draw the waveform that confirms the voice is being heard. That audio is analysed locally and never stored or sent by the extension.
- **Spoken read-back (optional)** — status messages can be read aloud with the browser's local `speechSynthesis` voices; no audio or text leaves the device for this.
- **Chrome Web Store / Chrome identity** — sign-in uses `chrome.identity` to open the LangBoard OAuth page; the Chrome Web Store itself provides standard install/update services. No other third parties receive data.

## Screen recording specifics

Recording only runs when the user clicks 녹화 시작 and confirms Chrome's own screen-share picker.

- The recording is re-encoded locally to a compact WebM (VP9 or VP8): at most 60 seconds and 4 MB, downscaled to at most 1280 px wide, 8 frames per second, capped bitrate.
- A storyboard JPEG of six key frames with timestamps is attached alongside the video.
- The interaction log records clicks and, for typing, **field name and text length only**. Typed values are included **only** if the user turns on the opt-in preference "녹화 중 입력한 글자도 기록" (off by default). Password or secret fields are always redacted to `[redacted]`, even with the opt-in on.

## Security

- **HTTPS only** — every server address must be an HTTPS origin; non-HTTPS origins are rejected.
- **OAuth 2.0 with PKCE** — authorization-code flow with S256 code challenge, `state` and issuer validation, and dynamic public-client registration. Tweezer holds no client secrets and never asks for a LangBoard password.
- **Token handling** — the access and refresh tokens live only in Chrome extension storage on the device, closed to content scripts, and are transmitted only to the connected LangBoard host over HTTPS. They are never placed in web pages, URLs of other services, or Chrome account sync. The access token is renewed through the standard OAuth refresh grant before it expires. Sign-out asks the host to revoke the refresh token and removes the local copy either way.
- **No remote code** — every script is bundled in the extension package, loaded as MV3 modules under the platform content-security policy; no eval, no remote scripts, no code fetched at runtime.
- **Least privilege** — permissions are requested narrowly and justified per permission on the store listing. The web-accessible setup page only parses a setup link and fills in a server address; it holds no data beyond that.

## Retention and deletion

- Sent reports become cards in the connected LangBoard workspace; they are deleted there (by the user or the workspace administrator) using LangBoard's own card deletion.
- Drafts sit in session storage and disappear when Chrome closes. The sign-in sits in local storage and lasts until 로그아웃, until LangBoard withdraws it, or until the extension is removed.
- 로그아웃 always removes the sign-in from the device. It asks the host to revoke it first, but the production host checked on 2026-12-15 refuses that request for public clients: its revocation endpoint requires a client secret, which a public client does not have (`400 invalid_request`), and its discovery lists only secret-based methods for that endpoint. On that host the server-side token set stays valid until it expires; the access token issued in that check carried a 30-day lifetime. Tweezer sends the standard request only and does not invent a secret to get past the refusal; the correction belongs to LangBoard.
- Preferences, saved servers, site-board memory, and recent card links are removed by uninstalling the extension or clearing extension data from `chrome://extensions`.

## Google API Services User Data Policy — Limited Use

Tweezer's use of information received from Google APIs will adhere to the Chrome Web Store User Data Policy, including the Limited Use requirements. User data is used only to provide and improve Tweezer's single purpose — helping the user report a page problem to their LangBoard workspace — and is never sold, used for advertising, or transferred to data brokers.

## Users

Tweezer is designed for elderly, non-technical users, with large-text and high-contrast modes, ≥44 px touch targets, plain-Korean messages, and voice dictation as an alternative to typing. Tweezer is not directed at children under 13, does not knowingly collect data from children, and contains no age-restricted content.

## Changes

Changes to this policy are tracked in this public repository's history (https://github.com/yamonco/tweezer-langboard-app/commits/main/docs/security.md). Material changes are noted in the extension's store-listing update notes for the affected version.

## Contact

Questions or reports: open an issue at https://github.com/yamonco/tweezer-langboard-app/issues
