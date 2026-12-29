# Deploy the Tweezer Chrome extension

Tweezer ships a Chrome extension and a Langboard catalog package. Install the
catalog package on the Langboard instance and distribute the extension through
the Chrome Web Store. Use an unpacked build only for development and QA.

| Artifact | Installer | Source |
| --- | --- | --- |
| `tweezer-chrome-<version>-store.zip` (manifest `key` stripped) | Chrome Web Store Developer Dashboard, existing item | `extension/` |
| `tweezer-chrome-<version>.zip` (manifest `key` kept) | Local QA, unpacked load after extraction | `extension/` |
| `tweezer-<version>.zip` | Langboard official catalog or administrator package upload | Root app manifest and `panel/` |

## Build the Chrome ZIP

Build from a clean, reviewed commit using Node.js 22, npm and Python 3:

```sh
npm ci
node --test extension/*.test.js
npm run build:extension
python3 scripts/validate_package.py
python3 scripts/package_extension.py
```

The build produces `dist/extension/`, `dist/tweezer-chrome-<version>.zip`
(keeps the manifest key), and `dist/tweezer-chrome-<version>-store.zip` (key
stripped). The store ZIP places the MV3 `manifest.json` at its root and
contains only extension runtime assets. Record the source commit and printed
SHA-256 in the release notes. Increment `extension/manifest.json`'s version
before uploading a Chrome Web Store update. Catalog and extension versions can
change independently.

The store item is already published, so its ID stays `ipfidfcpmmjbeeejfiidbalbaholffio`.
`extension/manifest.json` carries that item's public key as `key`, so the
unpacked/QA build resolves to the same ID and setup links (built from
`chrome.runtime.id`) are identical for store and unpacked installs.

## Run an unpacked QA build

1. Open `chrome://extensions` in a designated QA Chrome profile. Enable Developer
   mode and load `dist/extension/` using **Load unpacked**. If using a ZIP, verify
   its SHA-256, then extract it first.
2. Read the installed ID on that page and record the actual value. Do not copy a
   stale QA ID into the OAuth configuration.
3. Configure the Langboard QA host for the installed ID using the settings below.
   Install the Tweezer catalog package on that host. On a QA board, grant the
   app its capabilities and turn on submissions from any signed-in account. The
   extension then needs no credential and no site selection.

## Configure Langboard and OAuth

Set the server to the Langboard API HTTPS origin. Tweezer expects the native
OAuth issuer at `<api-origin>/mcp/oauth` and uses dynamic public-client
registration with PKCE S256. The requested scope is `mcp:access` when the
authorization-server metadata advertises it. Otherwise Tweezer requests every
advertised scope. Where discovery offers both the `offline_access` scope and
the `refresh_token` grant, Tweezer asks for them and registers for the grant;
that is what keeps the sign-in across Chrome restarts. A host configured with
plain OIDC scopes rejects `mcp:access` at registration, so read
`scopes_supported` from discovery before diagnosing a login failure.

| Setting | Required value |
| --- | --- |
| Browser extension origin | `chrome-extension://<installed-extension-id>` |
| Browser OAuth redirect | `https://<installed-extension-id>.chromiumapp.org/callback` |
| Upstream identity provider redirect, such as Keycloak | `<api-origin>/mcp/oauth/auth/callback` |
| Authorization-server metadata | `<api-origin>/.well-known/oauth-authorization-server/mcp/oauth` |
| Native OAuth readiness | `<api-origin>/mcp/oauth/readyz` |

Use exact origins and redirects. Confirm discovery returns JSON with the expected
issuer and that readiness returns HTTP 200. The browser redirect belongs to the
native OAuth public client. The upstream callback belongs to the dedicated
identity provider client. Keep its secret and the Langboard OAuth signing key in
the host's secret store. See [Chrome identity](https://developer.chrome.com/docs/extensions/reference/api/identity).

The board's grant to the app, opened to every signed-in account, authorizes
app-card creation there: each person receives a short-lived connection
credential from `connect_app` at sign-in. A board that keeps submissions closed
still needs the account's own rights, card update included. Grant the app every
capability the package declares on each board: `connect_app` repeats the
board's grants to the extension, which sends a report through the app
connection only to a board that grants all of `cards.create`, `cards.read`,
`cards.presentation`, `attachments.write` and `resources.read`. A board bound
to an earlier package version keeps the grants it had, so after an upgrade save
its consent again with the full list. The board also has to map the app's
stage to one of its columns — in the board's app settings, `Backlog` to a
column of the backlog stage — and until that mapping is saved every card
creation on the board is refused with 403, although `connect_app` already
names the board. Do not publish or share connection credentials.

## Publish through the LangBoard official catalog

The LangBoard catalog downloads one fixed asset from this repository's public
GitHub release: `langboard-app-tweezer.zip` (written by `build_package.py`), from
the latest stable release — `v0.3.1` since 2026-12-17 — with the package key
`tweezer` and the same version as the tag, and takes its two icons from the same
release. The catalog entry itself (`OFFICIAL_APPS` in the server's
`OfficialAppPackages.py`) is owned by the LangBoard repository and was added by
Langboard/langboard #691, merged on 2026-12-17; see
[catalog-release.md](catalog-release.md). The catalog serves whatever release is
latest to every host, so a package that declares `store.rail_icon` becomes the
latest release only after the host release that accepts it
(Langboard/langboard #692) is deployed.

## Publish through the Chrome Web Store

Tweezer is already a public store item — ID
`ipfidfcpmmjbeeejfiidbalbaholffio`, listing language 한국어, category 워크플로 및
계획. Do not create a new item; upload updates to the same one to keep the
identity and ratings.

1. Upload `dist/tweezer-chrome-0.6.0-store.zip` — the key-stripped variant — to
   the existing item. Confirm the printed version (0.6.0) and that the store ID
   still reads `ipfidfcpmmjbeeejfiidbalbaholffio` after upload. The LangBoard
   release that opens submissions is on production and the reviewer account has
   run the steps on it ([store-listing](store-listing.md), section 7). The
   dashboard keeps "새 패키지 업로드" disabled while a draft is awaiting review,
   so if an earlier upload is still in review, this upload waits for it to end.
   0.6.0 passed review and is live since 2026-12-18.
   0.6.1 changes only the icons: `extension/icon-16.png`, `-32`, `-48` and
   `-128` are rasterized from the new full-color app icon. It was uploaded on
   2026-12-18 with `extension/icon-128.png` as the store listing icon, the
   listing copy of 0.6.0 and the test instructions of
   [store-listing](store-listing.md) section 7, and submitted for review, set
   to publish by itself; until it passes, 0.6.0 stays live.
   0.6.2 carries the same icons and fixes the board list. The list offered
   every board the account is a member of, including those where its role is
   read-only or lets it create a card but not finish one, and a report sent
   there was refused. Since 0.6.2 a board is offered only where the account's
   role allows `card_write` and `card_update`, or every action; the boards that
   take the app's cards are listed as before. It is built —
   `dist/tweezer-chrome-0.6.2-store.zip`, SHA-256
   `507d9844926b95b46aaaf0f55db49004e021e32182976e4b230dc42347e6aaac` — and
   took the place of the 0.6.1 draft on 2026-12-18: that draft's review was
   cancelled from the item's menu ("리뷰 취소"), which keeps the draft and its
   listing icon; 0.6.2 was uploaded to the same draft and submitted for review,
   set to publish by itself. It passed: the public listing names version 0.6.2,
   updated 2026-12-18.
   0.7.0 records where each pick is on the page and keeps the board the person
   chose ([acceptance](acceptance.md)); it went out as a QA build only
   (`chrome-v0.7.0`, `dist/tweezer-chrome-0.7.0.zip`) and was not uploaded.
   0.7.1 is that and one more thing: a pick's XPath is written to be pasted
   as it is, from the nearest ancestor with an id, where 0.7.0 wrote it with
   a single slash, which finds nothing below the root. Built on 2026-12-22 —
   `dist/tweezer-chrome-0.7.1-store.zip`, SHA-256
   `c2039ca994c7ac40b95db28d11f6192ac0379230d3b3fa743b7b909bd1269a6f` — with
   the listing icon and copy of 0.6.2 and the test instructions saved on
   2026-12-18. It was uploaded to the existing item on 2026-12-22 — the
   dashboard showed version 0.7.1 as the draft, with the permissions of 0.6.2
   — and submitted for review, set to publish by itself; until it passes,
   0.6.2 stays live.
   0.7.2 answers the review board's issue of 2026-12-28, pictures and facts
   missing from a card ([acceptance](acceptance.md)): a follow-up note on an
   app-owned card no longer cuts the body at 16,000 characters, a long report
   keeps every fact on the app path, the card's own metadata goes through the
   app connection, and the overview is shot in the tab of the picks and said
   on the result card when it could not be taken. Built on 2026-12-29 —
   `dist/tweezer-chrome-0.7.2.zip`, SHA-256
   `baeabdb2c9cea90487a2cbf56e7c4b75d140691142aa6fd5024445ea8c59d2ab`, and
   the store package `dist/tweezer-chrome-0.7.2-store.zip`, SHA-256
   `ac3d1473010ab48a1883ae9f4908321fbcce51b9b918e442ceac80be11a809bc`, with
   the permissions, icons and listing of 0.7.1. It was uploaded to the
   existing item on 2026-12-29 — the draft read version 0.7.2 with the
   permissions of 0.7.1 — and submitted for review the same day, set to
   publish by itself; the dashboard shows it as 검토 대기 중. Until it passes,
   0.7.1 stays live. It has not been run against production from the
   extension itself.
2. **Store listing**: paste the 0.6.0 copy from
   [docs/store-listing.md](store-listing.md) — Korean summary and detailed
   description, English variant for the English locale, screenshots of the real
   experience (pick, confirm sheet, completion screen), and version notes.
   0.4.1 fixes voice on a fresh install: Chrome shows no microphone prompt inside
   a side panel, so the first mic press offers "마이크 허용하기" (a one-time
   permission tab), and dictation shows a live level meter and a no-sound hint.
   0.4.2 fixes attachments on current LangBoard hosts (`upload_card_attachment`
   with the required request UUID), adds drag-to-select regions, shows the result
   card at the top after sending, and gives the panel a 초기화면 button and a stop
   button while dictating. It also stops a quick double press of the editor's 저장
   from logging an error. 0.5.0 keeps the sign-in on the device across Chrome
   restarts (OAuth refresh; 로그아웃 removes it from the device and asks the
   server to revoke it), shows every photo in the card
   body as well as among its attachments, stores the selector and position of
   each pick as the card's own metadata, fills the panel with a picture of the
   send while it is on its way, leaves only the result on screen after it, and
   presents the title and detail boxes as single rounded fields with the
   microphone inside. 0.5.1 fixes picking right after an update: a page that
   was being picked when the update landed no longer keeps taking the person's
   clicks, a page Tweezer has not been invoked on yet is named as such with the
   toolbar icon as the one thing to press, and that press continues the picking
   by itself. It also tells Chrome's own pages, which can never be picked, from
   web pages. 0.6.0 lists the boards that accept Tweezer's cards right after
   sign-in, so nobody has to open LangBoard's web page or approve a connection
   first; pick a board in the panel and send.
   0.7.0 shows in the card where each pick is — its id, selector, role, label,
   section and place on the page — in a tidier layout, and keeps the board
   chosen in the panel for the next report.
3. **Privacy practices**: tick Website content, User activity, and
   Authentication information; answer the dashboard questions (core
   functionality only, no sale, no human review) and keep the three Limited Use
   certifications checked. Add justifications for the new `contextMenus`
   permission, the optional per-origin host permission, and the web-accessible
   setup page — see [docs/store-listing.md](store-listing.md) section 4. Keep
   the privacy policy URL
   `https://github.com/yamonco/tweezer-langboard-app/blob/main/docs/security.md`.
4. **Distribution**: keep the item public on the same listing; no region or
   pricing changes for this release.
5. Paste the reviewer notes (store-listing.md section 7) into the dashboard's
   notes field, then submit for review.
6. After approval, install the store build and run the acceptance flow below
   before announcing the update. Record the store item ID, extension version,
   source commit and ZIP digest.

Release checklist before every upload:

```sh
node --test extension/*.test.js
npm run build:extension
python3 scripts/package_extension.py
python3 scripts/build_package.py
python3 scripts/validate_package.py
git diff --check
```

See Google's [publishing guide](https://developer.chrome.com/docs/webstore/publish),
[manifest key guide](https://developer.chrome.com/docs/extensions/reference/manifest/key)
and [user data guidance](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq).

## Verify the installed release

On an authorized test page, open Tweezer, sign in through Langboard OAuth, select
a board and then a page element. Inspect the current-screen and full-page
previews. Submit one issue and confirm that Langboard shows Tweezer as the owning
app. Open both attachments from that card and verify that the full-page image
includes content below the first viewport. Save the card link and attachment
identities in the release record. Keep customer screenshots and credentials out
of the repository and release assets.

If a request is interrupted, keep the panel open while reconciling the card and
attachment records. Check for the existing card before recreating a submission
from a closed panel. Sign in again if the user OAuth session expires.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Login opens but no boards appear | Confirm API origin, native OAuth readiness, account membership and board visibility. |
| No app board is listed | Confirm the app is installed, the board grants it every capability the package declares, and, for accounts without rights on the board, that it is opened to every signed-in account. A board bound to an earlier package version keeps its old grants: save its consent again with the full list. |
| A board is listed but sending is refused | Map the app's `Backlog` stage to a column of the board in the board's app settings. Until the mapping is saved the board takes no card. |
| A board the account only reads is missing from the list | Expected since 0.6.2: a board is offered only where the account's role lets a whole report land (`card_write` and `card_update`, or every action). LangBoard lists such a board on its own pages because the account can open it. To send there, give the account that role, or open the board to the app for every signed-in account. |
| The report after "새 문의하기" lands on another board | Fixed in 0.7.0. Before it, a reloaded panel fell back to the first board of the list and the site memory overwrote a board chosen by hand. Since 0.7.0 the panel offers, in this order: the board of an unsent draft, the board last used from this site, the board remembered for this site, the board last used on this Langboard, and only then the first listed one. It keeps them in `chrome.storage.local` under `tweezer.lastBoard`, per Langboard, and forgets them at 로그아웃. A tab change moves the board only while nothing is picked and no board was chosen by hand. Read the board above 보내기 before sending. |
| The card shows "A2UI를 표시할 수 없습니다", or its details stop part-way | LangBoard cuts a card body into blocks at the first three backticks, wherever they stand, so a layout block that holds three in a row is cut in two. Since 0.7.0 Tweezer writes none inside a layout block and keeps each under 64 KiB and the body under 28,000 characters; past that it writes fewer facts, then lines, then plain Markdown. The host fix, Langboard/langboard #698, was merged on 2026-12-22; until a host carries it, any other writer has to keep three backticks out of a layout block or mend its fences by hand, and Tweezer keeps its guard for such hosts. |
| A pick's XPath finds nothing | Before 0.7.1 it was written with a single slash although it starts at a nested element with an id; paste it with two. Since 0.7.1 it starts with `//` when it starts at an id, and with `/` from the root when no ancestor has one. A path that begins with `/…/` is only the end of one too long to be of use whole. |
| The card body shows JSON in code blocks | That LangBoard host is from before it drew A2UI layouts. The report is whole — the request and the facts are in the blocks — but only the text; update the host to have it drawn. |
| A pick has few details in the card | A dragged region has a size, a place and a section by design, and nothing that names an element. An element tells what the page says of it: one with no id, name, label or test id has less to say. The card's own metadata (`tweezer.pick.N`) keeps the rest, within LangBoard's 4,000 characters per entry, leaving out the least important facts first. |
| Element picker does not start | Use an `http` or `https` page, reload it and check host permission. |
| One preview is missing | Re-select the element. A partial or failed capture is never complete. |
| A card lost its later picks, its environment or its full-page picture after a follow-up note | Fixed in 0.7.2. Before it, a note added through "이어서 설명 보내기" on an app-owned card of four or more picks wrote back the first 16,000 characters of the body and the note: the host answers a body in windows and 0.7.1 read one. Update the extension; the card cannot be repaired from here. |
| A card of many picks shows fewer facts, or lines instead of the layout | The body is held to 32,000 characters by the native tool: from eight picks the least important facts are left out and from twelve it is written as lines. Since 0.7.2 a card sent through the app connection keeps every fact up to 100,000 characters; send to a board that takes the app's cards. |
| The full-page picture is not on the card | Since 0.7.2 the result card says when it could not be taken and why — a page too large, one that changed under the capture, the picked tab closed or moved to another address. The body says the same under "전체 화면". Before 0.7.2 it was left out without a word, and shot of whatever tab was in front at 보내기. |
| The card has no `tweezer.*` metadata of its picks | On an app-owned card the facts are written through the app connection since 0.7.2, which needs a LangBoard host from 2026-12-26; on an older host, or a board that refuses it there, they go through the person's own session and need `card_update` on the board. Where neither writes, the facts are in the body alone. |
| Card exists but upload is pending | Keep the panel open and retry attachment readback. Do not create a second card first. |
| Session expired | Sign in again to the same API origin. The draft request identity remains the reconciliation key. |
| Setup link does nothing | Confirm the link uses the installed ID (`chrome.runtime.id`); the store build uses `ipfidfcpmmjbeeejfiidbalbaholffio`. |

## Release the Langboard catalog package

Build the separate catalog artifact with `python3 scripts/build_package.py`.
Publish it with the stable GitHub release and its light/dark catalog icons. Use
the exact asset name configured in the Langboard official catalog for the
target release. A Chrome QA prerelease must leave the stable catalog ZIP and
catalog release selection intact. Install the catalog package and verify board
consent before testing the Chrome release.

`v0.3.0` was published this way on 2026-12-17 from commit `16aab12`, with
`langboard-app-tweezer.zip`, `icon-light.svg`, `icon-dark.svg` and
`tweezer-chrome-0.6.0.zip`, and marked as the latest release. `v0.3.1`, the
package with the new app icon and the rail icon, was published the same way on
2026-12-17 and took the place of the latest release, after
Langboard/langboard #692 — the host release that accepts `store.rail_icon` —
was on production and the package had been accepted there.
