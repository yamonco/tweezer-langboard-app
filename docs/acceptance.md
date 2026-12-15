# Acceptance gates

This repository is the public Tweezer package boundary. It is intentionally independent from FractalOps.

## Complete in this repository

- Langboard package declaration schema 2 with `panels.render`, `cards.create`, `cards.read`, and `resources.read`.
- Shared `cards.presentation` capability with `card.presentation.v1` and the `app.tweezer.element_feedback` identity marker.
- Explicit `card_lifecycle` policy for element feedback cards.
- Deterministic package build and public-data scan.
- Purple cursor store icon.
- Public GitHub release asset.

## Extension gates

- `node --test extension/*.test.js`, `npm run build:extension`, `python3 scripts/package_extension.py`, `python3 scripts/validate_package.py` all pass from a clean tree.
- The store ZIP has no manifest `key`; the unpacked build keeps it and shows its own ID.
- The context menu entry, toolbar click and Ctrl/Cmd+Shift+Y open the panel and never close it on a second click; the toolbar click never closes the panel by accident.
- 큰 글씨 and 진하게 modes persist across panel reloads; sound cues and voice read-back follow their preferences.
- With no microphone grant yet, the first mic press shows "마이크 허용하기" instead of a failed start; it opens the permission tab, Chrome's own prompt appears there, and after Allow the tab closes and dictation starts in the panel. While listening a level meter moves with the voice, and six silent seconds bring the "목소리가 들리지 않아요" hint, which the first recognized word clears.

## Host gates

- Langboard administrator installs and approves the release package.
- A board administrator grants the declared capabilities and selects a `site` resource.
- The MV3 extension completes native OAuth PKCE and board discovery through the selected Langboard host.
- Acceptance in the designated Windows QA Chrome profile must prove: two elements picked on one page (each producing one cropped, annotated JPEG attachment), one comment entered by voice dictation, the confirm-before-send sheet listing every attachment before submission, one created card whose description lists both picks with their comments and selectors plus the environment block, and duplicate-safe retry with expired-session recovery.

## New-flow gates

- The confirm sheet can be switched off in preferences; the default is on.
- "내가 보낸 문의" shows the card status in plain words; the completion screen shows the card link honoring the administrator-provided UI origin.
- A follow-up note appends a dated entry to the last card when the host supports description updates, and reports the feature as unavailable when it does not.
- The optional screen recording is a compact WebM (≤60 s, ≤4 MB) with a storyboard JPEG; the interaction log contains field names and lengths only unless the typed-values opt-in is on, and sensitive fields are always redacted.
- Draft auto-save restores picks and typed text after the panel closes; session storage clears when Chrome closes.
- A self-hosted setup link (`chrome-extension://…/setup.html#server=…&ui=…&help=…`) opens the setup page, passes the 서버 확인 discovery check for a valid https server, and rejects non-https or non-Langboard addresses.
