# Langboard SDK contract used by Tweezer

Tweezer has no application server. The browser extension uses two explicit Langboard trust boundaries.

## Human native session

`connectSdk(origin)` performs OAuth authorization-code PKCE through the Langboard native `/mcp/oauth` transport. The SDK validates discovery, dynamic public-client registration, redirect origin, callback state, issuer and access-token presence. The scope set follows the host's advertised `scopes_supported`: `mcp:access` alone where it is advertised, otherwise every advertised scope except `offline_access`. The resulting native session provides:

- `listBoards(query)` through `get_projects`
- native card attachment upload through `update_card` with `attachment_upload`
- bounded attachment readback through `get_card_bundle`

Native session mutations are never retried after an unknown response.

## App connection session

The host issues a short-lived connection credential after app approval, board consent and `site` resource selection. Tweezer keeps that credential in the open panel only and sends it only to the Langboard app endpoints:

- `listResources(credential, board)` → `GET /apps/v1/boards/{board}/resources`
- `createAppCard(credential, board, issue)` → `POST /apps/v1/boards/{board}/cards`
- `readAppCard(credential, board, card)` → `GET /apps/v1/boards/{board}/cards/{card}`

The SDK validates the 11-character native IDs, bounded paging, card input, app identity and mutation receipt. The `external_id` remains stable across a retry. A missing creation receipt is an unknown outcome and requires readback before replay.

## App-owned card identity

Langboard owns app-card provenance. `cards.create` records the app key in
`CardAppOwnership` and its audit trail. Display identity uses the shared SDK
`card.presentation.v1` metadata contract. Tweezer sends
`app.tweezer.element_feedback` with the purple `🟣` icon, so Langboard can render
the small app marker before the card title. This metadata is presentation only.
Authorization and ownership remain server-side app records.

## Evidence flow

Every picked element becomes exactly one cropped, annotated JPEG attachment (`tweezer-<request-uuid>-NN.jpg`). The optional overview adds `tweezer-<request-uuid>-viewport.jpg` / `tweezer-<request-uuid>-full_page.jpg` only when the user ticks the overview option. All attachments use the human native `update_card` `attachment_upload` action because attachment writes remain user-authorized in Langboard. Each upload is followed by a `get_card_bundle` readback matching the same filename. A partial or missing readback keeps the draft recoverable and prevents a success message.

The card description is built by `formatPayloadMarkdown`: the user's overall request, then one numbered section per picked element with its comment (quoted), page address and title, CSS selector, position/size and viewport, and the attachment filename it belongs to. The draft freezes at first submit, so a retry sends exactly the same card.

Optional screen recording uses Chrome `getDisplayMedia` plus a local re-encode (`recorder.js`): a compact VP9/VP8 WebM (≤60 s, ≤4 MB, ≤1280 px wide, 8 fps, clamped bitrate) uploaded as `tweezer-<request-uuid>-interaction.webm` together with a storyboard JPEG of six timestamped key frames. The interaction log embedded in the description records timestamps, action types and target tags; typed fields contribute field name and text length only, and values appear only after the user's explicit opt-in. Password, token, secret and connection-credential values are redacted to `[redacted]` even with the opt-in on.

Every card description ends with an environment block: browser name and version, operating system, screen size and language, collected locally from the browser.

A follow-up note ("이어서 설명 보내기") appends a dated note to the last created card only when the host supports description updates through `update_card`; where the host rejects it, the panel reports the feature as unavailable instead of retrying.

Card links shown to the user honor an administrator-provided web-UI origin (`server.js cardLink`, supplied through the setup link's `ui` parameter) and fall back to the API origin's derived UI host. Server addresses are validated up front by the OAuth-discovery check (`verifyServer`): the discovery document at `/.well-known/oauth-authorization-server/mcp/oauth` must name issuer, authorization and token endpoints on the server's own origin.

After creation, the panel polls native `list_project_cards` every 30 seconds with a bounded page and `include_closed=true`. It reads `project_column_name`, `project_column_uid`, archive and workflow fields for display only. Polling never moves a card. A closed or archived card is shown as finished in plain words.

Devtron, FractalOps and a Tweezer-specific server are outside this contract. They are not required to build the extension or run the SDK unit tests.
