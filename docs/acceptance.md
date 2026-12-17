# Acceptance gates

This repository is the public Tweezer package boundary. It is intentionally independent from FractalOps.

## Complete in this repository

- Langboard package declaration schema 2 with `panels.render`, `cards.create`, `cards.read`, `cards.presentation`, `attachments.write`, and `resources.read`.
- Shared `cards.presentation` capability with `card.presentation.v1` and the `app.tweezer.element_feedback` identity marker.
- Explicit `card_lifecycle` policy for element feedback cards.
- Deterministic package build and public-data scan.
- Purple cursor store icon.
- Public GitHub release asset.

## Extension gates

- `node --test extension/*.test.js`, `npm run build:extension`, `python3 scripts/package_extension.py`, `python3 scripts/build_package.py`, `python3 scripts/validate_package.py` all pass from a clean tree.
- The store ZIP has no manifest `key`; the unpacked build keeps it and shows its own ID.
- The context menu entry, toolbar click and Ctrl/Cmd+Shift+Y open the panel and never close it on a second click; the toolbar click never closes the panel by accident.
- Picking works by click and by dragging a rectangle. A dragged region is captured exactly as drawn with no selector, and the click the browser fires after the drag adds no second item. The full-page overview option is on by default.
- Attachments reach the card: every file is uploaded through `upload_card_attachment` with its request UUID, or through the owning app's attachment endpoint under a stable file key derived from the request UUID and the file's name (an identical retry replays instead of storing a second copy), and a failed upload shows "사진 다시 올리기" on the result card instead of a success message.
- After a send the panel shows the "보냈어요!" card at the top with picks, title and notes cleared. "새 문의하기" and the header's "초기화면" return to an empty report; the latter asks first when something unsent would be lost.
- While dictating, the microphone button is the stop button (a square, labelled "받아쓰기 끝내기").
- 큰 글씨 and 진하게 modes persist across panel reloads; sound cues and voice read-back follow their preferences.
- With no microphone grant yet, the first mic press shows "마이크 허용하기" instead of a failed start; it opens the permission tab, Chrome's own prompt appears there, and after Allow the tab closes and dictation starts in the panel. While listening a level meter moves with the voice, and six silent seconds bring the "목소리가 들리지 않아요" hint, which the first recognized word clears.

## Host gates

- The Langboard administrator installs and approves the release package once, and on each board that should receive the app's cards from everyone enables the app's capabilities and turns on submissions from any signed-in account. Nothing else is per-user: the person only signs in, and Tweezer opens the app connection itself.
- The MV3 extension completes native OAuth PKCE and board discovery through the selected Langboard host, and on a host that offers `connect_app` it lists the boards that receive the app's cards ahead of the account's other boards and sends app-owned cards from one of them without a pasted credential, an approved-site list, or a per-connection web board approval. Of the boards the tool names, only those that grant every capability a report needs are app boards; the others stay listed only as the account's own boards and keep the direct flow. A host without the tool, a failed call, or an empty board list falls back to the direct flow; when `connect_app` answers no board that can be used and no native board is listed either, the panel says "보낼 보드가 없습니다. 관리자가 보드에 Tweezer 앱을 연결하고 권한을 모두 허용했는지 확인해 주세요." (the run on production of 2026-12-17 is recorded below).
- Acceptance in the designated Windows QA Chrome profile must prove: two elements picked on one page (each producing one cropped, annotated JPEG attachment), one comment entered by voice dictation, the confirm-before-send sheet listing every attachment before submission, one created card whose description lists both picks with their comments and selectors plus the environment block, and duplicate-safe retry with expired-session recovery.

## New-flow gates

- The confirm sheet can be switched off in preferences; the default is on.
- "내가 보낸 문의" lists the last five cards with links; the completion card shows the card link honoring the administrator-provided UI origin. Tweezer does not poll card status.
- A follow-up note appends a dated entry to the last card when the host supports description updates, and reports the feature as unavailable when it does not.
- The optional screen recording is a compact WebM (≤60 s, ≤4 MB) with a storyboard JPEG; the interaction log contains field names and lengths only unless the typed-values opt-in is on, and sensitive fields are always redacted.
- Draft auto-save restores picks and typed text after the panel closes; session storage clears when Chrome closes.
- The sign-in is kept: after Chrome is quit and started again the panel reconnects without a login prompt; an access token the host has lost is renewed once and the call goes through; two panel windows never spend one refresh token twice; 로그아웃 sends the revocation request and clears the device copy whether or not the host accepts it (the production host currently answers 400 to a public client — see `docs/security.md`).
- Picking survives an update and a tab change (checked in a real side panel on 2026-12-15): a page that was being picked when the extension was updated gives the person's next click to the page, and once Tweezer is invoked on it again picking works there without reloading it; a web page Tweezer has not been invoked on yet gets "이 페이지는 아직 읽을 수 없어요" with the toolbar icon as the one thing to press, the page keeps the clicks meant for it meanwhile, and the press continues the picking without a second press; Chrome's own pages get "이 페이지는 고를 수 없어요".
- The whole run a reviewer makes was taken in a real side panel against a local Langboard stand-in: sign-in through Chrome's own sign-in window, one element picked, 보내기 and its confirmation, "보냈어요!", and a card on the stand-in with three attachments, eight `tweezer.*` metadata entries and images in its body.
- The same run on an app board was taken in a real side panel on 2026-12-16, against a stand-in with `connect_app` and the app endpoints: after the sign-in the picker listed the app's board first and the account's own board after it; on the app board the panel called `connect_app`, created the card by its site identity with the `app.tweezer.element_feedback` presentation, uploaded three files by file key, read the card and replaced its body, and nothing created, uploaded or edited the card through the native tools; on the account's own board the same panel kept the native flow; the panel holds no credential field and reported no error.
- The choice of path was taken in a real side panel on 2026-12-17, against the same stand-in answering `connect_app` four ways. An open board naming every grant and the same board from a host that names none both went through the app connection; a members board naming every grant, which the account also reaches natively, was listed once and went through the app connection too; an open board and a members board that both lack `attachments.write` were left out of the app boards, so the picker showed that board once as the account's own and the report went through the native tools — card, three uploads, body — with no call to the app endpoints. No run showed a credential field or a panel error.
- On production on 2026-12-17, after the LangBoard releases were deployed and the administrator had installed the package, mapped the app's stage to the board and opened the board, the reviewer account — not an employee, holding no board approval — signed in and sent one report through the extension's own SDK code: the native board list stayed empty and a native call naming the board was refused, `connect_app` named `Tweezer review` with all six grants, the card was created by its site identity as `app.tweezer.element_feedback`, its picture was uploaded with an address and replayed to the same address, the body was replaced against the read revision and read back with the image, a stale revision was refused with 409, and the test card was deleted afterwards.
- The 0.5.1 package that the Chrome Web Store was reviewing was run again on production on the same day, from its own code, after those LangBoard releases were deployed: no board before the web approval, the board after it, a card with its picture, body and metadata, a renewal, the expected refusals outside the board, and a second sign-in with its own approval. Its test card was deleted afterwards too.
- The card body shows every file as an image (each pick's crop, both overview shots, the recording storyboard) at the file address the upload returned, and the card's own metadata holds `tweezer.pick.N` with the selector, position and size of each pick.
- While sending, the panel shows only the sending picture with the real progress of its three steps; right after sending only the result card is on screen until "새 문의하기".
- A failed finishing write leaves the result card with "다시 넣기", and the retry sends no file again and edits nothing that is already on the card.
- A self-hosted setup link (`chrome-extension://…/setup.html#server=…&ui=…&help=…`) opens the setup page, passes the 서버 확인 discovery check for a valid https server, and rejects non-https or non-Langboard addresses.
