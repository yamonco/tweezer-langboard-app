# Tweezer architecture

Tweezer is a browser projection of a Langboard app. It has no application server and owns no user, board, card, or attachment data.

## Context map

| Context | Owns | Boundary |
| --- | --- | --- |
| Page capture | Element selection, page metadata, viewport and full-page image capture | Chrome MV3 content script and capture module |
| Feedback composer | Draft feedback, selected board, site-to-board memory, submission reconciliation | Side-panel UI and `LangboardSession` |
| Langboard host | Identity, OAuth, board visibility, app approval, resource consent, card authority, attachment authority | Native OAuth and Langboard SDK contracts |

The browser translates page language into the Langboard `element_feedback` card contract once in the composer. The host remains authoritative for authorization and durable state.

## Ubiquitous language

- **Board** means a Langboard project UID.
- **Site resource** means a host-approved site resource UID selected for a board.
- **App card** means a card created through the Langboard app connection contract.
- **Current screen** means the viewport capture.
- **Full page** means the stitched document capture.
- **Site mapping** means a hostname-to-board UID suggestion stored in Chrome local storage.

OAuth access and app-connection credentials have separate owners. OAuth discovers boards and invokes native user actions. The app connection reads approved resources and creates app-owned cards. The panel keeps both credentials in memory only.

## Change ownership

Page selection and capture changes belong in `extension/content.js` or `extension/capture.js`. Langboard protocol validation and retries belong in `extension/langboard.js`. Draft state and user-facing flow belong in `extension/composer.js`. Package metadata belongs in `manifest.json` and the package scripts. Cross-context behavior requires a focused contract test beside the owning module.
