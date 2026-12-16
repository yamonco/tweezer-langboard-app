# Tweezer architecture

Tweezer is a browser projection of a Langboard app. It has no application server and owns no user, board, card, or attachment data.

## Context map

| Context | Owns | Boundary |
| --- | --- | --- |
| Page capture | Element selection by click or dragged region, page metadata, viewport and full-page image capture, on-page comment box, interaction log | Chrome MV3 content script (`content.js`, `capture.js`) |
| Feedback composer | Draft feedback, picked items, board choice, submission reconciliation, confirm-before-send sheet | Side-panel UI (`composer.js` plus flow modules `steps.js`, `chips.js`, `confirm-sheet.js`) |
| Panel services | Voice dictation and read-back (`speech.js`), one-time microphone permission (`mic-permission.js`, `mic.html`), level meter (`voice-meter.js`), recording (`recorder.js`), file-to-data-URL conversion (`base64.js`), draft auto-save (`persist.js`), preferences (`prefs.js`), tour/help (`onboarding.js`), server registry and setup links (`server.js`), plain wording (`friendly.js`) | Side-panel modules behind the composer |
| Langboard host | Identity, OAuth, board visibility, app approval, resource consent, card authority, attachment authority | Native OAuth and Langboard SDK contracts (`langboard.js`) |

The browser translates page language into the Langboard `element_feedback` card contract once in the composer. The host remains authoritative for authorization and durable state.

## Ubiquitous language

- **Board** means a Langboard project UID.
- **Site resource** means a site resource the host has attached to a board.
- **App card** means a card created through the Langboard app connection contract.
- **Pick** means one captured page element with its cropped screenshot, comment and metadata.
- **Confirm sheet** means the pre-send recap listing every attachment.
- **Site mapping** means a hostname-to-board UID suggestion stored in Chrome local storage.
- **Setup link** means a `chrome-extension://…/setup.html#server=…` link built from an installed ID.

OAuth access and the app connection have separate owners. OAuth discovers boards and invokes native user actions; right after a sign-in — fresh or restored — the same session opens the app connection through the native `connect_app` tool, which names the boards that receive the app's cards for this account. The sign-in (access token, refresh token, client id) is kept in `chrome.storage.local` through `auth-store.js`, closed to content scripts and renewed under a Web Lock shared by every panel window (`LangboardSession.renew`), so it outlives Chrome restarts; the app connection's credential stays in the open panel's memory only and is never written to storage, and the unsent draft stays in session storage.

The page script is injected when a pick starts, and Chrome leaves a copy of it in the page when the extension is updated or reloaded. Such a copy can no longer reach the panel, so it retires on the first event it sees: it takes down its banner, pins and comment box and stops handling events, and the copy injected afterwards has the page to itself (`detached` in `extension/content.js`). Page access comes from `activeTab`, which every update and every change of tab takes away until Tweezer is invoked on the tab again. A tab without access hides its address, so the panel tries to arm it and reads Chrome's answer instead of judging by the address; the toolbar press is reported to an open panel by the worker (`tweezer:invoked`) so that picking waiting there continues by itself.

## Change ownership

Page selection, capture and interaction-log changes belong in `extension/content.js` or `extension/capture.js`. Langboard protocol validation and retries belong in `extension/langboard.js`. Draft state and user-facing flow belong in `extension/composer.js`; wording lives in `extension/friendly.js`, flow widgets beside it, panel services in their own modules. Entry points (toolbar, context menu, shortcut) belong in `extension/background.js`. Package metadata belongs to `manifest.json` and the package scripts. Cross-context behavior requires a focused contract test beside the owning module.
