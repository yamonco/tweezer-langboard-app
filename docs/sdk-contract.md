# Langboard SDK contract used by Tweezer

Tweezer has no application server. The browser extension uses two explicit Langboard trust boundaries.

## Human native session

`connectSdk(origin)` performs OAuth authorization-code PKCE through the Langboard native `/mcp/oauth` transport. The SDK validates discovery, dynamic public-client registration, redirect origin, callback state, issuer and access-token presence. The resulting native session provides:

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

The selected page element and two capture records stay in the panel until the operation completes. The current screen and full-page image use the human native attachment action because attachment writes remain user-authorized in Langboard. Each upload is followed by `get_card_bundle` readback using the same filename. A partial or missing readback keeps the draft recoverable and prevents a success message.

Interaction recording uses Chrome `getDisplayMedia` and `MediaRecorder`. The resulting WebM is uploaded through the same native attachment action. The interaction log records timestamps, action types, target tags, field names and non-sensitive values. Password, token, secret and connection-credential values are redacted before card creation.

After creation, the panel polls native `list_project_cards` every 30 seconds with a bounded page and `include_closed=true`. It reads `project_column_name`, `project_column_uid`, archive and workflow fields for display only. Polling never moves a card. A closed or archived card is shown under `닫힌 목록`.

Devtron, FractalOps and a Tweezer-specific server are outside this contract. They are not required to build the extension or run the SDK unit tests.
