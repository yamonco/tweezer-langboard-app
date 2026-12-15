# Langboard SDK contract used by Tweezer

Tweezer has no application server. The browser extension uses two explicit Langboard trust boundaries.

## Human native session

`connectSdk(origin)` performs OAuth authorization-code PKCE through the Langboard native `/mcp/oauth` transport. The SDK validates discovery, dynamic public-client registration, redirect origin, callback state, issuer and access-token presence. The scope set follows the host's advertised `scopes_supported`: `mcp:access` alone where it is advertised, otherwise every advertised scope except `offline_access`. The resulting native session provides:

- `listBoards(query)` through `get_projects`
- native card attachment upload through `upload_card_attachment`, which requires a caller-generated `request_uid`
- bounded attachment readback through `get_card_bundle`

Native session mutations are never retried after an unknown response.

## App connection session

The host issues a short-lived connection credential after app approval, board consent and `site` resource selection. Tweezer keeps that credential in the open panel only and sends it only to the Langboard app endpoints:

- `appIdentity(credential)` → `GET /apps/v1/identity`
- `listResources(credential, board)` → `GET /apps/v1/boards/{board}/resources`
- `createAppCard(credential, board, issue)` → `POST /apps/v1/boards/{board}/cards`
- `readAppCard(credential, board, card)` → `GET /apps/v1/boards/{board}/cards/{card}`
- `uploadAppAttachment(credential, board, card, fileKey, blob, filename)` → `POST /apps/v1/boards/{board}/cards/{card}/attachments/{file_key}`

The SDK validates the 11-character native IDs, bounded paging, card input, app identity and mutation receipts. The `external_id` remains stable across a retry. A missing creation receipt is an unknown outcome and requires readback before replay. The attachment call is multipart (`attachment`, `sha256`, `byte_size`); the host checks the digest and size, answers an already stored `file_key` with the same receipt, and requires the `attachments.write` grant.

These endpoints answer to the connection credential, never to the user's sign-in. A 401 or 403 there is reported as `app_credential` or `app_denied` and never as an expired sign-in session.

## App-owned card identity

Langboard owns app-card provenance. `POST /apps/v1/boards/{board}/cards` records the app key in `CardAppOwnership` and its audit trail. Only this call creates an app-owned card; a card created through the native `create_card` tool is an ordinary user card. Display identity uses the shared SDK `card.presentation.v1` metadata contract. Langboard accepts the presentation key only under the installed app's own key, so Tweezer reads the key from `GET /apps/v1/identity` and sends `app.<app-key>.element_feedback` (`app.tweezer.element_feedback` for the official package) with the purple `🟣` icon. This metadata is presentation only. Authorization and ownership remain server-side app records.

## Evidence flow

A pick is a clicked element or a rectangle the user drags on the page (`tag: "region"`, with position and size only). Each pick becomes exactly one cropped, annotated JPEG attachment (`tweezer-<request-uuid>-NN.jpg`). The overview is on by default and adds `tweezer-<request-uuid>-viewport.jpg` / `tweezer-<request-uuid>-full_page.jpg` when the user leaves the option ticked.

A plain card's files go through the human native `upload_card_attachment` call, because attachment writes remain user-authorized in Langboard; an app-owned card's files go through the owning app's attachment endpoint. Each file carries the request UUID frozen with its draft, so the host replays an identical retry instead of storing a second copy, and the returned attachment uid is the proof of storage. Before a retry the card's attachment list is read back so files the card already has are skipped. When files fail after the card exists, the result card offers "사진 다시 올리기" for exactly the missing files; a partial upload never produces a success message.

The card description is built by `formatPayloadMarkdown`: the user's overall request, then one numbered section per pick with its comment (quoted), page address and title, CSS selector (elements only), position/size and viewport, and the attachment filename it belongs to. The draft freezes at first submit, so an unchanged retry sends exactly the same card.

Optional screen recording uses Chrome `getDisplayMedia` plus a local re-encode (`recorder.js`): a compact VP9/VP8 WebM (≤60 s, ≤4 MB, ≤1280 px wide, 8 fps, clamped bitrate) uploaded as `tweezer-<request-uuid>-interaction.webm` together with a storyboard JPEG of six timestamped key frames. The interaction log embedded in the description records timestamps, action types and target tags; typed fields contribute field name and text length only, and values appear only after the user's explicit opt-in. Password, token, secret and connection-credential values are redacted to `[redacted]` even with the opt-in on.

Every card description ends with an environment block: browser name and version, operating system, screen size and language, collected locally from the browser.

A follow-up note ("이어서 설명 보내기") appends a dated note to the last created card only when the host supports revision-bound description updates through `update_card`; where the host rejects it, the panel reports the feature as unavailable instead of retrying.

Tweezer does not read card status back. After a send the result card shows the card link, and "내가 보낸 문의" keeps the last five links.

Card links shown to the user honor an administrator-provided web-UI origin (`server.js cardLink`, supplied through the setup link's `ui` parameter) and fall back to the API origin's derived UI host. Server addresses are validated up front by the OAuth-discovery check (`verifyServer`): the discovery document at `/.well-known/oauth-authorization-server/mcp/oauth` must name issuer, authorization and token endpoints on the server's own origin.

Devtron, FractalOps and a Tweezer-specific server are outside this contract. They are not required to build the extension or run the SDK unit tests.
