# Official Langboard catalog release

Tweezer is maintained in this public repository and consumed by Langboard through a server-owned catalog projection.

## Source of truth

- Public source: `yamonco/tweezer-langboard-app`
- Package declaration: `manifest.json`
- Icons: one full-color mark and one rail glyph, see below
- MV3 source: `extension/`
- Package build: `python3 scripts/build_package.py`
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

`tweezer-rail-icon.svg` is the monochrome 24-unit glyph for the rail, drawn with `stroke="currentColor"`. LangBoard uses it as a mask and fills the shape with the rail's own text color, so one file reads in both themes. `store.rail_icon` is accepted by the Python SDK from 0.2.45rc15 and by a LangBoard host from Langboard/langboard #692; a host from before refuses the whole package, so a package that declares it can be installed only on a host that carries that release.

## Release checks

The package key is `tweezer` (the official name; an earlier instance had it installed as `twizzer`).
Release `0.3.0` declares `panels.render`, `cards.create`, `cards.read`, `cards.presentation`, `attachments.write` and `resources.read`.
Release `0.3.1` declares the same capabilities and adds the rail icon to its store assets.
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

Release `0.3.1` is built — `dist/tweezer-0.3.1.zip`, SHA-256 `419989fd5c4d72b8707883c731bbfea35348a5d78eeeb9628a302cb88d9fd54f` — and becomes `v0.3.1`, and the latest release the catalog resolves, only after the host release that accepts `store.rail_icon` is deployed. Until then `latest` stays `v0.3.0`, which every host takes.

## Administrator installation

The Langboard administrator installs `dist/langboard-app-tweezer.zip` (built as `tweezer-<version>.zip`
with the same bytes) through the app registry. The Chrome extension ZIP is a separate artifact. Do not
upload it as the Langboard catalog package.

1. Approve the declaration with its `panels.render`, `cards.create`, `cards.read`, `cards.presentation`, `attachments.write` and `resources.read` capabilities.
2. On each board that should receive Tweezer's cards, map the app's stage to a column of the board: in the board's app settings the app's `Backlog` stage takes a column of the backlog stage (`workflow_mapping`). Until the mapping is saved, every card creation on that board is refused with 403 and the board takes no card — this was met on production on 2026-12-17, when a board opened without the mapping listed itself but refused the first card.
3. On the same board, grant Tweezer those capabilities and turn on `Allow any signed-in account to send this app's cards to this board` (`모든 로그인 사용자가 이 앱의 카드를 이 보드로 보낼 수 있음`).

The grants have to be complete. A board keeps the grants it had when the package
is updated — `0.2.1` could not declare `attachments.write` — and `connect_app`
repeats each board's grants to the extension, which sends a report through the
app connection only to a board that grants all of `cards.create`, `cards.read`,
`cards.presentation`, `attachments.write` and `resources.read`. On a board
with fewer grants the panel keeps the direct flow, where an account without
rights on the board still has no way in. So after the upgrade, save the
consent of every board again with the full list.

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

```sh
python3 scripts/validate_package.py
node --test extension/*.test.js
npm run build:extension
python3 scripts/build_package.py
python3 scripts/package_extension.py
git diff --check
