# Official Langboard catalog release

Tweezer is maintained in this public repository and consumed by Langboard through a server-owned catalog projection.

## Source of truth

- Public source: `yamonco/tweezer-langboard-app`
- Package declaration: `manifest.json`
- Icons: one full-color mark and one rail glyph, see below
- MV3 source: `extension/`
- Package build: `python3 scripts/build_package.py` — Langboard's own packager, with the SDK pinned in `scripts/sdk_artifacts.py`
- Extension build: `npm run build:extension`

The Langboard server catalog (`OFFICIAL_APPS` in the server's `OfficialAppPackages.py`) pins the repository, one fixed asset name and the release tag; the server downloads the asset from the GitHub release, checks the asset digest and requires the package declaration to carry the same key and version. This repository does not copy Langboard server catalog code and does not depend on Goldenbase.

## Icons

Two source marks, each with one place. Keep them apart:

| File | Goes to | Declared in |
| --- | --- | --- |
| `icon-light.svg`, `icon-dark.svg` | The LangBoard official catalog: the settings page links both from the latest release | release assets under these fixed names |
| `panel/assets/tweezer-icon.svg` | The app package's own icon: catalog cards, the app page, settings | `store.icon` and `store.icon_dark` in `manifest.json` |
| `panel/assets/tweezer-rail-icon.svg` | The LangBoard activity rail | `store.rail_icon` in `manifest.json` |
| `extension/icon-16.png`, `-32`, `-48`, `-128` | Chrome: the toolbar, the extensions menu, the Web Store package | `icons` in `extension/manifest.json` |

The first three rows hold one and the same full-color app icon, `tweezers-icon.svg`: 1024px, brushed steel tweezers with a cyan reflection on graphite. It carries its own background, so one file serves the light and the dark catalog icon. The Chrome PNGs are rasterized from it, and `extension/icon-128.png` is also the Web Store listing icon:

```sh
for size in 16 32 48 128; do rsvg-convert -w $size -h $size icon-light.svg -o extension/icon-$size.png; done
```

`tweezer-rail-icon.svg` is the monochrome 24-unit glyph for the rail, drawn with `stroke="currentColor"`. LangBoard uses it as a mask and fills the shape with the rail's own text color, so one file reads in both themes. `store.rail_icon` is accepted by the Python SDK from 0.2.45rc15 and by a LangBoard host from Langboard/langboard #692 (merged on 2026-12-17); a host from before refuses the whole package, so a package that declares it can be installed only on a host that carries that release.

## Release checks

The package key is `tweezer` (the official name; an earlier instance had it installed as `twizzer`).
Release `0.3.0` declares `panels.render`, `cards.create`, `cards.read`, `cards.presentation`, `attachments.write` and `resources.read`.
Release `0.3.1` declares the same capabilities and adds the rail icon to its store assets.
Release `0.3.2` declares the same capabilities and differs from 0.3.1 in the version and in one file: it ships the panel SDK the production host ran until 2026-12-25, `@langboard/app-panel` 0.2.8-rc.3, where 0.3.1 ships the older 0.2.7 module.
Release `0.3.3` declares the same capabilities and ships the panel SDK production runs since, `@langboard/app-panel` 0.2.8-rc.4, with `@langboard/host-runtime` 0.1.0-rc.4 for its checks.
The card, its evidence files and its body images all go through the Langboard app endpoints with the
connection credential that the native `connect_app` tool issues for the signed-in person, so the
package declares `attachments.write` next to the card capabilities. Release `0.2.1` declared the same
set without it and sent its evidence through the person's native session. App-owned element feedback
cards identify themselves with `app.<app-key>.element_feedback` — `app.tweezer.element_feedback` for
this package — and the purple `🟣` marker.

## Catalog entry

Release `v0.3.0` is published (https://github.com/yamonco/tweezer-langboard-app/releases/tag/v0.3.0) from commit `16aab12` with the catalog asset `langboard-app-tweezer.zip` (SHA-256 `1854085e47517181c779297ae5a1af11a74231fc160cb85abd8e3c9fc637e101`), the two catalog icons and the Chrome extension ZIP, and it is the repository's latest release — the one the server resolves when no tag is named. The server's own `download_official_package` and `validate_package`, run from `OfficialAppPackages.py` on `production` with the entry below added in memory, accept it for both `v0.3.0` and `latest`: the asset is the release's only one by that name, its GitHub digest, address and size match, and the declaration carries key `tweezer` and version `0.3.0`. Run the check with the SDK wheel the server vendors (`src/sdk/vendor`, `0.2.45rc14`); an older SDK copy answers `Unsupported app capability` for `attachments.write`. The line the server catalog holds:

```python
OfficialApp("tweezer", "yamonco/tweezer-langboard-app", "langboard-app-tweezer.zip", "Tweezer", "Page problem reports picked in Chrome, with evidence and position metadata.", "development"),
```

It follows the key of the declaration, not the `-panel` suffix of the signal-inbox apps: `tweezer` is the official name. The entry is one line of data in the server's official catalog, which lists reviewed release assets; no Tweezer-specific code lives in the server. Langboard/langboard #691 added that line to `production` on 2026-12-17, where a merge deploys by itself.

On an instance the catalog then offers Tweezer under the official apps in the app settings, with the icons from the release, and installing it downloads this asset. An administrator who uploads `tweezer-0.3.0.zip` by hand installs the same bytes.

Release `v0.3.1` (https://github.com/yamonco/tweezer-langboard-app/releases/tag/v0.3.1) carries the same catalog asset name with SHA-256 `419989fd5c4d72b8707883c731bbfea35348a5d78eeeb9628a302cb88d9fd54f`, the full-color catalog icons and `tweezer-chrome-0.6.1.zip`. It is the repository's latest release since 2026-12-17. It was made latest only after Langboard/langboard #692 had been uploaded to production and the package had been accepted there, because the catalog serves whatever release is latest to every host and a host from before #692 refuses this package.

Release `0.3.2` is built and not published (2026-12-26): `dist/tweezer-0.3.2.zip`, the same bytes as `langboard-app-tweezer.zip`, SHA-256 `6f8e57df96aa28f6cc074f780c48bc0e9bbf724e889b785fc4ff84c949e233fb`, written by Langboard's packager (`langboard_sdk` 0.2.45rc15) and accepted by the host's own `validate_package` from `production` with the SDK wheel it vendors there (`0.2.45rc15`). On production the board's panel showed nothing for either release at that date, for a reason of the host's own: the widget module it published did not export what panels need (recorded in [docs/sdk-contract.md](sdk-contract.md)). LangBoard corrected it by 2026-12-29, when production publishes a module with every name under the panel SDK `0.2.8-rc.4`; against it this package's panel passes every check but the one that compares SDK versions, as this release ships `0.2.8-rc.3`.

Release `0.3.3` is built on 2026-12-29: `dist/tweezer-0.3.3.zip`, the same bytes as `langboard-app-tweezer.zip`, SHA-256 `d561ebc587c3befb3f90b019c963035914e003c1398fc5c0749192a1d769958f`, written by Langboard's packager (`langboard_sdk` 0.2.45rc15). Its panel module is the one production reports (`8a9d085e…`), and `panel-preview/check.mjs --widgets published` passes all nine checks against production's published module in Korean and English, light and dark ([docs/sdk-contract.md](sdk-contract.md)). The package workflow reads the rc.4 archives from LangBoard's private web UI repository and so needs a token that can read it, `GH_TOKEN`.

Release `v0.3.3` (https://github.com/yamonco/tweezer-langboard-app/releases/tag/v0.3.3) is published from main `4b1d3c4` on 2026-12-29 and is the repository's latest release: `langboard-app-tweezer.zip` with the digest above, the two catalog icons and `tweezer-chrome-0.7.2.zip` (SHA-256 `baeabdb2c9cea90487a2cbf56e7c4b75d140691142aa6fd5024445ea8c59d2ab`). In the meantime 0.3.2 had been installed on production by hand (`manual`); on 2026-12-29 the administrator updated Tweezer from the official catalog instead, and the app page reads `0.3.3 · 설치됨` under 공식. The board `Tweezer review` kept everything across the update, as a host from Langboard/langboard #694 on does: `tweezer · 0.3.3`, 활성, all six grants approved and the panel on. Production serves the package at `…/apps/packages/tweezer/d561ebc5…/panel/` with the same bytes as the package — `sdk/index.mjs`, `panel.js`, `view.mjs` and the rail icon — apart from the two files a host writes at install, `index.html` and `host.mjs`. The panel was then seen drawn on production the same day, in ZCode's in-app browser: the board asks for the panel permission and `/panel-sdk-resources.json`, mounts the package at that address in a sandboxed frame, and the frame shows the Tweezer form with the host's widgets — the site address, selector, element text, card title and request, "보드에 앱 카드 생성" and "큐에 담기". Nothing was queued or created there. One thing about that browser: it reports a page as visible but fires no `IntersectionObserver` until the page has painted, and the board's panel host waits for one before it asks for the panel, so every app panel there stays at 로딩 중 until a screenshot makes the page paint. `panel-preview/check.mjs` remains the check of the panel's behaviour, against production's own module and runtime.

## Administrator installation

The Langboard administrator installs `dist/langboard-app-tweezer.zip` (built as `tweezer-<version>.zip`
with the same bytes) through the app registry. The Chrome extension ZIP is a separate artifact. Do not
upload it as the Langboard catalog package.

1. Approve the declaration with its `panels.render`, `cards.create`, `cards.read`, `cards.presentation`, `attachments.write` and `resources.read` capabilities.
2. On each board that should receive Tweezer's cards, map the app's stage to a column of the board: in the board's app settings the app's `Backlog` stage takes a column of the backlog stage (`workflow_mapping`). Until the mapping is saved, every card creation on that board is refused with 403 and the board takes no card — this was met on production on 2026-12-17, when a board opened without the mapping listed itself but refused the first card.
3. On the same board, grant Tweezer those capabilities and turn on `Allow any signed-in account to send this app's cards to this board` (`모든 로그인 사용자가 이 앱의 카드를 이 보드로 보낼 수 있음`).

**On a host from before Langboard/langboard #694, updating the package empties the consent of every
board.** A LangBoard host rewrites the declaration's `panel.url` when it installs a package, to the
content-addressed address `…/apps/packages/tweezer/<package sha256>/panel/index.html`, and the
SDK's trust fingerprint includes that URL. A new version has a new digest, so such a host treats
every update as a change of trust target: each board's binding becomes `needs_attention` with no
grants, the app connections are revoked, and `connect_app` names no board until an administrator
saves the consent of each board again with the full list. This happens even when the declaration is
unchanged — it did on production on 2026-12-17, when 0.3.1 replaced 0.3.0 and the review board
disappeared from the panel until its consent was saved again. The workflow mapping survives; the
grants and the open flag do not. Langboard/langboard #694 leaves the archive digest out of that
comparison, so from that release on an update to the same package keeps the grants and connections
of every board. It does not restore a consent that was emptied before: such a board is saved once
more by hand.

The grants also have to be complete for another reason: a board never gains a grant on update —
`0.2.1` could not declare `attachments.write` — and `connect_app` repeats each board's grants to the
extension, which sends a report through the app connection only to a board that grants all of
`cards.create`, `cards.read`, `cards.presentation`, `attachments.write` and `resources.read`. On a
board with fewer grants the panel keeps the direct flow, where an account without rights on the
board still has no way in. So a board whose consent was saved before `attachments.write` was
declared has its consent saved once more with the full list.

Nothing else is per-user. No connection credential is issued by hand and no site resource is
selected: each person who signs in gets an app connection and credential from `connect_app`, the
panel lists the boards opened this way, and the report names its site by itself. A board that keeps
the option off still receives cards from accounts that hold rights on it. Installing the package
alone grants no board access.

Customer acceptance requires native OAuth, the board picked from the list `connect_app` answers, one
selected page element, both reviewed captures, one created `app.tweezer.element_feedback` card whose
evidence and body images came through the app connection, and no step on the Langboard web page.

On production this setup was done on 2026-12-17 for the board `Tweezer review`: the package
installed as `tweezer` 0.3.0 (the asset's digest as above, installation `manual`), its `Backlog`
stage mapped to the board's backlog column, and the board opened with all six grants. An earlier
instance of this app is installed there under its former key `twizzer` 0.1.6; it declares no
attachment upload and binds no board.

Later the same day, after Langboard/langboard #692 had deployed, the package was replaced by 0.3.1
(digest as above, `manual`) and the official catalog listed Tweezer. The review board's consent had
to be saved again, as described above; after that `connect_app` named the board with all six grants
again, one report went through the whole app flow on 0.3.1 and was deleted, and the rail drew
`store.rail_icon` in the rail's own text color.

```sh
python3 scripts/validate_package.py
python3 scripts/sync_panel_sdk.py --check
node --test scripts/panel.test.mjs extension/*.test.js
npm run build:extension
python3 scripts/build_package.py
python3 scripts/package_extension.py
git diff --check
```
