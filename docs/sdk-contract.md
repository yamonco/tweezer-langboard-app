# Langboard SDK contract used by Tweezer

Tweezer has no application server. The browser extension uses two explicit Langboard trust boundaries.

## Human native session

`connectSdk(origin)` performs OAuth authorization-code PKCE through the Langboard native `/mcp/oauth` transport. The client module carries nothing of this extension: the app names it to the host once with `identifyClient(name, version)`, which becomes the MCP client information and the OAuth registration name, and passes its own card type, presentation and note heading into every call. The SDK validates discovery, dynamic public-client registration, redirect origin, callback state, issuer and access-token presence. The scope set follows the host's advertised `scopes_supported`: `mcp:access` alone where it is advertised, otherwise every advertised scope. `offline_access` is added, and the client registers for the `refresh_token` grant, only where discovery advertises both the scope and the grant. The resulting native session provides:

- `listBoards(query)` through `get_projects`
- native card attachment upload through `upload_card_attachment`, which requires a caller-generated `request_uid` and answers with the stored file's address
- bounded attachment readback through `get_card_bundle`
- `replaceCardDescription(board, card, text)` and `appendCardNote(board, card, note, heading)` through revision-bound `update_card`
- `saveCardMetadata(board, card, entries)` through `save_public_card_metadata`
- `connectApp(appKey)` through the native `connect_app` tool (contract; not yet verified on production). The tool needs no board approval and answers the app's identity (`key`, `name`, `version`), an 11-character connection UID in state `connected`, the connection credential (a `lbac_` token of 48 printable characters with an ISO `expires_at`), and exactly the boards where the app may create cards for this account — each with its `submission_scope` (`users`: any signed-in account may submit here; `members`: this account holds rights here), its `card_types` and `resource_types`, and the `site` resources already mapped to it. The SDK validates every field of that answer and returns it as one frozen `{ appKey, appName, appVersion, connectionUid, token, expiresAt, boards }` value. The credential is never stored by the SDK; calling `connectApp` again is the whole credential refresh. A host that does not expose the tool (unknown tool, method not found, `-32602`) is reported as `unsupported`, and the caller falls back to the plain native flow.

Native session mutations are never retried after an unknown response.

A sign-in request waiting for the person lives for fifteen minutes on the host (checked against production on 2026-12-15: the consent page answered normally fourteen minutes after it was requested and `Invalid or expired transaction` one minute later). The sign-in window itself stays open until the person finishes or closes it, so somebody who takes longer sees that page and has to start the sign-in again.

The consent page carries a consent form (`Allow Access` / `Deny`) and a native sign-in form. Checked against production on 2026-12-16 in a browser profile that held no LangBoard session: after `Sign in with Email & Password` the host sent the browser straight back to the client with the code, state and issuer, without an `Allow Access` press. Steps written for a reviewer should treat `Allow Access` as optional.

A host decides who may open a native session, and board and card rights are then checked separately, per operation. Checked against production on 2026-12-16: an active account that is not among the host's own people signs in and its first request succeeds. Such an account must approve each board for the client connection before `get_projects` lists it: until then the list is empty and a call that names the board is refused with `Explicit current board consent required`; after the approval the board is listed. The approval is the person's own step on the host's web page, once per connection, so a new installation or another device takes it again, and nothing in Tweezer can grant it. Until it is done the direct flow says that there is no board to send to. The app's board list is a different list: `connect_app` answers the boards that receive the app's cards for this account without a per-connection board approval (contract; not yet verified on production), and the panel lists those boards first, ahead of the boards the account already reaches natively.

A column that holds no card yet must still be listed by `get_project_identity` for such an account; otherwise `create_card` has no column to target. Production withheld card-less columns from such an account on 2026-12-16 until LangBoard corrected the column query. Checked again the same day, after that correction was deployed, the column is listed.

The board's own role matters as much as the approval. Checked against production on 2026-12-16 with an account that is not an employee: with `read` and `card_write` on the board it creates a card, but `upload_card_attachment` answers `Insufficient permissions` until the role also carries `card_update`, which the body replacement, the public metadata write and the archival need as well. Consent to change a board does not lend a permission the board's role does not give. A board that is to receive Tweezer's cards therefore grants its people `card_update` next to `card_write`.

The whole flow was run on production on 2026-12-16 by that account through this SDK's own code: `create_card` with a `request_uuid`, the attachment upload with its address, the revision-bound body replacement, seven public metadata entries, the read-back of all three, `read_card_images`, a renewal, and a second sign-in whose new connection needed an approval of its own. Deleting a card, adding a column and reading another board were refused.

### Sign-in that outlives Chrome

The token set (access token, its expiry, the refresh token and the dynamically registered client id) is kept in `chrome.storage.local`, which Chrome preserves across browser restarts and extension reloads and empties on uninstall. It is kept out of `chrome.storage.sync` on purpose: Langboard rotates the refresh token on every use, so one set copied to a second device would be spent there and end the sign-in on both.

A tool call renews the access token when it is inside its last minute, and renews it once more when the host refuses a token that has not expired (HTTP 401: no tool has run, so the repeat is not a retry of an unknown outcome). Every renewal runs under a Web Lock shared by all contexts of the extension origin and starts by re-reading the stored set, so two panel windows never spend one refresh token twice: the second window takes the set the first one renewed. The new set is stored before the new access token is first used, because the refresh token sent in the exchange is already spent. A rejected grant (`invalid_grant`, `invalid_client`, `unauthorized_client`, `invalid_scope`) ends the sign-in and clears the stored set; an unreachable or busy host leaves it for the next attempt. Sign-out asks the host's revocation endpoint (RFC 7009, the public client named by `client_id`) to revoke the refresh token before the local copy goes, and removes the copy whether or not the host agrees.

The production host checked on 2026-12-15 answers `400 invalid_request` to that request, because its revocation handler treats the field `client_secret` as required. That handler comes from MCP SDK 2.0.0, where the field has no default (still so in 2.3.0), and the host's discovery lists only `client_secret_post` and `client_secret_basic` for the endpoint. Until LangBoard corrects this, a sign-out ends the sign-in on the device while the token set stays valid on the host until it expires. Tweezer sends the standard request only.

## App connection session

The host issues the app connection through the native `connect_app` tool on the signed-in session (contract; not yet verified on production). The panel calls it right after a fresh sign-in and after a restored one, so the whole setup for the person is: sign in → pick a board → send. The credential stays in the open panel's memory only — never in storage, never synced — and is gone when the panel closes or the person signs out. A refresh is simply another `connectApp` call. A host without the tool, a failed call, or an empty board list falls back to the plain native flow.

The picker lists the app's boards first and the account's other boards after them, so a person who already sent to a board keeps it. The picked board decides the path: a report sent to an app board goes through the app connection, any other keeps the native flow.

Of the boards `connect_app` names, only those that can carry a whole report are app boards. Each entry may name what the board grants the app in `capabilities`; where it does, the board must grant every capability a report needs — `attachments.write`, `cards.create`, `cards.presentation`, `cards.read` and `resources.read`, the package's own list without `panels.render` — whatever its submission kind. A board that grants less would take the card and then refuse its files, so it is left out: it stays listed only where the account's own boards name it, and the native flow carries the report there, as before. An entry without `capabilities` comes from a host that names no grants; such a board is trusted only when it is opened to every signed-in account (`users`), and a `members` board from that host keeps the native flow.

Checked on 2026-12-16 against the LangBoard branch that adds this contract, before it was deployed: the client's own code ran `connectApp` on the service's real answer, then created a card from an account with no rights on the board, replayed it, met 409 on a changed payload, uploaded a file and replayed it with the same address, replaced the body against the revision it had read, met 409 on the stale revision, and read the image address back. Nothing of this is verified on production yet.

One precondition is administrative, and nothing about it is per-user: the Langboard administrator installs the app package once and, on each board that should receive the app's cards from everyone, enables the app's capabilities and turns on submissions from any signed-in account (`submission_scope: "users"`). A board that keeps its submission closed still receives the app's cards from accounts that hold rights on it.

The app session value carries `{ appKey, appName, appVersion, connectionUid, token, expiresAt, boards }`, all validated: an 11-character connection UID, a `lbac_` token of 48 printable characters, an ISO `expires_at`, a `submission_scope` of `users` or `members`, an optional `capabilities` string array that is repeated exactly as the host named it and left out where the host named none, string arrays for `card_types` and `resource_types`, and resource entries with UID, type and external id. Its endpoints, each called with `Authorization: Bearer <credential token>`:

- `createAppCard(credential, board, issue)` → `POST /apps/v1/boards/{board}/cards`. The resource is named either by `resource_uid` or, on a board whose `submission_scope` is `users`, by `resource_type` plus `external_resource_id` — never both; everything else as before (stable `external_id`, 201 create / 200 replay, 409 on a different payload for the same `external_id`).
- `uploadAppCardAttachment(credential, board, card, fileKey, bytes, filename)` → `POST /apps/v1/boards/{board}/cards/{card}/attachments/{fileKey}`, multipart with the file, its SHA-256 (hex, WebCrypto) and its byte size. The same `fileKey` with identical bytes replays (`created: false`) instead of storing a second copy; different bytes are refused with 409. The receipt carries the stored file's address (`url`) — the same value the native `upload_card_attachment` returns as `url`; replay receipts stored before the host kept addresses carry none.
- `replaceAppCardDescription(credential, board, card, description, expectedRevision?)` → `PUT /apps/v1/boards/{board}/cards/{card}/description` (body up to 100000 characters). A stale `expected_revision` answers 409.
- `readAppCard(credential, board, card)` → `GET /apps/v1/boards/{board}/cards/{card}`, whose `description` carries the body's `revision` (64 hex) next to its `content`.
- `appIdentity(credential)` and `listResources(credential, board)` remain for hosts and callers that hold a bare connection credential.

The SDK validates the 11-character native IDs, bounded paging, card input, app identity, upload and description receipts. The `external_id` remains stable across a retry. A missing creation receipt is an unknown outcome and requires readback before replay.

These endpoints answer to the connection credential, never to the user's sign-in. A 401 or 403 there is reported as `app_credential` or `app_denied` and never as an expired sign-in session. A refused credential has executed nothing, so the panel replaces the credential once (`connectApp` again) and repeats exactly the refused request; an unknown outcome (timeout, network) is never repeated.

## App-owned card identity

Langboard owns app-card provenance. `POST /apps/v1/boards/{board}/cards` records the app key in `CardAppOwnership` and its audit trail. Only this call creates an app-owned card; a card created through the native `create_card` tool is an ordinary user card. Display identity uses the shared SDK `card.presentation.v1` metadata contract. Langboard accepts the presentation key only under the installed app's own key, so Tweezer sends the key its app connection reported (`connect_app`'s answer; `GET /apps/v1/identity` for a bare credential) as `app.<app-key>.element_feedback` (`app.tweezer.element_feedback` for the official package) with the purple `🟣` icon. This metadata is presentation only. Authorization and ownership remain server-side app records.

## Evidence flow

A pick is a clicked element or a rectangle the user drags on the page (`tag: "region"`, with position and size only). Each pick becomes exactly one cropped, annotated JPEG attachment (`tweezer-<request-uuid>-NN.jpg`). The overview is on by default and adds `tweezer-<request-uuid>-viewport.jpg` / `tweezer-<request-uuid>-full_page.jpg` when the user leaves the option ticked.

On a plain card the evidence goes through the person's own session: `upload_card_attachment` with the request UUID frozen into the draft replays an identical retry instead of storing a second copy, and its answer carries the file address that the body needs to show an image. A retry reads the card's attachment list back once so files that already arrived are skipped. When files fail after the card exists, the result card offers "사진 다시 올리기" for exactly the missing files; a partial upload never produces a success message.

On an app-owned card the same files go through the app attachment endpoint (contract; not yet verified on production), each under a stable `file_key` derived from the request UUID and the file's name (the file's position included, so duplicate names stay apart): the same key with identical bytes replays instead of storing a second copy, and the receipt's `url` — the same value the native upload returns — feeds the body's image lines. A receipt without a `url` (a replay of a file stored before the host kept addresses) leaves that file a plain attachment. Because the replay is idempotent under the key, the app flow does not read the attachment list back; "사진 다시 올리기" simply re-derives the same keys and sends the files the panel has not stored yet.

The card is created with a text body built by `formatPayloadMarkdown`: the user's overall request, then one numbered section per pick with its comment (quoted), page address and title, CSS selector (elements only), position/size and viewport, and the attachment filename it belongs to. Once the files are stored, the body is replaced once more, against the revision just read, with every file shown as an image under its own section: each pick's crop, the two overview shots under `### 전체 화면`, and the recording's storyboard under `### 화면 녹화`. A body that already holds this text is left alone, so a retry after a lost answer edits nothing. A host without revision-bound bodies keeps the files as plain attachments. On an app-owned card the read and the replacement go through the app card endpoints (`readAppCard`'s `description.revision`, then `replaceAppCardDescription`); after a 409 the card is read once more and the comparison repeats once, and a body that is then neither the initial nor the final text stays untouched — somebody edited it (contract; not yet verified on production).

The card's own metadata is then written through `save_public_card_metadata`, one `tweezer.*` key per entry, as [key, value] pairs:

| key | value |
| --- | --- |
| `tweezer.source` | `tweezer-chrome/<version>` |
| `tweezer.request_id` | the request UUID shared by the card's files |
| `tweezer.page_url`, `tweezer.page_title` | the page the first pick was made on |
| `tweezer.environment` | browser, platform, viewport, language (JSON) |
| `tweezer.picks` | number of picks |
| `tweezer.pick.N` | one pick (JSON): `kind`, `selector`, `rect` (page pixels), `viewport_rect`, `viewport`, `page_url`, `page_title`, `text` (first 200 characters), `comment` (first 500), `attachment` |
| `tweezer.overview` | the overview shots and their files (JSON) |
| `tweezer.recording` | the recording's files, length and size (JSON) |

Public metadata is Langboard's contract for external clients: it refuses reserved and secret-like keys, and Tweezer mirrors that rule so such a key is never sent. Text is cut, never dropped, to stay inside the 4000-character value limit. The writes are idempotent updates of the same keys, through the person's own session on a plain card and on an app-owned card alike. A host without the tool is reported as unsupported and nothing else is affected; any other failure leaves the result card with "다시 넣기", which repeats the finishing writes without sending the files again. On an app-owned card the person may hold no native rights at all, so any refusal of the metadata write is treated like a host without the tool: unsupported, no retry button, nothing else affected.

Optional screen recording uses Chrome `getDisplayMedia` plus a local re-encode (`recorder.js`): a compact VP9/VP8 WebM (≤60 s, ≤4 MB, ≤1280 px wide, 8 fps, clamped bitrate) uploaded as `tweezer-<request-uuid>-interaction.webm` together with a storyboard JPEG of six timestamped key frames. The interaction log embedded in the description records timestamps, action types and target tags; typed fields contribute field name and text length only, and values appear only after the user's explicit opt-in. Password, token, secret and connection-credential values are redacted to `[redacted]` even with the opt-in on.

Every card description ends with an environment block: browser name and version, operating system, screen size and language, collected locally from the browser.

A follow-up note ("이어서 설명 보내기") appends the dated note block to the last created card through a revision-bound description update — native `update_card` on a plain card, the app description endpoint against the revision just read on an app-owned card; where the host rejects it, the panel reports the feature as unavailable instead of retrying.

Tweezer does not read card status back. After a send the result card is the only thing on screen until "새 문의하기", and "내가 보낸 문의" keeps the last five links.

Card links shown to the user honor an administrator-provided web-UI origin (`server.js cardLink`, supplied through the setup link's `ui` parameter) and fall back to the API origin's derived UI host. Server addresses are validated up front by the OAuth-discovery check (`verifyServer`): the discovery document at `/.well-known/oauth-authorization-server/mcp/oauth` must name issuer, authorization and token endpoints on the server's own origin.

Devtron, FractalOps and a Tweezer-specific server are outside this contract. They are not required to build the extension or run the SDK unit tests.
