# Official Langboard catalog release

Tweezer is maintained in this public repository and consumed by Langboard through a server-owned catalog projection.

## Source of truth

- Public source: `yamonco/tweezer-langboard-app`
- Package declaration: `manifest.json`
- Package icon: `panel/assets/tweezer-picker.svg`
- MV3 source: `extension/`
- Package build: `python3 scripts/build_package.py`
- Extension build: `npm run build:extension`

The Langboard server catalog (`OFFICIAL_APPS` in the server's `OfficialAppPackages.py`) pins the repository, one fixed asset name and the release tag; the server downloads the asset from the GitHub release, checks the asset digest and requires the package declaration to carry the same key and version. This repository does not copy Langboard server catalog code and does not depend on Goldenbase.

## Release checks

The package key is `tweezer` (the official name; an earlier instance had it installed as `twizzer`).
Release `0.3.0` declares `panels.render`, `cards.create`, `cards.read`, `cards.presentation`, `attachments.write` and `resources.read`.
The card, its evidence files and its body images all go through the Langboard app endpoints with the
connection credential that the native `connect_app` tool issues for the signed-in person, so the
package declares `attachments.write` next to the card capabilities. Release `0.2.1` declared the same
set without it and sent its evidence through the person's native session. App-owned element feedback
cards identify themselves with `app.<app-key>.element_feedback` — `app.tweezer.element_feedback` for
this package — and the purple `🟣` marker.

## Catalog entry

Release `v0.2.1` is published (https://github.com/yamonco/tweezer-langboard-app/releases/tag/v0.2.1) with the catalog asset `langboard-app-tweezer.zip`. The server's own `download_official_package` and `validate_package` (run from `OfficialAppPackages.py` with this entry added in memory) accept it: the asset is the release's only one by that name, its GitHub digest, address and size match, and the declaration carries key `tweezer` and version `0.2.1`. The line the server catalog needs:

```python
OfficialApp("tweezer", "yamonco/tweezer-langboard-app", "langboard-app-tweezer.zip", "Tweezer", "Page problem reports picked in Chrome, with evidence and position metadata.", "development"),
```

It follows the key of the declaration, not the `-panel` suffix of the signal-inbox apps: `tweezer` is the official name.

That entry still names `v0.2.1`. Release `0.3.0` is built but not published: `dist/langboard-app-tweezer.zip` holds it, and it becomes `v0.3.0` with the same asset name when the entry is moved to it.

## Administrator installation

The Langboard administrator installs `dist/langboard-app-tweezer.zip` (built as `tweezer-0.3.0.zip`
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
